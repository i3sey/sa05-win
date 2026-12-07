export interface SubscriptionProfile {
  id: string;
  remarks: string;
  json: string;
}

export interface SubscriptionState {
  url: string;
  title: string;
  profiles: SubscriptionProfile[];
  activeProfileId: string;
  updatedAt: number;
  etag: string;
  userInfo: string;
  updateIntervalHours: number | null;
}

export type AutoStartMode = "off" | "normal" | "minimized";

export interface AutoStartStatus {
  mode: AutoStartMode;
  registryConfigured: boolean;
  registryMatchesCurrentExe: boolean;
  disabledByWindows: boolean;
  command: string | null;
}

export type ThemePreference = "system" | "dark" | "light";

export interface AppSettings {
  tunEnabled: boolean;
  systemProxyEnabled: boolean;
  excludedProcesses: string[];
  minimizeToTray: boolean;
  autoStart: boolean;
  autoStartMode: AutoStartMode;
  autoConnect: boolean;
  theme: ThemePreference;
  updateRepo: string;
}

export interface PersistedAppState {
  subscription: SubscriptionState;
  settings: AppSettings;
  lastUpdateCheckAt: number;
}

export type VpnConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "disconnecting"
  | "error";

export interface VpnRuntimeStatus {
  status: VpnConnectionStatus;
  tunEnabled: boolean;
  systemProxyEnabled: boolean;
  runningProfileId: string | null;
  runningProfileRemarks: string | null;
  socksPort: number | null;
  httpPort: number | null;
  connectedAt: number | null;
  errorMessage: string | null;
}

export interface VpnTrafficStats {
  uplinkBytes: number;
  downlinkBytes: number;
  uplinkBps: number;
  downlinkBps: number;
}

export interface LogEntry {
  timestamp: number;
  source: string;
  line: string;
}

export interface ProfilePingResult {
  profileId: string;
  delayMs: number | null;
  error: string | null;
}

export interface HostPingResult {
  hostId: string;
  delayMs: number | null;
  error: string | null;
}

export interface ProfilePorts {
  socksPort: number;
  httpPort: number;
}

export type DroverProxyMatch =
  | "not_installed"
  | "matches_our_proxy"
  | "direct_mode"
  | "other_proxy"
  | "missing_config";

export type DroverProxyProtocol = "socks5" | "http" | "direct";

export interface DiscordInstallationStatus {
  channel: string;
  rootDir: string;
  appDir: string;
  appVersion: string;
  exeName: string;
  exePath: string;
  isRunning: boolean;
  droverInstalled: boolean;
  configExists: boolean;
  packetBinExists: boolean;
  configuredProxy: string | null;
  proxyMatch: DroverProxyMatch;
  expectedSocksProxy: string | null;
  expectedHttpProxy: string | null;
  staleAppDirsCount: number;
}

export interface DroverOverview {
  installations: DiscordInstallationStatus[];
  expectedSocksProxy: string | null;
  expectedHttpProxy: string | null;
  vpnConnected: boolean;
  cachedVersion: string | null;
  cachedReady: boolean;
}

export interface XrayHost {
  id: string;
  outboundIndex: number;
  endpointIndex: number;
  tag: string;
  protocol: string;
  address: string;
  port: number;
}

export interface ProcessItem {
  name: string;
  exeName: string;
  pid: number;
}

export type DiagnosticGroup = "control" | "dpi" | "ip" | "media";
export type DiagnosticStatus =
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "inconclusive";

export interface DiagnosticTargetResult {
  id: string;
  label: string;
  url: string;
  group: DiagnosticGroup;
  status: DiagnosticStatus;
  delayMs: number | null;
  statusCode: number | null;
  bodyBytes: number;
  finalUrl: string;
  error: string;
}

export interface DiagnosticsReport {
  results: DiagnosticTargetResult[];
  summary: string;
  viaVpn: boolean;
}

export interface AppRelease {
  tagName: string;
  versionName: string;
  name: string;
  notes: string;
  assetName: string;
  assetUrl: string;
  htmlUrl: string;
  publishedAt: string;
  isNewer: boolean;
}
