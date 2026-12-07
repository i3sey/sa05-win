use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sysinfo::System;
use url::Url;

use crate::models::{
    DiscordInstallationStatus, DroverOverview, DroverProxyMatch, DroverProxyProtocol,
};
use crate::subscription::app_data_dir;

const DROVER_REPO: &str = "hdrover/discord-drover";

struct ChannelDef {
    channel: &'static str,
    folder_name: &'static str,
    exe_name: &'static str,
}

const CHANNELS: &[ChannelDef] = &[
    ChannelDef {
        channel: "Discord",
        folder_name: "Discord",
        exe_name: "Discord.exe",
    },
    ChannelDef {
        channel: "Discord PTB",
        folder_name: "DiscordPTB",
        exe_name: "DiscordPTB.exe",
    },
    ChannelDef {
        channel: "Discord Canary",
        folder_name: "DiscordCanary",
        exe_name: "DiscordCanary.exe",
    },
    ChannelDef {
        channel: "Discord Development",
        folder_name: "DiscordDevelopment",
        exe_name: "DiscordDevelopment.exe",
    },
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DroverCacheMeta {
    tag_name: String,
    asset_name: String,
    downloaded_at: i64,
}

pub fn drover_cache_dir() -> Result<PathBuf, String> {
    let dir = app_data_dir()?.join("drover");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Ошибка создания кэша Drover: {e}"))?;
    Ok(dir)
}

fn read_cache_meta(cache_dir: &Path) -> Option<DroverCacheMeta> {
    let raw = std::fs::read_to_string(cache_dir.join("meta.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn get_overview(
    socks_port: Option<u16>,
    http_port: Option<u16>,
    vpn_connected: bool,
    custom_dir: Option<&str>,
) -> DroverOverview {
    let installations = detect_installations(socks_port, http_port, custom_dir);
    let expected_socks_proxy = socks_port.map(|p| format!("socks5://127.0.0.1:{p}"));
    let expected_http_proxy = http_port.map(|p| format!("http://127.0.0.1:{p}"));

    let (cached_version, cached_ready) = match drover_cache_dir() {
        Ok(dir) => {
            let ready = dir.join("version.dll").is_file();
            let version = read_cache_meta(&dir).map(|m| m.tag_name);
            (version, ready)
        }
        Err(_) => (None, false),
    };

    DroverOverview {
        installations,
        expected_socks_proxy,
        expected_http_proxy,
        vpn_connected,
        cached_version,
        cached_ready,
    }
}

pub fn detect_installations(
    socks_port: Option<u16>,
    http_port: Option<u16>,
    custom_dir: Option<&str>,
) -> Vec<DiscordInstallationStatus> {
    let running = collect_running_discord_dirs();
    let mut results = Vec::new();
    let mut seen_app_dirs: HashSet<String> = HashSet::new();

    if let Some(local_app_data) = local_app_data_dir() {
        for ch in CHANNELS {
            let root = local_app_data.join(ch.folder_name);
            if !root.is_dir() {
                continue;
            }
            if let Some(status) = inspect_root_dir(
                ch.channel,
                &root,
                ch.exe_name,
                &running,
                socks_port,
                http_port,
            ) {
                seen_app_dirs.insert(status.app_dir.to_lowercase());
                results.push(status);
            }
        }
    }

    // Check any running Discord executables from non-standard locations
    for (exe_name_lower, dirs) in &running {
        let ch = CHANNELS
            .iter()
            .find(|c| c.exe_name.eq_ignore_ascii_case(exe_name_lower));
        let (channel, exe_name) = match ch {
            Some(c) => (c.channel, c.exe_name),
            None => ("Discord (Custom)", "Discord.exe"),
        };
        for dir in dirs {
            let key = dir.to_string_lossy().to_lowercase();
            if seen_app_dirs.contains(&key) {
                continue;
            }
            let exe_path = dir.join(exe_name);
            if exe_path.is_file() {
                let root = dir.parent().unwrap_or(dir).to_path_buf();
                let status = build_installation_status(
                    channel,
                    &root,
                    dir,
                    exe_name,
                    &exe_path,
                    true,
                    0,
                    socks_port,
                    http_port,
                );
                seen_app_dirs.insert(key);
                results.push(status);
            }
        }
    }

    // Check optional custom user-supplied path (either root dir with app-* or direct app-* dir)
    if let Some(raw_custom) = custom_dir.map(str::trim).filter(|s| !s.is_empty()) {
        let custom_path = PathBuf::from(raw_custom);
        if custom_path.is_dir() {
            if let Some(status) =
                inspect_custom_dir(&custom_path, &running, socks_port, http_port)
            {
                let key = status.app_dir.to_lowercase();
                if !seen_app_dirs.contains(&key) {
                    results.push(status);
                }
            }
        }
    }

    results
}

fn inspect_custom_dir(
    path: &Path,
    running: &[(String, Vec<PathBuf>)],
    socks_port: Option<u16>,
    http_port: Option<u16>,
) -> Option<DiscordInstallationStatus> {
    for ch in CHANNELS {
        let direct_exe = path.join(ch.exe_name);
        if direct_exe.is_file() {
            let root = path.parent().unwrap_or(path).to_path_buf();
            let is_running = is_dir_running(ch.exe_name, path, running);
            return Some(build_installation_status(
                &format!("{} (вручную)", ch.channel),
                &root,
                path,
                ch.exe_name,
                &direct_exe,
                is_running,
                0,
                socks_port,
                http_port,
            ));
        }
        if let Some(status) = inspect_root_dir(
            &format!("{} (вручную)", ch.channel),
            path,
            ch.exe_name,
            running,
            socks_port,
            http_port,
        ) {
            return Some(status);
        }
    }
    None
}

fn inspect_root_dir(
    channel: &str,
    root_dir: &Path,
    exe_name: &str,
    running: &[(String, Vec<PathBuf>)],
    socks_port: Option<u16>,
    http_port: Option<u16>,
) -> Option<DiscordInstallationStatus> {
    let entries = std::fs::read_dir(root_dir).ok()?;
    let mut app_dirs: Vec<(Vec<u64>, PathBuf)> = Vec::new();

    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.to_ascii_lowercase().starts_with("app-") {
            continue;
        }
        if !p.join(exe_name).is_file() {
            continue;
        }
        let ver = parse_version_tuple(name);
        app_dirs.push((ver, p));
    }

    if app_dirs.is_empty() {
        return None;
    }

    // Highest version first
    app_dirs.sort_by(|a, b| b.0.cmp(&a.0));

    // Prefer a running app-* folder if Discord is currently running from one of them
    let active_dir = app_dirs
        .iter()
        .find(|(_, d)| is_dir_running(exe_name, d, running))
        .map(|(_, d)| d.clone())
        .unwrap_or_else(|| app_dirs[0].1.clone());

    let is_running = is_dir_running(exe_name, &active_dir, running);
    let exe_path = active_dir.join(exe_name);
    let stale_count = app_dirs.len().saturating_sub(1);

    Some(build_installation_status(
        channel,
        root_dir,
        &active_dir,
        exe_name,
        &exe_path,
        is_running,
        stale_count,
        socks_port,
        http_port,
    ))
}

#[allow(clippy::too_many_arguments)]
fn build_installation_status(
    channel: &str,
    root_dir: &Path,
    app_dir: &Path,
    exe_name: &str,
    exe_path: &Path,
    is_running: bool,
    stale_app_dirs_count: usize,
    socks_port: Option<u16>,
    http_port: Option<u16>,
) -> DiscordInstallationStatus {
    let folder_name = app_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("app");
    let app_version = folder_name
        .strip_prefix("app-")
        .or_else(|| folder_name.strip_prefix("APP-"))
        .unwrap_or(folder_name)
        .to_string();

    let drover_installed = app_dir.join("version.dll").is_file();
    let ini_path = app_dir.join("drover.ini");
    let config_exists = ini_path.is_file();
    let packet_bin_exists = app_dir.join("drover-packet.bin").is_file();

    let configured_proxy = if config_exists {
        std::fs::read(&ini_path)
            .ok()
            .and_then(|bytes| parse_drover_ini(&String::from_utf8_lossy(&bytes)))
    } else {
        None
    };

    let proxy_match = classify_proxy_match(
        drover_installed,
        configured_proxy.as_deref(),
        socks_port,
        http_port,
    );

    DiscordInstallationStatus {
        channel: channel.to_string(),
        root_dir: root_dir.to_string_lossy().to_string(),
        app_dir: app_dir.to_string_lossy().to_string(),
        app_version,
        exe_name: exe_name.to_string(),
        exe_path: exe_path.to_string_lossy().to_string(),
        is_running,
        drover_installed,
        config_exists,
        packet_bin_exists,
        configured_proxy,
        proxy_match,
        expected_socks_proxy: socks_port.map(|p| format!("socks5://127.0.0.1:{p}")),
        expected_http_proxy: http_port.map(|p| format!("http://127.0.0.1:{p}")),
        stale_app_dirs_count,
    }
}

fn local_app_data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            directories::BaseDirs::new().map(|b| b.data_local_dir().to_path_buf())
        })
}

