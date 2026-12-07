import React, { useLayoutEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Link,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  CheckmarkRegular,
  ChevronDownRegular,
  CopyRegular,
  OpenRegular,
  PlugConnectedRegular,
  PowerRegular,
  ServerRegular,
  WarningFilled,
  ZoomInRegular,
} from "@fluentui/react-icons";
import { openUrl } from "@tauri-apps/plugin-opener";
import firefoxProxyToggleSettingsImg from "../assets/browser/firefox-proxy-toggle-settings.png";
import zeroOmegaProxyProfileImg from "../assets/browser/zeroomega-proxy-profile.png";
import zeroOmegaQuickSwitchImg from "../assets/browser/zeroomega-quick-switch.png";
import { ImageLightbox } from "../components/ImageLightbox";
import { SmoothCollapse } from "../components/SmoothCollapse";
import { ProfilePorts, VpnRuntimeStatus } from "../types";

interface BrowserScreenProps {
  isDark: boolean;
  vpnStatus: VpnRuntimeStatus;
  profilePorts: ProfilePorts | null;
  onToggleVpn: () => Promise<void>;
}

type BrowserGuideTab = "zeroomega" | "firefox_toggle";

interface StoreLink {
  label: string;
  url: string;
  primary?: boolean;
}

interface GuideStep {
  step: number;
  title: string;
  body: React.ReactNode;
  imageSrc?: string;
  imageAlt?: string;
  imageMaxWidth?: number;
}

interface LightboxState {
  src: string;
  title: string;
}

const EDGE_ZEROOMEGA_URL =
  "https://microsoftedge.microsoft.com/addons/detail/proxy-switchyomega-3-zer/dmaldhchmoafliphkijbfhaomcgglmgd";
const CHROME_ZEROOMEGA_URL =
  "https://chromewebstore.google.com/detail/proxy-switchyomega-3-zero/pfnededegaaopdmhkdmcofjmoldfiped";
const CHROME_PROXY_TOGGLE_URL =
  "https://chromewebstore.google.com/detail/proxy-toggle/ekagghaoemndolipclfalfpjfdjjodck";
const FIREFOX_PROXY_TOGGLE_URL =
  "https://addons.mozilla.org/en-US/firefox/addon/proxy-toggle/";

/** Direct vs Proxy toolbar icons matching Firefox Proxy Toggle (p1.svg / p2.svg). */
const FirefoxToolbarIcon: React.FC<{ active: boolean }> = ({ active }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 500 500"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    {active ? (
      <g>
        <circle cx="70" cy="430" r="60" fill="currentColor" />
        <circle cx="430" cy="250" r="60" fill="currentColor" />
        <rect
          x="40"
          y="150"
          width="430"
          height="26"
          transform="rotate(28, 255, 160)"
          fill="currentColor"
        />
        <circle cx="70" cy="70" r="60" fill="currentColor" />
        <rect
          x="40"
          y="340"
          width="430"
          height="26"
          transform="rotate(152, 255, 350)"
          fill="currentColor"
        />
      </g>
    ) : (
      <g>
        <circle cx="70" cy="250" r="60" fill="currentColor" />
        <rect x="40" y="237" width="430" height="26" fill="currentColor" />
        <circle cx="430" cy="250" r="60" fill="currentColor" />
      </g>
    )}
  </svg>
);

