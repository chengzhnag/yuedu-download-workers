function getDeclaredCharset(contentType: string): string | undefined {
  return contentType.match(/(?:^|;)\s*charset\s*=\s*["']?([^;\s"']+)/i)?.[1];
}

function getMetaCharset(bytes: Uint8Array): string | undefined {
  const prefix = Array.from(bytes.subarray(0, 4096), byte => String.fromCharCode(byte)).join("");
  const metaTags = prefix.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const directCharset = tag.match(/\bcharset\s*=\s*["']?\s*([^\s"'/>;]+)/i)?.[1];
    if (directCharset) return directCharset;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    const contentCharset = content && getDeclaredCharset(content);
    if (contentCharset) return contentCharset;
  }
  return undefined;
}

function normalizeCharset(charset: string): string {
  const normalized = charset.trim().toLowerCase();
  if (["gb2312", "gb_2312", "chinese", "x-gbk"].includes(normalized)) return "gbk";
  if (["utf8", "unicode-1-1-utf-8"].includes(normalized)) return "utf-8";
  return normalized;
}

function decodeWithCharset(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(normalizeCharset(charset)).decode(bytes);
  } catch (error) {
    throw new Error(`Unsupported response charset "${charset}": ${String(error)}`);
  }
}

export function decodeResponseText(buffer: ArrayBuffer, contentType = ""): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }

  const charset = getDeclaredCharset(contentType) || getMetaCharset(bytes);
  if (charset) return decodeWithCharset(bytes, charset);

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeWithCharset(bytes, "gbk");
  }
}
