import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LocalCache,
  createLocalCache,
  createLocalCacheWithPath,
  LocalTicket,
  LocalMessage,
} from '../../src/lib/cache.js';
import type { TicketWithMessages, Message } from '../../src/lib/api.js';

/**
 * Unit tests for LocalCache
 * Tests Requirements: 8.2, 8.3
 */
describe('LocalCache', () => {
  let testDir: string;
  let dbPath: string;
  let cache: LocalCache;

  // Create a valid test ticket
  const createTestTicket = (overrides: Partial<TicketWithMessages> = {}): TicketWithMessages => ({
    id: `ticket_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    project_id: 'proj_123',
    short_id: 'T-001',
    subject: 'Test Ticket',
    status: 'open',
    priority: 'normal',
    channel: 'email',
    customer_email: 'customer@example.com',
    customer_name: 'Test Customer',
    tags: ['support', 'test'],
    assigned_to: null,
    metadata: { source: 'test' },
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T12:00:00Z',
    resolved_at: null,
    messages: [],
    ...overrides,
  });

  // Create a valid test message
  const createTestMessage = (ticketId: string, overrides: Partial<Message> = {}): Message => ({
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    ticket_id: ticketId,
    role: 'customer',
    content: 'Test message content',
    content_html: '<p>Test message content</p>',
    sender_email: 'customer@example.com',
    sender_name: 'Test Customer',
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-01T00:00:00Z',
    ...overrides,
  });

  beforeEach(async () => {
    // Create a unique temp directory for each test
    testDir = join(tmpdir(), `sopranos-cache-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
    dbPath = join(testDir, 'local.db');
    cache = new LocalCache(dbPath);
    await cache.init();
  });

  afterEach(async () => {
    // Close the database and clean up
    cache.close();
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  describe('constructor and init', () => {
    it('should create database at the specified path', async () => {
      expect(cache.dbPath).toBe(dbPath);
      
      // Verify the database file exists
      const stats = await fs.stat(dbPath);
      expect(stats.isFile()).toBe(true);
    });

    it('should create database directory if it does not exist', async () => {
      const nestedPath = join(testDir, 'nested', 'dir', 'local.db');
      const nestedCache = new LocalCache(nestedPath);
      
      await nestedCache.init();
      
      const stats = await fs.stat(nestedPath);
      expect(stats.isFile()).toBe(true);
      
      nestedCache.close();
    });

    it('should throw error if methods called before init', async () => {
      const uninitCache = new LocalCache(join(testDir, 'uninit.db'));
      
      await expect(uninitCache.getTickets()).rejects.toThrow('LocalCache not initialized');
    });
  });

  describe('getTickets', () => {
    it('should return empty array when no tickets exist', async () => {
      const tickets = await cache.getTickets();
      expect(tickets).toEqual([]);
    });

    it('should return all tickets ordered by updated_at descending', async () => {
      const ticket1 = createTestTicket({
        id: 'ticket_1',
        short_id: 'T-001',
        updated_at: '2024-01-01T00:00:00Z',
      });
      const ticket2 = createTestTicket({
        id: 'ticket_2',
        short_id: 'T-002',
        updated_at: '2024-01-02T00:00:00Z',
      });
      const ticket3 = createTestTicket({
        id: 'ticket_3',
        short_id: 'T-003',
        updated_at: '2024-01-01T12:00:00Z',
      });

      await cache.upsertTickets([ticket1, ticket2, ticket3]);

      const tickets = await cache.getTickets();
      
      expect(tickets).toHaveLength(3);
      expect(tickets[0].id).toBe('ticket_2'); // Most recent
      expect(tickets[1].id).toBe('ticket_3');
      expect(tickets[2].id).toBe('ticket_1'); // Oldest
    });
  });

  describe('getTicket', () => {
    it('should return null for non-existent ticket', async () => {
      const ticket = await cache.getTicket('non_existent');
      expect(ticket).toBeNull();
    });

    it('should return ticket with all messages', async () => {
      const ticketData = createTestTicket({ id: 'ticket_with_messages' });
      const message1 = createTestMessage(ticketData.id, {
        id: 'msg_1',
        created_at: '2024-01-01T00:00:00Z',
      });
      const message2 = createTestMessage(ticketData.id, {
        id: 'msg_2',
        role: 'agent',
        created_at: '2024-01-01T01:00:00Z',
      });
      ticketData.messages = [message1, message2];

      await cache.upsertTickets([ticketData]);

      const ticket = await cache.getTicket('ticket_with_messages');
      
      expect(ticket).not.toBeNull();
      expect(ticket!.id).toBe('ticket_with_messages');
      expect(ticket!.messages).toHaveLength(2);
      expect(ticket!.messages[0].id).toBe('msg_1'); // Ordered by created_at
      expect(ticket!.messages[1].id).toBe('msg_2');
    });

    it('should return ticket with empty messages array if no messages', async () => {
      const ticketData = createTestTicket({ id: 'ticket_no_messages' });

      await cache.upsertTickets([ticketData]);

      const ticket = await cache.getTicket('ticket_no_messages');
      
      expect(ticket).not.toBeNull();
      expect(ticket!.messages).toEqual([]);
    });
  });

  describe('upsertTickets', () => {
    /**
     * Requirement 8.2: THE Pull_Operation SHALL store fetched tickets in the local SQLite cache
     */
    it('should insert new tickets', async () => {
      const ticket = createTestTicket({ id: 'new_ticket' });

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('new_ticket');
      expect(stored).not.toBeNull();
      expect(stored!.subject).toBe(ticket.subject);
      expect(stored!.status).toBe(ticket.status);
    });

    it('should update existing tickets', async () => {
      const ticket = createTestTicket({ id: 'update_ticket', subject: 'Original' });
      await cache.upsertTickets([ticket]);

      ticket.subject = 'Updated';
      ticket.status = 'closed';
      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('update_ticket');
      expect(stored!.subject).toBe('Updated');
      expect(stored!.status).toBe('closed');
    });

    /**
     * Requirement 8.3: THE Local_Cache SHALL mirror the server schema for tickets and messages tables
     */
    it('should preserve all ticket fields', async () => {
      const ticket = createTestTicket({
        id: 'full_ticket',
        project_id: 'proj_456',
        short_id: 'T-999',
        subject: 'Full Test',
        status: 'pending',
        priority: 'high',
        channel: 'api',
        customer_email: 'test@test.com',
        customer_name: 'Full Name',
        tags: ['tag1', 'tag2', 'tag3'],
        assigned_to: 'agent_123',
        metadata: { key: 'value', nested: { a: 1 } },
        created_at: '2024-06-01T10:00:00Z',
        updated_at: '2024-06-02T15:30:00Z',
        resolved_at: '2024-06-02T15:30:00Z',
      });

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('full_ticket');
      expect(stored!.project_id).toBe('proj_456');
      expect(stored!.short_id).toBe('T-999');
      expect(stored!.subject).toBe('Full Test');
      expect(stored!.status).toBe('pending');
      expect(stored!.priority).toBe('high');
      expect(stored!.channel).toBe('api');
      expect(stored!.customer_email).toBe('test@test.com');
      expect(stored!.customer_name).toBe('Full Name');
      expect(stored!.tags).toEqual(['tag1', 'tag2', 'tag3']);
      expect(stored!.assigned_to).toBe('agent_123');
      expect(stored!.metadata).toEqual({ key: 'value', nested: { a: 1 } });
      expect(stored!.created_at).toBe('2024-06-01T10:00:00Z');
      expect(stored!.updated_at).toBe('2024-06-02T15:30:00Z');
      expect(stored!.resolved_at).toBe('2024-06-02T15:30:00Z');
    });

    it('should preserve all message fields', async () => {
      const ticket = createTestTicket({ id: 'msg_fields_ticket' });
      const message = createTestMessage(ticket.id, {
        id: 'full_message',
        role: 'agent',
        content: 'Full message content',
        content_html: '<p>Full message content</p>',
        sender_email: 'agent@example.com',
        sender_name: 'Agent Name',
        email_message_id: '<msg123@example.com>',
        metadata: { attachment: true },
        created_at: '2024-06-01T12:00:00Z',
      });
      ticket.messages = [message];

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('msg_fields_ticket');
      const storedMsg = stored!.messages[0];
      expect(storedMsg.id).toBe('full_message');
      expect(storedMsg.role).toBe('agent');
      expect(storedMsg.content).toBe('Full message content');
      expect(storedMsg.content_html).toBe('<p>Full message content</p>');
      expect(storedMsg.sender_email).toBe('agent@example.com');
      expect(storedMsg.sender_name).toBe('Agent Name');
      expect(storedMsg.email_message_id).toBe('<msg123@example.com>');
      expect(storedMsg.metadata).toEqual({ attachment: true });
      expect(storedMsg.created_at).toBe('2024-06-01T12:00:00Z');
      expect(storedMsg.synced).toBe(true); // Server messages are synced
    });

    it('should handle multiple tickets in one call', async () => {
      const tickets = [
        createTestTicket({ id: 'batch_1' }),
        createTestTicket({ id: 'batch_2' }),
        createTestTicket({ id: 'batch_3' }),
      ];

      await cache.upsertTickets(tickets);

      const stored = await cache.getTickets();
      expect(stored).toHaveLength(3);
    });

    it('should handle null values correctly', async () => {
      const ticket = createTestTicket({
        id: 'null_values',
        customer_email: null,
        customer_name: null,
        assigned_to: null,
        resolved_at: null,
      });

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('null_values');
      expect(stored!.customer_email).toBeNull();
      expect(stored!.customer_name).toBeNull();
      expect(stored!.assigned_to).toBeNull();
      expect(stored!.resolved_at).toBeNull();
    });
  });

  describe('addLocalMessage', () => {
    it('should add a local message to a ticket', async () => {
      const ticket = createTestTicket({ id: 'local_msg_ticket' });
      await cache.upsertTickets([ticket]);

      const message = await cache.addLocalMessage('local_msg_ticket', {
        id: 'local_msg_1',
        ticket_id: 'local_msg_ticket',
        role: 'draft',
        content: 'Draft reply content',
        content_html: null,
        sender_email: 'agent@example.com',
        sender_name: 'Agent',
        email_message_id: null,
        metadata: {},
        created_at: new Date().toISOString(),
      });

      expect(message.local_id).toBeDefined();
      expect(message.local_id).toMatch(/^local_/);
      expect(message.synced).toBe(false);
    });

    it('should mark local messages as unsynced', async () => {
      const ticket = createTestTicket({ id: 'unsynced_ticket' });
      await cache.upsertTickets([ticket]);

      await cache.addLocalMessage('unsynced_ticket', {
        id: 'unsynced_msg',
        ticket_id: 'unsynced_ticket',
        role: 'draft',
        content: 'Unsynced content',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: new Date().toISOString(),
      });

      const pending = await cache.getPendingMessages();
      expect(pending).toHaveLength(1);
      expect(pending[0].synced).toBe(false);
    });
  });

  describe('getPendingMessages', () => {
    it('should return empty array when no pending messages', async () => {
      const pending = await cache.getPendingMessages();
      expect(pending).toEqual([]);
    });

    it('should return only unsynced messages', async () => {
      const ticket = createTestTicket({ id: 'pending_ticket' });
      const serverMessage = createTestMessage(ticket.id, { id: 'server_msg' });
      ticket.messages = [serverMessage];
      await cache.upsertTickets([ticket]);

      // Add a local message (unsynced)
      await cache.addLocalMessage('pending_ticket', {
        id: 'local_pending',
        ticket_id: 'pending_ticket',
        role: 'draft',
        content: 'Pending content',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: new Date().toISOString(),
      });

      const pending = await cache.getPendingMessages();
      expect(pending).toHaveLength(1);
      expect(pending[0].content).toBe('Pending content');
    });

    it('should order pending messages by created_at', async () => {
      const ticket = createTestTicket({ id: 'ordered_ticket' });
      await cache.upsertTickets([ticket]);

      await cache.addLocalMessage('ordered_ticket', {
        id: 'msg_later',
        ticket_id: 'ordered_ticket',
        role: 'draft',
        content: 'Later message',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: '2024-01-02T00:00:00Z',
      });

      await cache.addLocalMessage('ordered_ticket', {
        id: 'msg_earlier',
        ticket_id: 'ordered_ticket',
        role: 'draft',
        content: 'Earlier message',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: '2024-01-01T00:00:00Z',
      });

      const pending = await cache.getPendingMessages();
      expect(pending).toHaveLength(2);
      expect(pending[0].content).toBe('Earlier message');
      expect(pending[1].content).toBe('Later message');
    });
  });

  describe('markMessageSynced', () => {
    it('should mark a message as synced by id', async () => {
      const ticket = createTestTicket({ id: 'sync_ticket' });
      await cache.upsertTickets([ticket]);

      const message = await cache.addLocalMessage('sync_ticket', {
        id: 'to_sync',
        ticket_id: 'sync_ticket',
        role: 'draft',
        content: 'To be synced',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: new Date().toISOString(),
      });

      await cache.markMessageSynced(message.id);

      const pending = await cache.getPendingMessages();
      expect(pending).toHaveLength(0);
    });

    it('should mark a message as synced by local_id', async () => {
      const ticket = createTestTicket({ id: 'sync_local_ticket' });
      await cache.upsertTickets([ticket]);

      const message = await cache.addLocalMessage('sync_local_ticket', {
        id: 'to_sync_local',
        ticket_id: 'sync_local_ticket',
        role: 'draft',
        content: 'To be synced by local_id',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: new Date().toISOString(),
      });

      await cache.markMessageSynced(message.local_id);

      const pending = await cache.getPendingMessages();
      expect(pending).toHaveLength(0);
    });
  });

  describe('sync timestamps', () => {
    it('should return null when no sync timestamp set', async () => {
      const timestamp = await cache.getLastSyncTimestamp();
      expect(timestamp).toBeNull();
    });

    it('should set and get sync timestamp', async () => {
      const timestamp = '2024-06-15T10:30:00Z';
      
      await cache.setLastSyncTimestamp(timestamp);
      
      const stored = await cache.getLastSyncTimestamp();
      expect(stored).toBe(timestamp);
    });

    it('should update existing sync timestamp', async () => {
      await cache.setLastSyncTimestamp('2024-01-01T00:00:00Z');
      await cache.setLastSyncTimestamp('2024-06-15T10:30:00Z');
      
      const stored = await cache.getLastSyncTimestamp();
      expect(stored).toBe('2024-06-15T10:30:00Z');
    });
  });

  describe('factory functions', () => {
    it('createLocalCache should create cache with default path', () => {
      const defaultCache = createLocalCache();
      expect(defaultCache.dbPath).toContain('.sopranos');
      expect(defaultCache.dbPath).toContain('local.db');
    });

    it('createLocalCacheWithPath should create cache with custom path', () => {
      const customPath = '/custom/path/cache.db';
      const customCache = createLocalCacheWithPath(customPath);
      expect(customCache.dbPath).toBe(customPath);
    });
  });

  describe('edge cases', () => {
    it('should handle empty tags array', async () => {
      const ticket = createTestTicket({ id: 'empty_tags', tags: [] });
      
      await cache.upsertTickets([ticket]);
      
      const stored = await cache.getTicket('empty_tags');
      expect(stored!.tags).toEqual([]);
    });

    it('should handle empty metadata object', async () => {
      const ticket = createTestTicket({ id: 'empty_meta', metadata: {} });
      
      await cache.upsertTickets([ticket]);
      
      const stored = await cache.getTicket('empty_meta');
      expect(stored!.metadata).toEqual({});
    });

    it('should handle special characters in content', async () => {
      const ticket = createTestTicket({ id: 'special_chars' });
      const message = createTestMessage(ticket.id, {
        id: 'special_msg',
        content: 'Special chars: "quotes" <tags> & ampersand \' apostrophe',
      });
      ticket.messages = [message];

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('special_chars');
      expect(stored!.messages[0].content).toBe(
        'Special chars: "quotes" <tags> & ampersand \' apostrophe'
      );
    });

    it('should handle unicode characters', async () => {
      const ticket = createTestTicket({
        id: 'unicode_ticket',
        subject: 'Unicode: 日本語 🚀 émojis',
      });

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('unicode_ticket');
      expect(stored!.subject).toBe('Unicode: 日本語 🚀 émojis');
    });

    it('should handle very long content', async () => {
      const longContent = 'x'.repeat(100000);
      const ticket = createTestTicket({ id: 'long_content' });
      const message = createTestMessage(ticket.id, {
        id: 'long_msg',
        content: longContent,
      });
      ticket.messages = [message];

      await cache.upsertTickets([ticket]);

      const stored = await cache.getTicket('long_content');
      expect(stored!.messages[0].content).toBe(longContent);
    });
  });
});
