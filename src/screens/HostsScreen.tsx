import React, { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import { GlobeRegular, PlayRegular } from "@fluentui/react-icons";
import { EmojiText } from "../components/EmojiText";
import { XrayHost } from "../types";

interface HostsScreenProps {
  onListHosts: () => Promise<XrayHost[]>;
  onPingHost: (host: XrayHost) => Promise<number>;
}

interface PingState {
  loading?: boolean;
  ms?: number;
  error?: string;
}

export const HostsScreen: React.FC<HostsScreenProps> = ({
  onListHosts,
  onPingHost,
}) => {
  const [hosts, setHosts] = useState<XrayHost[]>([]);
  const [pings, setPings] = useState<Record<string, PingState>>({});

  useEffect(() => {
    void onListHosts().then(setHosts);
  }, [onListHosts]);

  const pingOne = async (host: XrayHost) => {
    setPings((prev) => ({ ...prev, [host.id]: { loading: true } }));
    try {
      const ms = await onPingHost(host);
      setPings((prev) => ({ ...prev, [host.id]: { ms } }));
    } catch (err) {
      setPings((prev) => ({
        ...prev,
        [host.id]: { error: String(err) },
      }));
    }
  };

  return (
    <div className="col-gap" style={{ gap: 16 }}>
      <div style={{ paddingLeft: 2 }}>
        <Title2 block>Хосты (Пинг)</Title2>
        <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
          Реальный HTTPS-пинг через временный процесс Xray для каждого outbound
        </Text>
      </div>

      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        {hosts.length === 0 ? (
          <Text style={{ color: tokens.colorNeutralForeground3 }}>
            В активном профиле не найдено удалённых хостов.
          </Text>
        ) : (
          <div className="col-gap" style={{ gap: 8 }}>
            {hosts.map((host) => {
              const st = pings[host.id];
              return (
                <div
                  key={host.id}
                  className="list-row"
                  style={{
                    backgroundColor: tokens.colorNeutralBackground2,
                    border: `1px solid ${tokens.colorNeutralStroke2}`,
                  }}
                >
                  <div className="row-gap">
                    <GlobeRegular
                      style={{
                        fontSize: 18,
                        color: tokens.colorNeutralForeground2,
                      }}
                    />
                    <div>
                      <Text weight="semibold" block>
                        <EmojiText text={host.tag} /> (
                        {host.protocol.toUpperCase()})
                      </Text>
                      <Text
                        size={200}
                        style={{ color: tokens.colorNeutralForeground3 }}
                      >
                        {host.address}:{host.port}
                      </Text>
                    </div>
                  </div>

                  <div className="row-gap">
                    {st?.loading && <Spinner size="tiny" />}
                    {st?.ms !== undefined && (
                      <Badge
                        appearance="tint"
                        color={st.ms > 350 ? "warning" : "success"}
                        style={{ borderRadius: 9999, paddingInline: 10 }}
                      >
                        {st.ms} мс
                      </Badge>
                    )}
                    {st?.error && (
                      <Badge
                        appearance="tint"
                        color="danger"
                        style={{ borderRadius: 9999, paddingInline: 10 }}
                      >
                        {st.error}
                      </Badge>
                    )}
                    <Button
                      appearance="subtle"
                      size="small"
                      icon={<PlayRegular />}
                      disabled={st?.loading}
                      onClick={() => void pingOne(host)}
                      style={{ borderRadius: 9999, paddingInline: 12 }}
                    >
                      Пинг
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
};
