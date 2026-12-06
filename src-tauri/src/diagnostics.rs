use std::time::{Duration, Instant};

use reqwest::redirect::Policy;
use tauri::{AppHandle, Emitter};
use url::Url;

use crate::models::{
    DiagnosticGroup, DiagnosticStatus, DiagnosticTargetResult, DiagnosticsReport,
};

struct TargetDef {
    id: &'static str,
    label: &'static str,
    url: &'static str,
    group: DiagnosticGroup,
    expected_status: Option<u16>,
    min_body_bytes: usize,
    allowed_redirect_hosts: &'static [&'static str],
}

const TARGETS: &[TargetDef] = &[
    TargetDef {
        id: "google",
        label: "Google",
        url: "https://www.google.com/generate_204",
        group: DiagnosticGroup::Control,
        expected_status: Some(204),
        min_body_bytes: 0,
        allowed_redirect_hosts: &[],
    },
    TargetDef {
        id: "yandex",
        label: "Ya.ru",
        url: "https://ya.ru/",
        group: DiagnosticGroup::Control,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &["dzen.ru", "www.dzen.ru"],
    },
    TargetDef {
        id: "discord",
        label: "Discord",
        url: "https://discord.com/",
        group: DiagnosticGroup::Dpi,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &[],
    },
    TargetDef {
        id: "bbc",
        label: "BBC",
        url: "https://www.bbc.com/",
        group: DiagnosticGroup::Dpi,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &[],
    },
    TargetDef {
        id: "signal",
        label: "Signal",
        url: "https://signal.org/",
        group: DiagnosticGroup::Dpi,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &[],
    },
    TargetDef {
        id: "youtube",
        label: "YouTube",
        url: "https://www.youtube.com/",
        group: DiagnosticGroup::Media,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &["youtube.com", "www.youtube.com"],
    },
    TargetDef {
        id: "telegram",
        label: "Telegram",
        url: "https://telegram.org/",
        group: DiagnosticGroup::Ip,
        expected_status: None,
        min_body_bytes: 128,
        allowed_redirect_hosts: &[],
    },
];

pub async fn run_diagnostics(app: &AppHandle, socks_port: Option<u16>) -> DiagnosticsReport {
    let mut results: Vec<DiagnosticTargetResult> = TARGETS
        .iter()
        .map(|t| DiagnosticTargetResult {
            id: t.id.to_string(),
            label: t.label.to_string(),
            url: t.url.to_string(),
            group: t.group,
            status: DiagnosticStatus::Pending,
            delay_ms: None,
            status_code: None,
            body_bytes: 0,
            final_url: t.url.to_string(),
            error: String::new(),
        })
        .collect();

    for (idx, target) in TARGETS.iter().enumerate() {
        results[idx].status = DiagnosticStatus::Running;
        let _ = app.emit("diagnostics://progress", &results);

        let res = probe_target(target, socks_port).await;
        results[idx] = res;
        let _ = app.emit("diagnostics://progress", &results);
    }

    let summary = summarize(&results);
    DiagnosticsReport {
        results,
        summary,
        via_vpn: socks_port.is_some(),
    }
}

async fn probe_target(target: &TargetDef, socks_port: Option<u16>) -> DiagnosticTargetResult {
    let initial_host = Url::parse(target.url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_lowercase()))
        .unwrap_or_default();

    let allowed_hosts: Vec<String> = target
        .allowed_redirect_hosts
        .iter()
        .map(|s| s.to_lowercase())
        .collect();

    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_millis(3_500))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) SA05/0.1")
        .redirect(Policy::custom(move |attempt| {
            if attempt.previous().len() >= 3 {
                return attempt.stop();
            }
            let next_host = attempt
                .url()
                .host_str()
                .map(|h| h.to_lowercase())
                .unwrap_or_default();
            if next_host == initial_host
                || next_host.ends_with(&format!(".{initial_host}"))
                || allowed_hosts.iter().any(|h| h == &next_host)
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }));

    if let Some(port) = socks_port {
        if let Ok(proxy) = reqwest::Proxy::all(format!("socks5h://127.0.0.1:{port}")) {
            builder = builder.proxy(proxy);
        }
    }

    let client = match builder.build() {
        Ok(c) => c,
        Err(e) => {
            return DiagnosticTargetResult {
                id: target.id.to_string(),
                label: target.label.to_string(),
                url: target.url.to_string(),
                group: target.group,
                status: DiagnosticStatus::Failed,
                delay_ms: None,
                status_code: None,
                body_bytes: 0,
                final_url: target.url.to_string(),
                error: e.to_string(),
            };
        }
    };

    let started = Instant::now();
    match client.get(target.url).send().await {
        Ok(resp) => {
            let status_code = resp.status().as_u16();
            let final_url = resp.url().to_string();
            let bytes = resp.bytes().await.map(|b| b.len()).unwrap_or(0);
            let delay_ms = started.elapsed().as_millis() as u64;

            let status_ok = match target.expected_status {
                Some(exp) => status_code == exp,
                None => (200..300).contains(&status_code),
            };
            let body_ok = bytes >= target.min_body_bytes;

            let (status, error) = if status_ok && body_ok {
                (DiagnosticStatus::Success, String::new())
            } else if !status_ok {
                (
                    DiagnosticStatus::Failed,
                    format!("HTTP {status_code}"),
                )
            } else {
                (
                    DiagnosticStatus::Failed,
                    format!("Пустой ответ ({bytes} Б)"),
                )
            };

            DiagnosticTargetResult {
                id: target.id.to_string(),
                label: target.label.to_string(),
                url: target.url.to_string(),
                group: target.group,
                status,
                delay_ms: Some(delay_ms.max(1)),
                status_code: Some(status_code),
                body_bytes: bytes,
                final_url,
                error,
            }
        }
        Err(e) => DiagnosticTargetResult {
            id: target.id.to_string(),
            label: target.label.to_string(),
            url: target.url.to_string(),
            group: target.group,
            status: DiagnosticStatus::Failed,
            delay_ms: None,
            status_code: None,
            body_bytes: 0,
            final_url: target.url.to_string(),
            error: e.to_string(),
        },
    }
}

fn summarize(results: &[DiagnosticTargetResult]) -> String {
    let ok_ids: Vec<&str> = results
        .iter()
        .filter(|r| r.status == DiagnosticStatus::Success)
        .map(|r| r.id.as_str())
        .collect();

    let control_ok = ok_ids.contains(&"google") || ok_ids.contains(&"yandex");
    let dpi_total = results
        .iter()
        .filter(|r| r.group == DiagnosticGroup::Dpi)
        .count();
    let dpi_ok = results
        .iter()
        .filter(|r| r.group == DiagnosticGroup::Dpi && r.status == DiagnosticStatus::Success)
        .count();
    let telegram_ok = ok_ids.contains(&"telegram");

    if !control_ok && ok_ids == ["yandex"] {
        "Вероятно, сеть работает по белому списку".to_string()
    } else if !control_ok {
        "Полный интернет-доступ не подтверждён".to_string()
    } else if dpi_ok >= 2 && telegram_ok {
        "Все проверенные сайты открываются; при подключённом VPN проверьте браузер".to_string()
    } else if dpi_ok >= 2 {
        "Обход DPI подтверждён, Telegram недоступен отдельно".to_string()
    } else {
        format!("Обход DPI не подтверждён: {dpi_ok} из {dpi_total}")
    }
}
