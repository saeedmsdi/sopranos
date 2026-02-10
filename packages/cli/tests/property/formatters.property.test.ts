/**
 * Property-based tests for Display Formatting Completeness
 *
 * **Validates: Requirements 5.2, 5.4, 6.2**
 *
 * Property 7: Display Formatting Completeness
 * *For any* ticket displayed in the inbox list, the output SHALL contain:
 * short_id, subject, status, customer_email, and created_at.
 * *For any* message displayed in a ticket view, the output SHALL contain:
 * role, sender_name, content, and created_at.
 * *For any* search result displayed, the output SHALL contain:
 * file path and content snippet.
 *
 * Feature: sopranos-phase1-core-loop
 * Property 7: Display Formatting Completeness
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  formatTicketList,
  formatTicketThread,
  formatMessage,
  formatSearchResults,
  formatDate,
  formatRelativeTime,
  type SearchResult,
} from '../../src/lib/formatters.js';
import type { Ticket, Message, TicketWithMessages } from '../../src/lib/api.js';

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Arbitrary generator for valid ticket IDs (format: TKT-XXXX)
 */
const shortIdArb = fc.stringOf(
  fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')),
  { minLength: 4, maxLength: 8 }
).map(s => `TKT-${s}`);

/**
 * Arbitrary generator for ticket subjects
 * Includes various string types to test edge cases
 */
const subjectArb = fc.oneof(
  fc.string({ minLength: 1, maxLength: 100 }),
  fc.constantFrom(
    'Help with login',
    'Cannot access my account',
    'Billing question',
    'Feature request: dark mode',
    'Bug report: app crashes on startup',
    'Question about API integration',
    'Subject with "quotes" and <special> chars',
    'Unicode: 日本語 🎉 émojis'
  )
);

/**
 * Arbitrary generator for ticket status
 */
const statusArb = fc.constantFrom('open', 'closed', 'pending') as fc.Arbitrary<'open' | 'closed' | 'pending'>;

/**
 * Arbitrary generator for ticket priority
 */
const priorityArb = fc.constantFrom('low', 'normal', 'high', 'urgent') as fc.Arbitrary<'low' | 'normal' | 'high' | 'urgent'>;

/**
 * Arbitrary generator for ticket channel
 */
const channelArb = fc.constantFrom('email', 'api') as fc.Arbitrary<'email' | 'api'>;

/**
 * Arbitrary generator for message role
 */
const roleArb = fc.constantFrom('customer', 'agent', 'draft', 'system') as fc.Arbitrary<'customer' | 'agent' | 'draft' | 'system'>;

/**
 * Arbitrary generator for valid email addresses
 */
const emailArb = fc.tuple(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789._+-'.split('')), { minLength: 1, maxLength: 20 }),
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 1, maxLength: 10 }),
  fc.constantFrom('com', 'org', 'net', 'io', 'dev')
).map(([local, domain, tld]) => `${local}@${domain}.${tld}`);

/**
 * Arbitrary generator for optional email (can be null)
 */
const optionalEmailArb = fc.option(emailArb, { nil: null });

/**
 * Arbitrary generator for names
 */
const nameArb = fc.oneof(
  fc.string({ minLength: 1, maxLength: 50 }),
  fc.constantFrom(
    'John Doe',
    'Jane Smith',
    'Support Agent',
    'Customer',
    'José García',
    '田中太郎',
    'O\'Brien',
    'Jean-Pierre'
  )
);

/**
 * Arbitrary generator for optional name (can be null)
 */
const optionalNameArb = fc.option(nameArb, { nil: null });

/**
 * Arbitrary generator for ISO date strings
 */
const dateStringArb = fc.date({
  min: new Date('2020-01-01'),
  max: new Date('2030-12-31')
}).map(d => d.toISOString());

/**
 * Arbitrary generator for message content
 */
const contentArb = fc.oneof(
  fc.string({ minLength: 1, maxLength: 500 }),
  fc.constantFrom(
    'Hello, I need help with my account.',
    'Thank you for contacting support. How can I help you today?',
    'This is a multi-line message.\n\nIt has several paragraphs.\n\nAnd some more text.',
    'Message with special chars: <html> & "quotes"',
    'Unicode content: 你好世界 🌍 مرحبا'
  )
);

/**
 * Arbitrary generator for UUIDs
 */
const uuidArb = fc.uuid();

/**
 * Arbitrary generator for a complete Ticket object
 */
