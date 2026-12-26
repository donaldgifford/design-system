import type { Hono } from "hono";

import type { UpstreamFetch } from "./fetch";
import type { Logger } from "./log";

/** Resolves to whether something the server depends on is ready. */
export type HealthCheck = () => Promise<boolean>;

export interface HealthOptions {
  /** By name, as /readyz reports them. */
  checks: Record<string, HealthCheck>;
  log: Logger;
}

/** Adds /healthz (the process is up) and /readyz (every check passes). */
export function mountHealth(app: Hono, { checks, log }: HealthOptions): void {
  const run = async ([name, check]: [string, HealthCheck]): Promise<[string, boolean]> => {
    try {
      return [name, await check()];
    } catch (err) {
      log("warn", "readiness check failed", { check: name, error: String(err) });
      return [name, false];
    }
  };

  app.get("/healthz", (c) => c.text("ok"));
  app.get("/readyz", async (c) => {
    const results = await Promise.all(Object.entries(checks).map(run));
    const ready = results.every(([, ok]) => ok);
    return c.json(Object.fromEntries(results), ready ? 200 : 503, { "cache-control": "no-store" });
  });
}

const cacheMs = 10_000;
const timeoutMs = 2_000;

export interface UpstreamCheckOptions {
  log: Logger;
  /** Stands in for fetch, in tests. */
  fetch?: UpstreamFetch;
  now?: () => number;
}

/**
 * Asks the API's /healthz. A result is kept for 10 seconds, so a burst of
 * probes costs the API one request.
 */
export function upstreamCheck(upstream: URL, options: UpstreamCheckOptions): HealthCheck {
  const { log, fetch: send = fetch, now = Date.now } = options;
  const url = new URL("/healthz", upstream.origin);
  let cached: { result: Promise<boolean>; at: number } | undefined;

  const ask = async (): Promise<boolean> => {
    try {
      return (await send(url, { method: "GET", signal: AbortSignal.timeout(timeoutMs) })).ok;
    } catch (err) {
      log("warn", "api upstream health probe failed", { error: String(err) });
      return false;
    }
  };

  return () => {
    if (!cached || now() - cached.at >= cacheMs) {
      cached = { result: ask(), at: now() };
    }
    return cached.result;
  };
}
