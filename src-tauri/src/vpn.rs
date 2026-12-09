use std::collections::BTreeSet;
use std::net::{Ipv4Addr, TcpListener, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sysinfo::System;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use crate::logs::LogBuffer;
use crate::models::{
    LogEntry, ProcessItem, SubscriptionProfile, VpnConnectionStatus, VpnRuntimeStatus,
    VpnTrafficStats,
};
use crate::subscription::app_data_dir;
use crate::xray_config;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RuntimeRecoveryState {
    system_proxy_server: Option<String>,
    bypass_ips: Vec<String>,
    tun_active: bool,
}

pub struct VpnController {
    inner: Mutex<VpnInner>,
    op_seq: AtomicU64,
    logs: Arc<LogBuffer>,
    metrics_client: reqwest::Client,
}

struct VpnInner {
    status: VpnRuntimeStatus,
    xray_child: Option<Child>,
    tun_child: Option<Child>,
    bypass_routes: Vec<String>,
    runtime_config_path: Option<PathBuf>,
    system_proxy_applied: bool,
    system_proxy_server: Option<String>,
    metrics_port: Option<u16>,
    proxy_outbound_tags: Vec<String>,
    last_uplink: u64,
    last_downlink: u64,
    last_sample_at: Option<Instant>,
    last_gateway_ip: Option<String>,
    active_profile: Option<SubscriptionProfile>,
}

impl Default for VpnController {
    fn default() -> Self {
        let metrics_client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_millis(800))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            inner: Mutex::new(VpnInner {
                status: VpnRuntimeStatus::default(),
                xray_child: None,
                tun_child: None,
                bypass_routes: Vec::new(),
                runtime_config_path: None,
                system_proxy_applied: false,
                system_proxy_server: None,
                metrics_port: None,
                proxy_outbound_tags: Vec::new(),
                last_uplink: 0,
                last_downlink: 0,
                last_sample_at: None,
                last_gateway_ip: None,
                active_profile: None,
            }),
            op_seq: AtomicU64::new(0),
            logs: Arc::new(LogBuffer::default()),
            metrics_client,
        }
    }
}

impl VpnController {
    pub fn op_seq(&self) -> u64 {
        self.op_seq.load(Ordering::SeqCst)
    }

    pub fn log_app(&self, msg: &str) {
        self.logs.push("app", msg);
    }

    pub fn logs(&self) -> Vec<LogEntry> {
        self.logs.list()
    }

    pub fn clear_logs(&self) {
        self.logs.clear();
    }

    pub async fn status(&self) -> VpnRuntimeStatus {
        let mut guard = self.inner.lock().await;
        // Reconcile if xray or tun2socks died unexpectedly
        if guard.status.status == VpnConnectionStatus::Connected {
            if let Some(child) = guard.xray_child.as_mut() {
                if let Ok(Some(exit)) = child.try_wait() {
                    let msg = format!("Xray завершился неожиданно ({exit})");
                    self.logs.push("app", &msg);
                    guard.status.status = VpnConnectionStatus::Error;
                    guard.status.error_message = Some(msg);
                    guard.status.connected_at = None;
                    Self::cleanup_locked(&mut guard).await;
                    return guard.status.clone();
                }
            }
            if let Some(tun) = guard.tun_child.as_mut() {
                if let Ok(Some(exit)) = tun.try_wait() {
                    let msg = format!("tun2socks завершился неожиданно ({exit})");
                    self.logs.push("app", &msg);
                    guard.status.tun_enabled = false;
                    guard.status.error_message = Some(msg);
                    Self::stop_tun_locked(&mut guard).await;
                    save_recovery_state(&guard);
                }
            }
        }
        guard.status.clone()
    }

