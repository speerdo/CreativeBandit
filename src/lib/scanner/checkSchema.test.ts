import { describe, expect, it } from 'vitest';
import { checkSchema, normaliseUrlLike, orgNamesFromPage } from './checkSchema';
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

const ORG = {
  '@type': 'Organization',
  '@id': ORG_ID,
  name: 'Downtown Dry',
  url: SITE,
};

const WEBSITE = {
  '@type': 'WebSite',
  '@id': `${SITE}/#website`,
  name: 'Downtown Dry',
  url: SITE,
};

/** Site-wide Organization/WebSite pair emitted on every page. */
const SITE_PAIR = [ORG, WEBSITE];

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
  /** A city hub — ItemList inline in CollectionPage.mainEntity. */
  hub: {
    url: `${SITE}/states/in/`,
    graph: [
      ...SITE_PAIR,
      {
        '@type': 'CollectionPage',
        name: 'Alcohol-Free Venues in Indiana',
        mainEntity: {
          '@type': 'ItemList',
          name: 'Alcohol-Free Venues in Indiana by city',
          numberOfItems: 2,
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: 'Indianapolis',
              url: `${SITE}/states/in/indianapolis/`,
            },
          ],
        },
      },
    ],
  } satisfies Fixture,
} satisfies Record<string, Fixture>;

/** A page carrying only the repeated site-wide Organization/WebSite pair. */
function pairOnly(url: string): Fixture {
  return { url, graph: SITE_PAIR };
}

/** A page carrying only the repeated site-wide Organization (no WebSite). */
function orgOnly(url: string): Fixture {
  return { url, graph: [ORG] };
}

function rawPage(url: string, body: string): SafeResponse {
  return {
    url,
    status: 200,
    headers: new Headers(),
    body,
    truncated: false,
    redirects: 0,
  };
}

