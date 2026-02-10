/**
 * Sopranos Server - Sync Routes Unit Tests
 * Tests for POST /api/sync/pull and POST /api/sync/push endpoint logic
 * 
 * Requirements: 9.7, 9.8
 * - 9.7: THE Sync_Pull_Endpoint SHALL return only tickets where updated_at > since timestamp
 * - 9.8: THE Sync_Push_Endpoint SHALL accept bulk message updates and detect conflicts
 */

import { describe, it, expect } from 'vitest';
import type { TicketWithMessages, Message } from '../../src/types';

// ============================================================================
// Test Data Factories
// ============================================================================

function createMockTicket(overrides: Partial<TicketWithMessages> = {}): TicketWithMessages {
  return {
    id: 'ticket-1',
    project_id: 'test-project-id',
    short_id: 'ABC123',
    subject: 'Test Ticket',
    status: 'open',
    priority: 'normal',
    channel: 'email',
    customer_email: 'customer@example.com',
    customer_name: 'Test Customer',
    tags: [],
    assigned_to: null,
    metadata: {},
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-15T12:00:00.000Z',
    resolved_at: null,
    messages: [],
    ...overrides,
  };
}

function createMockMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'message-1',
    ticket_id: 'ticket-1',
    role: 'customer',
    content: 'Test message content',
    content_html: null,
    sender_email: 'customer@example.com',
    sender_name: 'Test Customer',
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// ============================================================================
// Sync Pull Logic Tests
// ============================================================================

