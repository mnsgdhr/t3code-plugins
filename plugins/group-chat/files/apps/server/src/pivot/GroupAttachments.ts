export function sanitizeAttachmentExt(name: string, mimeType: string): string {
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx >= 0) {
    const raw = name
      .slice(dotIdx + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (raw.length >= 1 && raw.length <= 8) return `.${raw}`;
  }
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("pdf")) return ".pdf";
  if (lower.includes("json")) return ".json";
  if (lower.includes("markdown")) return ".md";
  if (lower.includes("csv")) return ".csv";
  if (lower.startsWith("text/")) return ".txt";
  return ".bin";
}

export function isTextLikeAttachment(name: string, mimeType: string): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith("text/") ||
    lowerMime.includes("json") ||
    lowerMime.includes("xml") ||
    lowerMime.includes("yaml") ||
    lowerMime.includes("javascript") ||
    lowerMime.includes("typescript")
  ) {
    return true;
  }
  return /\.(txt|md|markdown|json|csv|tsv|log|ya?ml|xml|ts|tsx|js|jsx|py|rs|go|sh|css|html|sql)$/i.test(
    name,
  );
}

export function decodeBase64Payload(raw: string): Uint8Array {
  const commaIdx = raw.startsWith("data:") ? raw.indexOf(",") : -1;
  const b64 = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  return Uint8Array.from(Buffer.from(b64.trim(), "base64"));
}
