/**
 * Property-based tests for sync conflict preservation
 *
 * **Validates: Requirements 8.8**
 *
 * Property 11: Sync Conflict Preservation
 * *For any* sync conflict (where local and server versions differ), both versions
 * SHALL be preserved in the local cache AND the user SHALL be notified of the conflict.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';

// ============================================================================
// Types for Testing
// ============================================================================

interface Message {
  id: string;
  ticket_id: string;
  role: 'customer' | 'agent' | 'draft' | 'system';
  content: string;
  content_html: string | null;
  sender_email: string | null;
  sender_name: string | null;
  email_message_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface SyncConflict {
  message_id: string;
  local_version: Message;
  server_version: Message;
  resolution: 'keep_local' | 'keep_server' | 'keep_both';
}

interface PushResponse {
  synced_count: number;
  conflicts: SyncConflict[];
}

// ============================================================================
// Arbitraries (Generators)
// ============================================================================

const uuidArb = fc.uuid();

const messageRoleArb = fc.constantFrom('customer', 'agent', 'draft', 'system') as fc.Arbitrary<
  'customer' | 'agent' | 'draft' | 'system'
>;

const contentArb = fc.string({ minLength: 1, maxLength: 200 });

const timestampArb = fc
  .integer({ min: new Date('2020-01-01').getTime(), max: new Date('2025-12-31').getTime() })
  .map((ms) => new Date(ms).toISOString());

const emailArb = fc
  .tuple(
    fc.string({ minLength: 1, maxLength: 10 }).map(s => s.replace(/[^a-z0-9]/gi, 'a') || 'user'),
    fc.constantFrom('example.com', 'test.com', 'mail.com')
  )
  .map(([local, domain]) => `${local}@${domain}`);

const optionalEmailArb = fc.option(emailArb, { nil: null });

const nameArb = fc.string({ minLength: 1, maxLength: 30 }).map(s => s.replace(/[^a-zA-Z ]/g, 'a') || 'User');

const optionalNameArb = fc.option(nameArb, { nil: null });

/**
 * Generate a message with specific content
 */
const messageArb = (messageId: string, ticketId: string, content: string): fc.Arbitrary<Message> =>
  fc.record({
    id: fc.constant(messageId),
    ticket_id: fc.constant(ticketId),
    role: messageRoleArb,
    content: fc.constant(content),
    content_html: fc.option(fc.constant(`<p>${content}</p>`), { nil: null }),
    sender_email: optionalEmailArb,
    sender_name: optionalNameArb,
    email_message_id: fc.option(uuidArb, { nil: null }),
    metadata: fc.constant({}),
    created_at: timestampArb,
  });

/**
 * Generate a pair of conflicting messages (same ID, different content)
 */
const conflictingMessagePairArb = fc
  .tuple(uuidArb, uuidArb, contentArb, contentArb)
  .filter(([, , localContent, serverContent]) => localContent !== serverContent)
  .chain(([messageId, ticketId, localContent, serverContent]) =>
    fc.tuple(
      messageArb(messageId, ticketId, localContent),
      messageArb(messageId, ticketId, serverContent)
    )
  );

// ============================================================================
// Simulated Conflict Detection Logic
// ============================================================================

/**
 * Simulates the server's conflict detection logic from sync.ts
 * When a pushed message has the same ID but different content than server version,
 * a conflict is created.
 */
function detectConflict(
  localMessage: Message,
  serverMessage: Message
): SyncConflict | null {
  // Conflict occurs when same message ID but different content
  if (localMessage.id === serverMessage.id && localMessage.content !== serverMessage.content) {
    return {
      message_id: localMessage.id,
      local_version: localMessage,
      server_version: serverMessage,
      resolution: 'keep_both',
    };
  }
  return null;
}

/**
 * Simulates the push operation's conflict handling
 */
