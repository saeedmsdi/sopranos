/**
 * Sopranos CLI - Doc Downloader
 * Handles downloading and storing documentation from Mintlify sitemaps
 *
 * Requirements:
 * - 3.1: WHEN downloading docs, THE Doc_Downloader SHALL fetch sitemap.xml from the documentation URL
 * - 3.2: WHEN the sitemap is fetched, THE Doc_Downloader SHALL parse all page URLs from the sitemap XML
 * - 3.3: FOR EACH page URL in the sitemap, THE Doc_Downloader SHALL fetch the page content
 * - 3.4: THE Doc_Downloader SHALL store downloaded documentation in ~/.sopranos/docs/<project-slug>/ directory
 * - 3.6: IF a sitemap URL fails to fetch, THEN THE Doc_Downloader SHALL log a warning and continue with remaining URLs
 * - 3.7: IF the sitemap.xml cannot be fetched, THEN THE Doc_Downloader SHALL return an error indicating the docs URL may be invalid
 */

import { promises as fs } from 'node:fs';
import { join, dirname } from 'node:path';

// ============================================================================
// Types
// ============================================================================

/**
 * Content of a downloaded page
 */
export interface PageContent {
  url: string;
  title: string;
  content: string;
  markdown: string;
}

/**
 * Result of downloading all pages
 */
export interface DownloadResult {
  success: number;
  failed: number;
  errors: DownloadError[];
}

/**
 * Error information for a failed download
 */
export interface DownloadError {
  url: string;
  error: string;
}

// ============================================================================
// Error Classes
// ============================================================================

/**
 * Error thrown when sitemap.xml cannot be fetched
 */
export class SitemapFetchError extends Error {
  public readonly url: string;
  public readonly statusCode?: number;

  constructor(url: string, message: string, statusCode?: number) {
    super(message);
    this.name = 'SitemapFetchError';
    this.url = url;
    this.statusCode = statusCode;
  }
}

/**
 * Error thrown when sitemap.xml contains invalid XML
 */
export class SitemapParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SitemapParseError';
  }
}

// ============================================================================
// Sitemap Parsing
// ============================================================================

/**
 * Parse URLs from sitemap XML content
 * Extracts all <loc> elements from the sitemap
 *
 * @param xml The sitemap XML content
 * @returns Array of URLs found in the sitemap
 */
export function parseSitemapXml(xml: string): string[] {
  const urls: string[] = [];

  // Use regex to extract <loc> elements
  // This handles both standard sitemaps and sitemap indexes
  const locRegex = /<loc>\s*([^<]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;

  while ((match = locRegex.exec(xml)) !== null) {
    const url = match[1].trim();
    if (url) {
      // Decode HTML entities that might be in the URL
      const decodedUrl = url
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      urls.push(decodedUrl);
    }
  }

  return urls;
}

/**
 * Build the sitemap URL from a documentation base URL
 *
 * @param docsUrl The base documentation URL
 * @returns The sitemap.xml URL
 */
export function buildSitemapUrl(docsUrl: string): string {
  // Remove trailing slash
  const baseUrl = docsUrl.replace(/\/+$/, '');
  return `${baseUrl}/sitemap.xml`;
}

// ============================================================================
// HTML Parsing
// ============================================================================

/**
 * Extract the title from HTML content
 *
 * @param html The HTML content
 * @returns The page title, or empty string if not found
 */
export function extractTitle(html: string): string {
  // Try to find <title> tag
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch) {
    return titleMatch[1].trim();
  }

  // Try to find <h1> tag
  const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1Match) {
    return h1Match[1].trim();
  }

  return '';
}

/**
 * Extract text content from HTML, removing tags
 *
 * @param html The HTML content
 * @returns Plain text content
 */
export function extractTextContent(html: string): string {
  // Remove script and style elements
  let text = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi, '');

  // Remove HTML tags
  text = text.replace(/<[^>]+>/g, ' ');

  // Decode HTML entities
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));

  // Normalize whitespace
  text = text.replace(/\s+/g, ' ').trim();

  return text;
}

/**
 * Convert HTML to a simple markdown representation
 * This is a basic conversion for documentation storage
 *
 * @param html The HTML content
 * @returns Markdown content
 */
export function htmlToMarkdown(html: string): string {
  let markdown = html;

  // Remove script and style elements
  markdown = markdown
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[^>]*>[\s\S]*?<\/noscript>/gi, '');

  // Convert headings
  markdown = markdown
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
    .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n##### $1\n')
    .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n###### $1\n');

  // Convert paragraphs
  markdown = markdown.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n');

  // Convert line breaks
  markdown = markdown.replace(/<br\s*\/?>/gi, '\n');

  // Convert bold and italic
  markdown = markdown
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*');

  // Convert code
  markdown = markdown
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n');

  // Convert links
  markdown = markdown.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');

  // Convert lists
  markdown = markdown
    .replace(/<ul[^>]*>/gi, '\n')
    .replace(/<\/ul>/gi, '\n')
    .replace(/<ol[^>]*>/gi, '\n')
    .replace(/<\/ol>/gi, '\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n');

  // Remove remaining HTML tags
  markdown = markdown.replace(/<[^>]+>/g, '');

  // Decode HTML entities
  markdown = markdown
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));

  // Normalize whitespace (but preserve intentional line breaks)
  markdown = markdown
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return markdown;
}

// ============================================================================
// File System Helpers
// ============================================================================

/**
 * Generate a safe filename from a URL
 *
 * @param url The URL to convert
 * @returns A safe filename
 */
