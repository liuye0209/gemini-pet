use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCursorPayload {
    pub local_x: f64,
    pub local_y: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetToggleHudPayload {
    pub local_x: f64,
    pub local_y: f64,
    pub trigger: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputActivityPayload {
    pub idle_seconds: f64,
    pub is_typing: bool,
}

pub const PROXIMITY_PAD: f64 = 180.0;
/// Extra safety margin (CSS px) around the pet hit rect for reliable native right-click / Ctrl+click detection.
pub const PET_RIGHT_CLICK_PAD: f64 = 12.0;
/// Native rising-edge debounce window (ms) to prevent bounce triggers.
pub const NATIVE_TOGGLE_DEBOUNCE_MS: u64 = 220;
/// Brief click-through unlock window (ms) while the frontend mounts the HUD after a native right-click.
pub const NATIVE_HUD_UNLOCK_MS: u64 = 350;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HitRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl HitRect {
    #[inline]
    pub fn contains(&self, px: f64, py: f64) -> bool {
        self.width > 0.0
            && self.height > 0.0
            && px >= self.x
            && px <= self.x + self.width
            && py >= self.y
            && py <= self.y + self.height
    }

    #[inline]
    pub fn contains_padded(&self, px: f64, py: f64, pad: f64) -> bool {
        self.width > 0.0
            && self.height > 0.0
            && px >= self.x - pad
            && px <= self.x + self.width + pad
            && py >= self.y - pad
            && py <= self.y + self.height + pad
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HitEvalOutcome {
    pub hit_now: bool,
    pub near_now: bool,
    pub want_ignore: bool,
    pub trigger_hud_toggle: bool,
    pub trigger_kind: &'static str,
}

#[derive(Default)]
pub struct NativeHitState {
    pub interaction_locked: bool,
    pub rects: Vec<HitRect>,
    pub pet_rect: Option<HitRect>,
    pub overlay_rects: Vec<HitRect>,
    pub hud_open: bool,
    pub last_local_x: f64,
    pub last_local_y: f64,
    pub has_cursor: bool,
    pub was_btn_down: bool,
    pub was_left_down: bool,
    pub was_right_down: bool,
    pub active_press_on_pet: bool,
    pub last_native_toggle_at: Option<Instant>,
    pub native_unlock_until: Option<Instant>,
}

impl NativeHitState {
    #[inline]
    pub fn is_native_unlock_active(&self, now: Instant) -> bool {
        self.native_unlock_until.map_or(false, |until| now < until)
    }

    pub fn evaluate_step(
        &mut self,
        live_cursor: Option<(f64, f64)>,
        left_down: bool,
        right_down: bool,
        ctrl_down: bool,
        window_visible: bool,
        cur_ignore: bool,
        now: Instant,
    ) -> HitEvalOutcome {
        if let Some((lx, ly)) = live_cursor {
            self.last_local_x = lx;
            self.last_local_y = ly;
            self.has_cursor = true;
        }

        let has_rects = !self.rects.is_empty();
        let (hit, near, over_overlay, hit_pet_for_toggle) = if self.has_cursor && has_rects {
            let lx = self.last_local_x;
            let ly = self.last_local_y;
            let hit = self.rects.iter().any(|r| r.contains(lx, ly));
            let near = hit
                || self
                    .rects
                    .iter()
                    .any(|r| r.contains_padded(lx, ly, PROXIMITY_PAD));
            let over_overlay = self.overlay_rects.iter().any(|r| r.contains(lx, ly));
            let pet_rect = self.pet_rect.or_else(|| self.rects.first().copied());
            let hit_pet_for_toggle = !over_overlay
                && pet_rect.map_or(false, |r| r.contains_padded(lx, ly, PET_RIGHT_CLICK_PAD));
            (hit, near, over_overlay, hit_pet_for_toggle)
        } else {
            (false, false, false, false)
        };

        let right_rising = right_down && !self.was_right_down;
        let ctrl_left_rising = left_down && !self.was_left_down && ctrl_down;
        let secondary_rising = right_rising || ctrl_left_rising;
        let trigger_kind = if right_rising {
            "right_click"
        } else {
            "ctrl_click"
        };
        self.was_left_down = left_down;
        self.was_right_down = right_down;

        let debounce_ok = self.last_native_toggle_at.map_or(true, |prev| {
            now.saturating_duration_since(prev) >= Duration::from_millis(NATIVE_TOGGLE_DEBOUNCE_MS)
        });
        let trigger_hud_toggle =
            window_visible && secondary_rising && hit_pet_for_toggle && debounce_ok;

        if trigger_hud_toggle {
            self.last_native_toggle_at = Some(now);
            if !self.hud_open {
                self.native_unlock_until = Some(now + Duration::from_millis(NATIVE_HUD_UNLOCK_MS));
            }
        }

        if let Some(until) = self.native_unlock_until {
            if now >= until {
                self.native_unlock_until = None;
            }
        }

        let any_btn_down = left_down || right_down;
        if !any_btn_down {
            self.was_btn_down = false;
            self.active_press_on_pet = false;
        } else if !self.was_btn_down {
            // Rising edge (mouse button just pressed): evaluate fresh hit_now at current live coordinates
            // instead of locking onto a stale cur_ignore=true from a previous outer sleep tick.
            self.was_btn_down = true;
            self.active_press_on_pet =
                self.interaction_locked || hit || over_overlay || trigger_hud_toggle;
        } else if self.interaction_locked || trigger_hud_toggle {
            self.active_press_on_pet = true;
        }

        let native_unlock_active = self.is_native_unlock_active(now);
        let want_ignore = if self.interaction_locked || native_unlock_active {
            false
        } else if any_btn_down {
            !self.active_press_on_pet
        } else if has_rects {
            !hit
        } else {
            cur_ignore
        };

        HitEvalOutcome {
            hit_now: hit,
            near_now: near,
            want_ignore,
            trigger_hud_toggle,
            trigger_kind,
        }
    }
}

pub struct SharedHitState {
    pub inner: Mutex<NativeHitState>,
    pub current_ignore: AtomicBool,
    pub geom_dirty: AtomicBool,
}

impl SharedHitState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(NativeHitState::default()),
            current_ignore: AtomicBool::new(true),
            geom_dirty: AtomicBool::new(true),
        }
    }
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(source_state_id: i32, event_type: u32) -> f64;
    fn CGEventSourceButtonState(source_state_id: i32, button: u32) -> bool;
    fn CGEventSourceFlagsState(source_state_id: i32) -> u64;
}

/// Safe, zero-permission macOS mouse & Control-modifier probe (`left_down`, `right_down`, `ctrl_down`).
#[cfg(target_os = "macos")]
pub fn sample_mouse_input() -> (bool, bool, bool) {
    // kCGEventSourceStateCombinedSessionState = 0
    // kCGMouseButtonLeft = 0, kCGMouseButtonRight = 1
    // kCGEventFlagMaskControl = 0x00040000 (1 << 18)
    const K_CG_EVENT_FLAG_MASK_CONTROL: u64 = 0x0004_0000;
    unsafe {
        (
            CGEventSourceButtonState(0, 0),
            CGEventSourceButtonState(0, 1),
            (CGEventSourceFlagsState(0) & K_CG_EVENT_FLAG_MASK_CONTROL) != 0,
        )
    }
}

#[cfg(not(target_os = "macos"))]
pub fn sample_mouse_input() -> (bool, bool, bool) {
    (false, false, false)
}

/// Safe, zero-permission macOS mouse button probe (`left_down`, `right_down`).
pub fn sample_mouse_buttons() -> (bool, bool) {
    let (left, right, _) = sample_mouse_input();
    (left, right)
}

fn sample_window_local_cursor(window: &WebviewWindow) -> Option<(f64, f64)> {
    let origin = window
        .inner_position()
        .or_else(|_| window.outer_position())
        .ok()?;
    let scale = window
        .scale_factor()
        .ok()
        .filter(|s| *s > 0.0)
        .unwrap_or(1.0);
    let cursor = window.cursor_position().ok()?;
    Some((
        (cursor.x - origin.x as f64) / scale,
        (cursor.y - origin.y as f64) / scale,
    ))
}

/// Evaluates click-through and native right-click / Ctrl+click HUD toggle directly in Rust.
/// Returns `(is_hitting_now, is_near_hit_zone)`.
pub fn evaluate_and_apply_click_through(
    window: &WebviewWindow,
    shared: &SharedHitState,
    cursor_override: Option<(f64, f64)>,
) -> (bool, bool) {
    let (left_down, right_down, ctrl_down) = sample_mouse_input();
    let (was_left, was_right) = {
        let st = match shared.inner.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        (st.was_left_down, st.was_right_down)
    };
    let secondary_rising_hint =
        (right_down && !was_right) || (left_down && !was_left && ctrl_down);

    // On an actual right-click / Ctrl+click rising edge, sample fresh window origin/scale & visibility
    // without touching the main thread on normal idle/motion ticks.
    let live_cursor = if secondary_rising_hint {
        sample_window_local_cursor(window).or(cursor_override)
    } else {
        cursor_override.or_else(|| sample_window_local_cursor(window))
    };
    let window_visible = if secondary_rising_hint {
        window.is_visible().unwrap_or(true)
    } else {
        true
    };

    let cur_ignore = shared.current_ignore.load(Ordering::SeqCst);
    let now = Instant::now();
    let (outcome, local_x, local_y) = {
        let mut st = match shared.inner.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let outcome = st.evaluate_step(
            live_cursor,
            left_down,
            right_down,
            ctrl_down,
            window_visible,
            cur_ignore,
            now,
        );
        (outcome, st.last_local_x, st.last_local_y)
    };

    if outcome.want_ignore != cur_ignore {
        if window.set_ignore_cursor_events(outcome.want_ignore).is_ok() {
            shared
                .current_ignore
                .store(outcome.want_ignore, Ordering::SeqCst);
        }
    }

    if outcome.trigger_hud_toggle {
        let _ = window.app_handle().emit(
            "pet-toggle-hud",
            PetToggleHudPayload {
                local_x,
                local_y,
                trigger: outcome.trigger_kind,
            },
        );
    }

    (outcome.hit_now, outcome.near_now)
}

/// Safe, zero-panic, zero-key-content macOS idle & typing rhythm probe.
/// Falls back cleanly to cursor-motion idle time if macOS restricts HID counters.
#[cfg(target_os = "macos")]
fn sample_os_idle_and_typing(fallback_idle_sec: f64) -> (f64, bool) {
    // kCGEventSourceStateCombinedSessionState = 0
    // kCGEventLeftMouseDown = 1, kCGEventMouseMoved = 5, kCGEventKeyDown = 10
    let (key_sec, mouse_move_sec, click_sec) = unsafe {
        (
            CGEventSourceSecondsSinceLastEventType(0, 10),
            CGEventSourceSecondsSinceLastEventType(0, 5),
            CGEventSourceSecondsSinceLastEventType(0, 1),
        )
    };

    let valid_key = key_sec.is_finite() && key_sec >= 0.0 && key_sec < 86_400.0;
    let valid_mouse = mouse_move_sec.is_finite() && mouse_move_sec >= 0.0 && mouse_move_sec < 86_400.0;
    let valid_click = click_sec.is_finite() && click_sec >= 0.0 && click_sec < 86_400.0;

    let mut min_idle = fallback_idle_sec;
    if valid_key {
        min_idle = min_idle.min(key_sec);
    }
    if valid_mouse {
        min_idle = min_idle.min(mouse_move_sec);
    }
    if valid_click {
        min_idle = min_idle.min(click_sec);
    }

    let is_typing = valid_key && key_sec < 2.8;
    (min_idle.max(0.0), is_typing)
}

#[cfg(not(target_os = "macos"))]
fn sample_os_idle_and_typing(fallback_idle_sec: f64) -> (f64, bool) {
    (fallback_idle_sec.max(0.0), false)
}

/// Spawns a crash-free, permission-safe adaptive HiDPI cursor & zero-IPC click-through tracker:
/// - Evaluates padded pet/HUD hit rects & native right-click / Ctrl+click HUD toggle directly in Rust
/// - Locks click-through OFF natively while mouse button is held or HUD is opening
/// - Inside/near pet/HUD (<=180px) or pressing button: 8ms (~125Hz) to prevent WindowServer leak-through
/// - Active pointer motion elsewhere: 12ms (~83Hz) for instant wake-on-approach
/// - Stationary far from pet/HUD (>1.0s): 50ms (~20Hz) to preserve 1-2% idle CPU
/// - Emits `local-cursor-move` to WebView ONLY when cursor actually moves (>=0.5px)
pub fn spawn_native_tracker(app: AppHandle, shared: Arc<SharedHitState>) {
    thread::spawn(move || {
        let mut last_x = f64::NAN;
        let mut last_y = f64::NAN;
        let mut cached_origin: Option<(f64, f64)> = None;
        let mut cached_scale: f64 = 1.0;
        let mut window_hidden = false;
        let mut last_geom_refresh = Instant::now() - Duration::from_secs(5);
        let mut last_cursor_motion = Instant::now();
        let mut last_activity_emit = Instant::now();
        let mut last_hit = false;
        let mut last_near = false;

        loop {
            let sleep_ms = if window_hidden {
                250
            } else {
                let (left_down, right_down) = sample_mouse_buttons();
                if last_hit || last_near || left_down || right_down {
                    8
                } else if last_cursor_motion.elapsed() < Duration::from_millis(1000) {
                    12
                } else {
                    50
                }
            };
            thread::sleep(Duration::from_millis(sleep_ms));

            let Some(window) = app.get_webview_window("main") else {
                continue;
            };

            if window_hidden
                || cached_origin.is_none()
                || shared.geom_dirty.swap(false, Ordering::SeqCst)
                || last_geom_refresh.elapsed() >= Duration::from_millis(500)
            {
                last_geom_refresh = Instant::now();
                window_hidden = !window.is_visible().unwrap_or(true);
                if !window_hidden {
                    let pos_res = window.inner_position().or_else(|_| window.outer_position());
                    if let (Ok(origin), Ok(scale)) = (pos_res, window.scale_factor()) {
                        cached_origin = Some((origin.x as f64, origin.y as f64));
                        cached_scale = if scale > 0.0 { scale } else { 1.0 };
                    }
                }
            }

            if window_hidden {
                last_hit = false;
                last_near = false;
                continue;
            }

            if let (Some((origin_x, origin_y)), Ok(cursor)) = (cached_origin, window.cursor_position()) {
                let local_x = (cursor.x - origin_x) / cached_scale;
                let local_y = (cursor.y - origin_y) / cached_scale;

                let (hit_now, near_now) =
                    evaluate_and_apply_click_through(&window, &shared, Some((local_x, local_y)));
                last_hit = hit_now;
                last_near = near_now;

                let moved = last_x.is_nan()
                    || (local_x - last_x).abs() >= 0.5
                    || (local_y - last_y).abs() >= 0.5;

                if moved {
                    last_x = local_x;
                    last_y = local_y;
                    last_cursor_motion = Instant::now();
                    let _ = app.emit("local-cursor-move", LocalCursorPayload { local_x, local_y });
                }
            } else {
                last_hit = false;
                last_near = false;
            }

            // Emit lightweight idle / typing rhythm sample at 1Hz
            if last_activity_emit.elapsed() >= Duration::from_secs(1) {
                last_activity_emit = Instant::now();
                let fallback_idle = last_cursor_motion.elapsed().as_secs_f64();
                let (idle_seconds, is_typing) = sample_os_idle_and_typing(fallback_idle);
                let _ = app.emit(
                    "system-input-activity",
                    InputActivityPayload {
                        idle_seconds,
                        is_typing,
                    },
                );
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_state() -> NativeHitState {
        let pet = HitRect {
            x: 400.0,
            y: 300.0,
            width: 184.0,
            height: 184.0,
        };
        NativeHitState {
            rects: vec![pet],
            pet_rect: Some(pet),
            ..NativeHitState::default()
        }
    }

    #[test]
    fn right_click_rising_edge_on_pet_or_safety_margin_triggers_and_unlocks_click_through() {
        let mut st = sample_state();
        let t0 = Instant::now();

        // Right-click inside the 12px safety margin outside pet_rect (x = 400 - 10 = 390)
        // even when cur_ignore was previously true (simulating rapid cursor move onto pet)
        let out = st.evaluate_step(Some((390.0, 350.0)), false, true, false, true, true, t0);
        assert!(out.trigger_hud_toggle);
        assert_eq!(out.trigger_kind, "right_click");
        assert!(!out.want_ignore, "click-through must unlock immediately");

        // Holding right button must NOT re-trigger
        let held = st.evaluate_step(
            Some((390.0, 350.0)),
            false,
            true,
            false,
            true,
            false,
            t0 + Duration::from_millis(20),
        );
        assert!(!held.trigger_hud_toggle);
        assert!(!held.want_ignore);

        // Release and immediately re-press inside 220ms debounce -> suppressed
        let _ = st.evaluate_step(
            Some((450.0, 350.0)),
            false,
            false,
            false,
            true,
            false,
            t0 + Duration::from_millis(40),
        );
        let bounce = st.evaluate_step(
            Some((450.0, 350.0)),
            false,
            true,
            false,
            true,
            false,
            t0 + Duration::from_millis(120),
        );
        assert!(!bounce.trigger_hud_toggle);

        // Release and press after 220ms debounce -> triggers again cleanly
        let _ = st.evaluate_step(
            Some((450.0, 350.0)),
            false,
            false,
            false,
            true,
            false,
            t0 + Duration::from_millis(230),
        );
        let second = st.evaluate_step(
            Some((450.0, 350.0)),
            false,
            true,
            false,
            true,
            false,
            t0 + Duration::from_millis(260),
        );
        assert!(second.trigger_hud_toggle);
    }

    #[test]
    fn ctrl_left_click_rising_edge_triggers_but_pressing_ctrl_mid_drag_does_not() {
        let mut st = sample_state();
        let t0 = Instant::now();

        // Start plain left drag on pet
        let drag_start = st.evaluate_step(Some((450.0, 350.0)), true, false, false, true, false, t0);
        assert!(!drag_start.trigger_hud_toggle);

        // Press Ctrl while left button is ALREADY held -> must NOT trigger HUD toggle
        let ctrl_mid_drag = st.evaluate_step(
            Some((460.0, 360.0)),
            true,
            false,
            true,
            true,
            false,
            t0 + Duration::from_millis(30),
        );
        assert!(!ctrl_mid_drag.trigger_hud_toggle);

        // Release left button, then fresh Ctrl+LeftClick -> triggers
        let _ = st.evaluate_step(
            Some((460.0, 360.0)),
            false,
            false,
            true,
            true,
            false,
            t0 + Duration::from_millis(60),
        );
        let ctrl_click = st.evaluate_step(
            Some((460.0, 360.0)),
            true,
            false,
            true,
            true,
            false,
            t0 + Duration::from_millis(90),
        );
        assert!(ctrl_click.trigger_hud_toggle);
        assert_eq!(ctrl_click.trigger_kind, "ctrl_click");
    }

    #[test]
    fn right_click_inside_hud_overlay_or_when_hidden_or_outside_never_triggers() {
        let mut st = sample_state();
        let hud = HitRect {
            x: 590.0,
            y: 260.0,
            width: 292.0,
            height: 420.0,
        };
        st.rects.push(hud);
        st.overlay_rects.push(hud);
        st.hud_open = true;
        let t0 = Instant::now();

        // Point (592, 350) is within +12px of pet_rect (400+184+12=596) AND inside HUD overlay
        let on_hud = st.evaluate_step(Some((592.0, 350.0)), false, true, false, true, false, t0);
        assert!(!on_hud.trigger_hud_toggle);
        assert!(!on_hud.want_ignore);

        // Reset button, test hidden window over pet -> never triggers
        let _ = st.evaluate_step(Some((450.0, 350.0)), false, false, false, false, false, t0);
        let hidden = st.evaluate_step(
            Some((450.0, 350.0)),
            false,
            true,
            false,
            false,
            true,
            t0 + Duration::from_millis(300),
        );
        assert!(!hidden.trigger_hud_toggle);

        // Reset button, test far outside pet -> never triggers and stays click-through
        let _ = st.evaluate_step(Some((100.0, 100.0)), false, false, false, true, true, t0);
        let outside = st.evaluate_step(
            Some((100.0, 100.0)),
            false,
            true,
            false,
            true,
            true,
            t0 + Duration::from_millis(600),
        );
        assert!(!outside.trigger_hud_toggle);
        assert!(outside.want_ignore);
    }
}
