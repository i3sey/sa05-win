use std::path::PathBuf;
use std::time::Duration;

use directories::ProjectDirs;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use sha2::{Digest, Sha256};
use url::Url;

use crate::models::{PersistedAppState, SubscriptionProfile, SubscriptionState};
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

pub fn load_persisted_state() -> PersistedAppState {
    let Ok(path) = state_file_path() else {
        return PersistedAppState::default();
    };
    let Ok(content) = std::fs::read_to_string(path) else {
        return PersistedAppState::default();
    };
    serde_json::from_str(&content).unwrap_or_default()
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

fn decode_header_title(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(b64) = trimmed.strip_prefix("base64:") {
        // Simple fallback if base64-encoded title is ever sent; otherwise return trimmed.
        if !b64.is_empty() {
            return trimmed.to_string();
        }
    }
    trimmed.to_string()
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
        .unwrap_or_else(|| {
            Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.to_string()))
                .unwrap_or_else(|| "Подписка SA05".to_string())
        });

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
}
