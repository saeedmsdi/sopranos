/**
 * Sopranos CLI - QMD MCP Client
 * Communicates with qmd via Model Context Protocol (MCP)
 * 
 * qmd exposes these MCP tools:
 * - qmd_search: Fast BM25 keyword search
 * - qmd_vsearch: Semantic vector search
 * - qmd_query: Hybrid search with reranking (best quality)
 * - qmd_get: Retrieve document by path or docid
 * - qmd_multi_get: Retrieve multiple documents
 * - qmd_status: Index health and collection info
 */

import { spawn, ChildProcess, execSync } from 'node:child_process';
import { EventEmitter } from 'node:events';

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

export interface McpRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface QmdSearchResult {
  path: string;
  docid: string;
  title: string;
  snippet: string;
  score: number;
  context?: string;
}

export interface QmdStatusResult {
  collections: Array<{
    name: string;
    path: string;
    fileCount: number;
  }>;
  totalDocuments: number;
  indexSize: string;
}

// ============================================================================
// MCP Client
// ============================================================================

export class QmdMcpClient extends EventEmitter {
  private process: ChildProcess | null = null;
  private requestId = 0;
  private pendingRequests = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }>();
  private buffer = '';
  private initialized = false;

  /**
   * Start the qmd MCP server process
   */
  async connect(): Promise<void> {
    if (this.process) {
      return;
    }

    return new Promise((resolve, reject) => {
      const qmdPath = findQmdPath();
      this.process = spawn(qmdPath, ['mcp'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      this.process.on('error', (err) => {
        reject(new Error(`Failed to start qmd MCP server: ${err.message}`));
      });

      this.process.stdout?.on('data', (data) => {
        this.handleData(data.toString());
      });

      this.process.stderr?.on('data', (data) => {
        console.error('[qmd stderr]', data.toString());
      });

      this.process.on('close', (code) => {
        this.process = null;
        this.initialized = false;
        // Only emit error if unexpected exit (not from disconnect)
        if (code !== 0 && code !== 143 && code !== null) {
          this.emit('error', new Error(`qmd MCP server exited with code ${code}`));
        }
      });

      // Initialize MCP connection
      this.initialize().then(() => {
        this.initialized = true;
        resolve();
      }).catch(reject);
    });
  }


  /**
   * Initialize MCP connection
   */
  private async initialize(): Promise<void> {
    await this.sendRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: {
        name: 'sopranos-cli',
        version: '0.1.0',
      },
    });

    await this.sendNotification('notifications/initialized', {});
  }

  /**
   * Handle incoming data from qmd
   */
  private handleData(data: string): void {
    this.buffer += data;
    
    // Process complete JSON-RPC messages
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      
      try {
        const message = JSON.parse(line) as McpResponse;
        const pending = this.pendingRequests.get(message.id);
        
        if (pending) {
          this.pendingRequests.delete(message.id);
          
          if (message.error) {
            pending.reject(new Error(message.error.message));
          } else {
            pending.resolve(message.result);
          }
        }
      } catch {
        // Ignore parse errors for incomplete messages
      }
    }
  }

  /**
   * Send a JSON-RPC request
   */
  private sendRequest(method: string, params?: Record<string, unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.process?.stdin) {
        reject(new Error('MCP connection not established'));
        return;
      }

      const id = ++this.requestId;
      const request: McpRequest = {
        jsonrpc: '2.0',
        id,
        method,
        params,
      };

      this.pendingRequests.set(id, { resolve, reject });
      this.process.stdin.write(JSON.stringify(request) + '\n');

      // Timeout after 60 seconds (unref to not block process exit)
      const timeout = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Request ${method} timed out`));
        }
      }, 60000);
      timeout.unref();
    });
  }

  /**
   * Send a JSON-RPC notification (no response expected)
   */
  private sendNotification(method: string, params?: Record<string, unknown>): void {
    if (!this.process?.stdin) return;

    const notification = {
      jsonrpc: '2.0',
      method,
      params,
    };

    this.process.stdin.write(JSON.stringify(notification) + '\n');
  }

  /**
   * Call an MCP tool
   */
  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const result = await this.sendRequest('tools/call', {
      name,
      arguments: args,
    });
    return result;
  }

  /**
   * Disconnect from qmd MCP server
   */
  disconnect(): void {
    if (this.process) {
      // Remove error listener to prevent unhandled error on kill
      this.removeAllListeners('error');
      // Clear all pending requests
      this.pendingRequests.clear();
      // Kill the process with SIGKILL to ensure it terminates
      this.process.kill('SIGKILL');
      this.process = null;
      this.initialized = false;
    }
  }


  // ============================================================================
  // High-level API methods
  // ============================================================================

  /**
   * Search docs using hybrid search (best quality)
   */
  async query(searchQuery: string, options?: {
    collection?: string;
    limit?: number;
    minScore?: number;
  }): Promise<QmdSearchResult[]> {
    const result = await this.callTool('qmd_query', {
      query: searchQuery,
      collection: options?.collection,
      n: options?.limit || 10,
      min_score: options?.minScore || 0,
    }) as { content: Array<{ text: string }> };

    return this.parseSearchResults(result);
  }

  /**
   * Fast keyword search using BM25
   */
  async search(searchQuery: string, options?: {
    collection?: string;
    limit?: number;
  }): Promise<QmdSearchResult[]> {
    const result = await this.callTool('qmd_search', {
      query: searchQuery,
      collection: options?.collection,
      n: options?.limit || 10,
    }) as { content: Array<{ text: string }> };

    return this.parseSearchResults(result);
  }

  /**
   * Semantic vector search
   */
  async vsearch(searchQuery: string, options?: {
    collection?: string;
    limit?: number;
  }): Promise<QmdSearchResult[]> {
    const result = await this.callTool('qmd_vsearch', {
      query: searchQuery,
      collection: options?.collection,
      n: options?.limit || 10,
    }) as { content: Array<{ text: string }> };

    return this.parseSearchResults(result);
  }

  /**
   * Get index status and collection info
   */
  async status(): Promise<QmdStatusResult> {
    const result = await this.callTool('qmd_status', {}) as { content: Array<{ text: string }> };
    
    // Parse status output
    const text = result.content?.[0]?.text || '';
    // Return basic structure - actual parsing depends on qmd output format
    return {
      collections: [],
      totalDocuments: 0,
      indexSize: 'unknown',
    };
  }

  /**
   * Get a document by path or docid
   */
  async getDocument(pathOrDocid: string): Promise<string> {
    const result = await this.callTool('qmd_get', {
      path: pathOrDocid,
    }) as { content: Array<{ text: string }> };

    return result.content?.[0]?.text || '';
  }

  /**
   * Parse search results from MCP response
   */
  private parseSearchResults(result: { content: Array<{ text: string }> }): QmdSearchResult[] {
    const text = result.content?.[0]?.text || '';
    
    // Try to parse as JSON first
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map(item => ({
          path: item.path || item.file || '',
          docid: item.docid || '',
          title: item.title || '',
          snippet: item.snippet || item.content || '',
          score: item.score || 0,
          context: item.context,
        }));
      }
    } catch {
      // Not JSON, parse as text output
    }

    // Parse text format (path:line #docid\nTitle: ...\nScore: ...)
    const results: QmdSearchResult[] = [];
    const blocks = text.split(/\n\n+/);
    
    for (const block of blocks) {
      const lines = block.trim().split('\n');
      if (lines.length === 0) continue;

      const headerMatch = lines[0].match(/^(.+?):?\d*\s+(#\w+)?/);
      const scoreMatch = block.match(/Score:\s*(\d+)%/);
      
      results.push({
        path: headerMatch?.[1] || lines[0],
        docid: headerMatch?.[2] || '',
        title: lines.find(l => l.startsWith('Title:'))?.replace('Title:', '').trim() || '',
        snippet: lines.slice(1).filter(l => !l.startsWith('Title:') && !l.startsWith('Score:') && !l.startsWith('Context:')).join('\n'),
        score: scoreMatch ? parseInt(scoreMatch[1]) / 100 : 0,
        context: lines.find(l => l.startsWith('Context:'))?.replace('Context:', '').trim(),
      });
    }

    return results;
  }
}

// ============================================================================
// Singleton instance
// ============================================================================

let mcpClient: QmdMcpClient | null = null;

/**
 * Get or create the qmd MCP client
 */
export async function getQmdMcpClient(): Promise<QmdMcpClient> {
  if (!mcpClient) {
    mcpClient = new QmdMcpClient();
    await mcpClient.connect();
  }
  return mcpClient;
}

/**
 * Disconnect the qmd MCP client
 */
export function disconnectQmdMcp(): void {
  if (mcpClient) {
    mcpClient.disconnect();
    mcpClient = null;
  }
}
