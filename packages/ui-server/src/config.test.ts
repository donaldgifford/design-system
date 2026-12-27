import { describe, expect, test } from "bun:test";

import {
  ConfigError,
  type Env,
  loadConfig,
  parseDuration,
  readOidc,
  readServer,
  readSession,
  type Vars,
} from "./config";
import { testKey as key, validEnv } from "./fixtures/env";

const read = (env: Env) => ({
  ...readServer(env),
  ...readSession(env, { keyLabel: "app-ui session v1" }),
  oidc: readOidc(env),
});
const load = (extra: Vars = {}) => loadConfig({ ...validEnv, ...extra }, read);

function problemsOf(run: () => unknown): readonly string[] {
  try {
    run();
  } catch (e) {
    if (e instanceof ConfigError) {
      return e.problems;
    }
    throw e;
  }
  return [];
}
const problems = (extra: Vars) => problemsOf(() => load(extra));

describe("loadConfig", () => {
  test("a complete environment, with the defaults", () => {
    const config = load();
    expect(config.oidc.scopes).toBe("openid profile email offline_access");
    expect(config.oidc.tokenAuthMethod).toBe("client_secret_post");
    expect(config.oidc.authorizationParams).toEqual({});
    expect(config.sessionTtlSeconds).toBe(8 * 3600);
    expect(config.port).toBe(3000);
    expect(config.sessionKeys).toHaveLength(1);
    expect(config.sessionKeys[0]).toHaveLength(32);
  });

  test("a missing variable is reported once, and all of them together", () => {
    expect(problemsOf(() => loadConfig({}, read))).toEqual([
      "API_UPSTREAM is required",
      "PUBLIC_URL is required",
      "UI_SESSION_KEYS is required: a comma-separated list, newest first",
      "OIDC_ISSUER is required",
      "OIDC_CLIENT_ID is required",
      "OIDC_CLIENT_SECRET is required",
    ]);
  });

  test("the app's own problems join the package's in one error", () => {
    const run = () =>
      loadConfig({ ...validEnv, PORT: "0", APP_LINK: "ftp://x" }, (env) => ({
        ...read(env),
        link: env.url("APP_LINK"),
      }));
    expect(problemsOf(run)).toEqual([
      'PORT must be a TCP port, got "0"',
      'APP_LINK must be an absolute http or https URL, got "ftp://x"',
    ]);
  });
});

describe("readServer", () => {
  test("PUBLIC_URL is an https origin, http on localhost only", () => {
    expect(problems({ PUBLIC_URL: "http://app.example.com" })).toHaveLength(1);
    expect(problems({ PUBLIC_URL: "http://localhost:5173" })).toEqual([]);
    expect(problems({ PUBLIC_URL: "https://example.com/ui" })).toHaveLength(1);
  });

  test("malformed URLs and ports are refused", () => {
    expect(problems({ API_UPSTREAM: "not a url" })).toHaveLength(1);
    expect(problems({ PORT: "70000" })).toHaveLength(1);
  });
});

describe("readSession", () => {
  test("a short key is refused by position", () => {
    expect(problems({ UI_SESSION_KEYS: `${key},short` })).toEqual([
      "UI_SESSION_KEYS entry 2 is shorter than 32 bytes",
    ]);
  });

  test("keys derive distinctly, in order, and by label", () => {
    const { sessionKeys } = load({ UI_SESSION_KEYS: `${key}, ${"j".repeat(40)}` });
    expect(sessionKeys).toHaveLength(2);
    expect(sessionKeys[0]).not.toEqual(sessionKeys[1]);
    const other = loadConfig(validEnv, (env) => readSession(env, { keyLabel: "other" }));
    expect(other.sessionKeys[0]).not.toEqual(sessionKeys[0]);
  });

  test.each(["8 hours", "0h"])("UI_SESSION_TTL %p is refused", (ttl) => {
    expect(problems({ UI_SESSION_TTL: ttl })).toHaveLength(1);
  });
});

describe("readOidc", () => {
  test("client_secret_basic is accepted, any other method refused", () => {
    const basic = load({ OIDC_TOKEN_AUTH_METHOD: "client_secret_basic" });
    expect(basic.oidc.tokenAuthMethod).toBe("client_secret_basic");
    expect(problems({ OIDC_TOKEN_AUTH_METHOD: "private_key_jwt" })).toEqual([
      'OIDC_TOKEN_AUTH_METHOD must be one of client_secret_post, client_secret_basic, got "private_key_jwt"',
    ]);
  });

  test("authorization params are a JSON object of strings", () => {
    const params = { audience: "app-api", prompt: "login" };
    const { oidc } = load({ OIDC_AUTHORIZATION_PARAMS: JSON.stringify(params) });
    expect(oidc.authorizationParams).toEqual(params);
    for (const raw of ["not json", "[]", '"audience"', "null"]) {
      expect(problems({ OIDC_AUTHORIZATION_PARAMS: raw })).toEqual([
        "OIDC_AUTHORIZATION_PARAMS must be a JSON object of string values",
      ]);
    }
    expect(problems({ OIDC_AUTHORIZATION_PARAMS: '{"audience":1,"max_age":true}' })).toEqual([
      "OIDC_AUTHORIZATION_PARAMS values must be strings: audience, max_age",
    ]);
  });

  test("every reserved authorization param is refused, listed together", () => {
    const reserved =
      "redirect_uri, scope, state, nonce, code_challenge, code_challenge_method, response_type, client_id";
    const raw = JSON.stringify(Object.fromEntries(reserved.split(", ").map((k) => [k, "x"])));
    expect(problems({ OIDC_AUTHORIZATION_PARAMS: raw })).toEqual([
      `OIDC_AUTHORIZATION_PARAMS may not set ${reserved}: the login flow sets them`,
    ]);
  });

  test("the issuer is https, http on loopback only", () => {
    expect(problems({ OIDC_ISSUER: "http://idp.example.com/realms/app" })).toHaveLength(1);
    expect(problems({ OIDC_ISSUER: "http://127.0.0.1:8080/realms/app" })).toEqual([]);
  });

  test("scopes must include openid", () => {
    expect(problems({ OIDC_SCOPES: "profile email" })).toHaveLength(1);
  });
});

describe("parseDuration", () => {
  test.each([
    ["8h", 28800],
    ["90m", 5400],
    ["1h30m", 5400],
    ["45s", 45],
  ])("%s", (text, want) => {
    expect(parseDuration(text)).toBe(want);
  });

  test.each(["", "8", "h", "8d", "1h 30m", "x8h"])("refuses %p", (text) => {
    expect(parseDuration(text)).toBeUndefined();
  });
});
