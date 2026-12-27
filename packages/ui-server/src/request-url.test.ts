// Bun gives a request with no Host header a URL that is only a path.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connect } from "node:net";
import { ExportResultCode } from "@opentelemetry/core";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";

import { signInApp } from "./fixtures/signin-app";
import { discardLogger } from "./log";
import { mountProxy } from "./proxy";
import { mountStatic } from "./static";
import { startTelemetry, type Telemetry, tracing } from "./telemetry";
import { type MockIssuer, startMockIssuer } from "./testing";

let issuer: MockIssuer;
let server: Bun.Server<undefined>;
let telemetry: Telemetry;
const spans: ReadableSpan[] = [];
const forwarded: string[] = [];

beforeAll(async () => {
  issuer = await startMockIssuer();
  telemetry = startTelemetry(
    { OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector.example" },
    {
      serviceName: "app-ui",
      log: discardLogger,
      exporter: {
        export(batch, done) {
          spans.push(...batch);
          done({ code: ExportResultCode.SUCCESS });
        },
        shutdown: () => Promise.resolve(),
      },
    },
  );
  const { app, signIn } = signInApp(issuer, { middleware: [tracing()] });
  mountProxy(app, {
    upstream: new URL("http://app-api"),
    origins: [],
    writes: [],
    publicReads: ["/api/v1/status"],
    log: discardLogger,
    token: signIn.token,
    fetch: async (url) => {
      forwarded.push(url.href);
      return new Response("ok");
    },
  });
  mountStatic(app, { dir: import.meta.dir, signIn });
  server = Bun.serve({ port: 0, fetch: app.fetch });
});

afterAll(() => Promise.all([server.stop(true), issuer.stop(), telemetry.shutdown()]));

/** The whole answer to a GET sent with no Host header. */
function get(path: string): Promise<string> {
  const answer = Promise.withResolvers<string>();
  let text = "";
  const socket = connect(server.port ?? 0, "127.0.0.1", () => {
    socket.write(`GET ${path} HTTP/1.0\r\n\r\n`);
  });
  socket.on("data", (data) => {
    text += data;
    socket.end();
  });
  socket.on("error", answer.reject);
  socket.on("close", () => answer.resolve(text));
  return answer.promise;
}

test("the proxy, sign-in and pages work, and the path decides the route", async () => {
  expect(await get("/api/v1/status")).toContain(" 200 ");
  expect(forwarded).toEqual(["http://app-api/api/v1/status"]);
  expect(await get("/api/v1/items")).toContain(" 401 ");
  expect(await get("/auth/callback?code=secret&state=x")).toContain(" 400 ");

  // Hono once dropped the first segment, and so served this as the API.
  const page = await get("/x/api/v1/status?q=secret");
  expect(page).toContain(" 302 ");
  expect(page).toContain("return_to=%2Fx%2Fapi%2Fv1%2Fstatus");
  expect(forwarded).toHaveLength(1);

  await telemetry.shutdown();
  expect(spans).toHaveLength(4);
  const recorded = JSON.stringify(spans.map(({ name, attributes }) => ({ name, attributes })));
  expect(recorded).not.toMatch(/secret|v1/);
});
