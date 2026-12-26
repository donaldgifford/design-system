---
id: RFC-0004
title: "Shared UI server: a second package for the servers in front of the apps"
status: Accepted
author: Donald Gifford
created: 2026-12-26
---

<!-- markdownlint-disable-file MD025 MD041 -->

# RFC-0004: Shared UI server: a second package for the servers in front of the apps

<!--toc:start-->
<!-- markdownlint-capture -->
<!-- markdownlint-disable MD013 -->
- [Summary](#summary)
- [Problem Statement](#problem-statement)
  - [Supporting Data](#supporting-data)
- [Proposed Solution](#proposed-solution)
  - [A library, not a framework](#a-library-not-a-framework)
  - [What is in it](#what-is-in-it)
  - [What the app passes in](#what-the-app-passes-in)
  - [Sign-out](#sign-out)
  - [What stays out](#what-stays-out)
  - [Where it lives in this repository](#where-it-lives-in-this-repository)
  - [Starting point](#starting-point)
  - [Rollout](#rollout)
  - [Decisions](#decisions)
- [Alternatives Considered](#alternatives-considered)
  - [A ./server/* export of the design system](#a-server-export-of-the-design-system)
  - [Its own repository](#its-own-repository)
  - [The private monorepo where spt lives](#the-private-monorepo-where-spt-lives)
  - [Keep copying, and track the copies](#keep-copying-and-track-the-copies)
  - [An authenticating proxy, such as oauth2-proxy](#an-authenticating-proxy-such-as-oauth2-proxy)
- [Risks and Mitigations](#risks-and-mitigations)
- [Success Criteria](#success-criteria)
- [References](#references)
<!-- markdownlint-restore -->
<!--toc:end-->

<!--docz:summary:start-->
## Summary

Publish a second package from this repository, `@donaldgifford/ui-server`,
holding the server code the apps keep copying: sign-in, the session cookie,
the API proxy, health routes, static files and tracing. Each app keeps its own
`app.ts` and passes in what is its own, such as which writes the proxy
forwards. The design system package gains no code and no dependencies.

<!--docz:summary:end-->

<!--docz:problem:start-->
## Problem Statement

Each app built on the design system runs a small Bun and Hono server in front
of its React app. It signs people in, keeps their tokens in an encrypted
cookie so the browser never sees them, and forwards API calls with the token
attached. That is security code, and every app has its own copy.

A fix has to be found, understood and ported once per copy. Nothing says when
a copy has been missed. New apps start by copying again: the fifth copy was
made two days after #44 proposed sharing the first four.

### Supporting Data

From INV-0002 and the apps' default branches on 2026-12-26:

- **Size.** Four of the servers are 972 to 1,245 lines each, before tests.
  boop's and repo-guardian's server tests are longer than the code they test.
- **The copies are mostly the same code.** repo-guardian's `auth.ts` is 146
  changed lines from spt's, but against boop's it differs only in comments,
  variable names and message wording.
- **The real differences are few.** They are listed under
  [What the app passes in](#what-the-app-passes-in).
- **Work is being repeated.** boop and lore each wrote their own OpenTelemetry
  setup (134 and 193 lines). spt, repo-guardian and the fifth UI are untraced.
- **Two are not copies.** lore signs in through GitHub and its session holds an
  API session id, not tokens. docz has a different server altogether.

<!--docz:problem:end-->

<!--docz:proposal:start-->
## Proposed Solution

### A library, not a framework

The package exports the pieces the apps already have, as functions that take
their app-specific parts as arguments. Each app still owns its `app.ts`, calls
the pieces in the order it wants, and can leave any of them out.

```ts
const config = loadServerConfig(process.env);
const session = sessionCookie<Session>({ name: "boop_session", keys: config.sessionKeys });

app.use(securityHeaders);
mountHealth(app, { config, oidc, log });
mountOidcSignIn(app, { config, oidc, session, log, loginCookie: "boop_login" });
mountProxy(app, { config, session, log, publicReads, writes });
mountStatic(app, { dir, session });
```

The names are a sketch. The exact API is settled while building it from two
real apps.

### What is in it

| Export | Contents |
| ------ | -------- |
| `./session` | `SealedCookie`: an encrypted `__Host-` cookie, split into chunks when large, with key rotation |
| `./oidc` | Issuer discovery, sign-in, callback and sign-out with PKCE, and token refresh |
| `./proxy` | The API proxy: header filtering, Origin check on writes, token from the session |
| `./health`, `./static`, `./log`, `./redirect` | Health routes, static files with the security headers, JSON logging, safe return paths |
| `./config` | Parsing and validation of the environment variables the pieces need |
| `./telemetry` | OpenTelemetry setup and trace propagation, starting from boop's |
| `./testing` | The mock issuer, and the browser and sign-in test helpers |

It ships TypeScript source with no build step, like the design system. Bun runs
it directly. `hono` is a peer dependency, so an app has one copy of it. The
OpenTelemetry packages are optional peers, needed only by an app that imports
`./telemetry`.

### What the app passes in

These are the real differences between the copies today:

| Setting | Why it differs |
| ------- | -------------- |
| Cookie names and the key derivation label | Must stay as they are, or everyone is signed out on upgrade. They also keep one app's cookie from opening in another |
| Writes the proxy forwards | Each app's own list. **Required, with no default**, so nothing is forwarded by accident |
| Public reads | The API paths that need no session |
| Group check and no-access page | Some apps refuse a signed-in user outside a group; others leave it to the API |
| Extra session fields | Groups, for the apps that use them |
| Whether to accept the caller's own `Authorization` header | boop and repo-guardian do, so scripts can call the API through the UI. Off by default |
| How sign-out identifies the session to the issuer | The ID token (`id_token_hint`) by default, as boop and repo-guardian do. An app can send `client_id` instead, as spt does. See [Sign-out](#sign-out) |

### Sign-out

Signing out also ends the session at the issuer, and the app has to say whose
session it is. There are two ways:

| | `id_token_hint` | `client_id` only |
| --- | --- | --- |
| OIDC RP-Initiated Logout 1.0 | Recommended | Optional |
| Okta | Required | Refused with a 400, by user reports |
| Auth0 | Recommended | Asks the user to confirm |
| Entra ID | Not in its documented parameters | Not in its documented parameters |
| Keycloak | Accepted | Accepted; asks the user to confirm |

The default is `id_token_hint`, because it is what the standard recommends and
the only one of the two that works at Okta, which repo-guardian supports.

Its cost is that the ID token appears in a URL, so it can end up in browser
history and in logs at the issuer. That is a privacy cost more than a security
one: the token names the user, but an API that checks the token's audience does
not accept it as a credential. It also makes the session cookie larger. An app
whose issuer accepts `client_id` can choose that and never store the ID token.

The standard also lets the browser send the request as a form POST, which keeps
the token out of the URL. It needs a page that submits itself and a change to
the security headers, so it is left for later.

### What stays out

- **The browser side.** #44 also lists the query client defaults and the API
  client helpers. They are small (25 and 66 lines), and they belong to neither
  package: the design system does not fetch data, and this one is not for the
  browser. Revisit them once the server has moved.
- **`check-api`**, which compares generated code and has nothing to do with the
  server. `check-dist` can move in later, because it tests the built app
  against this package's security headers. `check-tokens` is #47.
- **lore's sign-in and session.** lore can use the small modules and telemetry,
  and keep its own auth.
- **docz's server**, unless docz chooses to move to this design.
- **Dockerfiles, charts and lint config.** Those are templates, not a library.

### Where it lives in this repository

In `packages/ui-server`, with the design system staying at the root. No
existing file moves.

This was tried in a scratch clone with changesets 3.0.3:

| Layout | Result |
| ------ | ------ |
| `"workspaces": ["packages/*"]` | `changeset version` fails: it does not see the root package |
| `"workspaces": [".", "packages/*"]` | Works. Both packages are versioned and tagged |
| Design system moved into `packages/` | Works, but moves every file and path in the repository |

Use the second. One thing changes for everyone: with two packages, changesets
tags a release `@donaldgifford/design-system@0.7.0` instead of `v0.7.0`. The
package name and install are unchanged.

The two packages version separately and share one "version packages" pull
request. Neither imports the other, and a test holds that.

### Starting point

Start from boop's copy, which is public, traced and the closest to the others.
spt's repository is private, so what it adds (a write list checked against the
API contract, the group check, request bodies) is written here in general
terms, not copied across with its comments and names.

### Rollout

Each step is done when the app's own checks pass, its image builds, and
sign-in, sign-out, token refresh and the write list work in a deployment.

1. **Build** the package from boop and spt, with boop's tests moved over.
2. **spt** takes it first and deletes its copies, then **boop**. Release 0.1.0
   only after both have run on a prerelease.
3. **The fifth UI**, whose sign-in is the closest to spt's.
4. **repo-guardian**, a small step given how little its sign-in differs.
5. **lore**, for the small modules and telemetry only.

An app can stop at any step and keep its own copy of a piece.

### Decisions

1. **Name:** `@donaldgifford/ui-server`. **Settled.**
2. **Release tags** change to `<package>@<version>`. **Settled.**
3. **Sign-out** defaults to `id_token_hint`, which is what Okta requires, with
   `client_id` as a setting. **Settled.** The first draft had these the other
   way round, which would have broken sign-out at Okta.
4. **Browser helpers** stay out for now. **Settled.**

<!--docz:proposal:end-->

<!--docz:alternatives:start-->
## Alternatives Considered

### A `./server/*` export of the design system

No workspace and no second package. Rejected because every app that wants a
button would also install `jose` and `openid-client`, and because RFC-0001 says
nothing in that package fetches data or knows about routing.

### Its own repository

The cleanest separation, and the fallback if a workspace proves awkward. It
needs its own CI, release setup and Renovate config for one small package, when
this repository has all three and every app already has a token for its
registry.

### The private monorepo where spt lives

Two of the consumers are there. The other three are public, and a public app
should not depend on a package whose source its readers cannot see.

### Keep copying, and track the copies

A script could compare the copies and report drift. It would show the problem
without fixing it: every difference still needs someone to decide whether it is
deliberate, and every fix still lands five times.

### An authenticating proxy, such as oauth2-proxy

It would replace the sign-in code with an existing project. It adds a container
to every deployment and leaves the write list, the no-access page, static files
and tracing in the apps. It was not evaluated in depth.

<!--docz:alternatives:end-->

<!--docz:risks:start-->
## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation |
| ---- | ------ | ---------- | ---------- |
| A bug in the package breaks or weakens sign-in in every app at once | High | Low | Apps pin exact versions and upgrade one at a time. The mock issuer tests move with the code, and each app keeps its own end-to-end sign-in test |
| Upgrading signs everyone out | Low | Medium | Cookie names, the key label and the session's fields are settings. A test opens a cookie sealed by the old code |
| A proxy default forwards a write an app did not intend | High | Low | The write list is required, and an empty list forwards none |
| It grows into a framework full of per-app options | Medium | Medium | A new option needs a second app that wants it. Otherwise the app keeps its own piece |
| Supply chain: one package now sits in front of every API | High | Low | Few dependencies, exact versions, publishing only from this repository's release workflow |
| Sign-in fixes wait on a design system release | Medium | Low | Versions are separate, but the version pull request is shared. Keep `main` releasable |
| `ui-server` is a runtime dependency, where the design system is build-only | Low | High | Each app's image has to include it. Check this in the first adoption, along with the app's image checks |

<!--docz:risks:end-->

<!--docz:criteria:start-->
## Success Criteria

- spt and boop run on the package and have deleted their copies of the modules
  it provides.
- No one is signed out by either upgrade.
- A sign-in fix is one change here and one version bump per app.
- spt's requests are traced from the UI server through to its API, with no
  tracing code of its own.
- The next app starts without copying a server.
- Installing the design system brings in no new dependencies.

<!--docz:criteria:end-->

<!--docz:references:start-->
## References

- [#44](https://github.com/donaldgifford/design-system/issues/44): the proposal
  and its file-by-file comparison
- [INV-0002](../investigation/0002-which-open-proposals-the-consuming-apps-still-need.md):
  the comparison repeated, and the direction this RFC takes
- [RFC-0001](0001-shared-design-system-and-component-library-for-repo-guardian.md):
  what belongs in the design system
- [ADR-0001](../adr/0001-release-with-changesets-to-github-packages.md): how
  this repository releases
- [#47](https://github.com/donaldgifford/design-system/issues/47):
  `check-tokens` as a command
- [OpenID Connect RP-Initiated Logout 1.0](https://openid.net/specs/openid-connect-rpinitiated-1_0.html)
- Sign-out at
  [Okta](https://developer.okta.com/docs/api/openapi/okta-oauth/oauth/customas/logoutcustomas)
  ([a report of the 400](https://github.com/mogenius/renovate-operator/issues/691)),
  [Auth0](https://auth0.com/docs/authenticate/login/logout/log-users-out-of-auth0)
  and
  [Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc)
- [boop's server](https://github.com/donaldgifford/boop/tree/main/ui/server)

<!--docz:references:end-->
