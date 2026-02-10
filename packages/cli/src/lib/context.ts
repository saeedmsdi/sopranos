/**
 * Sopranos CLI - Reply Context Builder
 * Builds context for OpenCode consumption with full ticket thread and relevant doc search results
 *
 * Requirements:
 * - 7.2: THE Reply_Context SHALL include the full ticket thread and top documentation matches for the customer's question
 */

import type { TicketWithMessages, Message } from './api.js';
import type { SearchResult } from './qmd.js';
import { QmdClient, NoDocsIndexedError, QmdNotInstalledError } from './qmd.js';

// ============================================================================
// Types
// ============================================================================

/**
 * Options for building reply context
 */
export interface BuildContextOptions {
  /** Maximum number of doc search results to include (default: 5) */
  maxDocResults?: number;
  /** Path to the docs directory for qmd search */
  docsDir?: string;
  /** Custom QmdClient instance (for testing) */
  qmdClient?: QmdClient;
  /** Whether to include doc search results (default: true) */
  includeDocSearch?: boolean;
}

/**
 * Result of building reply context
 */
export interface ReplyContext {
  /** The formatted context string for OpenCode */
  context: string;
  /** The ticket that was used to build the context */
  ticket: TicketWithMessages;
  /** The search results that were included (if any) */
  searchResults: SearchResult[];
  /** The query used for doc search */
  searchQuery: string | null;
  /** Any warnings or errors that occurred during context building */
  warnings: string[];
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Extract the customer's question from the ticket messages
 * Uses the first customer message, or the subject if no customer messages exist
 *
 * @param ticket The ticket with messages
 * @returns The customer's question text
 */
export function extractCustomerQuestion(ticket: TicketWithMessages): string {
  // Find the first customer message
  const customerMessages = ticket.messages.filter(m => m.role === 'customer');

  if (customerMessages.length > 0) {
    // Use the first customer message as the primary question
    return customerMessages[0].content;
  }

  // Fall back to the ticket subject
  return ticket.subject;
}

/**
 * Format a message for context display
 *
 * @param message The message to format
 * @returns Formatted message string
 */
function formatMessageForContext(message: Message): string {
  const roleLabel = message.role.charAt(0).toUpperCase() + message.role.slice(1);
  const sender = message.sender_name || message.sender_email || 'Unknown';
  const timestamp = message.created_at;

  return `[${roleLabel}] ${sender} (${timestamp}):\n${message.content}`;
}

/**
 * Format the ticket thread for context
 *
 * @param ticket The ticket with messages
 * @returns Formatted thread string
 */
export function formatThreadForContext(ticket: TicketWithMessages): string {
  const lines: string[] = [];

  // Ticket header
  lines.push('## Ticket Information');
  lines.push(`- **ID:** ${ticket.short_id}`);
  lines.push(`- **Subject:** ${ticket.subject}`);
  lines.push(`- **Status:** ${ticket.status}`);
  lines.push(`- **Customer:** ${ticket.customer_name || 'Unknown'} <${ticket.customer_email || 'unknown'}>`);
  lines.push(`- **Created:** ${ticket.created_at}`);
  lines.push('');

  // Messages
  lines.push('## Conversation Thread');
  lines.push('');

  if (ticket.messages.length === 0) {
    lines.push('*No messages in this ticket.*');
  } else {
    for (const message of ticket.messages) {
      lines.push(formatMessageForContext(message));
      lines.push('');
      lines.push('---');
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Format search results for context
 *
 * @param results The search results to format
 * @returns Formatted search results string
 */
export function formatSearchResultsForContext(results: SearchResult[]): string {
  if (results.length === 0) {
    return '*No relevant documentation found.*';
  }

  const lines: string[] = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    lines.push(`### ${i + 1}. ${result.file}`);
    lines.push('');
    lines.push(result.snippet);
    lines.push('');
  }

  return lines.join('\n');
}

// ============================================================================
// Main Context Builder
// ============================================================================

/**
 * Build reply context for OpenCode consumption
 *
 * This function creates a formatted context string that includes:
 * 1. Full ticket thread with all messages
 * 2. Top documentation search results relevant to the customer's question
 *
 * Requirement 7.2: THE Reply_Context SHALL include the full ticket thread
 * and top documentation matches for the customer's question
 *
 * @param ticket The ticket with messages to build context for
 * @param options Options for building the context
 * @returns The reply context with formatted string and metadata
 */
export async function buildReplyContext(
  ticket: TicketWithMessages,
  options: BuildContextOptions = {}
): Promise<ReplyContext> {
  const {
    maxDocResults = 5,
    docsDir,
    qmdClient = new QmdClient(),
    includeDocSearch = true,
  } = options;

  const warnings: string[] = [];
  let searchResults: SearchResult[] = [];
  let searchQuery: string | null = null;

  // Extract the customer's question for doc search
  searchQuery = extractCustomerQuestion(ticket);

  // Search for relevant documentation
  if (includeDocSearch && searchQuery) {
    try {
      const allResults = await qmdClient.search(searchQuery, docsDir);
      // Take top N results
      searchResults = allResults.slice(0, maxDocResults);
    } catch (error) {
      if (error instanceof QmdNotInstalledError) {
        warnings.push('qmd is not installed. Documentation search skipped.');
      } else if (error instanceof NoDocsIndexedError) {
        warnings.push('No documentation indexed. Run `sopranos docs sync` to index docs.');
      } else {
        warnings.push(`Documentation search failed: ${(error as Error).message}`);
      }
    }
  }

  // Build the context string
  const contextParts: string[] = [];

  // Header
  contextParts.push('# Support Ticket Context');
  contextParts.push('');
  contextParts.push('You are helping draft a reply to a customer support ticket.');
  contextParts.push('Below is the full conversation thread and relevant documentation.');
  contextParts.push('');

  // Ticket thread
  contextParts.push(formatThreadForContext(ticket));

  // Documentation section
  contextParts.push('## Relevant Documentation');
  contextParts.push('');

  if (searchResults.length > 0) {
    contextParts.push(`*Found ${searchResults.length} relevant documentation sections for: "${searchQuery}"*`);
    contextParts.push('');
    contextParts.push(formatSearchResultsForContext(searchResults));
  } else if (warnings.length > 0) {
    contextParts.push(`*${warnings[0]}*`);
  } else {
    contextParts.push('*No relevant documentation found.*');
  }

  // Instructions for OpenCode
  contextParts.push('');
  contextParts.push('## Instructions');
  contextParts.push('');
  contextParts.push('Please draft a helpful, professional reply to the customer based on:');
  contextParts.push('1. The conversation history above');
  contextParts.push('2. The relevant documentation provided');
  contextParts.push('3. Best practices for customer support');
  contextParts.push('');
  contextParts.push('Keep the reply concise, friendly, and focused on solving the customer\'s issue.');

  return {
    context: contextParts.join('\n'),
    ticket,
    searchResults,
    searchQuery,
    warnings,
  };
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create a context builder function with preset options
 *
 * @param defaultOptions Default options to use for all context builds
 * @returns A function that builds context with the preset options
 */
export function createContextBuilder(
  defaultOptions: BuildContextOptions = {}
): (ticket: TicketWithMessages, options?: BuildContextOptions) => Promise<ReplyContext> {
  return (ticket: TicketWithMessages, options: BuildContextOptions = {}) => {
    return buildReplyContext(ticket, { ...defaultOptions, ...options });
  };
}
