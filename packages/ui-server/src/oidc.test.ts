import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { decodeJwt } from "jose";

import { cookies, signInApp } from "./fixtures/signin-app";
import { discardLogger } from "./log";
import { createSignIn, groupsOf, noAccessPage } from "./oidc";
import { epochSeconds, SealedCookie } from "./session";
import { type MockIssuer, type MockIssuerOptions, signIn, startMockIssuer } from "./testing";

const sessionName = `__Host-${cookies.session}`;
const origin = "https://app.example.com";

let issuer: MockIssuer;
const started: MockIssuer[] = [];

/** An issuer of the test's own, to take down or to configure. */
async function ownIssuer(options?: MockIssuerOptions): Promise<MockIssuer> {
  const own = await startMockIssuer(options);
  started.push(own);
  return own;
}

beforeAll(async () => {
  issuer = await ownIssuer();
});

afterAll(() => Promise.all(started.map((own) => own.stop())));

const locationOf = (res: Response) => new URL(res.headers.get("location") ?? "", origin);
const pathOf = (url: URL) => `${url.pathname}${url.search}`;

describe("/auth/login", () => {
  test("redirects with PKCE, state and nonce, and nothing else by default", async () => {
    const { browser, loginCookies } = signInApp(issuer);
    const res = await browser.request("/auth/login");
    expect(res.status).toBe(302);
    const to = locationOf(res);
    expect(to.origin).toBe(issuer.url.origin);
    expect(to.search.replace(/(state|nonce|code_challenge)=[^&]+/g, "$1=*")).toBe(
      "?redirect_uri=https%3A%2F%2Fapp.example.com%2Fauth%2Fcallback" +
        "&scope=openid+profile+email+offline_access&code_challenge=*&code_challenge_method=S256" +
        "&state=*&nonce=*&client_id=app-ui&response_type=code",
    );
    const state = to.searchParams.get("state") ?? "";
    expect(loginCookies()).toEqual([`__Host-app_login_${state.slice(0, 8)}`]);
  });

  test("sends the operator's parameters, which can't replace the flow's own", async () => {
    const { config, browser, session } = signInApp(issuer, {
      env: { OIDC_AUTHORIZATION_PARAMS: '{"audience":"app-api"}' },
    });
    // The config refuses this one, so it is set after loading.
    config.oidc.authorizationParams.state = "forged";
    const { login } = await signIn(issuer, browser);
    const query = locationOf(login).searchParams;
    expect(query.get("audience")).toBe("app-api");
    expect(query.getAll("state")).toHaveLength(1);
    expect(query.get("state")).not.toBe("forged");
    expect(decodeJwt((await session())?.accessToken ?? "").aud).toContain("app-api");
  });

  test("keeps five attempts, and a sixth deletes the others", async () => {
    const { browser, loginCookies } = signInApp(issuer);
    browser.jar.set("__Host-app_login_other_app", "kept");
    for (let i = 0; i < 5; i++) {
      await browser.request("/auth/login");
    }
    expect(loginCookies()).toHaveLength(6);
    await browser.request("/auth/login");
    expect(loginCookies()).toHaveLength(2);
    expect(browser.cookie("__Host-app_login_other_app")).toBe("kept");
  });

  test("is a 503 to try again later while the issuer is down, then works", async () => {
    const own = await ownIssuer();
    own.state = "down";
    const { browser, signIn: signInOf, warnings } = signInApp(own);
    const res = await browser.request("/auth/login");
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("10");
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).toMatchObject({
      msg: "sign-in could not start",
      attrs: { issuer: "unavailable", status: 503 },
    });
    expect(await signInOf.ready()).toBe(false);

    own.state = "up";
    expect(await signInOf.ready()).toBe(true);
    expect((await browser.request("/auth/login")).status).toBe(302);
  });
});

