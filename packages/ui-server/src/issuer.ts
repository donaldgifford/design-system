import * as client from "openid-client";

import { isLoopback, type OidcConfig } from "./config";
import type { Logger } from "./log";

/**
 * For each call. Bun drops a request that has had no answer for 10 seconds, and
 * one request can need two calls: discovery, then its own.
 */
const timeoutSeconds = 4;

/**
 * How a call to the issuer ended. "refused" is the issuer's answer, and asking
 * again won't change it. "unavailable" is no usable answer: try again later.
 */
export type Outcome<T> = { kind: "ok"; value: T } | { kind: "refused" } | { kind: "unavailable" };

/**
 * The OIDC issuer. It is discovered on the first call that needs it. A failed
 * discovery is forgotten, so the next call tries again.
 */
export class Issuer {
  #configuration: Promise<client.Configuration> | undefined;

  constructor(
    private readonly config: OidcConfig,
    private readonly log: Logger,
  ) {}

  /** Runs call against the issuer. A failure is logged as message, and never thrown. */
  async attempt<T>(
    message: string,
    call: (issuer: client.Configuration) => Promise<T>,
  ): Promise<Outcome<T>> {
    try {
      return { kind: "ok", value: await call(await this.#discovered()) };
    } catch (err) {
      const kind = isUnavailable(err) ? "unavailable" : "refused";
      this.log("warn", message, { issuer: kind, ...reason(err) });
      return { kind };
    }
  }

  #discovered(): Promise<client.Configuration> {
    this.#configuration ??= this.#discover().catch((err: unknown) => {
      this.#configuration = undefined;
      throw err;
    });
    return this.#configuration;
  }

  #discover(): Promise<client.Configuration> {
    const { issuer, clientId, clientSecret, tokenAuthMethod } = this.config;
    const auth =
      tokenAuthMethod === "client_secret_basic"
        ? client.ClientSecretBasic(clientSecret)
        : client.ClientSecretPost(clientSecret);
    // The config refuses plain http except on loopback, for development.
    const plainHttp = issuer.protocol === "http:" && isLoopback(issuer);
    return client.discovery(issuer, clientId, clientSecret, auth, {
      timeout: timeoutSeconds,
      execute: plainHttp ? [client.allowInsecureRequests] : [],
    });
  }
}

/** OAuth errors that say to try again (RFC 6749, section 4.1.2.1; RFC 8628). */
const passingErrors = new Set(["temporarily_unavailable", "server_error", "slow_down"]);

/**
 * Whether err means the issuer couldn't be reached, didn't answer in OAuth's
 * terms, such as a gateway's 502 page, or said to try again later.
 */
function isUnavailable(err: unknown): boolean {
  if (err instanceof client.ResponseBodyError) {
    return err.status >= 500 || err.status === 429 || passingErrors.has(err.error);
  }
  if (err instanceof client.ClientError) {
    return (
      err.code === undefined ||
      ["OAUTH_TIMEOUT", "OAUTH_PARSE_ERROR"].includes(err.code) ||
      err.cause instanceof Response
    );
  }
  // What fetch throws when the connection fails.
  return err instanceof TypeError;
}

/** What to log: the issuer's own error code when it gave one, and never a token. */
function reason(err: unknown): Record<string, unknown> {
  if (err instanceof client.ResponseBodyError || err instanceof client.AuthorizationResponseError) {
    return { error: err.error, description: err.error_description };
  }
  // openid-client wraps what went wrong, such as a failed DNS lookup.
  const cause = err instanceof client.ClientError ? err.cause : undefined;
  return {
    error: String(err),
    ...(cause instanceof Error ? { cause: String(cause) } : {}),
    ...(cause instanceof Response ? { status: cause.status } : {}),
  };
}