export function urlToFilename(url: string): string {
  try {
    const parsed = new URL(url);
    let path = parsed.pathname;

    // Remove leading/trailing slashes
    path = path.replace(/^\/+|\/+$/g, '');

    // Replace slashes with underscores
    path = path.replace(/\//g, '_');

    // Remove or replace unsafe characters
    path = path.replace(/[^a-zA-Z0-9_.-]/g, '-');

    // Default to 'index' if empty
    if (!path) {
      path = 'index';
    }

    // Add .md extension
    if (!path.endsWith('.md')) {
      path = `${path}.md`;
    }

    return path;
  } catch {
    // Fallback for invalid URLs
    return 'page.md';
  }
}

// ============================================================================
// Doc Downloader Implementation
// ============================================================================

/**
 * Options for the DocDownloader
 */
export interface DocDownloaderOptions {
  /** Maximum number of concurrent downloads */
  concurrency?: number;
  /** Timeout for each request in milliseconds */
  timeout?: number;
  /** Custom fetch function (for testing) */
  fetchFn?: typeof fetch;
  /** Logger function for warnings */
  logger?: (message: string) => void;
}

/**
 * Default options for DocDownloader
 */
const DEFAULT_OPTIONS: Required<DocDownloaderOptions> = {
  concurrency: 5,
  timeout: 30000,
  fetchFn: fetch,
  logger: console.warn,
};

/**
 * Doc Downloader class
 * Handles fetching sitemaps, downloading pages, and storing documentation
 */
export class DocDownloader {
  private options: Required<DocDownloaderOptions>;

  constructor(options: DocDownloaderOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  /**
   * Fetch and parse sitemap.xml from a documentation URL
   *
   * @param docsUrl The base documentation URL
   * @returns Array of page URLs from the sitemap
   * @throws SitemapFetchError if the sitemap cannot be fetched
   * @throws SitemapParseError if the sitemap XML is invalid
   */
  async fetchSitemap(docsUrl: string): Promise<string[]> {
    const sitemapUrl = buildSitemapUrl(docsUrl);

    let response: Response;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.options.timeout);

      response = await this.options.fetchFn(sitemapUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Sopranos-CLI/1.0',
          'Accept': 'application/xml, text/xml, */*',
        },
      });

      clearTimeout(timeoutId);
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new SitemapFetchError(
          sitemapUrl,
          `Could not fetch sitemap from ${sitemapUrl}. Request timed out.`
        );
      }
      throw new SitemapFetchError(
        sitemapUrl,
        `Could not fetch sitemap from ${sitemapUrl}. Check the documentation URL.`
      );
    }

    if (!response.ok) {
      throw new SitemapFetchError(
        sitemapUrl,
        `Could not fetch sitemap from ${sitemapUrl}. Server returned ${response.status}.`,
        response.status
      );
    }

    const xml = await response.text();

    if (!xml.includes('<urlset') && !xml.includes('<sitemapindex')) {
      throw new SitemapParseError(
        'Invalid sitemap XML. The response does not appear to be a valid sitemap.'
      );
    }

    const urls = parseSitemapXml(xml);

    return urls;
  }

  /**
   * Download a single page and extract its content
   *
   * @param url The page URL to download
   * @returns The page content
   */
  async downloadPage(url: string): Promise<PageContent> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.options.timeout);

    try {
      const response = await this.options.fetchFn(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Sopranos-CLI/1.0',
          'Accept': 'text/html, */*',
        },
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const html = await response.text();
      const title = extractTitle(html);
      const content = extractTextContent(html);
      const markdown = htmlToMarkdown(html);

      return {
        url,
        title,
        content,
        markdown,
      };
    } catch (error) {
      clearTimeout(timeoutId);
      throw error;
    }
  }

  /**
   * Download all pages from a list of URLs with parallel fetching
   *
   * @param urls Array of page URLs to download
   * @param outputDir Directory to store downloaded pages
   * @returns Download result with success/failure counts
   */
  async downloadAll(urls: string[], outputDir: string): Promise<DownloadResult> {
    const result: DownloadResult = {
      success: 0,
      failed: 0,
      errors: [],
    };

    if (urls.length === 0) {
      return result;
    }

    // Ensure output directory exists
    await fs.mkdir(outputDir, { recursive: true });

    // Process URLs in batches for controlled concurrency
    const batches: string[][] = [];
    for (let i = 0; i < urls.length; i += this.options.concurrency) {
      batches.push(urls.slice(i, i + this.options.concurrency));
    }

    for (const batch of batches) {
      const promises = batch.map(async (url) => {
        try {
          const pageContent = await this.downloadPage(url);

          // Generate filename and save
          const filename = urlToFilename(url);
          const filepath = join(outputDir, filename);

          // Create markdown content with frontmatter
          const fileContent = [
            '---',
            `url: ${url}`,
            `title: ${pageContent.title}`,
            `downloaded_at: ${new Date().toISOString()}`,
            '---',
            '',
            pageContent.markdown,
          ].join('\n');

          await fs.writeFile(filepath, fileContent, 'utf-8');

          result.success++;
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          result.failed++;
          result.errors.push({
            url,
            error: errorMessage,
          });

          // Log warning but continue with remaining URLs (Requirement 3.6)
          this.options.logger(`Warning: Failed to download ${url}: ${errorMessage}`);
        }
      });

      await Promise.all(promises);
    }

    return result;
  }
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create a new DocDownloader instance
 *
 * @param options Optional configuration
 * @returns DocDownloader instance
 */
export function createDocDownloader(options?: DocDownloaderOptions): DocDownloader {
  return new DocDownloader(options);
}