fn collect_running_discord_dirs() -> Vec<(String, Vec<PathBuf>)> {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut grouped: Vec<(String, Vec<PathBuf>)> = Vec::new();

    for proc_ in sys.processes().values() {
        let name = proc_.name().to_string_lossy().to_lowercase();
        if !name.starts_with("discord") {
            continue;
        }
        if let Some(parent) = proc_.exe().and_then(|p| p.parent()).map(Path::to_path_buf) {
            if let Some((_, list)) = grouped.iter_mut().find(|(n, _)| n == &name) {
                if !list.iter().any(|existing| {
                    existing
                        .to_string_lossy()
                        .eq_ignore_ascii_case(&parent.to_string_lossy())
                }) {
                    list.push(parent);
                }
            } else {
                grouped.push((name, vec![parent]));
            }
        } else if !grouped.iter().any(|(n, _)| n == &name) {
            grouped.push((name, Vec::new()));
        }
    }

    grouped
}

fn is_dir_running(exe_name: &str, app_dir: &Path, running: &[(String, Vec<PathBuf>)]) -> bool {
    let target_name = exe_name.to_lowercase();
    let target_dir = app_dir.to_string_lossy().to_lowercase();
    for (name, dirs) in running {
        if name != &target_name {
            continue;
        }
        if dirs.is_empty() {
            return true;
        }
        if dirs
            .iter()
            .any(|d| d.to_string_lossy().to_lowercase() == target_dir)
        {
            return true;
        }
    }
    false
}