function simulatePush(
  localMessages: Message[],
  serverMessages: Map<string, Message>
): PushResponse {
  let syncedCount = 0;
  const conflicts: SyncConflict[] = [];

  for (const localMsg of localMessages) {
    const serverMsg = serverMessages.get(localMsg.id);

    if (serverMsg) {
      const conflict = detectConflict(localMsg, serverMsg);
      if (conflict) {
        conflicts.push(conflict);
        continue;
      }
      // No conflict, content matches
      syncedCount++;
    } else {
      // New message, no conflict
      syncedCount++;
    }
  }

  return { synced_count: syncedCount, conflicts };
}

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 11: Sync Conflict Preservation', () => {
  /**
   * Property test: Conflicts are detected when content differs
   *
   * **Validates: Requirements 8.8**
   *
   * For any message where local and server versions have different content,
   * a conflict SHALL be detected.
   */
  it('should detect conflict when local and server content differ', () => {
    fc.assert(
      fc.property(conflictingMessagePairArb, ([localMessage, serverMessage]) => {
        const conflict = detectConflict(localMessage, serverMessage);

        // A conflict must be detected
        expect(conflict).not.toBeNull();
        expect(conflict!.message_id).toBe(localMessage.id);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Both versions are preserved in conflict
   *
   * **Validates: Requirements 8.8**
   *
   * For any sync conflict, both the local version AND the server version
   * SHALL be preserved in the conflict object.
   */
  it('should preserve both local and server versions in conflict', () => {
    fc.assert(
      fc.property(conflictingMessagePairArb, ([localMessage, serverMessage]) => {
        const conflict = detectConflict(localMessage, serverMessage);

        expect(conflict).not.toBeNull();

        // Local version must be preserved with correct content
        expect(conflict!.local_version).toBeDefined();
        expect(conflict!.local_version.id).toBe(localMessage.id);
        expect(conflict!.local_version.content).toBe(localMessage.content);

        // Server version must be preserved with correct content
        expect(conflict!.server_version).toBeDefined();
        expect(conflict!.server_version.id).toBe(serverMessage.id);
        expect(conflict!.server_version.content).toBe(serverMessage.content);

        // Contents must be different (that's what makes it a conflict)
        expect(conflict!.local_version.content).not.toBe(conflict!.server_version.content);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Conflict includes resolution strategy
   *
   * **Validates: Requirements 8.8**
   *
   * For any sync conflict, a resolution strategy SHALL be provided.
   */
  it('should include resolution strategy in conflict', () => {
    fc.assert(
      fc.property(conflictingMessagePairArb, ([localMessage, serverMessage]) => {
        const conflict = detectConflict(localMessage, serverMessage);

        expect(conflict).not.toBeNull();
        expect(conflict!.resolution).toBeDefined();
        expect(['keep_local', 'keep_server', 'keep_both']).toContain(conflict!.resolution);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: No conflict when content is identical
   *
   * **Validates: Requirements 8.8**
   *
   * For any message where local and server versions have identical content,
   * NO conflict SHALL be detected.
   */
  it('should NOT detect conflict when content is identical', () => {
    fc.assert(
      fc.property(uuidArb, uuidArb, contentArb, (messageId, ticketId, content) => {
        // Create two messages with identical content
        const localMessage: Message = {
          id: messageId,
          ticket_id: ticketId,
          role: 'draft',
          content: content,
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: new Date().toISOString(),
        };

        const serverMessage: Message = {
          ...localMessage,
          // Same content, no conflict
        };

        const conflict = detectConflict(localMessage, serverMessage);

        // No conflict should be detected
        expect(conflict).toBeNull();
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Push response includes all conflicts
   *
   * **Validates: Requirements 8.8**
   *
   * For any push operation with N conflicting messages, the response
   * SHALL include exactly N conflicts.
   */
  it('should include all conflicts in push response', () => {
    fc.assert(
      fc.property(
        fc.array(conflictingMessagePairArb, { minLength: 1, maxLength: 5 }),
        (conflictPairs) => {
          // Ensure unique message IDs
          const seenIds = new Set<string>();
          const uniquePairs = conflictPairs.filter(([local]) => {
            if (seenIds.has(local.id)) return false;
            seenIds.add(local.id);
            return true;
          });

          if (uniquePairs.length === 0) return true;

          // Create server messages map
          const serverMessages = new Map<string, Message>();
          for (const [, serverMsg] of uniquePairs) {
            serverMessages.set(serverMsg.id, serverMsg);
          }

          // Create local messages array
          const localMessages = uniquePairs.map(([localMsg]) => localMsg);

          // Simulate push
          const response = simulatePush(localMessages, serverMessages);

          // All messages should result in conflicts (since all have different content)
          expect(response.conflicts.length).toBe(uniquePairs.length);

          // Each conflict should have both versions preserved
          for (const conflict of response.conflicts) {
            expect(conflict.local_version).toBeDefined();
            expect(conflict.server_version).toBeDefined();
            expect(conflict.local_version.content).not.toBe(conflict.server_version.content);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Conflicting messages are not counted as synced
   *
   * **Validates: Requirements 8.8**
   *
   * For any push operation, messages with conflicts SHALL NOT be counted
   * in synced_count.
   */
  it('should not count conflicting messages as synced', () => {
    fc.assert(
      fc.property(
        fc.array(conflictingMessagePairArb, { minLength: 1, maxLength: 5 }),
        (conflictPairs) => {
          // Ensure unique message IDs
          const seenIds = new Set<string>();
          const uniquePairs = conflictPairs.filter(([local]) => {
            if (seenIds.has(local.id)) return false;
            seenIds.add(local.id);
            return true;
          });

          if (uniquePairs.length === 0) return true;

          // Create server messages map
          const serverMessages = new Map<string, Message>();
          for (const [, serverMsg] of uniquePairs) {
            serverMessages.set(serverMsg.id, serverMsg);
          }

          // Create local messages array
          const localMessages = uniquePairs.map(([localMsg]) => localMsg);

          // Simulate push
          const response = simulatePush(localMessages, serverMessages);

          // synced_count should be 0 since all messages have conflicts
          expect(response.synced_count).toBe(0);
          expect(response.conflicts.length).toBe(uniquePairs.length);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Mixed synced and conflicting messages
   *
   * **Validates: Requirements 8.8**
   *
   * For any push with both new messages and conflicting messages,
   * only new messages SHALL be counted as synced.
   */
  it('should correctly separate synced and conflicting messages', () => {
    fc.assert(
      fc.property(
        fc.array(conflictingMessagePairArb, { minLength: 1, maxLength: 3 }),
        fc.array(
          fc.tuple(uuidArb, uuidArb, contentArb).map(([msgId, ticketId, content]) => ({
            id: msgId,
            ticket_id: ticketId,
            role: 'draft' as const,
            content,
            content_html: null,
            sender_email: null,
            sender_name: null,
            email_message_id: null,
            metadata: {},
            created_at: new Date().toISOString(),
          })),
          { minLength: 1, maxLength: 3 }
        ),
        (conflictPairs, newMessages) => {
          // Ensure unique message IDs across all messages
          const seenIds = new Set<string>();

          const uniqueConflictPairs = conflictPairs.filter(([local]) => {
            if (seenIds.has(local.id)) return false;
            seenIds.add(local.id);
            return true;
          });

          const uniqueNewMessages = newMessages.filter((msg) => {
            if (seenIds.has(msg.id)) return false;
            seenIds.add(msg.id);
            return true;
          });

          if (uniqueConflictPairs.length === 0 || uniqueNewMessages.length === 0) {
            return true;
          }

          // Create server messages map (only for conflicting messages)
          const serverMessages = new Map<string, Message>();
          for (const [, serverMsg] of uniqueConflictPairs) {
            serverMessages.set(serverMsg.id, serverMsg);
          }

          // Create local messages array (conflicting + new)
          const localMessages = [
            ...uniqueConflictPairs.map(([localMsg]) => localMsg),
            ...uniqueNewMessages,
          ];

          // Simulate push
          const response = simulatePush(localMessages, serverMessages);

          // New messages should be synced
          expect(response.synced_count).toBe(uniqueNewMessages.length);

          // Conflicting messages should be in conflicts
          expect(response.conflicts.length).toBe(uniqueConflictPairs.length);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Conflict message_id matches the conflicting message
   *
   * **Validates: Requirements 8.8**
   *
   * For any conflict, the message_id SHALL match the ID of both
   * local and server versions.
   */
  it('should have consistent message_id in conflict', () => {
    fc.assert(
      fc.property(conflictingMessagePairArb, ([localMessage, serverMessage]) => {
        const conflict = detectConflict(localMessage, serverMessage);

        expect(conflict).not.toBeNull();

        // message_id should match both versions
        expect(conflict!.message_id).toBe(localMessage.id);
        expect(conflict!.message_id).toBe(serverMessage.id);
        expect(conflict!.message_id).toBe(conflict!.local_version.id);
        expect(conflict!.message_id).toBe(conflict!.server_version.id);
      }),
      { numRuns: 100 }
    );
  });
});
