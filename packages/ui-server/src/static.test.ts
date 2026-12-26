import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

import { mountStatic, type SecurityHeadersOptions, securityHeaders } from "./static";

let base: string;
let dir: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "ui-server-"));
  dir = join(base, "dist");
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html><div id=root></div>");
  writeFileSync(join(dir, "assets", "app-3f2a1b.js"), "console.log(1)");
  writeFileSync(join(dir, "favicon.svg"), "<svg/>");
  writeFileSync(join(base, "secret.txt"), "outside the root");
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

function appWith(signedIn: boolean | undefined): Hono {
  const app = new Hono();
  const signIn = { session: async () => (signedIn ? { sub: "u1" } : undefined) };
  mountStatic(app, {
    dir,
    publicPaths: ["/status"],
    ...(signedIn === undefined ? {} : { signIn }),
  });
  return app;
}

describe("static files", () => {
  test("hashed assets are cached for a year, and need no session", async () => {
    const res = await appWith(false).request("/assets/app-3f2a1b.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-type")).toContain("javascript");
  });

  test("a missing asset is a 404, not the app", async () => {
    expect((await appWith(true).request("/assets/gone-000000.js")).status).toBe(404);
  });

  test("files at the root of the build are cached briefly, and need no session", async () => {
    const res = await appWith(false).request("/favicon.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
  });

  test.each(["/", "/index.html", "/repositories/42", "/pulls?state=open"])(
    "%s is the page, never cached",
    async (path) => {
      const res = await appWith(true).request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("content-type")).toBe("text/html;charset=utf-8");
      expect(await res.text()).toContain("<div id=root>");
    },
  );

  test("without a session, a page goes to sign-in and keeps its path", async () => {
    const res = await appWith(false).request("/repositories/42?tab=runs");
    expect(res.status).toBe(302);
    const returnTo = encodeURIComponent("/repositories/42?tab=runs");
    expect(res.headers.get("location")).toBe(`/auth/login?return_to=${returnTo}`);
  });

  test("a public page needs no session", async () => {
    expect((await appWith(false).request("/status")).status).toBe(200);
  });

  test("without signIn, no page needs a session", async () => {
    expect((await appWith(undefined).request("/repositories/42")).status).toBe(200);
  });

  test.each([
    "/assets/..%2f..%2fsecret.txt",
    "/..%2fsecret.txt",
    "/assets/%2e%2e/%2e%2e/secret.txt",
    "/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
  ])("%s does not leave the build", async (path) => {
    expect(await (await appWith(true).request(path)).text()).not.toContain("outside the root");
  });

  test.each(["/auth/nope", "/ui/nope", "/api/nope", "/assets/%E0%A4%A"])(
    "%s never falls back to the page",
    async (path) => {
      expect((await appWith(true).request(path)).status).toBe(404);
    },
  );

  test("a missing build is a 503", async () => {
    const app = new Hono();
    mountStatic(app, { dir: join(base, "nowhere") });
    expect((await app.request("/")).status).toBe(503);
  });
});

describe("securityHeaders", () => {
  async function headersWith(options?: SecurityHeadersOptions, path = "/"): Promise<Headers> {
    const app = new Hono();
    app.use(securityHeaders(options));
    app.get("/", (c) => c.text("ok"));
    app.get("/throws", () => {
      throw new Error("expected in this test");
    });
    app.onError((_, c) => c.text("failed", 500));
    return (await app.request(path)).headers;
  }

  test.each(["/", "/missing", "/throws"])("%s carries them", async (path) => {
    const headers = await headersWith({}, path);
    expect(headers.get("content-security-policy")).toBe(
      "default-src 'self'; connect-src 'self'; script-src 'self'; base-uri 'self'; frame-ancestors 'none'",
    );
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe("same-origin");
  });

  test("imgSrc and styleSrc add to the policy", async () => {
    const headers = await headersWith({
      imgSrc: ["https://img.example.com"],
      styleSrc: ["'unsafe-inline'"],
    });
    const policy = headers.get("content-security-policy");
    expect(policy).toContain("; img-src 'self' https://img.example.com");
    expect(policy).toContain("; style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("script-src 'self';");
  });
});
