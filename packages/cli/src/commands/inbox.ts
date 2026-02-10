/**
 * Sopranos CLI - Inbox Command
 * View and manage support tickets from the command line
 *
 * Requirements:
 * - 5.1: WHEN a user runs `sopranos inbox`, THE CLI SHALL fetch and display a list of tickets from the server
 * - 5.3: WHEN a user runs `sopranos inbox <id>`, THE CLI SHALL fetch and display the full ticket thread with all messages
 * - 5.5: IF the API request fails, THEN THE CLI SHALL display an error message with the failure reason
 * - 5.6: IF no tickets exist, THEN THE CLI SHALL display a message indicating the inbox is empty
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
  NotFoundError,
  NetworkError,
} from '../lib/api.js';
import {
  formatTicketList,
  formatTicketThread,
} from '../lib/formatters.js';

/**
 * List all tickets in the inbox
 * Requirement 5.1: Fetch and display a list of tickets from the server
 * Requirement 5.6: Display a message if no tickets exist
 */
async function listTickets(options: { status?: string }): Promise<void> {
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

  // Fetch tickets from server
  try {
    const statusFilter = options.status as 'open' | 'closed' | 'pending' | 'all' | undefined;
    const tickets = await apiClient.listTickets(
      statusFilter ? { status: statusFilter } : undefined
    );

    // Requirement 5.6: Display message if inbox is empty
    if (tickets.length === 0) {
      console.log('Your inbox is empty. No tickets found.');
      return;
    }

    // Format and display ticket list
    const output = formatTicketList(tickets);
    console.log(output);
  } catch (error) {
    // Requirement 5.5: Display error message with failure reason
    handleAPIError(error);
  }
}

/**
 * Show a specific ticket thread
 * Requirement 5.3: Fetch and display the full ticket thread with all messages
 */
async function showTicket(ticketId: string): Promise<void> {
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

  // Fetch ticket with messages from server
  try {
    const ticket = await apiClient.getTicket(ticketId);

    // Format and display ticket thread
    const output = formatTicketThread(ticket);
    console.log(output);
  } catch (error) {
    // Requirement 5.5: Display error message with failure reason
    handleAPIError(error);
  }
}

/**
 * Handle API errors and display appropriate messages
 * Requirement 5.5: Display an error message with the failure reason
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
 * Create the inbox command
 */
export function createInboxCommand(): Command {
  const command = new Command('inbox')
    .description('View and manage support tickets')
    .argument('[id]', 'Ticket ID to view (optional)')
    .option('-s, --status <status>', 'Filter by status (open, closed, pending, all)')
    .action(async (id: string | undefined, options: { status?: string }) => {
      if (id) {
        // Show specific ticket thread
        await showTicket(id);
      } else {
        // List all tickets
        await listTickets(options);
      }
    });

  return command;
}
