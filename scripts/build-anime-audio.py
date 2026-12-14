#!/usr/bin/env python3
"""
Gemini Pet — Route A Anime Audio Builder
VOICEVOX Japanese anime girl voices + custom Python 2D anime SFX + ffmpeg de-plasticizing mastering.

Strictly uses local VOICEVOX HTTP API (http://127.0.0.1:50021) — zero fallback to edge-tts / say / speechSynthesis.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import random
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import wave
from dataclasses import dataclass
from pathlib import Path

SR = 44100
REPO_ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = REPO_ROOT / "packs" / "gemini-cat" / "audio"
VOICE_DIR = AUDIO_DIR / "voice"
REFERENCE_CLIP = AUDIO_DIR / "jump_excited.m4a"

VOICEVOX_BASE_URL = "http://127.0.0.1:50021"
SPEAKER_PREFERENCES: list[tuple[str, list[str]]] = [
    ("雨晴はう", ["ノーマル"]),
    ("春日部つむぎ", ["ノーマル"]),
    ("四国めたん", ["あまあま", "ノーマル"]),
]

PROSODY_PARAMS = {
    "speedScale": 1.08,
    "pitchScale": 0.02,
    "intonationScale": 1.35,
    "volumeScale": 1.0,
    "prePhonemeLength": 0.05,
    "postPhonemeLength": 0.08,
}


@dataclass(frozen=True)
class ClipSpec:
    action_id: str
    text: str
    out_path: Path
    sfx_kind: str
    voice_delay_ms: int
    sfx_db_below_voice: float = -11.0  # -10dB to -12dB bed beneath vocal


CLIPS: list[ClipSpec] = [
    ClipSpec("laser", "わぁっ！待って〜！", VOICE_DIR / "laser_ja.mp3", "laser", 100, -11.0),
    ClipSpec("yarn", "えへへっ、みっけ〜！", VOICE_DIR / "yarn_ja.mp3", "yarn", 110, -11.0),
    ClipSpec("zoomies", "いくよーっ！ぴょんっ！", VOICE_DIR / "zoomies_ja.mp3", "zoomies", 100, -10.5),
    ClipSpec("hum_dance", "るんるん♪ 踊ろっ！", VOICE_DIR / "hum_dance_ja.mp3", "hum_dance", 90, -11.0),
    ClipSpec("tail_chase", "あれれ〜？くるくるっ！", VOICE_DIR / "tail_chase_ja.mp3", "tail_chase", 100, -11.0),
    ClipSpec("hide_and_seek", "しーっ…ここだよっ！", VOICE_DIR / "hide_and_seek_ja.mp3", "hide_and_seek", 100, -11.5),
    ClipSpec("pounce", "そーっと…えいっ！", VOICE_DIR / "pounce_ja.mp3", "pounce", 90, -11.0),
    ClipSpec("angry", "もーっ！ぷんぷんっ！", VOICE_DIR / "angry_ja.mp3", "angry", 80, -10.5),
    ClipSpec("pet_happy", "えへへっ…にゃ〜ん♪", AUDIO_DIR / "pet_happy.m4a", "pet_happy", 110, -11.5),
]


def find_tool(name: str) -> str:
    env_override = os.environ.get(f"{name.upper()}_BIN")
    if env_override and Path(env_override).is_file():
        return env_override

    extra_dirs: list[str] = []
    tools_dir = os.environ.get("GEMINI_PET_TOOLS_DIR")
    if tools_dir:
        extra_dirs.append(tools_dir)
    extra_dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"])

    search_path = os.pathsep.join(extra_dirs + [os.environ.get("PATH", "")])
    found = shutil.which(name) or shutil.which(name, path=search_path)
    if not found:
        raise RuntimeError(
            f"Required tool '{name}' not found in PATH (or {name.upper()}_BIN / GEMINI_PET_TOOLS_DIR)"
        )
    return found


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_json(url: str, data: bytes | None = None, method: str = "GET", timeout: float = 30.0) -> object:
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with _NO_PROXY_OPENER.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def http_bytes(url: str, data: bytes | None = None, method: str = "POST", timeout: float = 60.0) -> bytes:
    headers = {"Accept": "audio/wav"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with _NO_PROXY_OPENER.open(req, timeout=timeout) as resp:
        return resp.read()


def select_voicevox_speaker(base_url: str) -> tuple[str, str, int]:
    speakers = http_json(f"{base_url}/speakers", timeout=10.0)
    if not isinstance(speakers, list) or not speakers:
        raise RuntimeError("VOICEVOX /speakers returned empty list")

    for target_name, preferred_styles in SPEAKER_PREFERENCES:
        for sp in speakers:
            name = sp.get("name", "")
            if target_name in name:
                styles = sp.get("styles", [])
                for st_pref in preferred_styles:
                    for st in styles:
                        if st.get("name") == st_pref:
                            return name, st["name"], int(st["id"])
                if styles:
                    return name, styles[0]["name"], int(styles[0]["id"])

    raise RuntimeError(
        "None of the target VOICEVOX speakers (雨晴はう / 春日部つむぎ / 四国めたん) were found"
    )


def synthesize_voicevox_wav(base_url: str, speaker_id: int, text: str, out_wav: Path) -> None:
    qs = urllib.parse.urlencode({"text": text, "speaker": str(speaker_id)})
    query = http_json(f"{base_url}/audio_query?{qs}", data=b"", method="POST", timeout=30.0)
    if not isinstance(query, dict):
        raise RuntimeError(f"Unexpected audio_query response for {text!r}")

    for k, v in PROSODY_PARAMS.items():
        query[k] = v

    syn_qs = urllib.parse.urlencode({"speaker": str(speaker_id)})
    wav_bytes = http_bytes(
        f"{base_url}/synthesis?{syn_qs}",
        data=json.dumps(query, ensure_ascii=False).encode("utf-8"),
        method="POST",
        timeout=60.0,
    )
    if len(wav_bytes) < 100 or wav_bytes[:4] != b"RIFF":
        raise RuntimeError(f"VOICEVOX synthesis returned invalid WAV for {text!r}")
    out_wav.write_bytes(wav_bytes)


# ---------------------------------------------------------------------------
# Pure-Python 2D Anime SFX Synthesizer (rounded sine/triangle + filtered pink noise)
# ---------------------------------------------------------------------------


def tri(phase: float) -> float:
    """Smooth band-limited-ish triangle wave (phase in radians), zero harsh edges."""
    x = (phase / (2.0 * math.pi)) % 1.0
    if x < 0.25:
        return 4.0 * x
    if x < 0.75:
        return 2.0 - 4.0 * x
    return 4.0 * x - 4.0


def smooth_env(t: float, dur: float, attack: float = 0.012, release: float = 0.04) -> float:
    if t < 0.0 or t >= dur:
        return 0.0
    if attack > 0.0 and t < attack:
        return 0.5 - 0.5 * math.cos(math.pi * t / attack)
    rem = dur - t
    if release > 0.0 and rem < release:
        return 0.5 - 0.5 * math.cos(math.pi * rem / release)
    return 1.0


def gen_pink_noise(n_samples: int, seed: int) -> list[float]:
    """Paul Kellet refined pink noise generator (-3 dB/oct, warm & natural)."""
    rng = random.Random(seed)
    b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0
    out = [0.0] * n_samples
    for i in range(n_samples):
        white = rng.uniform(-1.0, 1.0)
        b0 = 0.99886 * b0 + white * 0.0555179
        b1 = 0.99332 * b1 + white * 0.0750759
        b2 = 0.96900 * b2 + white * 0.1538520
        b3 = 0.86650 * b3 + white * 0.3104856
        b4 = 0.55000 * b4 + white * 0.5329522
        b5 = -0.7616 * b5 - white * 0.0168980
        pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362
        b6 = white * 0.115926
        out[i] = pink * 0.11
    return out


def one_pole_lowpass(samples: list[float], cutoff_hz: float) -> list[float]:
    dt = 1.0 / SR
    rc = 1.0 / (2.0 * math.pi * max(20.0, cutoff_hz))
    alpha = dt / (rc + dt)
    y = 0.0
    out = [0.0] * len(samples)
    for i, x in enumerate(samples):
        y += alpha * (x - y)
        out[i] = y
    return out


def one_pole_highpass(samples: list[float], cutoff_hz: float) -> list[float]:
    dt = 1.0 / SR
    rc = 1.0 / (2.0 * math.pi * max(20.0, cutoff_hz))
    alpha = rc / (rc + dt)
    y = 0.0
    prev_x = 0.0
    out = [0.0] * len(samples)
    for i, x in enumerate(samples):
        y = alpha * (y + x - prev_x)
        prev_x = x
        out[i] = y
    return out


def biquad_bandpass_sweep(
    samples: list[float],
    fc_fn,
    q: float = 2.0,
) -> list[float]:
    """Time-varying resonant bandpass filter for airy swooshes and spinning wind."""
    out = [0.0] * len(samples)
    x1 = x2 = y1 = y2 = 0.0
    two_pi_over_sr = 2.0 * math.pi / SR
    for i, x0 in enumerate(samples):
        fc = max(60.0, min(SR * 0.42, fc_fn(i / SR)))
        w0 = two_pi_over_sr * fc
        cw = math.cos(w0)
        sw = math.sin(w0)
        alpha = sw / (2.0 * q)
        b0 = alpha
        b2 = -alpha
        a0 = 1.0 + alpha
        a1 = -2.0 * cw
        a2 = 1.0 - alpha
        y0 = (b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2) / a0
        out[i] = y0
        x2, x1 = x1, x0
        y2, y1 = y1, y0
    return out


def add_bell_note(
    buf: list[float],
    start_s: float,
    freq: float,
    dur_s: float,
    amp: float,
    decay: float = 0.14,
    shimmer: float = 0.25,
) -> None:
    i0 = max(0, int(start_s * SR))
    n = min(len(buf) - i0, int(dur_s * SR))
    two_pi = 2.0 * math.pi
    for k in range(n):
        t = k / SR
        atk = 1.0 - math.exp(-t / 0.005)
        env = atk * math.exp(-t / decay) * smooth_env(t, dur_s, attack=0.004, release=0.04)
        s = (
            math.sin(two_pi * freq * t)
            + shimmer * math.sin(two_pi * (freq * 2.0) * t) * math.exp(-t / (decay * 0.65))
            + (shimmer * 0.35) * math.sin(two_pi * (freq * 3.0) * t) * math.exp(-t / (decay * 0.4))
        )
        buf[i0 + k] += amp * env * s


def add_chirp(
    buf: list[float],
    start_s: float,
    dur_s: float,
    freq_fn,
    amp: float,
    tri_mix: float = 0.25,
    attack: float = 0.01,
    release: float = 0.03,
) -> None:
    i0 = max(0, int(start_s * SR))
    n = min(len(buf) - i0, int(dur_s * SR))
    phase = 0.0
    two_pi_over_sr = 2.0 * math.pi / SR
    for k in range(n):
        t = k / SR
        f = freq_fn(t, dur_s)
        phase += two_pi_over_sr * f
        env = smooth_env(t, dur_s, attack=attack, release=release)
        wave_val = (1.0 - tri_mix) * math.sin(phase) + tri_mix * tri(phase)
        buf[i0 + k] += amp * env * wave_val


def synthesize_sfx(kind: str) -> list[float]:
    """Generate soft, rounded 2D anime SFX (mono 44.1kHz float samples in [-1, 1])."""
    if kind == "laser":
        # Upward electronic "shupi!" beam + 2 high starlight ding-dongs + gentle twinkle
        buf = [0.0] * int(1.35 * SR)
        add_chirp(
            buf,
            0.00,
            0.22,
            lambda t, d: 620.0 * ((1980.0 / 620.0) ** (t / d)),
            amp=0.45,
            tri_mix=0.22,
            attack=0.008,
            release=0.045,
        )
        # Soft harmonic shimmer layered onto the beam
        add_chirp(
            buf,
            0.01,
            0.20,
            lambda t, d: 1240.0 * ((3200.0 / 1240.0) ** (t / d)),
            amp=0.14,
            tri_mix=0.0,
            attack=0.01,
            release=0.05,
        )
        # 2 high starlight ding-dongs
        add_bell_note(buf, 0.22, 1318.51, 0.42, amp=0.44, decay=0.14, shimmer=0.22)  # E6
        add_bell_note(buf, 0.37, 1760.00, 0.48, amp=0.48, decay=0.17, shimmer=0.24)  # A6
        add_bell_note(buf, 0.88, 1567.98, 0.36, amp=0.18, decay=0.13, shimmer=0.18)  # gentle tail sparkle

    elif kind == "yarn":
        # Soft low-frequency yarn-ball roll rustle + elastic soft "boing!"
        dur = 1.35
        n = int(dur * SR)
        buf = [0.0] * n
        pink = one_pole_lowpass(one_pole_highpass(gen_pink_noise(n, seed=102), 85.0), 540.0)
        for i in range(n):
            t = i / SR
            roll_mod = 0.58 + 0.42 * math.sin(2.0 * math.pi * 5.2 * t)
            env = smooth_env(t, 1.05, attack=0.05, release=0.28)
            buf[i] += pink[i] * 0.85 * roll_mod * env
        # Elastic soft boing (damped pitch spring)
        add_chirp(
            buf,
            0.08,
            0.34,
            lambda t, d: 295.0 + 135.0 * math.exp(-t * 6.5) * math.sin(2.0 * math.pi * 7.5 * t - 0.5),
            amp=0.52,
            tri_mix=0.28,
            attack=0.012,
            release=0.09,
        )
        # Second gentle bounce
        add_chirp(
            buf,
            0.52,
            0.26,
            lambda t, d: 340.0 + 95.0 * math.exp(-t * 8.0) * math.sin(2.0 * math.pi * 8.5 * t - 0.4),
            amp=0.30,
            tri_mix=0.22,
            attack=0.010,
            release=0.08,
        )

    elif kind == "zoomies":
        # 4 nimble paw-pad "ta-da" steps + swift airy wind whoosh + light hop
        dur = 1.40
        n = int(dur * SR)
        buf = [0.0] * n
        tap_noise = one_pole_lowpass(one_pole_highpass(gen_pink_noise(n, seed=103), 380.0), 1800.0)
        step_times = [0.01, 0.115, 0.22, 0.325]
        for idx, st in enumerate(step_times):
            base_f = 195.0 + idx * 24.0
            add_chirp(
                buf,
                st,
                0.062,
                lambda t, d, bf=base_f: bf * (1.0 - 0.48 * (t / d)),
                amp=0.46 + idx * 0.04,
                tri_mix=0.30,
                attack=0.004,
                release=0.028,
            )
            i0 = int(st * SR)
            m = min(n - i0, int(0.042 * SR))
            for k in range(m):
                t = k / SR
                buf[i0 + k] += tap_noise[i0 + k] * 0.55 * smooth_env(t, 0.042, attack=0.003, release=0.022)
        # Swift light wind whoosh
        wind_raw = gen_pink_noise(n, seed=203)
        wind = biquad_bandpass_sweep(
            wind_raw,
            lambda t: 380.0 + 1320.0 * math.sin(math.pi * max(0.0, min(1.0, (t - 0.34) / 0.68))),
            q=1.8,
        )
        for i in range(n):
            t = i / SR
            env = smooth_env(t - 0.34, 0.72, attack=0.10, release=0.24)
            buf[i] += wind[i] * 0.95 * env
        # Light anime hop chime
        add_chirp(
            buf,
            0.74,
            0.20,
            lambda t, d: 480.0 * ((1040.0 / 480.0) ** (t / d)),
            amp=0.28,
            tri_mix=0.18,
            attack=0.008,
            release=0.06,
        )

    elif kind == "hum_dance":
        # 3-note bright music-box / wind-chime ascending arpeggio (+ gentle echo)
        buf = [0.0] * int(1.45 * SR)
        notes = [(0.00, 1046.50, 0.48), (0.11, 1318.51, 0.48), (0.22, 1567.98, 0.62)]  # C6, E6, G6
        for st, freq, amp in notes:
            add_bell_note(buf, st, freq, 0.58, amp=amp, decay=0.19, shimmer=0.26)
        # Soft sparkle resolution later in the phrase
        echo = [(0.74, 1174.66, 0.22), (0.85, 1479.98, 0.24), (0.96, 1760.00, 0.28)]  # D6, F#6, A6 -> bright lift
        for st, freq, amp in echo:
            add_bell_note(buf, st, freq, 0.44, amp=amp, decay=0.16, shimmer=0.20)

    elif kind == "tail_chase":
        # Accelerating spinning airflow whoosh + cartoon dizzy glissando
        dur = 1.50
        n = int(dur * SR)
        buf = [0.0] * n
        swirl_raw = gen_pink_noise(n, seed=105)
        swirl = biquad_bandpass_sweep(
            swirl_raw,
            lambda t: 680.0 + 460.0 * math.sin(2.0 * math.pi * (3.2 * t + 1.8 * t * t)),
            q=2.1,
        )
        for i in range(n):
            t = i / SR
            spin_amp = 0.62 + 0.38 * math.sin(2.0 * math.pi * (3.2 * t + 1.8 * t * t))
            env = smooth_env(t, 1.32, attack=0.07, release=0.30)
            buf[i] += swirl[i] * 0.95 * spin_amp * env
        # Cartoon dizzy swirling glissando
        add_chirp(
            buf,
            0.10,
            1.05,
            lambda t, d: 520.0
            + 90.0 * math.sin(2.0 * math.pi * (0.9 * t))
            + 125.0 * math.sin(2.0 * math.pi * (5.5 * t + 2.2 * t * t)),
            amp=0.36,
            tri_mix=0.24,
            attack=0.04,
            release=0.22,
        )

    elif kind == "hide_and_seek":
        # Soft cloth rustle + playful wooden block "pok!" peek pop
        dur = 1.35
        n = int(dur * SR)
        buf = [0.0] * n
        cloth = one_pole_lowpass(one_pole_highpass(gen_pink_noise(n, seed=106), 720.0), 2600.0)
        for i in range(n):
            t = i / SR
            swell1 = smooth_env(t, 0.34, attack=0.06, release=0.12)
            swell2 = 0.75 * smooth_env(t - 0.24, 0.32, attack=0.05, release=0.11)
            buf[i] += cloth[i] * 0.85 * (swell1 + swell2)
        # Playful mokugyo / woodblock "pok!" peek-out sound
        add_chirp(
            buf,
            0.54,
            0.13,
            lambda t, d: 630.0 + 185.0 * (1.0 - math.exp(-t / 0.016)),
            amp=0.58,
            tri_mix=0.20,
            attack=0.003,
            release=0.075,
        )
        add_bell_note(buf, 0.54, 1480.0, 0.14, amp=0.20, decay=0.035, shimmer=0.10)
        # Tiny cheerful sparkle after peek
        add_bell_note(buf, 0.66, 1567.98, 0.28, amp=0.18, decay=0.10, shimmer=0.18)

    elif kind == "pounce":
        # 2 delicate tiptoe pizzicato plucks + swift pounce air whoosh
        dur = 1.40
        n = int(dur * SR)
        buf = [0.0] * n
        for st, freq in [(0.02, 659.25), (0.24, 783.99)]:  # E5, G5 tiptoe pizzicato
            i0 = int(st * SR)
            m = min(n - i0, int(0.18 * SR))
            two_pi = 2.0 * math.pi
            for k in range(m):
                t = k / SR
                env = (1.0 - math.exp(-t / 0.003)) * math.exp(-t / 0.055)
                val = (
                    0.70 * math.sin(two_pi * freq * t)
                    + 0.22 * tri(two_pi * freq * 2.0 * t) * math.exp(-t / 0.03)
                    + 0.08 * math.sin(two_pi * freq * 3.0 * t) * math.exp(-t / 0.018)
                )
                buf[i0 + k] += 0.58 * env * val
        # Swift kinetic air dash on pounce
        dash_raw = gen_pink_noise(n, seed=107)
        dash = biquad_bandpass_sweep(
            dash_raw,
            lambda t: 1750.0 * math.exp(-max(0.0, t - 0.58) * 3.6) + 280.0,
            q=1.6,
        )
        for i in range(n):
            t = i / SR
            env = smooth_env(t - 0.58, 0.42, attack=0.022, release=0.20)
            buf[i] += dash[i] * 1.15 * env
        add_chirp(
            buf,
            0.59,
            0.22,
            lambda t, d: 880.0 * ((290.0 / 880.0) ** (t / d)),
            amp=0.34,
            tri_mix=0.22,
            attack=0.008,
            release=0.09,
        )

    elif kind == "angry":
        # Anime fur-puff "poof!" air cloud + playful pouty elastic bounces
        dur = 1.30
        n = int(dur * SR)
        buf = [0.0] * n
        puff = one_pole_lowpass(one_pole_highpass(gen_pink_noise(n, seed=108), 320.0), 2100.0)
        for i in range(n):
            t = i / SR
            env = smooth_env(t, 0.24, attack=0.008, release=0.14)
            buf[i] += puff[i] * 1.10 * env
        add_chirp(
            buf,
            0.00,
            0.14,
            lambda t, d: 245.0 * (1.0 - 0.45 * (t / d)),
            amp=0.45,
            tri_mix=0.28,
            attack=0.005,
            release=0.06,
        )
        # Two playful "pun-pun" pouty elastic bounces
        add_chirp(
            buf,
            0.24,
            0.16,
            lambda t, d: 340.0 + 185.0 * math.sin(math.pi * (t / d)) * math.exp(-t * 4.0),
            amp=0.46,
            tri_mix=0.26,
            attack=0.008,
            release=0.055,
        )
        add_chirp(
            buf,
            0.44,
            0.18,
            lambda t, d: 390.0 + 210.0 * math.sin(math.pi * (t / d)) * math.exp(-t * 3.8),
            amp=0.48,
            tri_mix=0.26,
            attack=0.008,
            release=0.065,
        )

    elif kind == "pet_happy":
        # Ultra-light warm wind-chime shimmer + soft low-frequency cat purr vibration
        dur = 1.65
        n = int(dur * SR)
        buf = [0.0] * n
        chimes = [
            (0.00, 880.00, 0.26),   # A5
            (0.09, 1108.73, 0.28),  # C#6
            (0.18, 1318.51, 0.30),  # E6
            (0.28, 1760.00, 0.24),  # A6
        ]
        for st, freq, amp in chimes:
            add_bell_note(buf, st, freq, 0.65, amp=amp, decay=0.24, shimmer=0.20)
        # Soft purr vibration (26Hz base + warm audible harmonics + gentle filtered breath)
        purr_noise = one_pole_lowpass(gen_pink_noise(n, seed=109), 240.0)
        two_pi = 2.0 * math.pi
        for i in range(n):
            t = i / SR
            env = smooth_env(t - 0.14, 1.40, attack=0.18, release=0.35)
            # Purr rhythmic modulation (~26 Hz flutter shaped by slow cozy breath)
            breath = 0.65 + 0.35 * math.sin(two_pi * 1.15 * t)
            flutter = 0.55 + 0.45 * math.sin(two_pi * 26.0 * t)
            warm_body = (
                0.30 * math.sin(two_pi * 52.0 * t)
                + 0.35 * math.sin(two_pi * 78.0 * t)
                + 0.22 * math.sin(two_pi * 104.0 * t)
                + 0.13 * math.sin(two_pi * 130.0 * t)
            )
            buf[i] += env * breath * (0.28 * flutter * warm_body + 0.24 * flutter * purr_noise[i])

    else:
        raise ValueError(f"Unknown SFX kind: {kind}")

    # Soft peak normalize SFX to -3 dBFS before mastering gain staging
    peak = max((abs(x) for x in buf), default=0.0)
    if peak > 1e-6:
        scale = 0.707 / peak
        buf = [max(-0.98, min(0.98, x * scale)) for x in buf]
    return buf


def write_wav_mono(path: Path, samples: list[float]) -> None:
    pcm = bytearray(len(samples) * 2)
    for i, x in enumerate(samples):
        v = int(max(-32767, min(32767, round(x * 32767.0))))
        struct.pack_into("<h", pcm, i * 2, v)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm)


# ---------------------------------------------------------------------------
# ffmpeg / ffprobe Mastering Pipeline
# ---------------------------------------------------------------------------


def run_cmd(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"Command failed ({proc.returncode}): {' '.join(cmd)}\n{proc.stderr[-1000:]}")
    return proc


def probe_audio(ffprobe: str, path: Path) -> dict[str, object]:
    proc = run_cmd(
        [
            ffprobe,
            "-v",
            "error",
            "-show_entries",
            "format=duration,size:stream=codec_name,sample_rate,channels",
            "-of",
            "json",
            str(path),
        ]
    )
    info = json.loads(proc.stdout)
    fmt = info.get("format", {})
    st = (info.get("streams") or [{}])[0]
    return {
        "duration": float(fmt.get("duration", 0.0)),
        "size": int(fmt.get("size", path.stat().st_size)),
        "codec": st.get("codec_name", ""),
        "sample_rate": int(st.get("sample_rate", 0) or 0),
        "channels": int(st.get("channels", 0) or 0),
    }


def measure_loudnorm(ffmpeg: str, path: Path, target_i: float = -16.0, target_tp: float = -1.5) -> dict[str, float]:
    proc = run_cmd(
        [
            ffmpeg,
            "-hide_banner",
            "-i",
            str(path),
            "-af",
            f"loudnorm=I={target_i:.2f}:TP={target_tp:.2f}:LRA=11:print_format=json",
            "-f",
            "null",
            "-",
        ]
    )
    m = re.search(r"\{[^{}]*input_i[^{}]*\}", proc.stderr, re.S)
    if not m:
        raise RuntimeError(f"Failed to parse loudnorm stats for {path}")
    raw = json.loads(m.group(0))
    return {k: float(v) for k, v in raw.items() if k in ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")}


def master_clip(
    ffmpeg: str,
    ffprobe: str,
    spec: ClipSpec,
    dry_wav: Path,
    sfx_wav: Path,
    target_i: float,
    target_tp: float,
    target_sr: int,
    work_dir: Path,
) -> dict[str, object]:
    clean_vocal = work_dir / f"{spec.action_id}_vocal_clean.wav"
    mixed_wav = work_dir / f"{spec.action_id}_mixed.wav"

    # Step 1: De-plasticize dry VOICEVOX vocal
    # Trim dead silence at both ends -> tame 7.8kHz sibilance -> warm 280Hz body -> subtle near-field air
    vocal_filter = ",".join(
        [
            f"aresample={target_sr}",
            "aformat=sample_fmts=fltp:channel_layouts=mono",
            "silenceremove=start_periods=1:start_duration=0.015:start_threshold=-46dB:detection=peak",
            "areverse",
            "silenceremove=start_periods=1:start_duration=0.015:start_threshold=-46dB:detection=peak",
            "areverse",
            "equalizer=f=7800:width_type=q:w=1.5:g=-3.5",
            "equalizer=f=280:width_type=q:w=1.2:g=1.5",
            "aecho=0.8:0.88:18:0.10",
            "afade=t=in:d=0.008",
            "apad=pad_dur=0.06",
        ]
    )
    run_cmd([ffmpeg, "-y", "-hide_banner", "-i", str(dry_wav), "-af", vocal_filter, "-c:a", "pcm_f32le", str(clean_vocal)])

    # Measure vocal & SFX integrated loudness so SFX sits strictly at sfx_db_below_voice (-10..-12 dB)
    v_ln = measure_loudnorm(ffmpeg, clean_vocal, target_i, target_tp)
    s_ln = measure_loudnorm(ffmpeg, sfx_wav, target_i, target_tp)
    sfx_gain_db = (v_ln["input_i"] + spec.sfx_db_below_voice) - s_ln["input_i"]
    sfx_gain_db = max(-28.0, min(6.0, sfx_gain_db))

    # Step 2: Layered mix (SFX leads in by voice_delay_ms, sits -10..-12dB beneath voice)
    delay = spec.voice_delay_ms
    filter_complex = (
        f"[0:a]aresample={target_sr},aformat=channel_layouts=mono,adelay={delay}:all=1[v];"
        f"[1:a]aresample={target_sr},aformat=channel_layouts=mono,volume={sfx_gain_db:.2f}dB[s];"
        f"[v][s]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,"
        f"alimiter=limit=0.95:attack=3:release=40[m]"
    )
    run_cmd(
        [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-i",
            str(clean_vocal),
            "-i",
            str(sfx_wav),
            "-filter_complex",
            filter_complex,
            "-map",
            "[m]",
            "-c:a",
            "pcm_f32le",
            str(mixed_wav),
        ]
    )

    # Step 3: Two-pass loudnorm aligned to jump_excited.m4a reference
    m_ln = measure_loudnorm(ffmpeg, mixed_wav, target_i, target_tp)
    loudnorm_pass2 = (
        f"loudnorm=I={target_i:.2f}:TP={target_tp:.2f}:LRA=11:"
        f"measured_I={m_ln['input_i']:.2f}:measured_TP={m_ln['input_tp']:.2f}:"
        f"measured_LRA={m_ln['input_lra']:.2f}:measured_thresh={m_ln['input_thresh']:.2f}:"
        f"offset={m_ln['target_offset']:.2f}:linear=true:print_format=summary,"
        f"aresample={target_sr}"
    )

    spec.out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = work_dir / f"{spec.action_id}_final{spec.out_path.suffix}"
    if spec.out_path.suffix.lower() == ".mp3":
        encode_args = ["-c:a", "libmp3lame", "-b:a", "160k", "-ar", str(target_sr), "-ac", "1"]
    elif spec.out_path.suffix.lower() == ".m4a":
        encode_args = ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-ar", str(target_sr), "-ac", "1"]
    else:
        raise ValueError(f"Unsupported output extension: {spec.out_path}")

    run_cmd([ffmpeg, "-y", "-hide_banner", "-i", str(mixed_wav), "-af", loudnorm_pass2, *encode_args, str(tmp_out)])
    shutil.move(str(tmp_out), str(spec.out_path))

    info = probe_audio(ffprobe, spec.out_path)
    final_ln = measure_loudnorm(ffmpeg, spec.out_path, target_i, target_tp)
    info["lufs"] = final_ln["input_i"]
    info["tp"] = final_ln["input_tp"]
    info["sfx_gain_db"] = sfx_gain_db
    return info


def main() -> int:
    parser = argparse.ArgumentParser(description="Build VOICEVOX anime girl voice + custom SFX audio assets.")
    parser.add_argument("--base-url", default=VOICEVOX_BASE_URL, help="VOICEVOX engine base URL")
    args = parser.parse_args()

    ffmpeg = find_tool("ffmpeg")
    ffprobe = find_tool("ffprobe")

    if not REFERENCE_CLIP.exists():
        raise FileNotFoundError(f"Reference clip not found: {REFERENCE_CLIP}")

    # 1. Measure baseline loudness & sample rate from jump_excited.m4a (抛小鱼干)
    ref_probe = probe_audio(ffprobe, REFERENCE_CLIP)
    ref_ln = measure_loudnorm(ffmpeg, REFERENCE_CLIP)
    target_i = max(-20.0, min(-13.0, ref_ln["input_i"]))
    target_tp = max(-3.0, min(-1.5, ref_ln["input_tp"]))
    target_sr = int(ref_probe["sample_rate"]) or SR
    print(
        f"[baseline] {REFERENCE_CLIP.name}: I={ref_ln['input_i']:.2f} LUFS, "
        f"TP={ref_ln['input_tp']:.2f} dBTP, sr={target_sr} Hz -> target I={target_i:.2f}, TP={target_tp:.2f}"
    )

    # 2. Resolve VOICEVOX speaker
    sp_name, st_name, sp_id = select_voicevox_speaker(args.base_url)
    print(f"[voicevox] Selected speaker: {sp_name} ({st_name}, id={sp_id})")

    # 3. Synthesize, mix, master, and validate every clip
    failures: list[str] = []
    with tempfile.TemporaryDirectory(prefix="gp-anime-audio-") as tmp:
        work_dir = Path(tmp)
        for spec in CLIPS:
            dry_wav = work_dir / f"{spec.action_id}_dry.wav"
            sfx_wav = work_dir / f"{spec.action_id}_sfx.wav"

            synthesize_voicevox_wav(args.base_url, sp_id, spec.text, dry_wav)
            sfx_samples = synthesize_sfx(spec.sfx_kind)
            write_wav_mono(sfx_wav, sfx_samples)

            info = master_clip(
                ffmpeg=ffmpeg,
                ffprobe=ffprobe,
                spec=spec,
                dry_wav=dry_wav,
                sfx_wav=sfx_wav,
                target_i=target_i,
                target_tp=target_tp,
                target_sr=target_sr,
                work_dir=work_dir,
            )
            dur = float(info["duration"])
            size = int(info["size"])
            rel = spec.out_path.relative_to(REPO_ROOT)
            status = "OK"
            if size < 4000 or not (0.8 <= dur <= 3.0):
                status = "FAIL"
                failures.append(f"{rel}: size={size}B dur={dur:.2f}s out of bounds [0.8s, 3.0s]")
            print(
                f"  [{status}] {str(rel):44s} dur={dur:.2f}s size={size:6d}B "
                f"I={info['lufs']:.2f} TP={info['tp']:.2f} sr={info['sample_rate']}Hz"
            )

    if failures:
        print("\nValidation failures:", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1

    print(f"\nAll {len(CLIPS)} anime audio clips generated and validated successfully.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
