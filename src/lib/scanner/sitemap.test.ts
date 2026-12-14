import { describe, it, expect } from 'vitest';
import { extractLocs, MAX_SAMPLE_PAGES, sampleUrls, type SampledSitemap } from './sitemap';

/*
 * Regression tests for the CDATA bug.
 *
 * Both dominant WordPress SEO plugins wrap <loc> contents in CDATA. Failing
 * to unwrap it made sitemap discovery return nothing on most WordPress
 * sites, which reported a false "No sitemap exists" and silently dropped
 * every check that needs the page sample.
 */

describe('extractLocs', () => {
  it('unwraps CDATA, as AIOSEO and Yoast emit it', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc><![CDATA[https://www.example.com/post-sitemap.xml]]></loc>
    <lastmod><![CDATA[2026-07-31T17:19:02+00:00]]></lastmod>
  </sitemap>
  <sitemap>
    <loc><![CDATA[https://www.example.com/page-sitemap.xml]]></loc>
  </sitemap>
</sitemapindex>`;

    expect(extractLocs(xml)).toEqual([
      'https://www.example.com/post-sitemap.xml',
      'https://www.example.com/page-sitemap.xml',
    ]);
  });

  it('still reads plain, un-wrapped values', () => {
    const xml = `<urlset><url><loc>https://example.com/a</loc></url>
      <url><loc>https://example.com/b</loc></url></urlset>`;
    expect(extractLocs(xml)).toEqual(['https://example.com/a', 'https://example.com/b']);
  });

  it('tolerates whitespace and newlines inside the tag', () => {
    const xml = '<url><loc>\n   https://example.com/spaced\n  </loc></url>';
    expect(extractLocs(xml)).toEqual(['https://example.com/spaced']);
  });

  it('decodes XML entities in query strings', () => {
    const xml = '<loc>https://example.com/?a=1&amp;b=2</loc>';
    expect(extractLocs(xml)).toEqual(['https://example.com/?a=1&b=2']);
  });

  it('handles a namespaced or attributed loc element', () => {
    const xml = '<loc xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">https://example.com/x</loc>';
    expect(extractLocs(xml)).toEqual(['https://example.com/x']);
  });

  it('skips empty values rather than emitting blanks', () => {
    expect(extractLocs('<loc></loc><loc><![CDATA[]]></loc><loc>   </loc>')).toEqual([]);
  });

  it('returns nothing for a document with no loc tags', () => {
    expect(extractLocs('<html><body>not a sitemap</body></html>')).toEqual([]);
  });
});

/*
 * CREA-8. recycleoldtech.com's sitemap lists its homepage as
 * "https://www.recycleoldtech.com" - no trailing slash - while the sample
 * starts from "https://www.recycleoldtech.com/". Compared as strings they
 * differ, so the homepage was fetched twice and the metadata check reported
 * the page as a duplicate of itself.
 */
describe('sampleUrls', () => {
  const ORIGIN = 'https://www.recycleoldtech.com';

  function sitemapOf(...urls: string[]): SampledSitemap {
    return { urls, source: 'sitemap', sourceUrl: `${ORIGIN}/sitemap_index.xml`, sitemapMissing: false };
  }

  it('samples the homepage once when the sitemap lists it without a trailing slash', () => {
    const urls = sampleUrls(
      sitemapOf('https://www.recycleoldtech.com', 'https://www.recycleoldtech.com/about/', 'https://www.recycleoldtech.com/contact/'),
      '',
      ORIGIN
    );
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/about/`, `${ORIGIN}/contact/`]);
    expect(urls.filter((u) => u === `${ORIGIN}/`)).toHaveLength(1);
  });

  it('keeps the homepage first and distinct pages after it', () => {
    const urls = sampleUrls(
      sitemapOf('https://www.recycleoldtech.com/about/', 'https://www.recycleoldtech.com', 'https://www.recycleoldtech.com/about/'),
      '',
      ORIGIN
    );
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/about/`]);
  });

  it('drops the fragment before de-duping', () => {
    const urls = sampleUrls(
      sitemapOf(`${ORIGIN}/#top`, `${ORIGIN}/about/#top`, `${ORIGIN}/about`, `${ORIGIN}/about/`),
      '',
      ORIGIN
    );
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/about/`, `${ORIGIN}/about`]);
  });

  it('follows the host the precheck resolved over the sitemap spelling', () => {
    const urls = sampleUrls(
      sitemapOf('https://recycleoldtech.com', 'https://recycleoldtech.com/about/', 'https://other.example/'),
      '',
      ORIGIN
    );
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/about/`]);
  });

  it('still de-dupes links found by the no-sitemap crawl', () => {
    const html = `<a href="/">Home</a><a href="/about">About</a><a href="/about/">About</a><a href="/about#team">Team</a>`;
    const urls = sampleUrls({ urls: [], source: 'none', sitemapMissing: true }, html, ORIGIN);
    expect(urls).toEqual([`${ORIGIN}/`, `${ORIGIN}/about`, `${ORIGIN}/about/`]);
  });

  it('does not exceed the sample budget while de-duping', () => {
    // 40 distinct pages (the first is the bare homepage), with a repeat of
    // the bare homepage slipped in after every third one.
    const pages = Array.from({ length: 40 }, (_, i) => (i === 0 ? 'https://www.recycleoldtech.com' : `https://www.recycleoldtech.com/p${i}/`));
    const pool = pages.flatMap((url, i) => (i % 3 === 0 ? [url, 'https://www.recycleoldtech.com'] : [url]));
    const urls = sampleUrls(sitemapOf(...pool), '', ORIGIN);
    expect(urls).toHaveLength(MAX_SAMPLE_PAGES);
    expect(new Set(urls).size).toBe(MAX_SAMPLE_PAGES);
  });
});