    pub async fn connect(
        &self,
        app: &AppHandle,
        profile: &SubscriptionProfile,
        tun_enabled: bool,
        system_proxy_enabled: bool,
        excluded_processes: &[String],
    ) -> Result<VpnRuntimeStatus, String> {
        self.op_seq.fetch_add(1, Ordering::SeqCst);
        let mut guard = self.inner.lock().await;
        Self::cleanup_locked(&mut guard).await;

        self.logs.push(
            "app",
            &format!(
                "Запуск Xray (профиль: {}, TUN: {}, прокси: {})",
                profile.remarks, tun_enabled, system_proxy_enabled
            ),
        );

        guard.status = VpnRuntimeStatus {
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

        let validated = match xray_config::validate(&profile.json) {
            Ok(v) => v,
            Err(e) => {
                self.logs.push("app", &format!("Ошибка валидации конфига: {e}"));
                guard.status.status = VpnConnectionStatus::Error;
                guard.status.error_message = Some(e.clone());
                return Err(e);
            }
        };

        let mut runtime_json = xray_config::quiet_runtime(&validated.runtime_json)?;
        runtime_json = xray_config::inject_process_exclusions(&runtime_json, excluded_processes)?;

        // Always expose both SOCKS5 and HTTP inbounds so Core-only apps, browsers, and Drover
        // can use whichever protocol they prefer at any time.
        let http_port = xray_config::resolve_http_port(&runtime_json, validated.socks_port);
        runtime_json = xray_config::ensure_http_inbound(&runtime_json, http_port)?;

        let proxy_tags = xray_config::proxy_outbound_tags(&runtime_json);
        let metrics_port = free_local_tcp_port().ok();
        if let Some(m_port) = metrics_port {
            if let Ok(with_metrics) = xray_config::enable_loopback_metrics(&runtime_json, m_port) {
                runtime_json = with_metrics;
            }
        }

        let resources_dir = match resolve_resources_dir(app) {
            Ok(dir) => dir,
            Err(msg) => {
                self.logs.push("app", &msg);
                guard.status.status = VpnConnectionStatus::Error;
                guard.status.error_message = Some(msg.clone());
                return Err(msg);
            }
        };
        let xray_bin = resources_dir.join("xray.exe");
        if !xray_bin.is_file() {
            let msg = format!(
                "Не найден xray.exe в {}. Поместите бинарник Xray-core для Windows в resources.",
                resources_dir.display()
            );
            self.logs.push("app", &msg);
            guard.status.status = VpnConnectionStatus::Error;
            guard.status.error_message = Some(msg.clone());
            return Err(msg);
        }

        let cfg_path = app_data_dir()?.join("xray-runtime.json");
        std::fs::write(&cfg_path, &runtime_json)
            .map_err(|e| format!("Не удалось записать runtime-конфиг: {e}"))?;
        guard.runtime_config_path = Some(cfg_path.clone());

        let mut xray_cmd = Command::new(&xray_bin);
        xray_cmd
            .arg("run")
            .arg("-config")
            .arg(&cfg_path)
            .env("XRAY_LOCATION_ASSET", &resources_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_console_window(&mut xray_cmd);

        let mut xray_child = xray_cmd.spawn().map_err(|e| {
            let msg = format!("Не удалось запустить xray.exe: {e}");
            self.logs.push("app", &msg);
            guard.status.status = VpnConnectionStatus::Error;
            guard.status.error_message = Some(msg.clone());
            msg
        })?;
        spawn_child_log_readers(&mut xray_child, "xray", self.logs.clone());
        guard.xray_child = Some(xray_child);

        if let Err(e) = wait_for_tcp_port(validated.socks_port, Duration::from_secs(5)).await {
            self.logs.push("app", &format!("Xray не открыл порт: {e}"));
            Self::cleanup_locked(&mut guard).await;
            guard.status.status = VpnConnectionStatus::Error;
            guard.status.error_message = Some(e.clone());
            return Err(e);
        }

        if system_proxy_enabled {
            if let Err(e) = set_windows_system_proxy(Some(http_port)) {
                self.logs.push("app", &format!("Ошибка системного прокси: {e}"));
                Self::cleanup_locked(&mut guard).await;
                guard.status.status = VpnConnectionStatus::Error;
                guard.status.error_message = Some(e.clone());
                return Err(e);
            }
            guard.system_proxy_applied = true;
            guard.system_proxy_server = Some(format!("127.0.0.1:{http_port}"));
            save_recovery_state(&guard);
        }

        if tun_enabled {
            if let Err(e) = Self::start_tun_locked(
                &mut guard,
                &resources_dir,
                profile,
                validated.socks_port,
                self.logs.clone(),
            )
            .await
            {
                self.logs.push("app", &format!("Ошибка TUN: {e}"));
                Self::cleanup_locked(&mut guard).await;
                guard.status.status = VpnConnectionStatus::Error;
                guard.status.error_message = Some(e.clone());
                return Err(e);
            }
        }

        guard.active_profile = Some(profile.clone());
        guard.metrics_port = metrics_port;
        guard.proxy_outbound_tags = proxy_tags;
        guard.last_uplink = 0;
        guard.last_downlink = 0;
        guard.last_sample_at = Some(Instant::now());
        guard.status.status = VpnConnectionStatus::Connected;
        guard.status.socks_port = Some(validated.socks_port);
        guard.status.http_port = Some(http_port);
        guard.status.connected_at = Some(current_unix_secs());
        self.logs.push(
            "app",
            &format!(
                "Xray подключён (SOCKS5 :{}, HTTP :{})",
                validated.socks_port, http_port
            ),
        );
        Ok(guard.status.clone())
    }

    pub async fn apply_toggles(
        &self,
        app: &AppHandle,
        profile: Option<&SubscriptionProfile>,
        tun_enabled: bool,
        system_proxy_enabled: bool,
    ) -> Result<VpnRuntimeStatus, String> {
        let mut guard = self.inner.lock().await;

        if guard.status.status != VpnConnectionStatus::Connected {
            guard.status.tun_enabled = tun_enabled;
            guard.status.system_proxy_enabled = system_proxy_enabled;
            return Ok(guard.status.clone());
        }

        // Apply or clear Windows System Proxy without interrupting Xray core
        if system_proxy_enabled && !guard.system_proxy_applied {
            let http_port = guard
                .status
                .http_port
                .ok_or_else(|| "HTTP-порт Xray не определён".to_string())?;
            set_windows_system_proxy(Some(http_port))?;
            guard.system_proxy_applied = true;
            guard.system_proxy_server = Some(format!("127.0.0.1:{http_port}"));
        } else if !system_proxy_enabled && guard.system_proxy_applied {
            set_windows_system_proxy(None)?;
            guard.system_proxy_applied = false;
            guard.system_proxy_server = None;
        }
        guard.status.system_proxy_enabled = system_proxy_enabled;

        // Start or stop TUN adapter without interrupting Xray core
        if tun_enabled && guard.tun_child.is_none() {
            let prof = profile.ok_or_else(|| "Нет активного профиля для запуска TUN".to_string())?;
            let socks_port = guard
                .status
                .socks_port
                .ok_or_else(|| "SOCKS-порт Xray не определён".to_string())?;
            let resources_dir = resolve_resources_dir(app)?;
            if let Err(e) = Self::start_tun_locked(
                &mut guard,
                &resources_dir,
                prof,
                socks_port,
                self.logs.clone(),
            )
            .await
            {
                Self::stop_tun_locked(&mut guard).await;
                guard.status.tun_enabled = false;
                save_recovery_state(&guard);
                return Err(e);
            }
        } else if !tun_enabled && (guard.tun_child.is_some() || !guard.bypass_routes.is_empty()) {
            Self::stop_tun_locked(&mut guard).await;
        }
        guard.status.tun_enabled = tun_enabled;
        guard.status.error_message = None;
        save_recovery_state(&guard);

        Ok(guard.status.clone())
    }

    pub async fn disconnect(&self) -> VpnRuntimeStatus {
        self.op_seq.fetch_add(1, Ordering::SeqCst);
        let mut guard = self.inner.lock().await;
        guard.status.status = VpnConnectionStatus::Disconnecting;
        Self::cleanup_locked(&mut guard).await;
        self.logs.push("app", "VPN отключён");
        guard.status = VpnRuntimeStatus {
            status: VpnConnectionStatus::Disconnected,
            tun_enabled: guard.status.tun_enabled,
            system_proxy_enabled: guard.status.system_proxy_enabled,
            running_profile_id: None,
            running_profile_remarks: None,
            socks_port: None,
            http_port: None,
            connected_at: None,
            error_message: None,
        };
        guard.status.clone()
    }

    pub async fn refresh_tun_if_network_changed(
        &self,
        app: &AppHandle,
        sleep_detected: bool,
    ) -> Result<bool, String> {
        let mut guard = self.inner.lock().await;
        if guard.status.status != VpnConnectionStatus::Connected || !guard.status.tun_enabled {
            return Ok(false);
        }
        let current_gw = default_physical_gateway_ip();
        let gw_changed = current_gw.is_some() && current_gw != guard.last_gateway_ip;
        if !sleep_detected && !gw_changed {
            return Ok(false);
        }
        let Some(profile) = guard.active_profile.clone() else {
            return Ok(false);
        };
        let Some(socks_port) = guard.status.socks_port else {
            return Ok(false);
        };
        let resources_dir = resolve_resources_dir(app)?;

        self.logs.push(
            "app",
            &format!(
                "Обновление маршрутов TUN (выход из сна: {sleep_detected}, шлюз: {:?} -> {:?})",
                guard.last_gateway_ip, current_gw
            ),
        );

        Self::stop_tun_locked(&mut guard).await;
        if let Err(e) = Self::start_tun_locked(
            &mut guard,
            &resources_dir,
            &profile,
            socks_port,
            self.logs.clone(),
        )
        .await
        {
            Self::stop_tun_locked(&mut guard).await;
            guard.status.tun_enabled = false;
            guard.status.error_message = Some(e.clone());
            save_recovery_state(&guard);
            return Err(e);
        }
        Ok(true)
    }

    pub async fn traffic_stats(&self) -> VpnTrafficStats {
        let (metrics_port, tags) = {
            let guard = self.inner.lock().await;
            if guard.status.status != VpnConnectionStatus::Connected {
                return VpnTrafficStats::default();
            }
            (guard.metrics_port, guard.proxy_outbound_tags.clone())
        };
        let Some(port) = metrics_port else {
            return VpnTrafficStats::default();
        };

        let url = format!("http://127.0.0.1:{port}/debug/vars");
        let Ok(resp) = self.metrics_client.get(&url).send().await else {
            return VpnTrafficStats::default();
        };
        let Ok(body) = resp.json::<Value>().await else {
            return VpnTrafficStats::default();
        };

        let (uplink, downlink) = extract_outbound_totals(&body, &tags);
        let mut guard = self.inner.lock().await;
        let now = Instant::now();
        let (up_bps, down_bps) = if let Some(prev_at) = guard.last_sample_at {
            let elapsed = now.duration_since(prev_at).as_secs_f64();
            if elapsed > 0.15 {
                let du = uplink.saturating_sub(guard.last_uplink) as f64;
                let dd = downlink.saturating_sub(guard.last_downlink) as f64;
                ((du / elapsed) as u64, (dd / elapsed) as u64)
            } else {
                (0, 0)
            }
        } else {
            (0, 0)
        };
        guard.last_uplink = uplink;
        guard.last_downlink = downlink;
        guard.last_sample_at = Some(now);

        VpnTrafficStats {
            uplink_bytes: uplink,
            downlink_bytes: downlink,
            uplink_bps: up_bps,
            downlink_bps: down_bps,
        }
    }

    async fn start_tun_locked(
        guard: &mut VpnInner,
        resources_dir: &PathBuf,
        profile: &SubscriptionProfile,
        socks_port: u16,
        logs: Arc<LogBuffer>,
    ) -> Result<(), String> {
        if !is_running_as_admin() {
            return Err("Для режима TUN требуются права администратора Windows".into());
        }

        let tun_bin = resources_dir.join("tun2socks.exe");
        let wintun_dll = resources_dir.join("wintun.dll");
        if !tun_bin.is_file() || !wintun_dll.is_file() {
            return Err(format!(
                "Для режима TUN нужны tun2socks.exe и wintun.dll в {}",
                resources_dir.display()
            ));
        }

        // Add bypass routes for Xray server IPs before hijacking 0.0.0.0/1 + 128.0.0.0/1
        let remote_addrs = xray_config::extract_remote_addresses(&profile.json);
        let gw = default_physical_gateway_ip();
        let bypass_ips = add_tun_bypass_routes(&remote_addrs, gw.as_deref());
        guard.last_gateway_ip = gw;
        guard.bypass_routes = bypass_ips;
        save_recovery_state(guard);

        let mut tun_cmd = Command::new(&tun_bin);
        tun_cmd
            .args(build_tun2socks_args(socks_port))
            .current_dir(resources_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hide_console_window(&mut tun_cmd);

        let mut tun_child = tun_cmd
            .spawn()
            .map_err(|e| format!("Не удалось запустить tun2socks.exe: {e}"))?;
        spawn_child_log_readers(&mut tun_child, "tun2socks", logs.clone());
        guard.tun_child = Some(tun_child);
        save_recovery_state(guard);

        configure_wintun_interface("sa05-tun", guard.tun_child.as_mut(), &logs).await?;
        logs.push("app", "TUN-адаптер sa05-tun настроен");
        Ok(())
    }

    async fn stop_tun_locked(guard: &mut VpnInner) {
        if !guard.bypass_routes.is_empty() || guard.tun_child.is_some() {
            teardown_wintun_routes(&guard.bypass_routes);
            guard.bypass_routes.clear();
        }
        if let Some(mut tun) = guard.tun_child.take() {
            let _ = tun.kill().await;
        }
        guard.last_gateway_ip = None;
    }

    async fn cleanup_locked(guard: &mut VpnInner) {
        if guard.system_proxy_applied {
            let _ = set_windows_system_proxy(None);
            guard.system_proxy_applied = false;
            guard.system_proxy_server = None;
        }
        Self::stop_tun_locked(guard).await;
        if let Some(mut xray) = guard.xray_child.take() {
            let _ = xray.kill().await;
        }
        if let Some(path) = guard.runtime_config_path.take() {
            let _ = std::fs::remove_file(path);
        }
        guard.metrics_port = None;
        guard.proxy_outbound_tags.clear();
        guard.last_uplink = 0;
        guard.last_downlink = 0;
        guard.last_sample_at = None;
        guard.active_profile = None;
        save_recovery_state(guard);
    }
}

/// Strips the Windows `\\?\` extended-length prefix from standard drive paths so
/// child tools (xray.exe, tun2socks.exe) and user-facing diagnostics receive clean paths.
pub fn normalize_windows_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(raw) = path.to_str() {
            if let Some(rest) = raw.strip_prefix(r"\\?\") {
                if !rest.starts_with("UNC\\") {
                    return PathBuf::from(rest);
                }
            }
        }
    }
    path
}

fn select_resources_dir(candidates: &[PathBuf]) -> Result<PathBuf, String> {
    let mut normalized: Vec<PathBuf> = Vec::with_capacity(candidates.len());
    for candidate in candidates {
        let clean = normalize_windows_path(candidate.clone());
        let already_present = normalized.iter().any(|existing| {
            #[cfg(windows)]
            {
                existing
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&clean.to_string_lossy())
            }
            #[cfg(not(windows))]
            {
                existing == &clean
            }
        });
        if !already_present {
            normalized.push(clean);
        }
    }

