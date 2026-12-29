---
"@donaldgifford/design-system": patch
"@donaldgifford/ui-server": patch
---

The packages are now published to npmjs.org, so they install with no `.npmrc`
and no token. A repo that installed from GitHub Packages removes the
`@donaldgifford:registry` and `//npm.pkg.github.com/:_authToken` lines from its
`.npmrc` and regenerates its lockfile.
