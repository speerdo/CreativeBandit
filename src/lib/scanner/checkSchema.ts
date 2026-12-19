import type { SafeResponse } from './safeFetch';
import type { PlatformFingerprint } from './platform';
import type { SampledSitemap } from './sitemap';
import type { Finding } from './types';

/*
 * Check 2 — structured data coverage. Spec §3.2.
 *
 * The insight that justifies its existence: Yoast and RankMath emit
 * WebSite/WebPage/Organization/BreadcrumbList on every page, so a naive
 * "percentage of pages with schema" metric reports 100% on a typical
 * WordPress site and tells the reader nothing. The gap between that 100%
 * and "6% carry entity schema" is the actual finding, and it is the kind
 * of distinction that signals we know the platform.
 */

/** Plugin defaults; near-zero marginal value (spec §3.2). */
export const BOILERPLATE_TYPES = new Set([
  'website',
  'webpage',
  'breadcrumblist',
  'searchaction',
  'potentialaction',
  'sitenavigationelement',
]);

/*
 * Organization is handled separately: it counts as entity schema when it
 * describes the page's main entity, but a site-wide Organization/WebSite
 * pair repeated on every page is plugin boilerplate (CREA-10).
 */

/** schema.org LocalBusiness subtypes, lowercased. */
export const LOCAL_BUSINESS_SUBTYPES = new Set([
  'accountingservice',
  'animalshelter',
  'archiveorganization',
  'artgallery',
  'attorney',
  'autobodyshop',
  'autodealer',
  'autopartsstore',
  'autorepair',
  'automotivebusiness',
  'bakery',
  'bankorcreditunion',
  'barorpub',
  'beautysalon',
  'bedandbreakfast',
  'bikestore',
  'bookstore',
  'bowlingalley',
  'brewery',
  'cafeorcoffeeshop',
  'campground',
  'casino',
  'childcare',
  'clothingstore',
  'comedyclub',
  'computerstore',
  'conveniencestore',
  'dayspa',
  'dentist',
  'departmentstore',
  'distillery',
  'drycleaningorlaundry',
  'electrician',
  'electronicsstore',
  'emergencyservice',
  'employmentagency',
  'entertainmentbusiness',
  'exercisegym',
  'fastfoodrestaurant',
  'financialservice',
  'florist',
  'foodestablishment',
  'furniturestore',
  'gardenshop',
  'gasstation',
  'generalcontractor',
  'golfcourse',
  'governmentoffice',
  'grocerystore',
  'hairsalon',
  'hardwarestore',
  'healthandbeautybusiness',
  'healthclub',
  'hobbyshop',
  'homeandconstructionbusiness',
  'homegoodsstore',
  'hospital',
  'hostel',
  'hotel',
  'hvacbusiness',
  'icecreamshop',
  'insuranceagency',
  'jewelrystore',
  'legalservice',
  'library',
  'liquorstore',
  'lodgingbusiness',
  'locksmith',
  'medicalbusiness',
  'medicalclinic',
  'mensclothingstore',
  'mobilephonestore',
  'motel',
  'movierentalstore',
  'movingcompany',
  'musicstore',
  'nailsalon',
  'nightclub',
  'notary',
  'officeequipmentstore',
  'optometrist',
  'outletstore',
  'pawnshop',
  'petstore',
  'pharmacy',
  'physician',
  'plumber',
  'postoffice',
  'professionalservice',
  'publictoilet',
  'radiostation',
  'realestateagent',
  'recyclingcenter',
  'resort',
  'restaurant',
  'roofingcontractor',
  'selfstorage',
  'shoestore',
  'shoppingcenter',
  'sportinggoodsstore',
  'sportsactivitylocation',
  'sportsclub',
  'stadiumorarena',
  'store',
  'televisionstation',
  'tattooparlor',
  'tireshop',
  'touristinformationcenter',
  'toystore',
  'travelagency',
  'wholesalestore',
  'winery',
]);

/** What actually lets an assistant answer a question about the business. */
export const ENTITY_TYPES = new Set([
  'product',
  'service',
  'article',
  'blogposting',
  'newsarticle',
  'educationalorganization',
  'faqpage',
  'howto',
  'localbusiness',
  'itemlist',
  'event',
  'jobposting',
  'recipe',
  'review',
  'person',
  'organization',
]);

export function isEntityType(type: string): boolean {
  return ENTITY_TYPES.has(type) || LOCAL_BUSINESS_SUBTYPES.has(type);
}

/** Sanity checks for the entity types we validate in detail. */
const REQUIRED_PROPS: Record<string, string[]> = {
  product: ['name'],
  localbusiness: ['name'],
  service: ['name', 'provider'],
};

