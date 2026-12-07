import React, { useCallback, useEffect, useState } from "react";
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
  ArrowSyncRegular,
  CheckmarkCircleFilled,
  CheckmarkRegular,
  CopyRegular,
  DeleteRegular,
  DismissCircleFilled,
  OpenRegular,
  PulseRegular,
} from "@fluentui/react-icons";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  DiagnosticsReport,
  DiagnosticTargetResult,
  LogEntry,
} from "../types";

interface DiagnosticsScreenProps {
  onRunDiagnostics: () => Promise<DiagnosticsReport>;
  onGetLogs: () => Promise<LogEntry[]>;
  onClearLogs: () => Promise<void>;
  onBuildSupportReport: () => Promise<string>;
}

export const DiagnosticsScreen: React.FC<DiagnosticsScreenProps> = ({
  onRunDiagnostics,
  onGetLogs,
  onClearLogs,
  onBuildSupportReport,
}) => {
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<DiagnosticTargetResult[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [viaVpn, setViaVpn] = useState<boolean>(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [copiedReport, setCopiedReport] = useState(false);

  const refreshLogs = useCallback(async () => {
    try {
      setLogs(await onGetLogs());
    } catch {
      // ignore log fetch failures
    }
  }, [onGetLogs]);

  useEffect(() => {
    void refreshLogs();
    const id = window.setInterval(() => {
      void refreshLogs();
    }, 3000);
    return () => window.clearInterval(id);
  }, [refreshLogs]);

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
    <div className="col-gap" style={{ gap: 16 }}>
      <div className="row-between" style={{ paddingLeft: 2 }}>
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
          style={{ borderRadius: 9999, paddingInline: 18, height: 38 }}
        >
          {running ? "Проверка..." : "Запустить проверку"}
        </Button>
      </div>

      {summary && (
        <MessageBar intent="info" style={{ borderRadius: 12 }}>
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
          boxShadow: tokens.shadow2,
        }}
      >
        {items.length === 0 ? (
          <Text style={{ color: tokens.colorNeutralForeground3 }}>
            Нажмите «Запустить проверку», чтобы проверить Google, Ya.ru,
            Discord, BBC, Signal, YouTube и Telegram.
          </Text>
        ) : (
          <div className="col-gap" style={{ gap: 8 }}>
            {items.map((item, idx) => (
              <div
                key={item.id}
                className="list-row list-row-enter"
                style={{
                  ["--stagger-i" as string]: idx,
                  backgroundColor: tokens.colorNeutralBackground2,
                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                }}
              >
                <div className="row-gap">
                  {item.status === "running" && <Spinner size="tiny" />}
                  {item.status === "success" && (
                    <CheckmarkCircleFilled
                      className="pop-in"
                      style={{
                        fontSize: 18,
                        color: tokens.colorPaletteGreenForeground1,
                      }}
                    />
                  )}
                  {(item.status === "failed" ||
                    item.status === "inconclusive") && (
                    <DismissCircleFilled
                      className="pop-in"
                      style={{
                        fontSize: 18,
                        color: tokens.colorPaletteRedForeground1,
                      }}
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
                    <Badge
                      appearance="tint"
                      color="informative"
                      className="pop-in"
                      style={{ borderRadius: 9999, paddingInline: 10 }}
                    >
                      {item.delayMs} мс
                    </Badge>
                  )}
                  <Button
                    appearance="subtle"
                    size="small"
                    icon={<OpenRegular />}
                    onClick={() => void openUrl(item.url)}
                    style={{ borderRadius: 9999 }}
                  >
                    Открыть
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Live Core Logs & Support Report */}
      <Card
        className="win11-card"
        style={{
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow2,
        }}
      >
        <div className="col-gap" style={{ gap: 10 }}>
          <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
            <div>
              <Text weight="semibold" size={400} block>
                Логи ядра Xray / TUN
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Секретные ключи и UUID маскируются автоматически
              </Text>
            </div>
            <div className="row-gap" style={{ gap: 8 }}>
              <Button
                appearance="secondary"
                size="small"
                icon={copiedReport ? <CheckmarkRegular /> : <CopyRegular />}
                onClick={async () => {
                  const text = await onBuildSupportReport();
                  await navigator.clipboard.writeText(text);
                  setCopiedReport(true);
                  window.setTimeout(() => setCopiedReport(false), 2000);
                }}
              >
                {copiedReport ? "Скопировано" : "Отчёт для поддержки"}
              </Button>
              <Button
                appearance="subtle"
                size="small"
                icon={<ArrowSyncRegular />}
                onClick={() => void refreshLogs()}
              >
                Обновить
              </Button>
              <Button
                appearance="subtle"
                size="small"
                icon={<DeleteRegular />}
                disabled={logs.length === 0}
                onClick={async () => {
                  await onClearLogs();
                  setLogs([]);
                }}
              >
                Очистить
              </Button>
            </div>
          </div>

          <div
            style={{
              maxHeight: 220,
              overflowY: "auto",
              padding: "8px 10px",
              borderRadius: 6,
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
              fontFamily: "Consolas, 'Cascadia Mono', monospace",
              fontSize: 12,
              lineHeight: 1.45,
              userSelect: "text",
            }}
          >
            {logs.length === 0 ? (
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Логов пока нет. Запустите ядро, чтобы увидеть события и ошибки.
              </Text>
            ) : (
              logs.map((entry, idx) => (
                <div key={`${entry.timestamp}-${idx}`} style={{ wordBreak: "break-word" }}>
                  <span style={{ color: tokens.colorNeutralForeground3 }}>
                    {new Date(entry.timestamp).toLocaleTimeString("ru-RU")}{" "}
                    [{entry.source}]
                  </span>{" "}
                  <span>{entry.line}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </Card>
    </div>
  );
};