export const BrowserScreen: React.FC<BrowserScreenProps> = ({
  isDark,
  vpnStatus,
  profilePorts,
  onToggleVpn,
}) => {
  const [guideTab, setGuideTab] = useState<BrowserGuideTab>("zeroomega");
  const [programsOpen, setProgramsOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [startingCore, setStartingCore] = useState(false);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const pivotRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<BrowserGuideTab, HTMLButtonElement | null>>>({});
  const [pivotBar, setPivotBar] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const socksPort = vpnStatus.socksPort ?? profilePorts?.socksPort ?? 10808;
  const httpPort = vpnStatus.httpPort ?? profilePorts?.httpPort ?? 10809;
  const isCoreRunning = vpnStatus.status === "connected";
  const isTransitioning =
    startingCore ||
    vpnStatus.status === "connecting" ||
    vpnStatus.status === "disconnecting";

  useLayoutEffect(() => {
    const measure = () => {
      const btn = tabRefs.current[guideTab];
      if (!btn) return;
      setPivotBar({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (pivotRef.current) ro.observe(pivotRef.current);
    return () => ro.disconnect();
  }, [guideTab]);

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
      label: "Хост",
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
      key: "socks-url",
      label: "SOCKS5 целиком",
      value: `socks5://127.0.0.1:${socksPort}`,
      buttonText: `socks5://127.0.0.1:${socksPort}`,
    },
    {
      key: "http-url",
      label: "HTTP (если нет SOCKS5)",
      value: `http://127.0.0.1:${httpPort}`,
      buttonText: `http://127.0.0.1:${httpPort}`,
    },
  ];

  const guides: Record<
    BrowserGuideTab,
    {
      title: string;
      subtitle: string;
      badge: string;
      links: StoreLink[];
      note?: string;
      steps: GuideStep[];
    }
  > = {
    zeroomega: {
      title: "Proxy SwitchyOmega 3 (ZeroOmega)",
      subtitle:
        "Переключает прокси в 1 клик. Работает в Chrome, Edge, Яндекс Браузере, Brave и Opera.",
      badge: "Рекомендуется",
      links: [
        {
          label: "Установить для Edge (Edge Add-ons)",
          url: EDGE_ZEROOMEGA_URL,
          primary: true,
        },
        {
          label: "Установить из Chrome Web Store",
          url: CHROME_ZEROOMEGA_URL,
        },
      ],
      steps: [
        {
          step: 1,
          title: "Настройте профиль proxy на локальный порт SA05",
          body: (
            <>
              Откройте настройки ZeroOmega и выберите в меню слева профиль{" "}
              <b>proxy</b>. В таблице укажите: Протокол <b>SOCKS5</b>, Сервер{" "}
              <code>127.0.0.1</code>, Порт <code>{socksPort}</code>
              {socksPort !== 10808
                ? " (на скриншоте для примера показан 10808)"
                : ""}
              . Оставьте включённой галочку{" "}
              <b>«Отправлять запросы DNS через SOCKS-прокси»</b> и нажмите
              зелёную кнопку <b>«Применить изменения»</b>.
            </>
          ),
          imageSrc: zeroOmegaProxyProfileImg,
          imageAlt: "Настройка профиля proxy в ZeroOmega на SOCKS5 127.0.0.1",
        },
        {
          step: 2,
          title: "Включите переключение в 1 клик (как в Proxy Toggle)",
          body: (
            <>
              Перейдите в раздел <b>Интерфейс</b> → прокрутите до блока{" "}
              <b>«Настройки переключения»</b> → поставьте галочку{" "}
              <b>«Быстрое переключение»</b>. Перетащите мышкой{" "}
              <code>[Напрямую]</code> и <code>proxy</code> в верхнее поле{" "}
              <b>«Задействованные профили»</b> и снова нажмите{" "}
              <b>«Применить изменения»</b>.
            </>
          ),
          imageSrc: zeroOmegaQuickSwitchImg,
          imageAlt: "Включение быстрого переключения в ZeroOmega",
        },
        {
          step: 3,
          title: "Готово — переключайтесь одним нажатием",
          body: (
            <>
              Закрепите иконку ZeroOmega на панели браузера (значок пазла →
              «Показать на панели инструментов»). Теперь <b>один клик</b> по
              иконке (или клавиши <code>Alt+Shift+O</code>) сразу включает
              прокси SA05 (иконка становится синей) или возвращает прямое
              соединение (серая иконка).
            </>
          ),
        },
      ],
    },
    firefox_toggle: {
      title: "Proxy Toggle (Mozilla Firefox)",
      subtitle:
        "Переключает прокси в 1 клик по иконке на панели или сочетанием Ctrl+Shift+Y.",
      badge: "Firefox Add-ons",
      links: [
        {
          label: "Открыть в Firefox Add-ons",
          url: FIREFOX_PROXY_TOGGLE_URL,
          primary: true,
        },
      ],
      steps: [
        {
          step: 1,
          title: "Откройте настройки аддона и выберите SOCKS5",
          body: (
            <>
              После установки откройте <code>about:addons</code> (<code>Ctrl+Shift+A</code>) →{" "}
              <b>Proxy Toggle</b> → вкладка <b>Настройки</b>. Установите{" "}
              <b>Type</b>: <code>SOCKS5</code>, <b>Host</b>:{" "}
              <code>127.0.0.1</code>, <b>Port</b>: <code>{socksPort}</code>.
              Обязательно поставьте галочку <b>Remote DNS</b> (чтобы DNS-запросы
              тоже шли через Xray) и оставьте{" "}
              <b>Don&apos;t use proxy for hosts we can detect as local</b>.
              Настройки сохраняются автоматически при изменении полей.
            </>
          ),
          imageSrc: firefoxProxyToggleSettingsImg,
          imageAlt: "Настройка Proxy Toggle в Firefox на SOCKS5 127.0.0.1",
          imageMaxWidth: 520,
        },
        {
          step: 2,
          title: "Закрепите иконку на панели и переключайте в 1 клик",
          body: (
            <div className="col-gap" style={{ gap: 8 }}>
              <span>
                Нажмите на иконку пазла в Firefox → шестерёнка у{" "}
                <b>Proxy Toggle</b> → <b>«Закрепить на панели инструментов»</b>.
                Для переключения нажимайте на значок или используйте клавиши{" "}
                <code>Ctrl+Shift+Y</code>:
              </span>
              <div className="row-gap" style={{ gap: 16, flexWrap: "wrap" }}>
                <div
                  className="row-gap"
                  style={{
                    gap: 8,
                    padding: "6px 10px",
                    borderRadius: 6,
                    backgroundColor: tokens.colorNeutralBackground2,
                    border: `1px solid ${tokens.colorNeutralStroke2}`,
                  }}
                >
                  <FirefoxToolbarIcon active={false} />
                  <Text size={200}>
                    <b>Прямое соединение</b> (прокси выключен)
                  </Text>
                </div>
                <div
                  className="row-gap"
                  style={{
                    gap: 8,
                    padding: "6px 10px",
                    borderRadius: 6,
                    backgroundColor: isDark
                      ? "rgba(96, 205, 255, 0.1)"
                      : "rgba(0, 103, 192, 0.08)",
                    border: `1px solid ${tokens.colorBrandStroke1}`,
                  }}
                >
                  <FirefoxToolbarIcon active={true} />
                  <Text size={200}>
                    <b>Через прокси SA05</b> (весь трафик в Xray)
                  </Text>
                </div>
              </div>
            </div>
          ),
        },
      ],
    },
  };

  const activeGuide = guides[guideTab];

  const guideTabs: { id: BrowserGuideTab; label: string }[] = [
    { id: "zeroomega", label: "Chrome / Edge / Яндекс" },
    { id: "firefox_toggle", label: "Firefox" },
  ];

  return (
    <div className="col-gap" style={{ gap: 12 }}>
      {/* Header */}
      <div style={{ paddingLeft: 2 }}>
        <Title2 block>Браузер и точечный прокси</Title2>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          Работает без VPN на весь ПК — игры и остальные программы идут
          напрямую
        </Text>
      </div>

      {coreError && (
        <div
          className="win11-settings-row"
          style={{
            borderRadius: 8,
            backgroundColor: isDark
              ? "rgba(209, 52, 56, 0.14)"
              : "rgba(209, 52, 56, 0.08)",
            border: `1px solid ${tokens.colorPaletteRedBorder2}`,
          }}
        >
          <Text size={200}>{coreError}</Text>
        </div>
      )}

      {/* Xray Core Status Banner */}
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
        <div className="row-gap" style={{ gap: 12, minWidth: 0, flex: 1 }}>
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
                ? "Ядро Xray запущено — локальный прокси принимает подключения"
                : "Ядро Xray сейчас остановлено"}
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              {isCoreRunning
                ? `Активные порты: SOCKS5 127.0.0.1:${socksPort} • HTTP 127.0.0.1:${httpPort}`
                : "Запустите ядро, чтобы прокси заработал"}
            </Text>
          </div>
        </div>

        {!isCoreRunning && (
          <Button
            appearance="primary"
            disabled={isTransitioning}
            icon={
              isTransitioning ? <Spinner size="tiny" /> : <PowerRegular />
            }
            onClick={() => void handleStartCore()}
            style={{ whiteSpace: "nowrap", flexShrink: 0 }}
          >
            Запустить ядро
          </Button>
        )}
      </div>

      {/* Browser Guide Section (immediately under InfoBar) */}
      <div className="col-gap" style={{ gap: 10 }}>
        <div
          ref={pivotRef}
          role="tablist"
          aria-label="Выбор браузера"
          className="win11-pivot"
        >
          {guideTabs.map((item) => {
            const selected = guideTab === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={selected}
                className="win11-pivot-tab"
                onClick={() => setGuideTab(item.id)}
                style={{
                  color: selected
                    ? tokens.colorNeutralForeground1
                    : tokens.colorNeutralForeground2,
                  fontWeight: selected ? 600 : 400,
                }}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
          <span
            aria-hidden="true"
            className="win11-pivot-sliding-bar"
            style={{
              backgroundColor: tokens.colorCompoundBrandStroke,
              width: pivotBar.width,
              transform: `translateX(${pivotBar.left}px)`,
            }}
          />
        </div>

        <div key={guideTab} className="tab-panel-enter col-gap" style={{ gap: 10 }}>
          {/* Active Guide Overview */}
          <Card
            className="win11-card"
            style={{
              ...rowSurface,
              boxShadow: tokens.shadow2,
            }}
          >
          <div className="col-gap" style={{ gap: 8 }}>
            <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
              <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                <Text weight="semibold" size={400}>
                  {activeGuide.title}
                </Text>
                <Badge appearance="tint" color="informative">
                  {activeGuide.badge}
                </Badge>
              </div>
              <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                {activeGuide.links.map((link) => (
                  <Button
                    key={link.url}
                    size="small"
                    appearance={link.primary ? "primary" : "secondary"}
                    icon={<OpenRegular />}
                    onClick={() => void openUrl(link.url)}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {link.label}
                  </Button>
                ))}
              </div>
            </div>

            <Text
              size={200}
              style={{
                color: tokens.colorNeutralForeground2,
                lineHeight: 1.45,
              }}
            >
              {activeGuide.subtitle}
            </Text>

            {activeGuide.note && (
              <Text
                size={200}
                style={{
                  color: tokens.colorNeutralForeground3,
                  lineHeight: 1.4,
                }}
              >
                {activeGuide.note}
              </Text>
            )}
          </div>
        </Card>

        {/* Steps with real screenshots */}
        <div className="col-gap" style={{ gap: 10 }}>
          {activeGuide.steps.map((s) => (
            <Card
              key={s.step}
              className="win11-card"
              style={{
                ...rowSurface,
                boxShadow: tokens.shadow2,
              }}
            >
              <div className="col-gap" style={{ gap: 10 }}>
                <div className="row-gap" style={{ gap: 10 }}>
                  <span
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: "50%",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      fontWeight: 600,
                      flexShrink: 0,
                      backgroundColor: isDark
                        ? "rgba(96, 205, 255, 0.16)"
                        : "rgba(0, 103, 192, 0.12)",
                      color: tokens.colorBrandForeground1,
                    }}
                  >
                    {s.step}
                  </span>
                  <Text weight="semibold" size={300}>
                    {s.title}
                  </Text>
                </div>

                <Text
                  size={200}
                  style={{
                    color: tokens.colorNeutralForeground2,
                    lineHeight: 1.5,
                  }}
                >
                  {s.body}
                </Text>

                {s.imageSrc && (
                  <div
                    style={{
                      maxWidth: s.imageMaxWidth ?? "100%",
                      borderRadius: 6,
                      border: `1px solid ${tokens.colorNeutralStroke1}`,
                      overflow: "hidden",
                    }}
                  >
                    <button
                      type="button"
                      className="browser-shot-btn"
                      onClick={() =>
                        setLightbox({
                          src: s.imageSrc!,
                          title: `Шаг ${s.step}. ${s.title}`,
                        })
                      }
                    >
                      <img
                        src={s.imageSrc}
                        alt={s.imageAlt ?? s.title}
                        className="browser-shot-img"
                      />
                      <span className="browser-shot-badge">
                        <ZoomInRegular style={{ fontSize: 13 }} />
                        Увеличить
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>

        {guideTab === "zeroomega" && (
          <Text
            size={200}
            style={{ color: tokens.colorNeutralForeground3, paddingLeft: 2 }}
          >
            Альтернативный минималистичный вариант:{" "}
            <Link
              inline
              onClick={() => void openUrl(CHROME_PROXY_TOGGLE_URL)}
            >
              Proxy Toggle (Chrome Web Store)
            </Link>
          </Text>
        )}
        </div>
      </div>

      {/* Collapsible Expander: Proxy settings for Telegram, Spotify, Steam, etc. */}
      <Card
        className="win11-card win11-card-compact"
        style={rowSurface}
      >
        <button
          type="button"
          className="win11-expander-trigger"
          style={{ minHeight: 52 }}
          aria-expanded={programsOpen}
          onClick={() => setProgramsOpen((v) => !v)}
        >
          <div className="row-gap" style={{ gap: 12, minWidth: 0 }}>
            <PlugConnectedRegular
              style={{
                fontSize: 18,
                color: tokens.colorNeutralForeground2,
                flexShrink: 0,
              }}
            />
            <div className="col-gap" style={{ gap: 1 }}>
              <Text weight="semibold" size={300}>
                Данные для других программ (без логина и пароля)
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                SOCKS5: 127.0.0.1:{socksPort} • HTTP: 127.0.0.1:{httpPort}
              </Text>
            </div>
          </div>
          <span className="expander-chevron" data-open={programsOpen}>
            <ChevronDownRegular />
          </span>
        </button>

        <SmoothCollapse open={programsOpen}>
          <div
            className="col-gap"
            style={{
              gap: 10,
              paddingTop: 10,
              paddingBottom: 8,
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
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

            <Text
              size={200}
              style={{
                color: tokens.colorNeutralForeground3,
                lineHeight: 1.4,
              }}
            >
              Telegram: Настройки → Продвинутые → Тип соединения →{" "}
              <b>SOCKS5</b> или{" "}
              <Link
                inline
                onClick={() =>
                  void openUrl(`https://t.me/socks?server=127.0.0.1&port=${socksPort}`)
                }
              >
                добавить в 1 клик
              </Link>
              .
            </Text>
          </div>
        </SmoothCollapse>
      </Card>

      <ImageLightbox
        open={Boolean(lightbox)}
        src={lightbox?.src ?? ""}
        alt={lightbox?.title ?? ""}
        title={lightbox?.title ?? ""}
        isDark={isDark}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
};
