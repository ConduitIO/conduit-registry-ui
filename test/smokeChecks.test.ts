import { describe, expect, it } from 'vitest';
import { extractIndexSha256, foreignResourceURLs } from '../src/lib/smokeChecks';

const HASH = 'a'.repeat(64);

describe('extractIndexSha256', () => {
  it('reads the footer digest', () => {
    expect(extractIndexSha256(`<p>index sha256 <code data-index-sha256>${HASH}</code>.</p>`)).toBe(
      HASH
    );
  });

  it('tolerates other attributes and whitespace (Astro adds data-astro-cid-*)', () => {
    expect(
      extractIndexSha256(`<code data-astro-cid-x data-index-sha256 class="h">\n ${HASH} </code>`)
    ).toBe(HASH);
  });

  it('returns undefined for the dev placeholder, a short or uppercase digest, or no footer', () => {
    expect(extractIndexSha256('<code data-index-sha256>—</code>')).toBeUndefined();
    expect(extractIndexSha256(`<code data-index-sha256>${'a'.repeat(63)}</code>`)).toBeUndefined();
    expect(extractIndexSha256(`<code data-index-sha256>${'A'.repeat(64)}</code>`)).toBeUndefined();
    expect(extractIndexSha256('<html></html>')).toBeUndefined();
  });
});

describe('foreignResourceURLs', () => {
  const site = 'https://connectors.conduitdata.io';

  it('accepts relative and same-origin loads', () => {
    const html =
      '<script src="/_astro/a.js"></script><link rel="stylesheet" href="/_astro/b.css">' +
      `<img src="${site}/logo.svg" srcset="/a.png 1x, /b.png 2x">`;
    expect(foreignResourceURLs(html, site)).toEqual([]);
  });

  it('ignores <a href> navigation links to other origins', () => {
    const html =
      '<a href="https://registry.conduitdata.io/index.json">index</a>' +
      '<a href="https://github.com/ConduitIO/conduit-connector-registry">src</a>';
    expect(foreignResourceURLs(html, site)).toEqual([]);
  });

  it('reports every foreign load: script, stylesheet, image, srcset candidate', () => {
    const html =
      '<script src="https://cdn.example/x.js"></script>' +
      '<link rel="stylesheet" href="https://fonts.example/f.css">' +
      '<img src="//tracker.example/p.gif">' +
      '<img srcset="/ok.png 1x, https://img.example/b.png 2x">';
    expect(foreignResourceURLs(html, site)).toEqual([
      'https://cdn.example/x.js',
      '//tracker.example/p.gif',
      'https://img.example/b.png',
      'https://fonts.example/f.css',
    ]);
  });

  it('treats the index host as foreign for loads: the site must not fetch the index at runtime', () => {
    expect(
      foreignResourceURLs('<script src="https://registry.conduitdata.io/x.js"></script>', site)
    ).toEqual(['https://registry.conduitdata.io/x.js']);
  });
});
