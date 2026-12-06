import React, { useEffect, useRef, useState } from "react";
import { Text, tokens } from "@fluentui/react-components";
import { CheckmarkRegular, ChevronDownRegular } from "@fluentui/react-icons";
import { SubscriptionProfile } from "../types";
import { EmojiText } from "./EmojiText";

interface ServerDropdownProps {
  profiles: SubscriptionProfile[];
  activeProfile?: SubscriptionProfile;
  isDark: boolean;
  onSelect: (profileId: string) => void;
}

export const ServerDropdown: React.FC<ServerDropdownProps> = ({
  profiles,
  activeProfile,
  isDark,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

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
        <ChevronDownRegular
          style={{
            fontSize: 16,
            color: tokens.colorNeutralForeground3,
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)",
            flexShrink: 0,
          }}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="server-dropdown-menu"
          style={{
            backgroundColor: isDark
              ? "rgba(40, 40, 45, 0.96)"
              : "rgba(255, 255, 255, 0.97)",
            border: `1px solid ${tokens.colorNeutralStroke1}`,
            boxShadow: tokens.shadow16,
          }}
        >
          {profiles.map((p) => {
            const selected = p.id === activeProfile?.id;
            return (
              <button
                key={p.id}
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
                {selected && (
                  <CheckmarkRegular
                    style={{
                      fontSize: 16,
                      color: tokens.colorBrandForeground1,
                      flexShrink: 0,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
