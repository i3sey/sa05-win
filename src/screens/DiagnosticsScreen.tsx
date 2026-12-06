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
  CheckmarkCircleFilled,
  DismissCircleFilled,
  OpenRegular,
  PulseRegular,
} from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  DiagnosticsReport,
  DiagnosticTargetResult,
} from "../types";

interface DiagnosticsScreenProps {
  onRunDiagnostics: () => Promise<DiagnosticsReport>;
}

export const DiagnosticsScreen: React.FC<DiagnosticsScreenProps> = ({
  onRunDiagnostics,
}) => {
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<DiagnosticTargetResult[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [viaVpn, setViaVpn] = useState<boolean>(false);

  useEffect(() => {
    const unlistenPromise = listen<DiagnosticTargetResult[]>(
      "diagnostics://progress",
      (event) => {
        setItems(event.payload);
      }
    );
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  const handleStart = async () => {
    setRunning(true);
    setSummary(null);
    try {
      const report = await onRunDiagnostics();
      setItems(report.results);
      setSummary(report.summary);
      setViaVpn(report.viaVpn);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="col-gap" style={{ gap: 14 }}>
      <div className="row-between">
        <div>
          <Title2 block>Диагностика</Title2>
          <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
            Последовательная HTTPS-проверка доступности сайтов
          </Text>
        </div>
        <Button
          appearance="primary"
          icon={running ? <Spinner size="tiny" /> : <PulseRegular />}
          disabled={running}
          onClick={handleStart}
        >
          {running ? "Проверка..." : "Запустить проверку"}
        </Button>
      </div>

      {summary && (
        <MessageBar intent="info">
          <MessageBarBody>
            {viaVpn ? "[Через VPN] " : "[Напрямую] "}
            {summary}
          </MessageBarBody>
        </MessageBar>
      )}

      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
        }}
      >
        {items.length === 0 ? (
          <Text style={{ color: tokens.colorNeutralForeground3 }}>
            Нажмите «Запустить проверку», чтобы проверить Google, Ya.ru,
            Discord, BBC, Signal, YouTube и Telegram.
          </Text>
        ) : (
          <div className="col-gap" style={{ gap: 6 }}>
            {items.map((item) => (
              <div
                key={item.id}
                className="list-row"
                style={{
                  backgroundColor: tokens.colorNeutralBackground2,
                }}
              >
                <div className="row-gap">
                  {item.status === "running" && <Spinner size="tiny" />}
                  {item.status === "success" && (
                    <CheckmarkCircleFilled
                      style={{ color: tokens.colorPaletteGreenForeground1 }}
                    />
                  )}
                  {(item.status === "failed" ||
                    item.status === "inconclusive") && (
                    <DismissCircleFilled
                      style={{ color: tokens.colorPaletteRedForeground1 }}
                    />
                  )}
                  <div>
                    <Text weight="semibold" block>
                      {item.label}
                    </Text>
                    <Text
                      size={200}
                      style={{ color: tokens.colorNeutralForeground3 }}
                    >
                      {item.error
                        ? item.error
                        : item.statusCode
                          ? `HTTP ${item.statusCode}`
                          : item.url}
                    </Text>
                  </div>
                </div>

                <div className="row-gap">
                  {item.delayMs !== null && (
                    <Badge appearance="tint" color="informative">
                      {item.delayMs} мс
                    </Badge>
                  )}
                  <Button
                    appearance="subtle"
                    size="small"
                    icon={<OpenRegular />}
                    onClick={() => void openUrl(item.url)}
                  >
                    Открыть
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
