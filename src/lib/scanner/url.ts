/*
 * One canonical form per page, for de-duplicating the sample.
 *
 * The same page reaches the scanner spelled several ways. A sitemap lists its
 * homepage as "https://www.example.com" while the scan starts from
 * "https://www.example.com/", a redirect can land on the other of www and the
 * bare domain, and a template can append "#top". Fetched, each spelling
 * returns the same body - and a page compared with itself is always a
 * duplicate. That produced a false "2 of 24 sampled pages share a single
 * title" gap (weight 85) on a site that had done nothing wrong.
 *
 * The form: http(s) only, host lowercased, root path written as "/", fragment
 * dropped, and www vs. bare domain settled the way the reachability precheck
 * settled it. With `origin`, a URL on any other host, port or scheme is not
 * this site and returns null.
 *
 * The path is left case-sensitive and trailing slashes below the root are
 * kept: "/About/" and "/about/" are different pages until a redirect says
 * otherwise, and the scanner never guesses that far.
 */
export function normalizePageUrl(raw: string, origin?: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  if (origin) {
    const resolved = new URL(origin);
    if (url.protocol !== resolved.protocol || url.port !== resolved.port) return null;

    if (url.hostname !== resolved.hostname) {
      // Only the www prefix may differ; anything else is another site.
      if (url.hostname.replace(/^www\./, '') !== resolved.hostname.replace(/^www\./, '')) return null;
      url.hostname = resolved.hostname;
    }
  }

  url.hash = '';
  // URL lowercases the host and writes a bare origin with its "/".
  return url.href;
}