describe("/auth/callback", () => {
  test("sets the session and returns to the page asked for", async () => {
    const { browser, session, loginCookies } = signInApp(issuer);
    const { callback } = await signIn(issuer, browser, "/pulls?state=open");
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/pulls?state=open");
    expect(loginCookies()).toEqual([]);

    const cookie = callback.headers.getSetCookie().find((c) => c.startsWith(`${sessionName}=`));
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(cookie).toContain(attribute);
    }
    expect(cookie).not.toContain("Domain");

    const signedIn = await session();
    expect(signedIn).toMatchObject({ sub: "user-1", name: "Grace Hopper" });
    expect(signedIn?.refreshToken).toBeTruthy();
    expect(signedIn?.idToken).toBeTruthy();
    expect((signedIn?.expiresAt ?? 0) - epochSeconds()).toBeGreaterThan(8 * 3600 - 5);
    expect(issuer.authMethods.at(-1)).toBe("client_secret_post");
  });

  test("two tabs can sign in at once", async () => {
    const { browser } = signInApp(issuer);
    const first = await browser.request("/auth/login?return_to=/a");
    const second = await browser.request("/auth/login?return_to=/b");
    for (const [login, path] of [
      [first, "/a"],
      [second, "/b"],
    ] as const) {
      const back = await issuer.authorize(locationOf(login).href);
      const res = await browser.request(pathOf(back));
      expect(res.headers.get("location")).toBe(path);
    }
  });

  test("never returns to another origin", async () => {
    for (const evil of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      const { callback } = await signIn(issuer, signInApp(issuer).browser, evil);
      expect(callback.headers.get("location")).toBe("/");
    }
  });

  test("refuses a forged state, and one never started here", async () => {
    const { browser } = signInApp(issuer);
    const back = await issuer.authorize(locationOf(await browser.request("/auth/login")).href);
    const state = back.searchParams.get("state") ?? "";
    for (const forged of ["forged", `${state.slice(0, 8)}forged`, ""]) {
      back.searchParams.set("state", forged);
      expect((await browser.request(pathOf(back))).status).toBe(400);
    }
    expect(browser.cookie(sessionName)).toBeUndefined();

    // None of that spoiled the real one.
    back.searchParams.set("state", state);
    expect((await browser.request(pathOf(back))).status).toBe(302);
  });

  test("a duplicate callback shares the first one's exchange", async () => {
    const { browser, warnings } = signInApp(issuer);
    const back = await issuer.authorize(locationOf(await browser.request("/auth/login")).href);
    const before = issuer.authMethods.length;
    const both = await Promise.all([pathOf(back), pathOf(back)].map((p) => browser.request(p)));
    for (const res of both) {
      expect(res.status).toBe(302);
      expect(res.headers.getSetCookie().join()).toContain(`${sessionName}=`);
    }
    expect(issuer.authMethods.length - before).toBe(1);
    expect(warnings()).toEqual([]);
  });

  test("a failed exchange is a 400, and logs the issuer's error code", async () => {
    const own = await ownIssuer();
    const { browser, warnings } = signInApp(own);
    const back = await own.authorize(locationOf(await browser.request("/auth/login")).href);
    own.state = "refusing";
    expect((await browser.request(pathOf(back))).status).toBe(400);
    expect(browser.cookie(sessionName)).toBeUndefined();
    expect(warnings()[0]).toMatchObject({
      msg: "sign-in callback rejected",
      attrs: { issuer: "refused", error: "invalid_grant" },
    });
  });

  test("an error from the issuer's page is a 400 too", async () => {
    const { browser, warnings } = signInApp(issuer);
    const back = await issuer.authorize(locationOf(await browser.request("/auth/login")).href);
    back.searchParams.delete("code");
    back.searchParams.set("error", "access_denied");
    expect((await browser.request(pathOf(back))).status).toBe(400);
    expect(warnings()[0]?.attrs).toMatchObject({ error: "access_denied" });
  });

  test("is a 503 while the issuer is down, and reloading then finishes it", async () => {
    const own = await ownIssuer();
    const { browser } = signInApp(own);
    const back = await own.authorize(locationOf(await browser.request("/auth/login")).href);
    own.state = "down";
    expect((await browser.request(pathOf(back))).status).toBe(503);
    own.state = "up";
    expect((await browser.request(pathOf(back))).status).toBe(302);
  });

  test("finishes a sign-in started by a server from before this package", async () => {
    const { config, browser, loginCookies } = signInApp(issuer);
    const back = await issuer.authorize(locationOf(await browser.request("/auth/login")).href);
    // The same attempt, under the one name every attempt used to have.
    const [name = ""] = loginCookies();
    const sealedAs = (cookie: string) => new SealedCookie<object>(cookie, config.sessionKeys);
    const attempt = await sealedAs(name.replace("__Host-", "")).open(browser.cookie(name) ?? "");
    browser.jar.delete(name);
    browser.jar.set(
      "__Host-app_login",
      await sealedAs("app_login").seal(attempt ?? {}, epochSeconds() + 60),
    );
    expect((await browser.request(pathOf(back))).status).toBe(302);
    expect(loginCookies()).toEqual([]);
  });

  test("client_secret_basic authenticates at the token endpoint", async () => {
    const { browser } = signInApp(issuer, {
      env: { OIDC_TOKEN_AUTH_METHOD: "client_secret_basic" },
    });
    expect((await signIn(issuer, browser)).callback.status).toBe(302);
    expect(issuer.authMethods.at(-1)).toBe("client_secret_basic");
  });
});

