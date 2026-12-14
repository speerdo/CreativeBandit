import { describe, it, expect } from 'vitest';
import { normalizePageUrl } from './url';

/*
 * CREA-8. The canonical form every sampled URL is de-duplicated on.
 */

describe('normalizePageUrl', () => {
  it('treats a bare origin and the origin with a slash as the same URL', () => {
    expect(normalizePageUrl('https://www.example.com')).toBe('https://www.example.com/');
    expect(normalizePageUrl('https://www.example.com/')).toBe('https://www.example.com/');
  });

  it('lowercases the host but leaves the path alone', () => {
    expect(normalizePageUrl('https://WWW.Example.com/About/')).toBe('https://www.example.com/About/');
  });

  it('drops the fragment and keeps the query', () => {
    expect(normalizePageUrl('https://www.example.com/search/?q=a#results')).toBe(
      'https://www.example.com/search/?q=a'
    );
  });

  it('keeps a trailing slash below the root', () => {
    expect(normalizePageUrl('https://www.example.com/about/')).toBe('https://www.example.com/about/');
  });

  it('follows the host the precheck resolved', () => {
    expect(normalizePageUrl('https://example.com/about/', 'https://www.example.com')).toBe(
      'https://www.example.com/about/'
    );
    expect(normalizePageUrl('https://www.example.com/about/', 'https://example.com')).toBe(
      'https://example.com/about/'
    );
  });

  it('rejects another site, scheme or port when an origin is given', () => {
    const origin = 'https://example.com';
    expect(normalizePageUrl('https://other.example/about/', origin)).toBeNull();
    expect(normalizePageUrl('https://example.com.evil.test/about/', origin)).toBeNull();
    expect(normalizePageUrl('http://example.com/about/', origin)).toBeNull();
    expect(normalizePageUrl('https://example.com:8443/about/', origin)).toBeNull();
  });

  it('rejects unparsable and non-http URLs', () => {
    expect(normalizePageUrl('about')).toBeNull();
    expect(normalizePageUrl('mailto:hi@example.com')).toBeNull();
    expect(normalizePageUrl('javascript:alert(1)')).toBeNull();
  });
});