const ticketArb: fc.Arbitrary<Ticket> = fc.record({
  id: uuidArb,
  project_id: uuidArb,
  short_id: shortIdArb,
  subject: subjectArb,
  status: statusArb,
  priority: priorityArb,
  channel: channelArb,
  customer_email: optionalEmailArb,
  customer_name: optionalNameArb,
  tags: fc.array(fc.string({ minLength: 1, maxLength: 20 }), { minLength: 0, maxLength: 5 }),
  assigned_to: fc.option(uuidArb, { nil: null }),
  metadata: fc.constant({}),
  created_at: dateStringArb,
  updated_at: dateStringArb,
  resolved_at: fc.option(dateStringArb, { nil: null }),
});

/**
 * Arbitrary generator for a complete Message object
 */
const messageArb: fc.Arbitrary<Message> = fc.record({
  id: uuidArb,
  ticket_id: uuidArb,
  role: roleArb,
  content: contentArb,
  content_html: fc.option(fc.string({ minLength: 1, maxLength: 200 }), { nil: null }),
  sender_email: optionalEmailArb,
  sender_name: optionalNameArb,
  email_message_id: fc.option(fc.string({ minLength: 10, maxLength: 50 }), { nil: null }),
  metadata: fc.constant({}),
  created_at: dateStringArb,
});

/**
 * Arbitrary generator for a TicketWithMessages object
 */
const ticketWithMessagesArb: fc.Arbitrary<TicketWithMessages> = fc.tuple(
  ticketArb,
  fc.array(messageArb, { minLength: 0, maxLength: 20 })
).map(([ticket, messages]) => ({
  ...ticket,
  messages: messages.map(m => ({ ...m, ticket_id: ticket.id })),
}));

/**
 * Arbitrary generator for file paths
 */
const filePathArb = fc.tuple(
  fc.array(
    fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_'.split('')), { minLength: 1, maxLength: 15 }),
    { minLength: 1, maxLength: 5 }
  ),
  fc.constantFrom('.md', '.txt', '.html', '.mdx')
).map(([parts, ext]) => parts.join('/') + ext);

/**
 * Arbitrary generator for search result snippets
 */
const snippetArb = fc.oneof(
  fc.string({ minLength: 1, maxLength: 300 }),
  fc.constantFrom(
    'This is a documentation snippet about the feature.',
    'API Reference: The endpoint accepts POST requests with JSON body.',
    'Getting Started\n\nFollow these steps to set up your project.',
    'Snippet with code: `const x = 1;`',
    'Multi-line snippet:\n- Item 1\n- Item 2\n- Item 3'
  )
);

/**
 * Arbitrary generator for a SearchResult object
 */
const searchResultArb: fc.Arbitrary<SearchResult> = fc.record({
  file: filePathArb,
  snippet: snippetArb,
  score: fc.float({ min: 0, max: 1 }),
});

// ============================================================================
// Property Tests for Ticket List Formatting
// ============================================================================