pub fn parse_version_tuple(folder_name: &str) -> Vec<u64> {
    let trimmed = folder_name
        .strip_prefix("app-")
        .or_else(|| folder_name.strip_prefix("APP-"))
        .unwrap_or(folder_name);
    trimmed
        .split('.')
        .filter_map(|part| part.trim().parse::<u64>().ok())
        .collect()
}

pub fn parse_drover_ini(raw: &str) -> Option<String> {
    let content = raw.trim_start_matches('\u{feff}');
    let mut in_drover_section = true; // Allow sectionless fallback until a section header appears
    let mut found_drover_section = false;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            let section = trimmed[1..trimmed.len() - 1].trim();
            if section.eq_ignore_ascii_case("drover") {
                in_drover_section = true;
                found_drover_section = true;
            } else {
                in_drover_section = false;
            }
            continue;
        }
        if !in_drover_section && found_drover_section {
            continue;
        }
        if !in_drover_section {
            continue;
        }
        if let Some((key, value)) = trimmed.split_once('=') {
            if key.trim().eq_ignore_ascii_case("proxy") {
                let cleaned = value
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim()
                    .to_string();
                return Some(cleaned);
            }
        }
    }
    None
}

pub fn classify_proxy_match(
    drover_installed: bool,
    configured_proxy: Option<&str>,
    socks_port: Option<u16>,
    http_port: Option<u16>,
) -> DroverProxyMatch {
    if !drover_installed {
        return DroverProxyMatch::NotInstalled;
    }
    let Some(raw) = configured_proxy else {
        return DroverProxyMatch::MissingConfig;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return DroverProxyMatch::DirectMode;
    }

    let Ok(parsed) = Url::parse(trimmed) else {
        return DroverProxyMatch::OtherProxy;
    };
    let Some(host) = parsed.host_str() else {
        return DroverProxyMatch::OtherProxy;
    };
    let is_loopback = host.eq_ignore_ascii_case("127.0.0.1")
        || host.eq_ignore_ascii_case("localhost")
        || host == "::1"
        || host == "[::1]";
    if !is_loopback {
        return DroverProxyMatch::OtherProxy;
    }

    let Some(port) = parsed.port() else {
        return DroverProxyMatch::OtherProxy;
    };

    let scheme = parsed.scheme().to_ascii_lowercase();
    let matches = match scheme.as_str() {
        "socks5" | "socks5h" | "socks" => socks_port == Some(port),
        "http" | "https" => http_port == Some(port),
        _ => false,
    };

    if matches {
        DroverProxyMatch::MatchesOurProxy
    } else {
        DroverProxyMatch::OtherProxy
    }
}

