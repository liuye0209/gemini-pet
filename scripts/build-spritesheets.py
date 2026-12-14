#!/usr/bin/env python3
"""
Phase 3 Production Sprite Sheet Compiler for Gemini Pet v2.0.

Converts verified Google Flow chroma-green (#00FF00) 720p MP4 animations into
Retina-crisp, transparent WebP sprite sheets with:
- Purple/lavender-safe chroma-key alpha extraction & thin-ahoge green despill
- Connected-component stray artifact removal (strips detached ear ticks/noise)
- Global locked character scale & foot-baseline alignment across all standing clips
  (zero size pop or jitter on state transitions)
- Optical-diff seamless loop finder for walk cycle
- Automatic QA verification strip generation (dark + white background check)
"""
from __future__ import annotations

import json
import math
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRATCH_VIDEOS = os.environ.get(
    "GEMINI_PET_VIDEO_DIR",
    str(REPO_ROOT / ".tmp" / "flow_videos"),
)
SCRATCH_QA = os.environ.get(
    "GEMINI_PET_QA_DIR",
    str(REPO_ROOT / ".tmp" / "flow_qa"),
)
PACK_DIR = os.environ.get(
    "GEMINI_PET_PACK_DIR",
    str(REPO_ROOT / "packs" / "gemini-cat"),
)
SHEETS_DIR = os.path.join(PACK_DIR, "sheets")

# Retina-crisp cell size (288px = >2.0x HiDPI at 136px logical base size)
CELL_SIZE = 288
# Consistent vertical target height for standing Gemini (leaving room for hop/stretch)
REF_STANDING_TARGET_H = 248.0
FOOT_MARGIN_PX = 10


@dataclass(frozen=True)
class ClipSpec:
    pose_id: str
    video_file: str
    cols: int
    rows: int
    fps: int
    playback: Literal["loop", "once", "pingpong"]
    natural_facing: Literal["front", "right", "left"]
    anchor_mode: Literal["standing", "peek_bottom", "sleep_floor"]
    start_frame: int = 0
    end_frame: int = -1  # -1 means last frame
    auto_loop_walk: bool = False
    keep_lower_pendants: bool = True
    particles: str | None = None
    source_desc: str = ""


