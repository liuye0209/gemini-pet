mod input_hook;

use input_hook::{evaluate_and_apply_click_through, sample_mouse_buttons, HitRect, SharedHitState};
use std::sync::{atomic::Ordering, Arc};
use std::time::Instant;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow,
};

#[cfg(target_os = "macos")]
fn configure_macos_overlay(window: &WebviewWindow, always_on_top: bool) {
    use objc2_app_kit::{
        NSColor, NSFloatingWindowLevel, NSNormalWindowLevel, NSWindow, NSWindowCollectionBehavior,
    };

    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(raw) = win.ns_window() {
            if !raw.is_null() {
                // SAFETY: `ns_window()` returns a valid `NSWindow` pointer on the main thread.
                let ns_window: &NSWindow = unsafe { &*(raw as *const NSWindow) };
                ns_window.setOpaque(false);
                ns_window.setHasShadow(false);
                ns_window.setBackgroundColor(Some(&NSColor::clearColor()));
                ns_window.invalidateShadow();
                ns_window.setHidesOnDeactivate(false);
                ns_window.setAcceptsMouseMovedEvents(true);
                // Canonical macOS floating overlay collection behavior:
                // stays visible across desktop Spaces & fullscreen Spaces, ignores Cmd+Tab cycle,
                // and remains steady during Mission Control without black boxes or shadow ghosting.
                let behavior = NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::IgnoresCycle
                    | NSWindowCollectionBehavior::FullScreenAuxiliary;
                ns_window.setCollectionBehavior(behavior);
                ns_window.setLevel(if always_on_top {
                    NSFloatingWindowLevel
                } else {
                    NSNormalWindowLevel
                });
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn configure_macos_overlay(_window: &WebviewWindow, _always_on_top: bool) {}

fn fit_overlay_to_primary_work_area(window: &WebviewWindow) {
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let area = monitor.work_area();
        let _ = window.set_position(PhysicalPosition::new(area.position.x, area.position.y));
        let _ = window.set_size(PhysicalSize::new(area.size.width, area.size.height));
    }
}

#[tauri::command]
fn set_click_through(
    window: WebviewWindow,
    shared: State<'_, Arc<SharedHitState>>,
    ignore: bool,
) -> Result<(), String> {
    // Guard: re-evaluate live hit & never re-enable click-through while an in-pet/in-HUD drag or press is active
    if ignore {
        let (hit_now, _) = evaluate_and_apply_click_through(&window, &shared, None);
        let blocked = {
            let st = match shared.inner.lock() {
                Ok(g) => g,
                Err(p) => p.into_inner(),
            };
            st.interaction_locked
                || st.active_press_on_pet
                || st.is_native_unlock_active(Instant::now())
        };
        let (left_down, right_down) = sample_mouse_buttons();
        if blocked || hit_now || (left_down || right_down) && !shared.current_ignore.load(Ordering::SeqCst) {
            return Ok(());
        }
    }

    if shared.current_ignore.load(Ordering::SeqCst) == ignore {
        return Ok(());
    }
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|e| format!("Failed to update cursor click-through: {e}"))?;
    shared.current_ignore.store(ignore, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
fn update_hit_regions(
    window: WebviewWindow,
    shared: State<'_, Arc<SharedHitState>>,
    rects: Vec<HitRect>,
    interaction_locked: bool,
    pet_rect: Option<HitRect>,
    overlay_rects: Option<Vec<HitRect>>,
    hud_open: Option<bool>,
) -> Result<(), String> {
    {
        let mut st = match shared.inner.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        st.rects = rects;
        st.interaction_locked = interaction_locked;
        st.pet_rect = pet_rect;
        st.overlay_rects = overlay_rects.unwrap_or_default();
        if let Some(open) = hud_open {
            st.hud_open = open;
            if !open {
                st.native_unlock_until = None;
            }
        }
    }
    evaluate_and_apply_click_through(&window, &shared, None);
    Ok(())
}

#[tauri::command]
fn set_always_on_top(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    window
        .set_always_on_top(enabled)
        .map_err(|e| format!("Failed to update always-on-top: {e}"))?;
    configure_macos_overlay(&window, enabled);
    Ok(())
}

/// Explicitly activates the overlay window so keyboard `Esc` and Chinese IME composition
/// inside the HUD rename input work immediately on macOS Accessory apps.
#[tauri::command]
fn focus_window(
    window: WebviewWindow,
    shared: State<'_, Arc<SharedHitState>>,
) -> Result<(), String> {
    if window.set_ignore_cursor_events(false).is_ok() {
        shared.current_ignore.store(false, Ordering::SeqCst);
    }
    let _ = window.set_focus();

    #[cfg(target_os = "macos")]
    {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSApplication, NSWindow};

        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                let ns_app = NSApplication::sharedApplication(mtm);
                #[allow(deprecated)]
                ns_app.activateIgnoringOtherApps(true);
            }
            if let Ok(raw) = win.ns_window() {
                if !raw.is_null() {
                    let ns_window: &NSWindow = unsafe { &*(raw as *const NSWindow) };
                    ns_window.makeKeyAndOrderFront(None);
                }
            }
        });
    }

    Ok(())
}

