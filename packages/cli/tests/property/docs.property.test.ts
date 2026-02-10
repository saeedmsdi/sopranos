/**
 * Property-based tests for Doc Downloader
 *
 * Property 2: Sitemap URL Extraction Completeness
 * **Validates: Requirements 3.2**
 * *For any* valid sitemap XML containing N `<loc>` elements, the Doc_Downloader
 * SHALL extract exactly N URLs.
 *
 * Property 3: Documentation Download Resilience
 * **Validates: Requirements 3.3, 3.6**
 * *For any* set of URLs where some fail to fetch, the Doc_Downloader SHALL
 * successfully download and store all URLs that do not fail, and the count
 * of stored documents SHALL equal the count of successful fetches.
 *
 * Feature: sopranos-phase1-core-loop
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseSitemapXml, DocDownloader, createDocDownloader } from '../../src/lib/docs.js';

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Arbitrary generator for valid URL paths
 * Generates paths like: /getting-started, /api/v1/reference, /docs/intro
 */
const urlPathArb = fc.array(
  fc.stringOf(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_'.split('')),
    { minLength: 1, maxLength: 20 }
  ),
  { minLength: 0, maxLength: 5 }
).map(parts => '/' + parts.join('/'));

/**
 * Arbitrary generator for valid domain names
 */
const domainArb = fc.tuple(
  fc.stringOf(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')),
    { minLength: 1, maxLength: 20 }
  ),
  fc.constantFrom('.com', '.org', '.net', '.io', '.dev', '.co.uk')
).map(([name, tld]) => `${name}${tld}`);

/**
 * Arbitrary generator for valid URLs
 */
const validUrlArb = fc.tuple(
  fc.constantFrom('https://', 'http://'),
  domainArb,
  urlPathArb
).map(([protocol, domain, path]) => `${protocol}${domain}${path}`);

/**
 * Arbitrary generator for a single <loc> element
 */
const locElementArb = validUrlArb.map(url => `  <loc>${url}</loc>`);

/**
 * Arbitrary generator for optional sitemap metadata elements
 */
const optionalMetadataArb = fc.oneof(
  fc.constant(''),
  fc.constant('  <lastmod>2024-01-15</lastmod>'),
  fc.constant('  <changefreq>weekly</changefreq>'),
  fc.constant('  <priority>0.8</priority>'),
  fc.tuple(
    fc.constant('  <lastmod>'),
    fc.date({ min: new Date('2020-01-01'), max: new Date('2030-12-31') }),
    fc.constant('</lastmod>')
  ).map(([open, date, close]) => `${open}${date.toISOString().split('T')[0]}${close}`)
);

/**
 * Arbitrary generator for a <url> element containing a <loc> and optional metadata
 */
const urlElementArb = fc.tuple(
  locElementArb,
  fc.array(optionalMetadataArb, { minLength: 0, maxLength: 3 })
).map(([loc, metadata]) => {
  const metadataStr = metadata.filter(m => m).join('\n');
  return `<url>\n${loc}\n${metadataStr}\n</url>`;
});

/**
 * Arbitrary generator for whitespace variations
 */
const whitespaceArb = fc.oneof(
  fc.constant(''),
  fc.constant(' '),
  fc.constant('  '),
  fc.constant('\n'),
  fc.constant('\t'),
  fc.constant('\n  ')
);

/**
 * Arbitrary generator for a complete valid sitemap XML with N URLs
 */
