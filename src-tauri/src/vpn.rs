use std::collections::BTreeSet;
use std::net::ToSocketAddrs;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};

use sysinfo::System;
use tauri::{AppHandle, Manager};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use crate::models::{
    ProcessItem, SubscriptionProfile, VpnConnectionStatus, VpnMode, VpnRuntimeStatus,
};
use crate::subscription::app_data_dir;
use crate::xray_config;

pub struct VpnController {
    inner: Mutex<VpnInner>,
}

struct VpnInner {
    status: VpnRuntimeStatus,
    xray_child: Option<Child>,
    tun_child: Option<Child>,
    bypass_routes: Vec<String>,
    runtime_config_path: Option<PathBuf>,
    system_proxy_applied: bool,
}

impl Default for VpnController {
    fn default() -> Self {
        Self {
            inner: Mutex::new(VpnInner {
                status: VpnRuntimeStatus::default(),
                xray_child: None,
                tun_child: None,
                bypass_routes: Vec::new(),
                runtime_config_path: None,
                system_proxy_applied: false,
            }),
        }
    }
}

impl VpnController {
    pub async fn status(&self) -> VpnRuntimeStatus {
        let mut guard = self.inner.lock().await;
        // Reconcile if xray died unexpectedly
        if guard.status.status == VpnConnectionStatus::Connected {
            if let Some(child) = guard.xray_child.as_mut() {
                if let Ok(Some(exit)) = child.try_wait() {
                    guard.status.status = VpnConnectionStatus::Error;
                    guard.status.error_message =
                        Some(format!("Xray завершился неожиданно ({exit})"));
                    Self::cleanup_locked(&mut guard).await;
                }
            }
        }
        guard.status.clone()
    }

