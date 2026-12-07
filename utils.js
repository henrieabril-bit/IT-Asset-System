/* Pure helpers, kept free of DOM access so they can be unit tested. */

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();

  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function formatDate(value) {
  const ms = toMillis(value);
  return ms ? new Date(ms).toLocaleString() : "-";
}

export function normalizeKey(key) {
  return String(key)
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/_/g, "");
}

export function findValue(row, targetKeys) {
  const normalizedRow = {};

  Object.keys(row || {}).forEach(key => {
    normalizedRow[normalizeKey(key)] = row[key];
  });

  for (const key of targetKeys) {
    const value = normalizedRow[normalizeKey(key)];

    if (value !== undefined && value !== "") {
      return value;
    }
  }

  return "missing";
}

export function isValidSerial(serial) {
  const value = String(serial ?? "").trim().toLowerCase();
  return value !== "" && value !== "n/a" && value !== "missing";
}

export function groupDuplicateSerials(assets) {
  const map = new Map();

  (assets || []).forEach(asset => {
    const serial = String(asset.serialNumber ?? "").trim();

    if (!isValidSerial(serial)) return;

    const key = serial.toLowerCase();

    if (!map.has(key)) map.set(key, []);
    map.get(key).push(asset);
  });

  return Array.from(map.entries())
    .filter(([, items]) => items.length > 1)
    .sort((a, b) => b[1].length - a[1].length);
}
