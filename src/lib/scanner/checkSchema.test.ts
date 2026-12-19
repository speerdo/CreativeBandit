import { describe, expect, it } from 'vitest';
import { checkSchema } from './checkSchema';
import type { PlatformFingerprint } from './platform';
import type { SafeResponse } from './safeFetch';

/*
 * CREA-10. Modelled on downtowndry.bar, where the scanner reported "Only 1 of
 * 24 sampled pages carry entity schema" on a site whose blog posts carry
 * BlogPosting, about page carries Organization+Service, venue pages carry
 * BarOrPub and city hubs carry ItemList.
 */

const SITE = 'https://www.downtowndry.bar';
const ORG_ID = `${SITE}/#organization`;

/** Site-wide Organization/WebSite pair emitted on every page. */
const SITE_PAIR = [
  {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'Downtown Dry',
    url: SITE,
  },
  {
    '@type': 'WebSite',
    '@id': `${SITE}/#website`,
    name: 'Downtown Dry',
    url: SITE,
  },
];

type Fixture = { url: string; graph: unknown[] };

const FIXTURES = {
  /** /blog/10-mocktail-recipes/ — BlogPosting+Organization+Person in @graph. */
  blogPost: {
    url: `${SITE}/blog/10-mocktail-recipes/`,
    graph: [
      ...SITE_PAIR,
      {
        '@type': 'BlogPosting',
        headline: '10 Mocktail Recipes to Try This Weekend',
        datePublished: '2026-11-18',
        author: { '@type': 'Person', name: 'Adam Speer' },
        publisher: { '@id': ORG_ID },
      },
      { '@type': 'Person', name: 'Adam Speer' },
      { '@type': 'BreadcrumbList', itemListElement: [] },
      { '@type': 'WebPage', name: '10 Mocktail Recipes' },
    ],
  } satisfies Fixture,
  /** /about/ — Organization+Service. */
  about: {
    url: `${SITE}/about/`,
    graph: [
      ...SITE_PAIR,
      {
        '@type': 'Service',
        name: 'Alcohol-Free Venue Directory',
        provider: { '@id': ORG_ID },
      },
    ],
  } satisfies Fixture,
  /** A venue page — BarOrPub (a LocalBusiness subtype). */
  venue: {
    url: `${SITE}/venues/in/indianapolis/the-dry-bar/`,
    graph: [
      ...SITE_PAIR,
      {
        '@type': 'BarOrPub',
        name: 'The Dry Bar',
        address: {
          '@type': 'PostalAddress',
          addressLocality: 'Indianapolis',
          addressRegion: 'IN',
          addressCountry: 'US',
        },
      },
    ],
  } satisfies Fixture,
  /** A city hub — ItemList. */
  hub: {
    url: `${SITE}/states/in/`,
    graph: [
      ...SITE_PAIR,
      {
        '@type': 'CollectionPage',
        name: 'Alcohol-Free Venues in Indiana',
        mainEntity: { '@type': 'ItemList', numberOfItems: 2 },
      },
      {
        '@type': 'ItemList',
        name: 'Alcohol-Free Venues in Indiana by city',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Indianapolis', url: `${SITE}/states/in/indianapolis/` },
        ],
      },
    ],
  } satisfies Fixture,
} satisfies Record<string, Fixture>;

/** A page carrying only the repeated site-wide Organization/WebSite pair. */
function pairOnly(url: string): Fixture {
  return { url, graph: SITE_PAIR };
}

function page(url: string, graph: unknown[]): SafeResponse {
  const jsonLd = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph,
  })}</script>`;
  return {
    url,
    status: 200,
    headers: new Headers(),
    body: `<html><head>${jsonLd}</head><body>x</body></html>`,
    truncated: false,
    redirects: 0,
  };
}

function pagesFrom(fixtures: Fixture[]): SafeResponse[] {
  return fixtures.map((f) => page(f.url, f.graph));
}

const sitemap = {
  urls: Object.values(FIXTURES).map((f) => f.url),
  source: 'sitemap' as const,
  sitemapMissing: false,
};
const platform: PlatformFingerprint = {
  isWordPress: false,
  wordPressVersion: null,
  pageBuilder: null,
  generator: null,
  id: 'astro',
  label: 'Astro',
  clientRendered: false,
  seoHome: 'the head',
};
const origin = SITE;

describe('checkSchema entity recognition (CREA-10)', () => {
  it.each(Object.entries(FIXTURES))(
    'counts %s markup as entity schema',
    (_name, fixture) => {
      const result = checkSchema(pagesFrom([fixture]), sitemap, platform, origin);
      expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
    }
  );

  it('does not report schema-thin-entity on a downtowndry-style sample', () => {
    // Four entity pages and six pages carrying only the site-wide pair.
    const fixtures = [
      FIXTURES.blogPost,
      FIXTURES.about,
      FIXTURES.venue,
      FIXTURES.hub,
      ...Array.from({ length: 6 }, (_, i) => pairOnly(`${SITE}/page-${i}/`)),
    ];
    const result = checkSchema(pagesFrom(fixtures), sitemap, platform, origin);
    expect(result.findings.find((f) => f.id === 'schema-thin-entity')).toBeUndefined();
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
    expect(result.findings.find((f) => f.id === 'schema-good')).toBeDefined();
  });

  it('keeps a page with only the repeated Organization/WebSite pair thin', () => {
    // One genuine entity page among ten: the pair-only pages stay thin.
    const fixtures = [
      FIXTURES.blogPost,
      ...Array.from({ length: 9 }, (_, i) => pairOnly(`${SITE}/page-${i}/`)),
    ];
    const result = checkSchema(pagesFrom(fixtures), sitemap, platform, origin);
    const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
    expect(finding).toBeDefined();
    expect(finding?.title).toBe('Only 1 of 10 sampled pages carry entity schema');
    expect(finding?.affectedUrls).toHaveLength(9);
    expect(finding?.affectedUrls).not.toContain(FIXTURES.blogPost.url);
  });

  it('reports a site carrying only the repeated pair as boilerplate, not entity schema', () => {
    const fixtures = Array.from({ length: 10 }, (_, i) => pairOnly(`${SITE}/page-${i}/`));
    const result = checkSchema(pagesFrom(fixtures), sitemap, platform, origin);
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
    expect(result.findings.find((f) => f.id === 'schema-thin-entity')).toBeUndefined();
  });

  it('counts a page-specific Organization as entity schema when it is not a repeated pair', () => {
    const richOrg = {
      '@type': 'Organization',
      name: 'Downtown Dry',
      url: SITE,
      founder: { '@type': 'Person', name: 'Adam Speer' },
      hasOfferCatalog: {
        '@type': 'OfferCatalog',
        name: 'Alcohol-Free Venue Services',
      },
    };
    const result = checkSchema(pagesFrom([{ url: `${SITE}/about/`, graph: [richOrg] }]), sitemap, platform, origin);
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });

  it.each([
    'Article',
    'BlogPosting',
    'NewsArticle',
    'LocalBusiness',
    'BarOrPub',
    'Product',
    'Service',
    'ItemList',
    'Person',
    'Organization',
  ])('recognises %s as an entity type', (type) => {
    const node: Record<string, unknown> = { '@type': type, name: 'Something' };
    if (type === 'Service') node.provider = { '@type': 'Organization', name: 'Downtown Dry' };
    const result = checkSchema(
      pagesFrom([{ url: `${SITE}/one/`, graph: [node] }]),
      sitemap,
      platform,
      origin
    );
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });
});
