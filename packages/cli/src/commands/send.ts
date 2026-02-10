/**
 * Sopranos CLI - Send Command
 * Send drafted replies to customers via emailr.dev
 *
 * Requirements:
 * - 7.5: WHEN a user runs `sopranos send <id>`, THE CLI SHALL send the latest draft via emailr.dev
 * - 7.6: WHEN sending an email, THE Server SHALL update the draft message role to "agent" and record the sent timestamp
 * - 7.7: IF no draft exists for the ticket, THEN THE CLI SHALL display an error prompting the user to create a draft first
 * - 7.8: IF the email send fails, THEN THE CLI SHALL display the error and the draft SHALL remain unsent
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
  TicketWithMessages,
} from '../lib/api.js';

/**
 * Check if a ticket has a draft message
 * 
 * @param ticket The ticket to check
 * @returns The latest draft message, or null if none exists
 */
function getLatestDraft(ticket: TicketWithMessages): { id: string; content: string } | null {
  // Find all draft messages and get the latest one (by created_at)
  const drafts = ticket.messages
    .filter((msg) => msg.role === 'draft')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  if (drafts.length === 0) {
    return null;
  }

  return {
    id: drafts[0].id,
    content: drafts[0].content,
  };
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
 * Send the latest draft for a ticket
 * 
 * Requirements:
 * - 7.5: Send the latest draft via emailr.dev
 * - 7.6: Server updates draft role to "agent" and records sent timestamp
 * - 7.7: Display error if no draft exists
 * - 7.8: Display error if send fails, draft remains unsent
 *
 * @param ticketId The ticket ID to send the draft for
 */
async function sendDraft(ticketId: string): Promise<void> {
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

  // Fetch ticket with messages to check for draft
  let ticket: TicketWithMessages;
  try {
    ticket = await apiClient.getTicket(ticketId);
  } catch (error) {
    handleAPIError(error);
  }

  // Requirement 7.7: Check if a draft exists
  const draft = getLatestDraft(ticket);
  if (!draft) {
    console.error(`No draft found for ticket ${ticket.short_id}.`);
    console.error(`Run \`sopranos reply ${ticketId} --draft\` to create a draft first.`);
    process.exit(1);
  }

  // Display what we're about to send
  console.log(`Sending draft for ticket ${ticket.short_id}...`);
  console.log(`To: ${ticket.customer_email || 'unknown'}`);
  console.log(`Subject: Re: ${ticket.subject}`);
  console.log('');

  // Requirement 7.5: Send the draft via emailr.dev
  // Requirement 7.8: Handle send failures
  try {
    const result = await apiClient.sendEmail(ticketId);

    if (result.success) {
      // Requirement 7.6: Server has updated draft role to "agent"
      console.log('Email sent successfully!');
      if (result.message_id) {
        console.log(`Message ID: ${result.message_id}`);
      }
    } else {
      // Requirement 7.8: Display error, draft remains unsent
      console.error(`Failed to send email: ${result.error || 'Unknown error'}`);
      console.error('Draft has been preserved. You can try again later.');
      process.exit(1);
    }
  } catch (error) {
    // Requirement 7.8: Display error, draft remains unsent
    if (error instanceof APIError) {
      console.error(`Failed to send email: ${error.message}`);
      console.error('Draft has been preserved. You can try again later.');
      process.exit(1);
    }
    handleAPIError(error);
  }
}

/**
 * Create the send command
 */
export function createSendCommand(): Command {
  const command = new Command('send')
    .description('Send the latest draft reply for a ticket')
    .argument('<id>', 'Ticket ID to send the draft for')
    .action(async (id: string) => {
      await sendDraft(id);
    });

  return command;
}
