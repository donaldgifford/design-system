import type { Context, Hono } from "hono";
import type { ContentfulStatusCode, StatusCode } from "hono/utils/http-status";

import type { UpstreamFetch } from "./fetch";
import type { Logger } from "./log";
import type { TokenResult } from "./oidc";
import { pathMatcher } from "./path-template";
import { requestUrl } from "./request-url";

export type { UpstreamFetch } from "./fetch";

/** An API operation that changes something, written as in the API's contract. */
export interface Operation {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  /** The full path, such as "/api/v1/items/{id}/run". */
  path: string;
}

export interface ProxyOptions {
  /** The app's API. Only its origin is used. */
  upstream: URL;
  /** The origins a write may come from: the app's own. */
  origins: readonly string[];
  /** The writes to forward. [] forwards none. */
  writes: readonly Operation[];
  log: Logger;
  /** The request's access token, from SignIn.token. Leave it out for no sign-in. */
  token?: (c: Context) => Promise<TokenResult>;
  /** Paths anyone may read. They are forwarded without a token. */
  publicReads?: readonly string[];
  /** Forward a caller's own Bearer token, such as a script's. Off by default. */
  callerBearer?: boolean;
  /** The largest write body, in bytes. 1 MiB by default. */
  maxBodyBytes?: number;
  /** Adds trace headers for the API, such as injectTraceContext. */
  propagate?: (headers: Headers) => void;
  /** Stands in for fetch in tests. */
  fetch?: UpstreamFetch;
}

/** Hop-by-hop headers never cross a proxy (RFC 9110, section 7.6.1). */
const hopByHop = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

/**
 * Cookie holds our session. Authorization is set again from the token. The
 * caller's trace headers go because the API's parent is this server's span.
 */
const dropFromRequest = new Set([
  ...hopByHop,
  "host",
  "cookie",
  "authorization",
  "content-length",
  "traceparent",
  "tracestate",
  "baggage",
]);

/** fetch has already decoded the body, so its encoding and length are wrong. */
const dropFromResponse = new Set([...hopByHop, "set-cookie", "content-encoding", "content-length"]);

const refusals = {
  401: ["unauthorized", "Unauthorized"],
  403: ["forbidden", "Forbidden"],
  413: ["content_too_large", "Content Too Large"],
  502: ["bad_gateway", "Bad Gateway"],
  503: ["unavailable", "Service Unavailable"],
} as const satisfies Partial<Record<ContentfulStatusCode, readonly [type: string, title: string]>>;

/**
 * Forwards /api/* to one API: reads, and the writes on the list. Anything else
 * is refused here with an RFC 9457 problem, before it reaches the API.
 */
export function mountProxy(app: Hono, options: ProxyOptions): void {
  const { upstream, log, token, propagate, maxBodyBytes = 1024 * 1024 } = options;
  const send: UpstreamFetch = options.fetch ?? fetch;
  const origins = new Set(options.origins);
  const publicReads = new Set(options.publicReads);
  const writes = options.writes.map(({ method, path }) => ({ method, matches: pathMatcher(path) }));

  app.all("/api/*", async (c) => {
    const { method } = c.req;
    const { pathname, search } = requestUrl(c);
    const requestId = c.req.header("x-request-id") || crypto.randomUUID();
    // Set on c, so it is on every answer below.
    c.header("x-request-id", requestId);
    const refuse = (status: keyof typeof refusals, detail: string): Response => {
      const [type, title] = refusals[status];
      const problem = { type, title, status, detail, request_id: requestId };
      return c.body(JSON.stringify(problem), status, {
        "content-type": "application/problem+json",
      });
    };

    const isRead = method === "GET" || method === "HEAD";
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (!isRead) {
      if (!writes.some((write) => write.method === method && write.matches(pathname))) {
        return refuse(403, `${method} ${pathname} isn't available here.`);
      }
      // A page on another site could otherwise write with the user's session.
      if (!origins.has(c.req.header("origin") ?? "")) {
        return refuse(403, "Writes are accepted from the app's own pages only.");
      }
      const read = await readBody(c.req.raw, maxBodyBytes);
      if (read === "too large") {
        return refuse(413, `The body is over the limit of ${maxBodyBytes} bytes.`);
      }
      body = read;
    }

    const headers = requestHeaders(c.req.raw.headers);
    headers.set("x-request-id", requestId);
    if (!(isRead && publicReads.has(pathname))) {
      const own = options.callerBearer ? callersToken(c) : undefined;
      const result = own ?? (await token?.(c));
      if (result?.kind === "none") {
        return refuse(401, "Not signed in: sign in at /auth/login.");
      }
      if (result?.kind === "unavailable") {
        c.header("retry-after", "10");
        return refuse(503, "The session can't be renewed right now. Try again in a moment.");
      }
      if (result) {
        headers.set("authorization", `Bearer ${result.token}`);
      }
    }
    propagate?.(headers);

    let answer: Response;
    try {
      // The API's origin and the request's path: nothing in the request
      // chooses the host.
      answer = await send(new URL(`${upstream.origin}${pathname}${search}`), {
        method,
        headers,
        body,
        redirect: "manual",
        signal: c.req.raw.signal,
      });
    } catch (err) {
      if (!c.req.raw.signal.aborted) {
        log("error", "the API is unreachable", { request_id: requestId, error: String(err) });
      }
      return refuse(502, "The API can't be reached.");
    }

    // Through c, so a session cookie written by a refresh is kept.
    answer.headers.forEach((value, name) => {
      if (!dropFromResponse.has(name) && name !== "x-request-id") {
        c.header(name, value, { append: true });
      }
    });
    c.status(answer.status as StatusCode);
    return c.newResponse(method === "HEAD" ? null : answer.body);
  });
}

function callersToken(c: Context): TokenResult | undefined {
  const token = /^Bearer +(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
  return token === undefined ? undefined : { kind: "token", token };
}

/** The caller's headers, without those that stop here or that Connection names. */
function requestHeaders(from: Headers): Headers {
  const named = (from.get("connection") ?? "").split(",").map((name) => name.trim().toLowerCase());
  const drop = new Set([...dropFromRequest, ...named]);
  return new Headers([...from].filter(([name]) => !drop.has(name)));
}

/** Reads the whole body, but stops as soon as it is over max bytes. */
async function readBody(
  req: Request,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null | "too large"> {
  if (!req.body) {
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Not for await: TypeScript 5.9's DOM types don't make a stream iterable.
  const reader = req.body.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > max) {
      await reader.cancel();
      return "too large";
    }
    chunks.push(next.value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
