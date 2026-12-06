use std::path::PathBuf;
use std::time::Duration;

use directories::ProjectDirs;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::Url;

use crate::models::{AutoStartMode, PersistedAppState, SubscriptionProfile, SubscriptionState};
use crate::xray_config;

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const TIMEOUT_SECS: u64 = 15;

pub fn app_data_dir() -> Result<PathBuf, String> {
    let dirs = ProjectDirs::from("com", "fife", "sa05-win")
        .ok_or_else(|| "Не удалось определить папку данных приложения".to_string())?;
    let path = dirs.data_dir().to_path_buf();
    std::fs::create_dir_all(&path).map_err(|e| format!("Ошибка создания папки данных: {e}"))?;
    Ok(path)
}

fn state_file_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("state.json"))
}

fn pending_subscription_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("pending_subscription.txt"))
}

/// Decodes raw bytes written by the NSIS installer (`pending_subscription.txt`)
/// into a trimmed subscription link if non-empty.
pub fn decode_pending_subscription_bytes(bytes: &[u8]) -> Option<String> {
    let raw = if bytes.starts_with(&[0xFF, 0xFE]) || (bytes.len() >= 2 && bytes.len() % 2 == 0 && bytes[1] == 0) {
        let slice = if bytes.starts_with(&[0xFF, 0xFE]) {
            &bytes[2..]
        } else {
            bytes
        };
        let units: Vec<u16> = slice
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
        String::from_utf8_lossy(slice).into_owned()
    };
    let trimmed = raw.trim().trim_matches('\0').trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

/// Reads and deletes the one-shot subscription URL staged by the installer, if any.
pub fn take_pending_subscription_url() -> Option<String> {
    let path = pending_subscription_path().ok()?;
    let bytes = std::fs::read(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    decode_pending_subscription_bytes(&bytes)
}

pub fn load_persisted_state() -> PersistedAppState {
    let Ok(path) = state_file_path() else {
        return PersistedAppState::default();
    };
    let Ok(content) = std::fs::read_to_string(path) else {
        return PersistedAppState::default();
    };
    parse_persisted_state_str(&content)
}

fn parse_persisted_state_str(content: &str) -> PersistedAppState {
    let mut state: PersistedAppState = serde_json::from_str(content).unwrap_or_default();

    // Migrate legacy single-mode `settings.vpnMode` ("tun" | "system_proxy") if toggle fields
    // were not present yet in persisted JSON.
    if let Ok(raw) = serde_json::from_str::<Value>(content) {
        if let Some(settings_obj) = raw.get("settings").and_then(|s| s.as_object()) {
            let has_new_fields = settings_obj.contains_key("tunEnabled")
                || settings_obj.contains_key("systemProxyEnabled");
            if !has_new_fields {
                if let Some(legacy_mode) = settings_obj.get("vpnMode").and_then(|v| v.as_str()) {
                    match legacy_mode {
                        "tun" => {
                            state.settings.tun_enabled = true;
                            state.settings.system_proxy_enabled = false;
                        }
                        "system_proxy" => {
                            state.settings.tun_enabled = false;
                            state.settings.system_proxy_enabled = true;
                        }
                        _ => {}
                    }
                }
            }

            if !settings_obj.contains_key("autoStartMode")
                && settings_obj
                    .get("autoStart")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
            {
                state.settings.auto_start_mode = AutoStartMode::Normal;
            }
            state.settings.auto_start = state.settings.auto_start_mode != AutoStartMode::Off;
        }
    }

    if !state.subscription.title.is_empty() {
        let cleaned = decode_header_title(&state.subscription.title);
        state.subscription.title = if cleaned.is_empty() {
            "Подписка SA05".to_string()
        } else {
            cleaned
        };
    }
    state
}

pub fn save_persisted_state(state: &PersistedAppState) -> Result<(), String> {
    let path = state_file_path()?;
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| format!("Не удалось сохранить состояние: {e}"))
}

/// Parses `sa05://add/<percent-encoded-https-url>` deep links.
pub fn parse_deep_link(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    if !parsed.scheme().eq_ignore_ascii_case("sa05")
        || parsed.host_str().map(|h| h.eq_ignore_ascii_case("add")) != Some(true)
    {
        return None;
    }
    let encoded_path = parsed.path().trim_start_matches('/');
    if encoded_path.is_empty() {
        return None;
    }
    let decoded = percent_decode_str(encoded_path).decode_utf8().ok()?.to_string();
    let inner = Url::parse(&decoded).ok()?;
    if inner.scheme().eq_ignore_ascii_case("https") && inner.host_str().is_some_and(|h| !h.is_empty())
    {
        Some(decoded)
    } else {
        None
    }
}

/// Validates and normalizes a user-entered subscription URL or `sa05://add/...` link.
pub fn normalize_subscription_input(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Введите ссылку подписки".into());
    }
    if let Some(from_deep_link) = parse_deep_link(trimmed) {
        return Ok(from_deep_link);
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Некорректный URL подписки".to_string())?;
    if !parsed.scheme().eq_ignore_ascii_case("https") {
        return Err("Подписка должна использовать HTTPS".into());
    }
    if parsed.host_str().is_none_or(|h| h.is_empty()) {
        return Err("В URL подписки отсутствует хост".into());
    }
    Ok(trimmed.to_string())
}

fn stable_id(raw: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(raw.as_bytes());
    let digest = hasher.finalize();
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

pub fn parse_profiles(body: &str) -> Result<Vec<SubscriptionProfile>, String> {
    let array: Vec<Value> = serde_json::from_str(body)
        .map_err(|e| format!("Ответ не является JSON-массивом: {e}"))?;
    if array.is_empty() {
        return Err("Подписка не содержит профилей".into());
    }

    let mut profiles = Vec::with_capacity(array.len());
    for (index, item) in array.into_iter().enumerate() {
        let obj = item
            .as_object()
            .ok_or_else(|| format!("Профиль {} не является JSON-объектом", index + 1))?;
        let raw = serde_json::to_string_pretty(&item).map_err(|e| e.to_string())?;
        xray_config::validate(&raw)
            .map_err(|e| format!("Профиль {}: {e}", index + 1))?;
        let remarks = obj
            .get("remarks")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Профиль {}", index + 1));

        profiles.push(SubscriptionProfile {
            id: stable_id(&raw),
            remarks,
            json: raw,
        });
    }
    Ok(profiles)
}

fn resolve_refreshed_active_profile_id(
    same_subscription: bool,
    active_profile_id: &str,
    active_remarks: Option<&str>,
    downloaded: &[SubscriptionProfile],
) -> String {
    if !same_subscription {
        return downloaded[0].id.clone();
    }
    if downloaded.iter().any(|p| p.id == active_profile_id) {
        return active_profile_id.to_string();
    }
    if let Some(remarks) = active_remarks.filter(|r| !r.is_empty()) {
        if let Some(matched) = downloaded.iter().find(|p| p.remarks == remarks) {
            return matched.id.clone();
        }
    }
    downloaded[0].id.clone()
}

fn decode_base64_utf8(input: &str) -> Option<String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
        .collect();
    if cleaned.is_empty() || cleaned.len() % 4 == 1 {
        return None;
    }

    let mut out = Vec::with_capacity((cleaned.len() * 3) / 4);
    for chunk in cleaned.chunks(4) {
        let mut vals = [0u8; 4];
        for (i, &b) in chunk.iter().enumerate() {
            vals[i] = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' | b'-' => 62,
                b'/' | b'_' => 63,
                _ => return None,
            };
        }
        out.push((vals[0] << 2) | (vals[1] >> 4));
        if chunk.len() >= 3 {
            out.push((vals[1] << 4) | (vals[2] >> 2));
        }
        if chunk.len() == 4 {
            out.push((vals[2] << 6) | vals[3]);
        }
    }

    String::from_utf8(out).ok()
}

