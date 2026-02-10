/**
 * Sopranos CLI - Display Formatters
 * Formats tickets, messages, and search results for terminal display
 * 
 * Requirements:
 * - 5.2: THE Inbox_List SHALL display ticket short_id, subject, status, customer email, and created date
 * - 5.4: THE Ticket_View SHALL display each message with role, sender name, content, and timestamp
 * - 6.2: THE Search_Results SHALL display relevant documentation snippets with source file paths
 */

import type { Ticket, Message, TicketWithMessages } from './api.js';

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
}

/**
 * Options for formatting ticket lists
 */
export interface FormatTicketListOptions {
  /** Whether to use colors in output (default: true) */
  colors?: boolean;
  /** Maximum width for subject column (default: 40) */
  maxSubjectWidth?: number;
}

/**
 * Options for formatting ticket threads
 */
export interface FormatTicketThreadOptions {
  /** Whether to use colors in output (default: true) */
  colors?: boolean;
  /** Whether to show full message content or truncate (default: false) */
  truncateContent?: boolean;
  /** Maximum content length when truncating (default: 200) */
  maxContentLength?: number;
}

/**
 * Options for formatting search results
 */
export interface FormatSearchResultsOptions {
  /** Whether to use colors in output (default: true) */
  colors?: boolean;
  /** Maximum snippet length (default: 200) */
  maxSnippetLength?: number;
}

// ============================================================================
// ANSI Color Codes
// ============================================================================

const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  
  // Foreground colors
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m',
};

/**
 * Apply color to text if colors are enabled
 */
function colorize(text: string, color: string, useColors: boolean): string {
  if (!useColors) return text;
  return `${color}${text}${colors.reset}`;
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Truncate a string to a maximum length, adding ellipsis if needed
 */
function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + '...';
}

/**
 * Pad a string to a fixed width
 */
function padEnd(text: string, width: number): string {
  if (text.length >= width) return text;
  return text + ' '.repeat(width - text.length);
}

/**
 * Format a date string for display
 * Returns a human-readable date format
 */
export function formatDate(dateString: string): string {
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) {
      return dateString; // Return original if invalid
    }
    
    // Format as YYYY-MM-DD HH:MM
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  } catch {
    return dateString;
  }
}

/**
 * Format a relative time (e.g., "2 hours ago")
 */
export function formatRelativeTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) {
      return dateString;
    }
    
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffSecs = Math.floor(diffMs / 1000);
    const diffMins = Math.floor(diffSecs / 60);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    
    if (diffSecs < 60) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    
    // For older dates, show the actual date
    return formatDate(dateString);
  } catch {
    return dateString;
  }
}

/**
 * Get color for ticket status
 */
function getStatusColor(status: string): string {
  switch (status) {
    case 'open':
      return colors.green;
    case 'pending':
      return colors.yellow;
    case 'closed':
      return colors.gray;
    default:
      return colors.white;
  }
}

/**
 * Get display label for message role
 */
function getRoleLabel(role: string): string {
  switch (role) {
    case 'customer':
      return 'Customer';
    case 'agent':
      return 'Agent';
    case 'draft':
      return 'Draft';
    case 'system':
      return 'System';
    default:
      return role;
  }
}

/**
 * Get color for message role
 */
function getRoleColor(role: string): string {
  switch (role) {
    case 'customer':
      return colors.cyan;
    case 'agent':
      return colors.green;
    case 'draft':
      return colors.yellow;
    case 'system':
      return colors.gray;
    default:
      return colors.white;
  }
}

// ============================================================================
// Main Formatting Functions
// ============================================================================

/**
 * Format a list of tickets for display in the inbox
 * 
 * Requirement 5.2: THE Inbox_List SHALL display ticket short_id, subject, 
 * status, customer email, and created date for each ticket
 * 
 * @param tickets Array of tickets to format
 * @param options Formatting options
 * @returns Formatted string for terminal display
 */
export function formatTicketList(
  tickets: Ticket[],
  options: FormatTicketListOptions = {}
): string {
  const { colors: useColors = true, maxSubjectWidth = 40 } = options;

  if (tickets.length === 0) {
    return colorize('No tickets found.', colors.dim, useColors);
  }

  const lines: string[] = [];

  // Header
  const header = [
    padEnd('ID', 10),
    padEnd('Subject', maxSubjectWidth),
    padEnd('Status', 10),
    padEnd('Customer', 30),
    'Created',
  ].join('  ');
  
  lines.push(colorize(header, colors.bold, useColors));
  lines.push(colorize('─'.repeat(header.length), colors.dim, useColors));

  // Ticket rows
  for (const ticket of tickets) {
    const shortId = padEnd(ticket.short_id, 10);
    const subject = padEnd(truncate(ticket.subject, maxSubjectWidth), maxSubjectWidth);
    const status = padEnd(ticket.status, 10);
    const email = padEnd(ticket.customer_email || 'N/A', 30);
    const date = formatDate(ticket.created_at);

    const statusColored = colorize(status, getStatusColor(ticket.status), useColors);
    
    const row = [
      colorize(shortId, colors.cyan, useColors),
      subject,
      statusColored,
      colorize(email, colors.dim, useColors),
      colorize(date, colors.dim, useColors),
    ].join('  ');

    lines.push(row);
  }

  return lines.join('\n');
}

