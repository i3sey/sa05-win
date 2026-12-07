import React, { useId, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  CheckmarkCircleFilled,
  CheckmarkRegular,
  ChevronDownRegular,
  CompassNorthwestRegular,
  CopyRegular,
  GamesRegular,
  GlobeRegular,
  LaptopRegular,
  OpenRegular,
  PlugConnectedRegular,
  PowerRegular,
  SendRegular,
  ServerRegular,
  SettingsRegular,
  ShieldCheckmarkRegular,
  ShieldLockRegular,
  WarningFilled,
} from "@fluentui/react-icons";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SmoothCollapse } from "../components/SmoothCollapse";
import {
  PersistedAppState,
  ProfilePorts,
  VpnRuntimeStatus,
} from "../types";

interface GuideScreenProps {
  appState: PersistedAppState;
  vpnStatus: VpnRuntimeStatus;
  profilePorts: ProfilePorts | null;
  isDark: boolean;
  completedSteps: string[];
  onCompleteStep: (stepId: string) => void;
  onToggleVpn: () => Promise<void>;
  onChangeToggles: (
    tunEnabled: boolean,
    systemProxyEnabled: boolean
  ) => Promise<void>;
  onOpenHome: () => void;
  onOpenBrowser: () => void;
  onOpenDrover: () => void;
}

interface FlowPaths {
  width: number;
  height: number;
  appsToCore: string[];
  coreToVpn: string;
  coreToRu: string;
  otherToDirect: string;
}

