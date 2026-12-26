import { afterEach, describe, expect, test } from "bun:test";
import { SpanKind } from "@opentelemetry/api";
import { ExportResultCode } from "@opentelemetry/core";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import { Hono } from "hono";

import { ConfigError, type Vars } from "./config";
import { signInApp } from "./fixtures/signin-app";
import { discardLogger, type Logger } from "./log";
import { mountProxy } from "./proxy";
import {
  injectTraceContext,
  samplerFrom,
  startTelemetry,
  type Telemetry,
  type TelemetryOptions,
  tracing,
} from "./telemetry";
import { signIn, startMockIssuer } from "./testing";

const endpoint = { OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.example:4318" };

/** Keeps what it exports, after shutdown too, which is what sends the batch. */
function recorder(): SpanExporter & { spans: ReadableSpan[] } {
  const spans: ReadableSpan[] = [];
  return {
    spans,
    export(batch, done) {
      spans.push(...batch);
      done({ code: ExportResultCode.SUCCESS });
    },
    shutdown: () => Promise.resolve(),
  };
}

let running: Telemetry | undefined;

function start(vars: Vars, options: Partial<TelemetryOptions> = {}): Telemetry {
  running = startTelemetry(vars, { serviceName: "app-ui", log: discardLogger, ...options });
  return running;
}

afterEach(async () => {
  await running?.shutdown();
  running = undefined;
});

/** An app with a traced proxy, and the headers its API received. */
function tracedApp() {
  const received: Headers[] = [];
  const app = new Hono();
  app.use(tracing());
  mountProxy(app, {
    upstream: new URL("http://app-api"),
    origins: [],
    writes: [],
    log: discardLogger,
    propagate: injectTraceContext,
    fetch: async (_, init) => {
      received.push(new Headers(init.headers));
      return new Response("ok");
    },
  });
  return { app, received };
}

describe("startTelemetry", () => {
  test.each([
    ["no endpoint", {}, 0],
    ["the exporter set to none", { ...endpoint, OTEL_TRACES_EXPORTER: "none" }, 0],
    ["another exporter", { ...endpoint, OTEL_TRACES_EXPORTER: "zipkin" }, 1],
    ["grpc", { ...endpoint, OTEL_EXPORTER_OTLP_PROTOCOL: "grpc" }, 1],
  ])("%s: nothing is exported, and the app runs", async (_, vars, warnings) => {
    const exporter = recorder();
    const lines: string[] = [];
    const telemetry = start(vars, { exporter, log: (level) => lines.push(level) });
    expect(telemetry.enabled).toBe(false);
    const { app, received } = tracedApp();
    expect((await app.request("/api/v1/items")).status).toBe(200);
    expect(received[0]?.has("traceparent")).toBe(false);
    await telemetry.shutdown();
    expect(exporter.spans).toEqual([]);
    expect(lines).toEqual(Array(warnings).fill("warn"));
  });

  test("the service's name can be overridden by the environment", async () => {
    const names: unknown[] = [];
    const before = process.env.OTEL_SERVICE_NAME;
    for (const override of [undefined, "renamed"]) {
      if (override) {
        process.env.OTEL_SERVICE_NAME = override;
      }
      const exporter = recorder();
      const telemetry = start(endpoint, { exporter });
      await tracedApp().app.request("/api/x");
      await telemetry.shutdown();
      names.push(exporter.spans[0]?.resource.attributes["service.name"]);
    }
    if (before === undefined) {
      delete process.env.OTEL_SERVICE_NAME;
    } else {
      process.env.OTEL_SERVICE_NAME = before;
    }
    expect(names).toEqual(["app-ui", "renamed"]);
  });

  test("exports protobuf over http, and shuts down cleanly when that fails", async () => {
    const requests: string[] = [];
    let status = 200;
    const collector = Bun.serve({
      port: 0,
      fetch(req) {
        requests.push(`${new URL(req.url).pathname} ${req.headers.get("content-type")}`);
        return new Response(null, { status });
      },
    });
    const vars = { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url.href };
    const before = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    // The exporter reads its endpoint from here itself.
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = collector.url.href;
    try {
      const warnings: unknown[] = [];
      const log: Logger = (level, msg) => level === "warn" && warnings.push(msg);
      for (status of [200, 404]) {
        const telemetry = start(vars, { log });
        await tracedApp().app.request("/api/x");
        await telemetry.shutdown();
      }
      expect(requests).toEqual(Array(2).fill("/v1/traces application/x-protobuf"));
      expect(warnings).toEqual([
        "exporting traces failed; later failures aren't logged",
        "the last traces weren't sent",
      ]);
    } finally {
      if (before === undefined) {
        delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      } else {
        process.env.OTEL_EXPORTER_OTLP_ENDPOINT = before;
      }
      await collector.stop(true);
    }
  });
});

test("only the first failed export is logged", async () => {
  let exports = 0;
  const failing: SpanExporter = {
    export(_, done) {
      exports++;
      done({ code: ExportResultCode.FAILED, error: new Error("refused") });
    },
    shutdown: () => Promise.resolve(),
  };
  const errors: unknown[] = [];
  const log: Logger = (_, msg, attrs) => msg.startsWith("exporting") && errors.push(attrs?.error);
  const telemetry = start(endpoint, { exporter: failing, log });
  const { app } = tracedApp();
  // More spans than fit in one batch of 512.
  await Promise.all(Array.from({ length: 600 }, () => app.request("/api/x")));
  await telemetry.shutdown();
  expect(exports).toBeGreaterThan(1);
  expect(errors).toEqual(["Error: refused"]);
});

test("a collector that never answers doesn't hold up shutdown", async () => {
  const silent: SpanExporter = { export: () => {}, shutdown: () => Promise.resolve() };
  const lines: unknown[] = [];
  const log: Logger = (level, msg, attrs) => level === "warn" && lines.push([msg, attrs?.error]);
  const telemetry = start(endpoint, { exporter: silent, log, shutdownMs: 20 });
  await tracedApp().app.request("/api/x");
  await telemetry.shutdown();
  expect(lines).toEqual([["the last traces weren't sent", "Error: timed out after 20 ms"]]);
});

describe("a traced request", () => {
  test("starts a trace that the API's request carries", async () => {
    const exporter = recorder();
    const telemetry = start(endpoint, { exporter });
    const { app, received } = tracedApp();
    await app.request("/api/v1/items");
    await telemetry.shutdown();

    const [span, ...others] = exporter.spans;
    expect(others).toEqual([]);
    expect(span?.kind).toBe(SpanKind.SERVER);
    const { traceId, spanId } = span?.spanContext() ?? {};
    expect(received[0]?.get("traceparent")).toBe(`00-${traceId}-${spanId}-01`);
  });

  test("continues the caller's trace, and passes on none of its baggage", async () => {
    const exporter = recorder();
    const telemetry = start(endpoint, { exporter });
    const { app, received } = tracedApp();
    const traceId = "0af7651916cd43dd8448eb211c80319c";
    await app.request("/api/v1/items", {
      headers: { traceparent: `00-${traceId}-b7ad6b7169203331-01`, baggage: "caller=1" },
    });
    await telemetry.shutdown();
    expect(exporter.spans[0]?.spanContext().traceId).toBe(traceId);
    expect(received[0]?.get("traceparent")).toStartWith(`00-${traceId}-`);
    expect(received[0]?.get("traceparent")).not.toContain("b7ad6b7169203331");
    expect(received[0]?.has("baggage")).toBe(false);
  });

  test("no span holds a path, query, header or body", async () => {
    const exporter = recorder();
    const telemetry = start(endpoint, { exporter });
    const issuer = await startMockIssuer();
    try {
      const { app, browser, signIn: signInOf } = signInApp(issuer, { middleware: [tracing()] });
      mountProxy(app, {
        upstream: new URL("http://app-api"),
        origins: [browser.origin],
        writes: [{ method: "POST", path: "/api/v1/items/{id}/run" }],
        log: discardLogger,
        token: signInOf.token,
        propagate: injectTraceContext,
        fetch: () => Promise.reject(new TypeError("no route to secret-host")),
      });
      app.get("/pages/:name", (c) => c.text("secret-answer"));
      app.get("/broken/:name", (c) => {
        throw new RangeError(`failed for ${c.req.url}`);
      });
      app.onError((_, c) => c.text("failed", 500));
      await signIn(issuer, browser, "/secret-return?q=secret-query");
      await browser.request("/pages/secret-path?q=secret-query", {
        headers: { "x-secret": "secret-header" },
      });
      await browser.request("/api/v1/secret-path?q=secret-query");
      await browser.request("/api/v1/items/secret-path/run", {
        method: "POST",
        headers: { origin: browser.origin },
        body: "secret-body",
      });
      await browser.request("/broken/secret-path?q=secret-query");
      await browser.request("/secret-missing");
    } finally {
      await telemetry.shutdown();
      await issuer.stop();
    }

    const names = exporter.spans.map((span) => span.name);
    expect(names.slice(0, 6)).toEqual([
      "GET /auth/login",
      "GET /auth/callback",
      "GET /pages/:name",
      "GET /api/*",
      "POST /api/*",
      "GET /broken/:name",
    ]);
    expect(names).toHaveLength(7);
    const exported = exporter.spans.map(({ name, attributes, events, links, status }) => ({
      name,
      attributes,
      events,
      links,
      status,
    }));
    const text = JSON.stringify(exported);
    expect(text).toContain('"url.full":"https://app.example.com"');
    expect(text).toContain('"http.route":"/pages/:name"');
    expect(text).toContain('"exception.type":"RangeError"');
    expect(text).not.toMatch(/secret|code=|state=/);
  });
});

describe("samplerFrom", () => {
  const tenth = { name: "parentbased_traceidratio", ratio: 0.1 } as const;

  test.each([
    [{}, undefined, "ParentBased{root=AlwaysOnSampler,"],
    [{}, tenth, "ParentBased{root=TraceIdRatioBased{0.1},"],
    [{ OTEL_TRACES_SAMPLER_ARG: "0.5" }, tenth, "ParentBased{root=TraceIdRatioBased{0.5},"],
    [{ OTEL_TRACES_SAMPLER: "always_on" }, tenth, "AlwaysOnSampler"],
    [{ OTEL_TRACES_SAMPLER: "always_off" }, undefined, "AlwaysOffSampler"],
    [{ OTEL_TRACES_SAMPLER: "traceidratio" }, undefined, "TraceIdRatioBased{1}"],
    [{ OTEL_TRACES_SAMPLER: "parentbased_always_off" }, tenth, "ParentBased{root=AlwaysOff"],
  ])("%o with the default %o", (vars: Vars, defaultSampler, expected) => {
    expect(samplerFrom(vars, defaultSampler).toString()).toStartWith(expected);
  });

  test.each([
    { OTEL_TRACES_SAMPLER: "sometimes" },
    { OTEL_TRACES_SAMPLER: "parentbased_toString" },
    { OTEL_TRACES_SAMPLER: "traceidratio", OTEL_TRACES_SAMPLER_ARG: "2" },
    { OTEL_TRACES_SAMPLER: "traceidratio", OTEL_TRACES_SAMPLER_ARG: "half" },
  ])("refuses %o", (vars) => {
    expect(() => samplerFrom(vars)).toThrow(ConfigError);
  });
});
