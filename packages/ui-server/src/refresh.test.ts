// SignIn.token: each path through the "Token refresh" flowchart in DESIGN-0001.
// The issuers here rotate refresh tokens, so each one works once.
import { afterEach, expect, test } from "bun:test";

import { signInApp } from "./fixtures/signin-app";
import { epochSeconds } from "./session";
import { type MockIssuer, signIn, startMockIssuer } from "./testing";

let issuer: MockIssuer;

afterEach(() => issuer.stop());

/** Someone signed in, with ttl seconds left on their access token. */
async function signedIn(ttl: number) {
  issuer = await startMockIssuer({ accessTokenTtl: ttl });
  const app = signInApp(issuer);
  await signIn(issuer, app.browser);
  return app;
}

const expired = <S extends object>(session: S) => ({
  ...session,
  accessTokenExpiresAt: epochSeconds() - 1,
});

const statuses = (responses: Response[]) => responses.map((res) => res.status);

test("no session is none", async () => {
  issuer = await startMockIssuer();
  const { browser } = signInApp(issuer);
  expect((await browser.request("/token")).status).toBe(401);
  browser.jar.set("__Host-app_session", "forged");
  expect((await browser.request("/token")).status).toBe(401);
});

test("a token with more than a minute left is used as it is", async () => {
  const { browser, session } = await signedIn(300);
  const res = await browser.request("/token");
  expect(await res.text()).toBe((await session())?.accessToken ?? "missing");
  expect(issuer.refreshes).toBe(0);
});

test("a token with less is renewed, and the session's end stays", async () => {
  const { browser, session, editSession } = await signedIn(30);
  await editSession((s) => ({ ...s, expiresAt: s.expiresAt - 1000 }));
  const before = await session();
  const res = await browser.request("/token");
  const after = await session();
  expect(await res.text()).toBe(after?.accessToken ?? "missing");
  expect(after?.accessToken).not.toBe(before?.accessToken);
  expect(after?.refreshToken).not.toBe(before?.refreshToken);
  expect(after?.expiresAt).toBe(before?.expiresAt ?? 0);
  expect(issuer.refreshes).toBe(1);
});

test("six calls at once near expiry make one refresh, and all succeed", async () => {
  const { browser, warnings } = await signedIn(30);
  const calls = Array.from({ length: 6 }, () => browser.request("/token"));
  const responses = await Promise.all(calls);
  expect(statuses(responses)).toEqual([200, 200, 200, 200, 200, 200]);
  expect(new Set(await Promise.all(responses.map((res) => res.text()))).size).toBe(1);
  expect(issuer.refreshes).toBe(1);
  expect(warnings()).toEqual([]);
});

test("a call sent with the old cookie, after the refresh, gets its result", async () => {
  const { browser, session, editSession } = await signedIn(30);
  await editSession(expired);
  const old = new Map(browser.jar);
  await browser.request("/token");
  const renewed = (await session())?.accessToken;
  for (const [name, value] of old) {
    browser.jar.set(name, value);
  }
  expect(await (await browser.request("/token")).text()).toBe(renewed ?? "missing");
  expect(issuer.refreshes).toBe(1);
});

test.each(["refusing", "down"] as const)(
  "a token that still works is used while the issuer is %s",
  async (state) => {
    const { browser, session } = await signedIn(30);
    const before = await session();
    issuer.state = state;
    const res = await browser.request("/token");
    expect(res.status).toBe(200);
    expect(before).toBeTruthy();
    expect(await session()).toEqual(before);
  },
);

test("the same when the session has no refresh token", async () => {
  const { browser, editSession } = await signedIn(30);
  await editSession(({ refreshToken: _, ...s }) => s);
  expect((await browser.request("/token")).status).toBe(200);
  await editSession(expired);
  expect((await browser.request("/token")).status).toBe(401);
});

test("expired and refused is none, asked once, and the cookie stays", async () => {
  const { browser, editSession, session, warnings } = await signedIn(30);
  await editSession(expired);
  issuer.state = "refusing";
  expect((await browser.request("/token")).status).toBe(401);
  expect((await browser.request("/token")).status).toBe(401);
  expect(await session()).toBeTruthy();
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0]).toMatchObject({
    msg: "token refresh failed",
    attrs: { issuer: "refused", error: "invalid_grant" },
  });
});

test.each(["down", "busy"] as const)(
  "expired and the issuer %s is unavailable, and works once it is back",
  async (state) => {
    const { browser, editSession } = await signedIn(30);
    await editSession(expired);
    issuer.state = state;
    expect((await browser.request("/token")).status).toBe(503);
    issuer.state = "up";
    expect((await browser.request("/token")).status).toBe(200);
  },
);

test("the same when the issuer can't be connected to", async () => {
  const { browser, editSession } = await signedIn(30);
  await editSession(expired);
  await issuer.stop();
  expect((await browser.request("/token")).status).toBe(503);
});

test("a session past its end is none, and is never refreshed", async () => {
  const { browser, editSession } = await signedIn(30);
  await editSession((s) => ({ ...s, expiresAt: epochSeconds() - 1 }));
  expect((await browser.request("/token")).status).toBe(401);
  expect(issuer.refreshes).toBe(0);
});

test.each([
  ["still valid, both servers answer", false, [200, 200]],
  ["expired, the slower one answers 401 and keeps the cookie", true, [200, 401]],
] as const)("two servers and a token %s", async (_, isExpired, expected) => {
  const first = await signedIn(30);
  if (isExpired) {
    await first.editSession(expired);
  }
  // A second process: the same keys and cookies, and nothing shared in memory.
  const second = signInApp(issuer);
  for (const [name, value] of first.browser.jar) {
    second.browser.jar.set(name, value);
  }
  const responses = await Promise.all([
    first.browser.request("/token"),
    second.browser.request("/token"),
  ]);
  expect(statuses(responses).sort()).toEqual([...expected]);
  expect(issuer.refreshes).toBe(1);
  expect(await first.session()).toBeTruthy();
  expect(await second.session()).toBeTruthy();
});