pub async fn download_latest_drover(socks_port: Option<u16>) -> Result<String, String> {
    let cache_dir = drover_cache_dir()?;
    let release_url = format!("https://api.github.com/repos/{DROVER_REPO}/releases/latest");

    let primary_client = build_http_client(socks_port)?;
    let (active_client, resp) = match primary_client
        .get(&release_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) => (primary_client, r),
        Err(first_err) => {
            if socks_port.is_some() {
                // Retry direct if proxy request failed
                let direct = build_http_client(None)?;
                let r = direct
                    .get(&release_url)
                    .header("Accept", "application/vnd.github+json")
                    .send()
                    .await
                    .map_err(|_| format!("Ошибка запроса к GitHub ({DROVER_REPO}): {first_err}"))?;
                (direct, r)
            } else {
                return Err(format!("Ошибка запроса к GitHub ({DROVER_REPO}): {first_err}"));
            }
        }
    };

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub API вернул HTTP {} для {DROVER_REPO}",
            resp.status().as_u16()
        ));
    }

    let root: Value = resp
        .json()
        .await
        .map_err(|e| format!("Ошибка разбора ответа GitHub: {e}"))?;
    let tag_name = root
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("latest")
        .to_string();

    let assets = root
        .get("assets")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "В релизе Drover отсутствуют файлы (assets)".to_string())?;

    let zip_asset = assets
        .iter()
        .find(|a| {
            a.get("name")
                .and_then(|v| v.as_str())
                .is_some_and(|n| n.to_ascii_lowercase().ends_with(".zip"))
        })
        .ok_or_else(|| "В последнем релизе Drover не найден .zip архив".to_string())?;

    let asset_name = zip_asset
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("drover.zip")
        .to_string();
    let download_url = zip_asset
        .get("browser_download_url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Отсутствует ссылка на скачивание архива Drover".to_string())?;

    let bytes = active_client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Не удалось скачать архив Drover: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Ошибка сервера при скачивании Drover: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("Ошибка чтения архива Drover: {e}"))?;

    let temp_zip = cache_dir.join("drover-download.zip");
    let extract_dir = cache_dir.join("extract-tmp");
    if extract_dir.exists() {
        let _ = std::fs::remove_dir_all(&extract_dir);
    }
    std::fs::create_dir_all(&extract_dir)
        .map_err(|e| format!("Не удалось создать временную папку распаковки: {e}"))?;
    std::fs::write(&temp_zip, &bytes)
        .map_err(|e| format!("Не удалось сохранить архив Drover: {e}"))?;

    let extract_res = extract_zip_archive(&temp_zip, &extract_dir);
    let _ = std::fs::remove_file(&temp_zip);
    if let Err(e) = extract_res {
        let _ = std::fs::remove_dir_all(&extract_dir);
        return Err(e);
    }

    let version_dll = find_file_recursive(&extract_dir, "version.dll")
        .ok_or_else(|| "В архиве Drover не найден файл version.dll".to_string())?;
    std::fs::copy(&version_dll, cache_dir.join("version.dll"))
        .map_err(|e| format!("Не удалось сохранить version.dll в кэш: {e}"))?;

    if let Some(packet_bin) = find_file_recursive(&extract_dir, "drover-packet.bin") {
        let _ = std::fs::copy(&packet_bin, cache_dir.join("drover-packet.bin"));
    }

    let _ = std::fs::remove_dir_all(&extract_dir);

    let meta = DroverCacheMeta {
        tag_name: tag_name.clone(),
        asset_name,
        downloaded_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0),
    };
    if let Ok(meta_json) = serde_json::to_string_pretty(&meta) {
        let _ = std::fs::write(cache_dir.join("meta.json"), meta_json);
    }

    Ok(tag_name)
}

