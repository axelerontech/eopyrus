export function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[index]}`;
}

export function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec)) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatRelativeTime(timestamp) {
  if (!timestamp || !Number.isFinite(timestamp)) return "Never";
  const diffSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatTimestamp(timestamp) {
  if (!timestamp || !Number.isFinite(timestamp)) return "—";
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

export function shortLink(link, head = 22, tail = 8) {
  if (!link || typeof link !== "string") return "—";
  if (link.length <= head + tail + 3) return link;
  return `${link.slice(0, head)}…${link.slice(-tail)}`;
}

export function shortKey(key, head = 12, tail = 6) {
  if (!key || typeof key !== "string") return "—";
  if (key.length <= head + tail + 3) return key;
  return `${key.slice(0, head)}…${key.slice(-tail)}`;
}
