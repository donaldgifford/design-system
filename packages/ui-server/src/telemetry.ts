import { httpInstrumentationMiddleware } from "@hono/otel";
import { context, propagation, type TextMapSetter, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { ExportResultCode, W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BatchSpanProcessor,
  ParentBasedSampler,
  type ReadableSpan,
  type Sampler,
  type SpanExporter,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import type { MiddlewareHandler } from "hono";

import { ConfigError, type Vars } from "./config";
import type { Logger } from "./log";
import { requestUrl } from "./request-url";

const rootSamplers = {
  always_on: () => new AlwaysOnSampler(),
  always_off: () => new AlwaysOffSampler(),
  traceidratio: (ratio: number) => new TraceIdRatioBasedSampler(ratio),
} satisfies Record<string, (ratio: number) => Sampler>;

type RootSampler = keyof typeof rootSamplers;

/** The names OTEL_TRACES_SAMPLER takes. "parentbased_" follows the caller's choice. */
export type SamplerName = RootSampler | `parentbased_${RootSampler}`;

export interface TelemetryOptions {
  /** The service's name in traces. OTEL_SERVICE_NAME overrides it. */
  serviceName: string;
  log: Logger;
  /**
   * What applies when the environment names no sampler, or no ratio. Without
   * it, every request is traced, as OpenTelemetry's own default is.
   */
  defaultSampler?: { name: SamplerName; ratio?: number };
  /** How long shutdown may take to send what is buffered. 5 seconds by default. */
  shutdownMs?: number;
  /** Stands in for the OTLP exporter in tests. */
  exporter?: SpanExporter;
}

export interface Telemetry {
  /** Whether spans are exported. */
  readonly enabled: boolean;
  /** Sends what is buffered and stops. It never rejects. Call it on SIGTERM. */
  shutdown(): Promise<void>;
}

/**
 * How long stopping may take. The exporter retries for longer than that, and
 * the app's grace period may be over by then.
 */
const defaultShutdownMs = 5000;

/** The only protocol the package has an exporter for. */
const httpProtobuf = "http/protobuf";

const off: Telemetry = { enabled: false, shutdown: () => Promise.resolve() };

/**
 * Starts tracing from the standard OTEL_* variables. With no OTLP endpoint, or
 * with OTEL_TRACES_EXPORTER=none, nothing starts and the app runs untraced.
 *
 * Pass process.env: the OTLP exporter reads its endpoint, headers and
 * certificates from there itself.
 */
export function startTelemetry(vars: Vars, options: TelemetryOptions): Telemetry {
  const { serviceName, log } = options;
  const kind = vars.OTEL_TRACES_EXPORTER?.trim().toLowerCase() || "otlp";
  if (
    kind === "none" ||
    !(vars.OTEL_EXPORTER_OTLP_ENDPOINT || vars.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)
  ) {
    return off;
  }
  const protocol =
    vars.OTEL_EXPORTER_OTLP_TRACES_PROTOCOL || vars.OTEL_EXPORTER_OTLP_PROTOCOL || httpProtobuf;
  if (kind !== "otlp" || protocol !== httpProtobuf) {
    // Tracing is optional, so the app still runs.
    log("warn", `tracing is off: only otlp over ${httpProtobuf} is supported`, {
      exporter: kind,
      protocol,
    });
    return off;
  }

  const exporter = options.exporter ?? new OTLPTraceExporter();
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": serviceName }).merge(
      detectResources({ detectors: [envDetector] }),
    ),
    sampler: samplerFrom(vars, options.defaultSampler),
    spanProcessors: [new BatchSpanProcessor({ exporter: guard(exporter, log) })],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  // Trace context only. Nothing here sets baggage, so propagating it would only
  // pass on whatever the caller sent.
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  log("info", "tracing is on", { protocol });

  return {
    enabled: true,
    async shutdown() {
      try {
        await withTimeout(provider.shutdown(), options.shutdownMs ?? defaultShutdownMs);
      } catch (err) {
        // The app is stopping. Traces that can't be sent mustn't fail that.
        log("warn", "the last traces weren't sent", { error: String(err) });
      } finally {
        trace.disable();
        propagation.disable();
        context.disable();
      }
    },
  };
}

/**
 * A span for each request, continuing the caller's trace. It records the
 * method, the route's pattern, the status and an error's type: never the path or
 * query, which can name a repository, nor headers or bodies. Mount it first.
 */
export function tracing(): MiddlewareHandler {
  return httpInstrumentationMiddleware({
    captureActiveRequests: false,
    // This is read before routing, so the pattern isn't known. http.route has it.
    getUrlFull: (c) => requestUrl(c).origin,
  });
}

const headerSetter: TextMapSetter<Headers> = {
  set: (headers, name, value) => headers.set(name, value),
};

/** Adds the current span's trace headers, for the proxy's propagate option. */
export function injectTraceContext(headers: Headers): void {
  propagation.inject(context.active(), headers, headerSetter);
}

/** The sampler OTEL_TRACES_SAMPLER and OTEL_TRACES_SAMPLER_ARG name. */
export function samplerFrom(
  vars: Vars,
  defaultSampler: TelemetryOptions["defaultSampler"] = { name: "parentbased_always_on" },
): Sampler {
  const name = vars.OTEL_TRACES_SAMPLER?.trim().toLowerCase() || defaultSampler.name;
  const root = name.replace(/^parentbased_/, "");
  if (!isRootSampler(root)) {
    throw new ConfigError([`OTEL_TRACES_SAMPLER ${JSON.stringify(name)} is not a sampler`]);
  }
  const arg = vars.OTEL_TRACES_SAMPLER_ARG?.trim();
  const ratio = arg ? Number(arg) : (defaultSampler.ratio ?? 1);
  if (!(ratio >= 0 && ratio <= 1)) {
    throw new ConfigError([`OTEL_TRACES_SAMPLER_ARG must be a ratio from 0 to 1, got ${arg}`]);
  }
  const sampler = rootSamplers[root](ratio);
  return root === name ? sampler : new ParentBasedSampler({ root: sampler });
}

const isRootSampler = (name: string): name is RootSampler => Object.hasOwn(rootSamplers, name);

async function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(new Error(`timed out after ${ms} ms`)), ms);
  try {
    await Promise.race([work, timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Removes what errors say, which can hold a path or a query. The error's type
 * stays, and the app's own log has the rest.
 */
function dropErrorMessages(spans: readonly ReadableSpan[]): void {
  for (const { events, status } of spans) {
    delete status.message;
    for (const { attributes } of events) {
      delete attributes?.["exception.message"];
      delete attributes?.["exception.stacktrace"];
    }
  }
}

/** Logs the first failed export, so a wrong endpoint shows, and no later ones. */
function guard(exporter: SpanExporter, log: Logger): SpanExporter {
  let failed = false;
  return {
    export(spans, done) {
      dropErrorMessages(spans);
      exporter.export(spans, (result) => {
        if (result.code !== ExportResultCode.SUCCESS && !failed) {
          failed = true;
          log("warn", "exporting traces failed; later failures aren't logged", {
            error: String(result.error ?? "unknown"),
          });
        }
        done(result);
      });
    },
    forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
    shutdown: () => exporter.shutdown(),
  };
}