    // Prefer a directory that actually contains xray.exe so an empty/partial
    // `resources` folder never shadows the real directory containing binaries.
    if let Some(with_xray) = normalized
        .iter()
        .find(|dir| dir.is_dir() && dir.join("xray.exe").is_file())
    {
        return Ok(with_xray.clone());
    }

    if let Some(with_assets) = normalized.iter().find(|dir| {
        dir.is_dir()
            && (dir.join("geoip.dat").is_file()
                || dir.join("geosite.dat").is_file()
                || dir.join("tun2socks.exe").is_file()
                || dir.join("wintun.dll").is_file())
    }) {
        return Ok(with_assets.clone());
    }

    if let Some(existing_dir) = normalized.iter().find(|dir| dir.is_dir()) {
        return Ok(existing_dir.clone());
    }

    Err("Папка resources не найдена".into())
}

fn push_dir_candidates(out: &mut Vec<PathBuf>, base: &Path) {
    out.push(base.join("resources"));
    out.push(base.to_path_buf());
}

pub fn resolve_resources_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        push_dir_candidates(&mut candidates, &res_dir);
    }
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            push_dir_candidates(&mut candidates, exe_dir);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src-tauri").join("resources"));
        candidates.push(cwd.join("resources"));
    }

    select_resources_dir(&candidates)
}

