import { hkdfSync } from "node:crypto";

export type Vars = Record<string, string | undefined>;

/** Every problem at once, so a bad deployment fails its first start with the whole list. */
export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`invalid configuration:\n  ${problems.join("\n  ")}`);
    this.name = "ConfigError";
  }
}

// Stands in for a URL that was missing or malformed. It never leaves
// loadConfig, which throws when any problem was reported.
const placeholder = "http://invalid.invalid";

/**
 * Reads environment variables and collects what is wrong with them instead of
 * throwing. A blank variable counts as missing.
 */
export class Env {
  readonly #vars: Vars;
  readonly #problems: string[] = [];

  constructor(vars: Vars) {
    this.#vars = vars;
  }

  get problems(): readonly string[] {
    return this.#problems;
  }

  problem(text: string): void {
    this.#problems.push(text);
  }

  optional(name: string): string | undefined {
    return this.#vars[name]?.trim() || undefined;
  }

  required(name: string): string {
    const value = this.optional(name);
    if (value === undefined) {
      this.problem(`${name} is required`);
    }
    return value ?? "";
  }

  /** A required absolute http or https URL. */
  url(name: string): URL {
    const raw = this.required(name);
    const url = URL.parse(raw);
    if (url?.protocol === "http:" || url?.protocol === "https:") {
      return url;
    }
    if (raw) {
      this.problem(`${name} must be an absolute http or https URL, got ${JSON.stringify(raw)}`);
    }
    return new URL(placeholder);
  }

  /** A url() that must be https, or http on localhost. */
  secureUrl(name: string, why = ""): URL {
    const url = this.url(name);
    if (url.protocol !== "https:" && !isLoopback(url) && url.origin !== placeholder) {
      this.problem(`${name} must be https${why} (http is allowed on localhost only)`);
    }
    return url;
  }
}

/** Runs read over vars, and throws one ConfigError when anything was wrong. */
export function loadConfig<T>(vars: Vars, read: (env: Env) => T): T {
  const env = new Env(vars);
  const config = read(env);
  if (env.problems.length > 0) {
    throw new ConfigError(env.problems);
  }
  return config;
}

export interface ServerConfig {
  port: number;
  /** The origin browsers use. Sign-in redirects and Origin checks are built from it. */
  publicUrl: URL;
  /** The app's API. The proxy forwards nowhere else. */
  apiUpstream: URL;
}

/** PORT, PUBLIC_URL and API_UPSTREAM. */
export function readServer(env: Env): ServerConfig {
  const port = Number(env.optional("PORT") ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    env.problem(`PORT must be a TCP port, got ${JSON.stringify(env.optional("PORT"))}`);
  }
  const apiUpstream = env.url("API_UPSTREAM");
  const publicUrl = env.secureUrl("PUBLIC_URL", ": the session cookie is Secure");
  if (publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash) {
    env.problem("PUBLIC_URL must be an origin with no path, query or fragment");
  }
  return { port, publicUrl, apiUpstream };
}

export interface SessionConfig {
  /** A256GCM keys, newest first: the first seals and any opens, so keys can be rotated. */
  sessionKeys: readonly Uint8Array[];
  sessionTtlSeconds: number;
}

const minKeyBytes = 32;

/**
 * UI_SESSION_KEYS and UI_SESSION_TTL. keyLabel goes into each key, so one app's
 * cookies never open in another. Changing it signs everyone out.
 */
export function readSession(env: Env, { keyLabel }: { keyLabel: string }): SessionConfig {
  const secrets = (env.optional("UI_SESSION_KEYS") ?? "")
    .split(",")
    .map((secret) => secret.trim())
    .filter(Boolean);
  if (secrets.length === 0) {
    env.problem("UI_SESSION_KEYS is required: a comma-separated list, newest first");
  }
  for (const [i, secret] of secrets.entries()) {
    if (new TextEncoder().encode(secret).length < minKeyBytes) {
      env.problem(`UI_SESSION_KEYS entry ${i + 1} is shorter than ${minKeyBytes} bytes`);
    }
  }

  const rawTtl = env.optional("UI_SESSION_TTL") ?? "8h";
  const sessionTtlSeconds = parseDuration(rawTtl) ?? 0;
  if (sessionTtlSeconds <= 0) {
    env.problem(
      `UI_SESSION_TTL must be a positive duration like 8h or 90m, got ${JSON.stringify(rawTtl)}`,
    );
  }
  return {
    sessionKeys: secrets.map((s) => new Uint8Array(hkdfSync("sha256", s, "", keyLabel, 32))),
    sessionTtlSeconds,
  };
}

const tokenAuthMethods = ["client_secret_post", "client_secret_basic"] as const;

/** How the client secret reaches the token endpoint (RFC 6749, section 2.3.1). */
export type TokenAuthMethod = (typeof tokenAuthMethods)[number];

export interface OidcConfig {
  issuer: URL;
  clientId: string;
  clientSecret: string;
  scopes: string;
  tokenAuthMethod: TokenAuthMethod;
  /** Extra authorize parameters an issuer needs, such as an audience. */
  authorizationParams: Record<string, string>;
}

/** The OIDC_* variables. */
export function readOidc(env: Env): OidcConfig {
  const issuer = env.secureUrl("OIDC_ISSUER");
  const clientId = env.required("OIDC_CLIENT_ID");
  const clientSecret = env.required("OIDC_CLIENT_SECRET");

  const scopes = env.optional("OIDC_SCOPES") ?? "openid profile email offline_access";
  if (!scopes.split(/\s+/).includes("openid")) {
    env.problem("OIDC_SCOPES must include openid");
  }

  const rawMethod = env.optional("OIDC_TOKEN_AUTH_METHOD") ?? "client_secret_post";
  const tokenAuthMethod = tokenAuthMethods.find((method) => method === rawMethod);
  if (!tokenAuthMethod) {
    env.problem(
      `OIDC_TOKEN_AUTH_METHOD must be one of ${tokenAuthMethods.join(", ")}, got ${JSON.stringify(rawMethod)}`,
    );
  }
  return {
    issuer,
    clientId,
    clientSecret,
    scopes,
    tokenAuthMethod: tokenAuthMethod ?? "client_secret_post",
    authorizationParams: readAuthorizationParams(env),
  };
}

// The sign-in flow sets these itself.
const reservedParams = new Set([
  "redirect_uri",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
  "response_type",
  "client_id",
]);

function readAuthorizationParams(env: Env): Record<string, string> {
  const name = "OIDC_AUTHORIZATION_PARAMS";
  const raw = env.optional(name);
  if (raw === undefined) {
    return {};
  }
  const parsed = parseJson(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    env.problem(`${name} must be a JSON object of string values`);
    return {};
  }
  const entries = Object.entries(parsed);
  const reserved = entries.map(([key]) => key).filter((key) => reservedParams.has(key));
  if (reserved.length > 0) {
    env.problem(`${name} may not set ${reserved.join(", ")}: the login flow sets them`);
  }
  const strings = entries.filter((e): e is [string, string] => typeof e[1] === "string");
  if (strings.length < entries.length) {
    const others = entries.filter(([, value]) => typeof value !== "string").map(([key]) => key);
    env.problem(`${name} values must be strings: ${others.join(", ")}`);
  }
  return Object.fromEntries(strings);
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** Reads a Go-style duration of h, m and s parts ("8h", "1h30m") into seconds. */
export function parseDuration(text: string): number | undefined {
  const match = /^(?=\d)(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!match) {
    return undefined;
  }
  const [, h = 0, m = 0, s = 0] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}
