import React from "react";

const SUBDIVISION_FLAGS: Record<string, string> = {
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}": "gb-eng",
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}": "gb-sct",
  "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}": "gb-wls",
};

const FLAG_TOKEN_REGEX =
  /(\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|[\u{1F1E6}-\u{1F1FF}]{2})/gu;

function regionalPairToCode(pair: string): string | null {
  const cps = Array.from(pair).map((ch) => ch.codePointAt(0) ?? 0);
  if (cps.length !== 2) return null;
  const [a, b] = cps;
  if (a < 0x1f1e6 || a > 0x1f1ff || b < 0x1f1e6 || b > 0x1f1ff) {
    return null;
  }
  return String.fromCharCode(a - 0x1f1e6 + 97, b - 0x1f1e6 + 97);
}

interface EmojiTextProps {
  text: string;
  className?: string;
}

/**
 * Renders text with native color emojis and crisp local SVG country flags
 * (since Windows Segoe UI Emoji omits Regional Indicator flag glyphs and shows letters like NL/DE).
 */
export const EmojiText: React.FC<EmojiTextProps> = ({ text, className }) => {
  if (!text) return null;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(FLAG_TOKEN_REGEX)) {
    const token = match[0];
    const index = match.index ?? 0;

    if (index > lastIndex) {
      parts.push(text.slice(lastIndex, index));
    }

    const code = SUBDIVISION_FLAGS[token] ?? regionalPairToCode(token);
    if (code) {
      parts.push(
        <span
          key={`${index}-${code}`}
          className={`emoji-flag fi fi-${code}`}
          role="img"
          aria-label={token}
          title={code.toUpperCase()}
        />
      );
    } else {
      parts.push(token);
    }

    lastIndex = index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return (
    <span className={className ? `emoji-text ${className}` : "emoji-text"}>
      {parts}
    </span>
  );
};