test("an access token with no stated lifetime works", async () => {
  for (const apiAudience of [undefined, "app-api"]) {
    const own = await ownIssuer({ accessTokenTtl: null, ...(apiAudience ? { apiAudience } : {}) });
    const { browser, session } = signInApp(own);
    await signIn(own, browser);
    const left = ((await session())?.accessTokenExpiresAt ?? 0) - epochSeconds();
    expect(left).toBeWithin(295, 301);
    expect((await browser.request("/token")).status).toBe(200);
  }
});

describe("extra and admit", () => {
  const grace = { sub: "user-1", name: "Grace <b>", groups: ["users"] };

  test("extra's fields are in the session, and follow a refresh", async () => {
    const own = await ownIssuer({ apiAudience: "app-api", user: grace, accessTokenTtl: 30 });
    let refreshed = false;
    const { browser, session } = signInApp(own, {
      extra: ({ accessToken, claims }) => ({
        groups: refreshed ? ["changed"] : groupsOf(accessToken),
        issuer: String(claims.iss),
      }),
      admit: ({ groups }) => groups.includes("users") || "no",
    });

    expect((await signIn(own, browser)).callback.status).toBe(302);
    expect(await session()).toMatchObject({ groups: ["users"], issuer: own.url.origin });
    refreshed = true;
    await browser.request("/token");
    expect(await session()).toMatchObject({ groups: ["changed"], issuer: own.url.origin });
  });

  test("extra decides the session's type, with no type arguments", async () => {
    const { config, browser } = signInApp(issuer);
    await signIn(issuer, browser);
    const own = createSignIn({
      config,
      cookies,
      log: discardLogger,
      extra: () => ({ groups: ["users"] }),
      admit: ({ groups, sub }) => groups.includes(sub) || "no",
    });
    const app = new Hono();
    app.get("/groups", async (c) => {
      const groups: string[] | undefined = (await own.session(c))?.groups;
      return c.json({ groups: groups ?? "none" });
    });
    // This session is from before the app had extra, so the field is missing.
    const headers = { cookie: `${sessionName}=${browser.cookie(sessionName)}` };
    expect(await (await app.request("/groups", { headers })).json()).toEqual({ groups: "none" });
  });

  test("extra can't replace the session's own fields", async () => {
    const { browser, session } = signInApp(issuer, { extra: () => ({ sub: "someone-else" }) });
    await signIn(issuer, browser);
    expect((await session())?.sub).toBe("user-1");
  });

  test("someone not admitted gets the page, and no session", async () => {
    const own = await ownIssuer({ apiAudience: "app-api", user: grace });
    let allowed = true;
    const { browser } = signInApp(own, {
      admit: ({ name }) => allowed || noAccessPage({ app: "Widgets", name, groups: ["admins"] }),
    });
    await signIn(own, browser);
    expect(browser.cookie(sessionName)).toBeTruthy();

    allowed = false;
    const { callback } = await signIn(own, browser);
    expect(callback.status).toBe(403);
    expect(callback.headers.get("content-type")).toContain("text/html");
    expect(await callback.text()).toContain("signed in as Grace &lt;b&gt;,");
    expect(browser.cookie(sessionName)).toBeUndefined();
  });
});

