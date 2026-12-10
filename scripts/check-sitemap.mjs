#!/usr/bin/env node
/*
 * CREA-3 sitemap health check.
 *
 * Fetches every URL the live sitemap advertises (sitemap-index.xml, then the
 * child sitemaps) and reports, per URL: HTTP status after following
 * redirects, the redirect chain, the robots meta tag, and the canonical link.
 *
 * A sitemap entry is healthy only when it ends at 200, is indexable (no
 * noindex in the robots meta or X-Robots-Tag header), and its canonical
 * points at itself. Anything else is how "Not found (404)" and
 * "Redirect" reasons creep into Search Console.
 *
 * Usage:
 *   node scripts/check-sitemap.mjs [base-url]
 *
 * Defaults to the production site. The sitemap lists absolute production
 * URLs, so pointing the script at a local server rewrites each advertised
 * URL onto that base before fetching it (canonicals still compare against
 * the advertised URL, which is what a build embeds). @astrojs/vercel blocks
 * `npm run preview`, so serve the static build directly:
 *   npm run build
 *   (cd dist/client && python3 -m http.server 4322 &)
 *   node scripts/check-sitemap.mjs http://localhost:4322
 *
 * Exits 1 if any URL is unhealthy (or none were found), so it can gate a
 * deploy.
 */

const DEFAULT_BASE = 'https://creativebandit.studio';
const TIMEOUT_MS = 15_000;
const POOL = 5;

/** Extract every <loc> value from a sitemap document. */
function _locs(xml) {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) =>
    m[1].trim(),
  );
}

async function fetchText(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'creativebandit-sitemap-check/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text();
}

/** Collect every URL advertised by the sitemap index (or a bare urlset). */
async function collectSitemapUrls(base) {
  const indexUrl = new URL('sitemap-index.xml', base).href;
  const indexXml = await fetchText(indexUrl);

  if (/<sitemapindex/i.test(indexXml)) {
    // sitemap-index.xml: each loc is a child sitemap. The locs are absolute
    // production URLs, so rewrite them onto the base being checked, the
    // same as the page URLs below.
    const childUrls = [];
    for (const child of _locs(indexXml)) {
      const childAt = new URL(new URL(child).pathname, base).href;
      childUrls.push(..._locs(await fetchText(childAt)));
    }
    return childUrls;
  }

  // Not an index: treat the document as a bare urlset and take its own locs.
  return _locs(indexXml);
}

/**
 * Follow redirects manually so the chain is visible, then read the final
 * page's robots meta and canonical.
 *
 * `base` is where to actually fetch: when it differs from the advertised
 * URL's origin (a local preview of built output), the path is rewritten onto
 * it. The self-canonical comparison still uses the advertised URL, because
 * a build embeds canonicals from the `site` config, which are the
 * production URLs the sitemap lists.
 */
async function checkUrl(url, base) {
  const target = new URL(new URL(url).pathname + new URL(url).search, base).href;
  const rewritten = target !== url;
  const chain = [];
  let current = target;
  let res;

  for (let hop = 0; hop < 10; hop++) {
    res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': 'creativebandit-sitemap-check/1.0' },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break; // 3xx without a Location header: report as-is.
      chain.push(`${res.status} -> ${location}`);
      current = new URL(location, current).href;
      continue;
    }
    break;
  }

  const finalUrl = current;
  const status = res.status;

  let robotsMeta = '';
  let canonical = '';
  let body = '';
  if (res.status === 200) {
    body = await res.text();
    const robotsMatch = body.match(
      /<meta\s+[^>]*name=["'](robots|googlebot)["'][^>]*>/i,
    );
    robotsMeta = robotsMatch
      ? (robotsMatch[0].match(/content=["']([^"']*)["']/i)?.[1] ?? '')
      : '';
    canonical =
      body.match(/<link\s+[^>]*rel=["']canonical["'][^>]*>/i)?.[0].match(
        /href=["']([^"']*)["']/i,
      )?.[1] ?? '';
  }

  const xRobots = res.headers.get('x-robots-tag') ?? '';
  const noindex =
    /\bnoindex\b/i.test(robotsMeta) || /\bnoindex\b/i.test(xRobots);
  // A redirected URL is already flagged below, so canonical health is
  // judged against the final URL in production and against the advertised
  // URL when fetching was rewritten onto another base.
  const expectedCanonical = rewritten ? url : finalUrl;
  const selfCanonical =
    canonical === '' ? false : new URL(canonical, finalUrl).href === expectedCanonical;

  let problem = '';
  if (status !== 200) problem = `status ${status}`;
  else if (chain.length > 0) problem = 'redirected';
  else if (noindex) problem = 'noindex';
  else if (!selfCanonical) problem = canonical === '' ? 'no canonical' : `canonical -> ${canonical}`;

  return {
    url,
    status,
    chain,
    robotsMeta: robotsMeta || '-',
    canonical: canonical || '-',
    problem,
  };
}

async function runPool(items, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i]);
    }
  }
  await Promise.all(Array.from({ length: POOL }, () => lane()));
  return results;
}

async function main() {
  const base = process.argv[2] ?? DEFAULT_BASE;
  const urls = await collectSitemapUrls(base);
  console.log(`Sitemap index: ${new URL('sitemap-index.xml', base).href}`);
  console.log(`URLs advertised: ${urls.length}\n`);

  // A sitemap that advertises nothing is a failure, not a clean pass: the
  // point of the script is the URLs, and "0/0 healthy" would silently let a
  // broken build through as a deploy gate.
  if (urls.length === 0) {
    console.error('No URLs found in the sitemap.');
    process.exit(1);
  }

  const results = await runPool(urls, (url) => checkUrl(url, base));

  for (const r of results) {
    const chain = r.chain.length ? ` [${r.chain.join(', ')}]` : '';
    const flag = r.problem ? `  PROBLEM: ${r.problem}` : '  ok';
    console.log(`${r.status}  ${r.url}${chain}`);
    console.log(`     robots: ${r.robotsMeta}  canonical: ${r.canonical}${flag}`);
  }

  const bad = results.filter((r) => r.problem);
  console.log(`\n${results.length - bad.length}/${results.length} URLs are 200, indexable and self-canonical.`);
  if (bad.length > 0) {
    console.log('Unhealthy URLs:');
    for (const r of bad) console.log(`  - ${r.url}: ${r.problem}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