/// Restores the transparent overlay cleanly onto the active display/Space from the system tray.
#[tauri::command]
fn restore_overlay(
    window: WebviewWindow,
    shared: State<'_, Arc<SharedHitState>>,
) -> Result<(), String> {
    fit_overlay_to_primary_work_area(&window);
    shared.geom_dirty.store(true, Ordering::SeqCst);
    let _ = window.show();
    let _ = window.set_shadow(false);
    let _ = window.set_visible_on_all_workspaces(true);
    configure_macos_overlay(&window, true);

    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSWindow;

        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(raw) = win.ns_window() {
                if !raw.is_null() {
                    let ns_window: &NSWindow = unsafe { &*(raw as *const NSWindow) };
                    ns_window.orderFrontRegardless();
                    ns_window.invalidateShadow();
                }
            }
        });
    }

    Ok(())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared_hit_state = Arc::new(SharedHitState::new());

    tauri::Builder::default()
        .manage(shared_hit_state.clone())
        .invoke_handler(tauri::generate_handler![
            set_click_through,
            update_hit_regions,
            set_always_on_top,
            focus_window,
            restore_overlay,
            quit_app
        ])
        .setup(move |app| {
            // On macOS, run cleanly as a menu-bar accessory (no blank Dock icon / focus glitches)
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            // Fit transparent frameless overlay cleanly to primary monitor work area (excludes Menu Bar & Dock)
            if let Some(window) = app.get_webview_window("main") {
                fit_overlay_to_primary_work_area(&window);
                let _ = window.set_shadow(false);
                let _ = window.set_always_on_top(true);
                let _ = window.set_visible_on_all_workspaces(true);
                let _ = window.set_ignore_cursor_events(true);
                configure_macos_overlay(&window, true);
            }

            // System Tray Menu (ultimate fallback across Spaces and displays)
            let toggle_item = MenuItem::with_id(app, "toggle", "显示 / 隐藏 Gemini", true, None::<&str>)?;
            let open_hud = MenuItem::with_id(app, "open_hud", "打开 / 关闭星夜控制面板 (HUD)", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let feed_fish = MenuItem::with_id(app, "feed_fish", "抛赛博小鱼干", true, None::<&str>)?;
            let feed_cookie = MenuItem::with_id(app, "feed_cookie", "抛星光曲奇", true, None::<&str>)?;
            let toggle_laser = MenuItem::with_id(app, "toggle_laser", "全屏激光笔（开 / 关）", true, None::<&str>)?;
            let toggle_yarn = MenuItem::with_id(app, "toggle_yarn", "全屏毛线球（抛 / 收）", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let show_zoomies = MenuItem::with_id(app, "show_zoomies", "表演：猫猫跑酷 (Zoomies)", true, None::<&str>)?;
            let show_stretch = MenuItem::with_id(app, "show_stretch", "表演：伸大懒腰打哈欠", true, None::<&str>)?;
            let show_tail = MenuItem::with_id(app, "show_tail_chase", "表演：转圈追尾巴", true, None::<&str>)?;
            let show_dance = MenuItem::with_id(app, "show_hum_dance", "表演：哼歌跳舞连段", true, None::<&str>)?;
            let pose_peek = MenuItem::with_id(app, "pose_peek", "躲猫猫：贴边探头偷看", true, None::<&str>)?;
            let pose_doze = MenuItem::with_id(app, "pose_doze", "趴地打盹 Zzz", true, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let toggle_physics = MenuItem::with_id(app, "toggle_physics", "移动模式：全屏自由 / 底部重力（切换）", true, None::<&str>)?;
            let toggle_dnd = MenuItem::with_id(app, "toggle_dnd", "静音 / 勿扰模式（切换）", true, None::<&str>)?;
            let toggle_top = MenuItem::with_id(app, "toggle_top", "窗口置顶（切换）", true, None::<&str>)?;
            let reset_item = MenuItem::with_id(app, "reset", "一键找回小猫（重置到屏幕中央）", true, None::<&str>)?;
            let sep4 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 Gemini Pet", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &open_hud,
                    &sep1,
                    &feed_fish,
                    &feed_cookie,
                    &toggle_laser,
                    &toggle_yarn,
                    &sep2,
                    &show_zoomies,
                    &show_stretch,
                    &show_tail,
                    &show_dance,
                    &pose_peek,
                    &pose_doze,
                    &sep3,
                    &toggle_physics,
                    &toggle_dnd,
                    &toggle_top,
                    &reset_item,
                    &sep4,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Gemini Pet v2.1.1 — 赛博小猫桌宠")
                .on_menu_event(|app_handle, event| {
                    let id = event.id.as_ref();
                    if id == "quit" {
                        app_handle.exit(0);
                        return;
                    }
                    let _ = app_handle.emit("tray-action", id.to_string());
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            // Start crash-free adaptive HiDPI cursor & zero-IPC click-through tracker
            input_hook::spawn_native_tracker(app.handle().clone(), shared_hit_state.clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running gemini-pet desktop micro-shell");
}
