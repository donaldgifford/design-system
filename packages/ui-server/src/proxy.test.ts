import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";

import { signInApp } from "./fixtures/signin-app";
import { discardLogger, type Logger } from "./log";
import type { TokenResult } from "./oidc";
import { mountProxy, type ProxyOptions } from "./proxy";
import { epochSeconds } from "./session";
import { Browser, signIn, startMockIssuer } from "./testing";

const ours = "https://app.example.com";
const runPath = "/api/v1/items/42/run";

interface Sent {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}

/** A proxy to a stand-in API that records what reached it. */
function setup({
  reply = () => Response.json({ ok: true }),
  token = { kind: "token", token: "session-token" },
  ...options
}: Partial<Omit<ProxyOptions, "token">> & {
  reply?: () => Response;
  token?: TokenResult;
} = {}) {
  const sent: Sent[] = [];
  const app = new Hono();
  mountProxy(app, {
    upstream: new URL("http://app-api:80"),
    origins: [ours],
    writes: [{ method: "POST", path: "/api/v1/items/{id}/run" }],
    publicReads: ["/api/v1/status"],
    log: discardLogger,
    token: () => Promise.resolve(token),
    fetch: async (url, init) => {
      const { method = "GET", headers } = init;
      const body = await new Response(init.body).text();
      sent.push({ url: url.href, method, headers: new Headers(headers), body });
      return reply();
    },
    ...options,
  });
  return { app, sent, browser: new Browser(app) };
}

const write = (init: RequestInit = {}): RequestInit => ({
  method: "POST",
  ...init,
  headers: { origin: ours, ...Object.fromEntries(new Headers(init.headers)) },
});

