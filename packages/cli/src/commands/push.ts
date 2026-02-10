/**
 * Sopranos CLI - Push Command
 * Push local message changes to the server
 *
 * Requirements:
 * - 8.4: WHEN a user runs `sopranos push`, THE CLI SHALL send all unsynced local messages to the server
 * - 8.5: THE Push_Operation SHALL only send messages where synced = false
 * - 8.7: AFTER a successful push, THE CLI SHALL mark pushed messages as synced in the local cache
 * - 8.8: IF a sync conflict occurs, THE CLI SHALL preserve both versions and notify the user
 */

import { Command } from 'commander';
import {
  ConfigManager,
  ConfigNotFoundError,
  ConfigCorruptedError,
} from '../lib/config.js';
import {
  APIClient,
  APIError,
  AuthenticationError,
  NetworkError,
  type SyncConflict,
} from '../lib/api.js';
import { LocalCache } from '../lib/cache.js';

/**
 * Execute the push operation
 * Requirement 8.4: Send all unsynced local messages to the server
 * Requirement 8.5: Only send messages where synced = false
 * Requirement 8.7: Mark pushed messages as synced
 * Requirement 8.8: Handle sync conflicts
 */
async function executePush(): Promise<void> {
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

  // Initialize local cache
  const cache = new LocalCache();
  try {
    await cache.init();
  } catch (error) {
    console.error(`Failed to initialize local cache: ${(error as Error).message}`);
    process.exit(1);
  }

  // Create API client
  const apiClient = new APIClient(config.server_url, config.api_key);

  try {
    // Get pending (unsynced) messages from local cache
    // Requirement 8.5: Only send messages where synced = false
    const pendingMessages = await cache.getPendingMessages();

    if (pendingMessages.length === 0) {
      console.log('Nothing to push. All messages are synced.');
      return;
    }

    console.log(`Pushing ${pendingMessages.length} message(s) to server...`);

    // Push messages to server
    const response = await apiClient.push({
      messages: pendingMessages.map(msg => ({
        id: msg.id,
        ticket_id: msg.ticket_id,
        role: msg.role,
        content: msg.content,
        content_html: msg.content_html ?? undefined,
        sender_email: msg.sender_email ?? undefined,
        sender_name: msg.sender_name ?? undefined,
        metadata: msg.metadata,
      })),
    });

    // Requirement 8.7: Mark pushed messages as synced
    // Only mark messages that were successfully synced (not in conflicts)
    const conflictMessageIds = new Set(response.conflicts.map(c => c.message_id));
    for (const msg of pendingMessages) {
      if (!conflictMessageIds.has(msg.id)) {
        await cache.markMessageSynced(msg.id);
      }
    }

    // Display summary
    displayPushSummary(response.synced_count, response.conflicts);

  } catch (error) {
    handleAPIError(error);
  } finally {
    cache.close();
  }
}

/**
 * Display a summary of the push operation
 * Requirement 8.8: Notify user of sync conflicts
 */
function displayPushSummary(syncedCount: number, conflicts: SyncConflict[]): void {
  if (syncedCount > 0) {
    const messageWord = syncedCount === 1 ? 'message' : 'messages';
    console.log(`Successfully pushed ${syncedCount} ${messageWord}.`);
  }

  // Requirement 8.8: Notify user of conflicts
  if (conflicts.length > 0) {
    console.log('');
    console.log(`⚠️  ${conflicts.length} conflict(s) detected:`);
    console.log('');

    for (const conflict of conflicts) {
      console.log(`  Message ID: ${conflict.message_id}`);
      console.log(`  Local content: "${truncate(conflict.local_version.content, 50)}"`);
      console.log(`  Server content: "${truncate(conflict.server_version.content, 50)}"`);
      console.log(`  Resolution: ${conflict.resolution}`);
      console.log('');
    }

    console.log('Conflicts have been preserved. Use `sopranos pull` to fetch the latest server state.');
  }

  if (syncedCount === 0 && conflicts.length === 0) {
    console.log('No messages were pushed.');
  }
}

/**
 * Truncate a string to a maximum length
 */
function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) {
    return str;
  }
  return str.slice(0, maxLength - 3) + '...';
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

  if (error instanceof APIError) {
    console.error(`Server error: ${error.message}`);
    process.exit(1);
  }

  // Unknown error
  console.error(`Unexpected error: ${(error as Error).message}`);
  process.exit(1);
}

/**
 * Create the push command
 */
export function createPushCommand(): Command {
  const command = new Command('push')
    .description('Push local message changes to the server')
    .action(async () => {
      await executePush();
    });

  return command;
}
