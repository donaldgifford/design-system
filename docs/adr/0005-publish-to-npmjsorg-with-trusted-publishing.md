---
id: ADR-0005
title: "Publish to npmjs.org with trusted publishing"
status: Accepted
author: Donald Gifford
created: 2026-12-29
---

<!-- markdownlint-disable-file MD025 MD041 -->

# ADR-0005: Publish to npmjs.org with trusted publishing

<!--toc:start-->
<!-- markdownlint-capture -->
<!-- markdownlint-disable MD013 -->
- [Summary](#summary)
- [Context](#context)
- [Decision](#decision)
  - [Supporting Data](#supporting-data)
- [Consequences](#consequences)
  - [Positive](#positive)
  - [Negative](#negative)
  - [Neutral](#neutral)
- [Alternatives Considered](#alternatives-considered)
- [References](#references)
<!-- markdownlint-restore -->
<!--toc:end-->

<!--docz:summary:start-->
## Summary

Both packages are published to npmjs.org instead of GitHub Packages, so they
install with no token. The release workflow publishes with npm trusted
publishing and stores no npm token. This replaces the registry part of
[ADR-0001](0001-release-with-changesets-to-github-packages.md); changesets and
the release flow stay.

<!--docz:summary:end-->

<!--docz:context:start-->
## Context

ADR-0001 accepted that GitHub Packages needs a token for every install, even
of a public package. That cost turned out higher than judged. GitHub Packages
refuses GitHub App installation tokens (403 "Permission installation not
allowed to Read organization package"), so Renovate can't look the packages
up in any consuming repository and its lockfile step gets a 401
(donaldgifford/boop#85). Every app also carries an `.npmrc`, a CI token and a
Docker build secret for packages that are public.

<!--docz:context:end-->

<!--docz:decision:start-->
## Decision

- **Registry:** npmjs.org (`https://registry.npmjs.org/`), `access: public`,
  for `@donaldgifford/design-system` and `@donaldgifford/ui-server`.
- **Publishing:** npm trusted publishing. The release workflow has
  `id-token: write`, and npm exchanges the workflow's OIDC token for a
  short-lived publish token. No npm token is stored in the repository.
- **Trusted publisher, per package:** repository `donaldgifford/design-system`,
  workflow `release.yml`, no environment, with direct `npm publish` allowed.
  `changeset publish` runs `npm publish`, not `npm stage publish`.
- **History:** design-system 0.6.0 and 0.7.0 and ui-server 0.1.0-next.0 are
  republished to npmjs.org from the tarballs on GitHub Packages, because apps
  pin them. Older versions are not.
- **GitHub Packages:** nothing is deleted or unpublished. It gets no new
  versions.

### Supporting Data

Checked on 2026-12-29:

- Trusted publishing needs npm 11.5.1 and Node 22.14.0 or later. The pinned
  Node 24.14.0 ships npm 11.9.0.
- `@changesets/cli` 3.0.3 publishes with `npm publish <tarball> --access
  public --tag <tag>`. With a bun lockfile it uses npm.
- `changesets/action@v2` writes no `.npmrc` and lists `id-token: write` as
  the permission for trusted publishing.
- A trusted publisher created after 2026-09-03 allows only
  `npm stage publish` unless `npm publish` is ticked. One can't be edited,
  only deleted and created again, and it expires if it doesn't publish within
  two days of being created.

<!--docz:decision:end-->

<!--docz:consequences:start-->
## Consequences

<!-- What becomes easier or more difficult to do because of this change? -->

<!--docz:positive:start-->
### Positive

- Installs need no `.npmrc`, no token and no Docker build secret.
- Renovate can look the packages up in every consuming repository.
- No publishing secret to create or rotate, as before.
- Releases from this public repository get a provenance attestation.

<!--docz:positive:end-->

<!--docz:negative:start-->
### Negative

- The trusted publisher names `release.yml`. Renaming the workflow, or moving
  the repository, breaks publishing until the publisher is created again.
- A new package can't be released by the workflow alone. Its first version is
  published by hand, then its trusted publisher is added.
- Each consuming repository makes a one-time change: drop the scope and token
  lines from `.npmrc` and regenerate the lockfile.
- npmjs.org gave `ui-server` a `latest` tag on its first publish, so `latest`
  points at `0.1.0-next.0` until 0.1.0 is released. Apps pin exact versions,
  so this only matters to a range or a tag.

<!--docz:negative:end-->

<!--docz:neutral:start-->
### Neutral

- Each package has a `0.0.0-stage` version, a placeholder npmjs.org made at
  the first publish. It also keeps changesets publishing `ui-server`
  prereleases to `next`: changesets moves a package to `latest` only when
  every published version is a prerelease of the current tag.
- Versions before 0.6.0 exist only on GitHub Packages.
- `id-token: write` covers the whole release job. Splitting it into the
  action's `version` and `publish` sub-actions would narrow that, and is not
  done here.

<!--docz:neutral:end-->
<!--docz:consequences:end-->

<!--docz:alternatives:start-->
## Alternatives Considered

| Alternative | Why not |
| ----------- | ------- |
| Stay on GitHub Packages with a personal access token for Renovate | A long-lived token in every consuming repository, for public packages |
| npmjs.org with a stored automation token | A secret to rotate; trusted publishing needs none |
| Staged publishing (`npm stage publish`) | Each release needs a 2FA approval on npmjs.org, and the version pull request is already the review |
| JSR | A later option, tracked in issue #69 |
| Republish every version | Nothing pins the older ones |

<!--docz:alternatives:end-->

<!--docz:references:start-->
## References

- [ADR-0001](0001-release-with-changesets-to-github-packages.md)
- [npm trusted publishers](https://docs.npmjs.com/trusted-publishers)
- [changesets/action](https://github.com/changesets/action)

<!--docz:references:end-->
