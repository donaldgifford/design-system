import type { Context } from "hono";

/**
 * The request's URL. For a request with no usable Host header Bun gives only the
 * path, so there is a stand-in origin. Never build a redirect from the origin.
 */
export function requestUrl(c: Context): URL {
  return new URL(c.req.url, "http://localhost");
}
