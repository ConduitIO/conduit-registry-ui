# conduit-registry-ui

The public web UI for the Conduit connector registry — a static site generated at build time
from the signed registry index. No backend, no client-side fetch-and-render of the catalog:
every connector and processor fact on every page traces back to a field in the index, rendered
as real, crawlable HTML that's fully present with JavaScript disabled.

**This site is a convenience. The `conduit` CLI is the authority.** See "Trust model" below
before reading anything on this site as a security claim.

## Relocation

This repo's history starts life as `web/` inside `ConduitIO/conduit-connector-registry`
(commits `36f6b28` and `9c92e6c`, both by the original author, preserved via
`git filter-repo --path web/ --path-rename web/:` — a full history split, not a squashed
import). That repo now owns only the signed index (`index/`, served at
`registry.conduitdata.io/index.json`, which is `registry.DefaultIndexURL` compiled into every
shipped `conduit` binary). This repo owns the web UI that reads it. See WS4's plan
(`ws4-registry-ui-plan.md` §4, "Decouple the index from the site") for why: shipping the two
together meant an a11y or lint failure in the UI could block a security yank from reaching
users.

This site never changes what `registry.conduitdata.io/index.json` serves and serves no copy of
the index itself. It is deployed on its own hostname, `connectors.conduitdata.io` (see "Deploy"
below and `docs/design-documents/20261203-registry-web-ui-deployment.md` in `ConduitIO/conduit`).

## Stack

**Astro (static output) + React islands**, not a Vite CSR SPA. Astro ships zero client JS by
default and opts individual components into hydration explicitly; the two islands are the
search box (`src/components/SearchBox.tsx`) and the copy-install-command button
(`src/components/CopyInstallButton.tsx`). Every badge/tag/banner/compat-cell renders as plain
server-generated HTML with no hydration.

Shared visual language with `conduit-ui` (the in-engine built-in UI): `src/styles/tokens.css`
is a verbatim copy of that repo's token file (see `scripts/check-token-drift.ts`).

## Trust model

**This site is a convenience. The `conduit` CLI is the authority. If they disagree, believe the
CLI.**

Two distinct "verified" claims exist on this site. Say them separately:

- **The index is root-verified — REAL (S2).** The build runs the Go verifier CLI
  (`cmd/registry-verify`, WS4 S2), which imports the conduit CLI's own verifier and compiled-in
  trust anchors (`registry.DefaultTrustAnchors()` — no PEM is copied here, and this site can
  never claim more than the CLI would accept). With `--require-root`, the CLI checks the index's
  root signature, refuses a freshness-only acceptance outright, checks rollback against the
  committed high-water state (`verify/state.json`), and enforces the CLI's own 7-day staleness
  window. Any failure exits non-zero before `astro build` runs: **an index the conduit CLI
  would refuse cannot reach this site.** The verdict (exit 0) flows into the render model as
  `verified: true` (`src/lib/verifyViaCli.ts`).
- **The per-version verdict — pass / fail / not-attempted (S3).** At build time the same CLI's
  `--artifacts` pass (after the index verdict) reads every version's Sigstore signature and
  SLSA provenance references **out of the verified index itself**, fetches only the referenced
  bundles (never the binaries — bounded at 1 MiB), and cryptographically verifies each one
  against the trust anchors, the publisher's pinned OIDC identity, and the SLSA builder
  identity — binding the subject digest to the sha256 the index declares. The result is a
  three-state verdict per version: **pass** (every signature and provenance verified and
  bound), **fail** with the reason (a check failed), or **not-attempted** with the reason (no
  provenance reference in the index, an unfetchable bundle, a malformed declaration — a
  missing reference is never a pass). A revoked publisher's versions always render **fail**
  with the revocation reason: a verifying signature under a revoked identity does not
  establish trust — that is a trust failure, not an abstention, and the crypto row's as-of
  date is kept. Verdicts are computed once, at build time, and frozen into the site; nothing
  on this site re-verifies and no runtime code touches the network. The honest semantics live
  in `src/lib/verdicts.ts`, the report is written to `verify/artifacts.json`, and the full
  record — what was verified, how, when, and what it does not mean — is the `/verify` page.
- **Processors are covered by the same artifacts pass** (WS4 S5): a processor version's
  single wasip1/wasm artifact goes through the identical bundle verification and binding
  checks and renders the identical three-state badge — there is no two-tier honesty, no
  presence-pass anywhere on this site. Version minima (`Min Conduit` / `Min protocol`) are
  labeled on every page as publisher-declared — a floor, not a tested compatibility claim.

The only verification that actually protects an install is your own CLI:

```sh
conduit connectors install <name>
conduit connectors audit
```