fn looks_like_raw_link(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("sa05://")
        || lower.starts_with("base64:")
}

fn decode_header_title(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let lower = trimmed.to_ascii_lowercase();
    let candidate = if lower.starts_with("base64:") {
        let b64 = trimmed[7..].trim();
        decode_base64_utf8(b64).unwrap_or_default()
    } else {
        trimmed.to_string()
    };

    let clean = candidate.trim().to_string();
    if clean.is_empty() || looks_like_raw_link(&clean) {
        String::new()
    } else {
        clean
    }
}

pub async fn fetch_subscription(
    raw_url: &str,
    previous: &SubscriptionState,
    force: bool,
) -> Result<(SubscriptionState, bool), String> {
    let url = normalize_subscription_input(raw_url)?;
    let same_subscription = previous.url == url;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(TIMEOUT_SECS))
        .user_agent("SA05-Win/0.1.0")
        .build()
        .map_err(|e| format!("Ошибка HTTP-клиента: {e}"))?;

    let mut req = client.get(&url);
    if !force && same_subscription && !previous.etag.is_empty() {
        req = req.header("If-None-Match", &previous.etag);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Не удалось загрузить подписку: {e}"))?;

    let status = resp.status();
    if status == reqwest::StatusCode::NOT_MODIFIED && same_subscription && !previous.profiles.is_empty()
    {
        let mut updated = previous.clone();
        updated.updated_at = chrono_timestamp();
        return Ok((updated, false));
    }

    if !status.is_success() {
        return Err(format!("Сервер подписки вернул HTTP {}", status.as_u16()));
    }

    let headers = resp.headers().clone();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Ошибка чтения ответа: {e}"))?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err("Ответ подписки превышает 2 МБ".into());
    }
    let body = String::from_utf8(bytes.to_vec())
        .map_err(|_| "Ответ подписки не является корректным UTF-8".to_string())?;

    let profiles = parse_profiles(&body)?;
    let active_remarks = previous.active_profile().map(|p| p.remarks.as_str());
    let active_profile_id = resolve_refreshed_active_profile_id(
        same_subscription,
        &previous.active_profile_id,
        active_remarks,
        &profiles,
    );

    let title = headers
        .get("profile-title")
        .or_else(|| headers.get("x-profile-title"))
        .and_then(|v| v.to_str().ok())
        .map(decode_header_title)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Подписка SA05".to_string());

    let etag = headers
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let user_info = headers
        .get("subscription-userinfo")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let update_interval_hours = headers
        .get("profile-update-interval")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u32>().ok());

    let state = SubscriptionState {
        url,
        title,
        profiles,
        active_profile_id,
        updated_at: chrono_timestamp(),
        etag,
        user_info,
        update_interval_hours,
    };
    Ok((state, true))
}

