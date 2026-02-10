import { describe, it, expect } from 'vitest';
import {
  formatTicketList,
  formatTicketThread,
  formatSearchResults,
  formatMessage,
  formatDate,
  formatRelativeTime,
  truncate,
  padEnd,
  type SearchResult,
} from '../../src/lib/formatters.js';
import type { Ticket, Message, TicketWithMessages } from '../../src/lib/api.js';

/**
 * Unit tests for Display Formatters
 * Tests Requirements: 5.2, 5.4, 6.2
 */

// ============================================================================
// Test Data Factories
// ============================================================================

function createTicket(overrides: Partial<Ticket> = {}): Ticket {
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
    ...overrides,
  };
}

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
  ticketOverrides: Partial<Ticket> = {},
  messages: Message[] = []
): TicketWithMessages {
  return {
    ...createTicket(ticketOverrides),
    messages,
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
// Utility Function Tests
// ============================================================================

describe('Utility Functions', () => {
  describe('truncate', () => {
    it('should not truncate strings shorter than max length', () => {
      expect(truncate('hello', 10)).toBe('hello');
    });

    it('should truncate strings longer than max length with ellipsis', () => {
      expect(truncate('hello world', 8)).toBe('hello...');
    });

    it('should handle exact length strings', () => {
      expect(truncate('hello', 5)).toBe('hello');
    });

    it('should handle empty strings', () => {
      expect(truncate('', 10)).toBe('');
    });
  });

  describe('padEnd', () => {
    it('should pad strings shorter than width', () => {
      expect(padEnd('hi', 5)).toBe('hi   ');
    });

    it('should not pad strings equal to width', () => {
      expect(padEnd('hello', 5)).toBe('hello');
    });

    it('should not truncate strings longer than width', () => {
      expect(padEnd('hello world', 5)).toBe('hello world');
    });
  });

  describe('formatDate', () => {
    it('should format ISO date strings', () => {
      const result = formatDate('2024-01-15T10:30:00Z');
      expect(result).toMatch(/2024-01-15/);
    });

    it('should return original string for invalid dates', () => {
      expect(formatDate('not a date')).toBe('not a date');
    });

    it('should handle empty strings', () => {
      expect(formatDate('')).toBe('');
    });
  });

  describe('formatRelativeTime', () => {
    it('should return "just now" for very recent times', () => {
      const now = new Date().toISOString();
      expect(formatRelativeTime(now)).toBe('just now');
    });

    it('should return original string for invalid dates', () => {
      expect(formatRelativeTime('invalid')).toBe('invalid');
    });
  });
});

// ============================================================================
// formatTicketList Tests
// ============================================================================

describe('formatTicketList', () => {
  /**
   * Requirement 5.2: THE Inbox_List SHALL display ticket short_id, subject, 
   * status, customer email, and created date for each ticket
   */
  describe('Required Fields', () => {
    it('should display short_id for each ticket', () => {
      const tickets = [createTicket({ short_id: 'TKT-001' })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('TKT-001');
    });

    it('should display subject for each ticket', () => {
      const tickets = [createTicket({ subject: 'My test subject' })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('My test subject');
    });

    it('should display status for each ticket', () => {
      const tickets = [createTicket({ status: 'open' })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('open');
    });

    it('should display customer_email for each ticket', () => {
      const tickets = [createTicket({ customer_email: 'test@example.com' })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('test@example.com');
    });

    it('should display created_at date for each ticket', () => {
      const tickets = [createTicket({ created_at: '2024-01-15T10:30:00Z' })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('2024-01-15');
    });

    it('should display all required fields together', () => {
      const ticket = createTicket({
        short_id: 'TKT-999',
        subject: 'Important issue',
        status: 'pending',
        customer_email: 'user@test.com',
        created_at: '2024-06-20T14:00:00Z',
      });
      const result = formatTicketList([ticket], { colors: false });
      
      expect(result).toContain('TKT-999');
      expect(result).toContain('Important issue');
      expect(result).toContain('pending');
      expect(result).toContain('user@test.com');
      expect(result).toContain('2024-06-20');
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty ticket list', () => {
      const result = formatTicketList([], { colors: false });
      
      expect(result).toContain('No tickets found');
    });

    it('should handle null customer_email', () => {
      const tickets = [createTicket({ customer_email: null })];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('N/A');
    });

    it('should truncate long subjects', () => {
      const longSubject = 'A'.repeat(100);
      const tickets = [createTicket({ subject: longSubject })];
      const result = formatTicketList(tickets, { colors: false, maxSubjectWidth: 20 });
      
      expect(result).toContain('...');
      expect(result).not.toContain(longSubject);
    });

    it('should handle multiple tickets', () => {
      const tickets = [
        createTicket({ short_id: 'TKT-001', subject: 'First ticket' }),
        createTicket({ short_id: 'TKT-002', subject: 'Second ticket' }),
        createTicket({ short_id: 'TKT-003', subject: 'Third ticket' }),
      ];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('TKT-001');
      expect(result).toContain('TKT-002');
      expect(result).toContain('TKT-003');
      expect(result).toContain('First ticket');
      expect(result).toContain('Second ticket');
      expect(result).toContain('Third ticket');
    });

    it('should display different statuses correctly', () => {
      const tickets = [
        createTicket({ short_id: 'TKT-001', status: 'open' }),
        createTicket({ short_id: 'TKT-002', status: 'closed' }),
        createTicket({ short_id: 'TKT-003', status: 'pending' }),
      ];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('open');
      expect(result).toContain('closed');
      expect(result).toContain('pending');
    });
  });

  describe('Formatting Options', () => {
    it('should include header row', () => {
      const tickets = [createTicket()];
      const result = formatTicketList(tickets, { colors: false });
      
      expect(result).toContain('ID');
      expect(result).toContain('Subject');
      expect(result).toContain('Status');
      expect(result).toContain('Customer');
      expect(result).toContain('Created');
    });

    it('should work with colors disabled', () => {
      const tickets = [createTicket()];
      const result = formatTicketList(tickets, { colors: false });
      
      // Should not contain ANSI escape codes
      expect(result).not.toContain('\x1b[');
    });

    it('should work with colors enabled', () => {
      const tickets = [createTicket()];
      const result = formatTicketList(tickets, { colors: true });
      
      // Should contain ANSI escape codes
      expect(result).toContain('\x1b[');
    });
  });
});

// ============================================================================
// formatTicketThread Tests
// ============================================================================

describe('formatTicketThread', () => {
  /**
   * Requirement 5.4: THE Ticket_View SHALL display each message with role, 
   * sender name, content, and timestamp
   */
  describe('Required Fields', () => {
    it('should display message role', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ role: 'customer' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Customer');
    });

    it('should display sender_name for each message', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ sender_name: 'Jane Smith' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Jane Smith');
    });

    it('should display content for each message', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ content: 'This is my message content.' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('This is my message content.');
    });

    it('should display created_at timestamp for each message', () => {
      // Use a date far enough in the past to show the actual date
      const ticket = createTicketWithMessages({}, [
        createMessage({ created_at: '2023-01-15T10:30:00Z' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      // Should contain either relative time or formatted date
      expect(result).toMatch(/2023-01-15|ago/);
    });

    it('should display all required fields for each message', () => {
      const message = createMessage({
        role: 'agent',
        sender_name: 'Support Agent',
        content: 'Thank you for contacting us.',
        created_at: '2023-06-20T14:00:00Z',
      });
      const ticket = createTicketWithMessages({}, [message]);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Agent');
      expect(result).toContain('Support Agent');
      expect(result).toContain('Thank you for contacting us.');
    });
  });

  describe('Ticket Header', () => {
    it('should display ticket short_id', () => {
      const ticket = createTicketWithMessages({ short_id: 'TKT-123' }, []);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('TKT-123');
    });

    it('should display ticket subject', () => {
      const ticket = createTicketWithMessages({ subject: 'Help needed' }, []);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Help needed');
    });

    it('should display ticket status', () => {
      const ticket = createTicketWithMessages({ status: 'pending' }, []);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('pending');
    });

    it('should display customer email', () => {
      const ticket = createTicketWithMessages({ customer_email: 'help@test.com' }, []);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('help@test.com');
    });
  });

  describe('Multiple Messages', () => {
    it('should display all messages in thread', () => {
      const messages = [
        createMessage({ role: 'customer', content: 'First message' }),
        createMessage({ role: 'agent', content: 'Second message' }),
        createMessage({ role: 'customer', content: 'Third message' }),
      ];
      const ticket = createTicketWithMessages({}, messages);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('First message');
      expect(result).toContain('Second message');
      expect(result).toContain('Third message');
    });

    it('should display different roles correctly', () => {
      const messages = [
        createMessage({ role: 'customer' }),
        createMessage({ role: 'agent' }),
        createMessage({ role: 'draft' }),
        createMessage({ role: 'system' }),
      ];
      const ticket = createTicketWithMessages({}, messages);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Customer');
      expect(result).toContain('Agent');
      expect(result).toContain('Draft');
      expect(result).toContain('System');
    });
  });

  describe('Edge Cases', () => {
    it('should handle ticket with no messages', () => {
      const ticket = createTicketWithMessages({}, []);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('No messages');
    });

    it('should handle message with null sender_name', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ sender_name: null, sender_email: 'fallback@test.com' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      // Should fall back to sender_email
      expect(result).toContain('fallback@test.com');
    });

    it('should handle message with null sender_name and sender_email', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ sender_name: null, sender_email: null }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      // Should show "Unknown"
      expect(result).toContain('Unknown');
    });

    it('should handle multi-line content', () => {
      const ticket = createTicketWithMessages({}, [
        createMessage({ content: 'Line 1\nLine 2\nLine 3' }),
      ]);
      const result = formatTicketThread(ticket, { colors: false });
      
      expect(result).toContain('Line 1');
      expect(result).toContain('Line 2');
      expect(result).toContain('Line 3');
    });

    it('should truncate content when option is set', () => {
      const longContent = 'A'.repeat(500);
      const ticket = createTicketWithMessages({}, [
        createMessage({ content: longContent }),
      ]);
      const result = formatTicketThread(ticket, { 
        colors: false, 
        truncateContent: true, 
        maxContentLength: 50 
      });
      
      expect(result).toContain('...');
      expect(result).not.toContain(longContent);
    });
  });
});

// ============================================================================
// formatMessage Tests
// ============================================================================

describe('formatMessage', () => {
  it('should format a single message with all fields', () => {
    const message = createMessage({
      role: 'customer',
      sender_name: 'Test User',
      content: 'Hello, I need help.',
    });
    const result = formatMessage(message, { colors: false });
    
    expect(result).toContain('Customer');
    expect(result).toContain('Test User');
    expect(result).toContain('Hello, I need help.');
  });

  it('should handle different roles', () => {
    const roles: Array<'customer' | 'agent' | 'draft' | 'system'> = ['customer', 'agent', 'draft', 'system'];
    
    for (const role of roles) {
      const message = createMessage({ role });
      const result = formatMessage(message, { colors: false });
      
      const expectedLabel = role.charAt(0).toUpperCase() + role.slice(1);
      expect(result).toContain(expectedLabel);
    }
  });
});

// ============================================================================
// formatSearchResults Tests
// ============================================================================

describe('formatSearchResults', () => {
  /**
   * Requirement 6.2: THE Search_Results SHALL display relevant documentation 
   * snippets with source file paths
   */
  describe('Required Fields', () => {
    it('should display file path for each result', () => {
      const results = [createSearchResult({ file: 'docs/api-reference.md' })];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('docs/api-reference.md');
    });

    it('should display snippet for each result', () => {
      const results = [createSearchResult({ snippet: 'This is the documentation snippet.' })];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('This is the documentation snippet.');
    });

    it('should display both file path and snippet together', () => {
      const searchResult = createSearchResult({
        file: 'docs/getting-started.md',
        snippet: 'Welcome to the getting started guide.',
      });
      const result = formatSearchResults([searchResult], { colors: false });
      
      expect(result).toContain('docs/getting-started.md');
      expect(result).toContain('Welcome to the getting started guide.');
    });
  });

  describe('Multiple Results', () => {
    it('should display all results', () => {
      const results = [
        createSearchResult({ file: 'docs/intro.md', snippet: 'Introduction content' }),
        createSearchResult({ file: 'docs/api.md', snippet: 'API documentation' }),
        createSearchResult({ file: 'docs/faq.md', snippet: 'Frequently asked questions' }),
      ];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('docs/intro.md');
      expect(result).toContain('docs/api.md');
      expect(result).toContain('docs/faq.md');
      expect(result).toContain('Introduction content');
      expect(result).toContain('API documentation');
      expect(result).toContain('Frequently asked questions');
    });

    it('should number results', () => {
      const results = [
        createSearchResult({ file: 'first.md' }),
        createSearchResult({ file: 'second.md' }),
        createSearchResult({ file: 'third.md' }),
      ];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('1.');
      expect(result).toContain('2.');
      expect(result).toContain('3.');
    });

    it('should show result count', () => {
      const results = [
        createSearchResult(),
        createSearchResult(),
        createSearchResult(),
      ];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('3 results');
    });

    it('should use singular for single result', () => {
      const results = [createSearchResult()];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('1 result');
      expect(result).not.toContain('1 results');
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty results', () => {
      const result = formatSearchResults([], { colors: false });
      
      expect(result).toContain('No results found');
    });

    it('should truncate long snippets', () => {
      const longSnippet = 'A'.repeat(500);
      const results = [createSearchResult({ snippet: longSnippet })];
      const result = formatSearchResults(results, { colors: false, maxSnippetLength: 50 });
      
      expect(result).toContain('...');
      expect(result).not.toContain(longSnippet);
    });

    it('should handle multi-line snippets', () => {
      const results = [createSearchResult({ snippet: 'Line 1\nLine 2\nLine 3' })];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('Line 1');
      expect(result).toContain('Line 2');
      expect(result).toContain('Line 3');
    });

    it('should trim whitespace from snippets', () => {
      const results = [createSearchResult({ snippet: '  trimmed content  ' })];
      const result = formatSearchResults(results, { colors: false });
      
      expect(result).toContain('trimmed content');
    });
  });

  describe('Formatting Options', () => {
    it('should work with colors disabled', () => {
      const results = [createSearchResult()];
      const result = formatSearchResults(results, { colors: false });
      
      // Should not contain ANSI escape codes
      expect(result).not.toContain('\x1b[');
    });

    it('should work with colors enabled', () => {
      const results = [createSearchResult()];
      const result = formatSearchResults(results, { colors: true });
      
      // Should contain ANSI escape codes
      expect(result).toContain('\x1b[');
    });
  });
});