`conduit connectors install` independently verifies the index envelope's signature, per-artifact
Sigstore signatures and SLSA provenance against pinned identities, staleness, and rollback —
unconditionally, on every install, regardless of what any web page says. See
`ws4-registry-ui-plan.md` §1 for the exact verification the CLI performs.

One thing the site still does not do, and will not: it never downloads or checks the artifact
**binaries** (only the small signature/provenance bundles), so an install-time check by your CLI
remains the authoritative check of the bytes you actually get.

## Deploy

`.github/workflows/deploy.yml` deploys this site to GitHub Pages at
`https://connectors.conduitdata.io`, every 6 hours and on manual dispatch. It holds no credential
for the index repo and is not triggered by it: a yank reaches clients from
`registry.conduitdata.io` at once, and this catalogue catches up on its next run.

- The build verifies the live index from the CLI's compiled-in URL (any `REGISTRY_INDEX_URL` is
  refused in Actions) and runs every gate (format, lint, typecheck, tests, build, axe) before the
  Pages artifact exists. Any failure, including a stale or rolled-back index, leaves the deployed
  site as it was.
- The build fails if `dist/index.json` exists. The footer prints the sha256 of the verified index
  bytes and links to `https://registry.conduitdata.io/index.json`.
- The `smoke` job does not rebuild. It checks the deployed site: `/` and `/verify/` serve, `/index.json`
  is not served, the footer digest equals the one the build job verified and the one a fresh
  `registry-verify` run computes from the live index, and no page loads from another origin.
- Rollback: `gh workflow run deploy.yml --repo ConduitIO/conduit-registry-ui -f ref=<commit>`.
  The rollback floor (`verify/state.json`) always comes from `main`. Pages artifacts are kept 14
  days, so re-running an earlier run's `deploy` job also works.

## Out of scope for v0.20

- **Config-schema summaries on connector pages** (amended AC 4.3): the frozen index schema
  carries no config schema, so per-connector pages show versions, install command, and the
  platform matrix — not a config reference. Connector config docs live with the connectors
  themselves; wiring index-carried config schemas is a schema change in the registry repo.
- **`sourceSystem` search** (amended AC 4.2): the field does not exist in the frozen schema.
  Search covers the fields that do exist — `name`, `displayName`, `description`, `repository`.
- **Real download stats** (amended AC 4.7): no Scarf token or provisioned endpoint, so the
  Downloads section is absent from the built site (`grep -c "Downloads" dist/` = 0). The merge
  plumbing (`src/lib/scarfStats.ts`, `scripts/fetchScarfStats.ts`) stays as the wiring for when
  a real source exists.

## Build pipeline (`npm run build`, `scripts/build-site.ts`)

1. **Fetch + verify the live signed index with the Go verifier CLI** (`cmd/registry-verify`,
   `--require-root`; the CLI's compiled-in default is `registry.DefaultIndexURL` —
   `registry.conduitdata.io/index.json`). The CLI imports the conduit CLI's own verifier and
   compiled-in trust anchors: root-signature check, freshness-only acceptance refused outright,
   rollback against the committed high-water state (`verify/state.json`), and the CLI's own
   7-day staleness window. Any failure — `ERR_INDEX_UNREACHABLE`, `ERR_INDEX_INTEGRITY`,
   `ERR_INDEX_ROLLBACK`, `ERR_INDEX_STALE`, ... — exits non-zero here.
2. The CLI's exit 0 **is** the verification verdict; the verified RAW bytes it wrote to
   `verify/index.json` flow onward untouched (never re-parsed into a trust decision).
3. **Per-version artifact verdicts** (the `--artifacts` pass): the same CLI reads the
   signature/provenance references out of the verified index, fetches the bundles (bounded at
   1 MiB, never the binaries), verifies each against the trust anchors and pinned identities,
   and binds subject digests to the index-declared sha256 — writing the three-state verdict
   report to `verify/artifacts.json`. This pass never fails the build: an unfetchable or
   malformed bundle degrades that version's verdict to not-attempted, it never takes the site
   down. A report whose index identity does not match the verified index's is a build error
   (`ERR_ARTIFACTS_REPORT_MISMATCH`).
4. Derive the render model (every computed fact — verified, per-version verdicts, effective
   status, default version, compat matrix, index age for the staleness banner — computed once,
   here).
5. Fetch Scarf download stats, best-effort (never fails the build; no real data source is
   provisioned today, so this degrades to "unavailable" and the stats section is not rendered).
6. `astro build`.
7. Record the sha256 of the verified bytes in the render model (the footer prints it) and fail
   if `dist/index.json` exists: this site never serves a copy of the index.

