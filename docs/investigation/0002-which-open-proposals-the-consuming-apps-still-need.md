---
id: INV-0002
title: "Which open proposals the consuming apps still need"
status: Concluded
author: Donald Gifford
created: 2026-12-24
---

<!-- markdownlint-disable-file MD025 MD041 -->

# INV-0002: Which open proposals the consuming apps still need

<!--toc:start-->
<!-- markdownlint-capture -->
<!-- markdownlint-disable MD013 -->
- [Question](#question)
- [Hypothesis](#hypothesis)
- [Context](#context)
- [Approach](#approach)
- [Environment](#environment)
- [Findings](#findings)
  - [#11: repo-guardian migration gaps](#11-repo-guardian-migration-gaps)
  - [#29: a direction on Meter](#29-a-direction-on-meter)
  - [#30: a Timeline time that follows the zone toggle](#30-a-timeline-time-that-follows-the-zone-toggle)
  - [#39: SeverityCounts](#39-severitycounts)
  - [#40: SlotMeter](#40-slotmeter)
  - [#41: ModelOutput](#41-modeloutput)
  - [#43: ListCard](#43-listcard)
  - [#44: shared app code](#44-shared-app-code)
  - [Gaps boop recorded but never filed](#gaps-boop-recorded-but-never-filed)
- [Conclusion](#conclusion)
- [Recommendation](#recommendation)
  - [Settled in review](#settled-in-review)
- [References](#references)
<!-- markdownlint-restore -->
<!--toc:end-->

<!--docz:question:start-->
## Question

Eight issues ask this package for something: the five titled "Proposal"
(#39, #40, #41, #43, #44) and #11, #29 and #30. For each one:

1. Does the app that filed it still need it, going by what is on that app's
   default branch today?
2. Does any other app need it?
3. Does it meet RFC-0001's entry rule, and if so, in what shape?

<!--docz:question:end-->

<!--docz:hypothesis:start-->
## Hypothesis

Some are stale. The apps worked around the gaps and shipped, and the package
has gone from 0.1.1 to 0.6.0 since the first of these was filed.

<!--docz:hypothesis:end-->

<!--docz:context:start-->
## Context

**Triggered by:** #11, #29, #30, #39, #40, #41, #43, #44

The bar is RFC-0001, "How a component gets in" (amended 2026-11-21):

- a running app uses it, or an app being built needs it and has seen it
  working there first;
- an app needs it to delete a local copy, or to not start one;
- it is not named after, or shaped around, one app's domain.

There is no "two users" requirement, so one user is not a reason to refuse.

<!--docz:context:end-->

<!--docz:approach:start-->
## Approach

1. Read each issue and its comments.
2. Fetch every consumer and search `origin/main`, not the local checkout.
3. For each proposal, find the local copy or workaround, count where it is
   used, and look for the same need in the other apps.
4. Compare with the package source at 0.6.0.
5. Repeat #44's file comparison on current default branches. Its own numbers
   came from checkouts that had not been refreshed.

Source was read, not run. Nothing was rendered, and no app was built against
a changed package.

<!--docz:approach:end-->

<!--docz:environment:start-->
## Environment

State on 2026-12-24:

| Component | Version / Value | Package pin |
| --- | --- | --- |
| boop | `0391761` | 0.4.0 |
| repo-guardian | `3324562` | 0.3.2 |
| lore | `217d5f2` | 0.6.0 |
| docz (`ui/`) | `3f67fa3` | 0.6.0 |
| spt | `main` | 0.4.0 |
| A fifth Bun and Hono UI, in spt's monorepo | `main` | 0.6.0 |

The package is at 0.6.0 (`c397e0c`).

<!--docz:environment:end-->

<!--docz:findings:start-->
## Findings

| Issue | Filed by | Still needed? | Other users today | Suggested action |
| --- | --- | --- | --- | --- |
| #11 migration gaps | repo-guardian | No, delivered | n/a | Close |
| #29 `Meter` direction | boop | No, boop dropped the meter | None | Closed 2026-12-24 |
| #30 `Timeline` time | boop | Yes | None | Build, smaller than proposed |
| #39 `SeverityCounts` | boop | Yes, live | None | Build, without the boop-only props |
| #40 `SlotMeter` | boop | Yes, live | None | Build, with one prop made generic |
| #41 `ModelOutput` | boop | Yes, live | None | Build as proposed |
| #43 `ListCard` | spt | Yes, live | boop | Build first |
| #44 shared app code | spt | Yes, and more than when filed | boop, repo-guardian, lore, the fifth UI | RFC; split the checks out |

### #11: repo-guardian migration gaps

**Delivered.** Everything triaged as "package" shipped in 0.2.0, and the later
requests in the thread shipped in 0.2.1, 0.3.0, 0.3.1 and 0.3.2.
repo-guardian#252 is closed and its adoption pull request (#255) merged on
2026-11-18. The last comment here is the 0.3.2 release note, with nothing
asked after it.

Some items triaged as "local" or "deferred" were settled later:

- A22 (popover option rows), A29 (inline loading and empty text) and the
  segmented control half of B22 are in the package since 0.4.0, as
  `option-rows`, `inline-state` and `segmented-control`. repo-guardian is on
  0.3.2 and still has its own `OptionRows.tsx`, `common.tsx` and
  `SegmentedTabs.tsx`. That is a pin bump and cleanup there, not work here.
- A23 (`collisionPadding`) was deferred until a call site needs it. None does.

### #29: a direction on `Meter`

**No longer needed.** boop removed the meter and its `spendTone` workaround in
`05bbee0` on 2026-11-22, the day after filing. The estate page now prints the
remaining budget as numbers (`BudgetCell`).

It could not go back to a meter as things stand: boop's API gives `remaining`
and `used_since_run_start` but no limit, so there is no percentage to draw.
boop confirmed on 2026-12-24 that it does not need this, and #29 was closed.

The only app that renders `Meter` is repo-guardian, for compliance, where high
is good. An app with a spend reading can still pass `tone`.

### #30: a `Timeline` time that follows the zone toggle

**Still needed, but the reported bug is worked around.** The issue says boop
fixes the text to UTC. It no longer does: `EventTimeline` reads `useTimeZone`
and formats each row in the chosen zone, so the toggle works.

What boop still lacks is what `Time` gives everywhere else: a `<time>` element
with `dateTime`, and the other zone on hover. `TimelineItem.when` and
`ChangelogItem.date` are still `string` at 0.6.0. boop shows the timeline in
three places (the repository page, the pull request page and the pull request
panel). No other app uses `Timeline`.

**Shape:** the issue's first option, `when: ReactNode`, and the same for
`date`. It is a type change that breaks no caller, and boop passes
`<Time iso={...} />`. The second option (`at` plus `timeStyle`) adds two props
to keep several apps consistent, and there is one app. boop keeps
`localizeTimes` either way, because it rewrites times inside summary text.

### #39: `SeverityCounts`

**Still needed.** The issue says it is not on a page yet. It is now: six call
sites across pull request effects, images, the pull request page and the
repository page, and `tally` is used on the estate page too. No other app
counts by severity.

The counts themselves are generic. Two props are not: `image` marks a
container image's counts, and `remains` is boop's "after this update" figure.
Under the third entry rule those stay in boop.

**Shape (agreed with boop, 2026-12-24):** `counts`, `empty` and `className`,
with `tally`, `SEVERITIES` and the types exported. `image` and `remains` are
dropped, and boop composes them around the package's component. The cost is
that boop's file shrinks instead of going away.

### #40: `SlotMeter`

**Still needed.** It is live in two places, the policy page and the policy
card. No other app has slots, which makes this the weakest of the three boop
components.

The drawing is generic, but the spoken text is hardcoded to "reserved for
routine", which is boop's release policy.

**Shape:** as proposed, with the reserved wording passed in (for example
`reservedLabel`).

### #41: `ModelOutput`

**Still needed.** It is live in the assessment view, and boop's tests require
every piece of model text to sit inside it. No other app frames model text
today.

It is generic, and it is the one where a shared copy matters most: taking
strings only, capping length and stripping bidi controls are safety rules that
each app would otherwise have to rediscover.

**Shape:** as proposed, plus the two changes in the issue's comment (wrapping
and `stripBidi`). boop's copy already has both.

### #43: `ListCard`

**Still needed, with two users.** boop renders it 18 times and spt 4 times. The
copies differ by 18 lines:

| Difference | spt | boop |
| --- | --- | --- |
| `selectedId`, `compact` | no | yes |
| `manual` passed to `DataTable` | yes | no (`sortable={false}` only) |
| Default empty text | "No {noun} yet." | "No {noun} match these filters." |

repo-guardian composes the same parts by hand in three views (findings,
remediations, repositories), so it is a possible third user. lore pages lists
too, but as rows rather than a table, so it does not fit there.

**Shape:** a block, not a Storybook recipe, since two apps already hold copies.
Take the union of the props, pass `manual`, and keep spt's empty text as the
default because it is true with or without filters. It takes list state as a
prop and fetches nothing, so it stays within RFC-0001.

### #44: shared app code

**Still needed, and the case is stronger than when it was filed.**

**There is a fifth copy.** On 2026-12-23, two days after the issue, another UI
in spt's monorepo copied spt's sign-in, session and config modules with their
tests. The issue does not count it.

Changed lines against spt, both sides counted:

| File | Lines in spt | boop | Fifth UI | repo-guardian | lore |
| --- | --- | --- | --- | --- | --- |
| `server/redirect.ts` | 18 | 0 | 2 | 12 | 0 |
| `server/oidc.ts` | 43 | 0 | 6 | 18 | – |
| `server/session.ts` | 144 | 10 | 6 | 72 | 144 |
| `server/auth.ts` | 220 | 65 | 49 | 146 | 263 |
| `server/health.ts` | 64 | 0 | – | 16 | 30 |
| `server/static.ts` | 98 | 26 | – | 46 | 46 |
| `server/proxy.ts` | 223 | 126 | 187 | 156 | 196 |
| `server/config.ts` | 325 | 46 | 239 | 220 | 324 |
| `server/testing/mock-issuer.ts` | 241 | 18 | 12 | 270 | – |
| `web/src/api/query.ts` | 25 | 6 | – | – | 8 |
| `web/src/api/client.ts` | 66 | 38 | 132 | 74 | 78 |
| `scripts/check-api.ts` | 22 | 2 | 2 | 29 | 2 |
| `scripts/check-tokens.ts` | 65 | 6 | – | 50 | 6 |
| `scripts/check-dist.ts` | 56 | 12 | – | 47 | 40 |

- **The issue's split holds.** Redirect, OIDC and session are nearly the same
  in spt, boop and the fifth UI. Proxy and config are per app and would take
  options.
- **lore is traced.** The issue says only boop is. lore has had
  `server/tracing.ts` (193 lines) since 2026-12-15, written separately from
  boop's `telemetry.ts` (134 lines), so there are two versions to reconcile.
- **lore's sign-in and session are its own.** It can share the small modules
  and the checks, not auth.

**Where it lives.** The issue's three options:

- **b, a `./server/*` export here: rule out.** RFC-0001 says nothing in the
  package fetches data or knows about routing, and every component consumer
  would resolve `hono`, `jose` and `openid-client`.
- **c, the monorepo: a poor fit.** It is private, while boop, repo-guardian
  and lore are public. A separate public repository would work, but adds a
  second release setup.
- **a, a second package in this repository: the best fit.** The release flow
  and registry access are already in place. The cost is turning this
  repository into a workspace.

This changes what the repository is for, so it needs an RFC, which
CONTRIBUTING asks for on larger proposals.

**`check-tokens` does not have to wait.** It enforces this package's own rule,
that apps paint only with its tokens, and four apps carry a copy. It needs no
server code and no workspace.

### Gaps boop recorded but never filed

boop's IMPL-0005 (12.7) lists more gaps and defers filing them to a person.
Two have workarounds in boop's code, and one of them is a real gap:

- `FilterChip` has no removable form. boop wrote `RemovableChip`, used in four
  views (findings, imports, pulls, waiting).
  Filed as #46.
- A link inside a `ListRow` carries `relative z-10`. This is not a gap today:
  the class only matters when the row itself is clickable, and boop's two rows
  with links inside them are not. boop can drop it. (Corrected 2026-12-24;
  this was first listed as a confirmed gap.)

The rest of that list (a `DataTable` caption, a debounced search input,
`SegmentedControl` on narrow screens) was not checked against 0.6.0.

<!--docz:findings:end-->

<!--docz:conclusion:start-->
## Conclusion

**Answer:** Yes, for six of the eight. #11 and #29 are no longer needed.

- **Close:** #11 is delivered, and #29 lost its only user.
- **Build:** #30, #39, #40, #41 and #43 are all backed by code running in the
  app that asked, and all pass the entry rule. #39 and #40 need boop's domain
  taken out first.
- **Decide:** #44 is a real and growing need, but where it lives is an RFC.

None of them blocks an app. Each has a working local copy, so what the package
gains is deleted duplicates, not unblocked features.

<!--docz:conclusion:end-->

<!--docz:recommendation:start-->
## Recommendation

1. Close #11, with a comment saying that everything it asked for shipped by
   0.3.2.
   Link this document as the evidence. #29 is already closed (2026-12-24).
2. Ship #43, #30, #41, #39 and #40 in one minor release, in that order if it
   has to be split. boop then takes one pin bump and removes its copies, and
   spt removes its `ListCard`. Both move from 0.4.0, so they pick up 0.5.0 and
   0.6.0 as well.
3. Open an RFC for #44, proposing a second package here: the shared server
   code that sits in front of each UI. Sign-in is the largest part (OIDC,
   the session cookie, the auth routes and the mock issuer for tests), but it
   is not only an auth package. It also covers the API proxy, health routes,
   static files and tracing. spt and boop are the first two consumers, then
   the fifth UI, whose sign-in code is the closest to spt's. The RFC decides
   whether #44's browser-side helpers (the query defaults and API client) go
   in it too.
4. Split `check-tokens` out of #44 into its own issue (#47).
5. File boop's one confirmed gap, the removable `FilterChip`, as an issue
   (#46).

### Settled in review

1. **#29:** does boop still want a budget meter? **Settled:** no. boop
   confirmed on 2026-12-24 and the issue is closed.
2. **#39:** do `image` and `remains` stay in boop? **Settled:** yes. boop
   agreed on 2026-12-24 and composes both itself.
3. **#40:** package or local? It passes the rule but has one user and a narrow
   purpose. **Settled:** package, last.
4. **#44:** is a second package in this repository the direction the RFC should
   argue for? **Settled:** yes.

<!--docz:recommendation:end-->

<!--docz:references:start-->
## References

- Issues: [#11](https://github.com/donaldgifford/design-system/issues/11),
  [#29](https://github.com/donaldgifford/design-system/issues/29),
  [#30](https://github.com/donaldgifford/design-system/issues/30),
  [#39](https://github.com/donaldgifford/design-system/issues/39),
  [#40](https://github.com/donaldgifford/design-system/issues/40),
  [#41](https://github.com/donaldgifford/design-system/issues/41),
  [#43](https://github.com/donaldgifford/design-system/issues/43),
  [#44](https://github.com/donaldgifford/design-system/issues/44)
- [RFC-0001](../rfc/0001-shared-design-system-and-component-library-for-repo-guardian.md),
  "How a component gets in"
- [repo-guardian#252](https://github.com/donaldgifford/repo-guardian/issues/252)
  and [#255](https://github.com/donaldgifford/repo-guardian/pull/255)
- boop
  [DESIGN-0013](https://github.com/donaldgifford/boop/blob/main/docs/design/0013-boop-ui-security-policy-and-assessment-views.md)
  (the three components) and
  [IMPL-0005](https://github.com/donaldgifford/boop/blob/main/docs/impl/0005-event-store-api-and-management-ui.md)
  12.7 (component gaps)

<!--docz:references:end-->
