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
  PersistedAppState,
  ProcessItem,
  ThemePreference,
} from "../types";

interface SettingsScreenProps {
  appState: PersistedAppState;
  onUpdateSettings: (settings: AppSettings) => Promise<void>;
  onImportSub: (url: string) => Promise<void>;
  onLogoutSub: () => Promise<void>;
  onGetProcesses: () => Promise<ProcessItem[]>;
  onCheckUpdates: () => Promise<AppRelease>;
  onInstallUpdate: (assetUrl: string, assetName: string) => Promise<void>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  appState,
  onUpdateSettings,
  onImportSub,
  onLogoutSub,
  onGetProcesses,
  onCheckUpdates,
  onInstallUpdate,
}) => {
  const { settings, subscription } = appState;
  const [subUrl, setSubUrl] = useState(subscription.url);
  const [subBusy, setSubBusy] = useState(false);
  const [subMsg, setSubMsg] = useState<string | null>(null);

  const [manualExe, setManualExe] = useState("");
  const [procFilter, setProcFilter] = useState("");
  const [processes, setProcesses] = useState<ProcessItem[]>([]);

  const [checkingUpd, setCheckingUpd] = useState(false);
  const [installingUpd, setInstallingUpd] = useState(false);
  const [release, setRelease] = useState<AppRelease | null>(null);
  const [updError, setUpdError] = useState<string | null>(null);

  useEffect(() => {
    void onGetProcesses().then(setProcesses);
  }, [onGetProcesses]);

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

  const themeLabels: Record<ThemePreference, string> = {
    system: "Как в системе (Windows 11)",
    dark: "Тёмная",
    light: "Светлая",
  };

  return (
    <div className="col-gap" style={{ gap: 14 }}>
      <Title2>Настройки</Title2>

      {/* Subscription Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        <div className="col-gap" style={{ gap: 10 }}>
          <Text weight="semibold">Подписка</Text>
          {subMsg && (
            <MessageBar intent="info">
              <MessageBarBody>{subMsg}</MessageBarBody>
            </MessageBar>
          )}
          <div className="row-gap">
            <Input
              value={subUrl}
              onChange={(_, d) => setSubUrl(d.value)}
              style={{ flex: 1 }}
            />
            <Button
              appearance="primary"
              disabled={subBusy}
              onClick={handleSaveSub}
            >
              Применить
            </Button>
            <Button
              appearance="subtle"
              icon={<SignOutRegular />}
              onClick={() => void onLogoutSub()}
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
        }}
      >
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between">
            <div>
              <Text weight="semibold" block>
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
            >
              Обновить список
            </Button>
          </div>

          {settings.excludedProcesses.length > 0 && (
            <div className="row-gap" style={{ flexWrap: "wrap" }}>
              {settings.excludedProcesses.map((exe) => (
                <Badge
                  key={exe}
                  appearance="tint"
                  color="brand"
                  style={{ cursor: "pointer", padding: "4px 8px" }}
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
              style={{ flex: 1 }}
            />
            <Button onClick={addManualExe} disabled={!manualExe.trim()}>
              Добавить
            </Button>
          </div>

          <Input
            contentBefore={<SearchRegular />}
            placeholder="Поиск среди запущенных процессов..."
            value={procFilter}
            onChange={(_, d) => setProcFilter(d.value)}
          />

          <div
            className="col-gap"
            style={{ maxHeight: 190, overflowY: "auto", gap: 4 }}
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
        }}
      >
        <div className="col-gap" style={{ gap: 12 }}>
          <Text weight="semibold">Поведение и оформление Windows 11</Text>

          <div className="row-between">
            <Text>Сворачивать в системный трей при закрытии окна</Text>
            <Switch
              checked={settings.minimizeToTray}
              onChange={(_, d) =>
                void onUpdateSettings({ ...settings, minimizeToTray: d.checked })
              }
            />
          </div>

          <div className="row-between">
            <Text>Тема оформления (Mica)</Text>
            <Dropdown
              value={themeLabels[settings.theme]}
              selectedOptions={[settings.theme]}
              onOptionSelect={(_, d) => {
                if (d.optionValue) {
                  void onUpdateSettings({
                    ...settings,
                    theme: d.optionValue as ThemePreference,
                  });
                }
              }}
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
        }}
      >
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between">
            <div>
              <Text weight="semibold" block>
                Обновления (GitHub Releases)
              </Text>
              <Text
                size={200}
                style={{ color: tokens.colorNeutralForeground3 }}
              >
                Репозиторий: {settings.updateRepo}
              </Text>
            </div>
            <Button
              appearance="secondary"
              disabled={checkingUpd}
              icon={checkingUpd ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
              onClick={handleCheckUpdate}
            >
              Проверить обновления
            </Button>
          </div>

          {updError && (
            <MessageBar intent="error">
              <MessageBarBody>{updError}</MessageBarBody>
            </MessageBar>
          )}

          {release && (
            <div className="col-gap" style={{ gap: 8 }}>
              <Text>
                Последний релиз: <b>{release.name}</b> ({release.versionName}){" "}
                {release.isNewer ? "— доступно обновление" : "— у вас актуальная версия"}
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