A failure at steps 1-5 exits non-zero **before** `astro build` ever runs — and `dist/` is
removed at pipeline start, so a failed build provably leaves no `dist/` at all. The deployed
site is untouched until a fully successful build's artifact is deployed.

### Build inputs (environment)

| Variable                          | Meaning                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REGISTRY_INDEX_URL`              | `--index` to pass the CLI (URL or local path). Unset = the CLI's default, the **live** index. **Refused in GitHub Actions** (`ERR_BUILD_CONFIG`).                               |
| `REGISTRY_VERIFY_BIN`             | Path to a prebuilt `registry-verify` binary (CI builds one). Unset = `go run ./cmd/registry-verify` (requires Go — local dev).                                                  |
| `REGISTRY_VERIFY_ANCHORS_FILE`    | `--anchors-file` to pass the CLI — the test/offline anchors facility. **Refused in GitHub Actions** (`ERR_BUILD_CONFIG`).                                                       |
| `REGISTRY_VERIFY_TRUST_ROOT_FILE` | `--trust-root-file` to pass the CLI — the test/offline Sigstore trust root the `--artifacts` pass verifies bundles against. **Refused in GitHub Actions** (`ERR_BUILD_CONFIG`). |

`REGISTRY_INDEX_URL`, `REGISTRY_VERIFY_ANCHORS_FILE`, and `REGISTRY_VERIFY_TRUST_ROOT_FILE` are the
functional equivalent of
the deleted staleness override — they bypass the trust chain — so CI hard-fails on any of them
instead of trusting a comment: a GitHub Actions build always verifies the **live** index against
the **compiled-in** production anchors and trust root. All three remain fully available for
local and offline builds.

The pre-S2 knobs `REGISTRY_INDEX_PATH` and `REGISTRY_MAX_STALENESS_MS` are **gone**: the build
no longer reads a fixture from disk by default, and the staleness window is the CLI's own 7 days
(`index.DefaultMaxStaleness`) — not a build knob at all. A genuinely stale live index fails the
build with `ERR_INDEX_STALE`, and that is the alarm, not a config problem (see the CI section
below).

### CI and the staleness alarm

`.github/workflows/ci.yml` runs the real verify against the **live** index on every build — PRs
included. A red build-and-test with no code change therefore means the live index is stale
(>7 days), tampered, or rolled back — a problem with the index, not with this repo's code.
That is a feature: the build is the alarm. The fix is a human action (refresh/re-sign the index,
or explicitly acknowledge the state), then re-dispatch — never a staleness override. The
`ratchet-state` job commits the updated `verify/state.json` back to `main` after a successful
main-branch build, so the rollback floor stays armed across CI runs; that job is
self-terminating (the rebuild it triggers finds the state unchanged and pushes nothing).

## Scripts

| Command                                 | Purpose                                                                                                                                         |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                           | Astro dev server                                                                                                                                |
| `npm run build`                         | The full pipeline above                                                                                                                         |
| `npm run typecheck`                     | `astro check` (TypeScript, strict)                                                                                                              |
| `npm run lint` / `npm run format:check` | ESLint (jsx-a11y on) / Prettier                                                                                                                 |
| `npm test`                              | Vitest unit + component + build-pipeline-integration tests                                                                                      |
| `npm run axe`                           | Automated a11y scan (axe-core via real headless Chromium) against the built `dist/`                                                             |
| `npm run smoke:deployed`                | Post-deploy check of the deployed site (run by `deploy.yml`): pages serve, no `/index.json`, footer digest matches the build and the live index |
| `npm run check:tokens`                  | Diffs `tokens.css` against `conduit-ui`'s copy                                                                                                  |

## Known, flagged gaps (not silently deferred)

- **Live entries carry no descriptions** (registry content work, deferred to v0.21): search
  covers `name`/`displayName`/`description`/`repository`, but description search no-ops on live
  data until the index gains descriptions. The degradation is tested both ways — entries with
  no description are still findable by name/displayName/repository and are never dropped from
  results (`test/searchBox.test.tsx`).
- Processors render on the catalogue page and on `/processors/<name>/` pages but are not yet in
  the search manifest (`search-manifest.json` covers connectors only) — a search for `ai.chunk`
  finds nothing today. Adding processors to search is a small follow-up (S4/S5 deliberately kept
  the search surface unchanged).
- No `deprecated` or `all-versions-yanked` connector exists in the current fixture data, so the
  a11y scan's status-variant coverage is active + revoked only for full-page scans; the
  `deprecated`/`yanked` component states are covered at the component level instead
  (`test/components.test.tsx`).

## License

Apache-2.0. See `LICENSE.md`.
