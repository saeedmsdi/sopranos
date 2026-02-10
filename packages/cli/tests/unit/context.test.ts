import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildReplyContext,
  extractCustomerQuestion,
  formatThreadForContext,
  formatSearchResultsForContext,
  createContextBuilder,
} from '../../src/lib/context.js';
import type { TicketWithMessages, Message } from '../../src/lib/api.js';
import type { SearchResult } from '../../src/lib/qmd.js';
import { QmdClient, QmdNotInstalledError, NoDocsIndexedError } from '../../src/lib/qmd.js';

/**
 * Unit tests for Reply Context Builder
 * Tests Requirement 7.2: THE Reply_Context SHALL include the full ticket thread
 * and top documentation matches for the customer's question
 */

// ============================================================================
// Test Data Factories
// ============================================================================

function createMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg_123',
    ticket_id: 'ticket_123',
    role: 'customer',
    content: 'This is a test message content.',
    content_html: null,
    sender_email: 'customer@example.com',
    sender_name: 'John Doe',
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-15T10:30:00Z',
    ...overrides,
  };
}

function createTicketWithMessages(
  ticketOverrides: Partial<TicketWithMessages> = {},
  messages: Message[] = []
): TicketWithMessages {
  return {
    id: 'ticket_123',
    project_id: 'proj_456',
    short_id: 'TKT-001',
    subject: 'Test ticket subject',
    status: 'open',
    priority: 'normal',
    channel: 'email',
    customer_email: 'customer@example.com',
    customer_name: 'John Doe',
    tags: [],
    assigned_to: null,
    metadata: {},
    created_at: '2024-01-15T10:30:00Z',
    updated_at: '2024-01-15T10:30:00Z',
    resolved_at: null,
    messages,
    ...ticketOverrides,
  };
}

function createSearchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    file: 'docs/getting-started.md',
    snippet: 'This is a documentation snippet about getting started.',
    score: 0.95,
    ...overrides,
  };
}

// ============================================================================
// Mock QmdClient
// ============================================================================

function createMockQmdClient(searchResults: SearchResult[] = []): QmdClient {
  const mockClient = new QmdClient();
  vi.spyOn(mockClient, 'search').mockResolvedValue(searchResults);
  vi.spyOn(mockClient, 'isInstalled').mockResolvedValue(true);
  return mockClient;
}

// ============================================================================
// extractCustomerQuestion Tests
// ============================================================================

describe('extractCustomerQuestion', () => {
  it('should extract the first customer message as the question', () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({ role: 'customer', content: 'How do I reset my password?' }),
      createMessage({ role: 'agent', content: 'You can reset it here.' }),
      createMessage({ role: 'customer', content: 'Thanks!' }),
    ]);

    const question = extractCustomerQuestion(ticket);
    expect(question).toBe('How do I reset my password?');
  });

  it('should fall back to ticket subject if no customer messages', () => {
    const ticket = createTicketWithMessages(
      { subject: 'Password reset help needed' },
      [createMessage({ role: 'agent', content: 'How can I help?' })]
    );

    const question = extractCustomerQuestion(ticket);
    expect(question).toBe('Password reset help needed');
  });

  it('should fall back to ticket subject if messages array is empty', () => {
    const ticket = createTicketWithMessages({ subject: 'Need assistance' }, []);

    const question = extractCustomerQuestion(ticket);
    expect(question).toBe('Need assistance');
  });

  it('should use first customer message even if there are earlier agent messages', () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({ role: 'system', content: 'Ticket created' }),
      createMessage({ role: 'agent', content: 'Welcome!' }),
      createMessage({ role: 'customer', content: 'I have a billing question' }),
    ]);

    const question = extractCustomerQuestion(ticket);
    expect(question).toBe('I have a billing question');
  });
});

// ============================================================================
// formatThreadForContext Tests
// ============================================================================