function page(url: string, graph: unknown[]): SafeResponse {
  const jsonLd = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph,
  })}</script>`;
  return rawPage(url, `<html><head>${jsonLd}</head><body>x</body></html>`);
}

function pagesFrom(fixtures: Fixture[]): SafeResponse[] {
  return fixtures.map((f) => page(f.url, f.graph));
}

function schemalessPage(url: string): SafeResponse {
  return rawPage(url, '<html><head><title>Plain</title></head><body>No schema</body></html>');
}

function malformedPage(url: string): SafeResponse {
  return rawPage(
    url,
    '<html><head><script type="application/ld+json">{not json}</script></head><body>x</body></html>'
  );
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

function check(pages: SafeResponse[]) {
  return checkSchema(pages, sitemap, platform, origin);
}

describe('checkSchema entity recognition (CREA-10)', () => {
  it.each(Object.entries(FIXTURES))(
    'counts %s markup as entity schema',
    (_name, fixture) => {
      const result = check(pagesFrom([fixture]));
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
    const result = check(pagesFrom(fixtures));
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
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
    expect(finding).toBeDefined();
    expect(finding?.title).toBe('Only 1 of 10 sampled pages carry entity schema');
    expect(finding?.affectedUrls).toHaveLength(9);
    expect(finding?.affectedUrls).not.toContain(FIXTURES.blogPost.url);
  });

  it('reports a site carrying only the repeated pair as boilerplate, not entity schema', () => {
    const fixtures = Array.from({ length: 10 }, (_, i) => pairOnly(`${SITE}/page-${i}/`));
    const result = check(pagesFrom(fixtures));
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
    const result = check(pagesFrom([{ url: `${SITE}/about/`, graph: [richOrg] }]));
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });

  it.each([
    'Article',
    'BlogPosting',
    'NewsArticle',
    'EducationalOrganization',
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
    const result = check(pagesFrom([{ url: `${SITE}/one/`, graph: [node] }]));
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });
});

describe('checkSchema organization prevalence rule (CREA-10)', () => {
  it('still treats the pair as boilerplate when one sampled page is schemaless', () => {
    const pages = [
      ...pagesFrom(Array.from({ length: 9 }, (_, i) => pairOnly(`${SITE}/page-${i}/`))),
      schemalessPage(`${SITE}/plain/`),
    ];
    const result = check(pages);
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
    expect(result.findings.find((f) => f.id === 'schema-good')).toBeUndefined();
  });

  it('still treats the pair as boilerplate when one sampled page has malformed JSON-LD', () => {
    const pages = [
      ...pagesFrom(Array.from({ length: 9 }, (_, i) => pairOnly(`${SITE}/page-${i}/`))),
      malformedPage(`${SITE}/broken/`),
    ];
    const result = check(pages);
    expect(result.findings.find((f) => f.id === 'schema-broken-json-ld')).toBeDefined();
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
    expect(result.findings.find((f) => f.id === 'schema-good')).toBeUndefined();
  });

  it('treats a global Organization as boilerplate when WebSite is only on the homepage', () => {
    const fixtures = [
      { url: `${SITE}/`, graph: [ORG, WEBSITE] },
      ...Array.from({ length: 9 }, (_, i) => orgOnly(`${SITE}/page-${i}/`)),
    ];
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
  });

  it('treats a global Organization as boilerplate when no page carries WebSite', () => {
    const fixtures = Array.from({ length: 10 }, (_, i) => orgOnly(`${SITE}/page-${i}/`));
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
  });

  it('counts an Organization that appears on fewer than half the pages', () => {
    const uniqueOrg = { '@type': 'Organization', '@id': `${SITE}/#other`, name: 'Other Org' };
    const fixtures = [
      ...Array.from({ length: 3 }, (_, i) => ({
        url: `${SITE}/org-${i}/`,
        graph: [uniqueOrg],
      })),
      ...Array.from({ length: 7 }, (_, i) => pairOnly(`${SITE}/page-${i}/`)),
    ];
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
    expect(finding?.title).toBe('Only 3 of 10 sampled pages carry entity schema');
    expect(finding?.affectedUrls).toHaveLength(7);
  });

  it('never counts an anonymous Organization as entity schema', () => {
    const result = check(pagesFrom([{ url: `${SITE}/anon/`, graph: [{ '@type': 'Organization' }] }]));
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeDefined();
  });

  it('keeps a plain /about/ page carrying only the layout pair as boilerplate', () => {
    const result = check(pagesFrom([{ url: `${SITE}/about/`, graph: SITE_PAIR }]));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
  });

  it('reports a 5-page brochure site carrying only SITE_PAIR as boilerplate', () => {
    const urls = ['/', '/services/', '/about/', '/contact/', '/blog/'];
    const fixtures = urls.map((path) => ({
      url: path === '/' ? `${SITE}/` : `${SITE}${path}`,
      graph: SITE_PAIR,
    }));
    expect(fixtures).toHaveLength(5);
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
    expect(result.findings.find((f) => f.id === 'schema-good')).toBeUndefined();
  });

  it('normalizes trailing-slash variants across a 9-page split 4/5 site', () => {
    const slashOrg = { ...ORG, '@id': `${SITE}/#organization` };
    const noSlashOrg = { ...ORG, '@id': `${SITE}#organization` };
    const fixtures = [
      ...Array.from({ length: 4 }, (_, i) => ({
        url: `${SITE}/a-${i}/`,
        graph: [slashOrg],
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        url: `${SITE}/b-${i}/`,
        graph: [noSlashOrg],
      })),
    ];
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
    expect(result.findings.find((f) => f.id === 'schema-good')).toBeUndefined();
  });

  it('normalizes URL-shaped signatures', () => {
    expect(normaliseUrlLike('https://example.com#org')).toBe('https://example.com#org');
    expect(normaliseUrlLike('https://example.com/#org')).toBe('https://example.com#org');
    expect(normaliseUrlLike('HTTPS://Example.COM/Org/')).toBe('https://example.com/Org');
    expect(normaliseUrlLike('https://example.com/org/')).toBe(
      normaliseUrlLike('https://example.com/org')
    );
  });
});