pub fn list_running_processes() -> Vec<ProcessItem> {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    for (pid, proc_) in sys.processes() {
        let exe_name = proc_.name().to_string_lossy().to_string();
        if exe_name.is_empty() {
            continue;
        }
        let lower = exe_name.to_lowercase();
        if !seen.insert(lower) {
            continue;
        }
        let display = exe_name.strip_suffix(".exe").unwrap_or(&exe_name).to_string();
        items.push(ProcessItem {
            name: display,
            exe_name,
            pid: pid.as_u32(),
        });
    }
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    items
}

fn current_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn free_local_tcp_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Не удалось выделить порт: {e}"))?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| e.to_string())
}

fn spawn_child_log_readers(child: &mut Child, source: &'static str, logs: Arc<LogBuffer>) {
    if let Some(stdout) = child.stdout.take() {
        let logs_c = logs.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                logs_c.push(source, &line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                logs.push(source, &line);
            }
        });
    }
}

fn extract_outbound_totals(vars: &Value, proxy_tags: &[String]) -> (u64, u64) {
    let Some(outbound_map) = vars
        .get("stats")
        .and_then(|s| s.get("outbound"))
        .and_then(|o| o.as_object())
    else {
        return (0, 0);
    };

    let mut uplink = 0u64;
    let mut downlink = 0u64;
    for (tag, entry) in outbound_map {
        if !proxy_tags.is_empty() && !proxy_tags.iter().any(|t| t == tag) {
            continue;
        }
        uplink = uplink.saturating_add(entry.get("uplink").and_then(|v| v.as_u64()).unwrap_or(0));
        downlink = downlink.saturating_add(
            entry
                .get("downlink")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
        );
    }
    (uplink, downlink)
}

