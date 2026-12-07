import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { Badge, Card, Text, tokens } from "@fluentui/react-components";
import {
  ArrowRoutingRegular,
  GlobeRegular,
  LaptopRegular,
} from "@fluentui/react-icons";
import { VpnConnectionStatus } from "../types";
import { EmojiText } from "./EmojiText";

interface RouteTopologyGraphProps {
  vpnStatus: VpnConnectionStatus;
  isDark: boolean;
}

interface ComputedPaths {
  width: number;
  height: number;
  main: string[];
  bypass: string;
}

function cubicPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(18, (x2 - x1) * 0.5);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export const RouteTopologyGraph: React.FC<RouteTopologyGraphProps> = ({
  vpnStatus,
  isDark,
}) => {
  const uid = useId().replace(/:/g, "");
  const arrowMainId = `route-arrow-main-${uid}`;
  const arrowBypassId = `route-arrow-bypass-${uid}`;

  const canvasRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<HTMLDivElement>(null);
  const ru1Ref = useRef<HTMLDivElement>(null);
  const ru2Ref = useRef<HTMLDivElement>(null);
  const de1Ref = useRef<HTMLDivElement>(null);
  const de2Ref = useRef<HTMLDivElement>(null);
  const bypassRef = useRef<HTMLDivElement>(null);

  const [paths, setPaths] = useState<ComputedPaths | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const canvas = canvasRef.current;
      const client = clientRef.current;
      const ru1 = ru1Ref.current;
      const ru2 = ru2Ref.current;
      const de1 = de1Ref.current;
      const de2 = de2Ref.current;
      const bypass = bypassRef.current;
      if (!canvas || !client || !ru1 || !ru2 || !de1 || !de2 || !bypass) {
        return;
      }

      const base = canvas.getBoundingClientRect();
      if (base.width <= 0 || base.height <= 0) return;

      const box = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left - base.left,
          right: r.right - base.left,
          top: r.top - base.top,
          bottom: r.bottom - base.top,
          midX: r.left - base.left + r.width / 2,
          midY: r.top - base.top + r.height / 2,
        };
      };

      const c = box(client);
      const r1 = box(ru1);
      const r2 = box(ru2);
      const d1 = box(de1);
      const d2 = box(de2);
      const bp = box(bypass);

      const main = [
        cubicPath(c.right + 2, c.midY - 5, r1.left - 3, r1.midY),
        cubicPath(c.right + 2, c.midY + 5, r2.left - 3, r2.midY),
        cubicPath(r1.right + 2, r1.midY - 4, d1.left - 3, d1.midY - 5),
        cubicPath(r1.right + 2, r1.midY + 4, d2.left - 3, d2.midY - 5),
        cubicPath(r2.right + 2, r2.midY - 4, d1.left - 3, d1.midY + 5),
        cubicPath(r2.right + 2, r2.midY + 4, d2.left - 3, d2.midY + 5),
      ];

      const sx = c.midX;
      const sy = c.bottom + 2;
      const tx = bp.left - 3;
      const ty = bp.midY;

      let bypassPath: string;
      if (tx > sx + 10 && ty > sy + 10) {
        const radius = Math.min(18, ty - sy, tx - sx);
        bypassPath = `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${sx.toFixed(1)} ${(ty - radius).toFixed(1)} Q ${sx.toFixed(1)} ${ty.toFixed(1)}, ${(sx + radius).toFixed(1)} ${ty.toFixed(1)} L ${tx.toFixed(1)} ${ty.toFixed(1)}`;
      } else {
        bypassPath = cubicPath(sx, sy, tx, ty);
      }

      setPaths({
        width: base.width,
        height: base.height,
        main,
        bypass: bypassPath,
      });
    };

    measure();

    const ro = new ResizeObserver(measure);
    const elements = [
      canvasRef.current,
      clientRef.current,
      ru1Ref.current,
      ru2Ref.current,
      de1Ref.current,
      de2Ref.current,
      bypassRef.current,
    ];
    for (const el of elements) {
      if (el) ro.observe(el);
    }

    if (document.fonts?.ready) {
      void document.fonts.ready.then(measure);
    }

    return () => ro.disconnect();
  }, []);

  const isConnected = vpnStatus === "connected";
  const isTransitioning =
    vpnStatus === "connecting" || vpnStatus === "disconnecting";

  const mainStroke = isConnected
    ? isDark
      ? "rgba(84, 209, 122, 0.55)"
      : "rgba(16, 124, 16, 0.48)"
    : isTransitioning
      ? isDark
        ? "rgba(96, 205, 255, 0.5)"
        : "rgba(0, 103, 192, 0.45)"
      : isDark
        ? "rgba(255, 255, 255, 0.22)"
        : "rgba(0, 0, 0, 0.2)";

  const flowStroke = isConnected
    ? isDark
      ? "rgba(84, 209, 122, 0.9)"
      : "rgba(16, 124, 16, 0.85)"
    : isDark
      ? "rgba(96, 205, 255, 0.85)"
      : "rgba(0, 103, 192, 0.78)";

  const bypassStroke = isDark
    ? "rgba(255, 255, 255, 0.24)"
    : "rgba(0, 0, 0, 0.22)";

  const nodeBg = isDark
    ? "rgba(46, 47, 52, 0.88)"
    : "rgba(255, 255, 255, 0.94)";

  const serverBorder = isConnected
    ? isDark
      ? "rgba(84, 209, 122, 0.34)"
      : "rgba(16, 124, 16, 0.26)"
    : tokens.colorNeutralStroke1;

  const clientIconColor = isConnected
    ? isDark
      ? "#54D17A"
      : "#107C10"
    : tokens.colorBrandForeground1;

  return (
    <Card
      className="win11-card"
      style={{
        backgroundColor: tokens.colorNeutralBackground1,
        border: `1px solid ${tokens.colorNeutralStroke2}`,
        boxShadow: tokens.shadow2,
      }}
    >
      <div className="col-gap" style={{ gap: 10 }}>
        <div className="row-between" style={{ gap: 8 }}>
          <div className="row-gap" style={{ gap: 7 }}>
            <ArrowRoutingRegular
              style={{ fontSize: 17, color: tokens.colorBrandForeground1 }}
            />
            <Text weight="semibold" size={300}>
              Маршрут трафика
            </Text>
          </div>
          <Text
            size={200}
            style={{ color: tokens.colorNeutralForeground3 }}
          >
            Общая схема работы
          </Text>
        </div>

        <div ref={canvasRef} className="route-scheme-canvas">
          {paths && (
            <svg
              className="route-scheme-svg"
              width={paths.width}
              height={paths.height}
              viewBox={`0 0 ${paths.width} ${paths.height}`}
              aria-hidden="true"
            >
              <defs>
                <marker
                  id={arrowMainId}
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path
                    d="M 1.5 1.5 L 6.5 4 L 1.5 6.5"
                    fill="none"
                    stroke={mainStroke}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ transition: "stroke 300ms ease" }}
                  />
                </marker>
                <marker
                  id={arrowBypassId}
                  viewBox="0 0 8 8"
                  refX="6"
                  refY="4"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path
                    d="M 1.5 1.5 L 6.5 4 L 1.5 6.5"
                    fill="none"
                    stroke={bypassStroke}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </marker>
              </defs>

              {paths.main.map((d, idx) => (
                <path
                  key={`base-${idx}`}
                  d={d}
                  fill="none"
                  stroke={mainStroke}
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  className="route-base-path"
                  markerEnd={`url(#${arrowMainId})`}
                />
              ))}

              {paths.main.map((d, idx) => (
                <path
                  key={`flow-${idx}`}
                  d={d}
                  fill="none"
                  stroke={flowStroke}
                  strokeWidth={1.65}
                  strokeLinecap="round"
                  strokeDasharray="4 12"
                  className="route-flow-dash"
                  style={{
                    opacity: isConnected || isTransitioning ? 1 : 0,
                  }}
                />
              ))}

              <path
                d={paths.bypass}
                fill="none"
                stroke={bypassStroke}
                strokeWidth={1.5}
                strokeDasharray="4 4"
                strokeLinecap="round"
                markerEnd={`url(#${arrowBypassId})`}
              />
            </svg>
          )}

          {/* Column 1: Current Device */}
          <div
            ref={clientRef}
            className="route-scheme-node route-scheme-client"
            style={{
              backgroundColor: nodeBg,
              border: `1px solid ${tokens.colorNeutralStroke1}`,
              boxShadow: tokens.shadow2,
            }}
          >
            <span
              className="route-scheme-icon"
              style={{
                color: clientIconColor,
                backgroundColor: isConnected
                  ? isDark
                    ? "rgba(84, 209, 122, 0.14)"
                    : "rgba(16, 124, 16, 0.1)"
                  : isDark
                    ? "rgba(96, 205, 255, 0.14)"
                    : "rgba(0, 103, 192, 0.08)",
              }}
            >
              <LaptopRegular style={{ fontSize: 16 }} />
            </span>
            <Text weight="semibold" size={200} className="route-scheme-label">
              Текущее устройство
            </Text>
          </div>

          {/* Column 2: RU1 & RU2 */}
          <div
            ref={ru1Ref}
            className="route-scheme-node route-scheme-ru1"
            style={{
              backgroundColor: nodeBg,
              border: `1px solid ${serverBorder}`,
              boxShadow: tokens.shadow2,
            }}
          >
            <Text weight="semibold" size={200} className="route-scheme-label">
              <EmojiText text="🇷🇺 RU-сервер 1" />
            </Text>
          </div>

          <div
            ref={ru2Ref}
            className="route-scheme-node route-scheme-ru2"
            style={{
              backgroundColor: nodeBg,
              border: `1px solid ${serverBorder}`,
              boxShadow: tokens.shadow2,
            }}
          >
            <Text weight="semibold" size={200} className="route-scheme-label">
              <EmojiText text="🇷🇺 RU-сервер 2" />
            </Text>
          </div>

          {/* Column 3: DE1 & DE2 */}
          <div
            ref={de1Ref}
            className="route-scheme-node route-scheme-de1"
            style={{
              backgroundColor: nodeBg,
              border: `1px solid ${serverBorder}`,
              boxShadow: tokens.shadow2,
            }}
          >
            <Text weight="semibold" size={200} className="route-scheme-label">
              <EmojiText text="🇩🇪 Немецкий сервер 1" />
            </Text>
          </div>

          <div
            ref={de2Ref}
            className="route-scheme-node route-scheme-de2"
            style={{
              backgroundColor: nodeBg,
              border: `1px solid ${serverBorder}`,
              boxShadow: tokens.shadow2,
            }}
          >
            <Text weight="semibold" size={200} className="route-scheme-label">
              <EmojiText text="🇩🇪 Немецкий сервер 2" />
            </Text>
          </div>

          {/* Row 3: Direct Bypass Route */}
          <div
            ref={bypassRef}
            className="route-scheme-node route-scheme-bypass"
            style={{
              backgroundColor: tokens.colorNeutralBackground2,
              border: `1px solid ${tokens.colorNeutralStroke2}`,
            }}
          >
            <GlobeRegular
              style={{
                fontSize: 15,
                color: tokens.colorNeutralForeground3,
                flexShrink: 0,
              }}
            />
            <Text
              size={200}
              weight="medium"
              style={{ color: tokens.colorNeutralForeground2 }}
            >
              Российские сайты
            </Text>
            <Badge
              appearance="tint"
              color="subtle"
              size="small"
              style={{ borderRadius: 9999, flexShrink: 0 }}
            >
              Напрямую
            </Badge>
          </div>
        </div>
      </div>
    </Card>
  );
};
