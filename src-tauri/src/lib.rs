mod autostart;
mod diagnostics;
mod drover;
mod models;
mod ping;
mod subscription;
mod updater;
mod vpn;
mod xray_config;

use std::path::PathBuf;
use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio::sync::Mutex;

use crate::models::{
    AppRelease, AppSettings, AutoStartMode, AutoStartStatus, DiagnosticsReport, DroverOverview,
    DroverProxyProtocol, PersistedAppState, ProcessItem, ProfilePorts, ThemePreference,
    VpnConnectionStatus, VpnRuntimeStatus, XrayHost,
};
use crate::ping::PingEngine;
use crate::vpn::{list_running_processes, resolve_resources_dir, VpnController};

pub struct SharedState {
    persisted: Mutex<PersistedAppState>,
    vpn: Arc<VpnController>,
    ping: Arc<PingEngine>,
    tray_toggle_item: std::sync::Mutex<Option<MenuItem<tauri::Wry>>>,
    pending_subscription_url: Mutex<Option<String>>,
    available_update: Mutex<Option<AppRelease>>,
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn tray_tooltip_for_status(status: &VpnRuntimeStatus) -> String {
    match status.status {
        VpnConnectionStatus::Connected => {
            let mode = match (status.tun_enabled, status.system_proxy_enabled) {
                (true, true) => "TUN + Прокси",
                (true, false) => "TUN",
                (false, true) => "Системный прокси",
                (false, false) => "Ядро активно",
            };
            format!("SA05 VPN — Подключён ({mode})")
        }
        VpnConnectionStatus::Connecting => "SA05 VPN — Подключение...".to_string(),
        VpnConnectionStatus::Disconnecting => "SA05 VPN — Отключение...".to_string(),
        VpnConnectionStatus::Error => "SA05 VPN — Ошибка подключения".to_string(),
        VpnConnectionStatus::Disconnected => "SA05 VPN — Отключён".to_string(),
    }
}

fn update_tray_visuals(app: &AppHandle, status: &VpnRuntimeStatus) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(&tray_tooltip_for_status(status)));
    }
    if let Ok(guard) = app.state::<SharedState>().tray_toggle_item.lock() {
        if let Some(item) = guard.as_ref() {
            let text = match status.status {
                VpnConnectionStatus::Connected | VpnConnectionStatus::Connecting => "Отключить VPN",
                _ => "Подключить VPN",
            };
            let _ = item.set_text(text);
        }
    }
}

async fn connect_active_profile(app: &AppHandle) -> Result<VpnRuntimeStatus, String> {
    let state = app.state::<SharedState>();
    let (profile, tun_enabled, system_proxy_enabled, excluded) = {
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
            guard.settings.tun_enabled,
            guard.settings.system_proxy_enabled,
            guard.settings.excluded_processes.clone(),
        )
    };

    let connecting = VpnRuntimeStatus {
        status: VpnConnectionStatus::Connecting,
        tun_enabled,
        system_proxy_enabled,
        running_profile_id: Some(profile.id.clone()),
        running_profile_remarks: Some(profile.remarks.clone()),
        socks_port: None,
        http_port: None,
        error_message: None,
    };
    update_tray_visuals(app, &connecting);

    let res = state
        .vpn
        .connect(app, &profile, tun_enabled, system_proxy_enabled, &excluded)
        .await;
    let latest = state.vpn.status().await;
    update_tray_visuals(app, &latest);
    let _ = app.emit("vpn://status-changed", &latest);
    res
}

fn set_tray_toggle_enabled(app: &AppHandle, enabled: bool) {
    if let Ok(guard) = app.state::<SharedState>().tray_toggle_item.lock() {
        if let Some(item) = guard.as_ref() {
            let _ = item.set_enabled(enabled);
        }
    }
}

#[tauri::command]
async fn get_app_state(state: State<'_, SharedState>) -> Result<PersistedAppState, String> {
    Ok(state.persisted.lock().await.clone())
}

#[tauri::command]
async fn take_pending_subscription(
    state: State<'_, SharedState>,
) -> Result<Option<String>, String> {
    Ok(state.pending_subscription_url.lock().await.take())
}