fn build_http_client(socks_port: Option<u16>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent(concat!("SA05-Win/", env!("CARGO_PKG_VERSION")));
    if let Some(port) = socks_port {
        let proxy = reqwest::Proxy::all(format!("socks5h://127.0.0.1:{port}"))
            .map_err(|e| e.to_string())?;
        builder = builder.proxy(proxy);
    }
    builder.build().map_err(|e| e.to_string())
}

fn extract_zip_archive(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let mut cmd = std::process::Command::new("tar");
    cmd.arg("-xf").arg(zip_path).arg("-C").arg(dest_dir);
    hide_std_console(&mut cmd);
    if let Ok(status) = cmd.status() {
        if status.success() {
            return Ok(());
        }
    }

    // Fallback to PowerShell Expand-Archive
    let script = format!(
        "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
        zip_path.to_string_lossy().replace('\'', "''"),
        dest_dir.to_string_lossy().replace('\'', "''")
    );
    let mut ps = std::process::Command::new("powershell");
    ps.args(["-NoProfile", "-Command", &script]);
    hide_std_console(&mut ps);
    let status = ps
        .status()
        .map_err(|e| format!("Не удалось запустить распаковку архива: {e}"))?;
    if !status.success() {
        return Err("Не удалось распаковать архив Drover".into());
    }
    Ok(())
}

fn find_file_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if let Some(found) = find_file_recursive(&p, target_name) {
                return Some(found);
            }
        } else if p
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case(target_name))
        {
            return Some(p);
        }
    }
    None
}

