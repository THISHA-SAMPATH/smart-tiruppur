/**
 * Validate login callbackUrl strictly so only single-slash relative internal
 * paths are accepted, preventing open-redirect and protocol-relative attacks.
 */
export function sanitizeCallbackUrl(raw: string | null | undefined): string {
  if (typeof raw !== "string") {
    return "/dashboard";
  }

  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return "/dashboard";
  }

  try {
    const parsed = new URL(trimmed, "https://app.local");
    if (parsed.origin !== "https://app.local" || !parsed.pathname.startsWith("/")) {
      return "/dashboard";
    }
    if (parsed.pathname === "/login") {
      return "/dashboard";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/dashboard";
  }
}

