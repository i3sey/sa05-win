use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionProfile {
    pub id: String,
    pub remarks: String,
    pub json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionState {
    pub url: String,
    pub title: String,
    pub profiles: Vec<SubscriptionProfile>,
    pub active_profile_id: String,
    pub updated_at: i64,
    pub etag: String,
    pub user_info: String,
    pub update_interval_hours: Option<u32>,
}

impl SubscriptionState {
    pub fn active_profile(&self) -> Option<&SubscriptionProfile> {
        self.profiles
            .iter()
            .find(|p| p.id == self.active_profile_id)
            .or_else(|| self.profiles.first())
    }

    pub fn is_authorized(&self) -> bool {
        !self.url.trim().is_empty() && !self.profiles.is_empty()
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AutoStartMode {
    #[default]
    Off,
    Normal,
    Minimized,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoStartStatus {
    pub mode: AutoStartMode,
    pub registry_configured: bool,
    pub registry_matches_current_exe: bool,
    pub disabled_by_windows: bool,
    pub command: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ThemePreference {
    #[default]
    System,
    Dark,
    Light,
}

fn default_true() -> bool {
    true
}

fn default_update_repo() -> String {
    "i3sey/sa05-win".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub tun_enabled: bool,
    #[serde(default)]
    pub system_proxy_enabled: bool,
    #[serde(default)]
    pub excluded_processes: Vec<String>,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub auto_start_mode: AutoStartMode,
    #[serde(default = "default_true")]
    pub auto_connect: bool,
    #[serde(default)]
    pub theme: ThemePreference,
    #[serde(default = "default_update_repo")]
    pub update_repo: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            tun_enabled: false,
            system_proxy_enabled: false,
            excluded_processes: Vec::new(),
            minimize_to_tray: true,
            auto_start: false,
            auto_start_mode: AutoStartMode::Off,
            auto_connect: true,
            theme: ThemePreference::System,
            update_repo: default_update_repo(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedAppState {
    #[serde(default)]
    pub subscription: SubscriptionState,
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub last_update_check_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum VpnConnectionStatus {
    #[default]
    Disconnected,
    Connecting,
    Connected,
    Disconnecting,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VpnRuntimeStatus {
    pub status: VpnConnectionStatus,
    pub tun_enabled: bool,
    pub system_proxy_enabled: bool,
    pub running_profile_id: Option<String>,
    pub running_profile_remarks: Option<String>,
    pub socks_port: Option<u16>,
    pub http_port: Option<u16>,
    pub connected_at: Option<i64>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VpnTrafficStats {
    pub uplink_bytes: u64,
    pub downlink_bytes: u64,
    pub uplink_bps: u64,
    pub downlink_bps: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub timestamp: u64,
    pub source: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePingResult {
    pub profile_id: String,
    pub delay_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostPingResult {
    pub host_id: String,
    pub delay_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePorts {
    pub socks_port: u16,
    pub http_port: u16,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DroverProxyMatch {
    NotInstalled,
    MatchesOurProxy,
    DirectMode,
    OtherProxy,
    MissingConfig,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DroverProxyProtocol {
    Socks5,
    Http,
    Direct,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordInstallationStatus {
    pub channel: String,
    pub root_dir: String,
    pub app_dir: String,
    pub app_version: String,
    pub exe_name: String,
    pub exe_path: String,
    pub is_running: bool,
    pub drover_installed: bool,
    pub config_exists: bool,
    pub packet_bin_exists: bool,
    pub configured_proxy: Option<String>,
    pub proxy_match: DroverProxyMatch,
    pub expected_socks_proxy: Option<String>,
    pub expected_http_proxy: Option<String>,
    pub stale_app_dirs_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DroverOverview {
    pub installations: Vec<DiscordInstallationStatus>,
    pub expected_socks_proxy: Option<String>,
    pub expected_http_proxy: Option<String>,
    pub vpn_connected: bool,
    pub cached_version: Option<String>,
    pub cached_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XrayHost {
    pub id: String,
    pub outbound_index: usize,
    pub endpoint_index: usize,
    pub tag: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessItem {
    pub name: String,
    pub exe_name: String,
    pub pid: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticGroup {
    Control,
    Dpi,
    Ip,
    Media,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticStatus {
    Pending,
    Running,
    Success,
    Failed,
    Inconclusive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticTargetResult {
    pub id: String,
    pub label: String,
    pub url: String,
    pub group: DiagnosticGroup,
    pub status: DiagnosticStatus,
    pub delay_ms: Option<u64>,
    pub status_code: Option<u16>,
    pub body_bytes: usize,
    pub final_url: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    pub results: Vec<DiagnosticTargetResult>,
    pub summary: String,
    pub via_vpn: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRelease {
    pub tag_name: String,
    pub version_name: String,
    pub name: String,
    pub notes: String,
    pub asset_name: String,
    pub asset_url: String,
    pub html_url: String,
    pub published_at: String,
    pub is_newer: bool,
}
