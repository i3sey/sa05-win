mod autostart;
mod diagnostics;
mod drover;
mod logs;
mod models;
mod ping;
mod subscription;
mod updater;
mod vpn;
mod xray_config;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use tauri::{
    image::Image,
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio::sync::{Mutex, Semaphore};

use crate::models::{
    AppRelease, AppSettings, AutoStartMode, AutoStartStatus, DiagnosticsReport, DroverOverview,
    DroverProxyProtocol, HostPingResult, LogEntry, PersistedAppState, ProcessItem,
    ProfilePingResult, ProfilePorts, ThemePreference, VpnConnectionStatus, VpnRuntimeStatus,
    VpnTrafficStats, XrayHost,
};
use crate::ping::PingEngine;
use crate::vpn::{list_running_processes, resolve_resources_dir, VpnController};

pub struct TrayIconCache {
    disconnected: Image<'static>,
    connected: Image<'static>,
    busy: Image<'static>,
    error: Image<'static>,
}

pub struct SharedState {
    persisted: Mutex<PersistedAppState>,
    vpn: Arc<VpnController>,
    ping: Arc<PingEngine>,
    tray_toggle_item: std::sync::Mutex<Option<MenuItem<tauri::Wry>>>,
    tray_icons: std::sync::Mutex<Option<TrayIconCache>>,
    pending_subscription_url: Mutex<Option<String>>,
    available_update: Mutex<Option<AppRelease>>,
    mica_active: std::sync::atomic::AtomicBool,
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Composites a crisp circular status dot with a contrast ring in the bottom-right corner
/// of the base RGBA tray icon.
fn render_tray_icon_with_badge(
    base_rgba: &[u8],
    width: u32,
    height: u32,
    badge: Option<[u8; 4]>,
) -> Vec<u8> {
    let mut out = base_rgba.to_vec();
    let Some(color) = badge else {
        return out;
    };
    if width < 8 || height < 8 || out.len() != (width as usize) * (height as usize) * 4 {
        return out;
    }

    let min_dim = width.min(height) as f32;
    let radius = (min_dim * 0.21).max(3.0);
    let border = (min_dim * 0.065).max(1.2);
    let cx = width as f32 - radius - 1.5;
    let cy = height as f32 - radius - 1.5;

    for y in 0..height {
        for x in 0..width {
            let dx = x as f32 + 0.5 - cx;
            let dy = y as f32 + 0.5 - cy;
            let dist = (dx * dx + dy * dy).sqrt();
            let idx = ((y * width + x) * 4) as usize;
            if dist <= radius {
                out[idx] = color[0];
                out[idx + 1] = color[1];
                out[idx + 2] = color[2];
                out[idx + 3] = color[3];
            } else if dist <= radius + border {
                // Dark contrast halo for legibility on both light and dark taskbars
                out[idx] = 20;
                out[idx + 1] = 20;
                out[idx + 2] = 24;
                out[idx + 3] = 235;
            }
        }
    }
    out
}

fn init_tray_icon_cache(app: &AppHandle) -> Option<TrayIconCache> {
    let base = app.default_window_icon()?;
    let w = base.width();
    let h = base.height();
    let rgba = base.rgba();

    Some(TrayIconCache {
        disconnected: Image::new_owned(
            render_tray_icon_with_badge(rgba, w, h, None),
            w,
            h,
        ),
        connected: Image::new_owned(
            render_tray_icon_with_badge(rgba, w, h, Some([52, 208, 88, 255])),
            w,
            h,
        ),
        busy: Image::new_owned(
            render_tray_icon_with_badge(rgba, w, h, Some([247, 201, 72, 255])),
            w,
            h,
        ),
        error: Image::new_owned(
            render_tray_icon_with_badge(rgba, w, h, Some([244, 91, 91, 255])),
            w,
            h,
        ),
    })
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
            let srv = status
                .running_profile_remarks
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|s| format!(" • {s}"))
                .unwrap_or_default();
            format!("SA05 VPN — Подключён ({mode}){srv}")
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
        if let Ok(cache_guard) = app.state::<SharedState>().tray_icons.lock() {
            if let Some(cache) = cache_guard.as_ref() {
                let icon = match status.status {
                    VpnConnectionStatus::Connected => cache.connected.clone(),
                    VpnConnectionStatus::Connecting | VpnConnectionStatus::Disconnecting => {
                        cache.busy.clone()
                    }
                    VpnConnectionStatus::Error => cache.error.clone(),
                    VpnConnectionStatus::Disconnected => cache.disconnected.clone(),
                };
                let _ = tray.set_icon(Some(icon));
            }
        }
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

fn build_tray_menu_sync(
    app: &AppHandle,
    persisted: &PersistedAppState,
    vpn_status: &VpnRuntimeStatus,
) -> tauri::Result<Menu<tauri::Wry>> {
    let is_auth = persisted.subscription.is_authorized();
    let is_active = matches!(
        vpn_status.status,
        VpnConnectionStatus::Connected | VpnConnectionStatus::Connecting
    );

    let show_i = MenuItem::with_id(app, "show", "Открыть SA05", true, None::<&str>)?;
    let toggle_i = MenuItem::with_id(
        app,
        "toggle",
        if is_active {
            "Отключить VPN"
        } else {
            "Подключить VPN"
        },
        is_auth,
        None::<&str>,
    )?;
    if let Ok(mut slot) = app.state::<SharedState>().tray_toggle_item.lock() {
        *slot = Some(toggle_i.clone());
    }

    let tun = persisted.settings.tun_enabled;
    let proxy = persisted.settings.system_proxy_enabled;
    let m_core = CheckMenuItem::with_id(
        app,
        "mode:core",
        "Только ядро",
        is_auth,
        !tun && !proxy,
        None::<&str>,
    )?;
    let m_proxy = CheckMenuItem::with_id(
        app,
        "mode:proxy",
        "Системный прокси",
        is_auth,
        !tun && proxy,
        None::<&str>,
    )?;
    let m_tun = CheckMenuItem::with_id(
        app,
        "mode:tun",
        "TUN (Wintun)",
        is_auth,
        tun && !proxy,
        None::<&str>,
    )?;
    let m_both = CheckMenuItem::with_id(
        app,
        "mode:both",
        "TUN + Прокси",
        is_auth,
        tun && proxy,
        None::<&str>,
    )?;
    let mode_sub = SubmenuBuilder::with_id(app, "sub-mode", "Режим работы")
        .item(&m_core)
        .item(&m_proxy)
        .item(&m_tun)
        .item(&m_both)
        .build()?;

    let mut srv_builder = SubmenuBuilder::with_id(app, "sub-server", "Сервер");
    if is_auth {
        let active_id = persisted
            .subscription
            .active_profile()
            .map(|p| p.id.as_str())
            .unwrap_or("");
        for prof in persisted.subscription.profiles.iter().take(25) {
            let item = CheckMenuItem::with_id(
                app,
                format!("profile:{}", prof.id),
                &prof.remarks,
                true,
                prof.id == active_id,
                None::<&str>,
            )?;
            srv_builder = srv_builder.item(&item);
        }
    } else {
        let empty_i = MenuItem::with_id(app, "srv-none", "Нет подписки", false, None::<&str>)?;
        srv_builder = srv_builder.item(&empty_i);
    }
    let srv_sub = srv_builder.build()?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_i = MenuItem::with_id(app, "quit", "Выйти", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[&show_i, &toggle_i, &sep1, &mode_sub, &srv_sub, &sep2, &quit_i],
    )
}

async fn refresh_tray_menu(app: &AppHandle) {
    let state = app.state::<SharedState>();
    let persisted = state.persisted.lock().await.clone();
    let vpn_status = state.vpn.status().await;
    if let Some(tray) = app.tray_by_id("main-tray") {
        if let Ok(menu) = build_tray_menu_sync(app, &persisted, &vpn_status) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    update_tray_visuals(app, &vpn_status);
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
        connected_at: None,
        error_message: None,
    };
    update_tray_visuals(app, &connecting);
    let _ = app.emit("vpn://status-changed", &connecting);

    let res = state
        .vpn
        .connect(app, &profile, tun_enabled, system_proxy_enabled, &excluded)
        .await;
    let latest = state.vpn.status().await;
    refresh_tray_menu(app).await;
    let _ = app.emit("vpn://status-changed", &latest);
    res
}

async fn select_profile_and_maybe_reconnect(
    app: &AppHandle,
    profile_id: String,
) -> Result<PersistedAppState, String> {
    let state = app.state::<SharedState>();
    let next_state = {
        let mut guard = state.persisted.lock().await;
        if !guard
            .subscription
            .profiles
            .iter()
            .any(|p| p.id == profile_id)
        {
            return Err("Профиль не найден".into());
        }
        guard.subscription.active_profile_id = profile_id.clone();
        subscription::save_persisted_state(&guard)?;
        guard.clone()
    };

    let current = state.vpn.status().await;
    let should_reconnect = matches!(
        current.status,
        VpnConnectionStatus::Connected | VpnConnectionStatus::Connecting
    ) && current.running_profile_id.as_deref() != Some(profile_id.as_str());

    if should_reconnect {
        connect_active_profile(app).await?;
    } else {
        refresh_tray_menu(app).await;
    }

    Ok(next_state)
}

async fn apply_vpn_toggles_and_save(
    app: &AppHandle,
    tun_enabled: bool,
    system_proxy_enabled: bool,
) -> Result<PersistedAppState, String> {
    let state = app.state::<SharedState>();
    let (profile, excluded) = {
        let guard = state.persisted.lock().await;
        (
            guard.subscription.active_profile().cloned(),
            guard.settings.excluded_processes.clone(),
        )
    };

    match state
        .vpn
        .apply_toggles(
            app,
            profile.as_ref(),
            tun_enabled,
            system_proxy_enabled,
            &excluded,
        )
        .await
    {
        Ok(status) => {
            let updated = {
                let mut guard = state.persisted.lock().await;
                guard.settings.tun_enabled = tun_enabled;
                guard.settings.system_proxy_enabled = system_proxy_enabled;
                subscription::save_persisted_state(&guard)?;
                guard.clone()
            };

            refresh_tray_menu(app).await;
            let _ = app.emit("vpn://status-changed", &status);
            Ok(updated)
        }
        Err(err) => {
            // Preserve the user's TUN preference when elevation is needed so clicking
            // "Relaunch as administrator" immediately starts with TUN enabled.
            if tun_enabled && !vpn::is_running_as_admin() {
                let updated = {
                    let mut guard = state.persisted.lock().await;
                    guard.settings.tun_enabled = true;
                    guard.settings.system_proxy_enabled = system_proxy_enabled;
                    let _ = subscription::save_persisted_state(&guard);
                    guard.clone()
                };
                refresh_tray_menu(app).await;
                let _ = app.emit("app://persisted-state-changed", &updated);
            }
            Err(err)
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

    let updated = {
        let mut guard = state.persisted.lock().await;
        guard.subscription = updated_sub;
        subscription::save_persisted_state(&guard)?;
        guard.clone()
    };
    refresh_tray_menu(&app).await;
    Ok(updated)
}

#[tauri::command]
async fn refresh_subscription(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let previous = state.persisted.lock().await.subscription.clone();
    if previous.url.trim().is_empty() {
        return Err("Подписка не настроена".into());
    }
    let (updated_sub, _) =
        subscription::fetch_subscription(&previous.url, &previous, true).await?;

    let updated = {
        let mut guard = state.persisted.lock().await;
        guard.subscription = updated_sub;
        subscription::save_persisted_state(&guard)?;
        guard.clone()
    };
    refresh_tray_menu(&app).await;
    Ok(updated)
}

#[tauri::command]
async fn select_profile(
    app: AppHandle,
    profile_id: String,
) -> Result<PersistedAppState, String> {
    select_profile_and_maybe_reconnect(&app, profile_id).await
}

#[tauri::command]
async fn logout_subscription(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<PersistedAppState, String> {
    let status = state.vpn.disconnect().await;
    let _ = app.emit("vpn://status-changed", &status);
    let updated = {
        let mut guard = state.persisted.lock().await;
        guard.subscription = Default::default();
        subscription::save_persisted_state(&guard)?;
        guard.clone()
    };
    refresh_tray_menu(&app).await;
    Ok(updated)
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
) -> Result<PersistedAppState, String> {
    apply_vpn_toggles_and_save(&app, tun_enabled, system_proxy_enabled).await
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
    refresh_tray_menu(&app).await;
    let _ = app.emit("vpn://status-changed", &status);
    Ok(status)
}

#[tauri::command]
fn get_is_admin() -> bool {
    vpn::is_running_as_admin()
}

#[tauri::command]
async fn relaunch_as_admin(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let _ = state.vpn.disconnect().await;
    vpn::relaunch_as_admin()?;
    tauri_plugin_single_instance::destroy(&app);
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn get_vpn_logs(state: State<'_, SharedState>) -> Vec<LogEntry> {
    state.vpn.logs()
}

#[tauri::command]
fn clear_vpn_logs(state: State<'_, SharedState>) {
    state.vpn.clear_logs();
}

#[tauri::command]
async fn build_support_report(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<String, String> {
    let version = app.package_info().version.to_string();
    let is_admin = vpn::is_running_as_admin();
    let mica = state.mica_active.load(std::sync::atomic::Ordering::Relaxed);
    let win_build = {
        #[cfg(target_os = "windows")]
        {
            windows_build_number()
                .map(|b| b.to_string())
                .unwrap_or_else(|| "unknown".to_string())
        }
        #[cfg(not(target_os = "windows"))]
        {
            "non-windows".to_string()
        }
    };
    let vpn_status = state.vpn.status().await;
    let settings = state.persisted.lock().await.settings.clone();
    let logs = state.vpn.logs();

    let resources_summary = match resolve_resources_dir(&app) {
        Ok(dir) => {
            let files = ["xray.exe", "tun2socks.exe", "wintun.dll", "geoip.dat", "geosite.dat"];
            let status: Vec<String> = files
                .iter()
                .map(|name| {
                    let p = dir.join(name);
                    if p.is_file() {
                        format!("{name}:ok")
                    } else {
                        format!("{name}:missing")
                    }
                })
                .collect();
            format!("Resources: {} ({})", dir.display(), status.join(", "))
        }
        Err(e) => format!("Resources: error ({e})"),
    };

    let mut lines = vec![
        format!("SA05 v{version}"),
        format!("Windows build: {win_build} (Mica: {mica}, Admin: {is_admin})"),
        resources_summary,
        format!(
            "VPN status: {:?} | TUN: {} | SystemProxy: {} | Exclusions: {}",
            vpn_status.status,
            settings.tun_enabled,
            settings.system_proxy_enabled,
            settings.excluded_processes.len()
        ),
    ];
    if let Some(err) = vpn_status.error_message {
        lines.push(format!("Last error: {err}"));
    }
    lines.push("--- Logs ---".to_string());
    if logs.is_empty() {
        lines.push("(логов пока нет)".to_string());
    } else {
        for entry in logs {
            lines.push(format!("[{}] {}", entry.source, entry.line));
        }
    }
    Ok(lines.join("\n"))
}

#[tauri::command]
async fn get_traffic_stats(state: State<'_, SharedState>) -> Result<VpnTrafficStats, String> {
    Ok(state.vpn.traffic_stats().await)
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
async fn ping_all_hosts(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<Vec<HostPingResult>, String> {
    let raw_config = {
        let guard = state.persisted.lock().await;
        guard
            .subscription
            .active_profile()
            .map(|p| p.json.clone())
            .ok_or_else(|| "Нет активного профиля".to_string())?
    };
    let hosts = xray_config::extract_hosts(&raw_config);
    let res_dir = resolve_resources_dir(&app)?;
    let xray_bin = res_dir.join("xray.exe");
    let cancel = state.ping.start_batch_cancel();
    let sem = Arc::new(Semaphore::new(3));

    let mut handles = Vec::with_capacity(hosts.len());
    for host in hosts {
        let sem_c = sem.clone();
        let ping_c = state.ping.clone();
        let app_c = app.clone();
        let xray_c = xray_bin.clone();
        let res_c = res_dir.clone();
        let cfg_c = raw_config.clone();
        let cancel_c = cancel.clone();
        handles.push(tauri::async_runtime::spawn(async move {
            let _permit = sem_c.acquire_owned().await.ok();
            let res = match ping_c
                .ping_with_cancel(xray_c, res_c, &cfg_c, &host, cancel_c)
                .await
            {
                Ok(ms) => HostPingResult {
                    host_id: host.id.clone(),
                    delay_ms: Some(ms),
                    error: None,
                },
                Err(e) => HostPingResult {
                    host_id: host.id.clone(),
                    delay_ms: None,
                    error: Some(e),
                },
            };
            let _ = app_c.emit("ping://host-result", &res);
            res
        }));
    }

    let mut out = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(item) = h.await {
            out.push(item);
        }
    }
    Ok(out)
}

#[tauri::command]
async fn ping_all_profiles(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<Vec<ProfilePingResult>, String> {
    let profiles = {
        let guard = state.persisted.lock().await;
        guard.subscription.profiles.clone()
    };
    let res_dir = resolve_resources_dir(&app)?;
    let xray_bin = res_dir.join("xray.exe");
    let cancel = state.ping.start_batch_cancel();
    let sem = Arc::new(Semaphore::new(3));

    let mut handles = Vec::with_capacity(profiles.len());
    for profile in profiles {
        let sem_c = sem.clone();
        let ping_c = state.ping.clone();
        let app_c = app.clone();
        let xray_c = xray_bin.clone();
        let res_c = res_dir.clone();
        let cancel_c = cancel.clone();
        handles.push(tauri::async_runtime::spawn(async move {
            let _permit = sem_c.acquire_owned().await.ok();
            let hosts = xray_config::extract_hosts(&profile.json);
            let res = if let Some(host) = hosts.first() {
                match ping_c
                    .ping_with_cancel(xray_c, res_c, &profile.json, host, cancel_c)
                    .await
                {
                    Ok(ms) => ProfilePingResult {
                        profile_id: profile.id.clone(),
                        delay_ms: Some(ms),
                        error: None,
                    },
                    Err(e) => ProfilePingResult {
                        profile_id: profile.id.clone(),
                        delay_ms: None,
                        error: Some(e),
                    },
                }
            } else {
                ProfilePingResult {
                    profile_id: profile.id.clone(),
                    delay_ms: None,
                    error: Some("Нет удалённых хостов".to_string()),
                }
            };
            let _ = app_c.emit("ping://profile-result", &res);
            res
        }));
    }

    let mut out = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(item) = h.await {
            out.push(item);
        }
    }
    Ok(out)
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

fn is_windows_11_build(build: u32) -> bool {
    build >= 22000
}

#[cfg(target_os = "windows")]
fn windows_build_number() -> Option<u32> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let cv = hklm
        .open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion")
        .ok()?;
    let raw: String = cv.get_value("CurrentBuildNumber").ok()?;
    raw.trim().parse::<u32>().ok()
}

fn supports_windows_mica() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows_build_number()
            .map(is_windows_11_build)
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn is_system_dark_theme() -> bool {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) =
            hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize")
        {
            if let Ok(light) = key.get_value::<u32, _>("AppsUseLightTheme") {
                return light == 0;
            }
        }
        false
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn resolve_is_dark(theme: ThemePreference) -> bool {
    match theme {
        ThemePreference::Dark => true,
        ThemePreference::Light => false,
        ThemePreference::System => is_system_dark_theme(),
    }
}

fn solid_fallback_bg(is_dark: bool) -> tauri::window::Color {
    if is_dark {
        tauri::window::Color(32, 32, 32, 255)
    } else {
        tauri::window::Color(243, 243, 243, 255)
    }
}

fn to_tauri_theme(theme: ThemePreference) -> Option<tauri::Theme> {
    match theme {
        ThemePreference::Dark => Some(tauri::Theme::Dark),
        ThemePreference::Light => Some(tauri::Theme::Light),
        ThemePreference::System => None,
    }
}

/// Applies Windows 11 Mica when supported, or falls back to a native opaque
/// Fluent background + titlebar theme on Windows 10 (avoiding `apply_acrylic`,
/// which causes severe drag lag and near-zero alpha transparency on Windows 10).
fn apply_backdrop_and_theme(
    win: &tauri::WebviewWindow,
    theme: ThemePreference,
    allow_mica: bool,
) -> bool {
    let _ = win.set_theme(to_tauri_theme(theme));

    #[cfg(target_os = "windows")]
    if allow_mica {
        let dark = match theme {
            ThemePreference::Dark => Some(true),
            ThemePreference::Light => Some(false),
            ThemePreference::System => None,
        };
        if window_vibrancy::apply_mica(win, dark).is_ok() {
            return true;
        }
    }

    let _ = allow_mica;
    let _ = win.set_background_color(Some(solid_fallback_bg(resolve_is_dark(theme))));
    false
}

#[tauri::command]
fn is_mica_active(state: State<'_, SharedState>) -> bool {
    state.mica_active.load(std::sync::atomic::Ordering::Relaxed)
}

#[tauri::command]
async fn apply_window_theme(
    app: AppHandle,
    theme: ThemePreference,
    state: State<'_, SharedState>,
) -> Result<bool, String> {
    let allow_mica = supports_windows_mica();
    if let Some(win) = app.get_webview_window("main") {
        let mica_ok = apply_backdrop_and_theme(&win, theme, allow_mica);
        state
            .mica_active
            .store(mica_ok, std::sync::atomic::Ordering::Relaxed);
        return Ok(mica_ok);
    }
    Ok(state.mica_active.load(std::sync::atomic::Ordering::Relaxed))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(wait_pid) = vpn::parse_wait_for_exit_pid(std::env::args()) {
        vpn::wait_for_process_exit(wait_pid, 5000);
    }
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
        tray_icons: std::sync::Mutex::new(None),
        pending_subscription_url: Mutex::new(pending_subscription_url),
        available_update: Mutex::new(None),
        mica_active: std::sync::atomic::AtomicBool::new(false),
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
            // Recover from abrupt termination (orphaned Windows proxy / Wintun routes)
            if let Some(recovery_msg) = vpn::cleanup_orphaned_network_state() {
                app.state::<SharedState>().vpn.log_app(&recovery_msg);
            }

            // Create the main window conditionally: transparent + Mica on Windows 11,
            // opaque native surface on Windows 10 (avoiding Acrylic drag lag & over-transparency).
            let want_mica = supports_windows_mica();
            if let Some(mut win_cfg) = app.config().app.windows.first().cloned() {
                win_cfg.transparent = want_mica;
                if !want_mica {
                    win_cfg.background_color =
                        Some(solid_fallback_bg(resolve_is_dark(initial_theme)));
                }

                let win = tauri::WebviewWindowBuilder::from_config(app.handle(), &win_cfg)?
                    .initialization_script(format!(
                        "window.__SA05_MICA__ = {};",
                        if want_mica { "true" } else { "false" }
                    ))
                    .build()?;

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

                let mica_ok = apply_backdrop_and_theme(&win, initial_theme, want_mica);
                app.state::<SharedState>()
                    .mica_active
                    .store(mica_ok, std::sync::atomic::Ordering::Relaxed);

                // Keep window hidden (tray-only) when started with --minimized
                if !launch_flags.minimized {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }

            // Initialize cached tray icon variants and build full tray menu
            if let Some(cache) = init_tray_icon_cache(app.handle()) {
                if let Ok(mut slot) = app.state::<SharedState>().tray_icons.lock() {
                    *slot = Some(cache);
                }
            }
            let initial_persisted = app.state::<SharedState>().persisted.blocking_lock().clone();
            let initial_vpn_status = VpnRuntimeStatus {
                status: if initial_auto_connect && initial_is_authorized {
                    VpnConnectionStatus::Connecting
                } else {
                    VpnConnectionStatus::Disconnected
                },
                tun_enabled: initial_persisted.settings.tun_enabled,
                system_proxy_enabled: initial_persisted.settings.system_proxy_enabled,
                ..Default::default()
            };
            let menu = build_tray_menu_sync(app.handle(), &initial_persisted, &initial_vpn_status)?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("SA05 VPN");
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder
                .on_menu_event(|app, event| {
                    let id = event.id.as_ref();
                    if id == "show" {
                        show_main_window(app);
                        return;
                    }
                    if id == "quit" {
                        let vpn = app.state::<SharedState>().vpn.clone();
                        tauri::async_runtime::block_on(async {
                            let _ = vpn.disconnect().await;
                        });
                        app.exit(0);
                        return;
                    }
                    if id == "toggle" {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = handle.state::<SharedState>();
                            let cur = state.vpn.status().await.status;
                            if cur == VpnConnectionStatus::Connected
                                || cur == VpnConnectionStatus::Connecting
                            {
                                let status = state.vpn.disconnect().await;
                                refresh_tray_menu(&handle).await;
                                let _ = handle.emit("vpn://status-changed", &status);
                            } else {
                                let _ = connect_active_profile(&handle).await;
                            }
                        });
                        return;
                    }
                    if let Some((tun, proxy)) = match id {
                        "mode:core" => Some((false, false)),
                        "mode:proxy" => Some((false, true)),
                        "mode:tun" => Some((true, false)),
                        "mode:both" => Some((true, true)),
                        _ => None,
                    } {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            match apply_vpn_toggles_and_save(&handle, tun, proxy).await {
                                Ok(updated) => {
                                    let _ = handle.emit("app://persisted-state-changed", &updated);
                                }
                                Err(err) => {
                                    handle.state::<SharedState>().vpn.log_app(&err);
                                    let st = handle.state::<SharedState>().vpn.status().await;
                                    let _ = handle.emit("vpn://status-changed", &st);
                                    refresh_tray_menu(&handle).await;
                                }
                            }
                        });
                        return;
                    }
                    if let Some(profile_id) = id.strip_prefix("profile:") {
                        let pid = profile_id.to_string();
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Ok(updated) =
                                select_profile_and_maybe_reconnect(&handle, pid).await
                            {
                                let _ = handle.emit("app://persisted-state-changed", &updated);
                            }
                        });
                    }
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
                    let max_attempts =
                        if launch_flags.autostart && initial_tun_enabled && vpn::is_running_as_admin()
                        {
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

            // Periodic automatic update check (every 1 hour, polling every 5 minutes)
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(4)).await;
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
                        tokio::time::sleep(Duration::from_secs(5 * 60)).await;
                    }
                });
            }

