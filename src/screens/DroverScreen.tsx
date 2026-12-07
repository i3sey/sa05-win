import React, { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  Dropdown,
  Input,
  MessageBar,
  MessageBarBody,
  Option,
  Spinner,
  Switch,
  Text,
  Title2,
  Tooltip,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowClockwiseRegular,
  ArrowDownloadRegular,
  ArrowSyncRegular,
  ChevronDownRegular,
  DeleteRegular,
  FolderOpenRegular,
  OpenRegular,
  PlayRegular,
  PlugConnectedRegular,
  PowerRegular,
  QuestionCircleRegular,
  ServerRegular,
  SettingsRegular,
  WarningFilled,
} from "@fluentui/react-icons";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SmoothCollapse } from "../components/SmoothCollapse";
import {
  DiscordInstallationStatus,
  DroverOverview,
  DroverProxyMatch,
  DroverProxyProtocol,
  VpnRuntimeStatus,
} from "../types";

interface DroverScreenProps {
  isDark: boolean;
  vpnStatus: VpnRuntimeStatus;
  onGetOverview: (customDir?: string) => Promise<DroverOverview>;
  onRefreshCache: () => Promise<string>;
  onInstallDrover: (
    appDir: string,
    protocol: DroverProxyProtocol,
    restartDiscord: boolean,
    forceDownload: boolean
  ) => Promise<void>;
  onUpdateProxy: (
    appDir: string,
    protocol: DroverProxyProtocol,
    restartDiscord: boolean
  ) => Promise<void>;
  onUninstallDrover: (
    appDir: string,
    restartDiscord: boolean
  ) => Promise<void>;
  onRestartDiscord: (appDir: string) => Promise<void>;
  onOpenFolder: (path: string) => Promise<void>;
  onToggleVpn: () => Promise<void>;
}

const DROVER_GITHUB_URL = "https://github.com/hdrover/discord-drover";

