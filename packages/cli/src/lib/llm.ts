/**
 * Sopranos CLI - LLM Integration
 * Local LLM for generating answers from search results
 * 
 * Uses Ollama for local inference: https://ollama.ai
 */

import { execSync } from 'node:child_process';

// ============================================================================
// Types
// ============================================================================

export interface LlmOptions {
  model?: string;
  baseUrl?: string;
  timeout?: number;
}

export interface SearchContext {
  query: string;
  results: Array<{
    file: string;
    snippet: string;
    score: number;
    title?: string;
  }>;
}

// ============================================================================
// Error Classes
// ============================================================================

export class OllamaNotInstalledError extends Error {
  constructor() {
    super(
      'Ollama is not installed.\n' +
      'Install: brew install ollama\n' +
      'Then run: ollama serve\n' +
      'More info: https://ollama.ai'
    );
    this.name = 'OllamaNotInstalledError';
  }
}

export class OllamaNotRunningError extends Error {
  constructor() {
    super(
      'Ollama is not running.\n' +
      'Start it with: ollama serve\n' +
      'Or in background: brew services start ollama'
    );
    this.name = 'OllamaNotRunningError';
  }
}

export class ModelNotFoundError extends Error {
  constructor(model: string) {
    super(
      `Model "${model}" not found.\n` +
      `Pull it with: ollama pull ${model}\n` +
      'Recommended fast models: qwen2.5:0.5b, llama3.2:1b, phi3:mini'
    );
    this.name = 'ModelNotFoundError';
  }
}

// ============================================================================
// Ollama Client
// ============================================================================

const DEFAULT_MODEL = 'qwen2.5:0.5b';
const DEFAULT_BASE_URL = 'http://localhost:11434';
const DEFAULT_TIMEOUT = 60000;

/**
 * Check if Ollama is installed
 */
export function isOllamaInstalled(): boolean {
  try {
    execSync('which ollama', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if Ollama server is running
 */
export async function isOllamaRunning(baseUrl = DEFAULT_BASE_URL): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * List available models
 */
export async function listModels(baseUrl = DEFAULT_BASE_URL): Promise<string[]> {
  const response = await fetch(`${baseUrl}/api/tags`);
  if (!response.ok) {
    throw new OllamaNotRunningError();
  }
  const data = await response.json() as { models?: Array<{ name: string }> };
  return (data.models || []).map(m => m.name);
}

/**
 * Generate an answer using Ollama
 */
export async function generateAnswer(
  context: SearchContext,
  options: LlmOptions = {}
): Promise<string> {
  const model = options.model || DEFAULT_MODEL;
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const timeout = options.timeout || DEFAULT_TIMEOUT;

  // Check if Ollama is running
  const running = await isOllamaRunning(baseUrl);
  if (!running) {
    if (!isOllamaInstalled()) {
      throw new OllamaNotInstalledError();
    }
    throw new OllamaNotRunningError();
  }

  // Build the prompt with context
  const prompt = buildPrompt(context);

  // Call Ollama API
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      stream: false,
      options: {
        temperature: 0.3,
        num_predict: 500,
      },
    }),
    signal: AbortSignal.timeout(timeout),
  });

  if (!response.ok) {
    const text = await response.text();
    if (text.includes('model') && text.includes('not found')) {
      throw new ModelNotFoundError(model);
    }
    throw new Error(`Ollama error: ${text}`);
  }

  const data = await response.json() as { response?: string };
  return data.response?.trim() || 'No answer generated.';
}

/**
 * Build prompt from search context
 */
function buildPrompt(context: SearchContext): string {
  const { query, results } = context;
  
  // Take top 5 results for context
  const topResults = results.slice(0, 5);
  
  const docsContext = topResults
    .map((r, i) => {
      const title = r.title || r.file.split('/').pop() || 'Document';
      return `[${i + 1}] ${title}\n${r.snippet}`;
    })
    .join('\n\n');

  return `You are a helpful documentation assistant. Answer the user's question based ONLY on the provided documentation excerpts. Be concise and direct. If the documentation doesn't contain the answer, say so.

Documentation:
${docsContext}

Question: ${query}

Answer:`;
}