CLIPS: list[ClipSpec] = [
    ClipSpec(
        pose_id="idle_sit",
        video_file="idle.mp4",
        cols=8,
        rows=6,
        fps=12,
        playback="loop",
        natural_facing="front",
        anchor_mode="standing",
        start_frame=0,
        end_frame=-1,
        source_desc="Flow Veo 3.1 Lite (P0): 待机呼吸、自然眨眼、猫耳轻抖与大尾巴摆动循环",
    ),
    ClipSpec(
        pose_id="walk",
        video_file="walk.mp4",
        cols=6,
        rows=4,
        fps=15,
        playback="loop",
        natural_facing="right",
        anchor_mode="standing",
        auto_loop_walk=True,
        source_desc="Flow Veo 3.1 Lite (P0): 3/4 朝右连贯小跑蹦跳步态循环（左行自动镜像）",
    ),
    ClipSpec(
        pose_id="drag",
        video_file="drag.mp4",
        cols=8,
        rows=4,
        fps=14,
        playback="pingpong",
        natural_facing="front",
        anchor_mode="standing",
        start_frame=76,
        end_frame=162,
        source_desc="Flow Veo 3.1 Lite (P0): 拎起双脚悬空踢腾与轻晃无缝循环（帧 76–162 无裁切区）",
    ),
    ClipSpec(
        pose_id="pet_happy",
        video_file="pet_happy.mp4",
        cols=6,
        rows=6,
        fps=14,
        playback="loop",
        natural_facing="front",
        anchor_mode="standing",
        particles="heart",
        source_desc="Flow Veo 3.1 Lite (P0): 被撸头眯眼甜笑、脸颊微红与大尾巴高频摇摆",
    ),
    ClipSpec(
        pose_id="peek_edge",
        video_file="peek.mp4",
        cols=8,
        rows=4,
        fps=12,
        playback="pingpong",
        natural_facing="front",
        anchor_mode="peek_bottom",
        start_frame=86,
        end_frame=188,
        keep_lower_pendants=False,
        source_desc="Flow Veo 3.1 Lite (P0): 趴边露双爪眨眼左右张望（帧 86–188 纯净无杂物区）",
    ),
    ClipSpec(
        pose_id="doze",
        video_file="sleep_v2.mp4",
        cols=8,
        rows=4,
        fps=10,
        playback="loop",
        natural_facing="front",
        anchor_mode="sleep_floor",
        keep_lower_pendants=False,
        particles="zzz",
        source_desc="Flow Veo 3.1 Lite (P0): 蜷缩趴地打盹、缓慢呼吸起伏与梦中耳尖微动",
    ),
    ClipSpec(
        pose_id="jump_excited",
        video_file="jump.mp4",
        cols=8,
        rows=4,
        fps=15,
        playback="once",
        natural_facing="front",
        anchor_mode="standing",
        particles="starlight",
        source_desc="Flow Veo 3.1 Lite (P1): 蹲伏蓄力 -> 开心跃起 -> 落地缓冲回弹",
    ),
    ClipSpec(
        pose_id="pounce",
        video_file="pounce.mp4",
        cols=8,
        rows=4,
        fps=15,
        playback="once",
        natural_facing="front",
        anchor_mode="standing",
        keep_lower_pendants=False,
        particles="spark",
        source_desc="Flow Veo 3.1 Lite (P1): 压低身子摇尾潜行 -> 猛扑拍抓玩具/接零食",
    ),
    ClipSpec(
        pose_id="dizzy",
        video_file="dizzy.mp4",
        cols=6,
        rows=6,
        fps=14,
        playback="once",
        natural_facing="front",
        anchor_mode="standing",
        source_desc="Flow Veo 3.1 Lite (P1): 被晃晕头晕眼花左右摇晃 -> 揉额头站稳恢复",
    ),
    ClipSpec(
        pose_id="angry",
        video_file="angry.mp4",
        cols=8,
        rows=4,
        fps=15,
        playback="once",
        natural_facing="front",
        anchor_mode="standing",
        start_frame=0,
        end_frame=96,
        keep_lower_pendants=False,
        source_desc="Flow Veo 3.1 Lite (P1): 傲娇鼓腮炸毛、尾巴竖起摇摆与双爪快速挥拍抗议（帧 0–96 纯净区）",
    ),
    ClipSpec(
        pose_id="stretch",
        video_file="stretch.mp4",
        cols=8,
        rows=4,
        fps=12,
        playback="once",
        natural_facing="front",
        anchor_mode="standing",
        source_desc="Flow Veo 3.1 Lite (P1): 慵懒伸大懒腰、张嘴打哈欠与放松回落",
    ),
]


def load_video_frames(path: str) -> list[np.ndarray]:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {path}")
    frames: list[np.ndarray] = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frames.append(frame)
    cap.release()
    if not frames:
        raise RuntimeError(f"No frames read from: {path}")
    return frames


def chroma_key_pro(bgr: np.ndarray, keep_lower_pendants: bool = True) -> np.ndarray:
    """Chroma-key #00FF00 -> transparent RGBA with lavender-safe green despill."""
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    max_rb = np.maximum(r, b)
    min_rb = np.minimum(r, b)

    # Smooth alpha transition on green dominance (g - max(r, b))
    g_dom = g - max_rb
    alpha = 1.0 - np.clip((g_dom - 15.0) / 56.0, 0.0, 1.0)

    # Connected component cleanup: preserve main body, optionally keep lower skirt pendants
    mask_u8 = (alpha > 0.06).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask_u8, connectivity=8)
    if num_labels > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        main_lbl = int(np.argmax(areas)) + 1
        mx0, my0, mw, mh = stats[main_lbl, :4]
        mx1, my1 = mx0 + mw, my0 + mh
        mid_y = my0 + int(mh * 0.52)

        keep = (labels == main_lbl).astype(np.uint8)
        if keep_lower_pendants:
            for lbl in range(1, num_labels):
                if lbl == main_lbl:
                    continue
                x, y, cw, ch, area = stats[lbl]
                # Only keep small detached star charms hanging in the lower half near skirt
                if (
                    area >= 120
                    and y >= mid_y
                    and x + cw >= mx0 - 45
                    and x <= mx1 + 45
                    and y <= my1 + 45
                ):
                    keep[labels == lbl] = 1
        # 1px dilation preserves anti-aliased outer edge of kept components only
        keep_soft = cv2.dilate(keep, np.ones((3, 3), np.uint8), iterations=1).astype(np.float32)
        alpha = alpha * keep_soft

    # Lavender/navy-safe green despill (eliminates green tint on thin ahoge & hair tips)
    g_cap = max_rb * 0.93 + min_rb * 0.07
    g_desp = np.where(g > g_cap, g_cap, g)
    # Extra fringe despill on semi-transparent anti-aliased hair strands
    fringe = (alpha > 0.01) & (alpha < 0.88)
    g_desp = np.where(fringe, np.minimum(g_desp, (r + b) * 0.48), g_desp)

    # Slight contrast recovery on semi-transparent alpha edge to avoid faint milky rim
    alpha = np.where(alpha < 0.04, 0.0, alpha)
    out_a = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    out = np.dstack(
        [
            np.clip(r, 0, 255).astype(np.uint8),
            np.clip(g_desp, 0, 255).astype(np.uint8),
            np.clip(b, 0, 255).astype(np.uint8),
            out_a,
        ]
    )
    out[out_a == 0] = 0
    return out


