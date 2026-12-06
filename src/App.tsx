import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FluentProvider,
  Spinner,
  Text,
  Theme,
  Title3,
  tokens,
  webDarkTheme,
  webLightTheme,
} from "@fluentui/react-components";
import {
  CompassNorthwestRegular,
  GlobeRegular,
  HomeRegular,
  PlugConnectedRegular,
  PulseRegular,
  QuestionCircleRegular,
  SettingsRegular,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AuthScreen } from "./screens/AuthScreen";
import { BrowserScreen } from "./screens/BrowserScreen";
import { DiagnosticsScreen } from "./screens/DiagnosticsScreen";
import { DroverScreen } from "./screens/DroverScreen";
import { GuideScreen } from "./screens/GuideScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { HostsScreen } from "./screens/HostsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import {
  AppRelease,
  AppSettings,
  AutoStartStatus,
  DiagnosticsReport,
  DroverOverview,
  DroverProxyProtocol,
  PersistedAppState,
  ProcessItem,
  ProfilePorts,
  VpnRuntimeStatus,
  XrayHost,
} from "./types";

type NavTab = "home" | "browser" | "drover" | "diagnostics" | "hosts" | "settings" | "guide";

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
  const [profilePorts, setProfilePorts] = useState<ProfilePorts | null>(null);
  const [vpnStatus, setVpnStatus] = useState<VpnRuntimeStatus>({
    status: "disconnected",
    tunEnabled: false,
    systemProxyEnabled: false,
    runningProfileId: null,
    runningProfileRemarks: null,
    socksPort: null,
    httpPort: null,
    errorMessage: null,
  });
  const [tab, setTab] = useState<NavTab>("home");
  const [pendingSubUrl, setPendingSubUrl] = useState<string | null>(null);
  const systemDark = useSystemDark();

  const loadInitial = useCallback(async () => {
    const [state, vpn, ports, pendingUrl] = await Promise.all([
      invoke<PersistedAppState>("get_app_state"),
      invoke<VpnRuntimeStatus>("get_vpn_status"),
      invoke<ProfilePorts | null>("get_profile_ports"),
      invoke<string | null>("take_pending_subscription"),
    ]);
    setAppState(state);
    setVpnStatus(vpn);
    setProfilePorts(ports);

    if (pendingUrl) {
      const alreadyAuthorized =
        Boolean(state.subscription.url) && state.subscription.profiles.length > 0;
      if (alreadyAuthorized) {
        try {
          const next = await invoke<PersistedAppState>("import_subscription", {
            rawUrl: pendingUrl,
            force: true,
          });
          setAppState(next);
          setProfilePorts(await invoke<ProfilePorts | null>("get_profile_ports"));
        } catch {
          // Keep existing valid subscription if installer-supplied URL failed
        }
      } else {
        setPendingSubUrl(pendingUrl);
      }
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Poll VPN status periodically & subscribe to immediate backend status events
  useEffect(() => {
    const id = window.setInterval(() => {
      void invoke<VpnRuntimeStatus>("get_vpn_status").then(setVpnStatus);
    }, 2000);
    const unlistenPromise = listen<VpnRuntimeStatus>(
      "vpn://status-changed",
      (event) => {
        setVpnStatus(event.payload);
      }
    );
    return () => {
      window.clearInterval(id);
      void unlistenPromise.then((fn) => fn());
    };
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

  const fluentTheme: Theme = useMemo(() => {
    const baseTheme = isDark ? webDarkTheme : webLightTheme;
    return {
      ...baseTheme,
      fontFamilyBase:
        '"Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", "Segoe UI Emoji", system-ui, -apple-system, sans-serif',
      borderRadiusSmall: "4px",
      borderRadiusMedium: "4px",
      borderRadiusLarge: "8px",
      borderRadiusXLarge: "8px",
      colorNeutralBackground1: isDark
        ? "rgba(42, 42, 46, 0.58)"
        : "rgba(255, 255, 255, 0.72)",
      colorNeutralBackground1Hover: isDark
        ? "rgba(54, 54, 58, 0.7)"
        : "rgba(255, 255, 255, 0.86)",
      colorNeutralBackground2: isDark
        ? "rgba(255, 255, 255, 0.045)"
        : "rgba(246, 246, 248, 0.62)",
      colorNeutralStroke1: isDark
        ? "rgba(255, 255, 255, 0.11)"
        : "rgba(0, 0, 0, 0.09)",
      colorNeutralStroke2: isDark
        ? "rgba(255, 255, 255, 0.075)"
        : "rgba(0, 0, 0, 0.055)",
    };
  }, [isDark]);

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
    setPendingSubUrl(null);
    setAppState(next);
    setProfilePorts(await invoke<ProfilePorts | null>("get_profile_ports"));
  };

  const handleRefreshSub = async () => {
    const next = await invoke<PersistedAppState>("refresh_subscription");
    setAppState(next);
    setProfilePorts(await invoke<ProfilePorts | null>("get_profile_ports"));
  };

  const handleSelectProfile = async (profileId: string) => {
    const next = await invoke<PersistedAppState>("select_profile", {
      profileId,
    });
    setAppState(next);
    setProfilePorts(await invoke<ProfilePorts | null>("get_profile_ports"));
  };

  const handleLogoutSub = async () => {
    const next = await invoke<PersistedAppState>("logout_subscription");
    setAppState(next);
    setProfilePorts(null);
    setVpnStatus(await invoke<VpnRuntimeStatus>("get_vpn_status"));
  };

  const handleToggleVpn = async () => {
    if (vpnStatus.status === "connected") {
      setVpnStatus(await invoke<VpnRuntimeStatus>("disconnect_vpn"));
    } else {
      setVpnStatus(await invoke<VpnRuntimeStatus>("connect_vpn"));
    }
  };

  const handleChangeToggles = async (
    tunEnabled: boolean,
    systemProxyEnabled: boolean
  ) => {
    try {
      const next = await invoke<PersistedAppState>("set_vpn_toggles", {
        tunEnabled,
        systemProxyEnabled,
      });
      setAppState(next);
    } finally {
      setVpnStatus(await invoke<VpnRuntimeStatus>("get_vpn_status"));
    }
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
    { id: "browser", label: "Браузер", icon: <CompassNorthwestRegular /> },
    { id: "drover", label: "Drover (Discord)", icon: <PlugConnectedRegular /> },
    { id: "diagnostics", label: "Диагностика", icon: <PulseRegular /> },
    { id: "hosts", label: "Хосты", icon: <GlobeRegular /> },
    { id: "settings", label: "Настройки", icon: <SettingsRegular /> },
  ];

  const activeModeShort = (() => {
    if (vpnStatus.tunEnabled && vpnStatus.systemProxyEnabled) {
      return "TUN + Прокси";
    }
    if (vpnStatus.tunEnabled) return "TUN";
    if (vpnStatus.systemProxyEnabled) return "Прокси";
    return vpnStatus.socksPort ? `Ядро :${vpnStatus.socksPort}` : "Только ядро";
  })();

  const statusMeta = (() => {
    switch (vpnStatus.status) {
      case "connected":
        return {
          label: `Xray Core: активен (${activeModeShort})`,
          dotColor: isDark ? "#54D17A" : "#107C10",
          pulsing: false,
        };
      case "connecting":
        return {
          label: "Xray Core: запуск...",
          dotColor: tokens.colorBrandForeground1,
          pulsing: true,
        };
      case "disconnecting":
        return {
          label: "Xray Core: остановка...",
          dotColor: isDark ? "#F7C948" : "#CA5010",
          pulsing: true,
        };
      case "error":
        return {
          label: "Xray Core: ошибка",
          dotColor: isDark ? "#F47067" : "#C50F1F",
          pulsing: false,
        };
      default:
        return {
          label: "Xray Core: ожидание",
          dotColor: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.28)",
          pulsing: false,
        };
    }
  })();

  return (
    <FluentProvider
      theme={fluentTheme}
      style={{ background: "transparent", height: "100%" }}
    >
      {!isAuthorized ? (
        <AuthScreen
          onImport={handleImportSub}
          initialUrl={pendingSubUrl}
          autoSubmit={Boolean(pendingSubUrl)}
        />
      ) : (
        <div className="app-shell">
          <nav className="nav-rail">
            <div className="nav-brand">
              <div
                className="nav-brand-badge"
                style={{
                  background: isDark
                    ? "rgba(96, 205, 255, 0.14)"
                    : "rgba(0, 103, 192, 0.1)",
                  color: tokens.colorBrandForeground1,
                }}
              >
                <ShieldCheckmarkRegular style={{ fontSize: 21 }} />
              </div>
              <div>
                <Title3 block style={{ lineHeight: 1.15 }}>
                  SA05
                </Title3>
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
                >
                  Xray для Windows
                </Text>
              </div>
            </div>

            {navItems.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-active={active}
                  className="nav-item"
                  onClick={() => setTab(item.id)}
                  style={{
                    fontWeight: active ? 600 : 400,
                    backgroundColor: active
                      ? isDark
                        ? "rgba(255, 255, 255, 0.08)"
                        : "rgba(255, 255, 255, 0.72)"
                      : "transparent",
                    boxShadow: active
                      ? isDark
                        ? "inset 0 0 0 1px rgba(255,255,255,0.06)"
                        : "0 1px 3px rgba(0,0,0,0.04), inset 0 0 0 1px rgba(0,0,0,0.04)"
                      : "none",
                  }}
                >
                  <span
                    className="nav-item-indicator"
                    style={{ backgroundColor: tokens.colorBrandForeground1 }}
                  />
                  <span
                    style={{
                      display: "inline-flex",
                      fontSize: 18,
                      color: active
                        ? tokens.colorBrandForeground1
                        : tokens.colorNeutralForeground2,
                    }}
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}

            <div className="nav-spacer" />

            <button
              type="button"
              data-active={tab === "guide"}
              className="nav-help-btn"
              onClick={() => setTab("guide")}
              style={{
                backgroundColor:
                  tab === "guide"
                    ? isDark
                      ? "rgba(255, 255, 255, 0.08)"
                      : "rgba(255, 255, 255, 0.72)"
                    : isDark
                      ? "rgba(255, 255, 255, 0.035)"
                      : "rgba(255, 255, 255, 0.45)",
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                boxShadow:
                  tab === "guide"
                    ? isDark
                      ? "inset 0 0 0 1px rgba(255,255,255,0.06)"
                      : "0 1px 3px rgba(0,0,0,0.04), inset 0 0 0 1px rgba(0,0,0,0.04)"
                    : "none",
                color:
                  tab === "guide"
                    ? tokens.colorNeutralForeground1
                    : tokens.colorNeutralForeground2,
              }}
            >
              <QuestionCircleRegular
                style={{
                  fontSize: 16,
                  flexShrink: 0,
                  color:
                    tab === "guide"
                      ? tokens.colorBrandForeground1
                      : tokens.colorNeutralForeground2,
                }}
              />
              <span>Я не знаю, что делать</span>
            </button>

            <div
              className="nav-status-pill"
              style={{
                backgroundColor: isDark
                  ? "rgba(255, 255, 255, 0.045)"
                  : "rgba(255, 255, 255, 0.55)",
                border: `1px solid ${tokens.colorNeutralStroke2}`,
              }}
            >
              <span
                className={`status-dot ${statusMeta.pulsing ? "is-pulsing" : ""}`}
                style={{
                  backgroundColor: statusMeta.dotColor,
                  boxShadow:
                    vpnStatus.status === "connected"
                      ? `0 0 8px ${statusMeta.dotColor}`
                      : "none",
                }}
              />
              <Text
                size={200}
                style={{
                  color: tokens.colorNeutralForeground2,
                  fontWeight: 500,
                }}
              >
                {statusMeta.label}
              </Text>
            </div>

            <Text
              size={200}
              style={{
                padding: "2px 12px",
                color: tokens.colorNeutralForeground3,
              }}
            >
              v0.1.0 • Xray Core
            </Text>
          </nav>

          <main className="content-pane">
            <div key={tab} className="content-inner page-enter">
              {tab === "guide" && (
                <GuideScreen
                  appState={appState}
                  vpnStatus={vpnStatus}
                  profilePorts={profilePorts}
                  isDark={isDark}
                  onToggleVpn={handleToggleVpn}
                  onChangeToggles={handleChangeToggles}
                  onOpenHome={() => setTab("home")}
                  onOpenBrowser={() => setTab("browser")}
                  onOpenDrover={() => setTab("drover")}
                />
              )}
              {tab === "home" && (
                <HomeScreen
                  appState={appState}
                  vpnStatus={vpnStatus}
                  profilePorts={profilePorts}
                  isDark={isDark}
                  onToggleVpn={handleToggleVpn}
                  onSelectProfile={handleSelectProfile}
                  onRefreshSub={handleRefreshSub}
                  onChangeToggles={handleChangeToggles}
                  onOpenBrowser={() => setTab("browser")}
                  onOpenDrover={() => setTab("drover")}
                />
              )}
              {tab === "browser" && (
                <BrowserScreen
                  isDark={isDark}
                  vpnStatus={vpnStatus}
                  profilePorts={profilePorts}
                  onToggleVpn={handleToggleVpn}
                />
              )}
              {tab === "drover" && (
                <DroverScreen
                  isDark={isDark}
                  vpnStatus={vpnStatus}
                  onGetOverview={(customDir) =>
                    invoke<DroverOverview>("get_drover_overview", {
                      customDir: customDir ?? null,
                    })
                  }
                  onRefreshCache={() => invoke<string>("refresh_drover_cache")}
                  onInstallDrover={(
                    appDir,
                    protocol: DroverProxyProtocol,
                    restartDiscord,
                    forceDownload
                  ) =>
                    invoke<void>("install_drover", {
                      appDir,
                      protocol,
                      restartDiscord,
                      forceDownload,
                    })
                  }
                  onUpdateProxy={(
                    appDir,
                    protocol: DroverProxyProtocol,
                    restartDiscord
                  ) =>
                    invoke<void>("update_drover_proxy", {
                      appDir,
                      protocol,
                      restartDiscord,
                    })
                  }
                  onUninstallDrover={(appDir, restartDiscord) =>
                    invoke<void>("uninstall_drover", {
                      appDir,
                      restartDiscord,
                    })
                  }
                  onRestartDiscord={(appDir) =>
                    invoke<void>("restart_discord", { appDir })
                  }
                  onOpenFolder={(path) => invoke<void>("open_folder", { path })}
                  onToggleVpn={handleToggleVpn}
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
                  onGetAutoStartStatus={() =>
                    invoke<AutoStartStatus>("get_autostart_status")
                  }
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
            </div>
          </main>
        </div>
      )}
    </FluentProvider>
  );
};

export default App;