const sitemapXmlArb = (minUrls: number, maxUrls: number) =>
  fc.tuple(
    fc.array(validUrlArb, { minLength: minUrls, maxLength: maxUrls }),
    whitespaceArb
  ).map(([urls, ws]) => {
    const urlElements = urls.map(url => `<url>\n  <loc>${ws}${url}${ws}</loc>\n</url>`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;
  });

/**
 * Arbitrary generator for sitemap with varying whitespace around URLs
 */
const sitemapWithWhitespaceArb = fc.tuple(
  fc.array(validUrlArb, { minLength: 1, maxLength: 50 }),
  fc.array(whitespaceArb, { minLength: 1, maxLength: 50 })
).map(([urls, whitespaces]) => {
  const urlElements = urls.map((url, i) => {
    const ws = whitespaces[i % whitespaces.length];
    return `<url>\n  <loc>${ws}${url}${ws}</loc>\n</url>`;
  }).join('\n');
  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`,
    expectedCount: urls.length,
    expectedUrls: urls
  };
});

/**
 * Arbitrary generator for sitemap index XML (contains links to other sitemaps)
 */
const sitemapIndexXmlArb = fc.array(validUrlArb, { minLength: 1, maxLength: 20 })
  .map(urls => {
    const sitemapElements = urls.map(url => `<sitemap>\n  <loc>${url}</loc>\n</sitemap>`).join('\n');
    return {
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapElements}
</sitemapindex>`,
      expectedCount: urls.length,
      expectedUrls: urls
    };
  });

/**
 * Arbitrary generator for URLs with HTML entities that need decoding
 */