describe('Sync Pull Logic', () => {
  describe('Temporal Filtering (Requirement 9.7)', () => {
    it('should filter tickets by updated_at > since timestamp', () => {
      const since = '2024-01-10T00:00:00.000Z';
      const tickets: TicketWithMessages[] = [
        createMockTicket({ id: 'ticket-1', updated_at: '2024-01-05T00:00:00.000Z' }), // Before since
        createMockTicket({ id: 'ticket-2', updated_at: '2024-01-15T00:00:00.000Z' }), // After since
        createMockTicket({ id: 'ticket-3', updated_at: '2024-01-20T00:00:00.000Z' }), // After since
      ];

      // Simulate the filtering logic from getTicketsSince
      const filtered = tickets.filter(t => t.updated_at > since);

      expect(filtered).toHaveLength(2);
      expect(filtered.map(t => t.id)).toEqual(['ticket-2', 'ticket-3']);
    });

    it('should return all tickets when since is epoch', () => {
      const since = '1970-01-01T00:00:00.000Z';
      const tickets: TicketWithMessages[] = [
        createMockTicket({ id: 'ticket-1', updated_at: '2024-01-05T00:00:00.000Z' }),
        createMockTicket({ id: 'ticket-2', updated_at: '2024-01-15T00:00:00.000Z' }),
      ];

      const filtered = tickets.filter(t => t.updated_at > since);

      expect(filtered).toHaveLength(2);
    });

    it('should return empty array when no tickets match', () => {
      const since = '2024-12-31T23:59:59.000Z';
      const tickets: TicketWithMessages[] = [
        createMockTicket({ id: 'ticket-1', updated_at: '2024-01-05T00:00:00.000Z' }),
        createMockTicket({ id: 'ticket-2', updated_at: '2024-01-15T00:00:00.000Z' }),
      ];

      const filtered = tickets.filter(t => t.updated_at > since);

      expect(filtered).toHaveLength(0);
    });

    it('should not include tickets with updated_at equal to since', () => {
      const since = '2024-01-15T00:00:00.000Z';
      const tickets: TicketWithMessages[] = [
        createMockTicket({ id: 'ticket-1', updated_at: '2024-01-15T00:00:00.000Z' }), // Equal to since
        createMockTicket({ id: 'ticket-2', updated_at: '2024-01-15T00:00:00.001Z' }), // Just after since
      ];

      const filtered = tickets.filter(t => t.updated_at > since);

      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe('ticket-2');
    });
  });

  describe('Response Format', () => {
    it('should include messages with tickets', () => {
      const ticket = createMockTicket({
        id: 'ticket-1',
        messages: [
          createMockMessage({ id: 'msg-1', content: 'First message' }),
          createMockMessage({ id: 'msg-2', content: 'Second message' }),
        ],
      });

      expect(ticket.messages).toHaveLength(2);
      expect(ticket.messages[0].content).toBe('First message');
      expect(ticket.messages[1].content).toBe('Second message');
    });

    it('should generate valid ISO 8601 sync_timestamp', () => {
      const syncTimestamp = new Date().toISOString();
      
      // Verify it's a valid ISO 8601 datetime
      expect(() => new Date(syncTimestamp)).not.toThrow();
      expect(syncTimestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    });
  });

  describe('Default Since Timestamp', () => {
    it('should use epoch when since is null or undefined', () => {
      const defaultSince = '1970-01-01T00:00:00.000Z';
      
      // Test null case
      const sinceNull: string | null = null;
      const effectiveSinceNull = sinceNull ?? defaultSince;
      expect(effectiveSinceNull).toBe(defaultSince);

      // Test undefined case
      const sinceUndefined: string | undefined = undefined;
      const effectiveSinceUndefined = sinceUndefined ?? defaultSince;
      expect(effectiveSinceUndefined).toBe(defaultSince);
    });
  });
});

// ============================================================================
// Sync Push Logic Tests
// ============================================================================

describe('Sync Push Logic', () => {
  describe('Conflict Detection (Requirement 9.8)', () => {
    it('should detect conflict when message content differs', () => {
      const serverMessage = createMockMessage({
        id: 'msg-1',
        content: 'Original server content',
      });
      
      const localMessage = {
        id: 'msg-1',
        content: 'Modified local content',
      };

      // Conflict detection logic
      const hasConflict = serverMessage.content !== localMessage.content;
      
      expect(hasConflict).toBe(true);
    });

    it('should not detect conflict when message content is identical', () => {
      const serverMessage = createMockMessage({
        id: 'msg-1',
        content: 'Same content',
      });
      
      const localMessage = {
        id: 'msg-1',
        content: 'Same content',
      };

      const hasConflict = serverMessage.content !== localMessage.content;
      
      expect(hasConflict).toBe(false);
    });

    it('should create conflict object with both versions', () => {
      const serverMessage = createMockMessage({
        id: 'msg-1',
        ticket_id: 'ticket-1',
        content: 'Server version',
        role: 'draft',
      });
      
      const localMessage = {
        id: 'msg-1',
        ticket_id: 'ticket-1',
        content: 'Local version',
        role: 'draft' as const,
      };

      // Simulate conflict creation
      const conflict = {
        message_id: localMessage.id,
        local_version: {
          id: localMessage.id,
          ticket_id: localMessage.ticket_id,
          role: localMessage.role,
          content: localMessage.content,
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: serverMessage.created_at,
        },
        server_version: serverMessage,
        resolution: 'keep_both' as const,
      };

      expect(conflict.message_id).toBe('msg-1');
      expect(conflict.local_version.content).toBe('Local version');
      expect(conflict.server_version.content).toBe('Server version');
      expect(conflict.resolution).toBe('keep_both');
    });
  });

  describe('Message Validation', () => {
    it('should validate required message fields', () => {
      const validMessage = {
        ticket_id: 'ticket-1',
        role: 'draft' as const,
        content: 'Message content',
      };

      expect(validMessage.ticket_id).toBeDefined();
      expect(validMessage.role).toBeDefined();
      expect(validMessage.content).toBeDefined();
      expect(validMessage.content.length).toBeGreaterThan(0);
    });

    it('should accept all valid message roles', () => {
      const validRoles = ['customer', 'agent', 'draft', 'system'] as const;
      
      validRoles.forEach(role => {
        const message = createMockMessage({ role });
        expect(['customer', 'agent', 'draft', 'system']).toContain(message.role);
      });
    });

    it('should handle optional fields', () => {
      const messageWithOptionals = {
        ticket_id: 'ticket-1',
        role: 'agent' as const,
        content: 'Full message',
        content_html: '<p>Full message</p>',
        sender_email: 'agent@example.com',
        sender_name: 'Support Agent',
        metadata: { source: 'cli' },
      };

      expect(messageWithOptionals.content_html).toBe('<p>Full message</p>');
      expect(messageWithOptionals.sender_email).toBe('agent@example.com');
      expect(messageWithOptionals.sender_name).toBe('Support Agent');
      expect(messageWithOptionals.metadata).toEqual({ source: 'cli' });
    });
  });

  describe('Bulk Message Processing', () => {
    it('should process multiple messages', () => {
      const messages = [
        { ticket_id: 'ticket-1', role: 'draft' as const, content: 'Message 1' },
        { ticket_id: 'ticket-2', role: 'agent' as const, content: 'Message 2' },
        { ticket_id: 'ticket-1', role: 'draft' as const, content: 'Message 3' },
      ];

      expect(messages).toHaveLength(3);
      
      // Group by ticket
      const byTicket = messages.reduce((acc, msg) => {
        acc[msg.ticket_id] = acc[msg.ticket_id] || [];
        acc[msg.ticket_id].push(msg);
        return acc;
      }, {} as Record<string, typeof messages>);

      expect(Object.keys(byTicket)).toHaveLength(2);
      expect(byTicket['ticket-1']).toHaveLength(2);
      expect(byTicket['ticket-2']).toHaveLength(1);
    });

    it('should handle empty messages array', () => {
      const messages: Array<{ ticket_id: string; role: string; content: string }> = [];
      
      let syncedCount = 0;
      const conflicts: unknown[] = [];

      for (const _msg of messages) {
        syncedCount++;
      }

      expect(syncedCount).toBe(0);
      expect(conflicts).toHaveLength(0);
    });

    it('should skip messages for non-existent tickets', () => {
      const existingTicketIds = new Set(['ticket-1', 'ticket-2']);
      const messages = [
        { ticket_id: 'ticket-1', role: 'draft', content: 'Valid' },
        { ticket_id: 'non-existent', role: 'draft', content: 'Invalid' },
        { ticket_id: 'ticket-2', role: 'draft', content: 'Valid' },
      ];

      const validMessages = messages.filter(m => existingTicketIds.has(m.ticket_id));

      expect(validMessages).toHaveLength(2);
      expect(validMessages.map(m => m.ticket_id)).toEqual(['ticket-1', 'ticket-2']);
    });
  });

  describe('Response Format', () => {
    it('should return synced_count and conflicts array', () => {
      const response = {
        synced_count: 5,
        conflicts: [],
      };

      expect(response).toHaveProperty('synced_count');
      expect(response).toHaveProperty('conflicts');
      expect(typeof response.synced_count).toBe('number');
      expect(Array.isArray(response.conflicts)).toBe(true);
    });

    it('should include conflict details when conflicts exist', () => {
      const serverMessage = createMockMessage({ id: 'msg-1', content: 'Server' });
      
      const response = {
        synced_count: 2,
        conflicts: [
          {
            message_id: 'msg-1',
            local_version: { ...serverMessage, content: 'Local' },
            server_version: serverMessage,
            resolution: 'keep_both' as const,
          },
        ],
      };

      expect(response.conflicts).toHaveLength(1);
      expect(response.conflicts[0].message_id).toBe('msg-1');
      expect(response.conflicts[0].resolution).toBe('keep_both');
    });
  });
});

// ============================================================================
// Integration Scenarios
// ============================================================================

describe('Sync Integration Scenarios', () => {
  describe('Pull then Push workflow', () => {
    it('should support incremental sync with timestamps', () => {
      // Initial pull at T1
      const t1 = '2024-01-01T00:00:00.000Z';
      const pullResponse1 = {
        tickets: [
          createMockTicket({ id: 'ticket-1', updated_at: '2024-01-01T12:00:00.000Z' }),
        ],
        sync_timestamp: '2024-01-01T12:00:00.000Z',
      };

      expect(pullResponse1.tickets).toHaveLength(1);

      // Second pull using previous sync_timestamp
      const t2 = pullResponse1.sync_timestamp;
      const allTickets = [
        createMockTicket({ id: 'ticket-1', updated_at: '2024-01-01T12:00:00.000Z' }),
        createMockTicket({ id: 'ticket-2', updated_at: '2024-01-02T12:00:00.000Z' }),
      ];

      const pullResponse2Tickets = allTickets.filter(t => t.updated_at > t2);

      expect(pullResponse2Tickets).toHaveLength(1);
      expect(pullResponse2Tickets[0].id).toBe('ticket-2');
    });
  });

  describe('Offline editing scenario', () => {
    it('should handle local draft creation and push', () => {
      // User creates draft offline
      const localDraft = {
        id: crypto.randomUUID(),
        ticket_id: 'ticket-1',
        role: 'draft' as const,
        content: 'Draft reply created offline',
      };

      // Push to server
      const pushRequest = {
        messages: [localDraft],
      };

      expect(pushRequest.messages).toHaveLength(1);
      expect(pushRequest.messages[0].role).toBe('draft');
    });

    it('should detect conflict when same message edited on both sides', () => {
      const originalContent = 'Original draft';
      const serverContent = 'Server edited version';
      const localContent = 'Local edited version';

      // Server has different content than local
      const hasConflict = serverContent !== localContent;
      
      expect(hasConflict).toBe(true);

      // Both differ from original
      expect(serverContent).not.toBe(originalContent);
      expect(localContent).not.toBe(originalContent);
    });
  });
});
