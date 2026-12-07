/**
 * Decodes `base64:...` subscription titles if present and hides raw URLs
 * so ugly links or unparsed base64 strings never appear on the Home screen.
 */
export function cleanSubscriptionTitle(raw?: string | null): string {
  if (!raw) return "";
  let text = raw.trim();
  if (!text) return "";

  if (text.toLowerCase().startsWith("base64:")) {
    const encoded = text.slice(7).trim();
    const decoded = decodeBase64Utf8(encoded);
    if (!decoded) return "";
    text = decoded.trim();
  }

  const lower = text.toLowerCase();
  if (
    !text ||
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("sa05://") ||
    lower.startsWith("base64:")
  ) {
    return "";
  }

  return text;
}

function decodeBase64Utf8(input: string): string | null {
  try {
    const normalized = input
      .replace(/\s+/g, "")
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    if (!normalized) return null;
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + "=".repeat(padLength);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export interface ParsedSubscriptionUserInfo {
  expireAtMs: number | null;
  isUnlimited: boolean;
  isExpired: boolean;
  daysLeft: number | null;
  usedBytes: number | null;
  totalBytes: number | null;
}

/**
 * Parses standard `subscription-userinfo` HTTP header:
 * e.g. `upload=123; download=456; total=10737418240; expire=1767225600`
 */
export function parseSubscriptionUserInfo(
  raw?: string | null
): ParsedSubscriptionUserInfo {
  const empty: ParsedSubscriptionUserInfo = {
    expireAtMs: null,
    isUnlimited: false,
    isExpired: false,
    daysLeft: null,
    usedBytes: null,
    totalBytes: null,
  };
  if (!raw || !raw.trim()) return empty;

  const map: Record<string, number> = {};
  for (const part of raw.split(/[;\s,]+/)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = Number(part.slice(eq + 1).trim());
    if (Number.isFinite(val) && val >= 0) {
      map[key] = val;
    }
  }

  let expireAtMs: number | null = null;
  let isUnlimited = false;
  let isExpired = false;
  let daysLeft: number | null = null;

  if ("expire" in map) {
    if (map.expire === 0) {
      isUnlimited = true;
    } else {
      expireAtMs = map.expire > 1e12 ? map.expire : map.expire * 1000;
      const diffMs = expireAtMs - Date.now();
      isExpired = diffMs <= 0;
      daysLeft = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
    }
  }

  const upload = map.upload ?? 0;
  const download = map.download ?? 0;
  const usedBytes =
    "upload" in map || "download" in map ? upload + download : null;
  const totalBytes =
    "total" in map && map.total > 0 ? map.total : null;

  return {
    expireAtMs,
    isUnlimited,
    isExpired,
    daysLeft,
    usedBytes,
    totalBytes,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} КБ`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ГБ`;
}

export function formatBytesPerSec(bps: number): string {
  if (bps < 1024) {
    return `${bps} Б/с`;
  }
  if (bps < 1024 * 1024) {
    return `${(bps / 1024).toFixed(0)} КБ/с`;
  }
  return `${(bps / (1024 * 1024)).toFixed(1)} МБ/с`;
}

export function formatSessionDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

export function formatDaysRu(days: number): string {
  const mod100 = days % 100;
  const mod10 = days % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${days} дн.`;
  if (mod10 === 1) return `${days} день`;
  if (mod10 >= 2 && mod10 <= 4) return `${days} дня`;
  return `${days} дн.`;
}