function requiredPropsFor(type: string): string[] | undefined {
  return REQUIRED_PROPS[type] ?? (LOCAL_BUSINESS_SUBTYPES.has(type) ? REQUIRED_PROPS.localbusiness : undefined);
}

interface PageSchemaProfile {
  url: string;
  types: Set<string>;
  entityTypes: Set<string>;
  /** Stable identities of non-anonymous Organization nodes seen on the page. */
  orgSignatures: Set<string>;
  /** Organization signatures this page names as its main entity. */
  mainEntityOrgSignatures: Set<string>;
  /** `@id` references from WebPage/AboutPage mainEntity to resolve after parsing. */
  mainEntityOrgRefs: Set<string>;
  /** True when the page carries an AboutPage node. */
  isAboutPage: boolean;
  hasWebSiteNode: boolean;
  malformedJsonLd: boolean;
  /** Product/LocalBusiness nodes missing required properties. */
  incomplete: { type: string; missing: string[] }[];
}

export interface SchemaCheckResult {
  findings: Finding[];
  /** For §3.9: the org name the schema claims, if any. */
  orgName: string | null;
  orgUrls: string[];
}

export function checkSchema(
  pages: SafeResponse[],
  sitemap: SampledSitemap,
  platform: PlatformFingerprint,
  origin: string
): SchemaCheckResult {
  const findings: Finding[] = [];
  const profiles = pages.map(analysePage);
  resolveOrganizationEntities(profiles);

  const withBoilerplate = profiles.filter((p) => p.types.size > 0).length;
  const entityPages = profiles.filter((p) => p.entityTypes.size > 0);
  const withEntity = entityPages.length;
  const malformedPages = profiles.filter((p) => p.malformedJsonLd);
  const incompletePages = profiles.filter((p) => p.incomplete.length > 0);

  const sampleSize = profiles.length;

  const orgName = profiles
    .flatMap((p) => orgNamesFromPage(pages.find((pg) => pg.url === p.url)?.body ?? ''))
    .find(Boolean) ?? null;
  const orgUrls = profiles
    .filter((p) => orgNamesFromPage(pages.find((pg) => pg.url === p.url)?.body ?? '').length > 0)
    .map((p) => p.url);

  if (sitemap.sitemapMissing && sitemap.source === 'none') {
    findings.push({
      id: 'schema-no-sitemap',
      check: 'schema',
      tag: 'gap',
      title: 'No sitemap exists',
      detail:
        'Crawlers have to find pages by following links, which is slower and less reliable ' +
        'than reading a list. Most assistants will only ever see the homepage.',
      evidence: { source: `${origin}/sitemap.xml` },
      remediation: platform.isWordPress
        ? 'Any SEO plugin (Yoast, RankMath) generates one automatically; WordPress core also ' +
          'ships /wp-sitemap.xml since 5.5.'
        : platform.id === 'unknown'
          ? 'Generate a sitemap and reference it from robots.txt with a Sitemap: line.'
          : `${platform.label} generates a sitemap automatically. Check it is switched on, and ` +
            'reference it from robots.txt with a Sitemap: line.',
      weight: 65,
    });
  }

  if (withEntity === 0 && sampleSize > 0) {
    const boilerplateNote =
      withBoilerplate > 0
        ? `${withBoilerplate} of the ${sampleSize} sampled pages carry schema, but all of it is ` +
          'plugin boilerplate (WebSite, WebPage, Organization, BreadcrumbList) rather than ' +
          'anything that describes the business.'
        : sampleSize === 1
          ? 'The homepage carries no structured data at all.'
          : `None of the ${sampleSize} sampled pages carry any structured data at all.`;

    findings.push({
      id: 'schema-no-entity',
      check: 'schema',
      tag: withBoilerplate > 0 ? 'opportunity' : 'gap',
      title:
        withBoilerplate > 0
          ? 'Every page carries plugin boilerplate, but nothing describes what the business does'
          : `No structured data on ${sampleSize === 1 ? 'the homepage' : `the ${sampleSize} pages sampled`}`,
      detail:
        `${boilerplateNote} An assistant answering "what does this company sell" has no markup ` +
        'to anchor to, so it falls back to reading prose and guessing.',
      evidence: { source: profiles[0]?.url ?? `${origin}/` },
      remediation:
        'Add Service schema to each service page and LocalBusiness schema to the homepage. ' +
        (platform.isWordPress
          ? 'On WordPress, Yoast and RankMath both have knowledge-graph settings that generate ' +
            'most of this from fields you have probably already filled in.'
          : platform.id === 'shopify'
            ? 'Shopify emits Product schema from the theme already; the gap is usually the ' +
              'organisation and service markup, which goes in theme.liquid.'
            : `On ${platform.label}, this goes in ${platform.seoHome}, or as a JSON-LD block ` +
              'injected into the site head.'),
      weight: 80,
    });
  } else if (withEntity > 0) {
    // The tier gap is the finding: how much of the sample has real markup.
    const thin = sampleSize - withEntity;
    if (thin / sampleSize >= 0.7 && sampleSize >= 8) {
      const types = [...new Set(entityPages.flatMap((p) => [...p.entityTypes]))].slice(0, 3);
      findings.push({
        id: 'schema-thin-entity',
        check: 'schema',
        tag: 'opportunity',
        title: `Only ${withEntity} of ${sampleSize} sampled pages carry entity schema`,
        detail:
          `The rest carry at most plugin boilerplate. ${types.join(', ') || 'Entity'} markup is ` +
          'what lets an assistant answer a question about the business with any confidence; ' +
          'the other pages are prose it has to guess from.',
        evidence: {
          quote: types.map((t) => `${t} present`).join(' · ') || undefined,
          source: entityPages[0]?.url,
        },
        affectedUrls: profiles.filter((p) => p.entityTypes.size === 0).map((p) => p.url).slice(0, 10),
        remediation:
          'Identify the pages a prospective client would actually land on, such as services, ' +
          'case studies and about, then make sure each carries the schema type that describes it.',
        weight: 60,
      });
    }
  }

  if (malformedPages.length > 0) {
    findings.push({
      id: 'schema-broken-json-ld',
      check: 'schema',
      tag: 'gap',
      title: `${malformedPages.length} of ${sampleSize} sampled pages carry malformed JSON-LD`,
      detail:
        'A plugin is emitting structured data that fails to parse, so an assistant reading the ' +
        'page sees no schema at all on those pages. Usually caused by a quote or ampersand in ' +
        'a plugin field.',
      evidence: { source: malformedPages[0].url },
      affectedUrls: malformedPages.map((p) => p.url).slice(0, 10),
      remediation:
        'View-source one of the listed pages and search for application/ld+json. The broken ' +
        'block will be visible; work backwards from it to the plugin or theme field that ' +
        'produced it.',
      weight: 75,
    });
  }

  if (incompletePages.length > 0) {
    const first = incompletePages[0].incomplete[0];
    findings.push({
      id: 'schema-incomplete-entity',
      check: 'schema',
      tag: 'gap',
      title: `Entity schema is present but incomplete on ${incompletePages.length} of ${sampleSize} sampled pages`,
      detail:
        `A ${first.type} without ${first.missing.join(' or ')} is present but useless. An ` +
        'assistant finds the markup and cannot say what the business actually offers.',
      evidence: {
        quote: `${first.type}: missing ${first.missing.join(', ')}`,
        source: incompletePages[0].url,
      },
      affectedUrls: incompletePages.map((p) => p.url).slice(0, 10),
      remediation:
        'Fill the missing fields. If the schema comes from a plugin, check the plugin\'s ' +
        'per-type settings. A partially filled "Organization" tab is the usual cause.',
      weight: 70,
    });
  }

  if (
    findings.filter((f) => f.tag === 'gap' || f.tag === 'opportunity').length === 0 &&
    sampleSize > 0
  ) {
    findings.push({
      id: 'schema-good',
      check: 'schema',
      tag: 'good',
      title: 'Structured data is in genuinely good shape',
      detail: 'The sampled pages carry schema that describes the business, not just plugin defaults.',
      evidence: { source: `${origin}/` },
      remediation: 'No action needed.',
      weight: 25,
    });
  }

  return { findings, orgName, orgUrls };
}

