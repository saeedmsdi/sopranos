/**
 * Property-based tests for Local Cache Sync Integrity
 *
 * **Validates: Requirements 8.2, 8.5**
 *
 * Property 10: Local Cache Sync Integrity
 * *For any* pull operation, all tickets returned by the server SHALL be stored in the
 * local cache with matching field values. *For any* push operation, only messages with
 * `synced = false` SHALL be sent to the server.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalCache } from '../../src/lib/cache.js';
import type {
  TicketWithMessages,
  Message,
  TicketStatus,
  TicketPriority,
  TicketChannel,
  MessageRole,
} from '../../src/lib/api.js';

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Create a fresh cache instance for each property test iteration
 */
async function createFreshCache(): Promise<{ cache: LocalCache; cleanup: () => Promise<void> }> {
  const testDir = join(tmpdir(), `sopranos-cache-pbt-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(testDir, { recursive: true });
  const dbPath = join(testDir, 'local.db');
  const cache = new LocalCache(dbPath);
  await cache.init();

  const cleanup = async () => {
    cache.close();
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  };

  return { cache, cleanup };
}

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Arbitrary generator for ticket IDs
 */
const ticketIdArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 8, maxLength: 24 }
).map(s => `ticket_${s}`);

/**
 * Arbitrary generator for message IDs
 */
const messageIdArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 8, maxLength: 24 }
).map(s => `msg_${s}`);

/**
 * Arbitrary generator for project IDs
 */
const projectIdArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 8, maxLength: 24 }
).map(s => `proj_${s}`);

/**
 * Arbitrary generator for short IDs (e.g., T-001)
 */
const shortIdArb = fc.integer({ min: 1, max: 9999 }).map(n => `T-${n.toString().padStart(3, '0')}`);

/**
 * Arbitrary generator for ticket status
 */
const ticketStatusArb: fc.Arbitrary<TicketStatus> = fc.constantFrom('open', 'closed', 'pending');

/**
 * Arbitrary generator for ticket priority
 */
const ticketPriorityArb: fc.Arbitrary<TicketPriority> = fc.constantFrom('low', 'normal', 'high', 'urgent');

/**
 * Arbitrary generator for ticket channel
 */
const ticketChannelArb: fc.Arbitrary<TicketChannel> = fc.constantFrom('email', 'api');

/**
 * Arbitrary generator for message role
 */
const messageRoleArb: fc.Arbitrary<MessageRole> = fc.constantFrom('customer', 'agent', 'draft', 'system');

/**
 * Arbitrary generator for valid email addresses
 */
const emailArb = fc.tuple(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 1, maxLength: 10 }),
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 1, maxLength: 8 }),
  fc.constantFrom('com', 'org', 'net', 'io', 'dev')
).map(([local, domain, tld]) => `${local}@${domain}.${tld}`);

/**
 * Arbitrary generator for optional email (nullable)
 */
const optionalEmailArb = fc.option(emailArb, { nil: null });

/**
 * Arbitrary generator for names
 */
const nameArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ '.split('')),
  { minLength: 1, maxLength: 20 }
);

/**
 * Arbitrary generator for optional names (nullable)
 */
const optionalNameArb = fc.option(nameArb, { nil: null });

/**
 * Arbitrary generator for subject lines
 */
const subjectArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '.split('')),
  { minLength: 1, maxLength: 50 }
);

/**
 * Arbitrary generator for message content
 */
const contentArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '.split('')),
  { minLength: 1, maxLength: 100 }
);

/**
 * Arbitrary generator for optional HTML content
 */
const optionalHtmlArb = fc.option(
  contentArb.map(c => `<p>${c}</p>`),
  { nil: null }
);

/**
 * Arbitrary generator for tags array
 */
const tagsArb = fc.array(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 1, maxLength: 10 }),
  { minLength: 0, maxLength: 3 }
);

/**
 * Arbitrary generator for metadata object
 */
const metadataArb: fc.Arbitrary<Record<string, unknown>> = fc.oneof(
  fc.constant({}),
  fc.record({
    source: fc.constantFrom('email', 'api', 'web'),
  })
);

/**
 * Arbitrary generator for ISO date strings
 */
const isoDateArb = fc.date({ min: new Date('2020-01-01'), max: new Date('2025-12-31') })
  .map(d => d.toISOString());

/**
 * Arbitrary generator for optional ISO date strings (nullable)
 */
const optionalIsoDateArb = fc.option(isoDateArb, { nil: null });

/**
 * Arbitrary generator for email message IDs
 */
const emailMessageIdArb = fc.option(
  fc.tuple(
    fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 8, maxLength: 12 }),
    fc.constantFrom('example.com', 'mail.com')
  ).map(([id, domain]) => `<${id}@${domain}>`),
  { nil: null }
);

/**
 * Arbitrary generator for a Message
 */
const messageArb = (ticketId: string): fc.Arbitrary<Message> => fc.record({
  id: messageIdArb,
  ticket_id: fc.constant(ticketId),
  role: messageRoleArb,
  content: contentArb,
  content_html: optionalHtmlArb,
  sender_email: optionalEmailArb,
  sender_name: optionalNameArb,
  email_message_id: emailMessageIdArb,
  metadata: metadataArb,
  created_at: isoDateArb,
});

/**
 * Arbitrary generator for a TicketWithMessages
 */
const ticketWithMessagesArb: fc.Arbitrary<TicketWithMessages> = ticketIdArb.chain(ticketId =>
  fc.record({
    id: fc.constant(ticketId),
    project_id: projectIdArb,
    short_id: shortIdArb,
    subject: subjectArb,
    status: ticketStatusArb,
    priority: ticketPriorityArb,
    channel: ticketChannelArb,
    customer_email: optionalEmailArb,
    customer_name: optionalNameArb,
    tags: tagsArb,
    assigned_to: optionalNameArb,
    metadata: metadataArb,
    created_at: isoDateArb,
    updated_at: isoDateArb,
    resolved_at: optionalIsoDateArb,
    messages: fc.array(messageArb(ticketId), { minLength: 0, maxLength: 3 }),
  })
);

/**
 * Arbitrary generator for an array of tickets with unique IDs
 */
const ticketsArrayArb = fc.array(ticketWithMessagesArb, { minLength: 1, maxLength: 5 })
  .map(tickets => {
    // Ensure unique ticket IDs
    const seen = new Set<string>();
    return tickets.filter(t => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });
  })
  .filter(tickets => tickets.length > 0);

// ============================================================================
// Test Suite
// ============================================================================

describe('Property 10: Local Cache Sync Integrity', () => {
  // ==========================================================================
  // Pull Operation Tests (Requirement 8.2)
  // ==========================================================================

  /**
   * Property test: All tickets from pull are stored with matching field values
   *
   * **Validates: Requirements 8.2**
   *
   * For any pull operation, all tickets returned by the server SHALL be stored
   * in the local cache with matching field values.
   */
  it('should store all pulled tickets with matching field values', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketsArrayArb,
        async (tickets) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Simulate pull operation by upserting tickets
            await cache.upsertTickets(tickets);

            // Verify each ticket is stored with matching fields
            for (const originalTicket of tickets) {
              const storedTicket = await cache.getTicket(originalTicket.id);

              // Ticket must exist
              expect(storedTicket).not.toBeNull();

              // All ticket fields must match
              expect(storedTicket!.id).toBe(originalTicket.id);
              expect(storedTicket!.project_id).toBe(originalTicket.project_id);
              expect(storedTicket!.short_id).toBe(originalTicket.short_id);
              expect(storedTicket!.subject).toBe(originalTicket.subject);
              expect(storedTicket!.status).toBe(originalTicket.status);
              expect(storedTicket!.priority).toBe(originalTicket.priority);
              expect(storedTicket!.channel).toBe(originalTicket.channel);
              expect(storedTicket!.customer_email).toBe(originalTicket.customer_email);
              expect(storedTicket!.customer_name).toBe(originalTicket.customer_name);
              expect(storedTicket!.tags).toEqual(originalTicket.tags);
              expect(storedTicket!.assigned_to).toBe(originalTicket.assigned_to);
              expect(storedTicket!.metadata).toEqual(originalTicket.metadata);
              expect(storedTicket!.created_at).toBe(originalTicket.created_at);
              expect(storedTicket!.updated_at).toBe(originalTicket.updated_at);
              expect(storedTicket!.resolved_at).toBe(originalTicket.resolved_at);
            }

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All messages from pulled tickets are stored with matching field values
   *
   * **Validates: Requirements 8.2**
   *
   * For any pull operation, all messages within tickets SHALL be stored
   * in the local cache with matching field values.
   */
  it('should store all pulled messages with matching field values', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketsArrayArb,
        async (tickets) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Simulate pull operation
            await cache.upsertTickets(tickets);

            // Verify each message is stored with matching fields
            for (const originalTicket of tickets) {
              const storedTicket = await cache.getTicket(originalTicket.id);
              expect(storedTicket).not.toBeNull();

              // Message count must match
              expect(storedTicket!.messages.length).toBe(originalTicket.messages.length);

              // Each message must have matching fields
              for (const originalMessage of originalTicket.messages) {
                const storedMessage = storedTicket!.messages.find(m => m.id === originalMessage.id);
                expect(storedMessage).toBeDefined();

                expect(storedMessage!.id).toBe(originalMessage.id);
                expect(storedMessage!.ticket_id).toBe(originalMessage.ticket_id);
                expect(storedMessage!.role).toBe(originalMessage.role);
                expect(storedMessage!.content).toBe(originalMessage.content);
                expect(storedMessage!.content_html).toBe(originalMessage.content_html);
                expect(storedMessage!.sender_email).toBe(originalMessage.sender_email);
                expect(storedMessage!.sender_name).toBe(originalMessage.sender_name);
                expect(storedMessage!.email_message_id).toBe(originalMessage.email_message_id);
                expect(storedMessage!.metadata).toEqual(originalMessage.metadata);
                expect(storedMessage!.created_at).toBe(originalMessage.created_at);
              }
            }

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Messages from server are marked as synced
   *
   * **Validates: Requirements 8.2**
   *
   * For any pull operation, all messages from the server SHALL be marked
   * as synced (synced = true) in the local cache.
   */
  it('should mark all pulled messages as synced', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketsArrayArb,
        async (tickets) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Simulate pull operation
            await cache.upsertTickets(tickets);

            // Verify all messages are marked as synced
            for (const originalTicket of tickets) {
              const storedTicket = await cache.getTicket(originalTicket.id);
              expect(storedTicket).not.toBeNull();

              for (const message of storedTicket!.messages) {
                expect(message.synced).toBe(true);
              }
            }

            // getPendingMessages should return empty (no unsynced messages from pull)
            const pending = await cache.getPendingMessages();
            expect(pending.length).toBe(0);

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Pull updates existing tickets correctly
   *
   * **Validates: Requirements 8.2**
   *
   * For any pull operation with updated tickets, the local cache SHALL
   * update existing tickets with the new field values.
   */
  it('should update existing tickets on subsequent pulls', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        ticketStatusArb,
        subjectArb,
        async (originalTicket, newStatus, newSubject) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // First pull
            await cache.upsertTickets([originalTicket]);

            // Create updated version of the ticket
            const updatedTicket: TicketWithMessages = {
              ...originalTicket,
              status: newStatus,
              subject: newSubject,
              updated_at: new Date().toISOString(),
            };

            // Second pull with updated ticket
            await cache.upsertTickets([updatedTicket]);

            // Verify the ticket was updated
            const storedTicket = await cache.getTicket(originalTicket.id);
            expect(storedTicket).not.toBeNull();
            expect(storedTicket!.status).toBe(newStatus);
            expect(storedTicket!.subject).toBe(newSubject);

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  // ==========================================================================
  // Push Operation Tests (Requirement 8.5)
  // ==========================================================================

  /**
   * Property test: Only unsynced messages are returned by getPendingMessages
   *
   * **Validates: Requirements 8.5**
   *
   * For any push operation, only messages with synced = false SHALL be
   * sent to the server.
   */
  it('should only return unsynced messages for push', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        fc.array(contentArb, { minLength: 1, maxLength: 3 }),
        async (ticket, localContents) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Pull a ticket (messages will be synced)
            await cache.upsertTickets([ticket]);

            // Add local messages (will be unsynced)
            const localMessages = [];
            for (let i = 0; i < localContents.length; i++) {
              const content = localContents[i];
              const localMsg = await cache.addLocalMessage(ticket.id, {
                id: `local_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`,
                ticket_id: ticket.id,
                role: 'draft',
                content,
                content_html: null,
                sender_email: 'agent@example.com',
                sender_name: 'Agent',
                email_message_id: null,
                metadata: {},
                created_at: new Date().toISOString(),
              });
              localMessages.push(localMsg);
            }

            // Get pending messages (for push)
            const pending = await cache.getPendingMessages();

            // All pending messages should be unsynced
            for (const msg of pending) {
              expect(msg.synced).toBe(false);
            }

            // Count should match local messages added
            expect(pending.length).toBe(localContents.length);

            // All local messages should be in pending
            for (const localMsg of localMessages) {
              const found = pending.find(p => p.local_id === localMsg.local_id);
              expect(found).toBeDefined();
            }

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Server messages are never included in pending messages
   *
   * **Validates: Requirements 8.5**
   *
   * For any push operation, messages that came from the server (synced = true)
   * SHALL NOT be included in the pending messages.
   */
  it('should never include server messages in pending messages', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketsArrayArb,
        async (tickets) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Pull tickets with messages from server
            await cache.upsertTickets(tickets);

            // Get pending messages
            const pending = await cache.getPendingMessages();

            // No server messages should be in pending
            expect(pending.length).toBe(0);

            // Verify by checking all stored messages are synced
            for (const ticket of tickets) {
              const storedTicket = await cache.getTicket(ticket.id);
              if (storedTicket) {
                for (const msg of storedTicket.messages) {
                  expect(msg.synced).toBe(true);
                }
              }
            }

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Local messages start as unsynced
   *
   * **Validates: Requirements 8.5**
   *
   * For any locally created message, it SHALL start with synced = false
   * until explicitly marked as synced.
   */
  it('should create local messages with synced = false', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        contentArb,
        messageRoleArb,
        async (ticket, content, role) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Pull a ticket first
            await cache.upsertTickets([ticket]);

            // Add a local message
            const localMsg = await cache.addLocalMessage(ticket.id, {
              id: `local_${Date.now()}_${Math.random().toString(36).slice(2)}`,
              ticket_id: ticket.id,
              role,
              content,
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: new Date().toISOString(),
            });

            // Local message should be unsynced
            expect(localMsg.synced).toBe(false);

            // Should appear in pending messages
            const pending = await cache.getPendingMessages();
            const found = pending.find(p => p.local_id === localMsg.local_id);
            expect(found).toBeDefined();
            expect(found!.synced).toBe(false);

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: markMessageSynced removes message from pending
   *
   * **Validates: Requirements 8.5**
   *
   * After a message is marked as synced, it SHALL NOT appear in
   * getPendingMessages results.
   */
  it('should remove message from pending after marking as synced', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        fc.array(contentArb, { minLength: 1, maxLength: 3 }),
        fc.integer({ min: 0, max: 100 }),
        async (ticket, localContents, syncIndexSeed) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Pull a ticket
            await cache.upsertTickets([ticket]);

            // Add local messages
            const localMessages = [];
            for (let i = 0; i < localContents.length; i++) {
              const content = localContents[i];
              const localMsg = await cache.addLocalMessage(ticket.id, {
                id: `local_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`,
                ticket_id: ticket.id,
                role: 'draft',
                content,
                content_html: null,
                sender_email: null,
                sender_name: null,
                email_message_id: null,
                metadata: {},
                created_at: new Date().toISOString(),
              });
              localMessages.push(localMsg);
            }

            // Mark one message as synced
            const indexToSync = syncIndexSeed % localMessages.length;
            const messageToSync = localMessages[indexToSync];
            await cache.markMessageSynced(messageToSync.id);

            // Get pending messages
            const pending = await cache.getPendingMessages();

            // Synced message should not be in pending
            const syncedInPending = pending.find(p => p.local_id === messageToSync.local_id);
            expect(syncedInPending).toBeUndefined();

            // Other messages should still be pending
            expect(pending.length).toBe(localMessages.length - 1);

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: markMessageSynced works with local_id
   *
   * **Validates: Requirements 8.5**
   *
   * markMessageSynced SHALL work when called with either the message id
   * or the local_id.
   */
  it('should mark message synced using local_id', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        contentArb,
        async (ticket, content) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Pull a ticket
            await cache.upsertTickets([ticket]);

            // Add a local message
            const localMsg = await cache.addLocalMessage(ticket.id, {
              id: `local_${Date.now()}_${Math.random().toString(36).slice(2)}`,
              ticket_id: ticket.id,
              role: 'draft',
              content,
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: new Date().toISOString(),
            });

            // Mark as synced using local_id
            await cache.markMessageSynced(localMsg.local_id);

            // Should not be in pending
            const pending = await cache.getPendingMessages();
            const found = pending.find(p => p.local_id === localMsg.local_id);
            expect(found).toBeUndefined();

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  // ==========================================================================
  // Combined Pull/Push Integrity Tests
  // ==========================================================================

  /**
   * Property test: Mixed server and local messages maintain correct sync status
   *
   * **Validates: Requirements 8.2, 8.5**
   *
   * When a ticket has both server messages (synced) and local messages (unsynced),
   * only the local messages SHALL appear in getPendingMessages.
   */
  it('should correctly distinguish server and local messages', async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketWithMessagesArb,
        fc.array(contentArb, { minLength: 1, maxLength: 3 }),
        async (ticket, localContents) => {
          const { cache, cleanup } = await createFreshCache();
          try {
            // Ensure ticket has at least one server message
            const ticketWithMessages: TicketWithMessages = {
              ...ticket,
              messages: ticket.messages.length > 0 ? ticket.messages : [{
                id: `msg_server_${Date.now()}`,
                ticket_id: ticket.id,
                role: 'customer',
                content: 'Server message',
                content_html: null,
                sender_email: 'customer@example.com',
                sender_name: 'Customer',
                email_message_id: null,
                metadata: {},
                created_at: new Date().toISOString(),
              }],
            };

            // Pull ticket with server messages
            await cache.upsertTickets([ticketWithMessages]);

            // Add local messages
            for (let i = 0; i < localContents.length; i++) {
              const content = localContents[i];
              await cache.addLocalMessage(ticket.id, {
                id: `local_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`,
                ticket_id: ticket.id,
                role: 'draft',
                content,
                content_html: null,
                sender_email: null,
                sender_name: null,
                email_message_id: null,
                metadata: {},
                created_at: new Date().toISOString(),
              });
            }

            // Get pending messages
            const pending = await cache.getPendingMessages();

            // Only local messages should be pending
            expect(pending.length).toBe(localContents.length);

            // All pending should be unsynced
            for (const msg of pending) {
              expect(msg.synced).toBe(false);
            }

            // Get full ticket
            const storedTicket = await cache.getTicket(ticket.id);
            expect(storedTicket).not.toBeNull();

            // Total messages = server + local
            expect(storedTicket!.messages.length).toBe(
              ticketWithMessages.messages.length + localContents.length
            );

            return true;
          } finally {
            await cleanup();
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
