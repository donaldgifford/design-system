import { resolve, sep } from "node:path";
import type { Context, Hono, MiddlewareHandler } from "hono";

import { requestUrl } from "./request-url";

export interface SecurityHeadersOptions {
  /** Where images may load from besides the app, such as "https://img.example.com". */
  imgSrc?: readonly string[];
  /** What styles may use besides the app's own files, such as "'unsafe-inline'". */
  styleSrc?: readonly string[];
}

/**
 * Sets the security headers on every response, the proxy's too. The page loads
 * from and talks to its own origin only, and is never framed.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): MiddlewareHandler {
  // No form-action: browsers may apply it to redirects, and sign-out is a form
  // that redirects to the issuer.
  const directives = [
    "default-src 'self'",
    "connect-src 'self'",
    "script-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ];
  if (options.imgSrc?.length) {
    directives.push(`img-src 'self' ${options.imgSrc.join(" ")}`);
  }
  if (options.styleSrc?.length) {
    directives.push(`style-src 'self' ${options.styleSrc.join(" ")}`);
  }
  const policy = directives.join("; ");

  return async (c, next) => {
    await next();
    c.header("content-security-policy", policy);
    c.header("x-content-type-options", "nosniff");
    // Not no-referrer: Chrome then sends "Origin: null" on a form POST to our
    // own origin, and the Origin checks would refuse it.
    c.header("referrer-policy", "same-origin");
  };
}

// Paths of server routes. The page never answers under them, so a typo there
// is a 404, not the app.
const serverPrefixes = ["/api/", "/auth/", "/ui/", "/assets/"];

export interface StaticOptions {
  /** The app's build, with index.html and assets/. */
  dir: string;
  /** Who is signed in. Without it, no page needs a session. */
  signIn?: { session(c: Context): Promise<unknown> };
  /** Pages that need no session, such as "/status". */
  publicPaths?: readonly string[];
}

/**
 * Serves the app's build. Hashed assets are cached for a year and index.html
 * never, so a deploy shows on the next load. Any other GET gets the page, or
 * goes to sign-in first. Mount it last: it answers everything left over.
 */
export function mountStatic(app: Hono, options: StaticOptions): void {
  const root = resolve(options.dir);
  const publicPaths = new Set(options.publicPaths);

  app.get("/assets/*", async (c) => {
    const file = await fileUnder(root, c.req.path);
    return file ? send(c, file, "public, max-age=31536000, immutable") : c.notFound();
  });

  app.get("*", async (c) => {
    const { path } = c.req;
    if (serverPrefixes.some((prefix) => path.startsWith(prefix))) {
      return c.notFound();
    }
    // Files at the root of the build, such as the favicon, have no hash in
    // their names, so they are cached briefly.
    if (path !== "/" && path !== "/index.html") {
      const file = await fileUnder(root, path);
      if (file) {
        return send(c, file, "public, max-age=3600");
      }
    }
    if (options.signIn && !publicPaths.has(path) && !(await options.signIn.session(c))) {
      const url = requestUrl(c);
      const returnTo = encodeURIComponent(url.pathname + url.search);
      return c.redirect(`/auth/login?return_to=${returnTo}`, 302);
    }
    const index = await fileUnder(root, "/index.html");
    return index ? send(c, index, "no-cache") : c.text("the UI build is missing", 503);
  });
}

type StaticFile = ReturnType<typeof Bun.file>;

function send(c: Context, file: StaticFile, cacheControl: string): Response {
  return c.body(file.stream(), 200, {
    "cache-control": cacheControl,
    "content-type": file.type,
  });
}

/** The file at urlPath, or undefined when it is missing, malformed or outside root. */
async function fileUnder(root: string, urlPath: string): Promise<StaticFile | undefined> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  const full = resolve(root, `.${decoded}`);
  if (decoded.includes("\0") || !full.startsWith(root + sep)) {
    return undefined;
  }
  const file = Bun.file(full);
  return (await file.exists()) ? file : undefined;
}