/** Profile one page's structured data. Never throws. */
function analysePage(page: SafeResponse): PageSchemaProfile {
  const profile: PageSchemaProfile = {
    url: page.url,
    types: new Set(),
    entityTypes: new Set(),
    orgSignatures: new Set(),
    mainEntityOrgSignatures: new Set(),
    mainEntityOrgRefs: new Set(),
    isAboutPage: false,
    hasWebSiteNode: false,
    malformedJsonLd: false,
    incomplete: [],
  };

  // JSON-LD blocks, including @graph.
  for (const block of page.body.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi) ?? []) {
    const json = block.match(/>([\s\S]*?)<\/script\s*>/i)?.[1];
    if (!json) continue;
    try {
      const parsed: unknown = JSON.parse(json);
      walkJsonLd(parsed, profile);
    } catch {
      profile.malformedJsonLd = true;
    }
  }

  // Microdata: top-level itemtype opening tags only. Elements carrying
  // itemprop are nested inside another item (like JSON-LD publisher/author)
  // and do not describe the page's main entity themselves.
  for (const tag of page.body.match(/<[a-z][^>]*\bitemtype\s*=\s*["'][^"']+["'][^>]*>/gi) ?? []) {
    if (/\bitemprop\s*=/i.test(tag)) continue;
    const value = tag.match(/\bitemtype\s*=\s*["']([^"']+)["']/i)?.[1] ?? '';
    const type = value.split('/').pop()?.toLowerCase() ?? '';
    if (type) {
      profile.types.add(type);
      if (type === 'website') profile.hasWebSiteNode = true;
      else if (type === 'organization') {
        const itemid = tag.match(/\bitemid\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
        profile.orgSignatures.add(
          itemid ? `id:${normaliseUrlLike(itemid)}` : 'microdata:organization'
        );
      } else if (isEntityType(type)) profile.entityTypes.add(type);
    }
  }

  // Validate required properties for the entity types we know about.
  for (const node of collectJsonLdNodes(page.body)) {
    const rawType = node['@type'];
    const nodeTypes = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
    for (const t of nodeTypes) {
      if (typeof t !== 'string') continue;
      const required = requiredPropsFor(t.toLowerCase());
      if (!required) continue;
      const missing = required.filter((prop) => !(prop in node));
      if (missing.length === required.length) {
        profile.incomplete.push({ type: t, missing });
      }
    }
  }

  return profile;
}