fn recovery_state_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("runtime-recovery.json"))
}

fn save_recovery_state(guard: &VpnInner) {
    let Ok(path) = recovery_state_path() else {
        return;
    };
    let has_active_proxy = guard.system_proxy_applied && guard.system_proxy_server.is_some();
    let has_active_tun = guard.tun_child.is_some() || !guard.bypass_routes.is_empty();

    if !has_active_proxy && !has_active_tun {
        let _ = std::fs::remove_file(path);
        return;
    }

    let state = RuntimeRecoveryState {
        system_proxy_server: if has_active_proxy {
            guard.system_proxy_server.clone()
        } else {
            None
        },
        bypass_ips: guard.bypass_routes.clone(),
        tun_active: has_active_tun,
    };
    if let Ok(json) = serde_json::to_string(&state) {
        let _ = std::fs::write(path, json);
    }
}

/// Cleans up orphaned system proxy / Wintun routes left behind if a previous
/// SA05 instance crashed or was terminated abruptly.
pub fn cleanup_orphaned_network_state() -> Option<String> {
    let Ok(path) = recovery_state_path() else {
        return None;
    };
    if !path.exists() {
        return None;
    }
    let raw = std::fs::read_to_string(&path).ok()?;
    let recovery: RuntimeRecoveryState = serde_json::from_str(&raw).unwrap_or_default();
    let mut actions = Vec::new();

    if let Some(expected_server) = recovery.system_proxy_server.as_deref() {
        if clear_matching_system_proxy(expected_server) {
            actions.push(format!("сброшен зависший системный прокси ({expected_server})"));
        }
    }

    if recovery.tun_active || !recovery.bypass_ips.is_empty() {
        teardown_wintun_routes(&recovery.bypass_ips);
        actions.push("очищены оставшиеся маршруты TUN".to_string());
    }

    let _ = std::fs::remove_file(path);
    if actions.is_empty() {
        None
    } else {
        Some(format!("Восстановление сети после сбоя: {}", actions.join(", ")))
    }
}

