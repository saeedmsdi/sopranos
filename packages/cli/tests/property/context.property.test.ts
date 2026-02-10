/**
 * Property-based tests for Reply Context Completeness
 *
 * **Validates: Requirements 7.2**
 *
 * Property 8: Reply Context Completeness
 * *For any* ticket being replied to, the context provided to OpenCode SHALL include:
 * all messages in the ticket thread AND the top N documentation search results
 * relevant to the customer's question.
 *
 * Feature: sopranos-phase1-core-loop
 * Property 8: Reply Context Completeness
 */

import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  buildReplyContext,
  extractCustomerQuestion,
  formatThreadForContext,
  formatSearchResultsForContext,
} from '../../src/lib/context.js';
import type { TicketWithMessages, Message, Ticket } from '../../src/lib/api.js';
import type { SearchResult } from '../../src/lib/qmd.js';
import { QmdClient } from '../../src/lib/qmd.js';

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
    "O'Brien",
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
 * Arbitrary generator for a TicketWithMessages with at least one message
 */
const ticketWithAtLeastOneMessageArb: fc.Arbitrary<TicketWithMessages> = fc.tuple(
  ticketArb,
  fc.array(messageArb, { minLength: 1, maxLength: 20 })
).map(([ticket, messages]) => ({
  ...ticket,
  messages: messages.map(m => ({ ...m, ticket_id: ticket.id })),
}));

/**
 * Arbitrary generator for a TicketWithMessages with at least one customer message
 */
