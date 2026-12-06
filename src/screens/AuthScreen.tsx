import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  Input,
  MessageBar,
  MessageBarBody,
  Spinner,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  ClipboardPasteRegular,
  KeyRegular,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";

interface AuthScreenProps {
  onImport: (url: string) => Promise<void>;
  initialUrl?: string | null;
  autoSubmit?: boolean;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onImport,
  initialUrl,
  autoSubmit = false,
}) => {
  const [url, setUrl] = useState(initialUrl ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);

  const runImport = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      await onImport(trimmed);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setUrl(initialUrl);
      if (autoSubmit && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        void runImport(initialUrl);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialUrl, autoSubmit]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runImport(url);
  };

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip && clip.trim()) {
        setUrl(clip.trim());
        setError(null);
      }
    } catch {
      // Clipboard access denied or unavailable
    }
  };

  return (
    <div
      className="page-enter"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100vh",
        padding: 24,
        boxSizing: "border-box",
      }}
    >
      <Card
        style={{
          width: "100%",
          maxWidth: 460,
          padding: 30,
          borderRadius: 20,
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow16,
        }}
      >
        <div className="col-gap" style={{ gap: 18 }}>
          <div className="row-gap" style={{ gap: 14 }}>
            <div
              className="nav-brand-badge"
              style={{
                width: 46,
                height: 46,
                borderRadius: 14,
                backgroundColor: tokens.colorBrandBackground2,
                color: tokens.colorBrandForeground1,
              }}
            >
              <ShieldCheckmarkRegular style={{ fontSize: 26 }} />
            </div>
            <div>
              <Title2 block>SA05 для Windows</Title2>
              <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
                Xray-клиент по подписке
              </Text>
            </div>
          </div>

          <Text
            size={300}
            style={{ color: tokens.colorNeutralForeground2, lineHeight: 1.45 }}
          >
            Вставьте HTTPS-ссылку на подписку с JSON-конфигами Xray или ссылку
            вида <code>sa05://add/...</code>.
          </Text>

          {error && (
            <MessageBar intent="error" style={{ borderRadius: 12 }}>
              <MessageBarBody>{error}</MessageBarBody>
            </MessageBar>
          )}

          <form onSubmit={handleSubmit} className="col-gap" style={{ gap: 12 }}>
            <Input
              contentBefore={<KeyRegular />}
              contentAfter={
                <Button
                  appearance="subtle"
                  size="small"
                  type="button"
                  icon={<ClipboardPasteRegular />}
                  disabled={loading}
                  onClick={handlePaste}
                  title="Вставить из буфера обмена"
                >
                  Вставить
                </Button>
              }
              placeholder="https://... или sa05://add/..."
              value={url}
              onChange={(_, data) => setUrl(data.value)}
              disabled={loading}
              size="large"
              style={{ borderRadius: 10 }}
            />
            <Button
              appearance="primary"
              type="submit"
              size="large"
              disabled={loading || !url.trim()}
              icon={loading ? <Spinner size="tiny" /> : undefined}
              style={{ borderRadius: 9999, height: 42 }}
            >
              {loading ? "Проверка подписки..." : "Подключить подписку"}
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
};
