/**
 * Sopranos CLI - Search Command
 * Search local documentation using qmd
 *
 * Requirements:
 * - 6.1: WHEN a user runs `sopranos search "query"`, THE CLI SHALL invoke qmd with the query against the local docs index
 * - 6.2: THE Search_Results SHALL display relevant documentation snippets with source file paths
 * - 6.3: IF qmd is not installed, THEN THE CLI SHALL prompt to install it
 * - 6.4: IF no docs are indexed, THEN THE CLI SHALL prompt the user to run `sopranos docs sync` first
 */

import { Command } from 'commander';
import {
  ConfigManager,
  ConfigNotFoundError,
  ConfigCorruptedError,
} from '../lib/config.js';
import {
  QmdClient,
  QmdNotInstalledError,
  NoDocsIndexedError,
  QmdCommandError,
} from '../lib/qmd.js';
import { ensureQmdInstalled } from '../lib/qmd-setup.js';
import { formatSearchResults } from '../lib/formatters.js';
import {
  generateAnswer,
  OllamaNotInstalledError,
  OllamaNotRunningError,
  ModelNotFoundError,
} from '../lib/llm.js';

interface SearchOptions {
  answer?: boolean;
  model?: string;
}

/**
 * Run a search query against the local documentation index
 */
async function runSearch(query: string, options: SearchOptions = {}): Promise<void> {
  const configManager = new ConfigManager();

  // Load configuration to get docs path
  let config;
  try {
    config = await configManager.load();
  } catch (error) {
    if (error instanceof ConfigNotFoundError) {
      console.error('No project configured. Run `sopranos init` to get started.');
      process.exit(1);
    }
    if (error instanceof ConfigCorruptedError) {
      console.error('Config file is corrupted. Run `sopranos init` to reconfigure.');
      process.exit(1);
    }
    throw error;
  }

  const docsPath = config.docs.local_path;

  // Ensure qmd is installed (prompt to install if not)
  const qmdInstalled = await ensureQmdInstalled();
  if (!qmdInstalled) {
    console.error('qmd is required for search. Please install it to use this feature.');
    process.exit(1);
  }

  const qmdClient = new QmdClient();

  // Run search with qmd
  try {
    const results = await qmdClient.search(query, docsPath);
    
    // If --answer flag, generate LLM answer
    if (options.answer) {
      console.log('Searching documentation...\n');
      
      if (results.length === 0) {
        console.log('No relevant documentation found for your question.');
      } else {
        try {
          const answer = await generateAnswer(
            { query, results },
            { model: options.model }
          );
          console.log(answer);
          console.log('\n---');
          console.log(`Based on ${results.length} document(s)`);
        } catch (error) {
          if (error instanceof OllamaNotInstalledError) {
            console.error('\n' + error.message);
            process.exit(1);
          }
          if (error instanceof OllamaNotRunningError) {
            console.error('\n' + error.message);
            process.exit(1);
          }
          if (error instanceof ModelNotFoundError) {
            console.error('\n' + error.message);
            process.exit(1);
          }
          throw error;
        }
      }
    } else {
      // Default: show raw search results
      const output = formatSearchResults(results);
      console.log(output);
    }
    
    // Cleanup MCP connection
    const { cleanup } = await import('../lib/qmd.js');
    cleanup();
  } catch (error) {
    // Cleanup on error too
    try {
      const { cleanup } = await import('../lib/qmd.js');
      cleanup();
    } catch {
      // Ignore cleanup errors
    }
    
    if (error instanceof QmdNotInstalledError) {
      console.error('qmd is not installed.');
      console.error('Install it with: bun install -g github:tobi/qmd');
      console.error('More info: https://github.com/tobi/qmd');
      process.exit(1);
    }

    if (error instanceof NoDocsIndexedError) {
      console.error('No documentation indexed. Run `sopranos docs sync` first to download and index your documentation.');
      process.exit(1);
    }

    if (error instanceof QmdCommandError) {
      console.error(`Search failed: ${error.message}`);
      if (error.stderr) {
        console.error(`Details: ${error.stderr}`);
      }
      process.exit(1);
    }

    console.error(`Unexpected error: ${(error as Error).message}`);
    process.exit(1);
  }
}

/**
 * Create the search command
 */
export function createSearchCommand(): Command {
  const command = new Command('search')
    .description('Search local documentation')
    .argument('<query>', 'Search query')
    .option('-a, --answer', 'Generate an AI answer from search results (requires Ollama)')
    .option('-m, --model <model>', 'Ollama model to use (default: qwen2.5:0.5b)')
    .action(async (query: string, opts: SearchOptions) => {
      await runSearch(query, opts);
    });

  return command;
}
