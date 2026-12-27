import { decodeJwt } from "jose";

/**
 * The groups claim of an access token, or [] when it has none or isn't a JWT.
 * The token is read, not verified: it came straight from the issuer, and the
 * API verifies it on every call. Use the groups to decide what to show only.
 */
export function groupsOf(accessToken: string): string[] {
  try {
    const { groups } = decodeJwt(accessToken);
    return Array.isArray(groups) ? groups.filter((group) => typeof group === "string") : [];
  } catch {
    return [];
  }
}

export interface NoAccess {
  /** The app's name, for the heading. */
  app: string;
  /** Who is signed in. */
  name: string;
  /** Being in any of these groups would let them in. */
  groups: readonly string[];
}

/**
 * The page for someone who signed in but may not use the app, for admit to
 * return. It is plain HTML, since the app itself needs a session to load.
 */
export function noAccessPage({ app, name, groups }: NoAccess): string {
  const heading = `No access to ${escapeHtml(app)}`;
  const needed = groups.map((group) => `<code>${escapeHtml(group)}</code>`).join(" or ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${heading}</title>
</head>
<body>
<h1>${heading}</h1>
<p>You are signed in as ${escapeHtml(name)}, but not in the ${needed} group.</p>
<p>Ask whoever runs ${escapeHtml(app)} to add you, then sign in again.</p>
<form method="post" action="/auth/logout"><button type="submit">Sign out</button></form>
</body>
</html>
`;
}

const htmlEscapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => htmlEscapes[char] ?? char);
}