const ticketWithCustomerMessageArb: fc.Arbitrary<TicketWithMessages> = fc.tuple(
  ticketArb,
  messageArb.map(m => ({ ...m, role: 'customer' as const })),
  fc.array(messageArb, { minLength: 0, maxLength: 10 })
).map(([ticket, customerMsg, otherMsgs]) => ({
  ...ticket,
  messages: [
    { ...customerMsg, ticket_id: ticket.id },
    ...otherMsgs.map(m => ({ ...m, ticket_id: ticket.id })),
  ],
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
// Mock QmdClient Helper
// ============================================================================

/**
 * Create a mock QmdClient that returns specified search results
 */
function createMockQmdClient(searchResults: SearchResult[] = []): QmdClient {
  const mockClient = new QmdClient();
  vi.spyOn(mockClient, 'search').mockResolvedValue(searchResults);
  vi.spyOn(mockClient, 'isInstalled').mockResolvedValue(true);
  return mockClient;
}

// ============================================================================
// Property Tests for Reply Context Completeness
// ============================================================================

describe('Property 8: Reply Context Completeness', () => {
  /**
   * Property test: All messages appear in context
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket being replied to, the context provided to OpenCode SHALL
   * include all messages in the ticket thread.
   */
  it('should include all messages from the ticket thread in the context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithAtLeastOneMessageArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Verify each message's content appears in the context
          for (const message of ticket.messages) {
            expect(result.context).toContain(message.content);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message count in context matches ticket message count
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the number of messages represented in the context
   * SHALL equal the number of messages in the ticket.
   */
  it('should represent all messages in the formatted thread', () => {
    fc.assert(
      fc.property(
        ticketWithMessagesArb,
        (ticket) => {
          const formattedThread = formatThreadForContext(ticket);

          // Count message separators (---) which appear after each message
          // For empty messages array, there should be no separators
          if (ticket.messages.length === 0) {
            expect(formattedThread).toContain('*No messages in this ticket.*');
          } else {
            // Each message should have its content in the thread
            for (const message of ticket.messages) {
              expect(formattedThread).toContain(message.content);
            }
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Doc search results appear in context
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket being replied to, the context provided to OpenCode SHALL
   * include the top N documentation search results relevant to the customer's question.
   */
  it('should include all doc search results in the context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithCustomerMessageArb,
        fc.array(searchResultArb, { minLength: 1, maxLength: 10 }),
        async (ticket, searchResults) => {
          const mockClient = createMockQmdClient(searchResults);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            maxDocResults: searchResults.length, // Include all results
          });

          // Verify each search result's file and snippet appear in the context
          for (const searchResult of searchResults) {
            expect(result.context).toContain(searchResult.file);
            expect(result.context).toContain(searchResult.snippet);
          }

          // Verify the search results are returned in the result object
          expect(result.searchResults).toHaveLength(searchResults.length);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Search results are limited to maxDocResults
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the context SHALL include at most N documentation search
   * results where N is the maxDocResults option.
   */
  it('should limit doc search results to maxDocResults', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithCustomerMessageArb,
        fc.array(searchResultArb, { minLength: 5, maxLength: 20 }),
        fc.integer({ min: 1, max: 5 }),
        async (ticket, searchResults, maxDocResults) => {
          const mockClient = createMockQmdClient(searchResults);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            maxDocResults,
          });

          // Verify the number of search results is limited
          expect(result.searchResults.length).toBeLessThanOrEqual(maxDocResults);
          expect(result.searchResults.length).toBe(Math.min(searchResults.length, maxDocResults));

          // Verify only the first N results appear in context
          for (let i = 0; i < result.searchResults.length; i++) {
            expect(result.context).toContain(searchResults[i].file);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Customer question is used for doc search
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket with customer messages, the doc search SHALL use the
   * customer's question (first customer message content) as the search query.
   */
  it('should use customer question for doc search', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithCustomerMessageArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          await buildReplyContext(ticket, { qmdClient: mockClient });

          // Find the first customer message
          const customerMessages = ticket.messages.filter(m => m.role === 'customer');
          const expectedQuery = customerMessages.length > 0
            ? customerMessages[0].content
            : ticket.subject;

          // Verify the search was called with the customer's question
          expect(mockClient.search).toHaveBeenCalledWith(expectedQuery, undefined);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Ticket subject is used when no customer messages
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket without customer messages, the doc search SHALL use the
   * ticket subject as the search query.
   */
  it('should use ticket subject for doc search when no customer messages', async () => {
    // Create an arbitrary for non-customer messages
    const nonCustomerRoleArb = fc.constantFrom('agent', 'draft', 'system') as fc.Arbitrary<'agent' | 'draft' | 'system'>;
    const nonCustomerMessageArb = fc.record({
      id: uuidArb,
      ticket_id: uuidArb,
      role: nonCustomerRoleArb,
      content: contentArb,
      content_html: fc.option(fc.string({ minLength: 1, maxLength: 200 }), { nil: null }),
      sender_email: optionalEmailArb,
      sender_name: optionalNameArb,
      email_message_id: fc.option(fc.string({ minLength: 10, maxLength: 50 }), { nil: null }),
      metadata: fc.constant({}),
      created_at: dateStringArb,
    });

    await fc.assert(
      fc.asyncProperty(
        // Generate ticket with only non-customer messages
        fc.tuple(
          ticketArb,
          fc.array(nonCustomerMessageArb, { minLength: 0, maxLength: 5 })
        ).map(([ticket, messages]) => ({
          ...ticket,
          messages: messages.map(m => ({ ...m, ticket_id: ticket.id })),
        })),
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, { qmdClient: mockClient });

          // Verify the search query is the ticket subject
          expect(result.searchQuery).toBe(ticket.subject);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Context includes ticket metadata
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the context SHALL include ticket metadata:
   * short_id, subject, status, customer info, and created_at.
   */
  it('should include ticket metadata in context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Verify ticket metadata appears in context
          expect(result.context).toContain(ticket.short_id);
          expect(result.context).toContain(ticket.subject);
          expect(result.context).toContain(ticket.status);
          expect(result.context).toContain(ticket.created_at);

          // Customer info (or fallback)
          if (ticket.customer_email) {
            expect(result.context).toContain(ticket.customer_email);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Search results formatting includes file and snippet
   *
   * **Validates: Requirements 7.2**
   *
   * For any search results, the formatted output SHALL include both
   * the file path and the content snippet for each result.
   */
  it('should format search results with file and snippet', () => {
    fc.assert(
      fc.property(
        fc.array(searchResultArb, { minLength: 1, maxLength: 10 }),
        (searchResults) => {
          const formatted = formatSearchResultsForContext(searchResults);

          // Verify each result's file and snippet appear
          for (const result of searchResults) {
            expect(formatted).toContain(result.file);
            expect(formatted).toContain(result.snippet);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty search results handled gracefully
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket where doc search returns no results, the context
   * SHALL still be valid and indicate no documentation was found.
   */
  it('should handle empty search results gracefully', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithCustomerMessageArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, { qmdClient: mockClient });

          // Context should still be valid
          expect(result.context).toBeDefined();
          expect(result.context.length).toBeGreaterThan(0);

          // Should indicate no docs found
          expect(result.context).toContain('No relevant documentation found');

          // Search results should be empty
          expect(result.searchResults).toHaveLength(0);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Context preserves message order
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket with multiple messages, the context SHALL preserve
   * the order of messages as they appear in the ticket thread.
   */
  it('should preserve message order in context', async () => {
    // Generate messages with guaranteed unique content using array index
    const ticketWithOrderedMessagesArb = fc.tuple(
      ticketArb,
      fc.integer({ min: 2, max: 10 })
    ).map(([ticket, messageCount]) => {
      const messages: Message[] = [];
      for (let i = 0; i < messageCount; i++) {
        messages.push({
          id: `msg-${i}`,
          ticket_id: ticket.id,
          role: (['customer', 'agent', 'draft', 'system'] as const)[i % 4],
          content: `===UNIQUE_MESSAGE_${i}_CONTENT===`,
          content_html: null,
          sender_email: `user${i}@example.com`,
          sender_name: `User ${i}`,
          email_message_id: null,
          metadata: {},
          created_at: new Date(2024, 0, 1, i).toISOString(),
        });
      }
      return { ...ticket, messages };
    });

    await fc.assert(
      fc.asyncProperty(
        ticketWithOrderedMessagesArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Verify messages appear in order by checking their positions
          let lastIndex = -1;
          for (const message of ticket.messages) {
            const currentIndex = result.context.indexOf(message.content);
            expect(currentIndex).toBeGreaterThan(-1); // Message must be found
            expect(currentIndex).toBeGreaterThan(lastIndex);
            lastIndex = currentIndex;
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Result object contains original ticket
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the result object SHALL contain the original ticket
   * with all its messages intact.
   */
  it('should return original ticket in result object', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Verify the ticket is returned unchanged
          expect(result.ticket).toBe(ticket);
          expect(result.ticket.id).toBe(ticket.id);
          expect(result.ticket.messages).toHaveLength(ticket.messages.length);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractCustomerQuestion returns first customer message
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket with customer messages, extractCustomerQuestion SHALL
   * return the content of the first customer message.
   */
  it('should extract first customer message as question', () => {
    fc.assert(
      fc.property(
        ticketWithCustomerMessageArb,
        (ticket) => {
          const question = extractCustomerQuestion(ticket);

          // Find the first customer message
          const firstCustomerMsg = ticket.messages.find(m => m.role === 'customer');
          expect(firstCustomerMsg).toBeDefined();
          expect(question).toBe(firstCustomerMsg!.content);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Context includes documentation section header
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the context SHALL include a "Relevant Documentation"
   * section header to clearly separate doc results from the thread.
   */
  it('should include documentation section in context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        fc.array(searchResultArb, { minLength: 0, maxLength: 5 }),
        async (ticket, searchResults) => {
          const mockClient = createMockQmdClient(searchResults);
          const result = await buildReplyContext(ticket, { qmdClient: mockClient });

          // Context should have documentation section
          expect(result.context).toContain('## Relevant Documentation');

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Context includes conversation thread section
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket, the context SHALL include a "Conversation Thread"
   * section header to clearly identify the message history.
   */
  it('should include conversation thread section in context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Context should have conversation thread section
          expect(result.context).toContain('## Conversation Thread');

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message roles are displayed in context
   *
   * **Validates: Requirements 7.2**
   *
   * For any message in the ticket thread, the context SHALL display
   * the message role (Customer, Agent, Draft, System).
   */
  it('should display message roles in context', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithAtLeastOneMessageArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Verify each message's role appears in the context
          for (const message of ticket.messages) {
            const roleLabel = message.role.charAt(0).toUpperCase() + message.role.slice(1);
            expect(result.context).toContain(`[${roleLabel}]`);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Property Tests for Edge Cases
// ============================================================================

describe('Property 8: Reply Context Completeness - Edge Cases', () => {
  /**
   * Property test: Empty ticket (no messages) is handled
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket with no messages, the context SHALL still be valid
   * and use the ticket subject for doc search.
   */
  it('should handle tickets with no messages', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketArb.map(t => ({ ...t, messages: [] as Message[] })),
        async (ticket: TicketWithMessages) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, { qmdClient: mockClient });

          // Context should be valid
          expect(result.context).toBeDefined();
          expect(result.context.length).toBeGreaterThan(0);

          // Should use subject as search query
          expect(result.searchQuery).toBe(ticket.subject);

          // Should indicate no messages
          expect(result.context).toContain('No messages');

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Large number of messages handled correctly
   *
   * **Validates: Requirements 7.2**
   *
   * For any ticket with many messages, all messages SHALL appear in the context.
   */
  it('should handle tickets with many messages', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.tuple(
          ticketArb,
          fc.array(messageArb, { minLength: 10, maxLength: 50 })
        ).map(([ticket, messages]) => ({
          ...ticket,
          messages: messages.map(m => ({ ...m, ticket_id: ticket.id })),
        })),
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // All messages should appear in context
          for (const message of ticket.messages) {
            expect(result.context).toContain(message.content);
          }

          return true;
        }
      ),
      { numRuns: 20 } // Fewer runs for large message sets
    );
  });

  /**
   * Property test: Special characters in messages are preserved
   *
   * **Validates: Requirements 7.2**
   *
   * For any message containing special characters, the context SHALL
   * preserve those characters in the output.
   */
  it('should preserve special characters in messages', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.tuple(
          ticketArb,
          fc.constantFrom(
            'Message with <html> tags',
            'Message with "quotes" and \'apostrophes\'',
            'Message with & ampersand',
            'Message with unicode: 日本語 🎉 émojis',
            'Message with newlines:\n\nParagraph 2\n\nParagraph 3'
          )
        ).map(([ticket, content]) => ({
          ...ticket,
          messages: [{
            id: 'msg_1',
            ticket_id: ticket.id,
            role: 'customer' as const,
            content,
            content_html: null,
            sender_email: 'test@example.com',
            sender_name: 'Test User',
            email_message_id: null,
            metadata: {},
            created_at: '2024-01-15T10:00:00Z',
          }],
        })),
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Special characters should be preserved
          expect(result.context).toContain(ticket.messages[0].content);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Doc search disabled still produces valid context
   *
   * **Validates: Requirements 7.2**
   *
   * When doc search is disabled, the context SHALL still include
   * all messages and ticket metadata.
   */
  it('should produce valid context when doc search is disabled', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithAtLeastOneMessageArb,
        async (ticket) => {
          const mockClient = createMockQmdClient([]);
          const result = await buildReplyContext(ticket, {
            qmdClient: mockClient,
            includeDocSearch: false,
          });

          // Search should not be called
          expect(mockClient.search).not.toHaveBeenCalled();

          // Context should still be valid with all messages
          for (const message of ticket.messages) {
            expect(result.context).toContain(message.content);
          }

          // Search results should be empty
          expect(result.searchResults).toHaveLength(0);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
