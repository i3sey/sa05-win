import React, { useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  MessageBar,
  MessageBarBody,
  Spinner,
  Switch,
  Text,
  Title2,
  Title3,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowSyncRegular,
  CalendarClockRegular,
  CheckmarkRegular,
  CompassNorthwestRegular,
  CopyRegular,
  GlobeRegular,
  PlugConnectedRegular,
  PlugDisconnectedRegular,
  PowerRegular,
  ServerRegular,
  ShieldCheckmarkFilled,
  ShieldLockRegular,
} from "@fluentui/react-icons";
import { EmojiText } from "../components/EmojiText";
import { RouteTopologyGraph } from "../components/RouteTopologyGraph";
import { ServerDropdown } from "../components/ServerDropdown";
import {
  PersistedAppState,
  ProfilePorts,
  VpnRuntimeStatus,
} from "../types";
import {
  cleanSubscriptionTitle,
  formatBytes,
  formatDaysRu,
  parseSubscriptionUserInfo,
} from "../utils/text";

interface HomeScreenProps {
  appState: PersistedAppState;
  vpnStatus: VpnRuntimeStatus;
  profilePorts: ProfilePorts | null;
  isDark: boolean;
  onToggleVpn: () => Promise<void>;
  onSelectProfile: (profileId: string) => Promise<void>;
  onRefreshSub: () => Promise<void>;
  onChangeToggles: (
    tunEnabled: boolean,
    systemProxyEnabled: boolean
  ) => Promise<void>;
  onOpenBrowser: () => void;
  onOpenDrover: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  appState,
  vpnStatus,
  profilePorts,
  isDark,
  onToggleVpn,
  onSelectProfile,
  onRefreshSub,
  onChangeToggles,
  onOpenBrowser,
  onOpenDrover,
}) => {
  const [busyVpn, setBusyVpn] = useState(false);
  const [busySub, setBusySub] = useState(false);
  const [busyToggles, setBusyToggles] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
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

  const effectiveSocksPort =
    vpnStatus.socksPort ?? profilePorts?.socksPort ?? null;
  const effectiveHttpPort =
    vpnStatus.httpPort ?? profilePorts?.httpPort ?? null;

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

  const copyText = (key: string, value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    });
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

  const pendingProfileSwitch =
    isConnected &&
    Boolean(vpnStatus.runningProfileId) &&
    Boolean(activeProfile) &&
    vpnStatus.runningProfileId !== activeProfile?.id;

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

      {(error || vpnStatus.errorMessage) && (
        <MessageBar intent="error" style={{ borderRadius: 12 }}>
          <MessageBarBody>{error ?? vpnStatus.errorMessage}</MessageBarBody>
        </MessageBar>
      )}

      {/* Hero Connection Card */}
      <Card
        className="win11-hero-card"
        style={{
          background: heroTheme.bg,
          border: `1px solid ${heroTheme.border}`,
          boxShadow: tokens.shadow4,
        }}
      >
        <div className="row-between" style={{ flexWrap: "wrap", gap: 14 }}>
          <div className="row-gap" style={{ gap: 14, minWidth: 0, flex: 1 }}>
            <div
              className="hero-icon-badge"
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
                <ShieldCheckmarkFilled style={{ fontSize: 22 }} />
              ) : (
                <PlugDisconnectedRegular style={{ fontSize: 22 }} />
              )}
            </div>

            <div className="col-gap" style={{ gap: 2, minWidth: 0 }}>
              <Title3 style={{ lineHeight: 1.2 }}>{heroTitle}</Title3>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                {isConnected
                  ? `Режим: ${modeSummaryLabel}${trafficLabel ? ` • ${trafficLabel}` : ""}`
                  : trafficLabel ?? "Выберите сервер ниже и нажмите «Подключить»"}
              </Text>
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
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
          position: "relative",
          zIndex: 20,
        }}
      >
        <div className="col-gap" style={{ gap: 8 }}>
          <div className="row-between">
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

          <ServerDropdown
            profiles={subscription.profiles}
            activeProfile={activeProfile}
            isDark={isDark}
            onSelect={(id) => void onSelectProfile(id)}
          />

          {pendingProfileSwitch && (
            <Text
              size={200}
              style={{ color: tokens.colorPaletteMarigoldForeground1 }}
            >
              Выбран новый профиль — переподключите VPN, чтобы применить его.
            </Text>
          )}
        </div>
      </Card>

      {/* General Traffic Route Scheme */}
      <RouteTopologyGraph
        vpnStatus={vpnStatus.status}
        isDark={isDark}
      />

      {/* VPN Modes & Core-only Card */}
      <Card
        className="win11-card"
        style={{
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

          {/* Core-only & Local Proxy Ports Info (flat divider, no nested card) */}
          <div
            style={{
              paddingTop: 10,
              marginTop: 2,
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div className="col-gap" style={{ gap: 6 }}>
              <div
                className="row-between"
                style={{ flexWrap: "wrap", gap: 8 }}
              >
                <div className="row-gap" style={{ gap: 7 }}>
                  <ServerRegular
                    style={{
                      fontSize: 16,
                      color: tokens.colorBrandForeground1,
                    }}
                  />
                  <Text weight="semibold" size={200}>
                    Локальное ядро Xray (порты прокси)
                  </Text>
                </div>

                {effectiveSocksPort && (
                  <div className="row-gap" style={{ gap: 6, flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      appearance="secondary"
                      icon={
                        copiedKey === "socks" ? (
                          <CheckmarkRegular />
                        ) : (
                          <CopyRegular />
                        )
                      }
                      onClick={() =>
                        copyText("socks", `socks5://127.0.0.1:${effectiveSocksPort}`)
                      }
                    >
                      SOCKS5: 127.0.0.1:{effectiveSocksPort}
                    </Button>
                    {effectiveHttpPort && (
                      <Button
                        size="small"
                        appearance="secondary"
                        icon={
                          copiedKey === "http" ? (
                            <CheckmarkRegular />
                          ) : (
                            <CopyRegular />
                          )
                        }
                        onClick={() =>
                          copyText("http", `http://127.0.0.1:${effectiveHttpPort}`)
                        }
                      >
                        HTTP: 127.0.0.1:{effectiveHttpPort}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {isCoreOnly ? (
                <div
                  className="row-between"
                  style={{ flexWrap: "wrap", gap: 14, alignItems: "center" }}
                >
                  <Text
                    size={200}
                    style={{
                      color: tokens.colorNeutralForeground3,
                      lineHeight: 1.4,
                      flex: 1,
                      minWidth: 260,
                    }}
                  >
                    <b style={{ color: tokens.colorNeutralForeground2 }}>
                      Режим «Только ядро»:
                    </b>{" "}
                    Xray открывает локальный прокси без перехвата всей системы и
                    игр — направляйте браузер и нужные программы точечно.
                  </Text>
                  <div className="row-gap" style={{ gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      appearance="secondary"
                      icon={<CompassNorthwestRegular />}
                      onClick={onOpenBrowser}
                    >
                      Настроить браузер
                    </Button>
                    <Button
                      size="small"
                      appearance="secondary"
                      icon={<PlugConnectedRegular />}
                      onClick={onOpenDrover}
                    >
                      Discord (Drover)
                    </Button>
                  </div>
                </div>
              ) : (
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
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