describe('Property 7: Display Formatting Completeness - Ticket List', () => {
  /**
   * Property test: Ticket list output contains short_id
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain short_id.
   */
  it('should include short_id in ticket list output for all tickets', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          const output = formatTicketList(tickets, { colors: false });

          // Verify each ticket's short_id appears in the output
          for (const ticket of tickets) {
            expect(output).toContain(ticket.short_id);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket list output contains subject
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain subject.
   */
  it('should include subject in ticket list output for all tickets', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          // Use a large maxSubjectWidth to avoid truncation
          const output = formatTicketList(tickets, { colors: false, maxSubjectWidth: 200 });

          // Verify each ticket's subject appears in the output (may be truncated)
          for (const ticket of tickets) {
            // Subject should appear at least partially (first 30 chars or full if shorter)
            const subjectPrefix = ticket.subject.slice(0, 30);
            expect(output).toContain(subjectPrefix);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket list output contains status
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain status.
   */
  it('should include status in ticket list output for all tickets', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          const output = formatTicketList(tickets, { colors: false });

          // Verify each ticket's status appears in the output
          for (const ticket of tickets) {
            expect(output).toContain(ticket.status);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket list output contains customer_email
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain customer_email.
   */
  it('should include customer_email (or N/A) in ticket list output for all tickets', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          const output = formatTicketList(tickets, { colors: false });

          // Verify each ticket's customer_email appears in the output
          for (const ticket of tickets) {
            if (ticket.customer_email) {
              expect(output).toContain(ticket.customer_email);
            } else {
              // When customer_email is null, 'N/A' should appear
              expect(output).toContain('N/A');
            }
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket list output contains created_at
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain created_at.
   */
  it('should include created_at (formatted) in ticket list output for all tickets', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          const output = formatTicketList(tickets, { colors: false });

          // Verify each ticket's created_at appears in the output (formatted)
          for (const ticket of tickets) {
            const formattedDate = formatDate(ticket.created_at);
            expect(output).toContain(formattedDate);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All required fields present in ticket list
   *
   * **Validates: Requirements 5.2**
   *
   * For any ticket displayed in the inbox list, the output SHALL contain:
   * short_id, subject, status, customer_email, and created_at.
   */
  it('should include all required fields (short_id, subject, status, customer_email, created_at) for each ticket', () => {
    fc.assert(
      fc.property(
        fc.array(ticketArb, { minLength: 1, maxLength: 20 }),
        (tickets) => {
          const output = formatTicketList(tickets, { colors: false, maxSubjectWidth: 200 });

          for (const ticket of tickets) {
            // short_id
            expect(output).toContain(ticket.short_id);

            // subject (at least first 30 chars)
            const subjectPrefix = ticket.subject.slice(0, 30);
            expect(output).toContain(subjectPrefix);

            // status
            expect(output).toContain(ticket.status);

            // customer_email or N/A
            if (ticket.customer_email) {
              expect(output).toContain(ticket.customer_email);
            } else {
              expect(output).toContain('N/A');
            }

            // created_at (formatted)
            const formattedDate = formatDate(ticket.created_at);
            expect(output).toContain(formattedDate);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty ticket list displays appropriate message
   *
   * **Validates: Requirements 5.2**
   *
   * For an empty ticket list, the output SHALL indicate no tickets found.
   */
  it('should display "No tickets found" for empty ticket list', () => {
    fc.assert(
      fc.property(
        fc.constant([]),
        (tickets: Ticket[]) => {
          const output = formatTicketList(tickets, { colors: false });
          expect(output).toContain('No tickets found');
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Property Tests for Ticket Thread/Message Formatting
// ============================================================================

describe('Property 7: Display Formatting Completeness - Ticket Thread', () => {
  /**
   * Property test: Message output contains role
   *
   * **Validates: Requirements 5.4**
   *
   * For any message displayed in a ticket view, the output SHALL contain role.
   */
  it('should include role in message output for all messages', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb.filter(t => t.messages.length > 0),
        (ticket) => {
          const output = formatTicketThread(ticket, { colors: false });

          // Verify each message's role appears in the output
          // Role is displayed as a label (Customer, Agent, Draft, System)
          for (const message of ticket.messages) {
            const roleLabel = getRoleLabel(message.role);
            expect(output).toContain(roleLabel);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message output contains sender_name
   *
   * **Validates: Requirements 5.4**
   *
   * For any message displayed in a ticket view, the output SHALL contain sender_name.
   */
  it('should include sender_name (or fallback) in message output for all messages', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb.filter(t => t.messages.length > 0),
        (ticket) => {
          const output = formatTicketThread(ticket, { colors: false });

          // Verify each message's sender_name appears in the output
          for (const message of ticket.messages) {
            // Sender name falls back to sender_email or 'Unknown'
            const senderName = message.sender_name || message.sender_email || 'Unknown';
            expect(output).toContain(senderName);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message output contains content
   *
   * **Validates: Requirements 5.4**
   *
   * For any message displayed in a ticket view, the output SHALL contain content.
   */
  it('should include content in message output for all messages', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb.filter(t => t.messages.length > 0),
        (ticket) => {
          const output = formatTicketThread(ticket, { colors: false, truncateContent: false });

          // Verify each message's content appears in the output
          for (const message of ticket.messages) {
            // Content should appear (at least first line)
            const firstLine = message.content.split('\n')[0];
            expect(output).toContain(firstLine);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message output contains created_at
   *
   * **Validates: Requirements 5.4**
   *
   * For any message displayed in a ticket view, the output SHALL contain created_at.
   */
  it('should include created_at (formatted) in message output for all messages', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb.filter(t => t.messages.length > 0),
        (ticket) => {
          const output = formatTicketThread(ticket, { colors: false });

          // Verify each message's created_at appears in the output (as relative time)
          for (const message of ticket.messages) {
            const formattedTime = formatRelativeTime(message.created_at);
            expect(output).toContain(formattedTime);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All required fields present in message output
   *
   * **Validates: Requirements 5.4**
   *
   * For any message displayed in a ticket view, the output SHALL contain:
   * role, sender_name, content, and created_at.
   */
  it('should include all required fields (role, sender_name, content, created_at) for each message', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb.filter(t => t.messages.length > 0),
        (ticket) => {
          const output = formatTicketThread(ticket, { colors: false, truncateContent: false });

          for (const message of ticket.messages) {
            // role (as label)
            const roleLabel = getRoleLabel(message.role);
            expect(output).toContain(roleLabel);

            // sender_name (or fallback)
            const senderName = message.sender_name || message.sender_email || 'Unknown';
            expect(output).toContain(senderName);

            // content (at least first line)
            const firstLine = message.content.split('\n')[0];
            expect(output).toContain(firstLine);

            // created_at (as relative time)
            const formattedTime = formatRelativeTime(message.created_at);
            expect(output).toContain(formattedTime);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Single message formatting contains all required fields
   *
   * **Validates: Requirements 5.4**
   *
   * For any single message formatted, the output SHALL contain:
   * role, sender_name, content, and created_at.
   */
  it('should include all required fields when formatting a single message', () => {
    fc.assert(
      fc.property(
        messageArb,
        (message) => {
          const output = formatMessage(message, { colors: false, truncateContent: false });

          // role (as label)
          const roleLabel = getRoleLabel(message.role);
          expect(output).toContain(roleLabel);

          // sender_name (or fallback)
          const senderName = message.sender_name || message.sender_email || 'Unknown';
          expect(output).toContain(senderName);

          // content (at least first line)
          const firstLine = message.content.split('\n')[0];
          expect(output).toContain(firstLine);

          // created_at (as relative time)
          const formattedTime = formatRelativeTime(message.created_at);
          expect(output).toContain(formattedTime);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket thread with no messages displays appropriate message
   *
   * **Validates: Requirements 5.4**
   *
   * For a ticket with no messages, the output SHALL indicate no messages.
   */
  it('should display "No messages" for ticket with empty messages array', () => {
    fc.assert(
      fc.property(
        ticketArb.map(t => ({ ...t, messages: [] })),
        (ticket: TicketWithMessages) => {
          const output = formatTicketThread(ticket, { colors: false });
          expect(output).toContain('No messages');
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Property Tests for Search Results Formatting
// ============================================================================

describe('Property 7: Display Formatting Completeness - Search Results', () => {
  /**
   * Property test: Search result output contains file path
   *
   * **Validates: Requirements 6.2**
   *
   * For any search result displayed, the output SHALL contain file path.
   */
  it('should include file path in search result output for all results', () => {
    fc.assert(
      fc.property(
        fc.array(searchResultArb, { minLength: 1, maxLength: 20 }),
        (results) => {
          const output = formatSearchResults(results, { colors: false });

          // Verify each result's file path appears in the output
          for (const result of results) {
            expect(output).toContain(result.file);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Search result output contains content snippet
   *
   * **Validates: Requirements 6.2**
   *
   * For any search result displayed, the output SHALL contain content snippet.
   */
  it('should include content snippet in search result output for all results', () => {
    fc.assert(
      fc.property(
        fc.array(searchResultArb, { minLength: 1, maxLength: 20 }),
        (results) => {
          // Use large maxSnippetLength to avoid truncation
          const output = formatSearchResults(results, { colors: false, maxSnippetLength: 500 });

          // Verify each result's snippet appears in the output (at least first line)
          for (const result of results) {
            const firstLine = result.snippet.trim().split('\n')[0];
            expect(output).toContain(firstLine);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All required fields present in search result output
   *
   * **Validates: Requirements 6.2**
   *
   * For any search result displayed, the output SHALL contain:
   * file path and content snippet.
   */
  it('should include all required fields (file path, content snippet) for each search result', () => {
    fc.assert(
      fc.property(
        fc.array(searchResultArb, { minLength: 1, maxLength: 20 }),
        (results) => {
          const output = formatSearchResults(results, { colors: false, maxSnippetLength: 500 });

          for (const result of results) {
            // file path
            expect(output).toContain(result.file);

            // content snippet (at least first line)
            const firstLine = result.snippet.trim().split('\n')[0];
            expect(output).toContain(firstLine);
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty search results displays appropriate message
   *
   * **Validates: Requirements 6.2**
   *
   * For empty search results, the output SHALL indicate no results found.
   */
  it('should display "No results found" for empty search results', () => {
    fc.assert(
      fc.property(
        fc.constant([]),
        (results: SearchResult[]) => {
          const output = formatSearchResults(results, { colors: false });
          expect(output).toContain('No results found');
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Search results count is displayed
   *
   * **Validates: Requirements 6.2**
   *
   * For any non-empty search results, the output SHALL display the count of results.
   */
  it('should display result count for non-empty search results', () => {
    fc.assert(
      fc.property(
        fc.array(searchResultArb, { minLength: 1, maxLength: 20 }),
        (results) => {
          const output = formatSearchResults(results, { colors: false });

          // Should contain the count
          expect(output).toContain(`${results.length} result`);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Get display label for message role
 * (Mirrors the implementation in formatters.ts)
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
