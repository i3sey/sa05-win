use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::models::LogEntry;

const MAX_LOG_ENTRIES: usize = 300;

#[derive(Default)]
pub struct LogBuffer {
    entries: Mutex<VecDeque<LogEntry>>,
}

impl LogBuffer {
    pub fn push(&self, source: &str, raw_line: &str) {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            return;
        }
        let redacted = redact_sensitive(trimmed);
        let entry = LogEntry {
            timestamp: current_unix_millis(),
            source: source.to_string(),
            line: redacted,
        };
        if let Ok(mut guard) = self.entries.lock() {
            while guard.len() >= MAX_LOG_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry);
        }
    }

    pub fn list(&self) -> Vec<LogEntry> {
        self.entries
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
    }
}

fn current_unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Redacts UUIDs and common credential/header values before storing or exporting logs.
pub fn redact_sensitive(input: &str) -> String {
    let mut out = mask_uuids(input);
    for key in ["password=", "password:", "token=", "authorization:", "secret=", "uuid="] {
        out = mask_key_value(&out, key);
    }
    out
}

fn mask_uuids(s: &str) -> String {
    let bytes = s.as_bytes();
    if bytes.len() < 36 {
        return s.to_string();
    }
    let mut result = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 36 <= bytes.len() && is_uuid_slice(&bytes[i..i + 36]) {
            let prev_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
            let next_ok = i + 36 == bytes.len() || !bytes[i + 36].is_ascii_alphanumeric();
            if prev_ok && next_ok {
                result.push_str(&s[i..i + 4]);
                result.push_str("****-****-****-");
                result.push_str(&s[i + 32..i + 36]);
                i += 36;
                continue;
            }
        }
        let ch = s[i..].chars().next().unwrap_or(' ');
        result.push(ch);
        i += ch.len_utf8();
    }
    result
}

fn is_uuid_slice(b: &[u8]) -> bool {
    if b.len() != 36 {
        return false;
    }
    for (idx, &ch) in b.iter().enumerate() {
        if matches!(idx, 8 | 13 | 18 | 23) {
            if ch != b'-' {
                return false;
            }
        } else if !ch.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

fn mask_key_value(s: &str, key_lower: &str) -> String {
    let lower = s.to_ascii_lowercase();
    let Some(pos) = lower.find(key_lower) else {
        return s.to_string();
    };
    let val_start = pos + key_lower.len();
    let rest = &s[val_start..];
    let trimmed_offset = rest.len() - rest.trim_start().len();
    let token_start = val_start + trimmed_offset;
    let token_end = s[token_start..]
        .find(|c: char| c.is_whitespace() || matches!(c, ',' | ';' | '"' | '\''))
        .map(|rel| token_start + rel)
        .unwrap_or(s.len());
    if token_end <= token_start {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    out.push_str(&s[..token_start]);
    out.push_str("***");
    out.push_str(&s[token_end..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_uuids_and_tokens() {
        let raw = "connect id=12345678-90ab-cdef-1234-567890abcdef password=mysecretpass ok";
        let masked = redact_sensitive(raw);
        assert!(!masked.contains("90ab-cdef"));
        assert!(!masked.contains("mysecretpass"));
        assert!(masked.contains("1234****-****-****-cdef"));
        assert!(masked.contains("password=***"));
    }

    #[test]
    fn ring_buffer_caps_at_max_entries() {
        let buf = LogBuffer::default();
        for i in 0..(MAX_LOG_ENTRIES + 25) {
            buf.push("xray", &format!("line {i}"));
        }
        let items = buf.list();
        assert_eq!(items.len(), MAX_LOG_ENTRIES);
        assert_eq!(items.first().map(|e| e.line.as_str()), Some("line 25"));
    }
}