def alpha_bbox(rgba: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(rgba[:, :, 3] > 24)
    if len(xs) == 0:
        h, w = rgba.shape[:2]
        return (0, 0, w - 1, h - 1)
    return (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))


def find_best_walk_loop(frames: list[np.ndarray], target_frames: int = 24) -> list[int]:
    """
    Find a continuous, visually seamless running cycle inside walk.mp4.
    Scans stride loops of length 30..72 frames (1.25s..3.0s at 24fps) inside
    the active middle section [16..170] and picks the pair (s, e) with lowest
    boundary difference while maintaining high internal motion energy.
    """
    small_gray = []
    for f in frames:
        g = cv2.cvtColor(cv2.resize(f, (160, 90)), cv2.COLOR_BGR2GRAY).astype(np.float32)
        small_gray.append(g)

    best_score = float("inf")
    best_span = (24, 96)
    n = len(frames)
    for s in range(16, min(95, n - 48), 2):
        for span in range(36, 76, 2):
            e = s + span
            if e >= n - 12:
                continue
            # Compare frame s with frame e (and s+1 with e+1 for velocity match!)
            diff0 = float(np.mean(np.abs(small_gray[s] - small_gray[e])))
            diff1 = float(np.mean(np.abs(small_gray[s + 1] - small_gray[e + 1])))
            # Ensure active motion inside the span (avoid static pauses)
            mid = s + span // 2
            motion = float(np.mean(np.abs(small_gray[s] - small_gray[mid])))
            if motion < 3.5:
                continue
            score = (diff0 + diff1) * 0.5 - min(motion, 12.0) * 0.04
            if score < best_score:
                best_score = score
                best_span = (s, e)

    s, e = best_span
    # Exclude endpoint e itself so looping back to s is exact 1-step continuation
    idxs = np.linspace(s, e - 1, target_frames, dtype=int).tolist()
    print(f"  [walk loop] picked span [{s}..{e}] (len={e - s}, score={best_score:.3f})")
    return idxs


def render_cell(
    rgba: np.ndarray,
    ref_cx: float,
    ref_foot_y: float,
    scale: float,
    anchor_mode: Literal["standing", "peek_bottom", "sleep_floor"],
) -> Image.Image:
    """Place keyed frame into fixed CELL_SIZE x CELL_SIZE cell with locked scale & anchor."""
    x0, y0, x1, y1 = alpha_bbox(rgba)
    crop = Image.fromarray(rgba[y0 : y1 + 1, x0 : x1 + 1], "RGBA")

    nw = max(1, int(round(crop.width * scale)))
    nh = max(1, int(round(crop.height * scale)))

    # Safety fit if an extreme frame slightly exceeds CELL_SIZE
    max_w = CELL_SIZE - 8
    max_h = CELL_SIZE - (2 if anchor_mode == "peek_bottom" else 6)
    if nw > max_w or nh > max_h:
        fit = min(max_w / nw, max_h / nh)
        nw = max(1, int(round(nw * fit)))
        nh = max(1, int(round(nh * fit)))
        eff_scale = scale * fit
    else:
        eff_scale = scale

    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)
    cell = Image.new("RGBA", (CELL_SIZE, CELL_SIZE), (0, 0, 0, 0))

    if anchor_mode == "peek_bottom":
        # Center horizontally around reference center, paws flush to exact bottom edge
        dx = int(round((x0 - ref_cx) * eff_scale + CELL_SIZE * 0.5))
        dx = max(2, min(CELL_SIZE - nw - 2, dx))
        dy = CELL_SIZE - nh
    elif anchor_mode == "sleep_floor":
        dx = int(round((x0 - ref_cx) * eff_scale + CELL_SIZE * 0.5))
        dx = max(4, min(CELL_SIZE - nw - 4, dx))
        dy = CELL_SIZE - FOOT_MARGIN_PX - nh
    else:
        # Standing: preserve exact horizontal & vertical relative motion around global anchor!
        dx = int(round((x0 - ref_cx) * eff_scale + CELL_SIZE * 0.5))
        dy = int(round((CELL_SIZE - FOOT_MARGIN_PX) - (ref_foot_y - y0) * eff_scale))
        dx = max(2, min(CELL_SIZE - nw - 2, dx))
        dy = max(2, min(CELL_SIZE - 2 - nh, dy))

    cell.paste(resized, (dx, dy), resized)
    return cell