#[tauri::command]
async fn import_subscription(
    app: AppHandle,
    raw_url: String,
    force: bool,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let previous = state.persisted.lock().await.subscription.clone();
    let (updated_sub, _) = subscription::fetch_subscription(&raw_url, &previous, force).await?;

    let mut guard = state.persisted.lock().await;
    guard.subscription = updated_sub;
    subscription::save_persisted_state(&guard)?;
    set_tray_toggle_enabled(&app, guard.subscription.is_authorized());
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
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let status = state.vpn.disconnect().await;
    update_tray_visuals(&app, &status);
    set_tray_toggle_enabled(&app, false);
    let _ = app.emit("vpn://status-changed", &status);
    let mut guard = state.persisted.lock().await;
    guard.subscription = Default::default();
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn update_settings(
    mut settings: AppSettings,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let prev_mode = state.persisted.lock().await.settings.auto_start_mode;
    settings.auto_start = settings.auto_start_mode != AutoStartMode::Off;

    if settings.auto_start_mode != prev_mode {
        autostart::apply_autostart(settings.auto_start_mode)?;
    } else if settings.auto_start_mode != AutoStartMode::Off {
        autostart::sync_if_enabled(settings.auto_start_mode)?;
    }

    let mut guard = state.persisted.lock().await;
    guard.settings = settings;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn get_autostart_status(state: State<'_, SharedState>) -> Result<AutoStartStatus, String> {
    let mode = state.persisted.lock().await.settings.auto_start_mode;
    Ok(autostart::get_autostart_status(mode))
}

#[tauri::command]
async fn set_vpn_toggles(
    app: AppHandle,
    tun_enabled: bool,
    system_proxy_enabled: bool,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let profile = {
        let guard = state.persisted.lock().await;
        guard.subscription.active_profile().cloned()
    };

    let status = state
        .vpn
        .apply_toggles(&app, profile.as_ref(), tun_enabled, system_proxy_enabled)
        .await?;
    update_tray_visuals(&app, &status);

    let mut guard = state.persisted.lock().await;
    guard.settings.tun_enabled = tun_enabled;
    guard.settings.system_proxy_enabled = system_proxy_enabled;
    subscription::save_persisted_state(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn get_vpn_status(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<VpnRuntimeStatus, String> {
    let status = state.vpn.status().await;
    update_tray_visuals(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn connect_vpn(
    app: AppHandle,
    _state: State<'_, SharedState>,
) -> Result<VpnRuntimeStatus, String> {
    connect_active_profile(&app).await
}

async fn resolve_ports_for_state(state: &State<'_, SharedState>) -> (Option<u16>, Option<u16>, bool) {
    let vpn_status = state.vpn.status().await;
    if vpn_status.status == VpnConnectionStatus::Connected {
        return (vpn_status.socks_port, vpn_status.http_port, true);
    }

    let guard = state.persisted.lock().await;
    if let Some(profile) = guard.subscription.active_profile() {
        if let Ok(validated) = xray_config::validate(&profile.json) {
            let http_port = xray_config::resolve_http_port(&profile.json, validated.socks_port);
            return (Some(validated.socks_port), Some(http_port), false);
        }
    }
    (None, None, false)
}

#[tauri::command]
async fn get_profile_ports(state: State<'_, SharedState>) -> Result<Option<ProfilePorts>, String> {
    let (socks_port, http_port, _) = resolve_ports_for_state(&state).await;
    Ok(match (socks_port, http_port) {
        (Some(s), Some(h)) => Some(ProfilePorts {
            socks_port: s,
            http_port: h,
        }),
        _ => None,
    })
}

#[tauri::command]
async fn get_drover_overview(
    custom_dir: Option<String>,
    state: State<'_, SharedState>,
) -> Result<DroverOverview, String> {
    let (socks_port, http_port, vpn_connected) = resolve_ports_for_state(&state).await;
    Ok(drover::get_overview(
        socks_port,
        http_port,
        vpn_connected,
        custom_dir.as_deref(),
    ))
}

#[tauri::command]
async fn refresh_drover_cache(state: State<'_, SharedState>) -> Result<String, String> {
    let vpn_status = state.vpn.status().await;
    let socks_port = if vpn_status.status == VpnConnectionStatus::Connected {
        vpn_status.socks_port
    } else {
        None
    };
    drover::download_latest_drover(socks_port).await
}

#[tauri::command]
async fn install_drover(
    app_dir: String,
    protocol: DroverProxyProtocol,
    restart_discord: bool,
    force_download: bool,
    state: State<'_, SharedState>,
) -> Result<(), String> {
    let (socks_port, http_port, _) = resolve_ports_for_state(&state).await;
    drover::install_or_reinstall(
        &PathBuf::from(app_dir),
        protocol,
        socks_port,
        http_port,
        restart_discord,
        force_download,
    )
    .await
}

#[tauri::command]
async fn update_drover_proxy(
    app_dir: String,
    protocol: DroverProxyProtocol,
    restart_discord: bool,
    state: State<'_, SharedState>,
) -> Result<(), String> {
    let (socks_port, http_port, _) = resolve_ports_for_state(&state).await;
    drover::update_proxy_config(
        &PathBuf::from(app_dir),
        protocol,
        socks_port,
        http_port,
        restart_discord,
    )
}

#[tauri::command]
async fn uninstall_drover(app_dir: String, restart_discord: bool) -> Result<(), String> {
    drover::uninstall(&PathBuf::from(app_dir), restart_discord)
}

#[tauri::command]
async fn restart_discord(app_dir: String) -> Result<(), String> {
    drover::restart_discord_in_dir(&PathBuf::from(app_dir))
}

#[tauri::command]
async fn open_folder(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("Указанная папка не существует".into());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Не удалось открыть проводник: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn disconnect_vpn(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<VpnRuntimeStatus, String> {
    let status = state.vpn.disconnect().await;
    update_tray_visuals(&app, &status);
    set_tray_toggle_enabled(&app, false);
    let _ = app.emit("vpn://status-changed", &status);
    Ok(status)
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

async fn perform_update_check(app: &AppHandle) -> Result<AppRelease, String> {
    let state = app.state::<SharedState>();
    let repo = state.persisted.lock().await.settings.update_repo.clone();
    let current = app.package_info().version.to_string();
    let release = updater::check_latest_release(&repo, &current).await?;

    let updated_state = {
        let mut guard = state.persisted.lock().await;
        guard.last_update_check_at = updater::current_unix_secs();
        let _ = subscription::save_persisted_state(&guard);
        guard.clone()
    };
    let _ = app.emit("app://persisted-state-changed", &updated_state);

    let next_available = if release.is_newer {
        Some(release.clone())
    } else {
        None
    };
    *state.available_update.lock().await = next_available.clone();
    let _ = app.emit("app://update-available", &next_available);

    Ok(release)
}

#[tauri::command]
async fn check_for_updates(app: AppHandle) -> Result<AppRelease, String> {
    perform_update_check(&app).await
}

#[tauri::command]
async fn get_available_update(state: State<'_, SharedState>) -> Result<Option<AppRelease>, String> {
    Ok(state.available_update.lock().await.clone())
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
    let launch_flags = autostart::parse_launch_flags(std::env::args());
    let pending_subscription_url = std::env::args()
        .skip(1)
        .find_map(|arg| subscription::parse_deep_link(&arg));
    let persisted = subscription::load_persisted_state();
    let initial_theme = persisted.settings.theme;
    let initial_auto_start_mode = persisted.settings.auto_start_mode;
    let initial_auto_connect = persisted.settings.auto_connect;
    let initial_is_authorized = persisted.subscription.is_authorized();
    let initial_tun_enabled = persisted.settings.tun_enabled;

    let _ = autostart::sync_if_enabled(initial_auto_start_mode);

    let shared = SharedState {
        persisted: Mutex::new(persisted),
        vpn: Arc::new(VpnController::default()),
        ping: Arc::new(PingEngine::default()),
        tray_toggle_item: std::sync::Mutex::new(None),
        pending_subscription_url: Mutex::new(pending_subscription_url),
        available_update: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let flags = autostart::parse_launch_flags(&argv);
            if !flags.minimized {
                show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(shared)
        .setup(move |app| {
            // Adapt initial window size to current monitor DPI/resolution & apply Windows 11 Mica effect
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(Some(monitor)) = win.current_monitor() {
                    let scale = monitor.scale_factor();
                    let mon_size = monitor.size();
                    let logical_w = (mon_size.width as f64) / scale;
                    let logical_h = (mon_size.height as f64) / scale;
                    let target_w = 1100.0_f64.min((logical_w - 32.0).max(760.0));
                    let target_h = 800.0_f64.min((logical_h - 68.0).max(540.0));
                    let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
                        target_w, target_h,
                    )));
                    let _ = win.center();
                }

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

                // Keep window hidden (tray-only) when started with --minimized
                if !launch_flags.minimized {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }

            // Tray icon
            let show_i = MenuItem::with_id(app, "show", "Открыть SA05", true, None::<&str>)?;
            let toggle_i = MenuItem::with_id(
                app,
                "toggle",
                if initial_auto_connect && initial_is_authorized {
                    "Отключить VPN"
                } else {
                    "Подключить VPN"
                },
                initial_is_authorized,
                None::<&str>,
            )?;
            let quit_i = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;
            if let Ok(mut slot) = app.state::<SharedState>().tray_toggle_item.lock() {
                *slot = Some(toggle_i.clone());
            }
            let menu = Menu::with_items(app, &[&show_i, &toggle_i, &quit_i])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("SA05 VPN");
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        show_main_window(app);
                    }
                    "toggle" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = handle.state::<SharedState>();
                            let cur = state.vpn.status().await.status;
                            if cur == VpnConnectionStatus::Connected
                                || cur == VpnConnectionStatus::Connecting
                            {
                                let status = state.vpn.disconnect().await;
                                update_tray_visuals(&handle, &status);
                                let _ = handle.emit("vpn://status-changed", &status);
                            } else {
                                let _ = connect_active_profile(&handle).await;
                            }
                        });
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
                        show_main_window(tray.app_handle());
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

            // Auto-connect VPN immediately in Rust so Discord and browsers work right away
            // even when launched minimized to the system tray.
            if initial_auto_connect && initial_is_authorized {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let max_attempts = if launch_flags.autostart && initial_tun_enabled {
                        3
                    } else {
                        1
                    };

                    for attempt in 1..=max_attempts {
                        let state = handle.state::<SharedState>();
                        let status_before = state.vpn.status().await.status;
                        if status_before != VpnConnectionStatus::Disconnected
                            && status_before != VpnConnectionStatus::Error
                        {
                            break;
                        }
                        let seq_before = state.vpn.op_seq();
                        if connect_active_profile(&handle).await.is_ok() {
                            break;
                        }
                        if attempt < max_attempts {
                            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                            // Abort retries if user manually triggered connect/disconnect meanwhile
                            if handle.state::<SharedState>().vpn.op_seq() != seq_before + 1 {
                                break;
                            }
                        }
                    }
                });
            }

            // Periodic automatic update check (every 3 days)
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(4)).await;
                    loop {
                        let (last_check, repo_non_empty) = {
                            let state = handle.state::<SharedState>();
                            let guard = state.persisted.lock().await;
                            (
                                guard.last_update_check_at,
                                !guard.settings.update_repo.trim().is_empty(),
                            )
                        };
                        if repo_non_empty
                            && updater::is_auto_check_due(last_check, updater::current_unix_secs())
                        {
                            let _ = perform_update_check(&handle).await;
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(6 * 60 * 60)).await;
                    }
                });
            }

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
            take_pending_subscription,
            import_subscription,
            refresh_subscription,
            select_profile,
            logout_subscription,
            update_settings,
            get_autostart_status,
            set_vpn_toggles,
            get_vpn_status,
            connect_vpn,
            disconnect_vpn,
            get_profile_ports,
            get_drover_overview,
            refresh_drover_cache,
            install_drover,
            update_drover_proxy,
            uninstall_drover,
            restart_discord,
            open_folder,
            list_hosts,
            ping_host,
            cancel_ping,
            run_diagnostics,
            get_running_processes,
            check_for_updates,
            get_available_update,
            install_update,
            apply_window_theme,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let vpn = app_handle.state::<SharedState>().vpn.clone();
            tauri::async_runtime::block_on(async {
                let _ = vpn.disconnect().await;
            });
        }
    });
}