describe('formatThreadForContext', () => {
  it('should include ticket information header', () => {
    const ticket = createTicketWithMessages({
      short_id: 'TKT-999',
      subject: 'Important issue',
      status: 'open',
      customer_name: 'Jane Smith',
      customer_email: 'jane@example.com',
      created_at: '2024-06-20T14:00:00Z',
    }, []);

    const result = formatThreadForContext(ticket);

    expect(result).toContain('## Ticket Information');
    expect(result).toContain('TKT-999');
    expect(result).toContain('Important issue');
    expect(result).toContain('open');
    expect(result).toContain('Jane Smith');
    expect(result).toContain('jane@example.com');
    expect(result).toContain('2024-06-20T14:00:00Z');
  });

  it('should include all messages in the thread', () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({ role: 'customer', content: 'First message', sender_name: 'Customer' }),
      createMessage({ role: 'agent', content: 'Second message', sender_name: 'Agent' }),
      createMessage({ role: 'customer', content: 'Third message', sender_name: 'Customer' }),
    ]);

    const result = formatThreadForContext(ticket);

    expect(result).toContain('## Conversation Thread');
    expect(result).toContain('First message');
    expect(result).toContain('Second message');
    expect(result).toContain('Third message');
  });

  it('should format each message with role, sender, and timestamp', () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({
        role: 'customer',
        content: 'Help needed',
        sender_name: 'John Doe',
        created_at: '2024-01-15T10:30:00Z',
      }),
    ]);

    const result = formatThreadForContext(ticket);

    expect(result).toContain('[Customer]');
    expect(result).toContain('John Doe');
    expect(result).toContain('2024-01-15T10:30:00Z');
    expect(result).toContain('Help needed');
  });

  it('should handle ticket with no messages', () => {
    const ticket = createTicketWithMessages({}, []);

    const result = formatThreadForContext(ticket);

    expect(result).toContain('*No messages in this ticket.*');
  });

  it('should handle null customer name', () => {
    const ticket = createTicketWithMessages({ customer_name: null }, []);

    const result = formatThreadForContext(ticket);

    expect(result).toContain('Unknown');
  });
});

// ============================================================================
// formatSearchResultsForContext Tests
// ============================================================================

describe('formatSearchResultsForContext', () => {
  it('should format search results with file and snippet', () => {
    const results = [
      createSearchResult({ file: 'docs/api.md', snippet: 'API documentation content' }),
      createSearchResult({ file: 'docs/guide.md', snippet: 'Guide content here' }),
    ];

    const result = formatSearchResultsForContext(results);

    expect(result).toContain('### 1. docs/api.md');
    expect(result).toContain('API documentation content');
    expect(result).toContain('### 2. docs/guide.md');
    expect(result).toContain('Guide content here');
  });

  it('should return message when no results', () => {
    const result = formatSearchResultsForContext([]);

    expect(result).toContain('*No relevant documentation found.*');
  });

  it('should number results sequentially', () => {
    const results = [
      createSearchResult({ file: 'first.md' }),
      createSearchResult({ file: 'second.md' }),
      createSearchResult({ file: 'third.md' }),
    ];

    const result = formatSearchResultsForContext(results);

    expect(result).toContain('### 1.');
    expect(result).toContain('### 2.');
    expect(result).toContain('### 3.');
  });
});

// ============================================================================
// buildReplyContext Tests
// ============================================================================