export const DroverScreen: React.FC<DroverScreenProps> = ({
  isDark,
  vpnStatus,
  onGetOverview,
  onRefreshCache,
  onInstallDrover,
  onUpdateProxy,
  onUninstallDrover,
  onRestartDiscord,
  onOpenFolder,
  onToggleVpn,
}) => {
  const [overview, setOverview] = useState<DroverOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [protocol, setProtocol] = useState<DroverProxyProtocol>("socks5");
  const [restartDiscord, setRestartDiscord] = useState(true);
  const [customDir, setCustomDir] = useState("");
  const [expandedDiag, setExpandedDiag] = useState<Record<string, boolean>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    intent: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const loadOverview = useCallback(
    async (custom?: string) => {
      setLoading(true);
      try {
        const res = await onGetOverview(custom ?? (customDir || undefined));
        setOverview(res);
      } catch (err) {
        setFeedback({ intent: "error", text: String(err) });
      } finally {
        setLoading(false);
      }
    },
    [onGetOverview, customDir]
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const runAction = async (
    key: string,
    fn: () => Promise<void>,
    successMsg?: string
  ) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      await fn();
      await loadOverview();
      if (successMsg) {
        setFeedback({ intent: "success", text: successMsg });
      }
    } catch (err) {
      setFeedback({ intent: "error", text: String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const protocolLabels: Record<DroverProxyProtocol, string> = {
    socks5: "SOCKS5 (рекомендуется)",
    http: "HTTP",
    direct: "Direct (без прокси)",
  };

  const selectedProtocolSubtitle = (() => {
    if (protocol === "socks5") {
      return overview?.expectedSocksProxy ?? "socks5://127.0.0.1 (порт из профиля)";
    }
    if (protocol === "http") {
      return overview?.expectedHttpProxy ?? "http://127.0.0.1 (порт из профиля)";
    }
    return "Только UDP-обход голоса, без проксирования TCP";
  })();

  const statusMeta = (
    match: DroverProxyMatch
  ): { label: string; dotColor: string } => {
    switch (match) {
      case "matches_our_proxy":
        return {
          label: "Установлен • Смотрит на SA05",
          dotColor: isDark ? "#54D17A" : "#107C10",
        };
      case "other_proxy":
        return {
          label: "Установлен • Другой прокси",
          dotColor: isDark ? "#F7C948" : "#9D5D00",
        };
      case "direct_mode":
        return {
          label: "Установлен • Direct (без прокси)",
          dotColor: isDark ? "#F7C948" : "#9D5D00",
        };
      case "missing_config":
        return {
          label: "Установлен • Нет drover.ini",
          dotColor: isDark ? "#F47067" : "#C50F1F",
        };
      default:
        return {
          label: "Не установлен",
          dotColor: isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.28)",
        };
    }
  };

  const describeConfigMatch = (
    match: DroverProxyMatch,
    item: DiscordInstallationStatus
  ) => {
    switch (match) {
      case "matches_our_proxy":
        return `Конфигурация настроена на прокси SA05 (${item.configuredProxy}).`;
      case "other_proxy":
        return `Сейчас указан другой прокси: ${item.configuredProxy ?? "—"}.`;
      case "direct_mode":
        return "Включён Direct-режим (proxy пустой — только обход UDP без TCP-прокси).";
      case "missing_config":
        return "Файл version.dll найден, но drover.ini отсутствует или не содержит ключ proxy.";
      default:
        return "Drover ещё не установлен в эту папку Discord.";
    }
  };

  const isCoreRunning = vpnStatus.status === "connected";
  const allMatchSa05 =
    Boolean(overview?.installations.length) &&
    overview!.installations.every((i) => i.proxyMatch === "matches_our_proxy");

  const rowSurface = {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  };

  return (
    <div className="col-gap" style={{ gap: 12 }}>
      {/* Header */}
      <div
        className="row-between"
        style={{ paddingLeft: 2, flexWrap: "wrap", gap: 10 }}
      >
        <div>
          <div className="row-gap" style={{ gap: 6 }}>
            <Title2>Discord Drover</Title2>
            <Tooltip
              relationship="description"
              content="Drover (version.dll + drover.ini) перехватывает TCP-трафик Discord и направляет его на локальный порт SA05, а исходящие UDP-пакеты голоса адаптирует для работы голосовых каналов без TUN и системного прокси."
            >
              <Button
                appearance="subtle"
                size="small"
                aria-label="Как работает Drover"
                icon={<QuestionCircleRegular />}
                style={{ minWidth: 28, width: 28, height: 28, padding: 0 }}
              />
            </Tooltip>
          </div>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Локальный прокси и обход блокировки голоса для официального Discord
          </Text>
        </div>

        <Button
          appearance="secondary"
          icon={loading ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
          disabled={loading || busyKey !== null}
          onClick={() => void loadOverview()}
        >
          Проверить
        </Button>
      </div>

      {feedback && (
        <MessageBar intent={feedback.intent} style={{ borderRadius: 8 }}>
          <MessageBarBody>{feedback.text}</MessageBarBody>
        </MessageBar>
      )}

      {/* Core Status Banner / InfoBar (separated by 12px gap from Settings rows) */}
      <div
        className="win11-settings-row"
        style={{
          borderRadius: 8,
          backgroundColor: isCoreRunning
            ? tokens.colorNeutralBackground1
            : isDark
              ? "rgba(252, 225, 0, 0.08)"
              : "rgba(157, 93, 0, 0.07)",
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          transition: "background-color 280ms ease, border-color 280ms ease",
        }}
      >
        <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
          {isCoreRunning ? (
            <ServerRegular
              style={{
                fontSize: 18,
                color: isDark ? "#54D17A" : "#107C10",
                flexShrink: 0,
              }}
            />
          ) : (
            <WarningFilled
              style={{
                fontSize: 18,
                color: isDark ? "#FCE100" : "#9D5D00",
                flexShrink: 0,
              }}
            />
          )}
          <div className="col-gap" style={{ gap: 1, minWidth: 0 }}>
            <Text weight="semibold" size={300}>
              {isCoreRunning
                ? "Ядро Xray запущено"
                : "Ядро Xray остановлено"}
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              {overview?.expectedSocksProxy
                ? `Прокси профиля: ${overview.expectedSocksProxy}${overview.expectedHttpProxy ? ` • ${overview.expectedHttpProxy}` : ""}`
                : "Сначала выберите профиль на вкладке «Главная»"}
            </Text>
          </div>
        </div>

        {!isCoreRunning && (
          <Button
            appearance={allMatchSa05 ? "primary" : "secondary"}
            icon={
              busyKey === "start-core" ? (
                <Spinner size="tiny" />
              ) : (
                <PowerRegular />
              )
            }
            disabled={busyKey !== null}
            onClick={() =>
              void runAction("start-core", onToggleVpn, "Ядро Xray запущено")
            }
          >
            Запустить ядро
          </Button>
        )}
      </div>

      {/* WinUI 3 SettingsCard Stack: Protocol & Auto-restart */}
      <div className="win11-settings-stack">
        {/* Row 1: Protocol for drover.ini */}
        <div className="win11-settings-row" style={rowSurface}>
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <PlugConnectedRegular
              style={{
                fontSize: 18,
                color: tokens.colorNeutralForeground2,
                flexShrink: 0,
              }}
            />
            <div className="col-gap" style={{ gap: 1, minWidth: 0 }}>
              <Text weight="semibold" size={300}>
                Протокол для drover.ini
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                {selectedProtocolSubtitle}
              </Text>
            </div>
          </div>

          <Dropdown
            value={protocolLabels[protocol]}
            selectedOptions={[protocol]}
            onOptionSelect={(_, d) => {
              if (d.optionValue) {
                setProtocol(d.optionValue as DroverProxyProtocol);
              }
            }}
            style={{ minWidth: 220 }}
          >
            <Option value="socks5">{protocolLabels.socks5}</Option>
            <Option value="http">{protocolLabels.http}</Option>
            <Option value="direct">{protocolLabels.direct}</Option>
          </Dropdown>
        </div>

        {/* Row 2: Auto-restart Discord */}
        <div className="win11-settings-row" style={rowSurface}>
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <ArrowClockwiseRegular
              style={{
                fontSize: 18,
                color: tokens.colorNeutralForeground2,
                flexShrink: 0,
              }}
            />
            <div className="col-gap" style={{ gap: 1, minWidth: 0 }}>
              <Text weight="semibold" size={300}>
                Перезапускать Discord автоматически
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Чтобы изменения сразу вступили в силу
              </Text>
            </div>
          </div>

          <Switch
            checked={restartDiscord}
            aria-label="Перезапускать Discord автоматически"
            onChange={(_, d) => setRestartDiscord(d.checked)}
          />
        </div>
      </div>

      {/* Detected Discord Installations */}
      {loading && !overview ? (
        <Card className="win11-card" style={rowSurface}>
          <div className="row-gap" style={{ padding: 6 }}>
            <Spinner size="small" />
            <Text>Поиск установок Discord в системе...</Text>
          </div>
        </Card>
      ) : overview && overview.installations.length === 0 ? (
        <Card className="win11-card" style={rowSurface}>
          <div className="col-gap" style={{ gap: 8 }}>
            <Text weight="semibold" size={300}>
              Официальный Discord не найден
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              Не найдены установки в <code>%LocalAppData%\Discord</code>,{" "}
              <code>DiscordPTB</code>, <code>DiscordCanary</code> и{" "}
              <code>DiscordDevelopment</code>. Укажите папку вручную в блоке
              «Дополнительно» ниже.
            </Text>
          </div>
        </Card>
      ) : (
        overview?.installations.map((item, idx) => {
          const st = statusMeta(item.proxyMatch);
          const itemBusy = busyKey?.startsWith(item.appDir) ?? false;
          const diagOpen = Boolean(expandedDiag[item.appDir]);

          return (
            <Card
              key={item.appDir}
              className="win11-card list-row-enter"
              style={{
                ["--stagger-i" as string]: idx,
                ...rowSurface,
                boxShadow: tokens.shadow2,
              }}
            >
              <div className="col-gap" style={{ gap: 10 }}>
                {/* Header row: Channel/Version + 6px dot status */}
                <div
                  className="row-between"
                  style={{ flexWrap: "wrap", gap: 8 }}
                >
                  <div className="row-gap" style={{ gap: 8 }}>
                    <Text weight="semibold" size={400}>
                      {item.channel}
                    </Text>
                    <Text
                      size={200}
                      style={{ color: tokens.colorNeutralForeground3 }}
                    >
                      v{item.appVersion} •{" "}
                      {item.isRunning ? "Запущен" : "Не запущен"}
                    </Text>
                  </div>

                  <div className="row-gap" style={{ gap: 7 }}>
                    <span
                      className="win11-status-dot-sm"
                      style={{ backgroundColor: st.dotColor }}
                    />
                    <Text
                      size={200}
                      style={{
                        fontWeight: 400,
                        color: tokens.colorNeutralForeground3,
                      }}
                    >
                      {st.label}
                    </Text>
                  </div>
                </div>

                {/* Concise status line */}
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
                >
                  {describeConfigMatch(item.proxyMatch, item)}
                </Text>

                {/* Uniform Win11 buttons */}
                <div
                  className="row-gap"
                  style={{ flexWrap: "wrap", gap: 8, width: "100%" }}
                >
                  {!item.droverInstalled ? (
                    <Button
                      appearance="primary"
                      disabled={busyKey !== null}
                      icon={
                        itemBusy && busyKey === `${item.appDir}:install` ? (
                          <Spinner size="tiny" />
                        ) : (
                          <ArrowDownloadRegular />
                        )
                      }
                      onClick={() =>
                        void runAction(
                          `${item.appDir}:install`,
                          () =>
                            onInstallDrover(
                              item.appDir,
                              protocol,
                              restartDiscord,
                              false
                            ),
                          `Drover установлен в ${item.channel} (${item.appVersion}).`
                        )
                      }
                    >
                      Установить Drover
                    </Button>
                  ) : (
                    <>
                      {item.proxyMatch !== "matches_our_proxy" && (
                        <Button
                          appearance="primary"
                          disabled={busyKey !== null}
                          icon={
                            itemBusy && busyKey === `${item.appDir}:config` ? (
                              <Spinner size="tiny" />
                            ) : (
                              <PlugConnectedRegular />
                            )
                          }
                          onClick={() =>
                            void runAction(
                              `${item.appDir}:config`,
                              () =>
                                onUpdateProxy(
                                  item.appDir,
                                  protocol,
                                  restartDiscord
                                ),
                              "drover.ini обновлён под прокси SA05."
                            )
                          }
                        >
                          Направить на прокси SA05
                        </Button>
                      )}

                      <Button
                        appearance="secondary"
                        disabled={busyKey !== null}
                        icon={
                          itemBusy && busyKey === `${item.appDir}:reinstall` ? (
                            <Spinner size="tiny" />
                          ) : (
                            <ArrowSyncRegular />
                          )
                        }
                        onClick={() =>
                          void runAction(
                            `${item.appDir}:reinstall`,
                            () =>
                              onInstallDrover(
                                item.appDir,
                                protocol,
                                restartDiscord,
                                true
                              ),
                            "Drover обновлён с GitHub и применён."
                          )
                        }
                      >
                        Обновить с GitHub
                      </Button>

                      <Button
                        appearance="secondary"
                        disabled={busyKey !== null}
                        icon={
                          itemBusy && busyKey === `${item.appDir}:restart` ? (
                            <Spinner size="tiny" />
                          ) : (
                            <PlayRegular />
                          )
                        }
                        onClick={() =>
                          void runAction(
                            `${item.appDir}:restart`,
                            () => onRestartDiscord(item.appDir),
                            item.isRunning
                              ? "Discord перезапущен."
                              : "Discord запущен."
                          )
                        }
                      >
                        {item.isRunning
                          ? "Перезапустить Discord"
                          : "Запустить Discord"}
                      </Button>

                      <Button
                        appearance="secondary"
                        className="win11-btn-danger"
                        style={{ marginLeft: "auto" }}
                        disabled={busyKey !== null}
                        icon={<DeleteRegular />}
                        onClick={() =>
                          void runAction(
                            `${item.appDir}:uninstall`,
                            () =>
                              onUninstallDrover(item.appDir, restartDiscord),
                            "Drover удалён из папки Discord."
                          )
                        }
                      >
                        Удалить
                      </Button>
                    </>
                  )}
                </div>

                {/* Expander: Files & Diagnostics */}
                <div
                  style={{
                    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
                    paddingTop: 4,
                  }}
                >
                  <button
                    type="button"
                    className="win11-expander-trigger"
                    aria-expanded={diagOpen}
                    onClick={() =>
                      setExpandedDiag((prev) => ({
                        ...prev,
                        [item.appDir]: !prev[item.appDir],
                      }))
                    }
                  >
                    <Text
                      size={200}
                      weight="semibold"
                      style={{ color: tokens.colorNeutralForeground2 }}
                    >
                      Файлы и диагностика
                    </Text>
                    <span className="expander-chevron" data-open={diagOpen}>
                      <ChevronDownRegular />
                    </span>
                  </button>

                  <SmoothCollapse open={diagOpen}>
                    <div
                      className="col-gap"
                      style={{ gap: 8, paddingTop: 4, paddingBottom: 4 }}
                    >
                      <div
                        className="row-between"
                        style={{ flexWrap: "wrap", gap: 8 }}
                      >
                        <Text
                          size={200}
                          style={{
                            color: tokens.colorNeutralForeground3,
                            wordBreak: "break-all",
                            flex: 1,
                          }}
                        >
                          Папка: <code>{item.appDir}</code>
                        </Text>
                        <Button
                          size="small"
                          appearance="secondary"
                          icon={<FolderOpenRegular />}
                          onClick={() => void onOpenFolder(item.appDir)}
                        >
                          Открыть папку
                        </Button>
                      </div>

                      <div
                        className="row-gap"
                        style={{ flexWrap: "wrap", gap: 16 }}
                      >
                        {[
                          { name: "version.dll", ok: item.droverInstalled },
                          { name: "drover.ini", ok: item.configExists },
                          {
                            name: "drover-packet.bin",
                            ok: item.packetBinExists,
                          },
                        ].map((f) => (
                          <div
                            key={f.name}
                            className="row-gap"
                            style={{ gap: 6 }}
                          >
                            <span
                              className="win11-status-dot-sm"
                              style={{
                                backgroundColor: f.ok
                                  ? isDark
                                    ? "#54D17A"
                                    : "#107C10"
                                  : isDark
                                    ? "rgba(255,255,255,0.3)"
                                    : "rgba(0,0,0,0.25)",
                              }}
                            />
                            <Text
                              size={200}
                              style={{ color: tokens.colorNeutralForeground2 }}
                            >
                              <code>{f.name}</code>:{" "}
                              {f.ok ? "найден" : "отсутствует"}
                            </Text>
                          </div>
                        ))}
                      </div>

                      {item.configuredProxy !== null && (
                        <Text
                          size={200}
                          style={{ color: tokens.colorNeutralForeground3 }}
                        >
                          Параметр <code>proxy</code> в <code>drover.ini</code>:{" "}
                          <code>
                            {item.configuredProxy === ""
                              ? "(пусто)"
                              : item.configuredProxy}
                          </code>
                        </Text>
                      )}

                      {item.staleAppDirsCount > 0 && (
                        <Text
                          size={200}
                          style={{ color: tokens.colorNeutralForeground3 }}
                        >
                          Найдено ещё {item.staleAppDirsCount} старых папок{" "}
                          <code>app-*</code>; выбрана актуальная версия. После
                          обновления самого Discord установите Drover повторно.
                        </Text>
                      )}
                    </div>
                  </SmoothCollapse>
                </div>
              </div>
            </Card>
          );
        })
      )}

      {/* Collapsible "Advanced" Expander: Local cache + Custom path + GitHub */}
      <Card
        className="win11-card win11-card-compact"
        style={rowSurface}
      >
        <button
          type="button"
          className="win11-expander-trigger"
          style={{ minHeight: 52 }}
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
        >
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <SettingsRegular
              style={{
                fontSize: 18,
                color: tokens.colorNeutralForeground2,
                flexShrink: 0,
              }}
            />
            <div className="col-gap" style={{ gap: 1 }}>
              <Text weight="semibold" size={300}>
                Дополнительно
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Локальный кэш Drover (GitHub) и нестандартная папка Discord
              </Text>
            </div>
          </div>
          <span className="expander-chevron" data-open={advancedOpen}>
            <ChevronDownRegular />
          </span>
        </button>

        <SmoothCollapse open={advancedOpen}>
          <div
            className="col-gap"
            style={{
              gap: 12,
              paddingTop: 10,
              paddingBottom: 6,
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div
              className="row-between"
              style={{ flexWrap: "wrap", gap: 8 }}
            >
              <div className="col-gap" style={{ gap: 1 }}>
                <Text size={300} weight="medium">
                  Локальный кэш Drover
                </Text>
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
                >
                  {overview?.cachedReady
                    ? `Готов (${overview.cachedVersion ?? "кэш"})`
                    : "Не скачан — загрузится автоматически при установке"}
                </Text>
              </div>
              <div className="row-gap" style={{ gap: 8 }}>
                <Button
                  appearance="secondary"
                  icon={<OpenRegular />}
                  onClick={() => void openUrl(DROVER_GITHUB_URL)}
                >
                  GitHub
                </Button>
                <Button
                  appearance="secondary"
                  disabled={busyKey !== null}
                  icon={
                    busyKey === "refresh-cache" ? (
                      <Spinner size="tiny" />
                    ) : (
                      <ArrowDownloadRegular />
                    )
                  }
                  onClick={() =>
                    void runAction("refresh-cache", async () => {
                      const ver = await onRefreshCache();
                      setFeedback({
                        intent: "success",
                        text: `Скачана версия Drover ${ver}.`,
                      });
                    })
                  }
                >
                  Обновить кэш
                </Button>
              </div>
            </div>

            <div className="col-gap" style={{ gap: 6 }}>
              <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                Нестандартная папка Discord (корневая или{" "}
                <code>app-1.0.xxxx</code>)
              </Text>
              <div className="row-gap" style={{ gap: 8 }}>
                <Input
                  placeholder="Например: D:\Apps\Discord"
                  value={customDir}
                  onChange={(_, d) => setCustomDir(d.value)}
                  style={{ flex: 1 }}
                />
                <Button
                  appearance="secondary"
                  disabled={!customDir.trim() || loading}
                  onClick={() => void loadOverview(customDir)}
                >
                  Проверить
                </Button>
              </div>
            </div>
          </div>
        </SmoothCollapse>
      </Card>
    </div>
  );
};