describe('checkSchema single-page Organization behavior (CREA-10)', () => {
  it('treats Organization next to WebSite as boilerplate on a single page', () => {
    const result = check(pagesFrom([{ url: `${SITE}/`, graph: SITE_PAIR }]));
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
  });

  it('counts Organization alone as entity on a single page', () => {
    const result = check(pagesFrom([{ url: `${SITE}/about/`, graph: [ORG] }]));
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });
});

describe('checkSchema main-entity Organization (CREA-10)', () => {
  /** A page whose shared org is enriched under the same @id. */
  const enrichedOrg = {
    ...ORG,
    founder: { '@type': 'Person', name: 'Adam Speer' },
    description: 'America’s largest directory of alcohol-free venues',
  };

  it.each<[string, unknown, unknown]>([
    ['AboutPage node', { '@type': 'AboutPage', url: `${SITE}/about/` }, ORG],
    ['WebPage mainEntity @id ref', { '@type': 'WebPage', mainEntity: { '@id': ORG_ID } }, ORG],
    [
      'WebPage inline mainEntity Organization',
      { '@type': 'WebPage', mainEntity: { ...enrichedOrg } },
      ORG,
    ],
    ['AboutPage with an enriched shared @id Organization', { '@type': 'AboutPage' }, enrichedOrg],
  ])(
    'counts the site-wide Organization as entity via %s',
    (_name, pageNode, orgNode) => {
      const aboutUrl = `${SITE}/about/`;
      const fixtures = [
        { url: aboutUrl, graph: [orgNode, WEBSITE, pageNode] },
        ...Array.from({ length: 9 }, (_, i) => pairOnly(`${SITE}/page-${i}/`)),
      ];
      const result = check(pagesFrom(fixtures));
      const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
      expect(finding).toBeDefined();
      expect(finding?.title).toBe('Only 1 of 10 sampled pages carry entity schema');
      expect(finding?.affectedUrls).not.toContain(aboutUrl);
    }
  );

  it('matches mainEntity @id refs across trailing-slash variants', () => {
    const aboutUrl = `${SITE}/about/`;
    const slashOrg = { ...ORG, '@id': `${SITE}/#organization` };
    const noSlashOrg = { ...ORG, '@id': `${SITE}#organization` };
    const fixtures = [
      {
        url: aboutUrl,
        graph: [
          slashOrg,
          WEBSITE,
          { '@type': 'WebPage', mainEntity: { '@id': `${SITE}#organization` } },
        ],
      },
      ...Array.from({ length: 8 }, (_, i) => ({
        url: `${SITE}/page-${i}/`,
        graph: [noSlashOrg],
      })),
    ];
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
    expect(finding).toBeDefined();
    expect(finding?.title).toBe('Only 1 of 9 sampled pages carry entity schema');
    expect(finding?.affectedUrls).not.toContain(aboutUrl);
  });

  it('counts an inline mainEntity ItemList without a duplicate sibling node', () => {
    const result = check(
      pagesFrom([
        {
          url: `${SITE}/states/in/`,
          graph: [
            {
              '@type': 'CollectionPage',
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: 1,
                itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Indianapolis' }],
              },
            },
          ],
        },
      ])
    );
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeUndefined();
  });
});