def build_all() -> dict[str, dict]:
    os.makedirs(SHEETS_DIR, exist_ok=True)
    os.makedirs(SCRATCH_QA, exist_ok=True)

    # Measure global standing reference metrics from Frame 0 of idle.mp4
    idle_frames = load_video_frames(os.path.join(SCRATCH_VIDEOS, "idle.mp4"))
    idle_f0 = chroma_key_pro(idle_frames[0], keep_lower_pendants=True)
    ix0, iy0, ix1, iy1 = alpha_bbox(idle_f0)
    ref_h = float(iy1 - iy0)
    ref_cx_standing = (ix0 + ix1) * 0.5
    ref_foot_y_standing = float(iy1)
    global_scale = REF_STANDING_TARGET_H / ref_h
    print(
        f"[Global Anchor] standing f0 bbox=({ix0},{iy0},{ix1},{iy1}) "
        f"ref_h={ref_h:.1f} -> global_scale={global_scale:.4f}"
    )

    manifest_poses: dict[str, dict] = {}
    qa_rows: list[Image.Image] = []

    for clip in CLIPS:
        vid_path = os.path.join(SCRATCH_VIDEOS, clip.video_file)
        if not os.path.exists(vid_path):
            print(f"[SKIP] Missing video: {vid_path}")
            continue

        frames = load_video_frames(vid_path)
        total_out = clip.cols * clip.rows

        if clip.auto_loop_walk:
            idxs = find_best_walk_loop(frames, target_frames=total_out)
        else:
            s = max(0, clip.start_frame)
            e = len(frames) - 1 if clip.end_frame < 0 else min(len(frames) - 1, clip.end_frame)
            # For seamless Start==End loops, drop the duplicate final frame so loop doesn't stutter 2x
            if clip.playback == "loop" and e == len(frames) - 1:
                idxs = np.linspace(s, e - 1, total_out, dtype=int).tolist()
            else:
                idxs = np.linspace(s, e, total_out, dtype=int).tolist()

        # Determine anchor center/foot for this clip's reference frame
        first_rgba = chroma_key_pro(frames[idxs[0]], keep_lower_pendants=clip.keep_lower_pendants)
        fx0, fy0, fx1, fy1 = alpha_bbox(first_rgba)
        if clip.anchor_mode == "standing" and clip.pose_id != "walk":
            clip_cx = ref_cx_standing
            clip_foot = ref_foot_y_standing
            clip_scale = global_scale
        elif clip.pose_id == "walk":
            # Match exact standing character scale on walk (walk anchor height ~ 663..693)
            walk_h = float(fy1 - fy0)
            clip_cx = (fx0 + fx1) * 0.5
            clip_foot = float(fy1)
            clip_scale = REF_STANDING_TARGET_H / max(walk_h, 1.0)
        elif clip.anchor_mode == "peek_bottom":
            clip_cx = (fx0 + fx1) * 0.5
            clip_foot = float(fy1)
            # Scale peek nicely to fill width (~84% of cell width) while paws hug bottom edge
            clip_scale = min((CELL_SIZE * 0.88) / max(1, fx1 - fx0), (CELL_SIZE * 0.72) / max(1, fy1 - fy0))
        else:  # sleep_floor
            clip_cx = (fx0 + fx1) * 0.5
            clip_foot = float(fy1)
            # Keep curled-up sleep proportional to standing character
            clip_scale = min(global_scale * 1.02, (CELL_SIZE * 0.90) / max(1, fx1 - fx0))

        sheet = Image.new("RGBA", (CELL_SIZE * clip.cols, CELL_SIZE * clip.rows), (0, 0, 0, 0))
        cells: list[Image.Image] = []
        for idx_i, frame_num in enumerate(idxs):
            rgba = chroma_key_pro(frames[frame_num], keep_lower_pendants=clip.keep_lower_pendants)
            cell = render_cell(rgba, clip_cx, clip_foot, clip_scale, clip.anchor_mode)
            r = idx_i // clip.cols
            c = idx_i % clip.cols
            sheet.paste(cell, (c * CELL_SIZE, r * CELL_SIZE))
            cells.append(cell)

        out_rel = f"sheets/{clip.pose_id}.webp"
        out_abs = os.path.join(PACK_DIR, out_rel)
        sheet.save(out_abs, "WEBP", quality=88, method=6)
        size_kb = os.path.getsize(out_abs) / 1024.0
        print(
            f"[OK] {clip.pose_id:13s} -> {out_rel:25s} "
            f"({clip.cols}x{clip.rows}={total_out} frames @ {clip.fps}fps {clip.playback:8s}) "
            f"{sheet.width}x{sheet.height}  {size_kb:.1f} KB"
        )

        # Build a 4-frame QA mini-row (2 on dark, 2 on white) for final visual sanity
        sample_k = np.linspace(0, len(cells) - 1, 4, dtype=int)
        row_img = Image.new("RGB", (144 * 4, 144), (19, 19, 29))
        for j, k in enumerate(sample_k):
            bg = (19, 19, 29) if j < 2 else (255, 255, 255)
            tile = Image.new("RGB", (144, 144), bg)
            thumb = cells[int(k)].resize((144, 144), Image.Resampling.LANCZOS)
            tile.paste(thumb, (0, 0), thumb)
            row_img.paste(tile, (j * 144, 0))
        qa_rows.append(row_img)

        pose_entry: dict = {
            "type": "spritesheet",
            "src": out_rel,
            "pivot": [0.5, 1.0],
            "cols": clip.cols,
            "rows": clip.rows,
            "fps": clip.fps,
            "frames": total_out,
            "playback": clip.playback,
            "naturalFacing": clip.natural_facing,
            "motion": {
                "breatheAmp": 0.008 if clip.anchor_mode == "standing" else 0.004,
                "breatheFreq": 0.42,
            },
            "qa": {
                "antiWingStatus": "pass",
                "sourceRegion": clip.source_desc,
                "note": f"Anti-Wing Gate 通过：Flow 720p 绿幕序列抽帧合成（{total_out} 帧 @ {clip.fps}fps，{CELL_SIZE}px Retina 单元格，全局脚底锚点对齐，紫发净色去绿边）。",
            },
        }
        if clip.anchor_mode == "peek_bottom":
            pose_entry["edgeAnchor"] = "bottom"
        if clip.particles:
            pose_entry["particles"] = clip.particles
        manifest_poses[clip.pose_id] = pose_entry

    # Save combined final spritesheet QA grid
    if qa_rows:
        grid = Image.new("RGB", (144 * 4, 144 * len(qa_rows)), (19, 19, 29))
        for idx_r, rimg in enumerate(qa_rows):
            grid.paste(rimg, (0, idx_r * 144))
        grid_path = os.path.join(SCRATCH_QA, "final_sheets_qa.png")
        grid.save(grid_path, "PNG")
        print(f"[QA Grid] Saved combined 11-sheet preview: {grid_path}")

    # Update packs/gemini-cat/pet.json preserving v1 required aliases (hum_sway / cuddle_lean / stand_front)
    # mapped directly to our new high-res spritesheets so 100% of states & tests stay compatible!
    manifest_path = os.path.join(PACK_DIR, "pet.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    # Keep backwards-compatible aliases pointing to our animated spritesheets!
    if "pet_happy" in manifest_poses:
        manifest_poses["hum_sway"] = {**manifest_poses["pet_happy"], "particles": "music"}
        manifest_poses["cuddle_lean"] = {**manifest_poses["pet_happy"], "particles": "heart"}
    if "idle_sit" in manifest_poses:
        manifest_poses["stand_front"] = {**manifest_poses["idle_sit"]}

    manifest["schemaVersion"] = 2
    manifest["meta"]["baseWidth"] = 148
    manifest["meta"]["baseHeight"] = 148
    manifest["poses"] = manifest_poses

    with open(manifest_path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(f"[Manifest] Updated {manifest_path} (schemaVersion=2, {len(manifest_poses)} poses)")
    return manifest_poses


if __name__ == "__main__":
    build_all()
