/**
 * Sopranos CLI - QMD Integration
 * Handles local RAG-based documentation indexing and search using qmd
 * 
 * qmd is a local search engine: https://github.com/tobi/qmd
 * Communication happens via MCP (Model Context Protocol)
 *
 * Requirements:
 * - 3.5: WHEN all pages are downloaded, THE CLI SHALL invoke qmd to index the documentation directory
 * - 6.1: WHEN a user runs `sopranos search "query"`, THE CLI SHALL invoke qmd with the query against the local docs index
 * - 6.3: IF qmd is not installed, THEN THE CLI SHALL prompt to install it
 * - 6.4: IF no docs are indexed, THEN THE CLI SHALL prompt the user to run `sopranos docs sync` first
 */

import { spawn, execSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { ensureQmdInstalled, isQmdInstalled } from './qmd-setup.js';
import { disconnectQmdMcp } from './qmd-mcp.js';

// ============================================================================
// Helper to find qmd executable
// ============================================================================

/**
 * Find the qmd executable path
 */
function findQmdPath(): string {
  const home = process.env.HOME || '';
  const paths = [
    'qmd',
    `${home}/.bun/bin/qmd`,
    '/usr/local/bin/qmd',
    '/opt/homebrew/bin/qmd',
    `${home}/.local/bin/qmd`,
  ];

  for (const path of paths) {
    try {
      // Use 'status' instead of '--version' since qmd returns non-zero for --version
      execSync(`${path} status`, { stdio: 'ignore' });
      return path;
    } catch {
      continue;
    }
  }
  return 'qmd'; // fallback to PATH
}

// ============================================================================
// Types
// ============================================================================

/**
 * Search result from qmd
 */
export interface SearchResult {
  file: string;
  snippet: string;
  score: number;
  title?: string;
  docid?: string;
}

/**
 * Options for the QmdClient
 */
export interface QmdClientOptions {
  /** Timeout for qmd commands in milliseconds */
  timeout?: number;
  /** Logger function for debug output */
  logger?: (message: string) => void;
  /** Collection name for this project's docs */
  collectionName?: string;
}

// ============================================================================
// Error Classes
// ============================================================================

/**
 * Error thrown when qmd is not installed
 */
export class QmdNotInstalledError extends Error {
  constructor() {
    super(
      'qmd is not installed.\n' +
      'qmd is a local search engine for markdown docs.\n' +
      'Install: bun install -g github:tobi/qmd\n' +
      'More info: https://github.com/tobi/qmd'
    );
    this.name = 'QmdNotInstalledError';
  }
}

/**
 * Error thrown when no docs are indexed
 */
export class NoDocsIndexedError extends Error {
  constructor() {
    super(
      'No documentation indexed. Run `sopranos docs sync` first to download and index your documentation.'
    );
    this.name = 'NoDocsIndexedError';
  }
}

/**
 * Error thrown when qmd command fails
 */
export class QmdCommandError extends Error {
  public readonly exitCode: number | null;
  public readonly stderr: string;

  constructor(message: string, exitCode: number | null, stderr: string) {
    super(message);
    this.name = 'QmdCommandError';
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}


// ============================================================================
// QMD Client Implementation
// ============================================================================

/**
 * Default options for QmdClient
 */
const DEFAULT_OPTIONS: Required<QmdClientOptions> = {
  timeout: 60000,
  logger: () => {},
  collectionName: 'sopranos-docs',
};

/**
 * QMD Client class
 * Handles interaction with qmd for documentation indexing and search
 */
export class QmdClient {
  private options: Required<QmdClientOptions>;

  constructor(options: QmdClientOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  /**
   * Check if qmd is installed and available
   */
  async isInstalled(): Promise<boolean> {
    return isQmdInstalled();
  }

  /**
   * Ensure qmd is installed, prompting user if needed
   */
  async ensureInstalled(): Promise<boolean> {
    return ensureQmdInstalled();
  }

  /**
   * Add a collection to qmd index (used during docs sync)
   * Uses CLI directly since collection management isn't in MCP
   */
  async addCollection(docsDir: string, name?: string): Promise<void> {
    const installed = await this.isInstalled();
    if (!installed) {
      throw new QmdNotInstalledError();
    }

    // Check if docs directory exists
    try {
      const stats = await fs.stat(docsDir);
      if (!stats.isDirectory()) {
        throw new QmdCommandError(
          `Documentation path is not a directory: ${docsDir}`,
          null,
          ''
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NoDocsIndexedError();
      }
      throw error;
    }

    const collectionName = name || this.options.collectionName;
    this.options.logger(`Adding collection ${collectionName} from ${docsDir}...`);

    return new Promise((resolve, reject) => {
      const qmdPath = findQmdPath();
      const proc = spawn(qmdPath, ['collection', 'add', docsDir, '--name', collectionName], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: this.options.timeout,
      });

      let stderr = '';
      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('error', (err) => {
        reject(new QmdCommandError(`Failed to add collection: ${err.message}`, null, stderr));
      });

      proc.on('close', (code) => {
        if (code === 0) {
          this.options.logger(`Collection ${collectionName} added successfully`);
          resolve();
        } else {
          reject(new QmdCommandError(`qmd collection add failed with code ${code}`, code, stderr));
        }
      });
    });
  }

  /**
   * Generate embeddings for semantic search
   */
  async embed(): Promise<void> {
    const installed = await this.isInstalled();
    if (!installed) {
      throw new QmdNotInstalledError();
    }

    this.options.logger('Generating embeddings...');

    return new Promise((resolve, reject) => {
      const qmdPath = findQmdPath();
      const proc = spawn(qmdPath, ['embed'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 300000, // 5 minutes for embedding
      });

      let stderr = '';
      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('error', (err) => {
        reject(new QmdCommandError(`Failed to generate embeddings: ${err.message}`, null, stderr));
      });

      proc.on('close', (code) => {
        if (code === 0) {
          this.options.logger('Embeddings generated successfully');
          resolve();
        } else {
          reject(new QmdCommandError(`qmd embed failed with code ${code}`, code, stderr));
        }
      });
    });
  }


  /**
   * Index documentation directory with qmd
   * This adds the collection and generates embeddings
   */
  async index(docsDir: string): Promise<void> {
    await this.addCollection(docsDir);
    await this.embed();
  }

  /**
   * Search indexed documentation using BM25 search
   * Uses CLI directly for fast results without model downloads
   */
  async search(query: string, docsDir?: string): Promise<SearchResult[]> {
    const installed = await this.isInstalled();
    if (!installed) {
      throw new QmdNotInstalledError();
    }

    // If docsDir provided, verify it exists
    if (docsDir) {
      try {
        const stats = await fs.stat(docsDir);
        if (!stats.isDirectory()) {
          throw new NoDocsIndexedError();
        }
        const files = await fs.readdir(docsDir);
        if (files.length === 0) {
          throw new NoDocsIndexedError();
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new NoDocsIndexedError();
        }
        if (error instanceof NoDocsIndexedError) {
          throw error;
        }
        throw error;
      }
    }

    this.options.logger(`Searching for: ${query}`);

    // Use CLI search directly (fast BM25, no model downloads needed)
    return this.searchViaCli(query);
  }

  /**
   * Search using CLI directly (BM25 search)
   */
  private async searchViaCli(query: string): Promise<SearchResult[]> {
    return new Promise((resolve, reject) => {
      const qmdPath = findQmdPath();
      const proc = spawn(qmdPath, ['search', query, '--json', '-n', '10'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: this.options.timeout,
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('error', (err) => {
        reject(new QmdCommandError(`Failed to search: ${err.message}`, null, stderr));
      });

      proc.on('close', (code) => {
        if (code === 0) {
          try {
            const parsed = JSON.parse(stdout);
            const results = Array.isArray(parsed) ? parsed : [];
            resolve(results.map(r => ({
              file: r.path || r.file || '',
              snippet: r.snippet || r.content || '',
              score: r.score || 0,
              title: r.title,
              docid: r.docid,
            })));
          } catch {
            resolve([]);
          }
        } else {
          if (stderr.includes('no collection') || stderr.includes('not indexed')) {
            reject(new NoDocsIndexedError());
          } else {
            reject(new QmdCommandError(`qmd query failed with code ${code}`, code, stderr));
          }
        }
      });
    });
  }
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create a new QmdClient instance
 */
export function createQmdClient(options?: QmdClientOptions): QmdClient {
  return new QmdClient(options);
}

let defaultQmdClient: QmdClient | null = null;

/**
 * Get the default QmdClient instance
 */
export function getQmdClient(): QmdClient {
  if (!defaultQmdClient) {
    defaultQmdClient = new QmdClient();
  }
  return defaultQmdClient;
}

/**
 * Cleanup - disconnect MCP client
 */
export function cleanup(): void {
  disconnectQmdMcp();
}