describe("reads", () => {
  test("go to the API with the session's token and no cookie", async () => {
    const { browser, sent } = setup();
    browser.jar.set("__Host-app_session", "sealed");
    const res = await browser.request("/api/v1/items?state=open");
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("http://app-api/api/v1/items?state=open");
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer session-token");
    expect(sent[0]?.headers.get("cookie")).toBeNull();
  });

  test("HEAD is answered without a body", async () => {
    const { browser, sent } = setup();
    const res = await browser.request("/api/v1/items", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(sent[0]?.method).toBe("HEAD");
  });

  test("public ones never carry a token, not even the caller's", async () => {
    const { browser, sent } = setup({ callerBearer: true });
    await browser.request("/api/v1/status", { headers: { authorization: "Bearer caller" } });
    expect(sent[0]?.headers.get("authorization")).toBeNull();

    const nobody = setup({ token: { kind: "none" } });
    expect((await nobody.browser.request("/api/v1/status")).status).toBe(200);
  });

  test("the request never chooses the host", async () => {
    const { browser, sent } = setup();
    const headers = { host: "evil.example", "x-forwarded-host": "evil.example" };
    await browser.request("/api//evil.example/x", { headers });
    expect(new URL(sent[0]?.url ?? "").host).toBe("app-api");
  });

  test("without sign-in, requests go without a token", async () => {
    const app = new Hono();
    const authorizations: (string | null)[] = [];
    mountProxy(app, {
      upstream: new URL("http://app-api"),
      origins: [ours],
      writes: [],
      log: discardLogger,
      fetch: async (_, init) => {
        authorizations.push(new Headers(init.headers).get("authorization"));
        return new Response("ok");
      },
    });
    const res = await app.request("/api/v1/items", { headers: { authorization: "Bearer caller" } });
    expect(res.status).toBe(200);
    expect(authorizations).toEqual([null]);
  });
});

describe("writes", () => {
  test("one on the list is forwarded with its body", async () => {
    const { browser, sent } = setup({ reply: () => new Response(null, { status: 202 }) });
    const headers = { "content-type": "application/json" };
    const res = await browser.request(runPath, write({ body: '{"a":1}', headers }));
    expect(res.status).toBe(202);
    expect(sent[0]).toMatchObject({ method: "POST", body: '{"a":1}' });
    expect(sent[0]?.headers.get("content-type")).toBe("application/json");
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer session-token");
  });

  test("a body at the limit passes", async () => {
    const { browser, sent } = setup({ maxBodyBytes: 10 });
    expect((await browser.request(runPath, write({ body: "x".repeat(10) }))).status).toBe(200);
    expect(sent[0]?.body).toHaveLength(10);
  });
});

// Each refusal is a problem with the request's id, and nothing reaches the API.
describe("refusals", () => {
  const problem = (type: string, title: string, status: number, detail: unknown) => ({
    type,
    title,
    status,
    detail,
    request_id: "req-1",
  });
  const unauthorized = problem(
    "unauthorized",
    "Unauthorized",
    401,
    "Not signed in: sign in at /auth/login.",
  );
  const forbidden = problem("forbidden", "Forbidden", 403, expect.any(String));
  const tooLarge = problem("content_too_large", "Content Too Large", 413, expect.any(String));
  const unavailable = problem("unavailable", "Service Unavailable", 503, expect.any(String));
  const signedOut = { token: { kind: "none" } } as const;

  test.each([
    ["a read when signed out", "/api/v1/items", {}, signedOut, unauthorized],
    ["a write when signed out", runPath, write(), signedOut, unauthorized],
    [
      "a caller's own token, unless the app allows it",
      "/api/v1/items",
      { headers: { authorization: "Bearer caller" } },
      signedOut,
      unauthorized,
    ],
    ["a write that isn't listed", "/api/v1/items/42", write(), {}, forbidden],
    ["another method on a listed path", runPath, write({ method: "DELETE" }), {}, forbidden],
    ["OPTIONS", runPath, { method: "OPTIONS" }, {}, forbidden],
    ["a write with an encoded slash", "/api/v1/items/a%2F..%2Fb/run", write(), {}, forbidden],
    ["any write when none are listed", runPath, write(), { writes: [] }, forbidden],
    ["a write to a public path", "/api/v1/status", write(), signedOut, forbidden],
    ["a write with no Origin", runPath, { method: "POST" }, {}, forbidden],
    [
      "a write from another origin",
      runPath,
      write({ headers: { origin: "https://evil.example" } }),
      {},
      forbidden,
    ],
    [
      "a write from another origin, with the caller's own token",
      runPath,
      write({ headers: { origin: "null", authorization: "Bearer caller" } }),
      { callerBearer: true },
      forbidden,
    ],
    [
      "a body over the limit",
      runPath,
      write({ body: "x".repeat(11) }),
      { maxBodyBytes: 10 },
      tooLarge,
    ],
    [
      "a request while the session can't be renewed",
      "/api/v1/items",
      {},
      { token: { kind: "unavailable" } },
      unavailable,
    ],
  ] as const)("%s", async (_, path, init: RequestInit, options, expected) => {
    const { browser, sent } = setup(options);
    const headers = new Headers(init.headers);
    headers.set("x-request-id", "req-1");
    const res = await browser.request(path, { ...init, headers });
    expect(res.status).toBe(expected.status);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(res.headers.get("x-request-id")).toBe("req-1");
    expect(res.headers.get("retry-after")).toBe(expected.status === 503 ? "10" : null);
    expect(await res.json()).toEqual(expected);
    expect(sent).toEqual([]);
  });

  test("an API that can't be reached is a 502, and logged with the request's id", async () => {
    const lines: unknown[] = [];
    const log: Logger = (...line) => lines.push(line);
    const { browser } = setup({
      log,
      reply: () => {
        throw new TypeError("connection refused");
      },
    });
    const res = await browser.request("/api/v1/items", { headers: { "x-request-id": "req-1" } });
    expect(await res.json()).toEqual(
      problem("bad_gateway", "Bad Gateway", 502, "The API can't be reached."),
    );
    expect(lines).toEqual([
      [
        "error",
        "the API is unreachable",
        { request_id: "req-1", error: "TypeError: connection refused" },
      ],
    ]);
  });
});

test("writes is required", () => {
  // @ts-expect-error An app must say which writes it forwards, even if none.
  const options: ProxyOptions = { upstream: new URL(ours), origins: [], log: discardLogger };
  expect(options).toBeDefined();
});

describe("headers", () => {
  test("a caller's own token is used when the app allows it", async () => {
    const { browser, sent } = setup({ callerBearer: true, token: { kind: "none" } });
    const authorization = "Bearer caller";
    expect((await browser.request("/api/v1/items", { headers: { authorization } })).status).toBe(
      200,
    );
    expect(sent[0]?.headers.get("authorization")).toBe(authorization);
    // Only a Bearer: anything else is no token.
    const basic = { authorization: "Basic Zm9vOmJhcg==" };
    expect((await browser.request("/api/v1/items", { headers: basic })).status).toBe(401);
  });

  test("hop-by-hop headers, those named in Connection and trace headers are dropped", async () => {
    const { browser, sent } = setup();
    const dropped = {
      connection: "keep-alive, X-Secret-Hop",
      "keep-alive": "timeout=5",
      "x-secret-hop": "1",
      "proxy-authorization": "Basic Zm9vOmJhcg==",
      te: "trailers",
      upgrade: "websocket",
      traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
      tracestate: "caller=1",
      baggage: "caller=1",
    };
    const headers = { ...dropped, accept: "application/json" };
    await browser.request("/api/v1/items", { headers });
    const names = [...(sent[0]?.headers.keys() ?? [])];
    expect(names.sort()).toEqual(["accept", "authorization", "x-request-id"]);
  });

  test("propagate adds its own trace headers after that", async () => {
    const { browser, sent } = setup({ propagate: (headers) => headers.set("traceparent", "ours") });
    await browser.request("/api/v1/items", { headers: { traceparent: "caller" } });
    expect(sent[0]?.headers.get("traceparent")).toBe("ours");
  });

  test("the API's hop-by-hop headers and cookies are dropped from the answer", async () => {
    const headers = {
      "set-cookie": "api=1",
      connection: "close",
      "content-encoding": "gzip",
      "content-length": "999",
      "cache-control": "no-store",
    };
    const { browser } = setup({ reply: () => new Response("{}", { headers }) });
    const res = await browser.request("/api/v1/items");
    for (const name of ["set-cookie", "connection", "content-encoding", "content-length"]) {
      expect(res.headers.get(name)).toBeNull();
    }
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  test("a redirect from the API is passed on, not followed", async () => {
    const reply = () => new Response(null, { status: 302, headers: { location: "/elsewhere" } });
    const res = await setup({ reply }).browser.request("/api/v1/items");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/elsewhere");
  });

  test("X-Request-ID is passed on, and made when there is none", async () => {
    const reply = () => new Response("ok", { headers: { "x-request-id": "the-api's" } });
    const { browser, sent } = setup({ reply });
    const given = await browser.request("/api/v1/items", { headers: { "x-request-id": "req-1" } });
    expect(given.headers.get("x-request-id")).toBe("req-1");
    expect(sent[0]?.headers.get("x-request-id")).toBe("req-1");

    const id = (await browser.request("/api/v1/items")).headers.get("x-request-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1]?.headers.get("x-request-id")).toBe(id);
  });
});

describe("over the network", () => {
  let stop: (() => Promise<void>)[] = [];
  const serve = (fetch: (req: Request) => Response | Promise<Response>): URL => {
    const server = Bun.serve({ port: 0, fetch });
    stop.push(() => server.stop(true));
    return server.url;
  };

  beforeEach(() => {
    stop = [];
  });
  afterEach(() => Promise.all(stop.map((s) => s())));

  test("a response is streamed, not held until the API has finished", async () => {
    const gate = Promise.withResolvers<void>();
    const upstream = serve(() => {
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode("first"));
          await gate.promise;
          controller.enqueue(new TextEncoder().encode("second"));
          controller.close();
        },
      });
      return new Response(stream);
    });
    const { app } = setup({ upstream, fetch });
    const res = await fetch(new URL("/api/v1/items", serve(app.fetch)));
    const reader = res.body?.getReader();
    const next = async () => new TextDecoder().decode((await reader?.read())?.value);
    expect(await next()).toBe("first");
    gate.resolve();
    expect(await next()).toBe("second");
  });

  test("the API's request is cancelled when the browser goes away", async () => {
    const arrived = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const upstream = serve((req) => {
      req.signal.addEventListener("abort", () => cancelled.resolve());
      arrived.resolve();
      return new Promise(() => {});
    });
    const lines: string[] = [];
    const { app } = setup({ upstream, fetch, log: (_, msg) => lines.push(msg) });
    const browser = new AbortController();
    const url = new URL("/api/v1/items", serve(app.fetch));
    const request = fetch(url, { signal: browser.signal }).catch(() => "gone");
    await arrived.promise;
    browser.abort();
    expect(await request).toBe("gone");
    await cancelled.promise;
    expect(lines).toEqual([]);
  });

  test("a body over the limit is refused before all of it is sent", async () => {
    const { app, sent } = setup({ maxBodyBytes: 1000 });
    const res = await fetch(
      new URL(runPath, serve(app.fetch)),
      write({ body: "x".repeat(100_000) }),
    );
    expect(res.status).toBe(413);
    expect(sent).toEqual([]);
  });
});

test("with sign-in, a refresh's token reaches the API and its cookie the browser", async () => {
  const issuer = await startMockIssuer({ accessTokenTtl: 30 });
  try {
    const { app, signIn: signInOf, browser, session, editSession } = signInApp(issuer);
    const authorizations: (string | null)[] = [];
    mountProxy(app, {
      upstream: new URL("http://app-api"),
      origins: [ours],
      writes: [],
      log: discardLogger,
      token: signInOf.token,
      fetch: async (_, init) => {
        authorizations.push(new Headers(init.headers).get("authorization"));
        return new Response("ok");
      },
    });
    await signIn(issuer, browser);
    const before = (await session())?.accessToken;
    expect((await browser.request("/api/v1/items")).status).toBe(200);
    const after = (await session())?.accessToken;
    expect(after).not.toBe(before);
    expect(authorizations).toEqual([`Bearer ${after}`]);

    await editSession((s) => ({ ...s, accessTokenExpiresAt: epochSeconds() - 1 }));
    issuer.state = "down";
    expect((await browser.request("/api/v1/items")).status).toBe(503);
    expect(authorizations).toHaveLength(1);
  } finally {
    await issuer.stop();
  }
});
