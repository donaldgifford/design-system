import type { Browser } from "./browser";
import type { MockIssuer } from "./mock-issuer";

/** Runs the whole sign-in, and returns the server's two responses. */
export async function signIn(
  issuer: MockIssuer,
  browser: Browser,
  returnTo?: string,
): Promise<{ login: Response; callback: Response }> {
  const query = returnTo === undefined ? "" : `?return_to=${encodeURIComponent(returnTo)}`;
  const login = await browser.request(`/auth/login${query}`);
  const back = await issuer.authorize(login.headers.get("location") ?? "");
  const callback = await browser.request(`${back.pathname}${back.search}`);
  return { login, callback };
}
