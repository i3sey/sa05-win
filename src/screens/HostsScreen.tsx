import React, { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowSortRegular,
  DismissRegular,
  GlobeRegular,
  PlayRegular,
  PulseRegular,
} from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { EmojiText } from "../components/EmojiText";
import { HostPingResult, XrayHost } from "../types";

interface HostsScreenProps {
  onListHosts: () => Promise<XrayHost[]>;
  onPingHost: (host: XrayHost) => Promise<number>;
  onPingAllHosts: () => Promise<HostPingResult[]>;
  onCancelPing: () => Promise<void>;
}

interface PingState {
  loading?: boolean;
  ms?: number;
  error?: string;
}

export const HostsScreen: React.FC<HostsScreenProps> = ({
  onListHosts,
  onPingHost,
  onPingAllHosts,
  onCancelPing,
}) => {
  const [hosts, setHosts] = useState<XrayHost[]>([]);
  const [pings, setPings] = useState<Record<string, PingState>>({});
  const [batchRunning, setBatchRunning] = useState(false);
  const [sortByPing, setSortByPing] = useState(false);

  useEffect(() => {
    void onListHosts().then(setHosts);
  }, [onListHosts]);

  useEffect(() => {
    const unlistenPromise = listen<HostPingResult>(
      "ping://host-result",
      (event) => {
        const res = event.payload;
        setPings((prev) => ({
          ...prev,
          [res.hostId]:
            res.delayMs !== null
              ? { ms: res.delayMs }
              : { error: res.error ?? "Ошибка" },
        }));
      }
    );
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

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

  const handlePingAll = async () => {
    if (hosts.length === 0) return;
    setBatchRunning(true);
    setPings(
      Object.fromEntries(hosts.map((h) => [h.id, { loading: true }]))
    );
    try {
      const results = await onPingAllHosts();
      setPings((prev) => {
        const next = { ...prev };
        for (const r of results) {
          next[r.hostId] =
            r.delayMs !== null
              ? { ms: r.delayMs }
              : { error: r.error ?? "Ошибка" };
        }
        return next;
      });
    } finally {
      setBatchRunning(false);
    }
  };

  const handleCancel = async () => {
    await onCancelPing();
    setBatchRunning(false);
  };

  const displayedHosts = useMemo(() => {
    if (!sortByPing) return hosts;
    return [...hosts].sort((a, b) => {
      const pa = pings[a.id]?.ms;
      const pb = pings[b.id]?.ms;
      if (pa !== undefined && pb !== undefined) return pa - pb;
      if (pa !== undefined) return -1;
      if (pb !== undefined) return 1;
      return 0;
    });
  }, [hosts, pings, sortByPing]);

  return (
    <div className="col-gap" style={{ gap: 16 }}>
      <div className="row-between" style={{ paddingLeft: 2, flexWrap: "wrap", gap: 10 }}>
        <div>
          <Title2 block>Хосты (Пинг)</Title2>
          <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
            Реальный HTTPS-пинг через временный процесс Xray для каждого outbound
          </Text>
        </div>

        <div className="row-gap" style={{ gap: 8 }}>
          <Button
            appearance={sortByPing ? "primary" : "secondary"}
            size="small"
            icon={<ArrowSortRegular />}
            disabled={hosts.length === 0}
            onClick={() => setSortByPing((v) => !v)}
          >
            По пингу
          </Button>
          {batchRunning ? (
            <Button
              appearance="secondary"
              size="small"
              icon={<DismissRegular />}
              onClick={() => void handleCancel()}
            >
              Стоп
            </Button>
          ) : (
            <Button
              appearance="primary"
              size="small"
              icon={<PulseRegular />}
              disabled={hosts.length === 0}
              onClick={() => void handlePingAll()}
            >
              Пингануть все
            </Button>
          )}
        </div>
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
            {displayedHosts.map((host, idx) => {
              const st = pings[host.id];
              return (
                <div
                  key={host.id}
                  className="list-row list-row-enter"
                  style={{
                    ["--stagger-i" as string]: idx,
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
                        className="pop-in"
                        style={{ borderRadius: 9999, paddingInline: 10 }}
                      >
                        {st.ms} мс
                      </Badge>
                    )}
                    {st?.error && (
                      <Badge
                        appearance="tint"
                        color="danger"
                        className="pop-in"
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
