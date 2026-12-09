import React, { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  Spinner,
  Switch,
  Text,
  Title2,
  Title3,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowSortRegular,
  ArrowSyncRegular,
  CalendarClockRegular,
  DismissRegular,
  FlashRegular,
  GlobeRegular,
  PlugDisconnectedRegular,
  PowerRegular,
  PulseRegular,
  ShieldCheckmarkFilled,
  ShieldLockRegular,
} from "@fluentui/react-icons";
import { EmojiText } from "../components/EmojiText";
import { RouteTopologyGraph } from "../components/RouteTopologyGraph";
import { ServerDropdown } from "../components/ServerDropdown";
import { SmoothCollapse } from "../components/SmoothCollapse";
import {
  PersistedAppState,
  ProfilePingResult,
  ProfilePorts,
  VpnRuntimeStatus,
  VpnTrafficStats,
} from "../types";
import {
  cleanSubscriptionTitle,
  formatBytes,
  formatBytesPerSec,
  formatDaysRu,
  formatSessionDuration,
  parseSubscriptionUserInfo,
} from "../utils/text";

interface HomeScreenProps {
  appState: PersistedAppState;
  vpnStatus: VpnRuntimeStatus;
  profilePorts: ProfilePorts | null;
  isDark: boolean;
  isAdmin: boolean;
  trafficStats: VpnTrafficStats;
  profilePings: Record<string, ProfilePingResult>;
  pingingProfiles: boolean;
  onToggleVpn: () => Promise<void>;
  onSelectProfile: (profileId: string) => Promise<void>;
  onRefreshSub: () => Promise<void>;
  onChangeToggles: (
    tunEnabled: boolean,
    systemProxyEnabled: boolean
  ) => Promise<void>;
  onPingAllProfiles: () => Promise<void>;
  onCancelPing: () => Promise<void>;
  onRelaunchAsAdmin: () => Promise<void>;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  appState,
  vpnStatus,
  profilePorts,
  isDark,
  isAdmin,
  trafficStats,
  profilePings,
  pingingProfiles,
  onToggleVpn,
  onSelectProfile,
  onRefreshSub,
  onChangeToggles,
  onPingAllProfiles,
  onCancelPing,
  onRelaunchAsAdmin,
}) => {
  const [busyVpn, setBusyVpn] = useState(false);
  const [busySub, setBusySub] = useState(false);
  const [busyToggles, setBusyToggles] = useState(false);
  const [busyAdmin, setBusyAdmin] = useState(false);
  const [sortByPing, setSortByPing] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string | null>(null);

  const { subscription, settings } = appState;
  const activeProfile =
    subscription.profiles.find((p) => p.id === subscription.activeProfileId) ??
    subscription.profiles[0];

  const isConnected = vpnStatus.status === "connected";
  const isTransitioning =
    busyVpn ||
    vpnStatus.status === "connecting" ||
    vpnStatus.status === "disconnecting";

  useEffect(() => {
    if (!isConnected || !vpnStatus.connectedAt) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isConnected, vpnStatus.connectedAt]);

  const sessionUptime =
    isConnected && vpnStatus.connectedAt
      ? formatSessionDuration(nowSec - vpnStatus.connectedAt)
      : null;

  const fastestProfile = useMemo(() => {
    let bestId: string | null = null;
    let bestMs = Number.POSITIVE_INFINITY;
    for (const p of subscription.profiles) {
      const ms = profilePings[p.id]?.delayMs;
      if (ms !== null && ms !== undefined && ms < bestMs) {
        bestMs = ms;
        bestId = p.id;
      }
    }
    return bestId ? { id: bestId, ms: bestMs } : null;
  }, [subscription.profiles, profilePings]);

  const hasAnyPings = Object.keys(profilePings).length > 0;

  const effectiveSocksPort =
    vpnStatus.socksPort ?? profilePorts?.socksPort ?? null;

  const activeTun = isConnected ? vpnStatus.tunEnabled : settings.tunEnabled;
  const activeProxy = isConnected
    ? vpnStatus.systemProxyEnabled
    : settings.systemProxyEnabled;
  const isCoreOnly = !settings.tunEnabled && !settings.systemProxyEnabled;

  const modeSummaryLabel = (() => {
    if (activeTun && activeProxy) return "TUN + Системный прокси";
    if (activeTun) return "TUN (Wintun)";
    if (activeProxy) return "Системный прокси";
    return effectiveSocksPort
      ? `Только ядро (:${effectiveSocksPort})`
      : "Только ядро";
  })();

  const handleToggle = async () => {
    setBusyVpn(true);
    setError(null);
    try {
      await onToggleVpn();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyVpn(false);
    }
  };

  const handleRefresh = async () => {
    setBusySub(true);
    setError(null);
    try {
      await onRefreshSub();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusySub(false);
    }
  };

  const handleToggleOption = async (
    nextTun: boolean,
    nextSystemProxy: boolean
  ) => {
    setBusyToggles(true);
    setError(null);
    try {
      await onChangeToggles(nextTun, nextSystemProxy);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyToggles(false);
    }
  };

  const subscriptionLabel = cleanSubscriptionTitle(subscription.title);
  const userInfo = useMemo(
    () => parseSubscriptionUserInfo(subscription.userInfo),
    [subscription.userInfo]
  );

  const expiryBadge = useMemo(() => {
    if (userInfo.isUnlimited) {
      return {
        label: "Бессрочная подписка",
        color: "success" as const,
      };
    }
    if (userInfo.expireAtMs !== null) {
      const dateStr = new Date(userInfo.expireAtMs).toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      if (userInfo.isExpired) {
        return {
          label: `Подписка истекла (${dateStr})`,
          color: "danger" as const,
        };
      }
      const days = userInfo.daysLeft ?? 0;
      const color =
        days <= 5 ? ("warning" as const) : ("informative" as const);
      return {
        label: `До ${dateStr} (${formatDaysRu(days)})`,
        color,
      };
    }
    return {
      label: "Срок не указан",
      color: "subtle" as const,
    };
  }, [userInfo]);

  const trafficLabel = useMemo(() => {
    if (userInfo.usedBytes === null && userInfo.totalBytes === null) {
      return null;
    }
    const used = userInfo.usedBytes !== null ? formatBytes(userInfo.usedBytes) : "0 МБ";
    if (userInfo.totalBytes !== null) {
      return `Трафик: ${used} / ${formatBytes(userInfo.totalBytes)}`;
    }
    return `Трафик: ${used}`;
  }, [userInfo]);

  const handleRelaunchAdmin = async () => {
    setBusyAdmin(true);
    setError(null);
    try {
      await onRelaunchAsAdmin();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyAdmin(false);
    }
  };

  const handleSelectWithFeedback = async (id: string) => {
    setError(null);
    if (isConnected && id !== vpnStatus.runningProfileId) {
      setBusyVpn(true);
    }
    try {
      await onSelectProfile(id);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyVpn(false);
    }
  };

  const activeErrorText = error ?? vpnStatus.errorMessage;
  const needsAdminBanner =
    !isAdmin &&
    (settings.tunEnabled ||
      activeErrorText?.toLowerCase().includes("администратор") === true);
  const showErrorBanner =
    Boolean(activeErrorText) &&
    !(
      needsAdminBanner &&
      activeErrorText?.toLowerCase().includes("администратор") === true
    );

  const heroTitle = (() => {
    switch (vpnStatus.status) {
      case "connected":
        return "VPN подключён";
      case "connecting":
        return "Подключение...";
      case "disconnecting":
        return "Отключение...";
      case "error":
        return "Ошибка подключения";
      default:
        return "Готов к подключению";
    }
  })();

  const heroTheme = (() => {
    if (vpnStatus.status === "connected") {
      return {
        bg: isDark
          ? "linear-gradient(135deg, rgba(22, 92, 54, 0.42) 0%, rgba(42, 42, 46, 0.62) 100%)"
          : "linear-gradient(135deg, rgba(223, 246, 229, 0.85) 0%, rgba(255, 255, 255, 0.8) 100%)",
        border: isDark
          ? "rgba(84, 209, 122, 0.28)"
          : "rgba(16, 124, 16, 0.22)",
        iconBg: isDark
          ? "rgba(84, 209, 122, 0.16)"
          : "rgba(16, 124, 16, 0.12)",
        iconColor: isDark ? "#54D17A" : "#107C10",
      };
    }
    if (
      vpnStatus.status === "connecting" ||
      vpnStatus.status === "disconnecting"
    ) {
      return {
        bg: isDark
          ? "linear-gradient(135deg, rgba(0, 103, 192, 0.28) 0%, rgba(42, 42, 46, 0.62) 100%)"
          : "linear-gradient(135deg, rgba(225, 240, 255, 0.85) 0%, rgba(255, 255, 255, 0.8) 100%)",
        border: isDark
          ? "rgba(96, 205, 255, 0.28)"
          : "rgba(0, 103, 192, 0.22)",
        iconBg: isDark
          ? "rgba(96, 205, 255, 0.16)"
          : "rgba(0, 103, 192, 0.1)",
        iconColor: tokens.colorBrandForeground1,
      };
    }
    return {
      bg: tokens.colorNeutralBackground1,
      border: tokens.colorNeutralStroke2,
      iconBg: isDark
        ? "rgba(255, 255, 255, 0.06)"
        : "rgba(0, 0, 0, 0.045)",
      iconColor: tokens.colorNeutralForeground2,
    };
  })();

  const updatedText = subscription.updatedAt
    ? new Date(subscription.updatedAt * 1000).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  const toggles = [
    {
      id: "tun",
      title: "TUN (Wintun)",
      subtitle:
        "Перехватывает весь трафик ПК, включая игры • Нужны права администратора",
      checked: settings.tunEnabled,
      icon: <ShieldLockRegular style={{ fontSize: 18 }} />,
      onToggle: (next: boolean) =>
        void handleToggleOption(next, settings.systemProxyEnabled),
    },
    {
      id: "system_proxy",
      title: "Системный прокси",
      subtitle:
        "Прописывает прокси в Windows • Работает не со всеми приложениями",
      checked: settings.systemProxyEnabled,
      icon: <GlobeRegular style={{ fontSize: 18 }} />,
      onToggle: (next: boolean) =>
        void handleToggleOption(settings.tunEnabled, next),
    },
  ];

  return (
    <div className="col-gap" style={{ gap: 10 }}>
      <div
        className="row-between"
        style={{ paddingLeft: 2, flexWrap: "wrap", gap: 8 }}
      >
        <Title2 style={{ fontSize: 22, lineHeight: 1.2 }}>Главная</Title2>
        <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
          {subscriptionLabel && subscriptionLabel !== "Подписка SA05" && (
            <Badge
              appearance="tint"
              color="subtle"
              style={{
                padding: "4px 10px",
                borderRadius: 4,
              }}
            >
              <EmojiText text={subscriptionLabel} />
            </Badge>
          )}
          <Badge
            appearance="tint"
            color={expiryBadge.color}
            icon={<CalendarClockRegular />}
            style={{
              padding: "4px 10px",
              borderRadius: 4,
            }}
          >
            {expiryBadge.label}
          </Badge>
        </div>
      </div>

      {showErrorBanner && activeErrorText && (
        <div className="banner-enter">
          <MessageBar intent="error" style={{ borderRadius: 12 }}>
            <MessageBarBody>{activeErrorText}</MessageBarBody>
          </MessageBar>
        </div>
      )}

      {needsAdminBanner && (
        <div className="banner-enter">
          <MessageBar intent="warning" style={{ borderRadius: 8 }}>
            <MessageBarBody>
              Для режима TUN требуются права администратора Windows.
            </MessageBarBody>
            <MessageBarActions>
              <Button
                size="small"
                appearance="primary"
                disabled={busyAdmin}
                icon={busyAdmin ? <Spinner size="tiny" /> : <ShieldLockRegular />}
                onClick={() => void handleRelaunchAdmin()}
              >
                Перезапустить с правами администратора
              </Button>
            </MessageBarActions>
          </MessageBar>
        </div>
      )}

      {/* Hero Connection Card */}
      <Card
        className="win11-hero-card list-row-enter"
        style={{
          ["--stagger-i" as string]: 0,
          background: heroTheme.bg,
          border: `1px solid ${heroTheme.border}`,
          boxShadow: tokens.shadow4,
        }}
      >
        <div className="row-between" style={{ flexWrap: "wrap", gap: 14 }}>
          <div className="row-gap" style={{ gap: 14, minWidth: 0, flex: 1 }}>
            <div
              className={`hero-icon-badge${isConnected ? " is-connected" : ""}${isTransitioning ? " is-transitioning" : ""}`}
              style={{
                width: 44,
                height: 44,
                backgroundColor: heroTheme.iconBg,
                color: heroTheme.iconColor,
              }}
            >
              {isTransitioning ? (
                <Spinner size="small" />
              ) : isConnected ? (
                <ShieldCheckmarkFilled className="pop-in" style={{ fontSize: 22 }} />
              ) : (
                <PlugDisconnectedRegular className="pop-in" style={{ fontSize: 22 }} />
              )}
            </div>

            <div className="col-gap" style={{ gap: 3, minWidth: 0 }}>
              <Title3 style={{ lineHeight: 1.2 }}>{heroTitle}</Title3>
              <Text
                size={300}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                {isConnected
                  ? `Режим: ${modeSummaryLabel}${sessionUptime ? ` • ${sessionUptime}` : ""}${trafficLabel ? ` • ${trafficLabel}` : ""}`
                  : trafficLabel ?? "Выберите сервер ниже и нажмите «Подключить»"}
              </Text>
              <SmoothCollapse open={isConnected}>
                <Text
                  size={200}
                  style={{
                    color: tokens.colorNeutralForeground3,
                    display: "block",
                    paddingTop: 1,
                  }}
                >
                  ↓ {formatBytesPerSec(trafficStats.downlinkBps)} • ↑{" "}
                  {formatBytesPerSec(trafficStats.uplinkBps)} (сессия:{" "}
                  {formatBytes(
                    trafficStats.downlinkBytes + trafficStats.uplinkBytes
                  )}
                  )
                </Text>
              </SmoothCollapse>
            </div>
          </div>

          <Button
            className="hero-cta-button"
            appearance={isConnected ? "secondary" : "primary"}
            size="large"
            disabled={isTransitioning || !activeProfile}
            onClick={handleToggle}
            icon={isTransitioning ? <Spinner size="tiny" /> : <PowerRegular />}
          >
            {isConnected ? "Отключить" : "Подключить"}
          </Button>
        </div>
      </Card>

      {/* Server Dropdown Card */}
      <Card
        className="win11-card list-row-enter"
        style={{
          ["--stagger-i" as string]: 1,
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
          position: "relative",
          zIndex: 20,
        }}
      >
        <div className="col-gap" style={{ gap: 8 }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 6 }}>
            <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
              <Text weight="semibold" size={300}>
                Сервер
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                • Профилей: {subscription.profiles.length} • Обновлено:{" "}
                {updatedText}
              </Text>
            </div>
            <div className="row-gap" style={{ gap: 6, flexWrap: "wrap" }}>
              {fastestProfile && fastestProfile.id !== activeProfile?.id && (
                <Button
                  appearance="subtle"
                  size="small"
                  className="pop-in"
                  icon={<FlashRegular />}
                  onClick={() => void handleSelectWithFeedback(fastestProfile.id)}
                >
                  Быстрейший ({fastestProfile.ms} мс)
                </Button>
              )}
              {hasAnyPings && (
                <Button
                  appearance={sortByPing ? "primary" : "subtle"}
                  size="small"
                  className="pop-in"
                  icon={<ArrowSortRegular />}
                  onClick={() => setSortByPing((v) => !v)}
                >
                  По пингу
                </Button>
              )}
              {pingingProfiles ? (
                <Button
                  appearance="secondary"
                  size="small"
                  icon={<DismissRegular />}
                  onClick={() => void onCancelPing()}
                >
                  Стоп
                </Button>
              ) : (
                <Button
                  appearance="secondary"
                  size="small"
                  icon={<PulseRegular />}
                  disabled={subscription.profiles.length === 0}
                  onClick={() => void onPingAllProfiles()}
                >
                  Пинг
                </Button>
              )}
              <Button
                appearance="secondary"
                size="small"
                icon={busySub ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
                disabled={busySub}
                onClick={handleRefresh}
              >
                Обновить
              </Button>
            </div>
          </div>

          <ServerDropdown
            profiles={subscription.profiles}
            activeProfile={activeProfile}
            isDark={isDark}
            pings={profilePings}
            sortByPing={sortByPing}
            onSelect={(id) => void handleSelectWithFeedback(id)}
          />
        </div>
      </Card>

      {/* General Traffic Route Scheme */}
      <div className="list-row-enter" style={{ ["--stagger-i" as string]: 2 }}>
        <RouteTopologyGraph
          vpnStatus={vpnStatus.status}
          isDark={isDark}
        />
      </div>

      {/* VPN Modes & Core-only Card */}
      <Card
        className="win11-card list-row-enter"
        style={{
          ["--stagger-i" as string]: 3,
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 8 }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 6 }}>
            <Text weight="semibold" size={300}>
              Режим работы в Windows
            </Text>
            <div className="row-gap" style={{ gap: 7 }}>
              <span
                className="win11-status-dot-sm"
                style={{
                  transition: "background-color 220ms ease",
                  backgroundColor: isCoreOnly
                    ? tokens.colorBrandForeground1
                    : isDark
                      ? "#54D17A"
                      : "#107C10",
                }}
              />
              <Text
                size={200}
                style={{
                  fontWeight: 400,
                  color: tokens.colorNeutralForeground3,
                }}
              >
                {isCoreOnly
                  ? "Только ядро Xray (точечный прокси)"
                  : settings.tunEnabled && settings.systemProxyEnabled
                    ? "TUN + Системный прокси"
                    : settings.tunEnabled
                      ? "TUN (Wintun)"
                      : "Системный прокси"}
              </Text>
            </div>
          </div>

          <div className="mode-grid">
            {toggles.map((t) => {
              const selected = t.checked;
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (!busyToggles) t.onToggle(!selected);
                  }}
                  onKeyDown={(e) => {
                    if (!busyToggles && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      t.onToggle(!selected);
                    }
                  }}
                  className="mode-tile"
                  style={{
                    padding: "8px 12px",
                    alignItems: "center",
                    backgroundColor: selected
                      ? isDark
                        ? "rgba(96, 205, 255, 0.1)"
                        : "rgba(0, 103, 192, 0.065)"
                      : tokens.colorNeutralBackground2,
                    border: selected
                      ? `1.5px solid ${tokens.colorBrandForeground1}`
                      : `1.5px solid ${tokens.colorNeutralStroke2}`,
                    color: tokens.colorNeutralForeground1,
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      color: selected
                        ? tokens.colorBrandForeground1
                        : tokens.colorNeutralForeground3,
                      transform: selected ? "scale(1.08)" : "scale(1)",
                      transition:
                        "color 200ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
                    }}
                  >
                    {t.icon}
                  </span>
                  <div className="col-gap" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                    <Text weight="semibold" size={300}>
                      {t.title}
                    </Text>
                    <Text
                      size={200}
                      style={{
                        color: tokens.colorNeutralForeground3,
                        lineHeight: 1.3,
                      }}
                    >
                      {t.subtitle}
                    </Text>
                  </div>
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{ flexShrink: 0 }}
                  >
                    <Switch
                      checked={selected}
                      disabled={busyToggles}
                      aria-label={t.title}
                      onChange={(_, data) => t.onToggle(data.checked)}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Core-only mode note */}
          <div
            style={{
              paddingTop: 10,
              marginTop: 2,
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div key={isCoreOnly ? "core" : "mode"} className="tab-panel-enter">
              {isCoreOnly ? (
                <Text
                  size={300}
                  style={{
                    color: tokens.colorNeutralForeground3,
                    lineHeight: 1.45,
                    display: "block",
                  }}
                >
                  <b style={{ color: tokens.colorNeutralForeground2 }}>
                    Режим «Только ядро»:
                  </b>{" "}
                  Xray открывает локальный прокси без перехвата всей системы и
                  игр — направляйте браузер, Discord и нужные программы точечно.
                </Text>
              ) : (
                <Text
                  size={300}
                  style={{
                    color: tokens.colorNeutralForeground3,
                    lineHeight: 1.45,
                    display: "block",
                  }}
                >
                  Выключите оба тумблера выше, чтобы оставить только локальное ядро Xray и направлять программы точечно.
                </Text>
              )}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
};
