import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  DocDownloader,
  createDocDownloader,
  parseSitemapXml,
  buildSitemapUrl,
  extractTitle,
  extractTextContent,
  htmlToMarkdown,
  urlToFilename,
  SitemapFetchError,
  SitemapParseError,
  type PageContent,
  type DownloadResult,
} from '../../src/lib/docs.js';

/**
 * Unit tests for Doc Downloader
 * Tests Requirements: 3.1, 3.2, 3.3, 3.4, 3.6, 3.7
 */
describe('Doc Downloader', () => {
  describe('parseSitemapXml', () => {
    /**
     * Requirement 3.2: WHEN the sitemap is fetched, THE Doc_Downloader SHALL parse all page URLs from the sitemap XML
     */
    it('should extract URLs from a standard sitemap', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url>
            <loc>https://docs.example.com/</loc>
          </url>
          <url>
            <loc>https://docs.example.com/getting-started</loc>
          </url>
          <url>
            <loc>https://docs.example.com/api/reference</loc>
          </url>
        </urlset>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(3);
      expect(urls).toContain('https://docs.example.com/');
      expect(urls).toContain('https://docs.example.com/getting-started');
      expect(urls).toContain('https://docs.example.com/api/reference');
    });

    it('should handle sitemap with whitespace in loc elements', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url>
            <loc>
              https://docs.example.com/page1
            </loc>
          </url>
        </urlset>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(1);
      expect(urls[0]).toBe('https://docs.example.com/page1');
    });

    it('should decode HTML entities in URLs', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url>
            <loc>https://docs.example.com/page?foo=1&amp;bar=2</loc>
          </url>
        </urlset>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(1);
      expect(urls[0]).toBe('https://docs.example.com/page?foo=1&bar=2');
    });

    it('should return empty array for sitemap with no URLs', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        </urlset>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(0);
    });

    it('should handle sitemap index format', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap>
            <loc>https://docs.example.com/sitemap-1.xml</loc>
          </sitemap>
          <sitemap>
            <loc>https://docs.example.com/sitemap-2.xml</loc>
          </sitemap>
        </sitemapindex>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(2);
      expect(urls).toContain('https://docs.example.com/sitemap-1.xml');
      expect(urls).toContain('https://docs.example.com/sitemap-2.xml');
    });

    it('should skip empty loc elements', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url>
            <loc>https://docs.example.com/page1</loc>
          </url>
          <url>
            <loc></loc>
          </url>
          <url>
            <loc>   </loc>
          </url>
        </urlset>`;

      const urls = parseSitemapXml(xml);

      expect(urls).toHaveLength(1);
      expect(urls[0]).toBe('https://docs.example.com/page1');
    });
  });

  describe('buildSitemapUrl', () => {
    it('should append sitemap.xml to base URL', () => {
      const url = buildSitemapUrl('https://docs.example.com');
      expect(url).toBe('https://docs.example.com/sitemap.xml');
    });

    it('should handle URL with trailing slash', () => {
      const url = buildSitemapUrl('https://docs.example.com/');
      expect(url).toBe('https://docs.example.com/sitemap.xml');
    });

    it('should handle URL with multiple trailing slashes', () => {
      const url = buildSitemapUrl('https://docs.example.com///');
      expect(url).toBe('https://docs.example.com/sitemap.xml');
    });

    it('should handle URL with path', () => {
      const url = buildSitemapUrl('https://example.com/docs');
      expect(url).toBe('https://example.com/docs/sitemap.xml');
    });
  });

  describe('extractTitle', () => {
    it('should extract title from title tag', () => {
      const html = '<html><head><title>My Page Title</title></head><body></body></html>';
      expect(extractTitle(html)).toBe('My Page Title');
    });

    it('should extract title from h1 if no title tag', () => {
      const html = '<html><body><h1>Page Heading</h1></body></html>';
      expect(extractTitle(html)).toBe('Page Heading');
    });

    it('should prefer title tag over h1', () => {
      const html = '<html><head><title>Title Tag</title></head><body><h1>H1 Tag</h1></body></html>';
      expect(extractTitle(html)).toBe('Title Tag');
    });

    it('should return empty string if no title found', () => {
      const html = '<html><body><p>Just some text</p></body></html>';
      expect(extractTitle(html)).toBe('');
    });

    it('should trim whitespace from title', () => {
      const html = '<html><head><title>  Spaced Title  </title></head></html>';
      expect(extractTitle(html)).toBe('Spaced Title');
    });
  });

  describe('extractTextContent', () => {
    it('should remove HTML tags', () => {
      const html = '<p>Hello <strong>world</strong>!</p>';
      expect(extractTextContent(html)).toBe('Hello world !');
    });

    it('should remove script tags and content', () => {
      const html = '<p>Text</p><script>alert("hi")</script><p>More</p>';
      expect(extractTextContent(html)).toBe('Text More');
    });

    it('should remove style tags and content', () => {
      const html = '<p>Text</p><style>.foo { color: red; }</style><p>More</p>';
      expect(extractTextContent(html)).toBe('Text More');
    });

    it('should decode HTML entities', () => {
      const html = '<p>Hello &amp; goodbye &lt;world&gt;</p>';
      expect(extractTextContent(html)).toBe('Hello & goodbye <world>');
    });

    it('should normalize whitespace', () => {
      const html = '<p>Hello    world</p>\n\n<p>More   text</p>';
      expect(extractTextContent(html)).toBe('Hello world More text');
    });
  });

  describe('htmlToMarkdown', () => {
    it('should convert headings', () => {
      const html = '<h1>Title</h1><h2>Subtitle</h2><h3>Section</h3>';
      const md = htmlToMarkdown(html);
      expect(md).toContain('# Title');
      expect(md).toContain('## Subtitle');
      expect(md).toContain('### Section');
    });

    it('should convert bold and italic', () => {
      const html = '<p><strong>bold</strong> and <em>italic</em></p>';
      const md = htmlToMarkdown(html);
      expect(md).toContain('**bold**');
      expect(md).toContain('*italic*');
    });

    it('should convert links', () => {
      const html = '<a href="https://example.com">Link text</a>';
      const md = htmlToMarkdown(html);
      expect(md).toContain('[Link text](https://example.com)');
    });

    it('should convert inline code', () => {
      const html = '<p>Use <code>npm install</code> to install</p>';
      const md = htmlToMarkdown(html);
      expect(md).toContain('`npm install`');
    });

    it('should convert list items', () => {
      const html = '<ul><li>Item 1</li><li>Item 2</li></ul>';
      const md = htmlToMarkdown(html);
      expect(md).toContain('- Item 1');
      expect(md).toContain('- Item 2');
    });

    it('should remove script and style content', () => {
      const html = '<p>Text</p><script>evil()</script><style>.x{}</style>';
      const md = htmlToMarkdown(html);
      expect(md).not.toContain('evil');
      expect(md).not.toContain('.x');
    });
  });

  describe('urlToFilename', () => {
    it('should convert URL path to filename', () => {
      const filename = urlToFilename('https://docs.example.com/getting-started');
      expect(filename).toBe('getting-started.md');
    });

    it('should replace slashes with underscores', () => {
      const filename = urlToFilename('https://docs.example.com/api/v1/reference');
      expect(filename).toBe('api_v1_reference.md');
    });

    it('should return index.md for root URL', () => {
      const filename = urlToFilename('https://docs.example.com/');
      expect(filename).toBe('index.md');
    });

    it('should handle URL with query parameters', () => {
      const filename = urlToFilename('https://docs.example.com/page?foo=bar');
      expect(filename).toBe('page.md');
    });

    it('should replace unsafe characters', () => {
      const filename = urlToFilename('https://docs.example.com/page%20with%20spaces');
      // %20 becomes -20 after replacing unsafe characters
      expect(filename).toBe('page-20with-20spaces.md');
    });

    it('should not double-add .md extension', () => {
      const filename = urlToFilename('https://docs.example.com/page.md');
      expect(filename).toBe('page.md');
    });
  });
});

describe('DocDownloader class', () => {
  let testDir: string;
  let mockFetch: ReturnType<typeof vi.fn>;
  let mockLogger: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    testDir = join(tmpdir(), `sopranos-docs-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
    mockFetch = vi.fn();
    mockLogger = vi.fn();
  });

  afterEach(async () => {
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  describe('fetchSitemap', () => {
    /**
     * Requirement 3.1: WHEN downloading docs, THE Doc_Downloader SHALL fetch sitemap.xml from the documentation URL
     */
    it('should fetch and parse sitemap.xml', async () => {
      const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://docs.example.com/page1</loc></url>
          <url><loc>https://docs.example.com/page2</loc></url>
        </urlset>`;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: () => Promise.resolve(sitemapXml),
      });

      const downloader = createDocDownloader({ fetchFn: mockFetch });
      const urls = await downloader.fetchSitemap('https://docs.example.com');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://docs.example.com/sitemap.xml',
        expect.objectContaining({
          headers: expect.objectContaining({
            'User-Agent': 'Sopranos-CLI/1.0',
          }),
        })
      );
      expect(urls).toHaveLength(2);
      expect(urls).toContain('https://docs.example.com/page1');
      expect(urls).toContain('https://docs.example.com/page2');
    });

    /**
     * Requirement 3.7: IF the sitemap.xml cannot be fetched, THEN THE Doc_Downloader SHALL return an error
     */
    it('should throw SitemapFetchError when fetch fails', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      const downloader = createDocDownloader({ fetchFn: mockFetch });

      await expect(downloader.fetchSitemap('https://docs.example.com'))
        .rejects.toThrow(SitemapFetchError);
    });

    it('should throw SitemapFetchError for non-200 response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      const downloader = createDocDownloader({ fetchFn: mockFetch });

      await expect(downloader.fetchSitemap('https://docs.example.com'))
        .rejects.toThrow(SitemapFetchError);
    });

    it('should throw SitemapParseError for invalid XML', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: () => Promise.resolve('<html><body>Not a sitemap</body></html>'),
      });

      const downloader = createDocDownloader({ fetchFn: mockFetch });

      await expect(downloader.fetchSitemap('https://docs.example.com'))
        .rejects.toThrow(SitemapParseError);
    });
  });

  describe('downloadPage', () => {
    /**
     * Requirement 3.3: FOR EACH page URL in the sitemap, THE Doc_Downloader SHALL fetch the page content
     */
    it('should download and parse page content', async () => {
      const html = `<!DOCTYPE html>
        <html>
          <head><title>Test Page</title></head>
          <body>
            <h1>Welcome</h1>
            <p>This is test content.</p>
          </body>
        </html>`;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: () => Promise.resolve(html),
      });

      const downloader = createDocDownloader({ fetchFn: mockFetch });
      const content = await downloader.downloadPage('https://docs.example.com/page');

      expect(content.url).toBe('https://docs.example.com/page');
      expect(content.title).toBe('Test Page');
      expect(content.content).toContain('Welcome');
      expect(content.content).toContain('test content');
      expect(content.markdown).toContain('# Welcome');
    });

    it('should throw error for failed page fetch', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
      });

      const downloader = createDocDownloader({ fetchFn: mockFetch });

      await expect(downloader.downloadPage('https://docs.example.com/page'))
        .rejects.toThrow('HTTP 500');
    });
  });

  describe('downloadAll', () => {
    /**
     * Requirement 3.4: THE Doc_Downloader SHALL store downloaded documentation in ~/.sopranos/docs/<project-slug>/ directory
     */
    it('should download and store all pages', async () => {
      const html1 = '<html><head><title>Page 1</title></head><body><p>Content 1</p></body></html>';
      const html2 = '<html><head><title>Page 2</title></head><body><p>Content 2</p></body></html>';

      mockFetch
        .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html1) })
        .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html2) });

      const downloader = createDocDownloader({ fetchFn: mockFetch, concurrency: 2 });
      const result = await downloader.downloadAll(
        ['https://docs.example.com/page1', 'https://docs.example.com/page2'],
        testDir
      );

      expect(result.success).toBe(2);
      expect(result.failed).toBe(0);
      expect(result.errors).toHaveLength(0);

      // Verify files were created
      const files = await fs.readdir(testDir);
      expect(files).toHaveLength(2);
    });

    /**
     * Requirement 3.6: IF a sitemap URL fails to fetch, THEN THE Doc_Downloader SHALL log a warning and continue
     */
    it('should continue downloading when some pages fail', async () => {
      const html1 = '<html><head><title>Page 1</title></head><body><p>Content 1</p></body></html>';

      mockFetch
        .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html1) })
        .mockResolvedValueOnce({ ok: false, status: 404 });

      const downloader = createDocDownloader({
        fetchFn: mockFetch,
        concurrency: 2,
        logger: mockLogger,
      });
      const result = await downloader.downloadAll(
        ['https://docs.example.com/page1', 'https://docs.example.com/page2'],
        testDir
      );

      expect(result.success).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].url).toBe('https://docs.example.com/page2');
      expect(mockLogger).toHaveBeenCalled();
    });

    it('should return empty result for empty URL list', async () => {
      const downloader = createDocDownloader({ fetchFn: mockFetch });
      const result = await downloader.downloadAll([], testDir);

      expect(result.success).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.errors).toHaveLength(0);
    });

    it('should create output directory if it does not exist', async () => {
      const newDir = join(testDir, 'nested', 'docs');
      const html = '<html><head><title>Page</title></head><body><p>Content</p></body></html>';

      mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

      const downloader = createDocDownloader({ fetchFn: mockFetch });
      await downloader.downloadAll(['https://docs.example.com/page'], newDir);

      const stats = await fs.stat(newDir);
      expect(stats.isDirectory()).toBe(true);
    });

    it('should store pages with frontmatter', async () => {
      const html = '<html><head><title>Test Page</title></head><body><h1>Hello</h1></body></html>';

      mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

      const downloader = createDocDownloader({ fetchFn: mockFetch });
      await downloader.downloadAll(['https://docs.example.com/test-page'], testDir);

      const files = await fs.readdir(testDir);
      const content = await fs.readFile(join(testDir, files[0]), 'utf-8');

      expect(content).toContain('---');
      expect(content).toContain('url: https://docs.example.com/test-page');
      expect(content).toContain('title: Test Page');
      expect(content).toContain('downloaded_at:');
    });

    it('should respect concurrency limit', async () => {
      const html = '<html><head><title>Page</title></head><body><p>Content</p></body></html>';
      let concurrentCalls = 0;
      let maxConcurrent = 0;

      const slowFetch = vi.fn().mockImplementation(async () => {
        concurrentCalls++;
        maxConcurrent = Math.max(maxConcurrent, concurrentCalls);
        await new Promise((resolve) => setTimeout(resolve, 50));
        concurrentCalls--;
        return { ok: true, text: () => Promise.resolve(html) };
      });

      const downloader = createDocDownloader({ fetchFn: slowFetch, concurrency: 2 });
      await downloader.downloadAll(
        [
          'https://docs.example.com/page1',
          'https://docs.example.com/page2',
          'https://docs.example.com/page3',
          'https://docs.example.com/page4',
        ],
        testDir
      );

      expect(maxConcurrent).toBeLessThanOrEqual(2);
    });
  });
});

describe('createDocDownloader', () => {
  it('should create a DocDownloader instance', () => {
    const downloader = createDocDownloader();
    expect(downloader).toBeInstanceOf(DocDownloader);
  });

  it('should accept custom options', () => {
    const mockFetch = vi.fn();
    const downloader = createDocDownloader({
      concurrency: 10,
      timeout: 60000,
      fetchFn: mockFetch,
    });
    expect(downloader).toBeInstanceOf(DocDownloader);
  });
});
