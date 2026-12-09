import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  FluentProvider,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  Spinner,
  Text,
  Theme,
  Title3,
  tokens,
  webDarkTheme,
  webLightTheme,
} from "@fluentui/react-components";
import {
  AppsRegular,
  ArrowDownloadRegular,
  ArrowLeftRegular,
  CompassNorthwestRegular,
  DismissRegular,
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
import { SmoothCollapse } from "./components/SmoothCollapse";
import { AuthScreen } from "./screens/AuthScreen";
import { BrowserScreen } from "./screens/BrowserScreen";
import { DiagnosticsScreen } from "./screens/DiagnosticsScreen";
import { DroverScreen } from "./screens/DroverScreen";
import { GuideScreen } from "./screens/GuideScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { HostsScreen } from "./screens/HostsScreen";
import { OtherAppsScreen } from "./screens/OtherAppsScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import {
  AppRelease,
  AppSettings,
  AutoStartStatus,
  DiagnosticsReport,
  DroverOverview,
  DroverProxyProtocol,
  HostPingResult,
  LogEntry,
  PersistedAppState,
  ProcessItem,
  ProfilePingResult,
  ProfilePorts,
  VpnRuntimeStatus,
  VpnTrafficStats,
  XrayHost,
} from "./types";

type NavTab =
  | "home"
  | "browser"
  | "drover"
  | "apps"
  | "diagnostics"
  | "hosts"
  | "settings"
  | "guide";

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
    connectedAt: null,
    errorMessage: null,
  });
  const [trafficStats, setTrafficStats] = useState<VpnTrafficStats>({
    uplinkBytes: 0,
    downlinkBytes: 0,
    uplinkBps: 0,
    downlinkBps: 0,
  });
  const [isAdmin, setIsAdmin] = useState(false);
  const [profilePings, setProfilePings] = useState<
    Record<string, ProfilePingResult>
  >({});
  const [pingingProfiles, setPingingProfiles] = useState(false);
  const [tab, setTab] = useState<NavTab>("home");
  const [completedGuideSteps, setCompletedGuideSteps] = useState<string[]>([]);
  const [fromGuide, setFromGuide] = useState(false);
  const [pendingSubUrl, setPendingSubUrl] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<AppRelease | null>(
    null
  );
  const [dismissedUpdateTag, setDismissedUpdateTag] = useState<string | null>(
    null
  );
  const [bannerUpdateError, setBannerUpdateError] = useState<string | null>(
    null
  );
  const [installingBannerUpdate, setInstallingBannerUpdate] = useState(false);
  const [micaActive, setMicaActive] = useState<boolean>(() =>
    Boolean((window as { __SA05_MICA__?: boolean }).__SA05_MICA__)
  );
  const systemDark = useSystemDark();
  const contentPaneRef = useRef<HTMLElement | null>(null);
  const navButtonRefs = useRef<Partial<Record<NavTab, HTMLButtonElement | null>>>({});
  const [navPill, setNavPill] = useState<{ top: number; visible: boolean }>({
    top: 11,
    visible: true,
  });

  const loadInitial = useCallback(async () => {
    const [state, vpn, ports, pendingUrl, availUpdate, mica, admin] =
      await Promise.all([
        invoke<PersistedAppState>("get_app_state"),
        invoke<VpnRuntimeStatus>("get_vpn_status"),
        invoke<ProfilePorts | null>("get_profile_ports"),
        invoke<string | null>("take_pending_subscription"),
        invoke<AppRelease | null>("get_available_update"),
        invoke<boolean>("is_mica_active"),
        invoke<boolean>("get_is_admin"),
      ]);
    setAppState(state);
    setVpnStatus(vpn);
    setProfilePorts(ports);
    setAvailableUpdate(availUpdate);
    setMicaActive(mica);
    setIsAdmin(admin);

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

  // Poll live traffic stats while VPN is connected
  useEffect(() => {
    if (vpnStatus.status !== "connected") {
      setTrafficStats({
        uplinkBytes: 0,
        downlinkBytes: 0,
        uplinkBps: 0,
        downlinkBps: 0,
      });
      return;
    }
    const fetchStats = () => {
      void invoke<VpnTrafficStats>("get_traffic_stats")
        .then(setTrafficStats)
        .catch(() => {});
    };
    fetchStats();
    const id = window.setInterval(fetchStats, 2000);
    return () => window.clearInterval(id);
  }, [vpnStatus.status]);

  // Listen for live per-profile ping results
  useEffect(() => {
    const unlistenPromise = listen<ProfilePingResult>(
      "ping://profile-result",
      (event) => {
        const res = event.payload;
        setProfilePings((prev) => ({
          ...prev,
          [res.profileId]: res,
        }));
      }
    );
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  // Listen for sa05://add/... deep links and background update notifications
  useEffect(() => {
    const unlistenDeepLink = listen<string>(
      "subscription://deep-link",
      async (event) => {
        const next = await invoke<PersistedAppState>("import_subscription", {
          rawUrl: event.payload,
          force: true,
        });
        setAppState((prev) => {
          const wasAuth =
            Boolean(prev?.subscription.url) &&
            (prev?.subscription.profiles.length ?? 0) > 0;
          if (!wasAuth) {
            setTab("guide");
          }
          return next;
        });
      }
    );
    const unlistenUpdate = listen<AppRelease | null>(
      "app://update-available",
      (event) => {
        setAvailableUpdate(event.payload);
        setBannerUpdateError(null);
      }
    );
    const unlistenState = listen<PersistedAppState>(
      "app://persisted-state-changed",
      (event) => {
        setAppState(event.payload);
      }
    );
    return () => {
      void unlistenDeepLink.then((fn) => fn());
      void unlistenUpdate.then((fn) => fn());
      void unlistenState.then((fn) => fn());
    };
  }, []);

  const isDark =
    appState?.settings.theme === "dark"
      ? true
      : appState?.settings.theme === "light"
        ? false
        : systemDark;

  const rootBackground = micaActive
    ? "transparent"
    : isDark
      ? "#202020"
      : "#F3F3F3";

  useEffect(() => {
    document.documentElement.style.backgroundColor = rootBackground;
    document.body.style.backgroundColor = rootBackground;
  }, [rootBackground]);

  useEffect(() => {
    if (appState?.settings.theme === "system") {
      void invoke<boolean>("apply_window_theme", { theme: "system" }).then(
        setMicaActive
      );
    }
  }, [appState?.settings.theme, systemDark]);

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
      colorNeutralBackground1: micaActive
        ? isDark
          ? "rgba(42, 42, 46, 0.58)"
          : "rgba(255, 255, 255, 0.72)"
        : isDark
          ? "rgba(45, 45, 49, 0.94)"
          : "rgba(255, 255, 255, 0.92)",
      colorNeutralBackground1Hover: micaActive
        ? isDark
          ? "rgba(54, 54, 58, 0.7)"
          : "rgba(255, 255, 255, 0.86)"
        : isDark
          ? "rgba(56, 56, 61, 0.96)"
          : "rgba(255, 255, 255, 1)",
      colorNeutralBackground2: micaActive
        ? isDark
          ? "rgba(255, 255, 255, 0.045)"
          : "rgba(246, 246, 248, 0.62)"
        : isDark
          ? "rgba(255, 255, 255, 0.055)"
          : "rgba(255, 255, 255, 0.65)",
      colorNeutralStroke1: isDark
        ? "rgba(255, 255, 255, 0.11)"
        : "rgba(0, 0, 0, 0.09)",
      colorNeutralStroke2: isDark
        ? "rgba(255, 255, 255, 0.075)"
        : "rgba(0, 0, 0, 0.055)",
    };
  }, [isDark, micaActive]);

  const isAuthorized =
    Boolean(appState?.subscription.url) &&
    (appState?.subscription.profiles.length ?? 0) > 0;

  useLayoutEffect(() => {
    if (!isAuthorized || tab === "guide") {
      setNavPill((prev) => ({ ...prev, visible: false }));
      return;
    }
    const btn = navButtonRefs.current[tab];
    if (!btn) return;
    const top = btn.offsetTop + Math.round((btn.offsetHeight - 16) / 2);
    setNavPill({ top, visible: true });
  }, [tab, isAuthorized]);

  useEffect(() => {
    contentPaneRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [tab]);

  if (!appState) {
    return (
      <FluentProvider theme={fluentTheme} style={{ background: rootBackground }}>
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

  const handleImportSub = async (rawUrl: string) => {
    const wasAuthorized = isAuthorized;
    const next = await invoke<PersistedAppState>("import_subscription", {
      rawUrl,
      force: true,
    });
    setPendingSubUrl(null);
    setAppState(next);
    setProfilePorts(await invoke<ProfilePorts | null>("get_profile_ports"));
    if (!wasAuthorized) {
      setFromGuide(false);
      setTab("guide");
    }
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
    setCompletedGuideSteps([]);
    setFromGuide(false);
    setVpnStatus(await invoke<VpnRuntimeStatus>("get_vpn_status"));
  };

  const selectTabFromNav = (nextTab: NavTab) => {
    setFromGuide(false);
    setTab(nextTab);
  };

  const openTabFromGuide = (nextTab: NavTab) => {
    setFromGuide(true);
    setTab(nextTab);
  };

  const markGuideStepCompleted = (stepId: string) => {
    setCompletedGuideSteps((prev) =>
      prev.includes(stepId) ? prev : [...prev, stepId]
    );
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
    const mica = await invoke<boolean>("apply_window_theme", {
      theme: settings.theme,
    });
    setMicaActive(mica);
  };

  const handlePingAllProfiles = async () => {
    setPingingProfiles(true);
    setProfilePings({});
    try {
      const results = await invoke<ProfilePingResult[]>("ping_all_profiles");
      const next: Record<string, ProfilePingResult> = {};
      for (const r of results) {
        next[r.profileId] = r;
      }
      setProfilePings(next);
    } finally {
      setPingingProfiles(false);
    }
  };

  const handleCancelPing = async () => {
    await invoke<void>("cancel_ping");
    setPingingProfiles(false);
  };

  const handleRelaunchAsAdmin = async () => {
    await invoke<void>("relaunch_as_admin");
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactElement }[] = [
    { id: "home", label: "Главная", icon: <HomeRegular /> },
    { id: "browser", label: "Браузер", icon: <CompassNorthwestRegular /> },
    { id: "drover", label: "Drover (Discord)", icon: <PlugConnectedRegular /> },
    { id: "apps", label: "Другие приложения", icon: <AppsRegular /> },
    { id: "diagnostics", label: "Диагностика", icon: <PulseRegular /> },
    { id: "hosts", label: "Хосты", icon: <GlobeRegular /> },
    { id: "settings", label: "Настройки", icon: <SettingsRegular /> },
  ];

  const activeModeShort = (() => {
    if (vpnStatus.tunEnabled && vpnStatus.systemProxyEnabled) {
      return "TUN + Прокси";
    }
    if (vpnStatus.tunEnabled) return "TUN (Wintun)";
    if (vpnStatus.systemProxyEnabled) return "Системный прокси";
    return vpnStatus.socksPort
      ? `Ядро • порт ${vpnStatus.socksPort}`
      : "Только ядро";
  })();

  const statusMeta = (() => {
    switch (vpnStatus.status) {
      case "connected":
        return {
          title: "Xray Core: активен",
          detail: activeModeShort,
          dotColor: isDark ? "#54D17A" : "#107C10",
          pulsing: false,
        };
      case "connecting":
        return {
          title: "Xray Core: запуск...",
          detail: null,
          dotColor: tokens.colorBrandForeground1,
          pulsing: true,
        };
      case "disconnecting":
        return {
          title: "Xray Core: остановка...",
          detail: null,
          dotColor: isDark ? "#F7C948" : "#CA5010",
          pulsing: true,
        };
      case "error":
        return {
          title: "Xray Core: ошибка",
          detail: null,
          dotColor: isDark ? "#F47067" : "#C50F1F",
          pulsing: false,
        };
      default:
        return {
          title: "Xray Core: ожидание",
          detail: null,
          dotColor: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.28)",
          pulsing: false,
        };
    }
  })();

  return (
    <FluentProvider
      theme={fluentTheme}
      style={{ background: rootBackground, height: "100%" }}
    >
      {!isAuthorized ? (
        <AuthScreen
          onImport={handleImportSub}
          initialUrl={pendingSubUrl}
          autoSubmit={Boolean(pendingSubUrl)}
        />
      ) : (
        <div className="app-shell page-enter">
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

            <div className="nav-items-group">
              <span
                aria-hidden="true"
                className="nav-sliding-pill"
                style={{
                  backgroundColor: tokens.colorBrandForeground1,
                  transform: `translateY(${navPill.top}px) scaleY(${navPill.visible ? 1 : 0.4})`,
                  opacity: navPill.visible ? 1 : 0,
                }}
              />
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      navButtonRefs.current[item.id] = el;
                    }}
                    type="button"
                    data-active={active}
                    className="nav-item"
                    onClick={() => selectTabFromNav(item.id)}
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
                      className="nav-item-icon"
                      style={{
                        color: active
                          ? tokens.colorBrandForeground1
                          : tokens.colorNeutralForeground2,
                      }}
                    >
                      {item.icon}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.label}
                    </span>
                    {item.id === "settings" && availableUpdate?.isNewer && (
                      <span
                        title={`Доступно обновление ${availableUpdate.versionName}`}
                        className="pop-in"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 9999,
                          backgroundColor: tokens.colorBrandForeground1,
                          flexShrink: 0,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="nav-spacer" />

            <button
              type="button"
              data-active={tab === "guide"}
              className="nav-help-btn"
              onClick={() => selectTabFromNav("guide")}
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
              <span
                aria-hidden="true"
                className="nav-item-indicator"
                style={{ backgroundColor: tokens.colorBrandForeground1 }}
              />
              <QuestionCircleRegular
                style={{
                  fontSize: 16,
                  flexShrink: 0,
                  color:
                    tab === "guide"
                      ? tokens.colorBrandForeground1
                      : tokens.colorNeutralForeground2,
                  transition: "color 180ms ease",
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
              <div
                className="col-gap"
                style={{ gap: 1, minWidth: 0, flex: 1 }}
              >
                <Text
                  size={200}
                  style={{
                    color: tokens.colorNeutralForeground2,
                    fontWeight: 500,
                    whiteSpace: "nowrap",
                    lineHeight: 1.25,
                  }}
                >
                  {statusMeta.title}
                </Text>
                <SmoothCollapse open={Boolean(statusMeta.detail)}>
                  <Text
                    size={200}
                    style={{
                      display: "block",
                      color: tokens.colorNeutralForeground3,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      lineHeight: 1.2,
                    }}
                  >
                    {statusMeta.detail ?? "\u00A0"}
                  </Text>
                </SmoothCollapse>
              </div>
            </div>

            <Text
              size={200}
              style={{
                padding: "2px 12px",
                color: tokens.colorNeutralForeground3,
              }}
            >
              v0.1.4 • Xray Core
            </Text>
          </nav>

          <main ref={contentPaneRef} className="content-pane">
            {availableUpdate?.isNewer &&
              dismissedUpdateTag !== availableUpdate.tagName && (
                <div
                  className="content-inner banner-enter"
                  style={{ marginBottom: 10 }}
                >
                  <MessageBar intent="info" style={{ borderRadius: 8 }}>
                    <MessageBarBody>
                      Доступно обновление{" "}
                      <b>SA05 {availableUpdate.versionName}</b>
                      {bannerUpdateError ? ` — ${bannerUpdateError}` : ""}
                    </MessageBarBody>
                    <MessageBarActions
                      containerAction={
                        <Button
                          aria-label="Скрыть"
                          appearance="transparent"
                          icon={<DismissRegular />}
                          onClick={() =>
                            setDismissedUpdateTag(availableUpdate.tagName)
                          }
                        />
                      }
                    >
                      {availableUpdate.assetUrl && (
                        <Button
                          size="small"
                          appearance="primary"
                          disabled={installingBannerUpdate}
                          icon={
                            installingBannerUpdate ? (
                              <Spinner size="tiny" />
                            ) : (
                              <ArrowDownloadRegular />
                            )
                          }
                          onClick={async () => {
                            setInstallingBannerUpdate(true);
                            setBannerUpdateError(null);
                            try {
                              await invoke<void>("install_update", {
                                assetUrl: availableUpdate.assetUrl,
                                assetName: availableUpdate.assetName,
                              });
                            } catch (err) {
                              setBannerUpdateError(String(err));
                            } finally {
                              setInstallingBannerUpdate(false);
                            }
                          }}
                        >
                          Установить
                        </Button>
                      )}
                      <Button
                        size="small"
                        appearance="secondary"
                        onClick={() => setTab("settings")}
                      >
                        Подробнее
                      </Button>
                    </MessageBarActions>
                  </MessageBar>
                </div>
              )}
            {fromGuide && tab !== "guide" && (
              <div className="content-inner banner-enter" style={{ marginBottom: 10 }}>
                <Button
                  appearance="subtle"
                  size="small"
                  icon={<ArrowLeftRegular />}
                  onClick={() => selectTabFromNav("guide")}
                >
                  Назад к быстрому старту
                </Button>
              </div>
            )}
            <div key={tab} className="content-inner page-enter">
              {tab === "guide" && (
                <GuideScreen
                  appState={appState}
                  vpnStatus={vpnStatus}
                  profilePorts={profilePorts}
                  isDark={isDark}
                  completedSteps={completedGuideSteps}
                  onCompleteStep={markGuideStepCompleted}
                  onToggleVpn={handleToggleVpn}
                  onChangeToggles={handleChangeToggles}
                  onOpenHome={() => openTabFromGuide("home")}
                  onOpenBrowser={() => openTabFromGuide("browser")}
                  onOpenDrover={() => openTabFromGuide("drover")}
                />
              )}
              {tab === "home" && (
                <HomeScreen
                  appState={appState}
                  vpnStatus={vpnStatus}
                  profilePorts={profilePorts}
                  isDark={isDark}
                  isAdmin={isAdmin}
                  trafficStats={trafficStats}
                  profilePings={profilePings}
                  pingingProfiles={pingingProfiles}
                  onToggleVpn={handleToggleVpn}
                  onSelectProfile={handleSelectProfile}
                  onRefreshSub={handleRefreshSub}
                  onChangeToggles={handleChangeToggles}
                  onPingAllProfiles={handlePingAllProfiles}
                  onCancelPing={handleCancelPing}
                  onRelaunchAsAdmin={handleRelaunchAsAdmin}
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
              {tab === "apps" && (
                <OtherAppsScreen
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
                  onGetLogs={() => invoke<LogEntry[]>("get_vpn_logs")}
                  onClearLogs={() => invoke<void>("clear_vpn_logs")}
                  onBuildSupportReport={() =>
                    invoke<string>("build_support_report")
                  }
                />
              )}
              {tab === "hosts" && (
                <HostsScreen
                  onListHosts={() => invoke<XrayHost[]>("list_hosts")}
                  onPingHost={(host) => invoke<number>("ping_host", { host })}
                  onPingAllHosts={() =>
                    invoke<HostPingResult[]>("ping_all_hosts")
                  }
                  onCancelPing={handleCancelPing}
                />
              )}
              {tab === "settings" && (
                <SettingsScreen
                  appState={appState}
                  micaActive={micaActive}
                  initialRelease={availableUpdate}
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