describe('buildReplyContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /**
   * Requirement 7.2: THE Reply_Context SHALL include the full ticket thread
   * and top documentation matches for the customer's question
   */
  describe('Context Completeness', () => {
    it('should include full ticket thread in context', async () => {
      const ticket = createTicketWithMessages(
        { short_id: 'TKT-001', subject: 'Test subject' },
        [
          createMessage({ role: 'customer', content: 'Customer question' }),
          createMessage({ role: 'agent', content: 'Agent response' }),
        ]
      );

      const mockClient = createMockQmdClient([]);
      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.context).toContain('TKT-001');
      expect(result.context).toContain('Test subject');
      expect(result.context).toContain('Customer question');
      expect(result.context).toContain('Agent response');
    });

    it('should include documentation search results in context', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'How do I configure the API?' }),
      ]);

      const searchResults = [
        createSearchResult({ file: 'docs/api-config.md', snippet: 'API configuration guide' }),
        createSearchResult({ file: 'docs/setup.md', snippet: 'Setup instructions' }),
      ];

      const mockClient = createMockQmdClient(searchResults);
      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.context).toContain('## Relevant Documentation');
      expect(result.context).toContain('docs/api-config.md');
      expect(result.context).toContain('API configuration guide');
      expect(result.context).toContain('docs/setup.md');
      expect(result.context).toContain('Setup instructions');
    });

    it('should search using customer question', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'How do I reset my password?' }),
      ]);

      const mockClient = createMockQmdClient([]);
      await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(mockClient.search).toHaveBeenCalledWith(
        'How do I reset my password?',
        undefined
      );
    });

    it('should return search results in result object', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const searchResults = [
        createSearchResult({ file: 'doc1.md' }),
        createSearchResult({ file: 'doc2.md' }),
      ];

      const mockClient = createMockQmdClient(searchResults);
      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.searchResults).toHaveLength(2);
      expect(result.searchResults[0].file).toBe('doc1.md');
      expect(result.searchResults[1].file).toBe('doc2.md');
    });

    it('should return the search query used', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'My specific question' }),
      ]);

      const mockClient = createMockQmdClient([]);
      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.searchQuery).toBe('My specific question');
    });
  });

  describe('Options', () => {
    it('should limit doc results to maxDocResults', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const manyResults = Array.from({ length: 10 }, (_, i) =>
        createSearchResult({ file: `doc${i}.md` })
      );

      const mockClient = createMockQmdClient(manyResults);
      const result = await buildReplyContext(ticket, {
        qmdClient: mockClient,
        maxDocResults: 3,
      });

      expect(result.searchResults).toHaveLength(3);
    });

    it('should use default maxDocResults of 5', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const manyResults = Array.from({ length: 10 }, (_, i) =>
        createSearchResult({ file: `doc${i}.md` })
      );

      const mockClient = createMockQmdClient(manyResults);
      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.searchResults).toHaveLength(5);
    });

    it('should pass docsDir to qmd search', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const mockClient = createMockQmdClient([]);
      await buildReplyContext(ticket, {
        qmdClient: mockClient,
        docsDir: '/custom/docs/path',
      });

      expect(mockClient.search).toHaveBeenCalledWith('Question', '/custom/docs/path');
    });

    it('should skip doc search when includeDocSearch is false', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const mockClient = createMockQmdClient([]);
      const result = await buildReplyContext(ticket, {
        qmdClient: mockClient,
        includeDocSearch: false,
      });

      expect(mockClient.search).not.toHaveBeenCalled();
      expect(result.searchResults).toHaveLength(0);
    });
  });

  describe('Error Handling', () => {
    it('should handle QmdNotInstalledError gracefully', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const mockClient = new QmdClient();
      vi.spyOn(mockClient, 'search').mockRejectedValue(new QmdNotInstalledError());

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.warnings).toContain('qmd is not installed. Documentation search skipped.');
      expect(result.searchResults).toHaveLength(0);
      expect(result.context).toBeDefined();
    });

    it('should handle NoDocsIndexedError gracefully', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const mockClient = new QmdClient();
      vi.spyOn(mockClient, 'search').mockRejectedValue(new NoDocsIndexedError());

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.warnings).toContain(
        'No documentation indexed. Run `sopranos docs sync` to index docs.'
      );
      expect(result.searchResults).toHaveLength(0);
    });

    it('should handle generic search errors gracefully', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'Question' }),
      ]);

      const mockClient = new QmdClient();
      vi.spyOn(mockClient, 'search').mockRejectedValue(new Error('Network error'));

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.warnings).toContain('Documentation search failed: Network error');
      expect(result.searchResults).toHaveLength(0);
    });
  });

  describe('Context Format', () => {
    it('should include header explaining the context', async () => {
      const ticket = createTicketWithMessages({}, []);
      const mockClient = createMockQmdClient([]);

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.context).toContain('# Support Ticket Context');
      expect(result.context).toContain('helping draft a reply');
    });

    it('should include instructions for OpenCode', async () => {
      const ticket = createTicketWithMessages({}, []);
      const mockClient = createMockQmdClient([]);

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.context).toContain('## Instructions');
      expect(result.context).toContain('draft a helpful, professional reply');
    });

    it('should show search query in documentation section', async () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer', content: 'How do I use the API?' }),
      ]);

      const searchResults = [createSearchResult()];
      const mockClient = createMockQmdClient(searchResults);

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.context).toContain('How do I use the API?');
    });

    it('should return the original ticket in result', async () => {
      const ticket = createTicketWithMessages({ short_id: 'TKT-999' }, []);
      const mockClient = createMockQmdClient([]);

      const result = await buildReplyContext(ticket, { qmdClient: mockClient });

      expect(result.ticket).toBe(ticket);
      expect(result.ticket.short_id).toBe('TKT-999');
    });
  });
});

// ============================================================================
// createContextBuilder Tests
// ============================================================================

describe('createContextBuilder', () => {
  it('should create a function with preset options', async () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({ role: 'customer', content: 'Question' }),
    ]);

    const mockClient = createMockQmdClient([]);
    const builder = createContextBuilder({
      qmdClient: mockClient,
      maxDocResults: 2,
    });

    const result = await builder(ticket);

    expect(result.context).toBeDefined();
    expect(mockClient.search).toHaveBeenCalled();
  });

  it('should allow overriding preset options', async () => {
    const ticket = createTicketWithMessages({}, [
      createMessage({ role: 'customer', content: 'Question' }),
    ]);

    const mockClient1 = createMockQmdClient([]);
    const mockClient2 = createMockQmdClient([createSearchResult()]);

    const builder = createContextBuilder({ qmdClient: mockClient1 });
    const result = await builder(ticket, { qmdClient: mockClient2 });

    expect(mockClient1.search).not.toHaveBeenCalled();
    expect(mockClient2.search).toHaveBeenCalled();
    expect(result.searchResults).toHaveLength(1);
  });
});
