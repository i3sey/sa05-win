import React, { useCallback, useEffect, useState } from "react";
import {
  Button,
  FluentProvider,
  Spinner,
  Text,
  Title3,
  tokens,
  webDarkTheme,
  webLightTheme,
} from "@fluentui/react-components";
import {
  GlobeRegular,
  HomeRegular,
  PulseRegular,
  SettingsRegular,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AuthScreen } from "./screens/AuthScreen";
import { DiagnosticsScreen } from "./screens/DiagnosticsScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { HostsScreen } from "./screens/HostsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import {
  AppRelease,
  AppSettings,
  DiagnosticsReport,
  PersistedAppState,
  ProcessItem,
  VpnMode,
  VpnRuntimeStatus,
  XrayHost,
} from "./types";

type NavTab = "home" | "diagnostics" | "hosts" | "settings";

function useSystemDark(): boolean {
  const [dark, setDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);
  return dark;
}

export const App: React.FC = () => {
  const [appState, setAppState] = useState<PersistedAppState | null>(null);
  const [vpnStatus, setVpnStatus] = useState<VpnRuntimeStatus>({
    status: "disconnected",
    mode: "tun",
    runningProfileId: null,
    runningProfileRemarks: null,
    socksPort: null,
    errorMessage: null,
  });
  const [tab, setTab] = useState<NavTab>("home");
  const systemDark = useSystemDark();

  const loadInitial = useCallback(async () => {
    const [state, vpn] = await Promise.all([
      invoke<PersistedAppState>("get_app_state"),
      invoke<VpnRuntimeStatus>("get_vpn_status"),
    ]);
    setAppState(state);
    setVpnStatus(vpn);
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Poll VPN status periodically while connected/connecting
  useEffect(() => {
    const id = window.setInterval(() => {
      void invoke<VpnRuntimeStatus>("get_vpn_status").then(setVpnStatus);
    }, 2000);
    return () => window.clearInterval(id);
  }, []);

  // Listen for sa05://add/... deep links
  useEffect(() => {
    const unlistenPromise = listen<string>(
      "subscription://deep-link",
      async (event) => {
        const next = await invoke<PersistedAppState>("import_subscription", {
          rawUrl: event.payload,
          force: true,
        });
        setAppState(next);
      }
    );
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  const isDark =
    appState?.settings.theme === "dark"
      ? true
      : appState?.settings.theme === "light"
        ? false
        : systemDark;

  const baseTheme = isDark ? webDarkTheme : webLightTheme;
  const fluentTheme = {
    ...baseTheme,
    colorNeutralBackground1: isDark
      ? "rgba(32, 32, 32, 0.72)"
      : "rgba(255, 255, 255, 0.78)",
    colorNeutralBackground2: isDark
      ? "rgba(44, 44, 44, 0.55)"
      : "rgba(243, 243, 243, 0.65)",
  };

  if (!appState) {
    return (
      <FluentProvider theme={fluentTheme} style={{ background: "transparent" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            height: "100vh",
          }}
        >
          <Spinner label="Загрузка SA05..." />
        </div>
      </FluentProvider>
    );
  }

  const isAuthorized =
    Boolean(appState.subscription.url) &&
    appState.subscription.profiles.length > 0;

  const handleImportSub = async (rawUrl: string) => {
    const next = await invoke<PersistedAppState>("import_subscription", {
      rawUrl,
      force: true,
    });
    setAppState(next);
  };

  const handleRefreshSub = async () => {
    const next = await invoke<PersistedAppState>("refresh_subscription");
    setAppState(next);
  };

  const handleSelectProfile = async (profileId: string) => {
    const next = await invoke<PersistedAppState>("select_profile", {
      profileId,
    });
    setAppState(next);
  };

  const handleLogoutSub = async () => {
    const next = await invoke<PersistedAppState>("logout_subscription");
    setAppState(next);
    setVpnStatus(await invoke<VpnRuntimeStatus>("get_vpn_status"));
  };

  const handleToggleVpn = async () => {
    if (vpnStatus.status === "connected") {
      setVpnStatus(await invoke<VpnRuntimeStatus>("disconnect_vpn"));
    } else {
      setVpnStatus(await invoke<VpnRuntimeStatus>("connect_vpn"));
    }
  };

  const handleChangeMode = async (mode: VpnMode) => {
    const next = await invoke<PersistedAppState>("set_vpn_mode", { mode });
    setAppState(next);
    setVpnStatus(await invoke<VpnRuntimeStatus>("get_vpn_status"));
  };

  const handleUpdateSettings = async (settings: AppSettings) => {
    const next = await invoke<PersistedAppState>("update_settings", {
      settings,
    });
    setAppState(next);
    await invoke("apply_window_theme", { theme: settings.theme });
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactElement }[] = [
    { id: "home", label: "Главная", icon: <HomeRegular /> },
    { id: "diagnostics", label: "Диагностика", icon: <PulseRegular /> },
    { id: "hosts", label: "Хосты", icon: <GlobeRegular /> },
    { id: "settings", label: "Настройки", icon: <SettingsRegular /> },
  ];

  return (
    <FluentProvider
      theme={fluentTheme}
      style={{ background: "transparent", height: "100%" }}
    >
      {!isAuthorized ? (
        <AuthScreen onImport={handleImportSub} />
      ) : (
        <div className="app-shell">
          <nav
            className="nav-rail"
            style={{
              borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div className="nav-brand">
              <ShieldCheckmarkRegular
                style={{ fontSize: 24, color: tokens.colorBrandForeground1 }}
              />
              <Title3>SA05</Title3>
            </div>

            {navItems.map((item) => (
              <Button
                key={item.id}
                appearance={tab === item.id ? "subtle" : "transparent"}
                icon={item.icon}
                onClick={() => setTab(item.id)}
                style={{
                  justifyContent: "flex-start",
                  fontWeight: tab === item.id ? 600 : 400,
                  backgroundColor:
                    tab === item.id
                      ? tokens.colorNeutralBackground1Selected
                      : "transparent",
                }}
              >
                {item.label}
              </Button>
            ))}

            <div className="nav-spacer" />

            <Text
              size={200}
              style={{
                padding: "4px 12px",
                color: tokens.colorNeutralForeground3,
              }}
            >
              v0.1.0 • Xray Core
            </Text>
          </nav>

          <main className="content-pane">
            {tab === "home" && (
              <HomeScreen
                appState={appState}
                vpnStatus={vpnStatus}
                onToggleVpn={handleToggleVpn}
                onSelectProfile={handleSelectProfile}
                onRefreshSub={handleRefreshSub}
                onChangeMode={handleChangeMode}
              />
            )}
            {tab === "diagnostics" && (
              <DiagnosticsScreen
                onRunDiagnostics={() =>
                  invoke<DiagnosticsReport>("run_diagnostics")
                }
              />
            )}
            {tab === "hosts" && (
              <HostsScreen
                onListHosts={() => invoke<XrayHost[]>("list_hosts")}
                onPingHost={(host) => invoke<number>("ping_host", { host })}
              />
            )}
            {tab === "settings" && (
              <SettingsScreen
                appState={appState}
                onUpdateSettings={handleUpdateSettings}
                onImportSub={handleImportSub}
                onLogoutSub={handleLogoutSub}
                onGetProcesses={() =>
                  invoke<ProcessItem[]>("get_running_processes")
                }
                onCheckUpdates={() =>
                  invoke<AppRelease>("check_for_updates")
                }
                onInstallUpdate={(assetUrl, assetName) =>
                  invoke<void>("install_update", { assetUrl, assetName })
                }
              />
            )}
          </main>
        </div>
      )}
    </FluentProvider>
  );
};

export default App;
