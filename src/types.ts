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

export type VpnMode = "tun" | "system_proxy";
export type ThemePreference = "system" | "dark" | "light";

export interface AppSettings {
  vpnMode: VpnMode;
  excludedProcesses: string[];
  minimizeToTray: boolean;
  autoStart: boolean;
  theme: ThemePreference;
  updateRepo: string;
}

export interface PersistedAppState {
  subscription: SubscriptionState;
  settings: AppSettings;
}

export type VpnConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "disconnecting"
  | "error";

export interface VpnRuntimeStatus {
  status: VpnConnectionStatus;
  mode: VpnMode;
  runningProfileId: string | null;
  runningProfileRemarks: string | null;
  socksPort: number | null;
  errorMessage: string | null;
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