/**
 * Format a ticket thread with all messages for display
 * 
 * Requirement 5.4: THE Ticket_View SHALL display each message with role, 
 * sender name, content, and timestamp
 * 
 * @param ticket Ticket with messages to format
 * @param options Formatting options
 * @returns Formatted string for terminal display
 */
export function formatTicketThread(
  ticket: TicketWithMessages,
  options: FormatTicketThreadOptions = {}
): string {
  const { 
    colors: useColors = true, 
    truncateContent = false, 
    maxContentLength = 200 
  } = options;

  const lines: string[] = [];

  // Ticket header
  lines.push(colorize('═'.repeat(60), colors.dim, useColors));
  lines.push(
    colorize('Ticket: ', colors.bold, useColors) + 
    colorize(ticket.short_id, colors.cyan, useColors)
  );
  lines.push(
    colorize('Subject: ', colors.bold, useColors) + 
    ticket.subject
  );
  lines.push(
    colorize('Status: ', colors.bold, useColors) + 
    colorize(ticket.status, getStatusColor(ticket.status), useColors)
  );
  lines.push(
    colorize('Customer: ', colors.bold, useColors) + 
    (ticket.customer_email || 'N/A')
  );
  lines.push(
    colorize('Created: ', colors.bold, useColors) + 
    formatDate(ticket.created_at)
  );
  lines.push(colorize('═'.repeat(60), colors.dim, useColors));
  lines.push('');

  // Messages
  if (ticket.messages.length === 0) {
    lines.push(colorize('No messages in this ticket.', colors.dim, useColors));
  } else {
    for (const message of ticket.messages) {
      lines.push(formatMessage(message, { colors: useColors, truncateContent, maxContentLength }));
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Format a single message for display
 * 
 * @param message Message to format
 * @param options Formatting options
 * @returns Formatted string for terminal display
 */
export function formatMessage(
  message: Message,
  options: { colors?: boolean; truncateContent?: boolean; maxContentLength?: number } = {}
): string {
  const { colors: useColors = true, truncateContent = false, maxContentLength = 200 } = options;

  const lines: string[] = [];

  // Message header with role and sender
  const roleLabel = getRoleLabel(message.role);
  const roleColored = colorize(roleLabel, getRoleColor(message.role), useColors);
  const senderName = message.sender_name || message.sender_email || 'Unknown';
  const timestamp = formatRelativeTime(message.created_at);

  lines.push(
    colorize('┌─ ', colors.dim, useColors) +
    roleColored +
    colorize(' • ', colors.dim, useColors) +
    senderName +
    colorize(' • ', colors.dim, useColors) +
    colorize(timestamp, colors.dim, useColors)
  );

  // Message content
  let content = message.content;
  if (truncateContent && content.length > maxContentLength) {
    content = truncate(content, maxContentLength);
  }

  // Indent content lines
  const contentLines = content.split('\n');
  for (const line of contentLines) {
    lines.push(colorize('│ ', colors.dim, useColors) + line);
  }

  lines.push(colorize('└─', colors.dim, useColors));

  return lines.join('\n');
}

/**
 * Format search results for display
 * 
 * Requirement 6.2: THE Search_Results SHALL display relevant documentation 
 * snippets with source file paths
 * 
 * @param results Array of search results to format
 * @param options Formatting options
 * @returns Formatted string for terminal display
 */
export function formatSearchResults(
  results: SearchResult[],
  options: FormatSearchResultsOptions = {}
): string {
  const { colors: useColors = true, maxSnippetLength = 200 } = options;

  if (results.length === 0) {
    return colorize('No results found.', colors.dim, useColors);
  }

  const lines: string[] = [];

  lines.push(
    colorize(`Found ${results.length} result${results.length === 1 ? '' : 's'}:`, colors.bold, useColors)
  );
  lines.push('');

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    
    // Result number and file path
    lines.push(
      colorize(`${i + 1}. `, colors.cyan, useColors) +
      colorize(result.file, colors.blue + colors.bold, useColors)
    );

    // Snippet (indented)
    let snippet = result.snippet.trim();
    if (snippet.length > maxSnippetLength) {
      snippet = truncate(snippet, maxSnippetLength);
    }

    // Indent and dim the snippet
    const snippetLines = snippet.split('\n');
    for (const line of snippetLines) {
      lines.push(colorize('   ' + line, colors.dim, useColors));
    }

    // Add spacing between results
    if (i < results.length - 1) {
      lines.push('');
    }
  }

  return lines.join('\n');
}

// ============================================================================
// Export Utility Functions
// ============================================================================

export { truncate, padEnd, colorize, colors };
