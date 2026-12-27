import { describe, expect, test } from "bun:test";
import { Hono } from "hono";

import { type HealthCheck, mountHealth, upstreamCheck } from "./health";
import { discardLogger } from "./log";

function request(path: string, checks: Record<string, HealthCheck>): Promise<Response> {
  const app = new Hono();
  mountHealth(app, { checks, log: discardLogger });
  return Promise.resolve(app.request(path));
}

const pass = async () => true;
const fail = async () => false;

describe("mountHealth", () => {
  test("/healthz is ok whatever the checks say", async () => {
    expect((await request("/healthz", { issuer: fail })).status).toBe(200);
  });

  test("/readyz is ready when every check passes", async () => {
    const res = await request("/readyz", { issuer: pass, upstream: pass });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ issuer: true, upstream: true });
  });

  test("/readyz names the check that failed, or threw", async () => {
    const failed = await request("/readyz", { issuer: fail, upstream: pass });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ issuer: false, upstream: true });

    const threw = await request("/readyz", { issuer: () => Promise.reject(new Error("x")) });
    expect(threw.status).toBe(503);
    expect(await threw.json()).toEqual({ issuer: false });
  });
});

describe("upstreamCheck", () => {
  function check(answer: () => Response) {
    const asked: string[] = [];
    let clock = 1_000_000;
    const run = upstreamCheck(new URL("http://app-api:80/ignored"), {
      log: discardLogger,
      now: () => clock,
      fetch: async (url) => {
        asked.push(url.toString());
        return answer();
      },
    });
    return {
      run,
      asked,
      tick: (ms: number) => {
        clock += ms;
      },
    };
  }

  test("asks the API's /healthz", async () => {
    const { run, asked } = check(() => new Response("ok"));
    expect(await run()).toBe(true);
    expect(asked).toEqual(["http://app-api/healthz"]);
  });

  test("an API that fails or can't be reached isn't ready", async () => {
    expect(await check(() => new Response("down", { status: 503 })).run()).toBe(false);
    const unreachable = check(() => {
      throw new TypeError("connection refused");
    });
    expect(await unreachable.run()).toBe(false);
  });

  test("a result is kept for 10 seconds", async () => {
    const { run, asked, tick } = check(() => new Response("ok"));
    await Promise.all([run(), run()]);
    tick(9_999);
    await run();
    expect(asked).toHaveLength(1);
    tick(1);
    await run();
    expect(asked).toHaveLength(2);
  });
});
