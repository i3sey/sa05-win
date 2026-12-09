use std::net::TcpListener;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::process::{Child, Command};
use tokio::sync::Notify;

use crate::models::XrayHost;
use crate::subscription::app_data_dir;
use crate::xray_config;

#[derive(Default)]
pub struct PingEngine {
    active_cancel: Mutex<Option<Arc<Notify>>>,
}

impl PingEngine {
    pub fn cancel(&self) {
        if let Some(notify) = self.active_cancel.lock().ok().and_then(|mut g| g.take()) {
            notify.notify_waiters();
        }
    }

    pub async fn ping(
        &self,
        xray_binary: PathBuf,
        assets_dir: PathBuf,
        raw_config: &str,
        host: &XrayHost,
    ) -> Result<u64, String> {
        self.cancel();

        let cancel_notify = Arc::new(Notify::new());
        if let Ok(mut guard) = self.active_cancel.lock() {
            *guard = Some(cancel_notify.clone());
        }

        run_xray_ping_once(xray_binary, assets_dir, raw_config, host, cancel_notify).await
    }

    pub fn start_batch_cancel(&self) -> Arc<Notify> {
        self.cancel();
        let cancel_notify = Arc::new(Notify::new());
        if let Ok(mut guard) = self.active_cancel.lock() {
            *guard = Some(cancel_notify.clone());
        }
        cancel_notify
    }

    pub async fn ping_with_cancel(
        &self,
        xray_binary: PathBuf,
        assets_dir: PathBuf,
        raw_config: &str,
        host: &XrayHost,
        cancel_notify: Arc<Notify>,
    ) -> Result<u64, String> {
        run_xray_ping_once(xray_binary, assets_dir, raw_config, host, cancel_notify).await
    }
}

async fn run_xray_ping_once(
    xray_binary: PathBuf,
    assets_dir: PathBuf,
    raw_config: &str,
    host: &XrayHost,
    cancel_notify: Arc<Notify>,
) -> Result<u64, String> {
    if !xray_binary.is_file() {
        return Err(format!(
            "Бинарник xray.exe не найден: {}",
            xray_binary.display()
        ));
    }

    let socks_port = free_tcp_port()?;
    let ping_cfg = xray_config::build_ping_config(raw_config, host, socks_port)?;
    let temp_path = app_data_dir()?.join(format!("xray-ping-{socks_port}.json"));
    std::fs::write(&temp_path, &ping_cfg.runtime_json)
        .map_err(|e| format!("Не удалось записать конфиг пинга: {e}"))?;

    let mut cmd = Command::new(&xray_binary);
    cmd.arg("run")
        .arg("-config")
        .arg(&temp_path)
        .env("XRAY_LOCATION_ASSET", &assets_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child: Child = cmd
        .spawn()
        .map_err(|e| format!("Не удалось запустить xray.exe: {e}"))?;

    let res = tokio::select! {
        _ = cancel_notify.notified() => Err("Пинг отменён".to_string()),
        r = run_probe(socks_port, &ping_cfg.probe_url, ping_cfg.timeout_ms) => r,
    };

    let _ = child.kill().await;
    let _ = std::fs::remove_file(&temp_path);
    res
}

async fn run_probe(socks_port: u16, probe_url: &str, timeout_ms: u64) -> Result<u64, String> {
    wait_for_port(socks_port, Duration::from_millis(3_000)).await?;

    let proxy = reqwest::Proxy::all(format!("socks5h://127.0.0.1:{socks_port}"))
        .map_err(|e| format!("Ошибка SOCKS прокси: {e}"))?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| format!("Ошибка HTTP-клиента: {e}"))?;

    let started = Instant::now();
    let resp = client
        .get(probe_url)
        .send()
        .await
        .map_err(|e| format!("Ошибка запроса: {e}"))?;
    let elapsed = started.elapsed().as_millis() as u64;

    if !resp.status().is_success() && resp.status().as_u16() != 204 {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    Ok(elapsed.max(1))
}

async fn wait_for_port(port: u16, timeout: Duration) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_ok()
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    Err("Таймаут запуска Xray для пинга".into())
}

fn free_tcp_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Не удалось выделить локальный порт: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    Ok(port)
}
