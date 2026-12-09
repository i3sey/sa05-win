use std::time::Duration;

use serde_json::Value;

use crate::models::AppRelease;

pub const AUTO_UPDATE_INTERVAL_SECS: i64 = 60 * 60;

pub fn current_unix_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn is_auto_check_due(last_check_at: i64, now_secs: i64) -> bool {
    last_check_at <= 0 || now_secs.saturating_sub(last_check_at) >= AUTO_UPDATE_INTERVAL_SECS
}

pub async fn check_latest_release(repo: &str, current_version: &str) -> Result<AppRelease, String> {
    let clean_repo = repo.trim().trim_matches('/');
    if !clean_repo.contains('/') {
        return Err("Некорректный формат репозитория GitHub (ожидается owner/repo)".into());
    }
    let url = format!("https://api.github.com/repos/{clean_repo}/releases/latest");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("SA05-Win/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Ошибка запроса к GitHub: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API вернул HTTP {}", resp.status().as_u16()));
    }

    let root: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tag_name = root
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let version_name = tag_name.trim_start_matches('v').to_string();
    let name = root
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&tag_name)
        .to_string();
    let notes = root
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let html_url = root
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let published_at = root
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let assets = root
        .get("assets")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let installer_asset = assets
        .iter()
        .find(|a| {
            let n = a
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            n.ends_with(".exe") || n.ends_with(".msi")
        });

    let (asset_name, asset_url) = match installer_asset {
        Some(a) => (
            a.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            a.get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
        ),
        None => (String::new(), String::new()),
    };

    let is_newer = compare_semver(&version_name, current_version) > 0;

    Ok(AppRelease {
        tag_name,
        version_name,
        name,
        notes,
        asset_name,
        asset_url,
        html_url,
        published_at,
        is_newer,
    })
}

pub async fn download_and_launch_installer(asset_url: &str, asset_name: &str) -> Result<(), String> {
    if asset_url.is_empty() {
        return Err("В релизе отсутствует установщик (.exe / .msi)".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .user_agent(concat!("SA05-Win/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    let bytes = client
        .get(asset_url)
        .send()
        .await
        .map_err(|e| format!("Ошибка скачивания обновления: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Ошибка сервера при скачивании: {e}"))?
        .bytes()
        .await
        .map_err(|e| e.to_string())?;

    let safe_name = if asset_name.is_empty() {
        "sa05-win-setup.exe"
    } else {
        asset_name
    };
    let dest = std::env::temp_dir().join(safe_name);
    std::fs::write(&dest, &bytes).map_err(|e| format!("Не удалось сохранить установщик: {e}"))?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", "start", "", &dest.to_string_lossy()]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn()
            .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;
    }

    Ok(())
}

fn compare_semver(a: &str, b: &str) -> i32 {
    let parse = |s: &str| -> Vec<u32> {
        s.trim_start_matches('v')
            .split(|c: char| !c.is_ascii_digit())
            .filter(|p| !p.is_empty())
            .filter_map(|p| p.parse::<u32>().ok())
            .collect()
    };
    let va = parse(a);
    let vb = parse(b);
    let len = va.len().max(vb.len());
    for i in 0..len {
        let pa = *va.get(i).unwrap_or(&0);
        let pb = *vb.get(i).unwrap_or(&0);
        if pa != pb {
            return if pa > pb { 1 } else { -1 };
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_hourly_update_interval() {
        let now = 1_700_000_000;
        assert!(is_auto_check_due(0, now));
        assert!(!is_auto_check_due(now - 60, now));
        assert!(!is_auto_check_due(now - AUTO_UPDATE_INTERVAL_SECS + 1, now));
        assert!(is_auto_check_due(now - AUTO_UPDATE_INTERVAL_SECS, now));
        assert!(is_auto_check_due(now - AUTO_UPDATE_INTERVAL_SECS - 600, now));
    }
}