/**
 * Organization counts as entity schema when it describes the page's main
 * entity. A site-wide Organization is boilerplate, except on the page where
 * it is the main entity (an AboutPage, or a WebPage/AboutPage mainEntity
 * pointing at it inline or by @id).
 *
 * Prevalence rule, over schema-bearing well-formed pages only (schemaless
 * and malformed pages do not vote):
 *   - With 2+ voters, a signature is boilerplate when it appears on at least
 *     2 voters and at least half of them. It does not need a WebSite node.
 *   - With exactly 1 voter, an Organization next to WebSite is boilerplate;
 *     an Organization alone counts as entity.
 *   - An anonymous Organization (no @id, name or url) never counts.
 */
function resolveOrganizationEntities(profiles: PageSchemaProfile[]): void {
  const voters = profiles.filter((p) => p.types.size > 0 && !p.malformedJsonLd);
  const counts = new Map<string, number>();
  for (const profile of voters) {
    for (const sig of profile.orgSignatures) {
      counts.set(sig, (counts.get(sig) ?? 0) + 1);
    }
  }

  const boilerplate = new Set<string>();
  if (voters.length === 1) {
    if (voters[0].hasWebSiteNode) {
      for (const sig of voters[0].orgSignatures) boilerplate.add(sig);
    }
  } else if (voters.length >= 2) {
    for (const [sig, count] of counts) {
      if (count >= 2 && count * 2 >= voters.length) boilerplate.add(sig);
    }
  }

  for (const profile of profiles) {
    const mainEntitySignatures = new Set(profile.mainEntityOrgSignatures);
    for (const ref of profile.mainEntityOrgRefs) {
      if (profile.orgSignatures.has(ref)) mainEntitySignatures.add(ref);
    }
    if (profile.isAboutPage) {
      for (const sig of profile.orgSignatures) mainEntitySignatures.add(sig);
    }

    const hasOrganizationEntity = [...profile.orgSignatures].some(
      (sig) => !boilerplate.has(sig) || mainEntitySignatures.has(sig)
    );
    if (hasOrganizationEntity) profile.entityTypes.add('organization');
  }
}

/**
 * Shared normalizer for URL-shaped @id, itemid and url values: lowercase the
 * scheme and host, strip trailing slashes from the path, preserve query/hash.
 * Makes https://example.com#org and https://example.com/#org match, as well
 * as https://example.com/org and https://example.com/org/.
 */