fn hide_std_console(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

pub fn build_proxy_url(
    protocol: DroverProxyProtocol,
    socks_port: Option<u16>,
    http_port: Option<u16>,
) -> Result<String, String> {
    match protocol {
        DroverProxyProtocol::Socks5 => {
            let port = socks_port
                .ok_or_else(|| "Не найден SOCKS5-порт в активном профиле SA05".to_string())?;
            Ok(format!("socks5://127.0.0.1:{port}"))
        }
        DroverProxyProtocol::Http => {
            let port = http_port
                .ok_or_else(|| "Не найден HTTP-порт в активном профиле SA05".to_string())?;
            Ok(format!("http://127.0.0.1:{port}"))
        }
        DroverProxyProtocol::Direct => Ok(String::new()),
    }
}

pub fn write_drover_ini(app_dir: &Path, proxy_url: &str) -> Result<(), String> {
    let ini_content = format!(
        "[drover]\r\n; Managed by SA05 for Windows\r\nproxy = {}\r\n",
        proxy_url.trim()
    );
    std::fs::write(app_dir.join("drover.ini"), ini_content)
        .map_err(|e| format!("Не удалось записать drover.ini: {e}"))
}

fn resolve_exe_in_app_dir(app_dir: &Path) -> Result<(String, PathBuf), String> {
    for ch in CHANNELS {
        let p = app_dir.join(ch.exe_name);
        if p.is_file() {
            return Ok((ch.exe_name.to_string(), p));
        }
    }
    Err(format!(
        "В папке {} не найден исполняемый файл Discord (Discord.exe)",
        app_dir.display()
    ))
}

fn stop_discord_in_dir(app_dir: &Path, exe_name: &str) -> bool {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let target_name = exe_name.to_lowercase();
    let target_dir = app_dir.to_string_lossy().to_lowercase();

    let mut pids = Vec::new();
    for (pid, proc_) in sys.processes() {
        let name = proc_.name().to_string_lossy().to_lowercase();
        if name != target_name {
            continue;
        }
        let same_dir = proc_
            .exe()
            .and_then(|p| p.parent())
            .is_some_and(|parent| parent.to_string_lossy().to_lowercase() == target_dir);
        if same_dir || proc_.exe().is_none() {
            pids.push(*pid);
            let _ = proc_.kill();
        }
    }

    if pids.is_empty() {
        return false;
    }

    // Wait up to 3.5 seconds for Discord processes to exit and release file locks on version.dll
    for _ in 0..35 {
        std::thread::sleep(Duration::from_millis(100));
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let still_alive = pids.iter().any(|pid| sys.process(*pid).is_some());
        if !still_alive {
            break;
        }
    }
    std::thread::sleep(Duration::from_millis(250));
    true
}

pub fn launch_discord(app_dir: &Path, exe_name: &str) -> Result<(), String> {
    let root_dir = app_dir.parent();
    if let Some(root) = root_dir {
        let update_exe = root.join("Update.exe");
        if update_exe.is_file() {
            let mut cmd = std::process::Command::new(&update_exe);
            cmd.args(["--processStart", exe_name]);
            hide_std_console(&mut cmd);
            cmd.spawn()
                .map_err(|e| format!("Не удалось запустить Discord через Update.exe: {e}"))?;
            return Ok(());
        }
    }

    let exe_path = app_dir.join(exe_name);
    let mut cmd = std::process::Command::new(&exe_path);
    cmd.current_dir(app_dir);
    hide_std_console(&mut cmd);
    cmd.spawn()
        .map_err(|e| format!("Не удалось запустить {}: {e}", exe_path.display()))?;
    Ok(())
}

pub async fn install_or_reinstall(
    app_dir: &Path,
    protocol: DroverProxyProtocol,
    socks_port: Option<u16>,
    http_port: Option<u16>,
    restart_discord: bool,
    force_download: bool,
) -> Result<(), String> {
    if !app_dir.is_dir() {
        return Err(format!("Папка не найдена: {}", app_dir.display()));
    }
    let (exe_name, _) = resolve_exe_in_app_dir(app_dir)?;
    let proxy_url = build_proxy_url(protocol, socks_port, http_port)?;

    let cache_dir = drover_cache_dir()?;
    let cached_dll = cache_dir.join("version.dll");
    if force_download || !cached_dll.is_file() {
        download_latest_drover(socks_port).await?;
    }
    if !cached_dll.is_file() {
        return Err("Файл version.dll не найден в кэше Drover".into());
    }

    let was_running = stop_discord_in_dir(app_dir, &exe_name);

    std::fs::copy(&cached_dll, app_dir.join("version.dll")).map_err(|e| {
        format!(
            "Не удалось скопировать version.dll в {} (возможно, Discord всё ещё запущен): {e}",
            app_dir.display()
        )
    })?;

    let cached_packet = cache_dir.join("drover-packet.bin");
    if cached_packet.is_file() {
        let _ = std::fs::copy(&cached_packet, app_dir.join("drover-packet.bin"));
    }

    write_drover_ini(app_dir, &proxy_url)?;

    if was_running && restart_discord {
        launch_discord(app_dir, &exe_name)?;
    }

    Ok(())
}

pub fn update_proxy_config(
    app_dir: &Path,
    protocol: DroverProxyProtocol,
    socks_port: Option<u16>,
    http_port: Option<u16>,
    restart_discord: bool,
) -> Result<(), String> {
    if !app_dir.is_dir() {
        return Err(format!("Папка не найдена: {}", app_dir.display()));
    }
    if !app_dir.join("version.dll").is_file() {
        return Err("Drover ещё не установлен в эту папку (нет version.dll)".into());
    }
    let (exe_name, _) = resolve_exe_in_app_dir(app_dir)?;
    let proxy_url = build_proxy_url(protocol, socks_port, http_port)?;

    write_drover_ini(app_dir, &proxy_url)?;

    if restart_discord {
        let was_running = stop_discord_in_dir(app_dir, &exe_name);
        if was_running {
            launch_discord(app_dir, &exe_name)?;
        }
    }

    Ok(())
}

pub fn uninstall(app_dir: &Path, restart_discord: bool) -> Result<(), String> {
    if !app_dir.is_dir() {
        return Err(format!("Папка не найдена: {}", app_dir.display()));
    }
    let (exe_name, _) = resolve_exe_in_app_dir(app_dir)?;
    let was_running = stop_discord_in_dir(app_dir, &exe_name);

    for fname in ["version.dll", "drover.ini", "drover-packet.bin"] {
        let path = app_dir.join(fname);
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| {
                format!(
                    "Не удалось удалить {} (возможно, Discord всё ещё запущен): {e}",
                    path.display()
                )
            })?;
        }
    }

    if was_running && restart_discord {
        launch_discord(app_dir, &exe_name)?;
    }
    Ok(())
}