fn chrono_timestamp() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sa05_deep_link() {
        let link = "sa05://add/https%3A%2F%2Fexample.com%2Fsub%3Ftoken%3Dabc";
        assert_eq!(
            parse_deep_link(link).as_deref(),
            Some("https://example.com/sub?token=abc")
        );
        assert!(parse_deep_link("sa05://add/http%3A%2F%2Fexample.com").is_none());
    }

    #[test]
    fn decodes_base64_profile_title_and_rejects_raw_links() {
        assert_eq!(decode_header_title("base64:U0EwNSBWUE4="), "SA05 VPN");
        assert_eq!(
            decode_header_title("base64:8J+agCDQnNC+0LkgVlBO"),
            "🚀 Мой VPN"
        );
        assert_eq!(decode_header_title("base64:https"), "");
        assert_eq!(
            decode_header_title("base64:aHR0cHM6Ly9leGFtcGxlLmNvbS9zdWI="),
            ""
        );
        assert_eq!(decode_header_title("https://example.com/sub"), "");
        assert_eq!(decode_header_title("SA05 Custom"), "SA05 Custom");
    }

    #[test]
    fn migrates_legacy_vpn_mode_to_toggles() {
        let legacy_tun = r#"{"settings":{"vpnMode":"tun","minimizeToTray":true}}"#;
        let parsed_tun = parse_persisted_state_str(legacy_tun);
        assert!(parsed_tun.settings.tun_enabled);
        assert!(!parsed_tun.settings.system_proxy_enabled);

        let legacy_proxy = r#"{"settings":{"vpnMode":"system_proxy","minimizeToTray":true}}"#;
        let parsed_proxy = parse_persisted_state_str(legacy_proxy);
        assert!(!parsed_proxy.settings.tun_enabled);
        assert!(parsed_proxy.settings.system_proxy_enabled);

        let modern = r#"{"settings":{"tunEnabled":false,"systemProxyEnabled":false}}"#;
        let parsed_modern = parse_persisted_state_str(modern);
        assert!(!parsed_modern.settings.tun_enabled);
        assert!(!parsed_modern.settings.system_proxy_enabled);
        assert_eq!(parsed_modern.settings.auto_start_mode, AutoStartMode::Off);
        assert!(parsed_modern.settings.auto_connect);
    }

    #[test]
    fn migrates_legacy_auto_start_bool_and_preserves_mode() {
        let legacy = r#"{"settings":{"autoStart":true}}"#;
        let parsed = parse_persisted_state_str(legacy);
        assert_eq!(parsed.settings.auto_start_mode, AutoStartMode::Normal);
        assert!(parsed.settings.auto_start);

        let modern = r#"{"settings":{"autoStartMode":"minimized","autoConnect":false}}"#;
        let parsed_modern = parse_persisted_state_str(modern);
        assert_eq!(parsed_modern.settings.auto_start_mode, AutoStartMode::Minimized);
        assert!(parsed_modern.settings.auto_start);
        assert!(!parsed_modern.settings.auto_connect);
    }

    #[test]
    fn decodes_pending_subscription_utf8_and_utf16() {
        assert_eq!(
            decode_pending_subscription_bytes(b"  https://example.com/sub?a=1 \r\n"),
            Some("https://example.com/sub?a=1".to_string())
        );
        assert_eq!(decode_pending_subscription_bytes(b"   \r\n"), None);

        let mut utf16 = vec![0xFFu8, 0xFE];
        for u in "sa05://add/https%3A%2F%2Fexample.com".encode_utf16() {
            utf16.extend_from_slice(&u.to_le_bytes());
        }
        assert_eq!(
            decode_pending_subscription_bytes(&utf16),
            Some("sa05://add/https%3A%2F%2Fexample.com".to_string())
        );
    }
}
