/**
 * Sopranos CLI - Reply Command
 * Draft AI-assisted replies to support tickets
 *
 * Requirements:
 * - 7.1: WHEN a user runs `sopranos reply <id>`, THE CLI SHALL open OpenCode with the ticket context and relevant doc search results
 * - 7.3: WHEN a user runs `sopranos reply <id> --draft`, THE CLI SHALL save the generated draft to the server without sending
 * - 7.4: WHEN a draft is saved, THE Server SHALL store it as a message with role "draft" on the ticket
 */

import { Command } from 'commander';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConfigManager,
  ConfigNotFoundError,
  ConfigCorruptedError,
} from '../lib/config.js';
import {
  APIClient,
  APIError,
  AuthenticationError,
  NotFoundError,
  NetworkError,
} from '../lib/api.js';
import { buildReplyContext } from '../lib/context.js';

/**
 * Open OpenCode with the ticket context
 * Requirement 7.1: Open OpenCode with the ticket context and relevant doc search results
 *
 * @param ticketId The ticket ID to reply to
 * @param docsDir The path to the local docs directory for search
 */
async function openWithOpenCode(ticketId: string, docsDir: string): Promise<void> {
  const configManager = new ConfigManager();

  // Load configuration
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

  // Create API client
  const apiClient = new APIClient(config.server_url, config.api_key);

  // Fetch ticket with messages
  let ticket;
  try {
    ticket = await apiClient.getTicket(ticketId);
  } catch (error) {
    handleAPIError(error);
  }

  // Build reply context with doc search results
  console.log('Building reply context...');
  const replyContext = await buildReplyContext(ticket, {
    docsDir,
    maxDocResults: 5,
    includeDocSearch: true,
  });

  // Display any warnings from context building
  for (const warning of replyContext.warnings) {
    console.warn(`Warning: ${warning}`);
  }

  // Write context to a temporary file for OpenCode
  const tempDir = tmpdir();
  const contextFile = join(tempDir, `sopranos-reply-${ticketId}.md`);
  await fs.writeFile(contextFile, replyContext.context, 'utf-8');

  console.log(`Opening OpenCode with ticket context...`);
  console.log(`Context file: ${contextFile}`);

  // Spawn OpenCode with the context file
  // OpenCode is expected to be available in PATH as 'opencode'
  const opencode = spawn('opencode', [contextFile], {
    stdio: 'inherit',
    detached: false,
  });

  opencode.on('error', (error) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      console.error('OpenCode is not installed or not in PATH.');
      console.error('Please install OpenCode to use the reply command.');
      console.error(`\nYou can still view the context file at: ${contextFile}`);
      process.exit(1);
    }
    console.error(`Failed to launch OpenCode: ${error.message}`);
    process.exit(1);
  });

  opencode.on('close', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`OpenCode exited with code ${code}`);
      process.exit(code);
    }
  });
}

/**
 * Save a draft reply to the server
 * Requirement 7.3: Save the generated draft to the server without sending
 * Requirement 7.4: Store it as a message with role "draft" on the ticket
 *
 * @param ticketId The ticket ID to save the draft for
 * @param draftContent The draft content to save
 */
async function saveDraft(ticketId: string, draftContent: string): Promise<void> {
  const configManager = new ConfigManager();

  // Load configuration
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

  // Create API client
  const apiClient = new APIClient(config.server_url, config.api_key);

  // Verify ticket exists first
  try {
    await apiClient.getTicket(ticketId);
  } catch (error) {
    handleAPIError(error);
  }

  // Save draft message to server
  // Requirement 7.4: Store as message with role "draft"
  try {
    const message = await apiClient.createMessage(ticketId, {
      role: 'draft',
      content: draftContent,
    });

    console.log(`Draft saved successfully!`);
    console.log(`Message ID: ${message.id}`);
    console.log(`\nTo send this draft, run: sopranos send ${ticketId}`);
  } catch (error) {
    handleAPIError(error);
  }
}

/**
 * Interactive draft mode - prompts user for draft content
 * Used when --draft flag is provided without piped input
 *
 * @param ticketId The ticket ID to save the draft for
 * @param docsDir The path to the local docs directory for search
 */
async function interactiveDraftMode(ticketId: string, docsDir: string): Promise<void> {
  const configManager = new ConfigManager();

  // Load configuration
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

  // Create API client
  const apiClient = new APIClient(config.server_url, config.api_key);

  // Fetch ticket with messages
  let ticket;
  try {
    ticket = await apiClient.getTicket(ticketId);
  } catch (error) {
    handleAPIError(error);
  }

  // Build and display context for reference
  console.log('Building reply context...');
  const replyContext = await buildReplyContext(ticket, {
    docsDir,
    maxDocResults: 5,
    includeDocSearch: true,
  });

  // Display any warnings
  for (const warning of replyContext.warnings) {
    console.warn(`Warning: ${warning}`);
  }

  // Display ticket summary
  console.log('\n--- Ticket Summary ---');
  console.log(`ID: ${ticket.short_id}`);
  console.log(`Subject: ${ticket.subject}`);
  console.log(`Customer: ${ticket.customer_name || 'Unknown'} <${ticket.customer_email || 'unknown'}>`);
  console.log(`Messages: ${ticket.messages.length}`);
  console.log('----------------------\n');

  // Check if stdin has data (piped input)
  const hasStdinData = !process.stdin.isTTY;

  if (hasStdinData) {
    // Read draft content from stdin
    let draftContent = '';
    process.stdin.setEncoding('utf-8');

    for await (const chunk of process.stdin) {
      draftContent += chunk;
    }

    draftContent = draftContent.trim();

    if (!draftContent) {
      console.error('Error: No draft content provided via stdin.');
      console.error('Usage: echo "Your draft reply" | sopranos reply <id> --draft');
      process.exit(1);
    }

    await saveDraft(ticketId, draftContent);
  } else {
    // No piped input - show instructions
    console.log('To save a draft, pipe the content to this command:');
    console.log(`  echo "Your draft reply" | sopranos reply ${ticketId} --draft`);
    console.log('\nOr use OpenCode to draft a reply:');
    console.log(`  sopranos reply ${ticketId}`);
    process.exit(0);
  }
}

/**
 * Handle API errors and display appropriate messages
 */
function handleAPIError(error: unknown): never {
  if (error instanceof NetworkError) {
    console.error('Cannot connect to server. Check your internet connection.');
    process.exit(1);
  }

  if (error instanceof AuthenticationError) {
    console.error('Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure.');
    process.exit(1);
  }

  if (error instanceof NotFoundError) {
    console.error('Ticket not found. It may have been deleted.');
    process.exit(1);
  }

  if (error instanceof APIError) {
    console.error(`Server error: ${error.message}`);
    process.exit(1);
  }

  // Unknown error
  console.error(`Unexpected error: ${(error as Error).message}`);
  process.exit(1);
}

/**
 * Create the reply command
 */
export function createReplyCommand(): Command {
  const command = new Command('reply')
    .description('Draft AI-assisted replies to support tickets')
    .argument('<id>', 'Ticket ID to reply to')
    .option('--draft', 'Save draft to server (reads from stdin)')
    .action(async (id: string, options: { draft?: boolean }) => {
      const configManager = new ConfigManager();

      // Load config to get docs path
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

      const docsDir = config.docs.local_path;

      if (options.draft) {
        // Requirement 7.3: Save draft to server
        await interactiveDraftMode(id, docsDir);
      } else {
        // Requirement 7.1: Open OpenCode with context
        await openWithOpenCode(id, docsDir);
      }
    });

  return command;
}
