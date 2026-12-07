#!/usr/bin/env tsx
/**
 * Post-deploy smoke check, run by the deploy workflow's `smoke` job AFTER the
 * GitHub Pages deploy. It checks the DEPLOYED site against two digests it is
 * given, and never rebuilds: a rebuild would fetch the index again and test
 * a fresh build, not what was deployed.
 *
 * Checks (docs/design-documents/20261203-registry-web-ui-deployment.md in
 * ConduitIO/conduit, "Upgrade and rollback", step 3):
 *
 *   1. `/` serves the catalogue (200, contains "Connectors").
 *   2. `/verify/` serves 200.
 *   3. `/index.json` is NOT served (any 2xx fails). The index has one origin,
 *      registry.conduitdata.io, served by conduit-connector-registry.
 *   4. The footer's index sha256 equals EXPECTED_INDEX_SHA256, the digest the
 *      build job computed: the site serves what this run built.
 *   5. It also equals LIVE_INDEX_SHA256, the digest of the live index as
 *      accepted by a fresh `registry-verify --require-root` run in the smoke
 *      job: the site is not behind the index. A re-sign between the build and
 *      this check also fails it; that is a safe red, and re-running the
 *      workflow clears it.
 *   6. Neither `/` nor `/verify/` loads anything from another origin.
 *
 * Pages caches pages for up to 10 minutes (cache-control: max-age=600), so
 * every fetch carries a per-run query string and checks 1 to 4 are retried
 * for a few minutes before the job fails.
 *
 * Environment:
 *   SITE_URL              deployed origin, e.g. https://connectors.conduitdata.io
 *   EXPECTED_INDEX_SHA256 digest from the build job's render model
 *   LIVE_INDEX_SHA256     digest of a fresh verifier run against the live index
 *   SMOKE_NONCE           cache-busting query value (the workflow passes the run id)
 */
import { extractIndexSha256, foreignResourceURLs } from '../src/lib/smokeChecks';

// Every fetch MUST time out: a host that accepts and never responds would
// otherwise hang the job (deploys queue behind it, cancel-in-progress: false).
const FETCH_TIMEOUT_MS = 30_000;
const ATTEMPTS = 6;
const RETRY_DELAY_MS = 30_000;

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} env var is required`);
  return v;
}

const HEX64 = /^[0-9a-f]{64}$/;

async function get(url: URL): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' });
}

async function checkOnce(siteUrl: string, nonce: string, expected: string): Promise<string[]> {
  const bust = (p: string) => {
    const u = new URL(p, siteUrl);
    u.searchParams.set('smoke', nonce);
    return u;
  };

  const root = await get(bust('/'));
  if (!root.ok) return [`/ returned HTTP ${root.status}`];
  const rootHtml = await root.text();
  const problems: string[] = [];
  if (!rootHtml.includes('Connectors')) problems.push('/ does not contain "Connectors"');

  const verify = await get(bust('/verify/'));
  if (!verify.ok) problems.push(`/verify/ returned HTTP ${verify.status}`);
  const verifyHtml = verify.ok ? await verify.text() : '';

  const index = await get(bust('/index.json'));
  if (index.ok) {
    problems.push(`/index.json returned HTTP ${index.status}: this site must not serve the index`);
  }

  const pageHash = extractIndexSha256(rootHtml);
  if (!pageHash) problems.push('/ has no index sha256 in its footer');
  else if (pageHash !== expected) {
    problems.push(
      `footer index sha256 ${pageHash} != this run's build ${expected} (stale cache or wrong deploy)`
    );
  }

  for (const [p, html] of [
    ['/', rootHtml],
    ['/verify/', verifyHtml],
  ] as const) {
    const foreign = foreignResourceURLs(html, siteUrl);
    if (foreign.length) problems.push(`${p} loads from other origins: ${foreign.join(', ')}`);
  }
  return problems;
}

async function main(): Promise<void> {
  const siteUrl = requireEnv('SITE_URL');
  const expected = requireEnv('EXPECTED_INDEX_SHA256');
  const live = requireEnv('LIVE_INDEX_SHA256');
  const nonce = process.env['SMOKE_NONCE'] ?? String(Date.now());
  for (const [n, v] of [
    ['EXPECTED_INDEX_SHA256', expected],
    ['LIVE_INDEX_SHA256', live],
  ] as const) {
    if (!HEX64.test(v)) throw new Error(`${n} is not a lowercase sha256 hex digest: ${v}`);
  }

  let problems: string[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    console.log(`[smoke] attempt ${attempt}/${ATTEMPTS} against ${siteUrl}`);
    try {
      problems = await checkOnce(siteUrl, nonce, expected);
    } catch (err) {
      problems = [`fetch failed: ${(err as Error).message}`];
    }
    if (problems.length === 0) break;
    for (const p of problems) console.log(`[smoke]   ${p}`);
    if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  }
  if (problems.length) throw new Error(problems.join('; '));
  console.log('[smoke] deployed site: catalogue, /verify/, no /index.json, digest of this build.');

  if (expected !== live) {
    throw new Error(
      `the deployed site shows index sha256 ${expected}, but the live index verifies as ${live}: ` +
        `the index changed after this build (re-run the workflow) or the site is behind`
    );
  }
  console.log('[smoke] footer digest equals a fresh verify of the live index. PASSED.');
}

main().catch((err: unknown) => {
  console.error('[smoke] FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
