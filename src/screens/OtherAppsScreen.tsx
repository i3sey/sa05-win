import React, { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  CheckmarkRegular,
  CopyRegular,
  DismissRegular,
  InfoRegular,
  OpenRegular,
  PlugConnectedRegular,
  PowerRegular,
  SendRegular,
  ServerRegular,
  WarningFilled,
  ZoomInRegular,
} from "@fluentui/react-icons";
import { openUrl } from "@tauri-apps/plugin-opener";
import spotifyProxySettingsImg from "../assets/apps/spotify-proxy-settings.png";
import { ProfilePorts, VpnRuntimeStatus } from "../types";

interface OtherAppsScreenProps {
  isDark: boolean;
  vpnStatus: VpnRuntimeStatus;
  profilePorts: ProfilePorts | null;
  onToggleVpn: () => Promise<void>;
}

export const OtherAppsScreen: React.FC<OtherAppsScreenProps> = ({
  isDark,
  vpnStatus,
  profilePorts,
  onToggleVpn,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [startingCore, setStartingCore] = useState(false);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const socksPort = vpnStatus.socksPort ?? profilePorts?.socksPort ?? 10808;
  const httpPort = vpnStatus.httpPort ?? profilePorts?.httpPort ?? 10809;
  const telegramProxyUrl = `https://t.me/socks?server=127.0.0.1&port=${socksPort}`;
  const isCoreRunning = vpnStatus.status === "connected";
  const isTransitioning =
    startingCore ||
    vpnStatus.status === "connecting" ||
    vpnStatus.status === "disconnecting";

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen]);

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    });
  };

  const handleStartCore = async () => {
    setStartingCore(true);
    setCoreError(null);
    try {
      await onToggleVpn();
    } catch (err) {
      setCoreError(String(err));
    } finally {
      setStartingCore(false);
    }
  };

  const rowSurface = {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  };

  const copyItems = [
    {
      key: "host",
      label: "Хост (Server / Host)",
      value: "127.0.0.1",
      buttonText: "127.0.0.1",
    },
    {
      key: "socks-port",
      label: "Порт SOCKS5 (основной)",
      value: String(socksPort),
      buttonText: String(socksPort),
    },
    {
      key: "http-port",
      label: "Порт HTTP (если нет SOCKS5)",
      value: String(httpPort),
      buttonText: String(httpPort),
    },
    {
      key: "socks-url",
      label: "Адрес SOCKS5 целиком",
      value: `socks5://127.0.0.1:${socksPort}`,
      buttonText: `socks5://127.0.0.1:${socksPort}`,
    },
  ];

  return (
    <div className="col-gap" style={{ gap: 12 }}>
      <div className="col-gap" style={{ gap: 4, paddingLeft: 2 }}>
        <Title2 style={{ fontSize: 22, lineHeight: 1.2 }}>
          Другие приложения
        </Title2>
        <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
          Точечное подключение программ (Spotify, Telegram, Steam и др.)
          через локальный прокси Xray без режима TUN.
        </Text>
      </div>

      {coreError && (
        <MessageBar intent="error" style={{ borderRadius: 8 }}>
          <MessageBarBody>{coreError}</MessageBarBody>
        </MessageBar>
      )}

      {/* Compact Xray Core status strip */}
      <Card
        className="win11-card win11-card-compact"
        style={{
          ...rowSurface,
          borderColor: isCoreRunning
            ? isDark
              ? "rgba(84, 209, 122, 0.28)"
              : "rgba(16, 124, 16, 0.22)"
            : isDark
              ? "rgba(247, 201, 72, 0.3)"
              : "rgba(202, 80, 16, 0.25)",
        }}
      >
        <div
          className="win11-setting-row"
          style={{ minHeight: 52, gap: 14, flexWrap: "wrap" }}
        >
          <div className="row-gap" style={{ gap: 12, flex: 1, minWidth: 240 }}>
            {isCoreRunning ? (
              <ServerRegular
                style={{
                  fontSize: 20,
                  color: isDark ? "#54D17A" : "#107C10",
                  flexShrink: 0,
                }}
              />
            ) : (
              <WarningFilled
                style={{
                  fontSize: 20,
                  color: isDark ? "#F7C948" : "#CA5010",
                  flexShrink: 0,
                }}
              />
            )}
            <div className="col-gap" style={{ gap: 1 }}>
              <Text weight="semibold" size={300}>
                {isCoreRunning
                  ? `Ядро Xray запущено — SOCKS5 :${socksPort}, HTTP :${httpPort}`
                  : "Ядро Xray сейчас не запущено"}
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                {isCoreRunning
                  ? "Включённые программы сразу начнут работать через VPN."
                  : "Запустите ядро, чтобы прокси в программах принимал подключения."}
              </Text>
            </div>
          </div>

          {!isCoreRunning && (
            <Button
              appearance="primary"
              size="small"
              disabled={isTransitioning}
              icon={isTransitioning ? <Spinner size="tiny" /> : <PowerRegular />}
              onClick={handleStartCore}
            >
              {isTransitioning ? "Запуск..." : "Запустить Xray"}
            </Button>
          )}
        </div>
      </Card>

      {/* Proxy coordinates for copying */}
      <Card className="win11-card" style={rowSurface}>
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <div className="row-gap" style={{ gap: 8 }}>
              <PlugConnectedRegular
                style={{ fontSize: 18, color: tokens.colorBrandForeground1 }}
              />
              <Text weight="semibold" size={300}>
                Координаты вашего прокси
              </Text>
            </div>
            <Badge appearance="tint" color="informative">
              Логин и пароль не нужны
            </Badge>
          </div>

          <div className="browser-copy-grid">
            {copyItems.map((item) => {
              const isCopied = copiedKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="browser-copy-tile"
                  onClick={() => copyValue(item.key, item.value)}
                  style={{
                    backgroundColor: tokens.colorNeutralBackground2,
                    border: `1px solid ${
                      isCopied
                        ? tokens.colorBrandStroke1
                        : tokens.colorNeutralStroke2
                    }`,
                  }}
                >
                  <Text
                    size={200}
                    style={{ color: tokens.colorNeutralForeground3 }}
                  >
                    {item.label}
                  </Text>
                  <div
                    className="row-between"
                    style={{ width: "100%", gap: 8, minWidth: 0 }}
                  >
                    <Text
                      weight="semibold"
                      size={300}
                      style={{
                        fontFamily:
                          "'Cascadia Mono', 'Consolas', 'Courier New', monospace",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.buttonText}
                    </Text>
                    <span
                      className="row-gap"
                      style={{
                        gap: 4,
                        flexShrink: 0,
                        fontSize: 12,
                        color: isCopied
                          ? tokens.colorBrandForeground1
                          : tokens.colorNeutralForeground3,
                      }}
                    >
                      {isCopied ? (
                        <>
                          <CheckmarkRegular style={{ fontSize: 15 }} />
                          <span>Скопировано</span>
                        </>
                      ) : (
                        <CopyRegular style={{ fontSize: 15 }} />
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Brief how-to + Spotify screenshot example */}
      <Card className="win11-card" style={rowSurface}>
        <div className="col-gap" style={{ gap: 12 }}>
          <div className="row-gap" style={{ gap: 8 }}>
            <InfoRegular
              style={{ fontSize: 18, color: tokens.colorBrandForeground1 }}
            />
            <Text weight="semibold" size={300}>
              Как настроить за 30 секунд (на примере Spotify)
            </Text>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(240px, 1.2fr) minmax(240px, 0.9fr)",
              gap: 16,
              alignItems: "center",
            }}
          >
            <div className="col-gap" style={{ gap: 10 }}>
              <Text
                size={300}
                style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.5 }}
              >
                <b>1.</b> Откройте настройки сети или прокси внутри нужного
                приложения.
              </Text>
              <Text
                size={300}
                style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.5 }}
              >
                <b>2.</b> Выберите тип прокси <b>SOCKS5</b> (или <b>HTTP</b>,
                если программа не умеет SOCKS5).
              </Text>
              <Text
                size={300}
                style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.5 }}
              >
                <b>3.</b> Введите хост <code>127.0.0.1</code> и порт{" "}
                <code>{socksPort}</code> (для HTTP — <code>{httpPort}</code>).
                Поля <b>Username</b> и <b>Password</b> оставьте пустыми.
              </Text>
              <Text
                size={200}
                style={{
                  color: tokens.colorNeutralForeground3,
                  lineHeight: 1.45,
                }}
              >
                На скриншоте справа показан пример заполнения в Spotify (в поле
                Host на этом же ПК указывайте <code>127.0.0.1</code> и ваш порт{" "}
                <code>{socksPort}</code>).
              </Text>
            </div>

            <div
              style={{
                borderRadius: 8,
                border: `1px solid ${tokens.colorNeutralStroke1}`,
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                className="browser-shot-btn"
                onClick={() => setLightboxOpen(true)}
              >
                <img
                  src={spotifyProxySettingsImg}
                  alt="Пример настройки SOCKS5 прокси в Spotify"
                  className="browser-shot-img"
                />
                <span className="browser-shot-badge">
                  <ZoomInRegular style={{ fontSize: 13 }} />
                  Увеличить
                </span>
              </button>
            </div>
          </div>
        </div>
      </Card>

      {/* Quick cheat sheet for popular apps */}
      <Card className="win11-card" style={rowSurface}>
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <Text weight="semibold" size={300}>
              Где искать настройки в популярных программах
            </Text>
            <Button
              appearance="primary"
              size="small"
              icon={<SendRegular />}
              iconPosition="before"
              onClick={() => void openUrl(telegramProxyUrl)}
            >
              Добавить прокси в Telegram
              <OpenRegular style={{ fontSize: 13, marginLeft: 6 }} />
            </Button>
          </div>
          <div className="col-gap" style={{ gap: 6 }}>
            <Text
              size={200}
              style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.45 }}
            >
              • <b>Telegram Desktop:</b> нажмите кнопку выше (откроет{" "}
              <code>{telegramProxyUrl}</code>) или вручную: Настройки →
              Продвинутые → Тип соединения → <b>SOCKS5</b> (
              <code>127.0.0.1:{socksPort}</code>).
            </Text>
            <Text
              size={200}
              style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.45 }}
            >
              • <b>Spotify:</b> Settings → Show Advanced Settings → Proxy
              Settings → <b>SOCKS5</b>, Host <code>127.0.0.1</code>, Port{" "}
              <code>{socksPort}</code>.
            </Text>
            <Text
              size={200}
              style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.45 }}
            >
              • <b>Другие десктопные программы:</b> в настройках сети/прокси
              укажите тип <b>SOCKS5</b>, хост <code>127.0.0.1</code>, порт{" "}
              <code>{socksPort}</code>, без авторизации.
            </Text>
            <Text
              size={200}
              style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.45 }}
            >
              • <b>Терминал / Git / CLI:</b>{" "}
              <code>HTTPS_PROXY=http://127.0.0.1:{httpPort}</code> или{" "}
              <code>ALL_PROXY=socks5h://127.0.0.1:{socksPort}</code>.
            </Text>
          </div>
        </div>
      </Card>

      {lightboxOpen && (
        <div
          className="browser-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="browser-lightbox-dialog"
            style={{
              backgroundColor: isDark ? "#202024" : "#ffffff",
              border: `1px solid ${tokens.colorNeutralStroke1}`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <Text weight="semibold" size={300}>
                Пример настройки прокси в Spotify
              </Text>
              <Button
                appearance="subtle"
                size="small"
                aria-label="Закрыть"
                icon={<DismissRegular />}
                onClick={() => setLightboxOpen(false)}
              />
            </div>
            <img
              src={spotifyProxySettingsImg}
              alt="Пример настройки SOCKS5 прокси в Spotify"
              className="browser-lightbox-img"
            />
          </div>
        </div>
      )}
    </div>
  );
};
