export function utcDbStamp(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function utcManifestStamp(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, "+0000");
}

export function formatLength(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}
