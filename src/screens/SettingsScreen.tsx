import React, { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dropdown,
  Input,
  MessageBar,
  MessageBarBody,
  Option,
  Spinner,
  Switch,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowDownloadRegular,
  ArrowSyncRegular,
  DeleteRegular,
  SearchRegular,
  SignOutRegular,
} from "@fluentui/react-icons";
import {
  AppRelease,
  AppSettings,
  AutoStartMode,
  AutoStartStatus,
  PersistedAppState,
  ProcessItem,
  ThemePreference,
} from "../types";
import {
  formatBytes,
  formatDaysRu,
  parseSubscriptionUserInfo,
} from "../utils/text";

interface SettingsScreenProps {
  appState: PersistedAppState;
  micaActive?: boolean;
  initialRelease?: AppRelease | null;
  onUpdateSettings: (settings: AppSettings) => Promise<void>;
  onGetAutoStartStatus: () => Promise<AutoStartStatus>;
  onImportSub: (url: string) => Promise<void>;
  onLogoutSub: () => Promise<void>;
  onGetProcesses: () => Promise<ProcessItem[]>;
  onCheckUpdates: () => Promise<AppRelease>;
  onInstallUpdate: (assetUrl: string, assetName: string) => Promise<void>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  appState,
  micaActive = true,
  initialRelease = null,
  onUpdateSettings,
  onGetAutoStartStatus,
  onImportSub,
  onLogoutSub,
  onGetProcesses,
  onCheckUpdates,
  onInstallUpdate,
}) => {
  const { settings, subscription, lastUpdateCheckAt } = appState;
  const [subUrl, setSubUrl] = useState(subscription.url);
  const [subBusy, setSubBusy] = useState(false);
  const [subMsg, setSubMsg] = useState<string | null>(null);

  const [manualExe, setManualExe] = useState("");
  const [procFilter, setProcFilter] = useState("");
  const [processes, setProcesses] = useState<ProcessItem[]>([]);

  const [autoStartStatus, setAutoStartStatus] =
    useState<AutoStartStatus | null>(null);
  const [behaviorError, setBehaviorError] = useState<string | null>(null);

  const [checkingUpd, setCheckingUpd] = useState(false);
  const [installingUpd, setInstallingUpd] = useState(false);
  const [release, setRelease] = useState<AppRelease | null>(initialRelease);
  const [updError, setUpdError] = useState<string | null>(null);

  useEffect(() => {
    if (initialRelease && (!release || initialRelease.tagName !== release.tagName)) {
      setRelease(initialRelease);
    }
  }, [initialRelease, release]);

  useEffect(() => {
    void onGetProcesses().then(setProcesses);
  }, [onGetProcesses]);

  useEffect(() => {
    void onGetAutoStartStatus()
      .then(setAutoStartStatus)
      .catch(() => setAutoStartStatus(null));
  }, [onGetAutoStartStatus, settings.autoStartMode]);

  const applySettings = async (nextSettings: AppSettings) => {
    setBehaviorError(null);
    try {
      await onUpdateSettings(nextSettings);
      const st = await onGetAutoStartStatus();
      setAutoStartStatus(st);
    } catch (err) {
      setBehaviorError(String(err));
    }
  };

  const filteredProcesses = useMemo(() => {
    const q = procFilter.trim().toLowerCase();
    if (!q) return processes.slice(0, 25);
    return processes
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.exeName.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [processes, procFilter]);

  const toggleExcluded = (exeName: string) => {
    const exists = settings.excludedProcesses.includes(exeName);
    const next = exists
      ? settings.excludedProcesses.filter((e) => e !== exeName)
      : [...settings.excludedProcesses, exeName];
    void onUpdateSettings({ ...settings, excludedProcesses: next });
  };

  const addManualExe = () => {
    const clean = manualExe.trim();
    if (!clean || settings.excludedProcesses.includes(clean)) return;
    void onUpdateSettings({
      ...settings,
      excludedProcesses: [...settings.excludedProcesses, clean],
    });
    setManualExe("");
  };

  const handleSaveSub = async () => {
    setSubBusy(true);
    setSubMsg(null);
    try {
      await onImportSub(subUrl);
      setSubMsg("Подписка обновлена");
    } catch (err) {
      setSubMsg(String(err));
    } finally {
      setSubBusy(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpd(true);
    setUpdError(null);
    try {
      const rel = await onCheckUpdates();
      setRelease(rel);
    } catch (err) {
      setUpdError(String(err));
    } finally {
      setCheckingUpd(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!release) return;
    setInstallingUpd(true);
    setUpdError(null);
    try {
      await onInstallUpdate(release.assetUrl, release.assetName);
    } catch (err) {
      setUpdError(String(err));
    } finally {
      setInstallingUpd(false);
    }
  };

  const autoStartLabels: Record<AutoStartMode, string> = {
    off: "Выключен",
    normal: "Обычный (с окном)",
    minimized: "В свёрнутом режиме (в трее)",
  };

  const autoStartDescriptions: Record<AutoStartMode, string> = {
    off: "Приложение запускается только вручную",
    normal: "Запуск вместе с Windows с открытием главного окна",
    minimized: "Запуск только в системном трее (без окна) при старте Windows",
  };

  const themeLabels: Record<ThemePreference, string> = {
    system: "Как в системе (Windows 11)",
    dark: "Тёмная",
    light: "Светлая",
  };

  const userInfo = useMemo(
    () => parseSubscriptionUserInfo(subscription.userInfo),
    [subscription.userInfo]
  );

  const expireSummary = (() => {
    if (userInfo.isUnlimited) return "Подписка бессрочная";
    if (userInfo.expireAtMs !== null) {
      const dateStr = new Date(userInfo.expireAtMs).toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      if (userInfo.isExpired) return `Подписка истекла ${dateStr}`;
      return `Действует до ${dateStr} (осталось ${formatDaysRu(userInfo.daysLeft ?? 0)})`;
    }
    return "Срок окончания не указан сервером";
  })();

  return (
    <div className="col-gap" style={{ gap: 16 }}>
      <Title2 style={{ paddingLeft: 2 }}>Настройки</Title2>

      {/* Subscription Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 12 }}>
          <Text weight="semibold" size={400}>
            Подписка
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {expireSummary}
            {userInfo.usedBytes !== null && userInfo.totalBytes !== null
              ? ` • Трафик: ${formatBytes(userInfo.usedBytes)} / ${formatBytes(userInfo.totalBytes)}`
              : ""}
          </Text>
          {subMsg && (
            <MessageBar intent="info" style={{ borderRadius: 12 }}>
              <MessageBarBody>{subMsg}</MessageBarBody>
            </MessageBar>
          )}
          <div className="row-gap">
            <Input
              value={subUrl}
              onChange={(_, d) => setSubUrl(d.value)}
              style={{ flex: 1, borderRadius: 10 }}
            />
            <Button
              appearance="primary"
              disabled={subBusy}
              onClick={handleSaveSub}
              style={{ borderRadius: 9999, paddingInline: 16 }}
            >
              Применить
            </Button>
            <Button
              appearance="subtle"
              icon={<SignOutRegular />}
              onClick={() => void onLogoutSub()}
              style={{ borderRadius: 9999 }}
            >
              Выйти
            </Button>
          </div>
        </div>
      </Card>

      {/* App Exclusions Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 12 }}>
          <div className="row-between">
            <div>
              <Text weight="semibold" size={400} block>
                Исключения приложений (Split Tunneling)
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Указанные процессы (.exe) идут напрямую, минуя прокси. Переподключите VPN после изменения.
              </Text>
            </div>
            <Button
              appearance="subtle"
              size="small"
              icon={<ArrowSyncRegular />}
              onClick={() => void onGetProcesses().then(setProcesses)}
              style={{ borderRadius: 9999 }}
            >
              Обновить список
            </Button>
          </div>

          {settings.excludedProcesses.length > 0 && (
            <div className="row-gap" style={{ flexWrap: "wrap", gap: 6 }}>
              {settings.excludedProcesses.map((exe) => (
                <Badge
                  key={exe}
                  appearance="tint"
                  color="brand"
                  className="pop-in"
                  style={{
                    cursor: "pointer",
                    padding: "5px 10px",
                    borderRadius: 9999,
                  }}
                  onClick={() => toggleExcluded(exe)}
                >
                  {exe} <DeleteRegular style={{ marginLeft: 4 }} />
                </Badge>
              ))}
            </div>
          )}

          <div className="row-gap">
            <Input
              placeholder="Добавить процесс (например, steam.exe)"
              value={manualExe}
              onChange={(_, d) => setManualExe(d.value)}
              style={{ flex: 1, borderRadius: 10 }}
            />
            <Button
              onClick={addManualExe}
              disabled={!manualExe.trim()}
              style={{ borderRadius: 9999, paddingInline: 16 }}
            >
              Добавить
            </Button>
          </div>

          <Input
            contentBefore={<SearchRegular />}
            placeholder="Поиск среди запущенных процессов..."
            value={procFilter}
            onChange={(_, d) => setProcFilter(d.value)}
            style={{ borderRadius: 10 }}
          />

          <div
            className="col-gap"
            style={{
              maxHeight: 190,
              overflowY: "auto",
              gap: 4,
              padding: "6px 8px",
              borderRadius: 12,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            {filteredProcesses.map((p) => (
              <Checkbox
                key={p.exeName}
                label={`${p.name} (${p.exeName})`}
                checked={settings.excludedProcesses.includes(p.exeName)}
                onChange={() => toggleExcluded(p.exeName)}
              />
            ))}
          </div>
        </div>
      </Card>

      {/* Appearance & Behavior Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 12 }}>
          <Text weight="semibold" size={400}>
            Поведение и оформление Windows 11
          </Text>

          <div
            className="list-row"
            style={{
              gap: 16,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <Text block>Автозапуск с Windows</Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                {autoStartDescriptions[settings.autoStartMode]}
              </Text>
            </div>
            <Dropdown
              value={autoStartLabels[settings.autoStartMode]}
              selectedOptions={[settings.autoStartMode]}
              onOptionSelect={(_, d) => {
                if (d.optionValue) {
                  const nextMode = d.optionValue as AutoStartMode;
                  void applySettings({
                    ...settings,
                    autoStartMode: nextMode,
                    autoStart: nextMode !== "off",
                  });
                }
              }}
              style={{ minWidth: 240, borderRadius: 10 }}
            >
              <Option value="off">{autoStartLabels.off}</Option>
              <Option value="normal">{autoStartLabels.normal}</Option>
              <Option value="minimized">{autoStartLabels.minimized}</Option>
            </Dropdown>
          </div>

          <div
            className="list-row"
            style={{
              gap: 16,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <Text block>Автоподключение при запуске</Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Сразу запускать VPN (Xray) при старте SA05, чтобы браузер и Discord работали без ручного включения
              </Text>
            </div>
            <Switch
              checked={settings.autoConnect}
              onChange={(_, d) =>
                void applySettings({ ...settings, autoConnect: d.checked })
              }
            />
          </div>

          {behaviorError && (
            <MessageBar intent="error" style={{ borderRadius: 8 }}>
              <MessageBarBody>{behaviorError}</MessageBarBody>
            </MessageBar>
          )}

          {!behaviorError &&
            settings.autoStartMode !== "off" &&
            autoStartStatus?.disabledByWindows && (
              <MessageBar intent="warning" style={{ borderRadius: 8 }}>
                <MessageBarBody>
                  Автозапуск SA05 отключён в Диспетчере задач Windows (вкладка «Автозагрузка»). Выберите нужный режим повторно, чтобы снова активировать его.
                </MessageBarBody>
              </MessageBar>
            )}

          {!behaviorError &&
            settings.autoStartMode !== "off" &&
            settings.tunEnabled && (
              <MessageBar intent="warning" style={{ borderRadius: 8 }}>
                <MessageBarBody>
                  Включён режим TUN — после перезагрузки Windows для запуска TUN требуются права администратора. Для работы браузера и Discord (Drover) без прав администратора используйте режим «Только ядро» или «Системный прокси».
                </MessageBarBody>
              </MessageBar>
            )}

          {!behaviorError &&
            settings.autoStartMode !== "off" &&
            !settings.autoConnect && (
              <MessageBar intent="info" style={{ borderRadius: 8 }}>
                <MessageBarBody>
                  Автозапуск включён, но автоподключение выключено — включите «Автоподключение при запуске», чтобы VPN стартовал сразу после входа в систему.
                </MessageBarBody>
              </MessageBar>
            )}

          <div
            className="list-row"
            style={{
              gap: 16,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <Text>Сворачивать в системный трей при закрытии окна</Text>
            <Switch
              checked={settings.minimizeToTray}
              onChange={(_, d) =>
                void applySettings({ ...settings, minimizeToTray: d.checked })
              }
            />
          </div>

          <div
            className="list-row"
            style={{
              gap: 16,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <Text>{micaActive ? "Тема оформления (Mica)" : "Тема оформления"}</Text>
            <Dropdown
              value={themeLabels[settings.theme]}
              selectedOptions={[settings.theme]}
              onOptionSelect={(_, d) => {
                if (d.optionValue) {
                  void applySettings({
                    ...settings,
                    theme: d.optionValue as ThemePreference,
                  });
                }
              }}
              style={{ minWidth: 240, borderRadius: 10 }}
            >
              <Option value="system">{themeLabels.system}</Option>
              <Option value="dark">{themeLabels.dark}</Option>
              <Option value="light">{themeLabels.light}</Option>
            </Dropdown>
          </div>
        </div>
      </Card>

      {/* Auto-Update Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 12 }}>
          <div className="row-between">
            <div>
              <Text weight="semibold" size={400} block>
                Обновления (GitHub Releases)
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Репозиторий: {settings.updateRepo} • Автопроверка раз в 3 дня
                {lastUpdateCheckAt > 0
                  ? ` • Проверено: ${new Date(
                      lastUpdateCheckAt * 1000
                    ).toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : ""}
              </Text>
            </div>
            <Button
              appearance="secondary"
              disabled={checkingUpd}
              icon={checkingUpd ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
              onClick={handleCheckUpdate}
              style={{ borderRadius: 9999, paddingInline: 16 }}
            >
              Проверить обновления
            </Button>
          </div>

          {updError && (
            <MessageBar intent="error" style={{ borderRadius: 12 }}>
              <MessageBarBody>{updError}</MessageBarBody>
            </MessageBar>
          )}

          {release && (
            <div className="col-gap" style={{ gap: 8 }}>
              <Text>
                Последний релиз: <b>{release.name}</b> ({release.versionName}){" "}
                {release.isNewer
                  ? "— доступно обновление"
                  : "— у вас актуальная версия"}
              </Text>
              {release.isNewer && release.assetUrl && (
                <Button
                  appearance="primary"
                  disabled={installingUpd}
                  icon={
                    installingUpd ? (
                      <Spinner size="tiny" />
                    ) : (
                      <ArrowDownloadRegular />
                    )
                  }
                  onClick={handleInstallUpdate}
                  style={{ borderRadius: 9999 }}
                >
                  Скачать и установить ({release.assetName})
                </Button>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