export function normaliseUrlLike(value: string): string {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${path}${url.search}${url.hash}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

/** Returns null for anonymous Organization nodes, which never count as entities. */
function organizationSignature(node: JsonLdNode): string | null {
  const id = node['@id'];
  if (typeof id === 'string' && id.trim()) return `id:${normaliseUrlLike(id)}`;
  const name = typeof node.name === 'string' ? node.name.trim().toLowerCase() : '';
  const url = typeof node.url === 'string' ? normaliseUrlLike(node.url) : '';
  if (name || url) return `org:${name}|${url}`;
  return null;
}

type JsonLdNode = Record<string, unknown>;

interface WalkOptions {
  /** Organization node is the main entity of a WebPage/AboutPage. */
  organizationIsMainEntity?: boolean;
}

function walkJsonLd(
  data: unknown,
  profile: PageSchemaProfile,
  depth = 0,
  options: WalkOptions = {}
): void {
  if (depth > 6 || data == null || typeof data !== 'object') return;

  if (Array.isArray(data)) {
    for (const item of data) walkJsonLd(item, profile, depth + 1, options);
    return;
  }

  const node = data as JsonLdNode;
  const rawType = node['@type'];
  const rawTypes = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
  const types = rawTypes
    .map((t) => (typeof t === 'string' ? t.toLowerCase() : ''))
    .filter(Boolean);

  for (const type of types) {
    profile.types.add(type);
    if (type === 'website') {
      profile.hasWebSiteNode = true;
    } else if (type === 'organization') {
      const sig = organizationSignature(node);
      if (sig) {
        profile.orgSignatures.add(sig);
        if (options.organizationIsMainEntity) profile.mainEntityOrgSignatures.add(sig);
      }
    } else {
      if (type === 'aboutpage') profile.isAboutPage = true;
      if (isEntityType(type)) profile.entityTypes.add(type);
    }
  }

  const mainEntity = node['mainEntity'];
  if (mainEntity && typeof mainEntity === 'object') {
    const parentIsPage = types.includes('webpage') || types.includes('aboutpage');
    const targets = Array.isArray(mainEntity) ? mainEntity : [mainEntity];
    for (const target of targets) {
      if (parentIsPage && target && typeof target === 'object' && !Array.isArray(target)) {
        const targetNode = target as JsonLdNode;
        const targetType = targetNode['@type'];
        const hasType = Array.isArray(targetType) ? targetType.length > 0 : Boolean(targetType);
        const id = targetNode['@id'];
        if (!hasType && typeof id === 'string' && id.trim()) {
          profile.mainEntityOrgRefs.add(`id:${normaliseUrlLike(id)}`);
        }
      }
      walkJsonLd(target, profile, depth + 1, { organizationIsMainEntity: parentIsPage });
    }
  }

  if (node['@graph']) walkJsonLd(node['@graph'], profile, depth + 1);
}

/**
 * Organisation names claimed by schema, for §3.9's identity check. Only
 * reads Organization/LocalBusiness nodes; anything else claiming a name is
 * not what we are looking for.
 */
export function orgNamesFromPage(body: string): string[] {
  const names: string[] = [];
  for (const block of body.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi) ?? []) {
    const json = block.match(/>([\s\S]*?)<\/script\s*>/i)?.[1];
    if (!json) continue;
    try {
      collectOrgNames(JSON.parse(json), names, 0);
    } catch {
      continue;
    }
  }
  return names;
}

function collectOrgNames(data: unknown, out: string[], depth: number): void {
  if (depth > 6 || data == null || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    for (const item of data) collectOrgNames(item, out, depth + 1);
    return;
  }
  const node = data as JsonLdNode;
  const rawType = node['@type'];
  const types = (Array.isArray(rawType) ? rawType : rawType ? [rawType] : []).map((t) =>
    typeof t === 'string' ? t.toLowerCase() : ''
  );
  if (
    types.includes('organization') ||
    types.some((t) => t === 'localbusiness' || LOCAL_BUSINESS_SUBTYPES.has(t))
  ) {
    if (typeof node.name === 'string' && node.name.trim()) out.push(node.name.trim());
  }
  if (node['@graph']) collectOrgNames(node['@graph'], out, depth + 1);
  if (node['mainEntity']) collectOrgNames(node['mainEntity'], out, depth + 1);
}

function collectJsonLdNodes(body: string): JsonLdNode[] {
  const nodes: JsonLdNode[] = [];
  for (const block of body.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi) ?? []) {
    const json = block.match(/>([\s\S]*?)<\/script\s*>/i)?.[1];
    if (!json) continue;
    try {
      flattenJsonLd(JSON.parse(json), nodes, 0);
    } catch {
      continue;
    }
  }
  return nodes;
}

function flattenJsonLd(data: unknown, out: JsonLdNode[], depth: number): void {
  if (depth > 6 || data == null || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    for (const item of data) flattenJsonLd(item, out, depth + 1);
    return;
  }
  const node = data as JsonLdNode;
  out.push(node);
  if (node['@graph']) flattenJsonLd(node['@graph'], out, depth + 1);
  if (node['mainEntity']) flattenJsonLd(node['mainEntity'], out, depth + 1);
}
