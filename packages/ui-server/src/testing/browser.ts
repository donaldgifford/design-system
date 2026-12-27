import type { Hono } from "hono";

/**
 * Drives a Hono app as a browser would: it keeps cookies, drops the ones set
 * with Max-Age=0, and sends the rest on each request.
 */
export class Browser {
  readonly jar = new Map<string, string>();

  constructor(
    private readonly app: Pick<Hono, "request">,
    readonly origin = "https://app.example.com",
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.jar.size > 0) {
      headers.set("cookie", [...this.jar].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const url = new URL(path, this.origin).toString();
    const res = await this.app.request(url, { ...init, headers });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      if (/;\s*Max-Age=0\b/i.test(cookie)) {
        this.jar.delete(name);
      } else {
        this.jar.set(name, pair.slice(eq + 1));
      }
    }
    return res;
  }

  cookie(name: string): string | undefined {
    return this.jar.get(name);
  }
}
