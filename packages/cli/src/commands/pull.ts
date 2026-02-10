/**
 * Sopranos CLI - Pull Command
 * Fetch tickets from server and store in local cache for offline access
 *
 * Requirements:
 * - 8.1: WHEN a user runs `sopranos pull`, THE CLI SHALL fetch tickets from the server since the last sync timestamp
 * - 8.2: THE Pull_Operation SHALL store fetched tickets in the local SQLite cache at ~/.sopranos/local.db
 * - 8.6: AFTER a successful pull, THE CLI SHALL display a summary of new and updated tickets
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
} from '../lib/api.js';
import { LocalCache } from '../lib/cache.js';

/**
 * Execute the pull operation
 * Requirement 8.1: Fetch tickets from server since last sync timestamp
 * Requirement 8.2: Store fetched tickets in local cache
 * Requirement 8.6: Display summary of new and updated tickets
 */
async function executePull(options: { all?: boolean }): Promise<void> {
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
    // Get last sync timestamp (unless --all flag is set)
    let since: string | undefined;
    if (!options.all) {
      since = (await cache.getLastSyncTimestamp()) ?? undefined;
    }

    // Fetch tickets from server
    console.log(since ? `Pulling tickets updated since ${since}...` : 'Pulling all tickets...');
    const response = await apiClient.pull(since);

    // Store tickets in local cache
    if (response.tickets.length > 0) {
      await cache.upsertTickets(response.tickets);
    }

    // Update last sync timestamp
    await cache.setLastSyncTimestamp(response.sync_timestamp);

    // Display summary
    displayPullSummary(response.tickets.length, since);

  } catch (error) {
    handleAPIError(error);
  } finally {
    cache.close();
  }
}

/**
 * Display a summary of the pull operation
 * Requirement 8.6: Display summary of new and updated tickets
 */
function displayPullSummary(ticketCount: number, since?: string): void {
  if (ticketCount === 0) {
    if (since) {
      console.log('Already up to date. No new or updated tickets.');
    } else {
      console.log('No tickets found on server.');
    }
    return;
  }

  const ticketWord = ticketCount === 1 ? 'ticket' : 'tickets';
  if (since) {
    console.log(`Pulled ${ticketCount} updated ${ticketWord}.`);
  } else {
    console.log(`Pulled ${ticketCount} ${ticketWord}.`);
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

  if (error instanceof APIError) {
    console.error(`Server error: ${error.message}`);
    process.exit(1);
  }

  // Unknown error
  console.error(`Unexpected error: ${(error as Error).message}`);
  process.exit(1);
}

/**
 * Create the pull command
 */
export function createPullCommand(): Command {
  const command = new Command('pull')
    .description('Fetch tickets from server and store locally for offline access')
    .option('-a, --all', 'Pull all tickets (ignore last sync timestamp)')
    .action(async (options: { all?: boolean }) => {
      await executePull(options);
    });

  return command;
}
