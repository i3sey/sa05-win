mod diagnostics;
mod models;
mod ping;
mod subscription;
mod updater;
mod vpn;
mod xray_config;

use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio::sync::Mutex;

use crate::models::{
    AppRelease, AppSettings, DiagnosticsReport, PersistedAppState, ProcessItem, ThemePreference,
    VpnConnectionStatus, VpnMode, VpnRuntimeStatus, XrayHost,
};
use crate::ping::PingEngine;
use crate::vpn::{list_running_processes, resolve_resources_dir, VpnController};

pub struct SharedState {
    persisted: Mutex<PersistedAppState>,
    vpn: Arc<VpnController>,
    ping: Arc<PingEngine>,
}

#[tauri::command]
async fn get_app_state(state: State<'_, SharedState>) -> Result<PersistedAppState, String> {
    Ok(state.persisted.lock().await.clone())
}

#[tauri::command]
async fn import_subscription(
    raw_url: String,
    force: bool,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let previous = state.persisted.lock().await.subscription.clone();
    let (updated_sub, _) = subscription::fetch_subscription(&raw_url, &previous, force).await?;

    let mut guard = state.persisted.lock().await;
    guard.subscription = updated_sub;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn refresh_subscription(
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let previous = state.persisted.lock().await.subscription.clone();
    if previous.url.trim().is_empty() {
        return Err("Подписка не настроена".into());
    }
    let (updated_sub, _) =
        subscription::fetch_subscription(&previous.url, &previous, true).await?;

    let mut guard = state.persisted.lock().await;
    guard.subscription = updated_sub;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn select_profile(
    profile_id: String,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let mut guard = state.persisted.lock().await;
    if !guard
        .subscription
        .profiles
        .iter()
        .any(|p| p.id == profile_id)
    {
        return Err("Профиль не найден".into());
    }
    guard.subscription.active_profile_id = profile_id;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn logout_subscription(
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let _ = state.vpn.disconnect().await;
    let mut guard = state.persisted.lock().await;
    guard.subscription = Default::default();
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn update_settings(
    settings: AppSettings,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let mut guard = state.persisted.lock().await;
    guard.settings = settings;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn set_vpn_mode(
    app: AppHandle,
    mode: VpnMode,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let (profile, excluded, was_connected) = {
        let mut guard = state.persisted.lock().await;
        guard.settings.vpn_mode = mode;
        subscription::save_persisted_state(&guard)?;
        let vpn_status = state.vpn.status().await;
        (
            guard.subscription.active_profile().cloned(),
            guard.settings.excluded_processes.clone(),
            vpn_status.status == VpnConnectionStatus::Connected,
        )
    };

    if was_connected {
        if let Some(p) = profile {
            let _ = state.vpn.connect(&app, &p, mode, &excluded).await;
        }
    }
    Ok(state.persisted.lock().await.clone())
}

#[tauri::command]
async fn get_vpn_status(state: State<'_, SharedState>) -> Result<VpnRuntimeStatus, String> {
    Ok(state.vpn.status().await)
}

#[tauri::command]
async fn connect_vpn(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<VpnRuntimeStatus, String> {
    let (profile, mode, excluded) = {
        let guard = state.persisted.lock().await;
        if !guard.subscription.is_authorized() {
            return Err("Сначала добавьте действующую подписку".into());
        }
        let profile = guard
            .subscription
            .active_profile()
            .cloned()
            .ok_or_else(|| "Нет доступных профилей".to_string())?;
        (
            profile,
            guard.settings.vpn_mode,
            guard.settings.excluded_processes.clone(),
        )
    };

    state.vpn.connect(&app, &profile, mode, &excluded).await
}

#[tauri::command]
async fn disconnect_vpn(state: State<'_, SharedState>) -> Result<VpnRuntimeStatus, String> {
    Ok(state.vpn.disconnect().await)
}

#[tauri::command]
async fn list_hosts(state: State<'_, SharedState>) -> Result<Vec<XrayHost>, String> {
    let guard = state.persisted.lock().await;
    let Some(profile) = guard.subscription.active_profile() else {
        return Ok(Vec::new());
    };
    Ok(xray_config::extract_hosts(&profile.json))
}

#[tauri::command]
async fn ping_host(
    app: AppHandle,
    host: XrayHost,
    state: State<'_, SharedState>,
) -> Result<u64, String> {
    let raw_config = {
        let guard = state.persisted.lock().await;
        guard
            .subscription
            .active_profile()
            .map(|p| p.json.clone())
            .ok_or_else(|| "Нет активного профиля".to_string())?
    };
    let res_dir = resolve_resources_dir(&app)?;
    let xray_bin = res_dir.join("xray.exe");
    state
        .ping
        .ping(xray_bin, res_dir, &raw_config, &host)
        .await
}

#[tauri::command]
async fn cancel_ping(state: State<'_, SharedState>) -> Result<(), String> {
    state.ping.cancel();
    Ok(())
}

#[tauri::command]
async fn run_diagnostics(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<DiagnosticsReport, String> {
    let vpn_status = state.vpn.status().await;
    let socks_port = if vpn_status.status == VpnConnectionStatus::Connected {
        vpn_status.socks_port
    } else {
        None
    };
    Ok(diagnostics::run_diagnostics(&app, socks_port).await)
}

#[tauri::command]
async fn get_running_processes() -> Result<Vec<ProcessItem>, String> {
    Ok(list_running_processes())
}

#[tauri::command]
async fn check_for_updates(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<AppRelease, String> {
    let repo = state.persisted.lock().await.settings.update_repo.clone();
    let current = app.package_info().version.to_string();
    updater::check_latest_release(&repo, &current).await
}

#[tauri::command]
async fn install_update(asset_url: String, asset_name: String) -> Result<(), String> {
    updater::download_and_launch_installer(&asset_url, &asset_name).await
}

#[tauri::command]
async fn apply_window_theme(
    app: AppHandle,
    theme: ThemePreference,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let dark = match theme {
            ThemePreference::Dark => Some(true),
            ThemePreference::Light => Some(false),
            ThemePreference::System => None,
        };
        #[cfg(target_os = "windows")]
        {
            let _ = window_vibrancy::apply_mica(&win, dark);
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let persisted = subscription::load_persisted_state();
    let initial_theme = persisted.settings.theme;
    let shared = SharedState {
        persisted: Mutex::new(persisted),
        vpn: Arc::new(VpnController::default()),
        ping: Arc::new(PingEngine::default()),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(shared)
        .setup(move |app| {
            // Apply Windows 11 Mica effect
            if let Some(win) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let dark = match initial_theme {
                        ThemePreference::Dark => Some(true),
                        ThemePreference::Light => Some(false),
                        ThemePreference::System => None,
                    };
                    if window_vibrancy::apply_mica(&win, dark).is_err() {
                        let _ = window_vibrancy::apply_acrylic(&win, None);
                    }
                }
            }

            // Tray icon
            let show_i = MenuItem::with_id(app, "show", "Открыть SA05", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("SA05 VPN");
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => {
                        let vpn = app.state::<SharedState>().vpn.clone();
                        tauri::async_runtime::block_on(async {
                            let _ = vpn.disconnect().await;
                        });
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .build(app)?;

            // Deep link listener for sa05://add/...
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if let Some(parsed) = subscription::parse_deep_link(url.as_str()) {
                        let _ = handle.emit("subscription://deep-link", parsed);
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.app_handle().state::<SharedState>();
                let minimize = tauri::async_runtime::block_on(async {
                    state.persisted.lock().await.settings.minimize_to_tray
                });
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    let vpn = state.vpn.clone();
                    tauri::async_runtime::block_on(async {
                        let _ = vpn.disconnect().await;
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_state,
            import_subscription,
            refresh_subscription,
            select_profile,
            logout_subscription,
            update_settings,
            set_vpn_mode,
            get_vpn_status,
            connect_vpn,
            disconnect_vpn,
            list_hosts,
            ping_host,
            cancel_ping,
            run_diagnostics,
            get_running_processes,
            check_for_updates,
            install_update,
            apply_window_theme,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
