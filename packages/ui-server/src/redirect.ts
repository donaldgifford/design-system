/** Longer paths would make a login cookie the server then refuses to receive. */
const maxLength = 2000;

/**
 * The open-redirect guard for the return after sign-in: only a same-origin
 * path survives. Absolute URLs, protocol-relative "//host", backslashes, paths
 * under /auth/ and very long ones all become "/".
 */
export function safeReturnPath(raw: string | undefined, origin: URL): string {
  if (!raw?.startsWith("/") || raw.includes("\\")) {
    return "/";
  }
  const url = URL.parse(raw, origin);
  if (!url || url.origin !== origin.origin) {
    return "/";
  }
  // Checked after parsing, which turns "/.//host" into "//host".
  const { pathname } = url;
  const path = `${pathname}${url.search}${url.hash}`;
  const refused = pathname.startsWith("//") || pathname.startsWith("/auth/");
  return refused || path.length > maxLength ? "/" : path;
}