            // Periodic background subscription refresh by update_interval_hours
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    loop {
                        let previous = {
                            let state = handle.state::<SharedState>();
                            let sub = state.persisted.lock().await.subscription.clone();
                            sub
                        };
                        let now = updater::current_unix_secs();
                        if subscription::is_subscription_refresh_due(&previous, now) {
                            if let Ok((updated_sub, changed)) =
                                subscription::fetch_subscription(&previous.url, &previous, false)
                                    .await
                            {
                                let state = handle.state::<SharedState>();
                                let updated_state = {
                                    let mut guard = state.persisted.lock().await;
                                    guard.subscription = updated_sub;
                                    let _ = subscription::save_persisted_state(&guard);
                                    guard.clone()
                                };
                                if changed {
                                    refresh_tray_menu(&handle).await;
                                }
                                let _ = handle.emit("app://persisted-state-changed", &updated_state);
                            }
                        }
                        tokio::time::sleep(Duration::from_secs(30 * 60)).await;
                    }
                });
            }

            // TUN sleep/wake & network gateway change watchdog
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut prev_wall = SystemTime::now();
                    let mut prev_mono = Instant::now();
                    loop {
                        tokio::time::sleep(Duration::from_secs(8)).await;
                        let now_wall = SystemTime::now();
                        let now_mono = Instant::now();
                        let mono_delta = now_mono.duration_since(prev_mono);
                        let wall_delta = now_wall
                            .duration_since(prev_wall)
                            .unwrap_or(mono_delta);
                        let sleep_detected = wall_delta > mono_delta + Duration::from_secs(20);
                        prev_wall = now_wall;
                        prev_mono = now_mono;

                        let vpn = handle.state::<SharedState>().vpn.clone();
                        match vpn.refresh_tun_if_network_changed(&handle, sleep_detected).await {
                            Ok(true) | Err(_) => {
                                let st = vpn.status().await;
                                refresh_tray_menu(&handle).await;
                                let _ = handle.emit("vpn://status-changed", &st);
                            }
                            Ok(false) => {}
                        }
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
            get_is_admin,
            relaunch_as_admin,
            get_vpn_logs,
            clear_vpn_logs,
            build_support_report,
            get_traffic_stats,
            list_hosts,
            ping_host,
            ping_all_hosts,
            ping_all_profiles,
            cancel_ping,
            run_diagnostics,
            get_running_processes,
            check_for_updates,
            get_available_update,
            install_update,
            is_mica_active,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_11_detection_uses_build_22000_threshold() {
        assert!(!is_windows_11_build(19041)); // Win 10 2004
        assert!(!is_windows_11_build(19045)); // Win 10 22H2
        assert!(!is_windows_11_build(21999));
        assert!(is_windows_11_build(22000)); // Win 11 21H2
        assert!(is_windows_11_build(22631)); // Win 11 23H2
        assert!(is_windows_11_build(26100)); // Win 11 24H2
    }

    #[test]
    fn tauri_theme_mapping_matches_preference() {
        assert_eq!(to_tauri_theme(ThemePreference::Dark), Some(tauri::Theme::Dark));
        assert_eq!(to_tauri_theme(ThemePreference::Light), Some(tauri::Theme::Light));
        assert_eq!(to_tauri_theme(ThemePreference::System), None);
    }

    #[test]
    fn solid_fallback_colors_are_opaque_winui_surfaces() {
        assert_eq!(
            solid_fallback_bg(true),
            tauri::window::Color(32, 32, 32, 255)
        );
        assert_eq!(
            solid_fallback_bg(false),
            tauri::window::Color(243, 243, 243, 255)
        );
    }

    #[test]
    fn tray_icon_badge_paints_bottom_right_corner() {
        let base = vec![0u8; 32 * 32 * 4];
        let unchanged = render_tray_icon_with_badge(&base, 32, 32, None);
        assert_eq!(unchanged, base);

        let badged = render_tray_icon_with_badge(&base, 32, 32, Some([52, 208, 88, 255]));
        assert_ne!(badged, base);
        assert!(badged.chunks_exact(4).any(|px| px == [52, 208, 88, 255]));
    }
}
