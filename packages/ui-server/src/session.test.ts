import { beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";

import { loadConfig, readSession } from "./config";
import { boopSession } from "./fixtures/boop-session";
import { validEnv } from "./fixtures/env";
import { epochSeconds, maxChunkBytes, maxSealedBytes, SealedCookie, type Session } from "./session";
import { Browser } from "./testing/browser";

const name = "app_session";
const keyA = "a".repeat(32);
const keyB = "b".repeat(32);

const keysOf = (secrets: string[], keyLabel = "app-ui session v1") =>
  loadConfig({ ...validEnv, UI_SESSION_KEYS: secrets.join(",") }, (env) =>
    readSession(env, { keyLabel }),
  ).sessionKeys;
const cookieWith = (...secrets: string[]) => new SealedCookie<Session>(name, keysOf(secrets));
const soon = () => epochSeconds() + 60;

const session = (extra: Partial<Session> = {}): Session => ({
  sub: "u1",
  name: "Grace",
  accessToken: "access-token-plaintext",
  accessTokenExpiresAt: soon(),
  refreshToken: "refresh-token-plaintext",
  expiresAt: soon(),
  ...extra,
});

describe("in the browser", () => {
  let value: Session;
  let browser: Browser;

  beforeEach(() => {
    const cookie = cookieWith(keyA);
    const app = new Hono();
    app.get("/write", async (c) => {
      await cookie.write(c, value, value.expiresAt);
      return c.text("ok");
    });
    app.get("/read", async (c) => c.json((await cookie.read(c)) ?? null));
    app.get("/clear", (c) => {
      cookie.clear(c);
      return c.text("ok");
    });
    value = session();
    browser = new Browser(app);
  });

  test("a session round-trips through one __Host- cookie", async () => {
    const [set = ""] = (await browser.request("/write")).headers.getSetCookie();
    expect(set).toStartWith("__Host-app_session=");
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(set).toContain(attribute);
    }
    expect(set).not.toContain("Domain");
    expect(await (await browser.request("/read")).json()).toEqual(value);
  });

  test("the value is an opaque JWE", async () => {
    await browser.request("/write");
    const token = browser.cookie("__Host-app_session") ?? "";
    expect(token.split(".")).toHaveLength(5);
    expect(token).not.toContain("plaintext");
  });

  test("a large session is split and put back together, and stale parts go", async () => {
    value = session({ idToken: "x".repeat(9000) });
    await browser.request("/write");
    expect([...browser.jar.keys()]).toEqual([0, 1, 2, 3].map((i) => `__Host-app_session.${i}`));
    for (const part of browser.jar.values()) {
      expect(part.length).toBeLessThanOrEqual(maxChunkBytes);
    }
    expect(await (await browser.request("/read")).json()).toEqual(value);

    value = session();
    await browser.request("/write");
    expect([...browser.jar.keys()]).toEqual(["__Host-app_session"]);
  });

  test("a session too large to send back is an error, not a cookie", async () => {
    const cookie = cookieWith(keyA);
    const app = new Hono();
    app.get("/write", async (c) => {
      await cookie.write(c, session({ idToken: "x".repeat(11_000) }), soon());
      return c.text("written");
    });
    let error = "";
    app.onError((err, c) => {
      error = err.message;
      return c.text("failed", 500);
    });
    const res = await app.request("/write");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(error).toContain(`over the limit of ${maxSealedBytes}`);
  });

  test("the largest cookie allowed still reaches a Bun server", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      const cookie = "x".repeat(maxSealedBytes + 200);
      expect((await fetch(server.url, { headers: { cookie } })).status).toBe(200);
    } finally {
      await server.stop(true);
    }
  });

  test("clear removes every part", async () => {
    value = session({ idToken: "x".repeat(9000) });
    await browser.request("/write");
    await browser.request("/clear");
    expect(browser.jar.size).toBe(0);
  });
});

describe("keys", () => {
  test("rotation: the old key still opens, the new key seals", async () => {
    const old = cookieWith(keyA);
    const rotated = cookieWith(keyB, keyA);
    expect(await rotated.open(await old.seal(session(), soon()))).toMatchObject({ sub: "u1" });

    const fresh = await rotated.seal(session(), soon());
    expect(await old.open(fresh)).toBeUndefined();
    expect(await cookieWith(keyB).open(fresh)).toMatchObject({ sub: "u1" });
  });

  test("an expired or tampered token does not open", async () => {
    const cookie = cookieWith(keyA);
    expect(await cookie.open(await cookie.seal(session(), epochSeconds() - 1))).toBeUndefined();

    const parts = (await cookie.seal(session(), soon())).split(".");
    parts[3] = `${parts[3]?.slice(0, -4)}AAAA`;
    expect(await cookie.open(parts.join("."))).toBeUndefined();
  });

  test("no keys is an error", () => {
    expect(() => new SealedCookie("x", [])).toThrow("at least one key");
  });
});

describe("the sealed name", () => {
  test("a login cookie under the session's name does not open", async () => {
    const login = new SealedCookie<{ state: string }>("app_login", keysOf([keyA]));
    const sealed = await login.seal({ state: "s" }, soon());
    expect(await login.open(sealed)).toEqual({ state: "s" });
    expect(await cookieWith(keyA).open(sealed)).toBeUndefined();
  });

  test("a session from before names were sealed in still opens", async () => {
    const keys = keysOf([validEnv.UI_SESSION_KEYS], boopSession.keyLabel);
    const cookie = new SealedCookie<Session>(boopSession.name, keys);
    expect(await cookie.open(boopSession.sealed)).toEqual({
      sub: "user-1",
      name: "Grace Hopper",
      accessToken: "fake-access-token",
      accessTokenExpiresAt: 1,
      refreshToken: "fake-refresh-token",
      idToken: "fake-id-token",
      expiresAt: 4102444800,
    });
  });
});
