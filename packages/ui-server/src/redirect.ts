/**
 * The open-redirect guard for the return after sign-in: only a same-origin
 * path survives. Absolute URLs, protocol-relative "//host", backslashes and
 * paths under /auth/ all become "/".
 */
export function safeReturnPath(raw: string | undefined, origin: URL): string {
  if (!raw?.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/";
  }
  const url = URL.parse(raw, origin);
  if (!url || url.origin !== origin.origin || url.pathname.startsWith("/auth/")) {
    return "/";
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
