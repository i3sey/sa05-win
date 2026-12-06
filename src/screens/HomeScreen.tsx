import React, { useState } from "react";
import {
  Badge,
  Button,
  Card,
  Dropdown,
  MessageBar,
  MessageBarBody,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  Text,
  Title2,
  Title3,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowSyncRegular,
  PlugConnectedRegular,
  PlugDisconnectedRegular,
  PowerRegular,
} from "@fluentui/react-icons";
import {
  PersistedAppState,
  VpnMode,
  VpnRuntimeStatus,
} from "../types";

interface HomeScreenProps {
  appState: PersistedAppState;
  vpnStatus: VpnRuntimeStatus;
  onToggleVpn: () => Promise<void>;
  onSelectProfile: (profileId: string) => Promise<void>;
  onRefreshSub: () => Promise<void>;
  onChangeMode: (mode: VpnMode) => Promise<void>;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  appState,
  vpnStatus,
  onToggleVpn,
  onSelectProfile,
  onRefreshSub,
  onChangeMode,
}) => {
  const [busyVpn, setBusyVpn] = useState(false);
  const [busySub, setBusySub] = useState(false);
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

  const statusBadge = () => {
    switch (vpnStatus.status) {
      case "connected":
        return (
          <Badge appearance="filled" color="success" icon={<PlugConnectedRegular />}>
            Подключён
          </Badge>
        );
      case "connecting":
        return (
          <Badge appearance="tint" color="informative">
            Подключение...
          </Badge>
        );
      case "disconnecting":
        return (
          <Badge appearance="tint" color="warning">
            Отключение...
          </Badge>
        );
      case "error":
        return (
          <Badge appearance="filled" color="danger">
            Ошибка
          </Badge>
        );
      default:
        return (
          <Badge appearance="outline" color="subtle" icon={<PlugDisconnectedRegular />}>
            Отключён
          </Badge>
        );
    }
  };

  const updatedText = subscription.updatedAt
    ? new Date(subscription.updatedAt * 1000).toLocaleString("ru-RU")
    : "—";

  return (
    <div className="col-gap" style={{ gap: 14 }}>
      <Title2>Главная</Title2>

      {(error || vpnStatus.errorMessage) && (
        <MessageBar intent="error">
          <MessageBarBody>{error ?? vpnStatus.errorMessage}</MessageBarBody>
        </MessageBar>
      )}

      {/* Hero Connection Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        <div className="row-between">
          <div className="col-gap" style={{ gap: 6 }}>
            <div className="row-gap">
              <Title3>{subscription.title || "Подписка SA05"}</Title3>
              {statusBadge()}
            </div>
            <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
              {isConnected && vpnStatus.runningProfileRemarks
                ? `Активный профиль: ${vpnStatus.runningProfileRemarks}`
                : activeProfile
                  ? `Выбран профиль: ${activeProfile.remarks}`
                  : "Профиль не выбран"}
            </Text>
          </div>

          <Button
            appearance={isConnected ? "secondary" : "primary"}
            size="large"
            disabled={isTransitioning || !activeProfile}
            onClick={handleToggle}
            icon={
              isTransitioning ? <Spinner size="tiny" /> : <PowerRegular />
            }
            style={{ minWidth: 156 }}
          >
            {isConnected ? "Отключить" : "Подключить"}
          </Button>
        </div>
      </Card>

      {/* Profile Selector Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between">
            <Text weight="semibold">Сервер / Профиль</Text>
            <Button
              appearance="subtle"
              icon={busySub ? <Spinner size="tiny" /> : <ArrowSyncRegular />}
              disabled={busySub}
              onClick={handleRefresh}
            >
              Обновить подписку
            </Button>
          </div>

          <Dropdown
            value={activeProfile?.remarks ?? ""}
            selectedOptions={activeProfile ? [activeProfile.id] : []}
            onOptionSelect={(_, data) => {
              if (data.optionValue) {
                void onSelectProfile(data.optionValue);
              }
            }}
            style={{ width: "100%" }}
          >
            {subscription.profiles.map((p) => (
              <Option key={p.id} value={p.id}>
                {p.remarks}
              </Option>
            ))}
          </Dropdown>

          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Профилей: {subscription.profiles.length} • Обновлено: {updatedText}
          </Text>
        </div>
      </Card>

      {/* VPN Mode Card */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        <div className="col-gap" style={{ gap: 8 }}>
          <Text weight="semibold">Режим работы на Windows</Text>
          <RadioGroup
            value={settings.vpnMode}
            onChange={(_, data) =>
              void onChangeMode(data.value as VpnMode)
            }
          >
            <Radio
              value="tun"
              label="TUN (Wintun) — системный VPN для всего трафика (нужны права администратора)"
            />
            <Radio
              value="system_proxy"
              label="Системный прокси — без прав администратора, через настройки прокси Windows"
            />
          </RadioGroup>
        </div>
      </Card>
    </div>
  );
};