describe("/auth/logout", () => {
  const post = { method: "POST", headers: { origin } };

  test("is refused from another origin, or with none", async () => {
    const { browser } = signInApp(issuer);
    await signIn(issuer, browser);
    for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, {}]) {
      const res = await browser.request("/auth/logout", { method: "POST", headers });
      expect(res.status).toBe(403);
    }
    expect(browser.cookie(sessionName)).toBeTruthy();
  });

  test("revokes the refresh token, clears the session and signs out at the issuer", async () => {
    const { browser, session } = signInApp(issuer);
    await signIn(issuer, browser);
    const before = await session();
    const res = await browser.request("/auth/logout", post);
    expect(res.status).toBe(303);
    expect(browser.cookie(sessionName)).toBeUndefined();
    expect(issuer.revoked).toContain(before?.refreshToken ?? "missing");

    const to = locationOf(res);
    expect(to.origin + to.pathname).toBe(`${issuer.url.origin}/logout`);
    expect(Object.fromEntries(to.searchParams)).toEqual({
      client_id: "app-ui",
      post_logout_redirect_uri: `${origin}/`,
      id_token_hint: before?.idToken ?? "missing",
    });
  });

  test("a session without an ID token still signs out at the issuer", async () => {
    const { browser, editSession } = signInApp(issuer);
    await signIn(issuer, browser);
    await editSession(({ idToken: _, ...session }) => session);
    const to = locationOf(await browser.request("/auth/logout", post));
    expect(to.pathname).toBe("/logout");
    expect(to.searchParams.get("client_id")).toBe("app-ui");
    expect(to.searchParams.has("id_token_hint")).toBe(false);
  });

  test("with client_id, the ID token is never stored or sent", async () => {
    const own = await ownIssuer({ accessTokenTtl: 30 });
    const { browser, session, editSession } = signInApp(own, { signOut: "client_id" });
    await signIn(own, browser);
    expect(await session()).not.toHaveProperty("idToken");
    await browser.request("/token");
    expect(own.refreshes).toBe(1);
    expect(await session()).not.toHaveProperty("idToken");

    // Such as a session from before the app switched.
    await editSession((s) => ({ ...s, idToken: "old" }));
    const to = locationOf(await browser.request("/auth/logout", post));
    expect(to.searchParams.has("id_token_hint")).toBe(false);
  });

  test("clears the session when the issuer is down", async () => {
    const own = await ownIssuer();
    const { browser } = signInApp(own);
    await signIn(own, browser);
    own.state = "down";
    const res = await browser.request("/auth/logout", post);
    expect(res.status).toBe(303);
    expect(browser.cookie(sessionName)).toBeUndefined();
  });

  test("also revokes a token that a request still running has just renewed", async () => {
    const own = await ownIssuer({ accessTokenTtl: 30 });
    const { browser, session } = signInApp(own);
    await signIn(own, browser);
    const before = new Map(browser.jar);
    const old = (await session())?.refreshToken ?? "missing";
    await browser.request("/token");
    const renewed = (await session())?.refreshToken ?? "missing";
    expect(renewed).not.toBe(old);

    // The renewed cookie has not reached the browser when it signs out.
    browser.jar.clear();
    for (const [name, value] of before) {
      browser.jar.set(name, value);
    }
    await browser.request("/auth/logout", post);
    expect(own.revoked.toSorted()).toEqual([old, renewed].sort());
  });

  test("doesn't wait long for an issuer that never answers", async () => {
    const own = await ownIssuer();
    const { browser } = signInApp(own);
    await signIn(own, browser);
    own.state = "silent";
    const start = performance.now();
    const res = await browser.request("/auth/logout", post);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(locationOf(res).pathname).toBe("/logout");
    expect(browser.cookie(sessionName)).toBeUndefined();
  });

  test("goes home when nobody was signed in and the issuer can't be found", async () => {
    const own = await ownIssuer();
    own.state = "down";
    const res = await signInApp(own).browser.request("/auth/logout", post);
    expect(res.headers.get("location")).toBe("/");
  });
});