const urlWithEntitiesArb = fc.tuple(
  fc.constantFrom('https://', 'http://'),
  domainArb,
  fc.constantFrom(
    '/path?param1=value1&amp;param2=value2',
    '/search?q=test&amp;page=1',
    '/api?key=abc&amp;secret=xyz&amp;format=json',
    '/docs/getting-started',
    '/api/v1/users'
  )
).map(([protocol, domain, path]) => ({
  encoded: `${protocol}${domain}${path}`,
  decoded: `${protocol}${domain}${path.replace(/&amp;/g, '&')}`
}));

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 2: Sitemap URL Extraction Completeness', () => {
  /**
   * Property test: Extract exactly N URLs from sitemap with N <loc> elements
   *
   * **Validates: Requirements 3.2**
   *
   * For any valid sitemap XML containing N `<loc>` elements, the Doc_Downloader
   * SHALL extract exactly N URLs.
   */
  it('should extract exactly N URLs from a sitemap with N <loc> elements', () => {
    fc.assert(
      fc.property(
        fc.array(validUrlArb, { minLength: 0, maxLength: 100 }),
        (urls) => {
          // Generate sitemap XML with the given URLs
          const urlElements = urls.map(url => `<url>\n  <loc>${url}</loc>\n</url>`).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          // Parse the sitemap
          const extractedUrls = parseSitemapXml(xml);

          // Verify exactly N URLs were extracted
          expect(extractedUrls.length).toBe(urls.length);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Extracted URLs match the original URLs
   *
   * **Validates: Requirements 3.2**
   *
   * For any valid sitemap XML, the extracted URLs SHALL match the original URLs
   * in the same order.
   */
  it('should extract URLs that match the original URLs in order', () => {
    fc.assert(
      fc.property(
        fc.array(validUrlArb, { minLength: 1, maxLength: 50 }),
        (urls) => {
          const urlElements = urls.map(url => `<url>\n  <loc>${url}</loc>\n</url>`).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          // Verify each URL matches
          for (let i = 0; i < urls.length; i++) {
            expect(extractedUrls[i]).toBe(urls[i]);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Whitespace around URLs is trimmed
   *
   * **Validates: Requirements 3.2**
   *
   * For any valid sitemap XML with whitespace around URLs in <loc> elements,
   * the extracted URLs SHALL have whitespace trimmed.
   */
  it('should trim whitespace around URLs in <loc> elements', () => {
    fc.assert(
      fc.property(
        sitemapWithWhitespaceArb,
        ({ xml, expectedCount, expectedUrls }) => {
          const extractedUrls = parseSitemapXml(xml);

          // Verify count matches
          expect(extractedUrls.length).toBe(expectedCount);

          // Verify URLs are trimmed and match expected
          for (let i = 0; i < expectedUrls.length; i++) {
            expect(extractedUrls[i]).toBe(expectedUrls[i]);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty sitemap returns empty array
   *
   * **Validates: Requirements 3.2**
   *
   * For a valid sitemap XML with zero <loc> elements, the parser SHALL return
   * an empty array.
   */
  it('should return empty array for sitemap with no URLs', () => {
    fc.assert(
      fc.property(
        fc.constant(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</urlset>`),
        (xml) => {
          const extractedUrls = parseSitemapXml(xml);
          expect(extractedUrls.length).toBe(0);
          expect(extractedUrls).toEqual([]);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Sitemap index URLs are extracted
   *
   * **Validates: Requirements 3.2**
   *
   * For a sitemap index XML containing N <loc> elements, the parser SHALL
   * extract exactly N URLs.
   */
  it('should extract URLs from sitemap index format', () => {
    fc.assert(
      fc.property(
        sitemapIndexXmlArb,
        ({ xml, expectedCount, expectedUrls }) => {
          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(expectedCount);
          for (let i = 0; i < expectedUrls.length; i++) {
            expect(extractedUrls[i]).toBe(expectedUrls[i]);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: HTML entities in URLs are decoded
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML containing URLs with HTML entities (e.g., &amp;),
   * the parser SHALL decode the entities to their original characters.
   */
  it('should decode HTML entities in URLs', () => {
    fc.assert(
      fc.property(
        fc.array(urlWithEntitiesArb, { minLength: 1, maxLength: 20 }),
        (urlPairs) => {
          const urlElements = urlPairs.map(({ encoded }) =>
            `<url>\n  <loc>${encoded}</loc>\n</url>`
          ).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(urlPairs.length);
          for (let i = 0; i < urlPairs.length; i++) {
            expect(extractedUrls[i]).toBe(urlPairs[i].decoded);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Case-insensitive tag matching
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML with <loc> tags in various cases (LOC, Loc, loc),
   * the parser SHALL extract all URLs regardless of case.
   */
  it('should handle case-insensitive <loc> tags', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            validUrlArb,
            fc.constantFrom('loc', 'LOC', 'Loc', 'lOc', 'loC')
          ),
          { minLength: 1, maxLength: 30 }
        ),
        (urlTagPairs) => {
          const urlElements = urlTagPairs.map(([url, tag]) =>
            `<url>\n  <${tag}>${url}</${tag}>\n</url>`
          ).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(urlTagPairs.length);
          for (let i = 0; i < urlTagPairs.length; i++) {
            expect(extractedUrls[i]).toBe(urlTagPairs[i][0]);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Additional metadata elements don't affect URL count
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML with additional metadata elements (lastmod, changefreq, priority),
   * the parser SHALL still extract exactly N URLs for N <loc> elements.
   */
  it('should extract correct URL count regardless of metadata elements', () => {
    fc.assert(
      fc.property(
        fc.array(urlElementArb, { minLength: 1, maxLength: 30 }),
        fc.array(validUrlArb, { minLength: 1, maxLength: 30 }),
        (_, urls) => {
          // Generate sitemap with metadata
          const urlElements = urls.map(url => `<url>
  <loc>${url}</loc>
  <lastmod>2024-01-15</lastmod>
  <changefreq>weekly</changefreq>
  <priority>0.8</priority>
</url>`).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(urls.length);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Large sitemaps are handled correctly
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML with a large number of URLs (up to 500),
   * the parser SHALL extract exactly N URLs.
   */
  it('should handle large sitemaps with many URLs', () => {
    fc.assert(
      fc.property(
        fc.array(validUrlArb, { minLength: 100, maxLength: 500 }),
        (urls) => {
          const urlElements = urls.map(url => `<url>\n  <loc>${url}</loc>\n</url>`).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(urls.length);
          return true;
        }
      ),
      { numRuns: 20 } // Fewer runs for large sitemaps
    );
  });

  /**
   * Property test: Duplicate URLs are all extracted
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML containing duplicate URLs, the parser SHALL extract
   * all URLs including duplicates (N <loc> elements = N extracted URLs).
   */
  it('should extract all URLs including duplicates', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          validUrlArb,
          fc.integer({ min: 2, max: 10 })
        ),
        ([url, repeatCount]) => {
          const urls = Array(repeatCount).fill(url);
          const urlElements = urls.map(u => `<url>\n  <loc>${u}</loc>\n</url>`).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(repeatCount);
          extractedUrls.forEach(extractedUrl => {
            expect(extractedUrl).toBe(url);
          });
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Mixed content sitemaps
   *
   * **Validates: Requirements 3.2**
   *
   * For any sitemap XML with mixed content (comments, CDATA, etc.),
   * the parser SHALL still extract exactly N URLs for N <loc> elements.
   */
  it('should handle sitemaps with XML comments', () => {
    fc.assert(
      fc.property(
        fc.array(validUrlArb, { minLength: 1, maxLength: 30 }),
        (urls) => {
          const urlElements = urls.map((url, i) =>
            i % 2 === 0
              ? `<!-- Comment for URL ${i} -->\n<url>\n  <loc>${url}</loc>\n</url>`
              : `<url>\n  <loc>${url}</loc>\n</url>`
          ).join('\n');
          const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- This is a sitemap file -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
<!-- End of sitemap -->
</urlset>`;

          const extractedUrls = parseSitemapXml(xml);

          expect(extractedUrls.length).toBe(urls.length);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Property 3: Documentation Download Resilience
// ============================================================================

/**
 * Property 3: Documentation Download Resilience
 *
 * **Validates: Requirements 3.3, 3.6**
 *
 * *For any* set of URLs where some fail to fetch, the Doc_Downloader SHALL
 * successfully download and store all URLs that do not fail, and the count
 * of stored documents SHALL equal the count of successful fetches.
 *
 * Feature: sopranos-phase1-core-loop
 * Property 3: Documentation Download Resilience
 */
describe('Property 3: Documentation Download Resilience', () => {
  let testDir: string;

  beforeEach(async () => {
    // Create a unique temporary directory for each test
    testDir = join(tmpdir(), `sopranos-docs-pbt-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
  });

  afterEach(async () => {
    // Clean up the temporary directory
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  // ============================================================================
  // Arbitrary Generators for Download Resilience
  // ============================================================================

  /**
   * Arbitrary generator for a URL with its success/failure status
   */
  const urlWithStatusArb = fc.tuple(
    validUrlArb,
    fc.boolean() // true = will succeed, false = will fail
  ).map(([url, willSucceed]) => ({ url, willSucceed }));

  /**
   * Arbitrary generator for a set of URLs with mixed success/failure statuses
   * Ensures at least one URL in the set
   */
  const urlSetWithMixedStatusArb = fc.array(urlWithStatusArb, { minLength: 1, maxLength: 30 });

  /**
   * Arbitrary generator for error types that can occur during fetch
   */
  const errorTypeArb = fc.constantFrom(
    'HTTP 404',
    'HTTP 500',
    'HTTP 503',
    'Network error',
    'Timeout',
    'Connection refused'
  );

  /**
   * Create a mock fetch function that succeeds or fails based on URL status
   */
  function createMockFetch(urlStatuses: Map<string, boolean>) {
    return async (url: string): Promise<Response> => {
      const willSucceed = urlStatuses.get(url);
      
      if (willSucceed) {
        // Return successful HTML response
        const html = `<!DOCTYPE html>
<html>
<head><title>Page: ${url}</title></head>
<body><h1>Content for ${url}</h1><p>This is test content.</p></body>
</html>`;
        return {
          ok: true,
          status: 200,
          text: () => Promise.resolve(html),
        } as Response;
      } else {
        // Return failed response
        return {
          ok: false,
          status: 404,
        } as Response;
      }
    };
  }

  /**
   * Property test: Successful downloads equal stored documents
   *
   * **Validates: Requirements 3.3, 3.6**
   *
   * For any set of URLs where some fail to fetch, the count of stored
   * documents SHALL equal the count of successful fetches.
   */
  it('should store exactly as many documents as successful fetches', async () => {
    await fc.assert(
      fc.asyncProperty(
        urlSetWithMixedStatusArb,
        async (urlsWithStatus) => {
          // Create a map of URL -> success status
          // Ensure each URL has a unique path to avoid filename collisions
          const urlStatusMap = new Map<string, boolean>();
          const urls: string[] = [];
          
          for (let i = 0; i < urlsWithStatus.length; i++) {
            const { url, willSucceed } = urlsWithStatus[i];
            // Append unique index to path to ensure unique filenames
            const uniqueUrl = `${url.replace(/\/$/, '')}/page-${i}`;
            urlStatusMap.set(uniqueUrl, willSucceed);
            urls.push(uniqueUrl);
          }

          // Count expected successes
          const expectedSuccessCount = Array.from(urlStatusMap.values()).filter(v => v).length;

          // Create mock fetch and logger
          const mockFetch = createMockFetch(urlStatusMap);
          const warnings: string[] = [];
          const mockLogger = (msg: string) => warnings.push(msg);

          // Create downloader with mock fetch
          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          // Create unique output directory for this test iteration
          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          // Download all URLs
          const result = await downloader.downloadAll(urls, outputDir);

          // Verify: success count matches expected
          expect(result.success).toBe(expectedSuccessCount);

          // Verify: stored documents count matches success count
          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(expectedSuccessCount);

          // Verify: failed count matches expected failures
          const expectedFailCount = urls.length - expectedSuccessCount;
          expect(result.failed).toBe(expectedFailCount);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All non-failing URLs are successfully downloaded
   *
   * **Validates: Requirements 3.3**
   *
   * For any set of URLs where some fail to fetch, the Doc_Downloader SHALL
   * successfully download and store all URLs that do not fail.
   */
  it('should successfully download all non-failing URLs', async () => {
    await fc.assert(
      fc.asyncProperty(
        urlSetWithMixedStatusArb,
        async (urlsWithStatus) => {
          // Create a map of URL -> success status
          // Ensure each URL has a unique path to avoid filename collisions
          const urlStatusMap = new Map<string, boolean>();
          const urls: string[] = [];
          const successUrls: string[] = [];
          
          for (let i = 0; i < urlsWithStatus.length; i++) {
            const { url, willSucceed } = urlsWithStatus[i];
            // Append unique index to path to ensure unique filenames
            const uniqueUrl = `${url.replace(/\/$/, '')}/page-${i}`;
            urlStatusMap.set(uniqueUrl, willSucceed);
            urls.push(uniqueUrl);
            if (willSucceed) {
              successUrls.push(uniqueUrl);
            }
          }

          // Create mock fetch and logger
          const mockFetch = createMockFetch(urlStatusMap);
          const mockLogger = () => {}; // Suppress warnings

          // Create downloader with mock fetch
          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          // Create unique output directory
          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          // Download all URLs
          const result = await downloader.downloadAll(urls, outputDir);

          // Verify: all successful URLs were downloaded
          expect(result.success).toBe(successUrls.length);

          // Verify: files were created for successful URLs
          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(successUrls.length);

          // Verify: each file contains valid content with frontmatter
          for (const file of files) {
            const content = await fs.readFile(join(outputDir, file), 'utf-8');
            expect(content).toContain('---'); // Has frontmatter
            expect(content).toContain('url:'); // Has URL in frontmatter
            expect(content).toContain('title:'); // Has title in frontmatter
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Failed URLs are logged but don't prevent other downloads
   *
   * **Validates: Requirements 3.6**
   *
   * IF a sitemap URL fails to fetch, THEN THE Doc_Downloader SHALL log a
   * warning and continue with remaining URLs.
   */
  it('should log warnings for failed URLs and continue with remaining', async () => {
    await fc.assert(
      fc.asyncProperty(
        // Generate at least one success and one failure
        fc.tuple(
          fc.array(validUrlArb, { minLength: 1, maxLength: 10 }), // URLs that will succeed
          fc.array(validUrlArb, { minLength: 1, maxLength: 10 })  // URLs that will fail
        ),
        async ([successUrls, failUrls]) => {
          // Create URL status map
          const urlStatusMap = new Map<string, boolean>();
          const allUrls: string[] = [];
          
          // Add success URLs
          for (let i = 0; i < successUrls.length; i++) {
            const url = `${successUrls[i]}/success-${i}`;
            urlStatusMap.set(url, true);
            allUrls.push(url);
          }
          
          // Add fail URLs
          for (let i = 0; i < failUrls.length; i++) {
            const url = `${failUrls[i]}/fail-${i}`;
            urlStatusMap.set(url, false);
            allUrls.push(url);
          }

          // Shuffle URLs to mix successes and failures
          const shuffledUrls = [...allUrls].sort(() => Math.random() - 0.5);

          // Create mock fetch and logger
          const mockFetch = createMockFetch(urlStatusMap);
          const warnings: string[] = [];
          const mockLogger = (msg: string) => warnings.push(msg);

          // Create downloader with mock fetch
          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          // Create unique output directory
          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          // Download all URLs
          const result = await downloader.downloadAll(shuffledUrls, outputDir);

          // Verify: warnings were logged for failed URLs
          expect(warnings.length).toBe(failUrls.length);
          
          // Verify: each warning mentions a failed URL
          for (const warning of warnings) {
            expect(warning).toContain('Warning:');
            expect(warning).toContain('Failed to download');
          }

          // Verify: successful URLs were still downloaded despite failures
          expect(result.success).toBe(successUrls.length);
          
          // Verify: files were created for successful URLs
          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(successUrls.length);

          // Verify: errors array contains failed URLs
          expect(result.errors.length).toBe(failUrls.length);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty URL set returns zero success and zero failures
   *
   * **Validates: Requirements 3.3**
   *
   * For an empty set of URLs, the Doc_Downloader SHALL return zero successes
   * and zero failures.
   */
  it('should handle empty URL set correctly', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constant([]),
        async (urls: string[]) => {
          const mockFetch = async () => ({ ok: true, text: () => Promise.resolve('') } as Response);
          const mockLogger = () => {};

          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
          });

          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          const result = await downloader.downloadAll(urls, outputDir);

          expect(result.success).toBe(0);
          expect(result.failed).toBe(0);
          expect(result.errors).toHaveLength(0);

          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(0);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All URLs succeed scenario
   *
   * **Validates: Requirements 3.3**
   *
   * For any set of URLs where all succeed, the Doc_Downloader SHALL
   * successfully download and store all URLs with zero failures.
   */
  it('should handle all URLs succeeding', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(validUrlArb, { minLength: 1, maxLength: 20 }),
        async (urls) => {
          // Make all URLs unique
          const uniqueUrls = urls.map((url, i) => `${url}/page-${i}`);
          
          // Create URL status map - all succeed
          const urlStatusMap = new Map<string, boolean>();
          for (const url of uniqueUrls) {
            urlStatusMap.set(url, true);
          }

          const mockFetch = createMockFetch(urlStatusMap);
          const warnings: string[] = [];
          const mockLogger = (msg: string) => warnings.push(msg);

          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          const result = await downloader.downloadAll(uniqueUrls, outputDir);

          // All should succeed
          expect(result.success).toBe(uniqueUrls.length);
          expect(result.failed).toBe(0);
          expect(result.errors).toHaveLength(0);
          expect(warnings).toHaveLength(0);

          // All files should be created
          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(uniqueUrls.length);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All URLs fail scenario
   *
   * **Validates: Requirements 3.6**
   *
   * For any set of URLs where all fail, the Doc_Downloader SHALL
   * log warnings for all and store zero documents.
   */
  it('should handle all URLs failing', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(validUrlArb, { minLength: 1, maxLength: 20 }),
        async (urls) => {
          // Make all URLs unique
          const uniqueUrls = urls.map((url, i) => `${url}/page-${i}`);
          
          // Create URL status map - all fail
          const urlStatusMap = new Map<string, boolean>();
          for (const url of uniqueUrls) {
            urlStatusMap.set(url, false);
          }

          const mockFetch = createMockFetch(urlStatusMap);
          const warnings: string[] = [];
          const mockLogger = (msg: string) => warnings.push(msg);

          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          const result = await downloader.downloadAll(uniqueUrls, outputDir);

          // All should fail
          expect(result.success).toBe(0);
          expect(result.failed).toBe(uniqueUrls.length);
          expect(result.errors).toHaveLength(uniqueUrls.length);
          expect(warnings).toHaveLength(uniqueUrls.length);

          // No files should be created
          const files = await fs.readdir(outputDir);
          expect(files.length).toBe(0);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Success + failure counts equal total URL count
   *
   * **Validates: Requirements 3.3, 3.6**
   *
   * For any set of URLs, the sum of successful downloads and failed downloads
   * SHALL equal the total number of URLs.
   */
  it('should have success + failure count equal total URL count', async () => {
    await fc.assert(
      fc.asyncProperty(
        urlSetWithMixedStatusArb,
        async (urlsWithStatus) => {
          // Create unique URLs
          const urlStatusMap = new Map<string, boolean>();
          const urls: string[] = [];
          
          for (let i = 0; i < urlsWithStatus.length; i++) {
            const { url, willSucceed } = urlsWithStatus[i];
            const uniqueUrl = `${url}/page-${i}`;
            urlStatusMap.set(uniqueUrl, willSucceed);
            urls.push(uniqueUrl);
          }

          const mockFetch = createMockFetch(urlStatusMap);
          const mockLogger = () => {};

          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          const result = await downloader.downloadAll(urls, outputDir);

          // Verify: success + failed = total
          expect(result.success + result.failed).toBe(urls.length);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Error details are captured for failed URLs
   *
   * **Validates: Requirements 3.6**
   *
   * For any URL that fails to fetch, the Doc_Downloader SHALL capture
   * the URL and error message in the errors array.
   */
  it('should capture error details for failed URLs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(validUrlArb, { minLength: 1, maxLength: 15 }),
        async (failUrls) => {
          // Make all URLs unique and set to fail
          const uniqueUrls = failUrls.map((url, i) => `${url}/fail-${i}`);
          const urlStatusMap = new Map<string, boolean>();
          for (const url of uniqueUrls) {
            urlStatusMap.set(url, false);
          }

          const mockFetch = createMockFetch(urlStatusMap);
          const mockLogger = () => {};

          const downloader = createDocDownloader({
            fetchFn: mockFetch,
            logger: mockLogger,
            concurrency: 5,
            timeout: 5000,
          });

          const outputDir = join(testDir, `test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
          await fs.mkdir(outputDir, { recursive: true });

          const result = await downloader.downloadAll(uniqueUrls, outputDir);

          // Verify: errors array has correct length
          expect(result.errors.length).toBe(uniqueUrls.length);

          // Verify: each error has url and error message
          for (const error of result.errors) {
            expect(error.url).toBeDefined();
            expect(typeof error.url).toBe('string');
            expect(error.error).toBeDefined();
            expect(typeof error.error).toBe('string');
            expect(uniqueUrls).toContain(error.url);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
