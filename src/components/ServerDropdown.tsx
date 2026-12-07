import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Text, tokens } from "@fluentui/react-components";
import { CheckmarkRegular, ChevronDownRegular } from "@fluentui/react-icons";
import { ProfilePingResult, SubscriptionProfile } from "../types";
import { EmojiText } from "./EmojiText";

interface ServerDropdownProps {
  profiles: SubscriptionProfile[];
  activeProfile?: SubscriptionProfile;
  isDark: boolean;
  pings?: Record<string, ProfilePingResult>;
  sortByPing?: boolean;
  onSelect: (profileId: string) => void;
}

function pingBadgeProps(ping?: ProfilePingResult): {
  label: string;
  color: "success" | "warning" | "danger";
} | null {
  if (!ping) return null;
  if (ping.delayMs !== null) {
    const color =
      ping.delayMs <= 180
        ? "success"
        : ping.delayMs <= 400
          ? "warning"
          : "danger";
    return { label: `${ping.delayMs} мс`, color };
  }
  if (ping.error) {
    return { label: "Таймаут", color: "danger" };
  }
  return null;
}

export const ServerDropdown: React.FC<ServerDropdownProps> = ({
  profiles,
  activeProfile,
  isDark,
  pings = {},
  sortByPing = false,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [menuRendered, setMenuRendered] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const activeOptionRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setMenuRendered(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setMenuVisible(true);
          activeOptionRef.current?.scrollIntoView({ block: "nearest" });
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    setMenuVisible(false);
    const timer = window.setTimeout(() => setMenuRendered(false), 190);
    return () => window.clearTimeout(timer);
  }, [open]);

  const orderedProfiles = useMemo(() => {
    if (!sortByPing) return profiles;
    return [...profiles].sort((a, b) => {
      const pa = pings[a.id]?.delayMs;
      const pb = pings[b.id]?.delayMs;
      if (pa !== null && pa !== undefined && pb !== null && pb !== undefined) {
        return pa - pb;
      }
      if (pa !== null && pa !== undefined) return -1;
      if (pb !== null && pb !== undefined) return 1;
      return 0;
    });
  }, [profiles, pings, sortByPing]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const activeBadge = activeProfile ? pingBadgeProps(pings[activeProfile.id]) : null;

  return (
    <div ref={rootRef} className="server-dropdown-root">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        className="server-dropdown-trigger"
        onClick={() => setOpen((prev) => !prev)}
        style={{
          backgroundColor: tokens.colorNeutralBackground2,
          border: `1px solid ${
            open ? tokens.colorBrandForeground1 : tokens.colorNeutralStroke1
          }`,
          color: tokens.colorNeutralForeground1,
        }}
      >
        <span className="server-dropdown-value">
          {activeProfile ? (
            <EmojiText text={activeProfile.remarks} />
          ) : (
            "Выберите профиль"
          )}
        </span>
        <span className="row-gap" style={{ gap: 6, flexShrink: 0 }}>
          {activeBadge && (
            <Badge
              appearance="tint"
              color={activeBadge.color}
              size="small"
              style={{ borderRadius: 9999 }}
            >
              {activeBadge.label}
            </Badge>
          )}
          <ChevronDownRegular
            style={{
              fontSize: 16,
              color: tokens.colorNeutralForeground3,
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)",
              flexShrink: 0,
            }}
          />
        </span>
      </button>

      {menuRendered && (
        <div
          role="listbox"
          className="server-dropdown-menu"
          data-visible={menuVisible}
          style={{
            backgroundColor: isDark
              ? "rgba(40, 40, 45, 0.96)"
              : "rgba(255, 255, 255, 0.97)",
            border: `1px solid ${tokens.colorNeutralStroke1}`,
            boxShadow: tokens.shadow16,
          }}
        >
          {orderedProfiles.map((p) => {
            const selected = p.id === activeProfile?.id;
            const pBadge = pingBadgeProps(pings[p.id]);
            return (
              <button
                key={p.id}
                ref={selected ? activeOptionRef : undefined}
                type="button"
                role="option"
                aria-selected={selected}
                className="server-dropdown-option"
                onClick={() => {
                  onSelect(p.id);
                  setOpen(false);
                }}
                style={{
                  backgroundColor: selected
                    ? isDark
                      ? "rgba(96, 205, 255, 0.14)"
                      : "rgba(0, 103, 192, 0.08)"
                    : "transparent",
                  color: tokens.colorNeutralForeground1,
                }}
              >
                <Text
                  weight={selected ? "semibold" : "regular"}
                  size={300}
                  style={{
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  <EmojiText text={p.remarks} />
                </Text>
                <span className="row-gap" style={{ gap: 6, flexShrink: 0 }}>
                  {pBadge && (
                    <Badge
                      appearance="tint"
                      color={pBadge.color}
                      size="small"
                      className="pop-in"
                      style={{ borderRadius: 9999 }}
                    >
                      {pBadge.label}
                    </Badge>
                  )}
                  {selected && (
                    <CheckmarkRegular
                      className="pop-in"
                      style={{
                        fontSize: 16,
                        color: tokens.colorBrandForeground1,
                        flexShrink: 0,
                      }}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
