/*
 * JSON-LD building blocks.
 *
 * Shaped by the same rule our own scanner applies in checkSchema.ts: an
 * Organization/WebSite/BreadcrumbList node is boilerplate that every SEO
 * plugin emits, and a page carrying only boilerplate reads as "no structured
 * data" to an assistant trying to answer a question about the business. What
 * counts is an *entity* node — Service, Article, Person, LocalBusiness — that
 * says what the page is actually about.
 *
 * Two mechanical constraints, both worth knowing before editing:
 *
 *  1. Entity nodes must sit at the top level of the @graph. A parser that
 *     walks @graph and arrays (ours does, and it is not unusual) will never
 *     see a Person nested under `founder`.
 *  2. Service nodes need both `name` and `provider`; LocalBusiness needs
 *     `name`. Half-filled entity markup is worse than none, because it looks
 *     answerable and is not.
 */

export const SITE = 'https://creativebandit.studio';

/** Stable @id so page-level nodes can reference the org without repeating it. */
export const ORG_ID = `${SITE}/#organization`;

export type SchemaNode = Record<string, unknown>;

/**
 * The global node, emitted on every page. Boilerplate by the definition
 * above, and still required: it is what tells an assistant which business
 * the site belongs to, and it anchors every `provider` reference below.
 */
export const organization: SchemaNode = {
  '@type': 'Organization',
  '@id': ORG_ID,
  name: 'Creative Bandit',
  legalName: 'Creative Bandit, LLC',
  description:
    'A two-person studio pairing full-stack development and AI automation with design and motion.',
  url: SITE,
  logo: `${SITE}/mascot/bandit-cat-head.svg`,
  image: `${SITE}/og-image.png`,
  foundingDate: '2026',
  email: 'hello@creativebandit.studio',
  telephone: '+1-317-660-5295',
  address: {
    '@type': 'PostalAddress',
    addressLocality: 'Indianapolis',
    addressRegion: 'IN',
    addressCountry: 'US',
  },
  contactPoint: {
    '@type': 'ContactPoint',
    contactType: 'Customer Service',
    email: 'hello@creativebandit.studio',
    telephone: '+1-317-660-5295',
    url: `${SITE}/contact`,
  },
  sameAs: ['https://github.com/speerdo'],
};

/**
 * The studio as a place of business. Only for pages where that framing is
 * the point — the homepage and contact — rather than on every page, which
 * would be stuffing.
 */
export function localBusiness(url: string): SchemaNode {
  return {
    /*
     * Both types, not just the specific one. ProfessionalService is the
     * accurate subtype, LocalBusiness is what most consumers actually match
     * against — including our own scanner, which compares @type against a
     * fixed list and would read a bare ProfessionalService as boilerplate.
     */
    '@type': ['ProfessionalService', 'LocalBusiness'],
    '@id': `${SITE}/#localbusiness`,
    name: 'Creative Bandit',
    description:
      'White-label web development, AI automation, and design and motion for agencies, ' +
      'from a two-person studio in Indianapolis.',
    url,
    telephone: '+1-317-660-5295',
    email: 'hello@creativebandit.studio',
    priceRange: '$$',
    address: organization.address,
    areaServed: {
      '@type': 'Country',
      name: 'United States',
    },
    parentOrganization: { '@id': ORG_ID },
  };
}

export interface ServiceInput {
  name: string;
  description: string;
  url: string;
  /** schema.org category string, e.g. "Web Development". */
  category?: string;
}

/** A single offering. `provider` is required — see the note at the top. */
export function service({ name, description, url, category }: ServiceInput): SchemaNode {
  return {
    '@type': 'Service',
    name,
    description,
    url,
    provider: { '@id': ORG_ID },
    ...(category ? { serviceType: category } : {}),
    areaServed: { '@type': 'Country', name: 'United States' },
  };
}

export interface FaqItem {
  question: string;
  answer: string;
}

/**
 * FAQPage node. The answers must match the copy rendered on the page, since
 * markup describing text a visitor cannot see is what search engines penalise;
 * build both from the same array, as the service pages do.
 */
export function faqPage(items: FaqItem[]): SchemaNode {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

export interface ArticleInput {
  title: string;
  description: string;
  url: string;
  /** ISO date. */
  datePublished: string;
  /**
   * ISO date of the last substantive content change. Omitted when the piece
   * has not been changed since publication, rather than parroting
   * datePublished: a made-up freshness date is worse than none.
   */
  dateModified?: string;
  author: string;
  image?: string;
}

export function article({
  title,
  description,
  url,
  datePublished,
  dateModified,
  author,
  image,
}: ArticleInput): SchemaNode {
  return {
    '@type': 'Article',
    headline: title,
    description,
    url,
    mainEntityOfPage: url,
    datePublished,
    ...(dateModified ? { dateModified } : {}),
    author: { '@type': 'Person', name: author },
    publisher: { '@id': ORG_ID },
    ...(image ? { image: new URL(image, SITE).href } : {}),
  };
}

export interface CaseStudyInput {
  name: string;
  description: string;
  url: string;
  /** Site-relative or absolute screenshot path. */
  image: string;
  /** What the project is about, in a few words. */
  about: string;
  /** ISO date the case study page shipped. Sourced in caseStudies.ts. */
  datePublished: string;
  /** ISO date of the last substantive content change, or unset when none. */
  dateModified?: string;
}

/**
 * Article node for a case study page, not a bare CreativeWork. Ahrefs flags
 * these pages as "Article page missing Article schema" (crawl of 2026-12-03)
 * and our own scanner's ENTITY_TYPES set counts a bare CreativeWork as
 * boilerplate, because Article is the type that carries datePublished and
 * dateModified. The dates are sourced from the repo history in
 * caseStudies.ts, never invented, and dateModified is emitted only when a
 * study has substantively changed, the same rule article() applies.
 * `author` and `publisher` point at the shared Organization node by @id
 * rather than repeating it.
 */
export function caseStudy({
  name,
  description,
  url,
  image,
  about,
  datePublished,
  dateModified,
}: CaseStudyInput): SchemaNode {
  return {
    '@type': 'Article',
    headline: name,
    name,
    description,
    url,
    mainEntityOfPage: url,
    datePublished,
    ...(dateModified ? { dateModified } : {}),
    image: new URL(image, SITE).href,
    author: { '@id': ORG_ID },
    publisher: { '@id': ORG_ID },
    about: { '@type': 'Thing', name: about },
  };
}

export interface BreadcrumbItem {
  name: string;
  url: string;
}

/** BreadcrumbList node. Positions are assigned in the order given. */
export function breadcrumbs(items: BreadcrumbItem[]): SchemaNode {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export interface PersonInput {
  name: string;
  jobTitle: string;
  description: string;
  image?: string;
  sameAs?: string[];
}

export function person({ name, jobTitle, description, image, sameAs }: PersonInput): SchemaNode {
  return {
    '@type': 'Person',
    name,
    jobTitle,
    description,
    worksFor: { '@id': ORG_ID },
    ...(image ? { image: new URL(image, SITE).href } : {}),
    ...(sameAs?.length ? { sameAs } : {}),
  };
}
