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
pub enum VpnMode {
    #[default]
    Tun,
    SystemProxy,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ThemePreference {
    #[default]
    System,
    Dark,
    Light,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub vpn_mode: VpnMode,
    pub excluded_processes: Vec<String>,
    pub minimize_to_tray: bool,
    pub auto_start: bool,
    pub theme: ThemePreference,
    pub update_repo: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            vpn_mode: VpnMode::Tun,
            excluded_processes: Vec::new(),
            minimize_to_tray: true,
            auto_start: false,
            theme: ThemePreference::System,
            update_repo: "i3sey/sa05-win".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedAppState {
    pub subscription: SubscriptionState,
    pub settings: AppSettings,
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
    pub mode: VpnMode,
    pub running_profile_id: Option<String>,
    pub running_profile_remarks: Option<String>,
    pub socks_port: Option<u16>,
    pub error_message: Option<String>,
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