function cubicCurve(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(20, (x2 - x1) * 0.5);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export const GuideScreen: React.FC<GuideScreenProps> = ({
  appState,
  vpnStatus,
  profilePorts,
  isDark,
  completedSteps,
  onCompleteStep,
  onToggleVpn,
  onChangeToggles,
  onOpenHome,
  onOpenBrowser,
  onOpenDrover,
}) => {
  const uid = useId().replace(/:/g, "");
  const arrowMainId = `guide-arrow-main-${uid}`;
  const arrowMutedId = `guide-arrow-muted-${uid}`;

  const [busyCore, setBusyCore] = useState(false);
  const [insideOpen, setInsideOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const appBrowserRef = useRef<HTMLDivElement>(null);
  const appDiscordRef = useRef<HTMLDivElement>(null);
  const appOtherProxyRef = useRef<HTMLDivElement>(null);
  const appGamesRef = useRef<HTMLDivElement>(null);
  const coreNodeRef = useRef<HTMLDivElement>(null);
  const outVpnRef = useRef<HTMLDivElement>(null);
  const outRuRef = useRef<HTMLDivElement>(null);
  const outDirectRef = useRef<HTMLDivElement>(null);

  const [flowPaths, setFlowPaths] = useState<FlowPaths | null>(null);

  const socksPort = vpnStatus.socksPort ?? profilePorts?.socksPort ?? 10808;
  const httpPort = vpnStatus.httpPort ?? profilePorts?.httpPort ?? 10809;
  const telegramProxyUrl = `https://t.me/socks?server=127.0.0.1&port=${socksPort}`;

  const isCoreRunning = vpnStatus.status === "connected";
  const isTransitioning =
    busyCore ||
    vpnStatus.status === "connecting" ||
    vpnStatus.status === "disconnecting";
  const isCoreOnlyMode =
    !appState.settings.tunEnabled && !appState.settings.systemProxyEnabled;

  useLayoutEffect(() => {
    const measure = () => {
      const canvas = canvasRef.current;
      const b = appBrowserRef.current;
      const d = appDiscordRef.current;
      const o = appOtherProxyRef.current;
      const g = appGamesRef.current;
      const core = coreNodeRef.current;
      const vpn = outVpnRef.current;
      const ru = outRuRef.current;
      const dir = outDirectRef.current;

      if (!canvas || !b || !d || !o || !g || !core || !vpn || !ru || !dir) {
        return;
      }

      const base = canvas.getBoundingClientRect();
      if (base.width <= 0 || base.height <= 0) return;

      const box = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left - base.left,
          right: r.right - base.left,
          midY: r.top - base.top + r.height / 2,
        };
      };

      const nb = box(b);
      const nd = box(d);
      const no = box(o);
      const ng = box(g);
      const nc = box(core);
      const nv = box(vpn);
      const nr = box(ru);
      const ndir = box(dir);

      const appsToCore = [
        cubicCurve(nb.right + 2, nb.midY, nc.left - 3, nc.midY - 10),
        cubicCurve(nd.right + 2, nd.midY, nc.left - 3, nc.midY),
        cubicCurve(no.right + 2, no.midY, nc.left - 3, nc.midY + 10),
      ];

      const coreToVpn = cubicCurve(
        nc.right + 2,
        nc.midY - 8,
        nv.left - 3,
        nv.midY
      );
      const coreToRu = cubicCurve(
        nc.right + 2,
        nc.midY + 10,
        nr.left - 3,
        nr.midY
      );
      const otherToDirect = cubicCurve(
        ng.right + 2,
        ng.midY,
        ndir.left - 3,
        ndir.midY
      );

      setFlowPaths({
        width: base.width,
        height: base.height,
        appsToCore,
        coreToVpn,
        coreToRu,
        otherToDirect,
      });
    };

    measure();
    const ro = new ResizeObserver(measure);
    const els = [
      canvasRef.current,
      appBrowserRef.current,
      appDiscordRef.current,
      appOtherProxyRef.current,
      appGamesRef.current,
      coreNodeRef.current,
      outVpnRef.current,
      outRuRef.current,
      outDirectRef.current,
    ];
    for (const el of els) {
      if (el) ro.observe(el);
    }
    if (document.fonts?.ready) {
      void document.fonts.ready.then(measure);
    }
    return () => ro.disconnect();
  }, [insideOpen]);

  const handleStartCore = async () => {
    setBusyCore(true);
    try {
      if (!isCoreOnlyMode) {
        await onChangeToggles(false, false);
      }
      if (!isCoreRunning) {
        await onToggleVpn();
      }
    } finally {
      setBusyCore(false);
    }
  };

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    });
  };

  const rowSurface: React.CSSProperties = {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  };

  const nodeBg = isDark
    ? "rgba(46, 47, 52, 0.88)"
    : "rgba(255, 255, 255, 0.94)";

  const lineStroke = isDark
    ? "rgba(255, 255, 255, 0.28)"
    : "rgba(0, 0, 0, 0.26)";
  const mutedStroke = isDark
    ? "rgba(255, 255, 255, 0.18)"
    : "rgba(0, 0, 0, 0.16)";
  const flowStroke = isDark
    ? "rgba(84, 209, 122, 0.85)"
    : "rgba(16, 124, 16, 0.8)";

  const scenarios = [
    {
      id: "browser",
      icon: <CompassNorthwestRegular style={{ fontSize: 18 }} />,
      title: "Открыть YouTube и сайты в браузере",
      subtitle: "Поставите расширение, включение в 1 клик",
      buttonLabel: "Настроить браузер",
      onClick: () => {
        onCompleteStep("browser");
        onOpenBrowser();
      },
    },
    {
      id: "discord",
      icon: <PlugConnectedRegular style={{ fontSize: 18 }} />,
      title: "Починить Discord (чат и голос)",
      subtitle: "Автоматическая настройка, без VPN на весь ПК",
      buttonLabel: "Открыть Drover",
      onClick: () => {
        onCompleteStep("discord");
        onOpenDrover();
      },
    },
    {
      id: "telegram",
      icon: <SendRegular style={{ fontSize: 18 }} />,
      title: "Подключить Telegram через прокси",
      subtitle: `Добавление SOCKS5 (127.0.0.1:${socksPort}) в 1 клик`,
      buttonLabel: "Добавить прокси в Telegram",
      external: true,
      onClick: () => {
        onCompleteStep("telegram");
        void openUrl(telegramProxyUrl);
      },
    },
  ];

  const comparisonRows = [
    {
      mode: "Только ядро (рекомендуется)",
      traffic: "Только браузер, Discord и выбранные программы",
      gaming: "Не влияет (игры идут напрямую)",
      action: "Настроить 1 раз по кнопкам выше",
      recommended: true,
    },
    {
      mode: "Системный прокси",
      traffic: "Почти все программы, кроме части игр и Discord",
      gaming: "Минимальное",
      action: "Просто включить тумблер",
      recommended: false,
    },
    {
      mode: "TUN (весь ПК)",
      traffic: "Абсолютно весь трафик Windows",
      gaming: "Пинг вырастет, могут ругаться античиты",
      action: "Включить тумблер (нужны права админа)",
      recommended: false,
    },
  ];

  const copyItems = [
    {
      key: "host",
      label: "Сервер / Хост",
      value: "127.0.0.1",
      buttonText: "127.0.0.1",
    },
    {
      key: "socks-port",
      label: "Порт SOCKS5",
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
      label: "SOCKS5 одной строкой",
      value: `socks5://127.0.0.1:${socksPort}`,
      buttonText: `socks5://127.0.0.1:${socksPort}`,
    },
  ];

  return (
    <div className="col-gap" style={{ gap: 12 }}>
      {/* Header */}
      <div className="col-gap" style={{ gap: 2, paddingLeft: 2 }}>
        <Title2 style={{ fontSize: 22, lineHeight: 1.2 }}>Быстрый старт</Title2>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          Выберите, что именно нужно открыть, и следуйте короткой инструкции
        </Text>
      </div>

      {/* Step 1: InfoBar */}
      <div
        className="win11-settings-row"
        style={{
          borderRadius: 8,
          backgroundColor: isCoreRunning
            ? isDark
              ? "rgba(84, 209, 122, 0.1)"
              : "rgba(16, 124, 16, 0.08)"
            : isDark
              ? "rgba(252, 225, 0, 0.08)"
              : "rgba(157, 93, 0, 0.07)",
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          transition: "background-color 280ms ease, border-color 280ms ease",
        }}
      >
        <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
          {isCoreRunning ? (
            <CheckmarkCircleFilled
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
                ? "Ядро работает • можно настраивать программы"
                : "Сначала запустите ядро SA05"}
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              {isCoreRunning
                ? "Остальные программы и игры работают как обычно"
                : "После запуска выберите нужный сценарий ниже"}
            </Text>
          </div>
        </div>

        {!isCoreRunning && (
          <Button
            appearance="primary"
            icon={isTransitioning ? <Spinner size="tiny" /> : <PowerRegular />}
            disabled={isTransitioning}
            onClick={() => void handleStartCore()}
          >
            Запустить ядро
          </Button>
        )}
      </div>

      {/* Step 2: 3 Flat SettingsCards */}
      <div className="win11-settings-stack">
        {scenarios.map((item) => (
          <div key={item.id} className="win11-settings-row" style={rowSurface}>
            <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
              <span
                style={{
                  display: "inline-flex",
                  color: tokens.colorNeutralForeground2,
                  flexShrink: 0,
                }}
              >
                {item.icon}
              </span>
              <div className="col-gap" style={{ gap: 1, minWidth: 0 }}>
                <Text weight="semibold" size={300}>
                  {item.title}
                </Text>
                <Text
                  size={200}
                  style={{ color: tokens.colorNeutralForeground3 }}
                >
                  {item.subtitle}
                </Text>
              </div>
            </div>

            {completedSteps.includes(item.id) ? (
              <span
                title="Готово"
                aria-label="Готово"
                className="pop-in"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  paddingRight: 4,
                  color: isDark ? "#54D17A" : "#107C10",
                }}
              >
                <CheckmarkCircleFilled style={{ fontSize: 22 }} />
              </span>
            ) : (
              <Button
                appearance="secondary"
                style={{ flexShrink: 0 }}
                icon={"external" in item && item.external ? <OpenRegular /> : undefined}
                iconPosition="after"
                onClick={item.onClick}
              >
                {item.buttonLabel}
              </Button>
            )}
          </div>
        ))}
      </div>

      {/* Step 3: Honest 3-row Comparison Table */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 8 }}>
          <Text weight="semibold" size={300}>
            Сравнение режимов
          </Text>

          <div className="guide-table-wrap">
            <table className="guide-table">
              <thead>
                <tr
                  style={{
                    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
                  }}
                >
                  <th>Режим</th>
                  <th>Что идёт через VPN</th>
                  <th>Влияние на игры и пинг</th>
                  <th>Что нужно сделать</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => (
                  <tr
                    key={row.mode}
                    style={{
                      borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
                      backgroundColor: row.recommended
                        ? isDark
                          ? "rgba(255, 255, 255, 0.035)"
                          : "rgba(0, 0, 0, 0.02)"
                        : "transparent",
                    }}
                  >
                    <td style={{ fontWeight: row.recommended ? 600 : 500 }}>
                      {row.mode}
                    </td>
                    <td style={{ color: tokens.colorNeutralForeground2 }}>
                      {row.traffic}
                    </td>
                    <td style={{ color: tokens.colorNeutralForeground2 }}>
                      {row.gaming}
                    </td>
                    <td style={{ color: tokens.colorNeutralForeground2 }}>
                      {row.action}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {/* Step 4: Expander "Как это работает внутри?" */}
      <Card className="win11-card win11-card-compact" style={rowSurface}>
        <button
          type="button"
          className="win11-expander-trigger"
          style={{ minHeight: 52 }}
          aria-expanded={insideOpen}
          onClick={() => setInsideOpen((v) => !v)}
        >
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <ServerRegular
              style={{
                fontSize: 18,
                color: tokens.colorNeutralForeground2,
                flexShrink: 0,
              }}
            />
            <div className="col-gap" style={{ gap: 1 }}>
              <Text weight="semibold" size={300}>
                Как это работает внутри?
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Схема маршрутов и порты для настройки других программ с пунктом «Прокси»
              </Text>
            </div>
          </div>
          <span className="expander-chevron" data-open={insideOpen}>
            <ChevronDownRegular />
          </span>
        </button>

        <SmoothCollapse open={insideOpen}>
          <div
            className="col-gap"
            style={{
              gap: 12,
              paddingTop: 10,
              paddingBottom: 10,
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            {/* Diagram */}
            <div ref={canvasRef} className="guide-flow-canvas">
              {flowPaths && (
                <svg
                  className="route-scheme-svg"
                  width={flowPaths.width}
                  height={flowPaths.height}
                  viewBox={`0 0 ${flowPaths.width} ${flowPaths.height}`}
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id={arrowMainId}
                      viewBox="0 0 8 8"
                      refX="6"
                      refY="4"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto"
                    >
                      <path
                        d="M 1.5 1.5 L 6.5 4 L 1.5 6.5"
                        fill="none"
                        stroke={lineStroke}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                    <marker
                      id={arrowMutedId}
                      viewBox="0 0 8 8"
                      refX="6"
                      refY="4"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto"
                    >
                      <path
                        d="M 1.5 1.5 L 6.5 4 L 1.5 6.5"
                        fill="none"
                        stroke={mutedStroke}
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                  </defs>

                  {flowPaths.appsToCore.map((d, idx) => (
                    <g key={`app-core-${idx}`}>
                      <path
                        d={d}
                        fill="none"
                        stroke={lineStroke}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                        className="route-base-path"
                        markerEnd={`url(#${arrowMainId})`}
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke={flowStroke}
                        strokeWidth={1.6}
                        strokeDasharray="4 12"
                        strokeLinecap="round"
                        className="route-flow-dash"
                        style={{ opacity: isCoreRunning ? 1 : 0 }}
                      />
                    </g>
                  ))}

                  <path
                    d={flowPaths.coreToVpn}
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    className="route-base-path"
                    markerEnd={`url(#${arrowMainId})`}
                  />
                  <path
                    d={flowPaths.coreToVpn}
                    fill="none"
                    stroke={flowStroke}
                    strokeWidth={1.7}
                    strokeDasharray="4 12"
                    strokeLinecap="round"
                    className="route-flow-dash"
                    style={{ opacity: isCoreRunning ? 1 : 0 }}
                  />

                  <path
                    d={flowPaths.coreToRu}
                    fill="none"
                    stroke={mutedStroke}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    strokeLinecap="round"
                    markerEnd={`url(#${arrowMutedId})`}
                  />

                  <path
                    d={flowPaths.otherToDirect}
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    markerEnd={`url(#${arrowMainId})`}
                  />
                </svg>
              )}

              {/* Column 1 */}
              <div
                ref={appBrowserRef}
                className="guide-flow-node guide-node-browser"
                style={{
                  backgroundColor: nodeBg,
                  border: `1px solid ${tokens.colorNeutralStroke1}`,
                }}
              >
                <CompassNorthwestRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200} weight="semibold">
                  Браузер
                </Text>
              </div>

              <div
                ref={appDiscordRef}
                className="guide-flow-node guide-node-discord"
                style={{
                  backgroundColor: nodeBg,
                  border: `1px solid ${tokens.colorNeutralStroke1}`,
                }}
              >
                <PlugConnectedRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200} weight="semibold">
                  Discord
                </Text>
              </div>

              <div
                ref={appOtherProxyRef}
                className="guide-flow-node guide-node-other"
                style={{
                  backgroundColor: nodeBg,
                  border: `1px solid ${tokens.colorNeutralStroke1}`,
                }}
              >
                <SettingsRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200} weight="semibold">
                  Программа с прокси
                </Text>
              </div>

              <div
                ref={appGamesRef}
                className="guide-flow-node guide-node-games"
                style={{
                  backgroundColor: tokens.colorNeutralBackground2,
                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                }}
              >
                <GamesRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200}>Игры и остальные программы</Text>
              </div>

              {/* Column 2 */}
              <div
                ref={coreNodeRef}
                className="guide-flow-core"
                style={{
                  backgroundColor: nodeBg,
                  border: `1px solid ${tokens.colorNeutralStroke1}`,
                  boxShadow: tokens.shadow2,
                }}
              >
                <div className="row-gap" style={{ gap: 6 }}>
                  <ServerRegular
                    style={{
                      fontSize: 15,
                      color: tokens.colorNeutralForeground2,
                    }}
                  />
                  <Text size={200} weight="semibold">
                    Ядро SA05
                  </Text>
                </div>
                <Text
                  size={200}
                  style={{
                    fontFamily: "'Cascadia Mono', 'Consolas', monospace",
                    color: tokens.colorNeutralForeground2,
                  }}
                >
                  127.0.0.1:{socksPort}
                </Text>
              </div>

              {/* Column 3 */}
              <div
                ref={outVpnRef}
                className="guide-flow-node guide-out-vpn"
                style={{
                  backgroundColor: nodeBg,
                  border: `1px solid ${tokens.colorNeutralStroke1}`,
                }}
              >
                <ShieldCheckmarkRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200} weight="semibold">
                  VPN-сервер
                </Text>
              </div>

              <div
                ref={outRuRef}
                className="guide-flow-node guide-out-ru"
                style={{
                  backgroundColor: tokens.colorNeutralBackground2,
                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                }}
              >
                <GlobeRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground3,
                    flexShrink: 0,
                  }}
                />
                <Text size={200}>Российские сайты (работают напрямую)</Text>
              </div>

              <div
                ref={outDirectRef}
                className="guide-flow-node guide-out-direct"
                style={{
                  backgroundColor: tokens.colorNeutralBackground2,
                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                }}
              >
                <LaptopRegular
                  style={{
                    fontSize: 15,
                    color: tokens.colorNeutralForeground2,
                    flexShrink: 0,
                  }}
                />
                <Text size={200}>Остальные программы и игры работают как обычно</Text>
              </div>
            </div>

            {/* Advanced Proxy Parameters */}
            <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Если в настройках нужной программы (например, Spotify или Telegram) есть пункт «Прокси», укажите прокси без логина и пароля:
              </Text>
              <Button
                size="small"
                appearance="secondary"
                icon={<SendRegular />}
                onClick={() => void openUrl(telegramProxyUrl)}
              >
                Добавить в Telegram
              </Button>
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
                          <span className="row-gap pop-in" style={{ gap: 4 }}>
                            <CheckmarkRegular style={{ fontSize: 15 }} />
                            <span>Скопировано</span>
                          </span>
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
        </SmoothCollapse>
      </Card>

      {/* Non-recommended alternative separated at the bottom */}
      <div
        className="col-gap"
        style={{
          gap: 8,
          marginTop: 4,
          paddingTop: 12,
          borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        <Text
          size={200}
          style={{
            color: tokens.colorNeutralForeground3,
            paddingLeft: 2,
          }}
        >
          Альтернатива (не рекомендуется)
        </Text>

        <div
          className="win11-settings-row"
          style={{
            backgroundColor: tokens.colorNeutralBackground2,
            border: `1px solid ${tokens.colorNeutralStroke2}`,
          }}
        >
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <span
              style={{
                display: "inline-flex",
                color: tokens.colorNeutralForeground3,
                flexShrink: 0,
              }}
            >
              <ShieldLockRegular style={{ fontSize: 18 }} />
            </span>
            <div className="col-gap" style={{ gap: 1, minWidth: 0 }}>
              <Text
                weight="semibold"
                size={300}
                style={{ color: tokens.colorNeutralForeground2 }}
              >
                Включить VPN для всех программ сразу
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Если не хочется настраивать программы по отдельности • может
                повышать пинг в играх
              </Text>
            </div>
          </div>

          {completedSteps.includes("tun") ? (
            <span
              title="Готово"
              aria-label="Готово"
              className="pop-in"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                paddingRight: 4,
                color: isDark ? "#54D17A" : "#107C10",
              }}
            >
              <CheckmarkCircleFilled style={{ fontSize: 22 }} />
            </span>
          ) : (
            <Button
              appearance="subtle"
              style={{ flexShrink: 0 }}
              onClick={() => {
                onCompleteStep("tun");
                onOpenHome();
              }}
            >
              Включить TUN на Главной
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