    pub async fn connect(
        &self,
        app: &AppHandle,
        profile: &SubscriptionProfile,
        mode: VpnMode,
        excluded_processes: &[String],
    ) -> Result<VpnRuntimeStatus, String> {
        let mut guard = self.inner.lock().await;
        Self::cleanup_locked(&mut guard).await;

        guard.status = VpnRuntimeStatus {
            status: VpnConnectionStatus::Connecting,
            mode,
            running_profile_id: Some(profile.id.clone()),
            running_profile_remarks: Some(profile.remarks.clone()),
            socks_port: None,
            error_message: None,
        };

        let validated = match xray_config::validate(&profile.json) {
            Ok(v) => v,
            Err(e) => {
                guard.status.status = VpnConnectionStatus::Error;
                guard.status.error_message = Some(e.clone());
                return Err(e);
            }
        };

        let mut runtime_json = xray_config::quiet_runtime(&validated.runtime_json)?;
        runtime_json = xray_config::inject_process_exclusions(&runtime_json, excluded_processes)?;

        let http_port = if mode == VpnMode::SystemProxy {
            let existing = xray_config::find_http_port(&runtime_json);
            let port = existing.unwrap_or_else(|| validated.socks_port.saturating_add(1));
            runtime_json = xray_config::ensure_http_inbound(&runtime_json, port)?;
            Some(port)
        } else {
            None
        };

        let resources_dir = resolve_resources_dir(app)?;
        let xray_bin = resources_dir.join("xray.exe");
        if !xray_bin.exists() {
            let msg = format!(
                "Не найден xray.exe в {}. Поместите бинарник Xray-core для Windows в resources.",
                resources_dir.display()
            );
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
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_console_window(&mut xray_cmd);

        let xray_child = xray_cmd.spawn().map_err(|e| {
            let msg = format!("Не удалось запустить xray.exe: {e}");
            guard.status.status = VpnConnectionStatus::Error;
            guard.status.error_message = Some(msg.clone());
            msg
        })?;
        guard.xray_child = Some(xray_child);

        if let Err(e) = wait_for_tcp_port(validated.socks_port, Duration::from_secs(5)).await {
            Self::cleanup_locked(&mut guard).await;
            guard.status.status = VpnConnectionStatus::Error;
            guard.status.error_message = Some(e.clone());
            return Err(e);
        }

        match mode {
            VpnMode::SystemProxy => {
                let port = http_port.unwrap_or(validated.socks_port.saturating_add(1));
                if let Err(e) = set_windows_system_proxy(Some(port)) {
                    Self::cleanup_locked(&mut guard).await;
                    guard.status.status = VpnConnectionStatus::Error;
                    guard.status.error_message = Some(e.clone());
                    return Err(e);
                }
                guard.system_proxy_applied = true;
            }
            VpnMode::Tun => {
                let tun_bin = resources_dir.join("tun2socks.exe");
                let wintun_dll = resources_dir.join("wintun.dll");
                if !tun_bin.exists() || !wintun_dll.exists() {
                    Self::cleanup_locked(&mut guard).await;
                    let msg = format!(
                        "Для режима TUN нужны tun2socks.exe и wintun.dll в {}",
                        resources_dir.display()
                    );
                    guard.status.status = VpnConnectionStatus::Error;
                    guard.status.error_message = Some(msg.clone());
                    return Err(msg);
                }

                // Add bypass routes for Xray server IPs before hijacking 0.0.0.0/1 + 128.0.0.0/1
                let remote_addrs = xray_config::extract_remote_addresses(&profile.json);
                let bypass_ips = add_tun_bypass_routes(&remote_addrs);
                guard.bypass_routes = bypass_ips;

                let mut tun_cmd = Command::new(&tun_bin);
                tun_cmd
                    .arg("-device")
                    .arg("tun://sa05-tun")
                    .arg("-proxy")
                    .arg(format!("socks5://127.0.0.1:{}", validated.socks_port))
                    .arg("-loglevel")
                    .arg("error")
                    .current_dir(&resources_dir)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                hide_console_window(&mut tun_cmd);

                let tun_child = match tun_cmd.spawn() {
                    Ok(c) => c,
                    Err(e) => {
                        Self::cleanup_locked(&mut guard).await;
                        let msg = format!("Не удалось запустить tun2socks.exe: {e}");
                        guard.status.status = VpnConnectionStatus::Error;
                        guard.status.error_message = Some(msg.clone());
                        return Err(msg);
                    }
                };
                guard.tun_child = Some(tun_child);

                if let Err(e) = configure_wintun_interface("sa05-tun").await {
                    Self::cleanup_locked(&mut guard).await;
                    guard.status.status = VpnConnectionStatus::Error;
                    guard.status.error_message = Some(e.clone());
                    return Err(e);
                }
            }
        }

        guard.status.status = VpnConnectionStatus::Connected;
        guard.status.socks_port = Some(validated.socks_port);
        Ok(guard.status.clone())
    }

    pub async fn disconnect(&self) -> VpnRuntimeStatus {
        let mut guard = self.inner.lock().await;
        guard.status.status = VpnConnectionStatus::Disconnecting;
        Self::cleanup_locked(&mut guard).await;
        guard.status = VpnRuntimeStatus {
            status: VpnConnectionStatus::Disconnected,
            mode: guard.status.mode,
            running_profile_id: None,
            running_profile_remarks: None,
            socks_port: None,
            error_message: None,
        };
        guard.status.clone()
    }

    async fn cleanup_locked(guard: &mut VpnInner) {
        if guard.system_proxy_applied {
            let _ = set_windows_system_proxy(None);
            guard.system_proxy_applied = false;
        }
        if !guard.bypass_routes.is_empty() || guard.tun_child.is_some() {
            teardown_wintun_routes(&guard.bypass_routes);
            guard.bypass_routes.clear();
        }
        if let Some(mut tun) = guard.tun_child.take() {
            let _ = tun.kill().await;
        }
        if let Some(mut xray) = guard.xray_child.take() {
            let _ = xray.kill().await;
        }
        if let Some(path) = guard.runtime_config_path.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn resolve_resources_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let nested = res_dir.join("resources");
        if nested.exists() {
            return Ok(nested);
        }
        if res_dir.join("geoip.dat").exists() || res_dir.join("xray.exe").exists() {
            return Ok(res_dir);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        let dev_res = cwd.join("src-tauri").join("resources");
        if dev_res.exists() {
            return Ok(dev_res);
        }
        let direct_res = cwd.join("resources");
        if direct_res.exists() {
            return Ok(direct_res);
        }
    }
    Err("Папка resources не найдена".into())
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

fn hide_console_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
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
fn default_gateway_ip() -> Option<String> {
    let output = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop",
        ])
        .output()
        .ok()?;
    let gw = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if gw.is_empty() || gw == "0.0.0.0" {
        None
    } else {
        Some(gw)
    }
}

#[cfg(not(windows))]
fn default_gateway_ip() -> Option<String> {
    None
}

fn add_tun_bypass_routes(remote_addrs: &[String]) -> Vec<String> {
    let Some(gw) = default_gateway_ip() else {
        return Vec::new();
    };
    let mut added = Vec::new();
    for addr in remote_addrs {
        if let Ok(resolved) = format!("{addr}:443").to_socket_addrs() {
            for sock in resolved {
                if sock.is_ipv4() {
                    let ip = sock.ip().to_string();
                    if !added.contains(&ip) {
                        let ok = std::process::Command::new("route")
                            .args(["add", &ip, "mask", "255.255.255.255", &gw, "metric", "1"])
                            .status()
                            .is_ok_and(|s| s.success());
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

async fn configure_wintun_interface(iface_name: &str) -> Result<(), String> {
    tokio::time::sleep(Duration::from_millis(900)).await;
    let status = Command::new("netsh")
        .args([
            "interface",
            "ip",
            "set",
            "address",
            &format!("name={iface_name}"),
            "static",
            "10.10.10.2",
            "255.255.255.252",
        ])
        .status()
        .await
        .map_err(|e| format!("Ошибка netsh: {e}"))?;
    if !status.success() {
        return Err(
            "Не удалось настроить TUN-интерфейс (для режима TUN требуются права администратора)"
                .into(),
        );
    }

    let _ = Command::new("netsh")
        .args([
            "interface",
            "ip",
            "set",
            "dns",
            &format!("name={iface_name}"),
            "static",
            "1.1.1.1",
        ])
        .status()
        .await;

    let _ = Command::new("route")
        .args(["add", "0.0.0.0", "mask", "128.0.0.0", "10.10.10.1", "metric", "5"])
        .status()
        .await;
    let _ = Command::new("route")
        .args(["add", "128.0.0.0", "mask", "128.0.0.0", "10.10.10.1", "metric", "5"])
        .status()
        .await;
    Ok(())
}

fn teardown_wintun_routes(bypass_ips: &[String]) {
    let _ = std::process::Command::new("route")
        .args(["delete", "0.0.0.0", "mask", "128.0.0.0", "10.10.10.1"])
        .status();
    let _ = std::process::Command::new("route")
        .args(["delete", "128.0.0.0", "mask", "128.0.0.0", "10.10.10.1"])
        .status();
    for ip in bypass_ips {
        let _ = std::process::Command::new("route")
            .args(["delete", ip])
            .status();
    }
}
