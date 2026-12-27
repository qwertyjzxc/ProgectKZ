export function safeKrishaImage(value: unknown): string {
  if (typeof value !== "string" || value.length > 1000) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return "";
    if (!/(^|\.)(krisha\.kz|kcdn\.kz|kolesa\.kz|kolesa-team\.org)$/i.test(url.hostname)) return "";
    return url.href.length <= 1000 ? url.href : "";
  } catch {
    return "";
  }
}
