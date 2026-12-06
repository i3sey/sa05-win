import React, { useState } from "react";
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
import { KeyRegular, ShieldCheckmarkRegular } from "@fluentui/react-icons";

interface AuthScreenProps {
  onImport: (url: string) => Promise<void>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onImport }) => {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await onImport(url.trim());
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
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
          padding: 28,
          borderRadius: 12,
          backgroundColor: tokens.colorNeutralBackground1,
          border: `1px solid ${tokens.colorNeutralStroke2}`,
          boxShadow: tokens.shadow16,
        }}
      >
        <div className="col-gap" style={{ gap: 16 }}>
          <div className="row-gap">
            <ShieldCheckmarkRegular
              style={{ fontSize: 32, color: tokens.colorBrandForeground1 }}
            />
            <div>
              <Title2 block>SA05 для Windows</Title2>
              <Text size={300} style={{ color: tokens.colorNeutralForeground3 }}>
                Xray-клиент по подписке
              </Text>
            </div>
          </div>

          <Text size={300} style={{ color: tokens.colorNeutralForeground2 }}>
            Вставьте HTTPS-ссылку на подписку с JSON-конфигами Xray или ссылку
            вида <code>sa05://add/...</code>.
          </Text>

          {error && (
            <MessageBar intent="error">
              <MessageBarBody>{error}</MessageBarBody>
            </MessageBar>
          )}

          <form onSubmit={handleSubmit} className="col-gap" style={{ gap: 12 }}>
            <Input
              contentBefore={<KeyRegular />}
              placeholder="https://... или sa05://add/..."
              value={url}
              onChange={(_, data) => setUrl(data.value)}
              disabled={loading}
              size="large"
            />
            <Button
              appearance="primary"
              type="submit"
              size="large"
              disabled={loading || !url.trim()}
              icon={loading ? <Spinner size="tiny" /> : undefined}
            >
              {loading ? "Проверка подписки..." : "Подключить подписку"}
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
};