#[cfg(windows)]
fn clear_matching_system_proxy(expected_server: &str) -> bool {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(internet_settings) = hkcu.open_subkey_with_flags(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
        KEY_READ | KEY_WRITE,
    ) else {
        return false;
    };
    let enabled: u32 = internet_settings.get_value("ProxyEnable").unwrap_or(0);
    let server: String = internet_settings.get_value("ProxyServer").unwrap_or_default();
    if enabled == 1 && server.trim().eq_ignore_ascii_case(expected_server.trim()) {
        return internet_settings.set_value("ProxyEnable", &0u32).is_ok();
    }
    false
}

#[cfg(not(windows))]
fn clear_matching_system_proxy(_expected_server: &str) -> bool {
    false
}

pub fn is_running_as_admin() -> bool {
    #[cfg(windows)]
    {
        #[link(name = "shell32")]
        extern "system" {
            fn IsUserAnAdmin() -> i32;
        }
        unsafe { IsUserAnAdmin() != 0 }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn parse_wait_for_exit_pid<I, S>(args: I) -> Option<u32>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        if arg.as_ref() == "--wait-for-exit" {
            return iter.next().and_then(|v| v.as_ref().parse::<u32>().ok());
        }
    }
    None
}

pub fn wait_for_process_exit(pid: u32, timeout_ms: u32) {
    #[cfg(windows)]
    {
        if pid == 0 || pid == std::process::id() {
            return;
        }
        const SYNCHRONIZE: u32 = 0x0010_0000;
        #[link(name = "kernel32")]
        extern "system" {
            fn OpenProcess(
                dw_desired_access: u32,
                b_inherit_handle: i32,
                dw_process_id: u32,
            ) -> isize;
            fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
            fn CloseHandle(h_object: isize) -> i32;
        }
        unsafe {
            let handle = OpenProcess(SYNCHRONIZE, 0, pid);
            if handle != 0 {
                WaitForSingleObject(handle, timeout_ms);
                CloseHandle(handle);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, timeout_ms);
    }
}

pub fn relaunch_as_admin() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let exe = std::env::current_exe()
            .map(normalize_windows_path)
            .map_err(|e| format!("Не удалось определить путь к приложению: {e}"))?;
        let verb: Vec<u16> = "runas\0".encode_utf16().collect();
        let file: Vec<u16> = exe
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let params_str = format!("--wait-for-exit {}", std::process::id());
        let params: Vec<u16> = params_str.encode_utf16().chain(std::iter::once(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                params.as_ptr(),
                std::ptr::null(),
                1,
            )
        };
        if res <= 32 {
            return Err("Запуск с правами администратора отменён или не удался".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Доступно только в Windows".into())
    }
}

fn hide_console_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

fn hide_std_console_window(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

async fn wait_for_tcp_port(port: u16, timeout: Duration) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_ok()
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    Err("Таймаут запуска Xray".into())
}

#[cfg(windows)]
fn set_windows_system_proxy(port: Option<u16>) -> Result<(), String> {
    use winreg::enums::*;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let internet_settings = hkcu
        .open_subkey_with_flags(
            "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
            KEY_WRITE,
        )
        .map_err(|e| format!("Не удалось открыть реестр прокси: {e}"))?;

    match port {
        Some(p) => {
            internet_settings
                .set_value("ProxyEnable", &1u32)
                .map_err(|e| e.to_string())?;
            internet_settings
                .set_value("ProxyServer", &format!("127.0.0.1:{p}"))
                .map_err(|e| e.to_string())?;
            internet_settings
                .set_value(
                    "ProxyOverride",
                    &"<local>;localhost;127.*;10.*;192.168.*",
                )
                .map_err(|e| e.to_string())?;
        }
        None => {
            internet_settings
                .set_value("ProxyEnable", &0u32)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn set_windows_system_proxy(_port: Option<u16>) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn default_physical_gateway_ip() -> Option<String> {
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MibIpForwardRow {
        dw_forward_dest: u32,
        dw_forward_mask: u32,
        dw_forward_policy: u32,
        dw_forward_next_hop: u32,
        dw_forward_if_index: u32,
        dw_forward_type: u32,
        dw_forward_proto: u32,
        dw_forward_age: u32,
        dw_forward_next_hop_as: u32,
        dw_forward_metric1: u32,
        dw_forward_metric2: u32,
        dw_forward_metric3: u32,
        dw_forward_metric4: u32,
        dw_forward_metric5: u32,
    }

    #[link(name = "iphlpapi")]
    extern "system" {
        fn GetIpForwardTable(
            p_ip_forward_table: *mut u8,
            pdw_size: *mut u32,
            b_order: i32,
        ) -> u32;
    }

    const ERROR_INSUFFICIENT_BUFFER: u32 = 122;
    const NO_ERROR: u32 = 0;

    let mut size: u32 = 0;
    let first = unsafe { GetIpForwardTable(std::ptr::null_mut(), &mut size, 0) };
    if first != ERROR_INSUFFICIENT_BUFFER || size < 4 {
        return None;
    }

    let mut buf = vec![0u8; size as usize];
    let rc = unsafe { GetIpForwardTable(buf.as_mut_ptr(), &mut size, 0) };
    if rc != NO_ERROR {
        return None;
    }

    let count = u32::from_ne_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let row_size = std::mem::size_of::<MibIpForwardRow>();
    let rows_ptr = unsafe { buf.as_ptr().add(4) as *const MibIpForwardRow };
    let available = buf.len().saturating_sub(4) / row_size;
    let n = count.min(available);

    let tun_gw = Ipv4Addr::new(10, 10, 10, 1);
    let mut best: Option<(u32, String)> = None;

    for i in 0..n {
        let row = unsafe { std::ptr::read_unaligned(rows_ptr.add(i)) };
        if row.dw_forward_dest == 0 && row.dw_forward_mask == 0 {
            let ip = Ipv4Addr::from(u32::from_be(row.dw_forward_next_hop));
            if ip.is_unspecified() || ip == tun_gw {
                continue;
            }
            let metric = row.dw_forward_metric1;
            if best.as_ref().is_none_or(|(m, _)| metric < *m) {
                best = Some((metric, ip.to_string()));
            }
        }
    }

    best.map(|(_, ip)| ip)
}

#[cfg(not(windows))]
fn default_physical_gateway_ip() -> Option<String> {
    None
}

fn add_tun_bypass_routes(remote_addrs: &[String], gw_opt: Option<&str>) -> Vec<String> {
    let owned_gw;
    let gw = match gw_opt {
        Some(g) => g,
        None => {
            owned_gw = default_physical_gateway_ip();
            match owned_gw.as_deref() {
                Some(g) => g,
                None => return Vec::new(),
            }
        }
    };
    let mut added = Vec::new();
    for addr in remote_addrs {
        if let Ok(resolved) = format!("{addr}:443").to_socket_addrs() {
            for sock in resolved {
                if sock.is_ipv4() {
                    let ip = sock.ip().to_string();
                    if !added.contains(&ip) {
                        let mut cmd = std::process::Command::new("route");
                        cmd.args(["add", &ip, "mask", "255.255.255.255", gw, "metric", "1"]);
                        hide_std_console_window(&mut cmd);
                        let ok = cmd.status().is_ok_and(|s| s.success());
                        if ok {
                            added.push(ip);
                        }
                    }
                }
            }
        }
    }
    added
}

fn build_tun2socks_args(socks_port: u16) -> Vec<String> {
    vec![
        "--device".to_string(),
        "tun://sa05-tun".to_string(),
        "--proxy".to_string(),
        format!("socks5://127.0.0.1:{socks_port}"),
        "--loglevel".to_string(),
        "warn".to_string(),
    ]
}

async fn configure_wintun_interface(
    iface_name: &str,
    mut tun_child: Option<&mut Child>,
    logs: &Arc<LogBuffer>,
) -> Result<(), String> {
    let mut configured = false;
    let mut last_exit_code = String::new();

    for attempt in 0..25 {
        tokio::time::sleep(Duration::from_millis(if attempt == 0 { 250 } else { 200 })).await;

        if let Some(child) = tun_child.as_deref_mut() {
            if let Ok(Some(exit)) = child.try_wait() {
                let msg = format!("tun2socks.exe завершился при запуске ({exit})");
                logs.push("app", &msg);
                return Err(msg);
            }
        }

        let mut ip_cmd = Command::new("netsh");
        ip_cmd.args([
            "interface",
            "ip",
            "set",
            "address",
            &format!("name={iface_name}"),
            "static",
            "10.10.10.2",
            "255.255.255.252",
        ]);
        hide_console_window(&mut ip_cmd);
        let output = ip_cmd
            .output()
            .await
            .map_err(|e| format!("Ошибка netsh: {e}"))?;
        if output.status.success() {
            configured = true;
            break;
        }
        last_exit_code = output.status.to_string();
    }

    if !configured {
        logs.push(
            "app",
            &format!("netsh не смог настроить {iface_name}: {last_exit_code}"),
        );
        if !is_running_as_admin() {
            return Err(
                "Не удалось настроить TUN-интерфейс (для режима TUN требуются права администратора)"
                    .into(),
            );
        }
        return Err(format!(
            "Не удалось настроить TUN-интерфейс {iface_name} (netsh: {last_exit_code})"
        ));
    }

    let mut dns_cmd = Command::new("netsh");
    dns_cmd.args([
        "interface",
        "ip",
        "set",
        "dns",
        &format!("name={iface_name}"),
        "static",
        "1.1.1.1",
    ]);
    hide_console_window(&mut dns_cmd);
    let _ = dns_cmd.status().await;

    let mut r1 = Command::new("route");
    r1.args(["add", "0.0.0.0", "mask", "128.0.0.0", "10.10.10.1", "metric", "5"]);
    hide_console_window(&mut r1);
    let r1_out = r1
        .output()
        .await
        .map_err(|e| format!("Ошибка route add 0.0.0.0/1: {e}"))?;
    if !r1_out.status.success() {
        logs.push(
            "app",
            &format!("Ошибка route add 0.0.0.0/1 ({})", r1_out.status),
        );
        return Err("Не удалось добавить маршрут 0.0.0.0/1 для TUN".into());
    }

    let mut r2 = Command::new("route");
    r2.args(["add", "128.0.0.0", "mask", "128.0.0.0", "10.10.10.1", "metric", "5"]);
    hide_console_window(&mut r2);
    let r2_out = r2
        .output()
        .await
        .map_err(|e| format!("Ошибка route add 128.0.0.0/1: {e}"))?;
    if !r2_out.status.success() {
        logs.push(
            "app",
            &format!("Ошибка route add 128.0.0.0/1 ({})", r2_out.status),
        );
        return Err("Не удалось добавить маршрут 128.0.0.0/1 для TUN".into());
    }
    Ok(())
}

fn teardown_wintun_routes(bypass_ips: &[String]) {
    let mut r1 = std::process::Command::new("route");
    r1.args(["delete", "0.0.0.0", "mask", "128.0.0.0", "10.10.10.1"]);
    hide_std_console_window(&mut r1);
    let _ = r1.status();

    let mut r2 = std::process::Command::new("route");
    r2.args(["delete", "128.0.0.0", "mask", "128.0.0.0", "10.10.10.1"]);
    hide_std_console_window(&mut r2);
    let _ = r2.status();

    for ip in bypass_ips {
        let mut r = std::process::Command::new("route");
        r.args(["delete", ip]);
        hide_std_console_window(&mut r);
        let _ = r.status();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_only_proxy_outbound_stats() {
        let sample = serde_json::json!({
            "stats": {
                "outbound": {
                    "proxy-de": { "uplink": 1200, "downlink": 4800 },
                    "direct": { "uplink": 999, "downlink": 999 }
                }
            }
        });
        let (up, down) = extract_outbound_totals(&sample, &["proxy-de".to_string()]);
        assert_eq!((up, down), (1200, 4800));
    }

    #[test]
    fn select_resources_dir_prefers_dir_with_xray_over_empty_resources_dir() {
        let root = std::env::temp_dir().join(format!(
            "sa05-res-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let empty_dir = root.join("empty-resources");
        let real_dir = root.join("real-resources");
        std::fs::create_dir_all(&empty_dir).unwrap();
        std::fs::create_dir_all(&real_dir).unwrap();
        std::fs::write(empty_dir.join("README.txt"), "placeholder").unwrap();
        std::fs::write(real_dir.join("xray.exe"), "binary").unwrap();

        let chosen = select_resources_dir(&[empty_dir.clone(), real_dir.clone()]).unwrap();
        assert_eq!(chosen, real_dir);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn select_resources_dir_falls_back_to_existing_dir_when_xray_missing() {
        let root = std::env::temp_dir().join(format!(
            "sa05-res-fallback-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let missing_dir = root.join("missing");
        let empty_dir = root.join("resources");
        std::fs::create_dir_all(&empty_dir).unwrap();

        let chosen = select_resources_dir(&[missing_dir, empty_dir.clone()]).unwrap();
        assert_eq!(chosen, empty_dir);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn normalize_windows_path_strips_extended_drive_prefix() {
        assert_eq!(
            normalize_windows_path(PathBuf::from(r"\\?\C:\Users\Test\AppData\Local\SA05")),
            PathBuf::from(r"C:\Users\Test\AppData\Local\SA05")
        );
        assert_eq!(
            normalize_windows_path(PathBuf::from(r"\\?\UNC\server\share\SA05")),
            PathBuf::from(r"\\?\UNC\server\share\SA05")
        );
    }

    #[test]
    fn tun2socks_args_use_pflag_long_flags() {
        let args = build_tun2socks_args(10808);
        assert_eq!(
            args,
            vec![
                "--device",
                "tun://sa05-tun",
                "--proxy",
                "socks5://127.0.0.1:10808",
                "--loglevel",
                "warn",
            ]
        );
    }

    #[test]
    fn parses_wait_for_exit_pid_from_args() {
        assert_eq!(
            parse_wait_for_exit_pid(["sa05-win.exe", "--wait-for-exit", "4242"]),
            Some(4242)
        );
        assert_eq!(parse_wait_for_exit_pid(["sa05-win.exe", "--autostart"]), None);
        assert_eq!(
            parse_wait_for_exit_pid(["sa05-win.exe", "--wait-for-exit", "bad"]),
            None
        );
    }
}
