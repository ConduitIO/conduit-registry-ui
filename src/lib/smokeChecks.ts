/**
 * Pure checks used by scripts/post-deploy-smoke.ts against the DEPLOYED site.
 * Kept here, free of I/O, so each is unit-tested (test/smokeChecks.test.ts).
 */

/** The footer's `<code data-index-sha256>` value (BaseLayout.astro), or
 * undefined when the page has none or it is not a 64-char lowercase hex
 * digest (the dev-mode placeholder "—" included). */
export function extractIndexSha256(html: string): string | undefined {
  const m = /<code[^>]*\bdata-index-sha256\b[^>]*>\s*([0-9a-f]{64})\s*<\/code>/.exec(html);
  return m?.[1];
}

/**
 * Every URL the page LOADS (not merely links to) whose origin is not
 * `siteOrigin`: `src=` on any element, `srcset=` candidates, and `href=` on
 * `<link>` (stylesheets, preloads, icons). Plain `<a href>` navigation links
 * are not loads and are ignored. Relative URLs resolve against `siteOrigin`
 * and so are never foreign.
 */
export function foreignResourceURLs(html: string, siteOrigin: string): string[] {
  const own = new URL(siteOrigin).origin;
  const refs: string[] = [];
  for (const m of html.matchAll(/\bsrc\s*=\s*["']([^"']+)["']/gi)) refs.push(m[1]!);
  for (const m of html.matchAll(/\bsrcset\s*=\s*["']([^"']+)["']/gi)) {
    for (const cand of m[1]!.split(',')) {
      const u = cand.trim().split(/\s+/)[0];
      if (u) refs.push(u);
    }
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(m[0]);
    if (href) refs.push(href[1]!);
  }
  const foreign: string[] = [];
  for (const ref of refs) {
    let origin: string;
    try {
      origin = new URL(ref, own).origin;
    } catch {
      foreign.push(ref); // unparseable: report it rather than assume it is ours
      continue;
    }
    if (origin !== own) foreign.push(ref);
  }
  return foreign;
}
