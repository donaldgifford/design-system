# @donaldgifford/ui-server

## 0.1.0-next.1

### Patch Changes

- [#70](https://github.com/donaldgifford/design-system/pull/70) [`7ab2277`](https://github.com/donaldgifford/design-system/commit/7ab22773c2174270df0d1a0b73a640c7c0ba8155) Thanks [@donaldgifford](https://github.com/donaldgifford)! - The packages are now published to npmjs.org, so they install with no `.npmrc`
  and no token. A repo that installed from GitHub Packages removes the
  `@donaldgifford:registry` and `//npm.pkg.github.com/:_authToken` lines from its
  `.npmrc` and regenerates its lockfile.

## 0.1.0-next.0

### Minor Changes

- [#63](https://github.com/donaldgifford/design-system/pull/63) [`1c1137d`](https://github.com/donaldgifford/design-system/commit/1c1137d99246703e68e4f6bddac705dca7326cdc) Thanks [@donaldgifford](https://github.com/donaldgifford)! - The first version: the server in front of the apps built on the design system.
  It has sign-in and sessions through an OIDC issuer, a proxy to the app's API,
  static files, security headers, health checks, tracing, and helpers for tests.