pub fn restart_discord_in_dir(app_dir: &Path) -> Result<(), String> {
    if !app_dir.is_dir() {
        return Err(format!("Папка не найдена: {}", app_dir.display()));
    }
    let (exe_name, _) = resolve_exe_in_app_dir(app_dir)?;
    let _ = stop_discord_in_dir(app_dir, &exe_name);
    launch_discord(app_dir, &exe_name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_drover_ini_variants() {
        let ini1 = "[drover]\n; comment\nproxy = http://127.0.0.1:10809\n";
        assert_eq!(
            parse_drover_ini(ini1).as_deref(),
            Some("http://127.0.0.1:10809")
        );

        let ini2 = "\u{feff}[Drover]\r\nPROXY=socks5://127.0.0.1:10808\r\n";
        assert_eq!(
            parse_drover_ini(ini2).as_deref(),
            Some("socks5://127.0.0.1:10808")
        );

        let direct = "[drover]\nproxy =\n";
        assert_eq!(parse_drover_ini(direct).as_deref(), Some(""));

        let no_proxy = "[other]\nproxy = http://127.0.0.1:1080\n";
        assert_eq!(parse_drover_ini(no_proxy), None);
    }

    #[test]
    fn classifies_proxy_match_correctly() {
        assert_eq!(
            classify_proxy_match(false, None, Some(10808), Some(10809)),
            DroverProxyMatch::NotInstalled
        );
        assert_eq!(
            classify_proxy_match(true, None, Some(10808), Some(10809)),
            DroverProxyMatch::MissingConfig
        );
        assert_eq!(
            classify_proxy_match(true, Some(""), Some(10808), Some(10809)),
            DroverProxyMatch::DirectMode
        );
        assert_eq!(
            classify_proxy_match(
                true,
                Some("socks5://127.0.0.1:10808"),
                Some(10808),
                Some(10809)
            ),
            DroverProxyMatch::MatchesOurProxy
        );
        assert_eq!(
            classify_proxy_match(
                true,
                Some("http://localhost:10809"),
                Some(10808),
                Some(10809)
            ),
            DroverProxyMatch::MatchesOurProxy
        );
        assert_eq!(
            classify_proxy_match(
                true,
                Some("http://127.0.0.1:2080"),
                Some(10808),
                Some(10809)
            ),
            DroverProxyMatch::OtherProxy
        );
        assert_eq!(
            classify_proxy_match(
                true,
                Some("socks5://127.0.0.1:10809"),
                Some(10808),
                Some(10809)
            ),
            DroverProxyMatch::OtherProxy
        );
    }

    #[test]
    fn sorts_discord_app_versions_numerically() {
        let mut versions = vec![
            parse_version_tuple("app-1.0.9165"),
            parse_version_tuple("app-1.0.10002"),
            parse_version_tuple("app-1.0.9175"),
        ];
        versions.sort_by(|a, b| b.cmp(a));
        assert_eq!(versions[0], vec![1, 0, 10002]);
        assert_eq!(versions[1], vec![1, 0, 9175]);
        assert_eq!(versions[2], vec![1, 0, 9165]);
    }
}
