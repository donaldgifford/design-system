# ui-server

The server in front of an app built on the
[design system](https://github.com/donaldgifford/design-system): sign-in
through an OIDC issuer, sessions, a proxy to the app's API, static files,
health checks and tracing.

The package is `@donaldgifford/ui-server`. It runs on [Bun](https://bun.sh) and
[Hono](https://hono.dev), and has no build step: Bun runs its TypeScript as it
is. An app keeps its own `app.ts`, `main.ts`, write list and routes, and takes
the rest from here.

> **Status:** 0.x, published to npmjs.org. Expect breaking changes
> between minor versions until 1.0. The design is
> [DESIGN-0001](https://github.com/donaldgifford/design-system/tree/main/docs/design).

## Installing it

The package is public on [npmjs.org](https://www.npmjs.com/package/@donaldgifford/ui-server),
so it needs no `.npmrc` and no token. Install it at an exact version:

```sh
bun add --exact @donaldgifford/ui-server hono
```

An app that is traced also needs the packages `./telemetry` imports. Without
them everything else still works:

```sh
bun add @hono/otel @opentelemetry/api @opentelemetry/context-async-hooks \
  @opentelemetry/core @opentelemetry/exporter-trace-otlp-proto \
  @opentelemetry/resources @opentelemetry/sdk-trace
```

It is a runtime dependency, unlike the design system, so an image's runtime
stage installs it too. That needs no secret:

```dockerfile
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
```

`0.1.0-next.0` was first published to GitHub Packages. An app that installed
it from there removes the `@donaldgifford:registry` and
`//npm.pkg.github.com/:_authToken` lines from its `.npmrc`, drops the
`NPM_TOKEN` build secret, and regenerates `bun.lock`, which records the old
registry's URLs.

## A whole app

`server/app.ts`:

```ts
import { join } from "node:path";
import { loadConfig, readOidc, readServer, readSession, type Vars } from "@donaldgifford/ui-server/config";
import { mountHealth, upstreamCheck } from "@donaldgifford/ui-server/health";
import type { Logger } from "@donaldgifford/ui-server/log";
import { createSignIn } from "@donaldgifford/ui-server/oidc";
import { mountProxy, type Operation } from "@donaldgifford/ui-server/proxy";
import { mountStatic, securityHeaders } from "@donaldgifford/ui-server/static";
import { injectTraceContext, tracing } from "@donaldgifford/ui-server/telemetry";
import { Hono } from "hono";

export const readConfig = (vars: Vars) =>
  loadConfig(vars, (env) => ({
    ...readServer(env),
    ...readSession(env, { keyLabel: "widgets session v1" }),
    oidc: readOidc(env),
    docsUrl: env.optional("DOCS_URL"), // the app's own
  }));

export const writes: Operation[] = [{ method: "POST", path: "/api/v1/widgets/{id}/run" }];

export function createApp(config: ReturnType<typeof readConfig>, log: Logger): Hono {
  const app = new Hono();
  const signIn = createSignIn({
    config,
    log,
    cookies: { session: "widgets_session", login: "widgets_login" },
  });

  app.use(tracing());
  app.use(securityHeaders());
  mountHealth(app, {
    log,
    checks: { issuer: signIn.ready, upstream: upstreamCheck(config.apiUpstream, { log }) },
  });
  signIn.mount(app);
  app.get("/ui/config", (c) => c.json({ docsUrl: config.docsUrl })); // the app's own
  mountProxy(app, {
    log,
    upstream: config.apiUpstream,
    origins: [config.publicUrl.origin],
    token: signIn.token,
    writes,
    propagate: injectTraceContext,
  });
  mountStatic(app, { dir: join(import.meta.dir, "../dist"), signIn });
  return app;
}
```

The order matters. `tracing()` goes first, so it sees every request.
`mountStatic` goes last, because it answers everything left over.

`server/main.ts`:

```ts
import { ConfigError } from "@donaldgifford/ui-server/config";
import { jsonLogger as log } from "@donaldgifford/ui-server/log";
import { startTelemetry } from "@donaldgifford/ui-server/telemetry";

import { createApp, readConfig } from "./app";

try {
  const config = readConfig(process.env);
  const telemetry = startTelemetry(process.env, { serviceName: "widgets-ui", log });
  const server = Bun.serve({ port: config.port, fetch: createApp(config, log).fetch });
  log("info", "listening", { port: config.port });

  process.once("SIGTERM", async () => {
    await server.stop();
    await telemetry.shutdown();
    process.exit(0);
  });
} catch (err) {
  if (err instanceof ConfigError) {
    log("error", "invalid configuration", { problems: err.problems });
    process.exit(1);
  }
  throw err;
}
```

## Modules

Import subpaths. There is no barrel.

| Import | What |
| --- | --- |
| `./config` | `loadConfig`, `readServer`, `readSession`, `readOidc`: the environment, with every problem reported at once |
| `./oidc` | `createSignIn`: `/auth/login`, `/auth/callback`, `/auth/logout` and the token for a request. `noAccessPage` and `groupsOf` for apps that check groups |
| `./proxy` | `mountProxy`: `/api/*` to one API |
| `./static` | `mountStatic` and `securityHeaders` |
| `./health` | `mountHealth` (`/healthz`, `/readyz`) and `upstreamCheck` |
| `./telemetry` | `startTelemetry`, `tracing`, `injectTraceContext` |
| `./session` | `SealedCookie` and the `Session` type |
| `./log`, `./redirect` | `jsonLogger`, `discardLogger`; `safeReturnPath` |
| `./testing` | `startMockIssuer`, `Browser`, `signIn`, `checkWrites`. For tests and local development only |

### Configuration

| Variable | Read by | |
| --- | --- | --- |
| `PUBLIC_URL` | `readServer` | Required. The origin browsers use, over https except on localhost |
| `API_UPSTREAM` | `readServer` | Required. The app's API |
| `PORT` | `readServer` | 3000 |
| `UI_SESSION_KEYS` | `readSession` | Required. Comma-separated, newest first, 32 bytes or more each. The first seals and any opens |
| `UI_SESSION_TTL` | `readSession` | `8h`. How long a session lasts from sign-in |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | `readOidc` | Required |
| `OIDC_SCOPES` | `readOidc` | `openid profile email offline_access` |
| `OIDC_TOKEN_AUTH_METHOD` | `readOidc` | `client_secret_post`, or `client_secret_basic` |
| `OIDC_AUTHORIZATION_PARAMS` | `readOidc` | A JSON object of extra parameters, such as an audience |
| `OTEL_*` | `startTelemetry` | The standard variables. With no OTLP endpoint, nothing is traced |

An app reads its own variables from the same `Env`: `env.optional`,
`env.required`, `env.url`, and `env.problem` for anything else that is wrong.

### `createSignIn`

| Option | |
| --- | --- |
| `cookies` | The names of the session and login cookies, without `__Host-` |
| `extra` | The app's own session fields, from the access token and the ID token's claims. It runs at sign-in and at each refresh |
| `admit` | Who may use the app: `true`, or the HTML to show instead. It runs at sign-in only, since the API is what enforces access |
| `signOut` | `id_token_hint` by default. `client_id` keeps the ID token out of the cookie and the URL, but the issuer may ask the user to confirm |

An app that lets in certain groups:

```ts
const signIn = createSignIn({
  config,
  log,
  cookies: { session: "widgets_session", login: "widgets_login" },
  extra: ({ accessToken }) => ({ groups: groupsOf(accessToken) }),
  admit: ({ name, groups }) =>
    groups.includes("widgets-users") ||
    noAccessPage({ app: "Widgets", name, groups: ["widgets-users"] }),
});

app.get("/ui/me", async (c) => {
  const session = await signIn.session(c);
  return session ? c.json({ name: session.name, groups: session.groups }) : c.json(null, 401);
});
```

Signing out is a form that posts to `/auth/logout`, from the app's own pages.

### `mountProxy`

| Option | |
| --- | --- |
| `writes` | Required. The writes to forward, as in the API's contract. `[]` forwards none |
| `origins` | Where a write may come from: the app's own origin |
| `token` | `signIn.token`. Leave it out for an app with no sign-in |
| `publicReads` | Paths anyone may read. They are forwarded without a token |
| `callerBearer` | `false`. Whether a script may use its own Bearer token |
| `maxBodyBytes` | 1 MiB. The largest write body |
| `propagate` | `injectTraceContext`, for a traced app |

What the proxy refuses, it answers as an RFC 9457 problem with a `type` and a
`request_id`:

| Status | `type` | When |
| --- | --- | --- |
| 401 | `unauthorized` | Nobody is signed in, or the session can't be renewed |
| 403 | `forbidden` | The write isn't listed, or comes from another origin |
| 413 | `content_too_large` | The body is over the limit |
| 502 | `bad_gateway` | The API can't be reached |
| 503 | `unavailable` | The token has expired and the issuer can't be reached. The session is kept |

Hold the write list to the API's contract with a test, so a new write has to be
allowed or refused by name:

```ts
test("every write in the contract is allowed or refused", async () => {
  const document = Bun.YAML.parse(await Bun.file("../api/openapi.yaml").text());
  expect(checkWrites(document as OpenApiDocument, { allowed: writes, refused })).toEqual([]);
});
```

### `mountStatic` and `securityHeaders`

`mountStatic` serves `dir`. A page asked for without a session goes to sign-in,
except on `publicPaths`. Leave `signIn` out and no page needs a session.

`securityHeaders` allows the app's own origin only. `imgSrc` and `styleSrc` add
sources for images and styles, and nothing else can be loosened.

### `startTelemetry`

`serviceName` is required. `defaultSampler` applies when the environment names no
sampler, such as `{ name: "parentbased_traceidratio", ratio: 0.1 }` for a tenth
of requests. Without it, every request is traced. `shutdown()` gives up after 5
seconds, or `shutdownMs`. Spans carry the route's
pattern, and never a path, query, header or body.

## Moving an app over

Nobody is signed out if these stay as they are:

- the session cookie's name
- the key label
- the names of the session's fields

1. Add the package at an exact version.
2. Replace the app's modules, passing in today's cookie names and key label.
3. Delete the app's copies, and the tests that came with them.
4. Give the image's runtime install the token, as under
   [Installing it](#installing-it).
5. Deploy, and check that a session from before the deploy still works.

Going back is a normal rollback: older servers open the new cookies too.
