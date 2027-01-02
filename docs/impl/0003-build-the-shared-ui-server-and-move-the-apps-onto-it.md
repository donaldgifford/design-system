---
id: IMPL-0003
title: "Build the shared UI server and move the apps onto it"
status: In Progress
author: Donald Gifford
created: 2026-12-26
---

<!-- markdownlint-disable-file MD024 MD025 MD041 -->

# IMPL-0003: Build the shared UI server and move the apps onto it

<!--toc:start-->
<!-- markdownlint-capture -->
<!-- markdownlint-disable MD013 -->
- [Objective](#objective)
- [Scope](#scope)
  - [In Scope](#in-scope)
  - [Out of Scope](#out-of-scope)
- [Implementation Phases](#implementation-phases)
  - [Phase 1: Workspace and checks](#phase-1-workspace-and-checks)
    - [Tasks](#tasks)
    - [Success Criteria](#success-criteria)
  - [Phase 2: Small modules, cookies and test helpers](#phase-2-small-modules-cookies-and-test-helpers)
    - [Tasks](#tasks-1)
    - [Success Criteria](#success-criteria-1)
  - [Phase 3: Sign-in, refresh and sign-out](#phase-3-sign-in-refresh-and-sign-out)
    - [Tasks](#tasks-2)
    - [Success Criteria](#success-criteria-2)
  - [Phase 4: The API proxy](#phase-4-the-api-proxy)
    - [Tasks](#tasks-3)
    - [Success Criteria](#success-criteria-3)
  - [Phase 5: Telemetry](#phase-5-telemetry)
    - [Tasks](#tasks-4)
    - [Success Criteria](#success-criteria-4)
  - [Phase 6: Prerelease](#phase-6-prerelease)
    - [Tasks](#tasks-5)
    - [Success Criteria](#success-criteria-5)
  - [Phase 7: Move spt](#phase-7-move-spt)
    - [Tasks](#tasks-6)
    - [Success Criteria](#success-criteria-6)
  - [Phase 8: Move boop](#phase-8-move-boop)
    - [Tasks](#tasks-7)
    - [Success Criteria](#success-criteria-7)
  - [Phase 9: Release 0.1.0](#phase-9-release-010)
    - [Tasks](#tasks-8)
    - [Success Criteria](#success-criteria-8)
  - [Phase 10: The other apps](#phase-10-the-other-apps)
    - [Tasks](#tasks-9)
    - [Success Criteria](#success-criteria-9)
- [File Changes](#file-changes)
- [Testing Plan](#testing-plan)
- [Dependencies](#dependencies)
- [Open Questions](#open-questions)
  - [1. How the package work is split into pull requests](#1-how-the-package-work-is-split-into-pull-requests)
  - [2. Where the other apps' work is tracked](#2-where-the-other-apps-work-is-tracked)
  - [3. How long spt and boop run the prerelease](#3-how-long-spt-and-boop-run-the-prerelease)
  - [4. Trying refresh token rotation at a real issuer](#4-trying-refresh-token-rotation-at-a-real-issuer)
  - [5. When to drop support for old cookies](#5-when-to-drop-support-for-old-cookies)
- [References](#references)
<!-- markdownlint-restore -->
<!--toc:end-->

<!--docz:objective:start-->
## Objective

Build `@donaldgifford/ui-server` in `packages/ui-server`, move spt and boop
onto it, and release 0.1.0. Then move the other apps and close
[#44](https://github.com/donaldgifford/design-system/issues/44).

**Implements:** [DESIGN-0001](../design/0001-shared-ui-server-modules-sign-in-sessions-and-the-api-proxy.md),
which details
[RFC-0004](../rfc/0004-shared-ui-server-a-second-package-for-the-servers-in-front-of.md)

<!--docz:objective:end-->

<!--docz:scope:start-->
## Scope

<!--docz:in-scope:start-->
### In Scope

- The workspace, and separate checks for the new package
- Every module in DESIGN-0001, with boop's tests moved over and new tests for
  the faults it fixes
- Prereleases, then 0.1.0
- Moving spt, boop, the fifth UI and repo-guardian onto the package
- Moving lore onto the small modules and telemetry

<!--docz:in-scope:end-->

<!--docz:out-of-scope:start-->
### Out of Scope

- The browser helpers, `check-api` and `check-dist` (RFC-0004)
- `check-tokens` as a command
  ([#47](https://github.com/donaldgifford/design-system/issues/47))
- lore's sign-in, session and proxy, and docz's server
- A shared session store (DESIGN-0001, question 1)
- Tracing in the fifth UI and repo-guardian. Each can turn it on later

<!--docz:out-of-scope:end-->
<!--docz:scope:end-->

## Implementation Phases

Each phase builds on the previous one. A phase is complete when all its tasks
are checked off and its success criteria are met. Phases 1 to 6 are one pull
request each. Each app's move is a pull request in that app's repository.

```mermaid
flowchart LR
  subgraph here["This repository, package kept private"]
    p1["1 Workspace"] --> p2["2 Small modules"] --> p3["3 Sign-in"] --> p4["4 Proxy"] --> p5["5 Telemetry"]
  end
  p5 --> p6["6 Prerelease"]
  subgraph apps["In the apps"]
    p7["7 spt"] --> p8["8 boop"]
  end
  p6 --> p7
  p8 --> p9["9 Release 0.1.0"]
  p9 --> p10["10 The other apps"]
```

The package has `"private": true` until phase 6. Without it, the release
workflow would publish `ui-server@0.0.0` the next time it publishes. Dry runs
of `changeset publish-plan` listed the package without that line, and left it
out with it.

---

<!--docz:phase:start-->
### Phase 1: Workspace and checks

An empty package that is installed, linted, typechecked and tested in CI,
without changing the design system.

<!--docz:tasks:start-->
#### Tasks

- [x] Add `"workspaces": [".", "packages/*"]` to the root `package.json`. The
      `"."` is needed, or `changeset version` fails
- [x] Create `packages/ui-server/package.json`: version 0.0.0, `private`,
      `publishConfig`, `repository` with its directory, `files`, `exports`, and
      `test` and `typecheck` scripts
- [x] Add its dependencies: `jose` and `openid-client` at exact versions,
      `hono` as a peer, `@hono/otel` and OpenTelemetry as optional peers
- [x] Add its `tsconfig.json` with the root's strict settings, no JSX, and
      `bunfig.toml` with no preload
- [x] Limit the root test run to `src`, `test` and `scripts`, in `package.json`
      and the `just test` recipe, keeping its arguments working
      Done as: `pathIgnorePatterns` in the root `bunfig.toml`, so `bun test`
      skips `packages/` however it is called.
- [x] Add `ui-server-test` and `ui-server-typecheck` recipes, and run them from
      `just check` and the CI test job
- [x] Add a test that neither package imports the other
- [x] Add the new `package.json` to the labeler, and check that Renovate picks
      it up
- [x] README: the second package, the `<package>@<version>` tags that replace
      `v0.7.0`, and which package a changeset names

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- `just check` and CI run both packages' checks, and a failing test in either
  one fails them
- `ui-server` tests run with no fake DOM (`window` is undefined)
- `npm pack --dry-run` at the root lists the same files as before
- `changeset publish-plan` doesn't list `ui-server`

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 2: Small modules, cookies and test helpers

Everything that doesn't talk to the issuer, plus the mock issuer that phase 3
is tested against.

<!--docz:tasks:start-->
#### Tasks

- [x] `./log` and `./redirect`, from boop unchanged. Allow `console.log` in
      `log.ts` in `biome.json`, which the root rules refuse
- [x] `./config`: `Env`, `loadConfig`, `ConfigError`, `readServer`,
      `readSession`, `readOidc`. A variable that is missing is reported once,
      not again as malformed
- [x] `./session`: `SealedCookie` with the cookie's name sealed inside. Refuse
      another name, accept none
- [x] `./static`: `mountStatic` with `signIn`, `publicPaths` and its server
      prefixes; `securityHeaders` with `imgSrc`, `styleSrc` and
      `base-uri 'self'`
- [x] `./health`: named checks and `upstreamCheck`
- [x] `./testing`: `startMockIssuer`, `Browser` and `signIn`, with app names as
      options, refresh token rotation on or off, and a way to make the issuer
      refuse or stop answering
- [x] Move boop's tests for these modules, with its names as test values
- [x] Add a cookie sealed by boop's current code as a fixture, and test that it
      opens

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- The cookie fixture opens, and a login cookie under the session's name doesn't
- A config with several bad variables, including one of the app's own, reports
  all of them in one error
- Nothing outside the build folder can be served, including through encoded
  paths
- boop's tests for these modules pass, apart from changes DESIGN-0001 names

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 3: Sign-in, refresh and sign-out

`./oidc`, where the faults were. Write the failing test for each fault first.

<!--docz:tasks:start-->
#### Tasks

- [x] Failing tests for the four faults: parallel calls near expiry, a short
      issuer outage, two tabs signing in, and sign-in while the issuer is down
- [x] Issuer discovery that retries after a failure, and `ready()`
- [x] `/auth/login`: one login cookie per attempt, at most five, and a 503 with
      `Retry-After` when the issuer is down
- [x] `/auth/callback`: exchange the code once, accept the old login cookie
      name, and log the issuer's error code
- [x] `extra` at sign-in and each refresh, `admit` at sign-in only,
      `noAccessPage` and `groupsOf`
- [x] `token(c)`: one shared refresh per refresh token, kept for 30 seconds,
      refusals too. Use a token that still works, and never delete the session
      cookie
- [x] `/auth/logout`: Origin check, revocation, and both `signOut` settings,
      falling back to `client_id` when the session has no ID token
- [x] Tests for every row of the refresh flowchart in DESIGN-0001
- [x] A test with two servers and one issuer, with the token still valid and
      with it expired
- [x] Move boop's sign-in and refresh tests

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- The four fault tests pass, with refresh token rotation on
- Six calls at once near expiry make one refresh and all succeed
- With two servers, calls succeed while the token is valid. Once it has
  expired, the slower server answers 401 and keeps the cookie
- A session without an ID token still signs out at the issuer
- `extra` gives typed session fields with no type arguments

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 4: The API proxy

`./proxy`, and the check that keeps an app's write list in step with its API.

<!--docz:tasks:start-->
#### Tasks

- [x] `mountProxy` in the order of the flowchart in DESIGN-0001, with `writes`
      required
- [x] Path templates that refuse encoded slashes, backslashes and dot segments
- [x] Refusals as RFC 9457 problems with the request id
- [x] Header filtering both ways, with the caller's trace headers dropped even
      when the app isn't traced
- [x] `callerBearer`, `maxBodyBytes`, `propagate`, and cancelling the API call
      when the browser goes away
- [x] No token on public reads
- [x] `checkWrites` in `./testing`: every write in the OpenAPI document is
      allowed or refused by name, and every listed one exists
- [x] Move boop's proxy tests, and add one for each refusal that checks nothing
      reached the API

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- Leaving out `writes` is a type error, and `[]` forwards no write
- Each of 401, 403, 413, 502 and 503 is tested, and all but 502 are answered
  without calling the API
- `/items/a%2F..%2Fb/run` doesn't match `/items/{id}/run`
- A streamed response reaches the browser before the API has finished it

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 5: Telemetry

`./telemetry`, from boop's, with two additions from lore.

<!--docz:tasks:start-->
#### Tasks

- [x] `startTelemetry` with `serviceName` required and `defaultSampler`
- [x] `OTEL_TRACES_EXPORTER=none`, and a log line for the first failed export
- [x] `tracing()` that records the route pattern and no path, query, header or
      body
- [x] `injectTraceContext` for the proxy's `propagate`
- [x] Move boop's telemetry tests, and add one that searches every exported
      span for a path and a query
- [x] A test that `./proxy` and `./oidc` load with OpenTelemetry not installed

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- A proxied call carries the trace started in the UI server
- No path or query appears in any exported span
- With no endpoint set, nothing is exported and the server runs
- An app without telemetry installs no OpenTelemetry package

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 6: Prerelease

The first published version, `0.1.0-next.0`, tried from the registry before any
app takes it.

> **Released 2026-12-27.** `0.1.0-next.0` is public, and its GitHub Release is a
> prerelease.

<!--docz:tasks:start-->
#### Tasks

- [x] `packages/ui-server/README.md`: installing, a whole `app.ts`, each
      option, and how to move an app over
- [x] Release any waiting design system changes first
- [x] In one pull request: remove `private`, run `changeset pre enter next`,
      and add a minor changeset for `ui-server`
- [x] Merge the version pull request, and check the tag and that the GitHub
      Release is marked as a prerelease
- [x] Check that the package installs from npmjs.org with no token
      ([ADR-0005](../adr/0005-publish-to-npmjsorg-with-trusted-publishing.md)
      moved it off GitHub Packages)
- [x] Install it from the registry in a scratch app: typecheck on TypeScript
      5.9 and 7, start the server, and sign in through the mock issuer
- [x] Build a scratch image with the runtime install, which needs no token,
      and start it with a read-only filesystem

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- `0.1.0-next.0` installs with a token that only has `read:packages`
- The scratch app signs in, calls its API and signs out
- The token is in no layer of the scratch image
- The design system is still at its last normal version

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 7: Move spt

In spt's repository. It goes first because it uses the most options: a write
list with bodies, a group check, a no-access page and an extra image source.

> **Deployed 2026-12-28, and checked.** The logs and traces show a session from an
> hour before the deploy still working, its token renewed on the first API call,
> then writes, a sign-out and a new sign-in, with no warnings. One trace runs from
> the UI server into the API. They don't show anyone getting the no-access page,
> which a test covers. No live rollback was tried: spt's old code opens the new
> cookies, checked locally. Nothing turned up to fix in the package. spt keeps `signOut: "client_id"`. Its CI token
> has only `read:packages`, and installs the package.
>
> The Keycloak check ran against 26.7.3 in Docker, with "Revoke Refresh Token"
> on. Each page load made eight API calls at once, with the token about to expire
> and then expired. Every call got a 200, from one refresh. spt's current release
> got 401s in the same test and lost the session.

<!--docz:tasks:start-->
#### Tasks

- [x] Add the prerelease at an exact version
- [x] Rewrite `app.ts` on the package, with today's cookie names and key label,
      `extra` and `admit` for groups, and its write list and image source
- [x] Choose `signOut`: keep `client_id`, or take the default
- [x] Turn on telemetry and add the `OTEL_*` variables to its deployment
- [x] Delete the copied modules and their tests. Keep the app's own: write list
      against its contract, session route, and one sign-in run
- [x] In the tests that stay, set the mock issuer's `apiAudience`, since its access
      tokens are JWTs only with one, and pass groups as `user: { groups }`
- [x] Add a test that opens a cookie sealed by spt's current release
- [x] Update the image: the runtime install gets the build secret
- [x] Deploy, and check the list below
- [x] In a Keycloak test realm with "Revoke Refresh Token" on, run spt and load
      a page that makes several API calls as its token is about to expire
- [x] Fix what turns up in the package, release the next `-next` version, and
      take it

<!--docz:tasks:end-->

**Check in the deployment:**

- a session from before the deploy still works
- sign-in, sign-out and a write
- a page left open past its token's life refreshes without a reload
- someone outside the group gets the no-access page
- one trace runs from the UI server into the API

<!--docz:criteria:start-->
#### Success Criteria

- Every check above passes
- With Keycloak's refresh tokens working only once, the page loads with no 401
  and no trip through sign-in
- spt has no copy of a module the package provides
- Rolling back to the previous image, tried once, signs nobody out

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 8: Move boop

In boop's repository. It has the browser tests, and the mock issuer runs as its
own image there.

> **Deployed 2026-12-28, and checked by 2027-01-02.** The traces show a session
> from before the deploy still working, sign-ins, a write that reached the
> workflow it starts, and a sign-out. One trace runs from the UI server into the
> API. An anonymous API call got a 401 problem and a cross-origin write a 403.
> Reading the API with a script's own token was checked locally, not in the
> deployment. Nothing turned up to fix in the package.

<!--docz:tasks:start-->
#### Tasks

- [x] Add the prerelease at an exact version
- [x] Rewrite `app.ts` as in DESIGN-0001, with `callerBearer` on
- [x] Update what changes on purpose: 403 instead of 405 for an unlisted write,
      problems instead of `{error, message}`, and no paths in traces
- [x] Check that no script relies on the old 405 or error body
- [x] Delete the copied modules and their tests. Keep the write list and public
      reads checked against its OpenAPI document
- [x] Keep `issuer-main.ts` and `stack.ts` in boop, since no other app runs the
      issuer as a process. Import `startMockIssuer` from the package
- [x] Update the test issuer's image. It copies `mock-issuer.ts` and clears
      `.npmrc` today, so it needs the package and the build secret, in CI too
- [x] In `issuer-main.ts`, pass `ISSUER_GROUPS` as `user: { groups }`. The mock
      issuer's own `groups` option is gone, and TypeScript doesn't flag it there
- [x] Update the UI's own image the same way
- [x] Run the Playwright suite, then deploy and make phase 7's checks that apply

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- boop's unit, Playwright and image checks pass
- A script with its own token can still read the API through the UI
- A session from before the deploy still works
- boop has no copy of a module the package provides

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 9: Release 0.1.0

<!--docz:tasks:start-->
#### Tasks

- [x] Check that spt and boop are deployed on the same, latest prerelease. There
      is no minimum time: release once phases 7 and 8 pass. Both run `next.0`;
      `next.1` only moved the package to npmjs.org, and its `src` is identical
- [x] Go through both apps' logs for refused refreshes, failed callbacks, and
      401s that shouldn't be there
- [ ] Update DESIGN-0001 with anything that turned out differently
- [ ] Run `changeset pre exit`, and merge the version pull request
- [ ] Repeat phase 6's registry test against 0.1.0
- [ ] Move spt and boop to 0.1.0
- [ ] Report on #44, and set DESIGN-0001 to Implemented

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- `ui-server` 0.1.0 is published, and spt and boop run it
- Design system releases are normal versions again
- Nobody was signed out by either upgrade

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:phase:start-->
### Phase 10: The other apps

One pull request per app, in this order. Each can stop without holding up the
rest.

<!--docz:tasks:start-->
#### Tasks

- [ ] The fifth UI: like spt, but sign-in is optional. Without it, leave out
      `token` and pass the localhost origins
- [ ] repo-guardian: like boop, with its own cookie names and key label. Its
      mock issuer has drifted from boop's, so compare the two before deleting it
- [ ] lore: `./log`, `./redirect`, `./static`, `./health` and `./telemetry`
      only, with `styleSrc` and its always-on sampler
- [ ] In each: the image change, a test that opens a cookie from its last
      release (lore keeps its own cookie, so not there), and phase 7's checks
      that apply
- [ ] Once all four OIDC apps have run the package for longer than their
      `UI_SESSION_TTL`, remove support for cookies with no name inside and for
      the old login cookie name, in the next minor release
- [ ] Close #44

<!--docz:tasks:end-->

<!--docz:criteria:start-->
#### Success Criteria

- The four apps that sign in through OIDC have no copy of the shared modules
- lore uses the small modules and telemetry, and its sign-in is untouched
- A sign-in fix is one change here and one version bump per app
- A cookie with no name sealed inside is refused

<!--docz:criteria:end-->
<!--docz:phase:end-->

---

<!--docz:file-changes:start-->
## File Changes

In this repository. The apps' changes are listed in their phases.

| File | Action | Description |
| ---- | ------ | ----------- |
| `package.json` | Modify | Workspaces, limited test script |
| `bun.lock` | Modify | The new package and its dependencies |
| `justfile`, `.github/workflows/ci.yml` | Modify | Run the package's checks |
| `biome.json` | Modify | Allow `console.log` in `log.ts` |
| `.github/labeler.yml` | Modify | The package's `package.json` |
| `README.md` | Modify | Two packages, new release tags |
| `.changeset/pre.json` | Create, then delete | Prerelease mode, phases 6 to 9 |
| `test/boundary.test.ts` | Create | Neither package imports the other |
| `packages/ui-server/package.json` and config | Create | The package |
| `packages/ui-server/src/*.ts` | Create | One file per export, tests beside them |
| `packages/ui-server/src/testing/` | Create | Mock issuer, browser, `checkWrites` |
| `packages/ui-server/README.md` | Create | How to use it and move onto it |

<!--docz:file-changes:end-->

<!--docz:testing:start-->
## Testing Plan

- [x] Module tests over real HTTP against the mock issuer (phases 2 to 5)
- [x] The faults in DESIGN-0001, each first seen failing (phase 3)
- [x] Two servers sharing one issuer (phase 3)
- [ ] Cookies from boop's current code (phase 2) and from each app's last
      release (phases 7, 8 and 10)
- [ ] The published package in a scratch app and image (phase 6 done, phase 9)
- [ ] Each app's own suite, then the checks in its deployment (phases 7, 8
      and 10)

<!--docz:testing:end-->

<!--docz:dependencies:start-->
## Dependencies

- A Keycloak realm for testing, with "Revoke Refresh Token" on (phase 7)
- Write access to each app's repository, and a way to deploy it
- Each app installs from npmjs.org: the GitHub Packages lines are gone from
  its `.npmrc` and its lockfile is regenerated (ADR-0005)
- Design system releases are held, or go out as `-next` versions, from phase 6
  to phase 9
- The apps' move to design system 0.7.0 doesn't block this. Do it in a separate
  pull request, so a problem can be traced to one of them

<!--docz:dependencies:end-->

<!--docz:open-questions:start-->
## Open Questions

All five are settled. Option a was the recommendation for each.

### 1. How the package work is split into pull requests

> **Resolved 2026-12-26: (a).** One pull request per phase, 1 to 6.

- a. **(recommended)** One pull request per phase, 1 to 6. Sign-in and the
  proxy each get their own review, and `private` keeps the unfinished package
  from being published.
- b. One pull request for phases 1 to 5, as IMPL-0002 did. Fewer merges, but
  security code is reviewed in one large diff.

### 2. Where the other apps' work is tracked

> **Resolved 2026-12-26: (a).** In phase 10 of this plan.

- a. **(recommended)** In phase 10 here. #44 then closes when every app has
  moved, and one document shows how far along that is.
- b. In an IMPL doc in each app's repository. This one ends at 0.1.0 with #44
  closed, and the last moves are easier to lose track of.

### 3. How long spt and boop run the prerelease

> **Resolved 2026-12-26: (c).** No minimum. 0.1.0 is released as soon as phases 7 and 8
> pass.

Design system releases are held up until this ends.

- a. **(recommended)** One full working day each, at the same time. That covers
  an 8 hour session from start to end and a laptop waking up overnight.
- b. A week. More likely to catch something rare, and holds releases longer.
- c. No minimum. Release as soon as the checks pass.

### 4. Trying refresh token rotation at a real issuer

> **Resolved 2026-12-26: (a).** Phase 7 tries it in a Keycloak test realm.

The faults need refresh tokens that work once. Keycloak doesn't do that by
default, so an ordinary deployment won't show whether the fix works.

- a. **(recommended)** Turn on "Revoke Refresh Token" in a test realm, and try
  spt against it before 0.1.0.
- b. Rely on the mock issuer's rotation. Nothing to set up, but no real issuer
  has been tried.
- c. Turn it on in the realm the apps use. The best test, and it affects every
  client in that realm.

### 5. When to drop support for old cookies

> **Resolved 2026-12-26: (a).** Phase 10 removes both once all four apps have run the
> package for longer than a session lasts.

The package accepts sessions with no name sealed inside, and the old login
cookie name, so that upgrades sign nobody out.

- a. **(recommended)** Remove both in the first minor release after all four
  OIDC apps have run the package for longer than a session lasts.
- b. Keep them. Nothing to remember, but the check on a cookie's name never
  becomes strict.

<!--docz:open-questions:end-->

<!--docz:references:start-->
## References

- [DESIGN-0001](../design/0001-shared-ui-server-modules-sign-in-sessions-and-the-api-proxy.md):
  the design this carries out
- [RFC-0004](../rfc/0004-shared-ui-server-a-second-package-for-the-servers-in-front-of.md):
  the decision and the order of the apps
- [ADR-0001](../adr/0001-release-with-changesets-to-github-packages.md): how
  this repository releases
- [#44](https://github.com/donaldgifford/design-system/issues/44): the proposal
- [boop's server](https://github.com/donaldgifford/boop/tree/main/ui/server):
  the starting point
- [GitHub Packages visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)

<!--docz:references:end-->
