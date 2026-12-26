import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { decodeJwt } from "jose";

import { type MockIssuer, type MockIssuerOptions, startMockIssuer } from "./mock-issuer";

let issuer: MockIssuer;

const start = async (options: MockIssuerOptions = {}) => {
  issuer = await startMockIssuer(options);
};

afterEach(() => issuer.stop());

const client = { client_id: "app-ui", client_secret: "client-secret" };
const redirect_uri = "http://127.0.0.1/cb";

const grant = (form: Record<string, string>) =>
  fetch(new URL("/token", issuer.url), {
    method: "POST",
    body: new URLSearchParams({ ...client, ...form }),
  });

async function signInAs(cookie?: string): Promise<{ access_token: string; refresh_token: string }> {
  const code_verifier = "v".repeat(43);
  const authorize = new URL("/authorize", issuer.url);
  authorize.search = new URLSearchParams({
    redirect_uri,
    state: "s",
    nonce: "n",
    code_challenge: createHash("sha256").update(code_verifier).digest("base64url"),
  }).toString();
  const res = await fetch(authorize, {
    redirect: "manual",
    headers: cookie ? { cookie } : {},
  });
  const code = new URL(res.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const tokens = await grant({
    grant_type: "authorization_code",
    code,
    code_verifier,
    redirect_uri,
  });
  return (await tokens.json()) as { access_token: string; refresh_token: string };
}

const refresh = (refresh_token: string) => grant({ grant_type: "refresh_token", refresh_token });

describe("users", () => {
  const options: MockIssuerOptions = {
    apiAudience: "app-api",
    user: { groups: ["staff"] },
    users: {
      viewer: { sub: "user-2", name: "Ada Lovelace", groups: ["team-web"] },
      ci: { sub: "ci-1", name: "CI", groups: [], claims: { owner: "acme", groups: ["forged"] } },
    },
  };

  test.each([
    ["no cookie is the default user", undefined, "user-1", ["staff"]],
    ["a known user is that user", "mock_user=viewer", "user-2", ["team-web"]],
    ["an unknown user is the default user", "mock_user=nobody", "user-1", ["staff"]],
  ])("%s", async (_, cookie, sub, groups) => {
    await start(options);
    const claims = decodeJwt((await signInAs(cookie)).access_token);
    expect(claims).toMatchObject({ sub, groups });
  });

  test("a user's claims join its access token, under the standard ones", async () => {
    await start(options);
    const claims = decodeJwt((await signInAs("mock_user=ci")).access_token);
    expect(claims).toMatchObject({ owner: "acme", groups: [] });
  });
});

describe("refresh tokens", () => {
  test("work once by default", async () => {
    await start();
    const { refresh_token } = await signInAs();
    expect((await refresh(refresh_token)).status).toBe(200);
    expect((await refresh(refresh_token)).status).toBe(400);
    expect(issuer.refreshes).toBe(1);
  });

  test("stay valid without rotation", async () => {
    await start({ rotateRefreshTokens: false });
    const { refresh_token } = await signInAs();
    expect((await refresh(refresh_token)).status).toBe(200);
    expect((await refresh(refresh_token)).status).toBe(200);
  });
});

test("the issuer can refuse, go down and come back", async () => {
  await start({ rotateRefreshTokens: false });
  const { refresh_token } = await signInAs();
  issuer.state = "refusing";
  expect(await (await refresh(refresh_token)).json()).toEqual({ error: "invalid_grant" });
  issuer.state = "down";
  expect((await refresh(refresh_token)).status).toBe(503);
  issuer.state = "up";
  expect((await refresh(refresh_token)).status).toBe(200);
});