describe('checkSchema nested and microdata handling (CREA-10)', () => {
  it('does not count a nested publisher Organization inside WebSite', () => {
    const result = check(
      pagesFrom([
        {
          url: `${SITE}/`,
          graph: [
            {
              '@type': 'WebSite',
              name: 'Downtown Dry',
              publisher: { '@type': 'Organization', name: 'Downtown Dry' },
            },
          ],
        },
      ])
    );
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeDefined();
  });

  it('does not count nested publisher Organization or author Person inside BlogPosting', () => {
    const blog = {
      url: `${SITE}/blog/post/`,
      graph: [
        {
          '@type': 'WebSite',
          name: 'Downtown Dry',
          publisher: { '@type': 'Organization', name: 'Downtown Dry' },
        },
        {
          '@type': 'BlogPosting',
          headline: 'A Post',
          publisher: { '@type': 'Organization', name: 'Downtown Dry' },
          author: { '@type': 'Person', name: 'Adam Speer' },
        },
      ],
    };
    const fixtures = [
      blog,
      ...Array.from({ length: 9 }, (_, i) => pairOnly(`${SITE}/page-${i}/`)),
    ];
    const result = check(pagesFrom(fixtures));
    const finding = result.findings.find((f) => f.id === 'schema-thin-entity');
    expect(finding?.title).toBe('Only 1 of 10 sampled pages carry entity schema');
    expect(finding?.evidence?.quote).toBe('blogposting present');
  });

  it('skips microdata itemtype elements that also carry itemprop', () => {
    const body =
      '<html><body>' +
      '<div itemscope itemtype="https://schema.org/WebPage">' +
      '<div itemprop="publisher" itemscope itemtype="https://schema.org/Organization">' +
      '<span itemprop="name">Downtown Dry</span></div></div></body></html>';
    const result = check([rawPage(`${SITE}/one/`, body)]);
    expect(result.findings.find((f) => f.id === 'schema-no-entity')).toBeDefined();
  });

  it('applies the prevalence rule to microdata Organization', () => {
    const body =
      '<html><body><div itemscope itemtype="https://schema.org/Organization">' +
      '<span itemprop="name">Downtown Dry</span></div></body></html>';
    const pages = [
      ...Array.from({ length: 9 }, (_, i) => rawPage(`${SITE}/page-${i}/`, body)),
      schemalessPage(`${SITE}/plain/`),
    ];
    const result = check(pages);
    const finding = result.findings.find((f) => f.id === 'schema-no-entity');
    expect(finding).toBeDefined();
    expect(finding?.tag).toBe('opportunity');
  });

  it('handles single-page microdata Organization with and without WebSite', () => {
    const orgBody =
      '<html><body><div itemscope itemtype="https://schema.org/Organization">' +
      '<span itemprop="name">Downtown Dry</span></div></body></html>';
    expect(
      check([rawPage(`${SITE}/about/`, orgBody)]).findings.find((f) => f.id === 'schema-no-entity')
    ).toBeUndefined();

    const pairBody =
      '<html><body><div itemscope itemtype="https://schema.org/Organization">' +
      '<span itemprop="name">Downtown Dry</span></div>' +
      '<div itemscope itemtype="https://schema.org/WebSite"></div></body></html>';
    expect(
      check([rawPage(`${SITE}/`, pairBody)]).findings.find((f) => f.id === 'schema-no-entity')
    ).toBeDefined();
  });
});

describe('checkSchema mainEntity traversal and LocalBusiness subtypes (CREA-10)', () => {
  it('validates an incomplete entity that exists only inline in WebPage.mainEntity', () => {
    const result = check(
      pagesFrom([
        {
          url: `${SITE}/inline/`,
          graph: [{ '@type': 'WebPage', mainEntity: { '@type': 'Product' } }],
        },
      ])
    );
    const finding = result.findings.find((f) => f.id === 'schema-incomplete-entity');
    expect(finding).toBeDefined();
    expect(finding?.evidence?.quote).toBe('Product: missing name');
  });

  it('reads an Organization name that exists only inline in WebPage.mainEntity', () => {
    const html =
      '<script type="application/ld+json">' +
      JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        mainEntity: { '@type': 'Organization', name: 'Inline Org' },
      }) +
      '</script>';
    expect(orgNamesFromPage(html)).toContain('Inline Org');
  });

  it('flags a BarOrPub missing its required name', () => {
    const result = check(
      pagesFrom([{ url: `${SITE}/venue/`, graph: [{ '@type': 'BarOrPub' }, WEBSITE] }])
    );
    const finding = result.findings.find((f) => f.id === 'schema-incomplete-entity');
    expect(finding).toBeDefined();
    expect(finding?.evidence?.quote).toBe('BarOrPub: missing name');
  });

  it('reads Organization names from LocalBusiness subtype nodes', () => {
    const html =
      '<script type="application/ld+json">' +
      JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [{ '@type': 'BarOrPub', name: 'The Dry Bar' }],
      }) +
      '</script>';
    expect(orgNamesFromPage(html)).toContain('The Dry Bar');
  });
});
