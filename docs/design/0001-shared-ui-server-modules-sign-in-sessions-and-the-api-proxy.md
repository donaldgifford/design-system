---
id: DESIGN-0001
title: "Shared UI server: modules, sign-in, sessions and the API proxy"
status: Approved
author: Donald Gifford
created: 2026-12-26
---

<!-- markdownlint-disable-file MD025 MD041 -->

# DESIGN-0001: Shared UI server: modules, sign-in, sessions and the API proxy

<!--toc:start-->
<!-- markdownlint-capture -->
<!-- markdownlint-disable MD013 -->
- [Overview](#overview)
- [Goals and Non-Goals](#goals-and-non-goals)
  - [Goals](#goals)
  - [Non-Goals](#non-goals)
- [Background](#background)
  - [Faults in today's code](#faults-in-todays-code)
- [Detailed Design](#detailed-design)
  - [How the pieces fit](#how-the-pieces-fit)
  - [Modules](#modules)
  - [A whole app](#a-whole-app)
  - [Configuration](#configuration)
  - [Sign-in](#sign-in)
  - [Token refresh](#token-refresh)
  - [Sign-out](#sign-out)
  - [Proxy](#proxy)
  - [Static files and headers](#static-files-and-headers)
  - [Health](#health)
  - [Telemetry](#telemetry)
  - [Testing helpers](#testing-helpers)
  - [Package and repository](#package-and-repository)
- [API / Interface Changes](#api--interface-changes)
- [Data Model](#data-model)
- [Testing Strategy](#testing-strategy)
- [Migration / Rollout Plan](#migration--rollout-plan)
- [Open Questions](#open-questions)
  - [1. Refreshing at the same moment on two replicas](#1-refreshing-at-the-same-moment-on-two-replicas)
  - [2. Two tabs signing in at once](#2-two-tabs-signing-in-at-once)
  - [3. The issuer is unreachable and the access token has expired](#3-the-issuer-is-unreachable-and-the-access-token-has-expired)
  - [4. The format of the proxy's own errors](#4-the-format-of-the-proxys-own-errors)
  - [5. Request paths in traces](#5-request-paths-in-traces)
  - [6. Checking access again after sign-in](#6-checking-access-again-after-sign-in)
  - [7. Releases before 0.1.0](#7-releases-before-010)
  - [8. Installing the package in each app's image](#8-installing-the-package-in-each-apps-image)
- [References](#references)
<!-- markdownlint-restore -->
<!--toc:end-->

<!--docz:overview:start-->
## Overview

This is the detailed design for `@donaldgifford/ui-server`, the package
[RFC-0004](../rfc/0004-shared-ui-server-a-second-package-for-the-servers-in-front-of.md)
accepted. It covers what each module exports, how sign-in, sessions and the
proxy behave, and how an app moves onto it without signing anyone out.

The package is not a straight copy of today's code. Testing boop's server for
this design found four faults that the servers share, and the package fixes
them. They are listed in [Background](#background).

<!--docz:overview:end-->

## Goals and Non-Goals

<!--docz:goals:start-->
### Goals

- An app's server is its `app.ts`, its `main.ts`, its write list and its own
  routes. Everything else comes from the package.
- Upgrading signs nobody out, including during a rolling update when old and
  new servers run side by side.
- What is unsafe has to be asked for. No write is forwarded by default, and a
  caller's own token is refused by default.
- Each module works without the others, so lore can take the small ones and
  keep its own sign-in.

<!--docz:goals:end-->

<!--docz:non-goals:start-->
### Non-Goals

- A shared session store. Sessions stay in the browser's sealed cookie.
- Checking access tokens or deciding what a user may do. The API does both.
- Moving lore's GitHub sign-in or docz's server onto the package.
- The browser side: query client, API client and pages (RFC-0004).
- Phases and tasks. Those go in an IMPL doc once this is approved.

<!--docz:non-goals:end-->

<!--docz:background:start-->
## Background

Five apps have a server like this. The four that sign in through OIDC (boop,
spt, repo-guardian and a fifth UI) share nearly all of their sign-in, session
and proxy code. lore signs in through GitHub and shares only the smaller
modules.

### Faults in today's code

These were reproduced on 2026-12-26 by running boop's server against its own
mock issuer, whose refresh tokens work once. The other three have the same
logic, apart from small differences that don't affect these cases.

| Fault | What happened | Fixed by |
| ----- | ------------- | -------- |
| A page makes several API calls as its token is about to expire | Each call refreshes with the same refresh token. Of six calls, one succeeded and five got a 401, which sends the page back through sign-in | One shared refresh, see [Token refresh](#token-refresh) |
| The issuer is briefly unreachable | The user is signed out, although their access token was still valid | A failed refresh doesn't end a session that still works |
| Two tabs sign in at once | Both fail with a 400. The second tab overwrites the first one's login cookie, and the first callback deletes it | One login cookie per attempt, see [Sign-in](#sign-in) |
| The issuer is down when someone signs in | A bare 500 | A 503 that says to try again |

The first fault depends on the issuer:

| Issuer | Refresh token after use |
| ------ | ----------------------- |
| Keycloak | Stays valid by default. "Revoke Refresh Token" makes it single-use |
| Okta | Stays valid by default for web apps. With rotation on, the old one works for 30 seconds more by default (0 to 60) |
| Auth0 | With rotation on, the old one stops at once unless a leeway is set. Using it again revokes every token issued since |

So it may never have shown up on a default Keycloak, and it would at an issuer
that rotates.

Two smaller gaps, also fixed here:

- The login and session cookies are sealed with the same key, and nothing in
  them says which is which. A login cookie renamed to the session's name is
  accepted as a session for loading the page. The API still refused it, so
  nothing was exposed.
- A write path such as `/items/a%2F..%2Fb/run` matches the template
  `/items/{id}/run`. What it then reaches depends on how the API decodes it.

A prototype of the first three fixes was run in a scratch copy of boop's
server. All three cases then passed. boop's sign-in and proxy tests failed only
where behaviour changes on purpose (the login cookie's name, and a failed
refresh no longer signing out), plus two that read an API contract the copy did
not include.

<!--docz:background:end-->

<!--docz:detailed-design:start-->
## Detailed Design

### How the pieces fit

The app creates each piece and passes it what it needs. No module reads the
environment on its own, and only `./oidc` knows about the issuer.

```mermaid
flowchart LR
  browser([Browser])
  issuer([OIDC issuer])
  api([App's API])
  collector([OTLP collector])

  subgraph server["App's UI server (one process)"]
    direction TB
    tracing["tracing()<br/>./telemetry"]
    headers["securityHeaders()<br/>./static"]
    health["mountHealth()<br/>./health"]
    signin["createSignIn()<br/>./oidc, ./session"]
    own["The app's own routes"]
    proxy["mountProxy()<br/>./proxy"]
    static["mountStatic()<br/>./static"]
    tracing --> headers --> health --> signin --> own --> proxy --> static
  end

  browser -->|every request| tracing
  signin <-->|discovery, code, refresh, revoke| issuer
  signin -.->|token for this request| proxy
  signin -.->|is anyone signed in?| static
  proxy -->|/api/* with a token| api
  health -->|/healthz| api
  tracing -->|spans| collector
```

Solid arrows inside the server are the order in which routes are mounted.
`mountStatic` goes last because it answers everything left over.

With `tracing()` first, health probes are traced too, and in a quiet app they are
nearly all of its traces. An app that doesn't want them calls `mountHealth`
before `tracing()`, as spt does.

The proxy takes a `token` function, not a session. It has no OIDC code, so an
app with another kind of sign-in can still use it.

### Modules

| Export | Provides | Needs |
| ------ | -------- | ----- |
| `./config` | `loadConfig`, `readServer`, `readSession`, `readOidc`, `Env`, `ConfigError` | Nothing |
| `./session` | `SealedCookie`, `Session` | `hono`, `jose` |
| `./oidc` | `createSignIn`, `noAccessPage`, `groupsOf` | `hono`, `jose`, `openid-client` |
| `./proxy` | `mountProxy`, `Operation` | `hono` |
| `./static` | `mountStatic`, `securityHeaders` | `hono`, Bun |
| `./health` | `mountHealth`, `upstreamCheck` | `hono` |
| `./log`, `./redirect` | `Logger`, `jsonLogger`, `discardLogger`; `safeReturnPath` | Nothing |
| `./telemetry` | `startTelemetry`, `tracing`, `injectTraceContext` | `hono`, `@hono/otel`, OpenTelemetry |
| `./testing` | `startMockIssuer`, `Browser`, `signIn`, `checkWrites` | `jose`, Bun |

`hono` is a peer dependency. `jose` and `openid-client` are ordinary
dependencies. `@hono/otel` and the OpenTelemetry packages are optional peers,
and only `./telemetry` imports them. The proxy gets trace headers through a
`propagate` function, so an untraced app installs none of them.

### A whole app

This is boop's `app.ts` on the package. The signatures behind it are in
[API / Interface Changes](#api--interface-changes).

```ts
export const config = loadConfig(process.env, (env) => ({
  ...readServer(env),
  ...readSession(env, { keyLabel: "boopd-ui session v1" }),
  oidc: readOidc(env),
  links: readLinks(env), // boop's own
}));

export function createApp({ config, log = jsonLogger, dir = dist }: Deps): Hono {
  const app = new Hono();
  const signIn = createSignIn({
    config,
    log,
    cookies: { session: "boop_session", login: "boop_login" },
  });

  app.use(tracing());
  app.use(securityHeaders());
  mountHealth(app, {
    log,
    checks: { issuer: signIn.ready, upstream: upstreamCheck(config.apiUpstream, { log }) },
  });
  signIn.mount(app);
  app.get("/ui/config", (c) => c.json(publicConfig(config))); // boop's own
  mountProxy(app, {
    log,
    upstream: config.apiUpstream,
    origins: [config.publicUrl.origin],
    token: signIn.token,
    writes: [
      { method: "POST", path: "/api/v1/repositories/{id}/recheck" },
      { method: "POST", path: "/api/v1/repositories/{id}/rescan" },
    ],
    publicReads: ["/api/v1/status", "/api/v1/openapi.yaml"],
    callerBearer: true,
    propagate: injectTraceContext,
  });
  mountStatic(app, { dir, signIn, publicPaths: ["/status"] });
  return app;
}
```

`main.ts` stays in the app: load the config, start telemetry, call
`Bun.serve`, and flush spans on SIGTERM.

### Configuration

The environment variables keep their names, so no chart changes.

| Reader | Variables |
| ------ | --------- |
| `readServer` | `PORT`, `PUBLIC_URL`, `API_UPSTREAM` |
| `readSession` | `UI_SESSION_KEYS`, `UI_SESSION_TTL` |
| `readOidc` | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `OIDC_TOKEN_AUTH_METHOD`, `OIDC_AUTHORIZATION_PARAMS` |
| `startTelemetry` | The standard `OTEL_*` variables |

`loadConfig` calls the app's function with an `Env`, which collects problems
instead of throwing. If there are any, it throws one `ConfigError` listing them
all, including those from the app's own variables. A bad deployment then fails
its first start with the whole list, as it does today.

An app with optional sign-in, like the fifth UI, calls `readSession` and
`readOidc` only when their variables are set.

### Sign-in

The flow is today's authorization code flow with PKCE. The difference is the
login cookie: its name now ends with the first 8 characters of `state`, so each
tab has its own.

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant S as UI server
  participant I as Issuer

  B->>S: GET /pulls (no session)
  S-->>B: 302 /auth/login?return_to=/pulls
  B->>S: GET /auth/login
  S->>S: make state, nonce and PKCE verifier
  S-->>B: 302 to issuer, set login cookie
  B->>I: sign in
  I-->>B: 302 /auth/callback?code&state
  B->>S: GET /auth/callback
  S->>S: open the login cookie named by state, then delete it
  S->>I: exchange code and verifier (once)
  I-->>S: tokens, ID token checked against nonce
  S->>S: extra(tokens), then admit(session)
  alt admitted
    S-->>B: 302 /pulls, set __Host-boop_session
  else refused
    S-->>B: 403 no-access page, no session cookie
  end
```

- **The code is exchanged once.** If the browser sends the callback twice,
  the second request shares the first one's result, as today.
- **`extra`** turns the tokens into the app's own session fields, such as
  `groups`. It runs at sign-in and again at each refresh, so the fields follow
  the token.
- **`admit`** returns `true`, or the HTML to show instead. It runs at sign-in
  only, since the API is what enforces access. `noAccessPage`
  builds that page and escapes its values. Leave `admit` out and everyone the
  issuer accepts gets in.
- **At most five login cookies** are kept. Starting a sixth sign-in deletes
  the others, so abandoned tabs can't grow the request headers without limit.
- **Errors.** An unreachable issuer gives a 503 with `Retry-After`. A failed
  exchange gives a 400 and logs the issuer's error code, as the fifth UI does.
- **Who is signed in** stays the app's own route. It reads
  `signIn.session(c)`, because each app answers with different fields.

### Token refresh

`signIn.token(c)` returns the token for a request, refreshing it when it has
60 seconds or less left.

```mermaid
flowchart TD
  start([Request needs a token]) --> has{Session cookie<br/>opens?}
  has -- no --> none[none: 401]
  has -- yes --> fresh{More than<br/>60 s left?}
  fresh -- yes --> use[Use the token]
  fresh -- no --> rt{Refresh token?}
  rt -- no --> live
  rt -- yes --> share[Join or start the one refresh<br/>for this refresh token]
  share --> ok{Refreshed?}
  ok -- yes --> write[Write the new session cookie] --> use2[Use the new token]
  ok -- no --> live{Current token<br/>still valid?}
  live -- yes --> use
  live -- no --> why{Why did it fail?}
  why -- refused, or no refresh token --> none
  why -- issuer unreachable --> unavailable[unavailable: 503]
```

- **One refresh.** Requests with the same refresh token share one call to the
  issuer. The result is kept for 30 seconds, for requests the browser sent
  before it had the new cookie. A refusal is kept too, so a dead token is not
  retried on every call.
- **A working token is always used.** If the refresh fails for any reason and
  the current token has time left, the request goes ahead.
- **A failed refresh never deletes the session cookie.** Another request may
  just have replaced it, and a late deletion would undo that. The 401 sends the
  page to sign in, and that writes a new cookie.
- **A refresh never extends the session.** `expiresAt` is set at sign-in.

Sharing works within one server process. boop, spt and the fifth UI are deployed
with two replicas, so two requests can still refresh at the same moment on
different ones. The prototype was run as two replicas, each with its own state:

| Access token | Slower replica's requests |
| ------------ | ------------------------- |
| Still valid | Succeed, using the current token |
| Expired, such as after a laptop wakes | 401, and the page goes back through sign-in |

The second case is accepted. It needs an issuer that rotates, an expired token
and two replicas at once, and the issuer usually still knows the user.

### Sign-out

`POST /auth/logout`, from the app's own origin only. It clears the session
cookie, revokes the refresh token if the issuer supports that, and redirects to
the issuer's sign-out page. Clearing the cookie doesn't depend on the issuer
answering, and each step waits 2 seconds for it at most.

If a request that is still running has just renewed the session, the renewed
refresh token is revoked as well. That request's answer still puts its cookie
back in the browser, so the session can work until its access token expires, a
few minutes at most, and can't be renewed.

`signOut` is `id_token_hint` by default or `client_id`, as RFC-0004 settled:

- With `client_id`, the ID token is never stored in the cookie.
- With `id_token_hint`, a session that has no ID token falls back to
  `client_id`. That covers sessions from before an app switched.

### Proxy

`/api/*` goes to one upstream. Nothing in the request chooses the host.

```mermaid
flowchart TD
  req([Request to /api/*]) --> kind{GET or HEAD?}
  kind -- no --> listed{On the write list,<br/>with a plain path?}
  listed -- no --> r403[403]
  listed -- yes --> origin{Origin is ours?}
  origin -- no --> r403
  origin -- yes --> size{Body within<br/>the limit?}
  size -- no --> r413[413]
  size -- yes --> bearer
  kind -- yes --> public{Public read?}
  public -- yes --> forward
  public -- no --> bearer{callerBearer on, and<br/>a Bearer sent?}
  bearer -- yes --> forward[Forward it]
  bearer -- no --> token{signIn.token}
  token -- none --> r401[401]
  token -- unavailable --> r503[503]
  token -- token --> forward
  forward --> up{API answers?}
  up -- no --> r502[502]
  up -- yes --> done([The API's answer])
```

**Writes.** An operation is a method and a full path, written as in the API
contract. `{id}` matches one segment that isn't empty and holds no encoded
slash, backslash or dot segment. `writes` is required, and `[]` forwards none.
Every write needs an `Origin` from `origins`, even with the caller's own token.

**Headers.** Dropped on the way to the API: hop-by-hop headers and any named in
`Connection`, `Host`, `Cookie`, `Content-Length`, `Authorization` (set again
from the token) and the caller's trace headers. Dropped on the way back:
hop-by-hop headers, `Set-Cookie`, `Content-Encoding` and `Content-Length`, since
`fetch` has already decoded the body. `X-Request-ID` is passed on, or made.

**Bodies.** Responses are streamed. Write bodies are read into memory, up to
`maxBodyBytes`, 1 MiB by default. If the browser goes away, the request to the
API is cancelled.

**Refusals.** The proxy's own answers are RFC 9457 problems with a bare-word
`type` and the request id:

```json
{
  "type": "unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Not signed in: sign in at /auth/login.",
  "request_id": "0b7c…"
}
```

**What changes for an app:**

| Today | On the package |
| ----- | -------------- |
| boop and repo-guardian answer 405 to an unlisted write | 403, as spt does |
| boop's and repo-guardian's write paths take numeric ids only | Any single plain segment. The API refuses the rest |
| boop and repo-guardian send the session's token on public reads | Never sent, as in spt |
| boop, spt and repo-guardian refuse with `{error, message}` | An RFC 9457 problem, which every app's browser code already reads |

### Static files and headers

`mountStatic` keeps today's behaviour: hashed assets cached for a year, root
files for an hour, `index.html` never. A page request without a session goes to
sign-in, except on `publicPaths`. Without `signIn`, no page needs a session.
Paths under `/api/`, `/auth/`, `/ui/` and `/assets/` never fall back to the
page.

`securityHeaders` sets the same headers as today, plus `base-uri 'self'`.
`imgSrc` and `styleSrc` add sources to the policy, because one app loads images
from another host and lore needs inline styles. Nothing else can be loosened.

`form-action` is left out on purpose. Browsers may apply it to redirects, and
sign-out is a form that redirects to the issuer.

### Health

`/healthz` says the process is up. `/readyz` runs the app's named checks and
answers 200 or 503 with each result, such as
`{"issuer": true, "upstream": true}`. `upstreamCheck` asks the API's
`/healthz`, with a 2 second limit and a result kept for 10 seconds.

### Telemetry

This starts from boop's setup: the OTLP protobuf exporter, W3C trace headers
and a sampler read from the environment. Without an endpoint nothing starts. It
takes from lore:

- `OTEL_TRACES_EXPORTER=none` turns tracing off.
- The first failed export is logged, so a wrong endpoint is visible.

`serviceName` is required. `defaultSampler` applies when the environment names
none, because boop samples a tenth of requests and lore samples all of them. No
headers, bodies, paths or query strings are recorded. Spans carry the route
pattern only, because a path can name a repository. For boop this drops the path
it records today. `url.full` is cut down to the app's origin.

A request continues the caller's trace. Baggage is not propagated: nothing here
sets any, so it would only pass on what the caller sent.

### Testing helpers

`./testing` is for tests and local development, never for production code. It
has boop's mock issuer, with app names as options, and two additions: whether
refresh tokens rotate, and a way to make the issuer fail. `checkWrites`
compares an app's write list with its OpenAPI document, so a new write in the
API has to be allowed or refused by name.

### Package and repository

```text
packages/ui-server/
  package.json      its own version, changelog and exports
  tsconfig.json     no JSX
  bunfig.toml       no DOM preload
  src/*.ts          one file per export, tests beside them
  src/testing/*.ts
```

- **Tests run separately.** A plain `bun test` at the root also finds this
  package's tests and runs them with the design system's fake DOM, which was
  checked in a scratch clone. The root run is limited to `src`, `test` and
  `scripts`, and the package gets its own run in `just test` and CI.
- **TypeScript source is published.** Bun ran `.ts` files from `node_modules`
  with the transpiler cache off, as the images set it. The signatures below
  typecheck in a strict app on TypeScript 5.9 and 7.0.
- **No imports between the two packages**, held by a test.
- **The design system's npm package is unchanged.** Its file list already
  leaves `packages/` out.

<!--docz:detailed-design:end-->

<!--docz:api-changes:start-->
## API / Interface Changes

All new. The design system's own exports don't change.

```ts
// ./config
export function loadConfig<T>(vars: Vars, read: (env: Env) => T): T;
export function readServer(env: Env): ServerConfig;
export function readSession(env: Env, options: { keyLabel: string }): SessionConfig;
export function readOidc(env: Env): OidcConfig;

export class Env {
  optional(name: string): string | undefined;
  required(name: string): string;
  url(name: string): URL;
  problem(text: string): void;
}

// ./session
export interface Session {
  sub: string;
  name: string;
  accessToken: string;
  accessTokenExpiresAt: number; // epoch seconds
  refreshToken?: string;
  idToken?: string;
  expiresAt: number; // epoch seconds, set at sign-in
}

// ./oidc
export type TokenResult =
  | { kind: "token"; token: string }
  | { kind: "none" }
  | { kind: "unavailable" };

export interface SignInOptions<X extends object> {
  config: Pick<ServerConfig, "publicUrl"> & SessionConfig & { oidc: OidcConfig };
  cookies: { session: string; login: string };
  log: Logger;
  extra?: (tokens: { accessToken: string; claims: Claims }) => X;
  admit?: (session: Session & X) => true | string;
  signOut?: "id_token_hint" | "client_id"; // default id_token_hint
}

export interface SignIn<X extends object> {
  mount(app: Hono): void; // /auth/login, /auth/callback, /auth/logout
  session(c: Context): Promise<(Session & X) | undefined>;
  token(c: Context): Promise<TokenResult>;
  ready(): Promise<boolean>;
}

export function createSignIn<X extends object = Record<never, never>>(
  options: SignInOptions<X>,
): SignIn<X>;

// ./proxy
export interface Operation {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string; // "/api/v1/items/{id}/run"
}

export interface ProxyOptions {
  upstream: URL;
  origins: readonly string[];
  writes: readonly Operation[]; // required, [] forwards none
  log: Logger;
  token?: (c: Context) => Promise<TokenResult>; // left out: no sign-in
  publicReads?: readonly string[];
  callerBearer?: boolean; // default false
  maxBodyBytes?: number; // default 1 MiB
  propagate?: (headers: Headers) => void;
  fetch?: UpstreamFetch; // for tests
}

export function mountProxy(app: Hono, options: ProxyOptions): void;
```

`extra` decides the session's type. An app that returns `{ groups: string[] }`
gets `groups` typed in `admit` and `session`, with no type arguments to write.

Leaving out `token` sends every request without one, for an app with sign-in
turned off. Leaving out `writes` is a type error.

<!--docz:api-changes:end-->

<!--docz:data-model:start-->
## Data Model

The only stored state is two encrypted cookies. There is no database.

| Cookie | Holds | Lives |
| ------ | ----- | ----- |
| `__Host-{session}` | `Session` and the app's `extra` fields | `UI_SESSION_TTL`, 8 hours by default |
| `__Host-{login}_{state8}` | PKCE verifier, state, nonce, return path | 10 minutes |

Both are `HttpOnly`, `Secure`, `SameSite=Lax` and `Path=/`. The format is
unchanged: a JWE (`dir`, `A256GCM`), split into numbered parts above 3,800
bytes, 14,000 bytes in all. Bun answers 431 to a request with more than 16 KB
of headers, so a larger cookie would lock the browser out. Writing one is an
error instead. Keys come from `UI_SESSION_KEYS` through HKDF with the
app's `keyLabel`. The first key seals and any key opens.

**Size.** With the mock issuer's short tokens, a session is 2,116 bytes with
the ID token and 1,232 without. Real tokens are longer.

**What must not change for an app**, or its users are signed out:

- the session cookie's name
- the key label
- the names of the session's fields

**What is new: the cookie's own name is sealed inside it.** A cookie sealed for
another name is refused. One with no name is still accepted, because those are
sessions from before the upgrade.

| During a rolling update | Result |
| ----------------------- | ------ |
| New server reads an old session | Opens, no name to check |
| Old server reads a new session | Opens, ignores the name (tested with boop's code) |
| Sign-in starts on an old server, ends on a new one | The new server also looks for the old login cookie name |
| Sign-in starts on a new server, ends on an old one | Fails with a 400, and trying again works |

A sealed cookie can't be recalled. If one is stolen, it works until its refresh
token is revoked and its access token expires. Signing out does the first.

<!--docz:data-model:end-->

<!--docz:testing:start-->
## Testing Strategy

**In the package.** boop's tests move with the code and run against the mock
issuer over real HTTP. New tests cover:

- each fault in [Background](#faults-in-todays-code), including two servers
  sharing one issuer
- a session sealed by boop's current code, stored as a fixture, opens and
  refreshes
- encoded slashes and dot segments in write paths
- every proxy refusal, and that nothing reached the API
- `./proxy` and `./oidc` load with no OpenTelemetry packages installed
- the package typechecks from an app on TypeScript 5.9 and on 7

**In each app.** What only the app can check:

- its write list and public reads against its own OpenAPI document
- its cookie names and key label, by opening a cookie from its last release
- sign-in, a refresh, a write and sign-out in its own end-to-end run
- that its image starts, now that the runtime stage installs a package of ours

<!--docz:testing:end-->

<!--docz:rollout:start-->
## Migration / Rollout Plan

The order is RFC-0004's: spt, boop, the fifth UI, repo-guardian, then lore for
the small modules. Each app does the same steps in one pull request:

1. Add the package at an exact version.
2. Replace its modules with the package's, passing in today's cookie names and
   key label.
3. Delete its copies and the tests that moved. Keep the tests listed above.
4. In the Dockerfile's runtime install stage, install the package. Since
   [ADR-0005](../adr/0005-publish-to-npmjsorg-with-trusted-publishing.md) it
   comes from npmjs.org, so the stage needs no `.npmrc` and no build secret.
5. Deploy, and check that a session from before the deploy still works.

**Going back** is a normal image rollback. Old servers open new session
cookies, so it signs nobody out either.

**Prereleases.** spt and boop try `0.1.0-next.N` versions first, and 0.1.0 comes
out when both have run on one.

1. Release any waiting design system changes, then run `changeset pre enter next`.
2. While the mode is on, hold design system changes that can wait. One that
   can't goes out as a `-next` version, and an app can pin that exactly.
3. Run `changeset pre exit` when spt and boop are both good. The next version
   pull request then releases everything as normal versions.

Keep this period short, because it holds up design system releases. Leaving the
mode early would also release `ui-server` 0.1.0 early.

**First publish.** Check that the new package installs from npmjs.org with no
token before any app depends on it.

<!--docz:rollout:end-->

<!--docz:open-questions:start-->
## Open Questions

All eight are settled. Option a was the recommendation for each.

### 1. Refreshing at the same moment on two replicas

> **Resolved 2026-12-26: (a).** The slower replica's 401 is accepted.

If the issuer rotates refresh tokens and the access token has already expired,
the slower replica's requests get a 401 and the page goes back through sign-in.
Usually the issuer still knows the user, so they see a reload, not a prompt.

- a. **(recommended)** Accept it. No new infrastructure, and it needs a rotating issuer, an
  expired token and two replicas at once.
- b. Accept it, and document sticky sessions at the ingress for anyone who
  runs a rotating issuer.
- c. Share refreshes through a store such as Valkey. This fixes it fully,
  and adds a service to every deployment.

### 2. Two tabs signing in at once

> **Resolved 2026-12-26: (a).** One login cookie per attempt.

- a. **(recommended)** One login cookie per attempt. Both tabs finish where they started.
- b. Keep one login cookie, and restart sign-in once when the callback
  doesn't match. Fewer cookies, but a harder flow to follow.
- c. Leave it. The user reloads.

### 3. The issuer is unreachable and the access token has expired

> **Resolved 2026-12-26: (a).** A 503, and the session is kept.

- a. **(recommended)** Answer 503 and keep the session. It works again when the issuer does.
- b. Answer 401, as today. The page then goes to a sign-in that can't work
  either.

### 4. The format of the proxy's own errors

> **Resolved 2026-12-26: (a).** RFC 9457 problems for every app, with no setting.

- a. **(recommended)** RFC 9457 problems for every app, with no setting. Every app's browser
  code already reads them, because the APIs send them.
- b. Problems by default, with a setting to keep `{error, message}`. Only
  useful if something other than the browser code reads these errors.

### 5. Request paths in traces

> **Resolved 2026-12-26: (a).** Route pattern only, for every app.

Paths can hold names. lore records only the route pattern, because its paths
can name repositories. boop records the path without its query.

- a. **(recommended)** Route pattern only, for every app. The proxy's requests then all read
  `/api/*`, and the API's own spans say more.
- b. The path without its query, for every app. Easier to debug, but it
  sends names to the trace store.
- c. Route pattern by default, with a setting for the path.

### 6. Checking access again after sign-in

> **Resolved 2026-12-26: (a).** `admit` runs at sign-in only.

`admit` runs at sign-in. If someone is removed from a group later, their
session lasts until its end, up to 8 hours by default. The API still refuses
their calls once their token shows the change.

- a. **(recommended)** Sign-in only, as today. The API is what enforces access.
- b. Also at each refresh. They get the no-access answer within one token's
  life, and it is another way for a session to end.

### 7. Releases before 0.1.0

> **Resolved 2026-12-26: (b).** Changesets' prerelease mode, giving
> `0.1.0-next.0`, `0.1.0-next.1` and then 0.1.0.
>
> It has one catch: the mode covers the whole repository. Tested with changesets
> 3.0.3 and both packages, a `ui-server` change alone left the design system at
> 0.7.0. A design system change made it 0.8.0-next.0, and leaving the mode made
> it 0.8.0. So the design system can't have a normal release until `ui-server`
> 0.1.0 is out. [Rollout](#migration--rollout-plan) says how to work with that.

RFC-0004 wants spt and boop to try a prerelease before 0.1.0.

- a. **(recommended)** Publish 0.0.1, 0.0.2 and so on through the normal release, then 0.1.0.
  Nothing new to set up.
- b. Use changesets' prerelease mode. It applies to the whole repository, so a
  design system release made during it becomes a prerelease too.
- c. Publish snapshots from a separate workflow. Clean version numbers, for
  one more workflow to maintain.

### 8. Installing the package in each app's image

> **Resolved 2026-12-26: (a).** The runtime install stage gets the `NPM_TOKEN`
> build secret.
>
> **Changed 2026-12-29:** the package moved to npmjs.org
> ([ADR-0005](../adr/0005-publish-to-npmjsorg-with-trusted-publishing.md)), so
> the runtime install needs no secret. Still (a), without the token.

- a. **(recommended)** Give the runtime install stage the `NPM_TOKEN` build secret, as the
  build stage has. The token never ends up in a layer.
- b. Bundle the server into one file in the build stage. The image needs no
  `node_modules` and no second install, but stack traces and spt's image check
  would need work.

<!--docz:open-questions:end-->

<!--docz:references:start-->
## References

- [RFC-0004](../rfc/0004-shared-ui-server-a-second-package-for-the-servers-in-front-of.md):
  the decision this design carries out
- [INV-0002](../investigation/0002-which-open-proposals-the-consuming-apps-still-need.md):
  the comparison of the servers
- [ADR-0001](../adr/0001-release-with-changesets-to-github-packages.md): how
  this repository releases
- [#44](https://github.com/donaldgifford/design-system/issues/44): the proposal
- Public servers this is drawn from:
  [boop](https://github.com/donaldgifford/boop/tree/main/ui/server),
  [repo-guardian](https://github.com/donaldgifford/repo-guardian/tree/main/ui/server)
  and [lore](https://github.com/donaldgifford/lore/tree/main/ui/server)
- Refresh token rotation at
  [Okta](https://developer.okta.com/docs/guides/refresh-tokens/main/),
  [Auth0](https://auth0.com/docs/secure/tokens/refresh-tokens/configure-refresh-token-rotation)
  and [Keycloak](https://phasetwo.io/tutorials/sessions/timeouts/) (a third
  party's guide; the official one was not checked)
- [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457): problem details for HTTP
  APIs

<!--docz:references:end-->
