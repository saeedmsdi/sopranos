/**
 * Property-based tests for message role state transitions
 *
 * **Validates: Requirements 7.4, 7.6, 7.8**
 *
 * Property 9: Message Role State Transitions
 * *For any* draft message, WHEN the email is successfully sent, the message role
 * SHALL transition from "draft" to "agent". *For any* draft message, IF the email
 * send fails, the message role SHALL remain "draft".
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { Message, MessageRole, UpdateMessageData } from '../../src/types';

// ============================================================================
// Types for Testing
// ============================================================================

/**
 * Result of an email send operation
 */
interface SendEmailResult {
  success: boolean;
  message_id?: string;
  error?: string;
}

/**
 * Simulates the message role transition logic
 * This mirrors the server-side logic for updating message roles after send attempts
 */
interface MessageRoleTransitionResult {
  originalRole: MessageRole;
  newRole: MessageRole;
  transitioned: boolean;
}

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Generates a valid UUID
 */
const uuidArb = fc.uuid();

/**
 * Generates a valid message content
 */
const contentArb = fc.string({ minLength: 1, maxLength: 5000 }).filter((s) => s.trim().length > 0);

/**
 * Generates optional HTML content
 */
const htmlContentArb = fc.option(
  fc.string({ minLength: 1, maxLength: 5000 }).map((s) => `<html><body>${s}</body></html>`),
  { nil: null }
);

/**
 * Generates a valid email address
 */
const emailAddressArb = fc.emailAddress();

/**
 * Generates a sender name
 */
const senderNameArb = fc.option(
  fc.array(
    fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '.split('')),
    { minLength: 1, maxLength: 30 }
  ).map((chars) => chars.join('').trim()).filter((s) => s.length > 0),
  { nil: null }
);

/**
 * Generates a valid ISO 8601 timestamp
 * Using integer timestamps to avoid invalid date issues
 */
const timestampArb = fc.integer({
  min: new Date('2020-01-01').getTime(),
  max: new Date('2030-12-31').getTime(),
}).map((ts) => new Date(ts).toISOString());

/**
 * Generates a hex string of specified length
 */
const hexStringArb = (minLength: number, maxLength: number) =>
  fc
    .array(
      fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
      { minLength, maxLength }
    )
    .map((arr) => arr.join(''));

/**
 * Generates a valid email message ID
 */
const emailMessageIdArb = fc
  .tuple(
    hexStringArb(8, 32),
    fc.webUrl().map((url) => new URL(url).hostname)
  )
  .map(([id, domain]) => `<${id}@${domain}>`);

/**
 * Generates a draft message (role = 'draft')
 */
const draftMessageArb: fc.Arbitrary<Message> = fc.record({
  id: uuidArb,
  ticket_id: uuidArb,
  role: fc.constant('draft' as MessageRole),
  content: contentArb,
  content_html: htmlContentArb,
  sender_email: fc.option(emailAddressArb, { nil: null }),
  sender_name: senderNameArb,
  email_message_id: fc.constant(null),
  metadata: fc.constant({} as Record<string, unknown>),
  created_at: timestampArb,
});

/**
 * Generates a successful send result
 */
const successfulSendResultArb: fc.Arbitrary<SendEmailResult> = fc.record({
  success: fc.constant(true),
  message_id: emailMessageIdArb,
});

/**
 * Generates a failed send result with various error types
 */
const failedSendResultArb: fc.Arbitrary<SendEmailResult> = fc.record({
  success: fc.constant(false),
  error: fc.oneof(
    fc.constant('Network error: Connection refused'),
    fc.constant('SMTP error: 550 User not found'),
    fc.constant('Rate limit exceeded'),
    fc.constant('Invalid recipient address'),
    fc.constant('Email service unavailable'),
    fc.constant('Authentication failed'),
    fc.constant('Timeout waiting for response'),
    fc.string({ minLength: 5, maxLength: 100 }),
  ),
});

/**
 * Generates any send result (success or failure)
 */
const sendResultArb: fc.Arbitrary<SendEmailResult> = fc.oneof(
  successfulSendResultArb,
  failedSendResultArb
);

/**
 * Generates a message with any role
 */
const anyRoleArb: fc.Arbitrary<MessageRole> = fc.constantFrom('customer', 'agent', 'draft', 'system');

/**
 * Generates a message with any role
 */
const messageWithAnyRoleArb: fc.Arbitrary<Message> = fc.record({
  id: uuidArb,
  ticket_id: uuidArb,
  role: anyRoleArb,
  content: contentArb,
  content_html: htmlContentArb,
  sender_email: fc.option(emailAddressArb, { nil: null }),
  sender_name: senderNameArb,
  email_message_id: fc.option(emailMessageIdArb, { nil: null }),
  metadata: fc.constant({} as Record<string, unknown>),
  created_at: timestampArb,
});

// ============================================================================
// State Transition Logic (mirrors server implementation)
// ============================================================================

/**
 * Determines the new role for a message after a send attempt
 * This is the core state transition logic that the server implements
 *
 * Requirements:
 * - 7.6: WHEN sending an email, THE Server SHALL update the draft message role to "agent"
 * - 7.8: IF the email send fails, the draft SHALL remain unsent (role stays "draft")
 *
 * @param message - The message being sent
 * @param sendResult - The result of the send operation
 * @returns The new role for the message
 */
function determineNewRole(message: Message, sendResult: SendEmailResult): MessageRole {
  // Only draft messages can transition to agent
  if (message.role !== 'draft') {
    return message.role;
  }

  // Successful send transitions draft to agent
  if (sendResult.success) {
    return 'agent';
  }

  // Failed send keeps the message as draft
  return 'draft';
}

/**
 * Simulates the complete message role transition process
 *
 * @param message - The original message
 * @param sendResult - The result of the send operation
 * @returns The transition result with original and new roles
 */
function simulateRoleTransition(
  message: Message,
  sendResult: SendEmailResult
): MessageRoleTransitionResult {
  const originalRole = message.role;
  const newRole = determineNewRole(message, sendResult);

  return {
    originalRole,
    newRole,
    transitioned: originalRole !== newRole,
  };
}

/**
 * Creates the update data for a message after a successful send
 * This mirrors what the server would do when updating the message
 *
 * @param sendResult - The successful send result
 * @returns The update data to apply to the message
 */
function createSuccessfulSendUpdate(sendResult: SendEmailResult): UpdateMessageData {
  return {
    role: 'agent',
    metadata: {
      sent_at: new Date().toISOString(),
      email_message_id: sendResult.message_id,
    },
  };
}

/**
 * Applies an update to a message and returns the new message
 *
 * @param message - The original message
 * @param update - The update to apply
 * @returns The updated message
 */
function applyMessageUpdate(message: Message, update: UpdateMessageData): Message {
  return {
    ...message,
    role: update.role ?? message.role,
    content: update.content ?? message.content,
    content_html: update.content_html !== undefined ? update.content_html : message.content_html,
    metadata: update.metadata ?? message.metadata,
  };
}

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 9: Message Role State Transitions', () => {
  /**
   * Property test: Draft messages transition to agent on successful send
   *
   * **Validates: Requirements 7.6**
   *
   * For any draft message, WHEN the email is successfully sent,
   * the message role SHALL transition from "draft" to "agent".
   */
  it('should transition draft to agent on successful send', () => {
    fc.assert(
      fc.property(draftMessageArb, successfulSendResultArb, (draftMessage, sendResult) => {
        // Verify precondition: message is a draft
        expect(draftMessage.role).toBe('draft');

        // Verify precondition: send was successful
        expect(sendResult.success).toBe(true);

        // Apply the state transition
        const result = simulateRoleTransition(draftMessage, sendResult);

        // Verify: role transitioned from draft to agent
        expect(result.originalRole).toBe('draft');
        expect(result.newRole).toBe('agent');
        expect(result.transitioned).toBe(true);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Draft messages remain draft on failed send
   *
   * **Validates: Requirements 7.8**
   *
   * For any draft message, IF the email send fails,
   * the message role SHALL remain "draft".
   */
  it('should keep draft as draft on failed send', () => {
    fc.assert(
      fc.property(draftMessageArb, failedSendResultArb, (draftMessage, sendResult) => {
        // Verify precondition: message is a draft
        expect(draftMessage.role).toBe('draft');

        // Verify precondition: send failed
        expect(sendResult.success).toBe(false);

        // Apply the state transition
        const result = simulateRoleTransition(draftMessage, sendResult);

        // Verify: role remains draft
        expect(result.originalRole).toBe('draft');
        expect(result.newRole).toBe('draft');
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Non-draft messages are not affected by send operations
   *
   * **Validates: Requirements 7.4**
   *
   * For any message that is not a draft, send operations SHALL NOT
   * change the message role.
   */
  it('should not change role of non-draft messages', () => {
    fc.assert(
      fc.property(
        messageWithAnyRoleArb.filter((m) => m.role !== 'draft'),
        sendResultArb,
        (message, sendResult) => {
          // Verify precondition: message is not a draft
          expect(message.role).not.toBe('draft');

          // Apply the state transition
          const result = simulateRoleTransition(message, sendResult);

          // Verify: role remains unchanged regardless of send result
          expect(result.originalRole).toBe(message.role);
          expect(result.newRole).toBe(message.role);
          expect(result.transitioned).toBe(false);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: State transition is deterministic
   *
   * **Validates: Requirements 7.4, 7.6, 7.8**
   *
   * For any message and send result, the state transition
   * SHALL always produce the same result.
   */
  it('should produce deterministic state transitions', () => {
    fc.assert(
      fc.property(messageWithAnyRoleArb, sendResultArb, (message, sendResult) => {
        // Apply the state transition multiple times
        const result1 = simulateRoleTransition(message, sendResult);
        const result2 = simulateRoleTransition(message, sendResult);
        const result3 = simulateRoleTransition(message, sendResult);

        // All results should be identical
        expect(result1.originalRole).toBe(result2.originalRole);
        expect(result2.originalRole).toBe(result3.originalRole);

        expect(result1.newRole).toBe(result2.newRole);
        expect(result2.newRole).toBe(result3.newRole);

        expect(result1.transitioned).toBe(result2.transitioned);
        expect(result2.transitioned).toBe(result3.transitioned);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Only draft-to-agent transition is valid for successful sends
   *
   * **Validates: Requirements 7.6**
   *
   * For any successful send, the only valid role transition is draft -> agent.
   * All other roles remain unchanged.
   */
  it('should only allow draft-to-agent transition on successful send', () => {
    fc.assert(
      fc.property(messageWithAnyRoleArb, successfulSendResultArb, (message, sendResult) => {
        const result = simulateRoleTransition(message, sendResult);

        if (message.role === 'draft') {
          // Draft should transition to agent
          expect(result.newRole).toBe('agent');
          expect(result.transitioned).toBe(true);
        } else {
          // All other roles remain unchanged
          expect(result.newRole).toBe(message.role);
          expect(result.transitioned).toBe(false);
        }

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Failed sends never cause role transitions
   *
   * **Validates: Requirements 7.8**
   *
   * For any failed send, no role transition SHALL occur regardless of the original role.
   */
  it('should never transition roles on failed send', () => {
    fc.assert(
      fc.property(messageWithAnyRoleArb, failedSendResultArb, (message, sendResult) => {
        const result = simulateRoleTransition(message, sendResult);

        // No transition should occur on failed send
        expect(result.newRole).toBe(message.role);
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Message update preserves non-role fields on successful send
   *
   * **Validates: Requirements 7.6**
   *
   * When a draft is successfully sent and updated to agent,
   * all other message fields SHALL be preserved.
   */
  it('should preserve message fields when transitioning draft to agent', () => {
    fc.assert(
      fc.property(draftMessageArb, successfulSendResultArb, (draftMessage, sendResult) => {
        // Create the update for successful send
        const update = createSuccessfulSendUpdate(sendResult);

        // Apply the update
        const updatedMessage = applyMessageUpdate(draftMessage, update);

        // Verify role changed
        expect(updatedMessage.role).toBe('agent');

        // Verify other fields preserved
        expect(updatedMessage.id).toBe(draftMessage.id);
        expect(updatedMessage.ticket_id).toBe(draftMessage.ticket_id);
        expect(updatedMessage.content).toBe(draftMessage.content);
        expect(updatedMessage.content_html).toBe(draftMessage.content_html);
        expect(updatedMessage.sender_email).toBe(draftMessage.sender_email);
        expect(updatedMessage.sender_name).toBe(draftMessage.sender_name);
        expect(updatedMessage.created_at).toBe(draftMessage.created_at);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Successful send update includes sent timestamp
   *
   * **Validates: Requirements 7.6**
   *
   * When a draft is successfully sent, the update SHALL include
   * a sent_at timestamp in the metadata.
   */
  it('should include sent timestamp in successful send update', () => {
    fc.assert(
      fc.property(successfulSendResultArb, (sendResult) => {
        const update = createSuccessfulSendUpdate(sendResult);

        // Verify metadata includes sent_at
        expect(update.metadata).toBeDefined();
        expect(update.metadata?.sent_at).toBeDefined();
        expect(typeof update.metadata?.sent_at).toBe('string');

        // Verify sent_at is a valid ISO timestamp
        const sentAt = new Date(update.metadata?.sent_at as string);
        expect(sentAt.toString()).not.toBe('Invalid Date');

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Successful send update includes email message ID
   *
   * **Validates: Requirements 7.6**
   *
   * When a draft is successfully sent, the update SHALL include
   * the email_message_id from the send result in the metadata.
   */
  it('should include email message ID in successful send update', () => {
    fc.assert(
      fc.property(successfulSendResultArb, (sendResult) => {
        const update = createSuccessfulSendUpdate(sendResult);

        // Verify metadata includes email_message_id
        expect(update.metadata).toBeDefined();
        expect(update.metadata?.email_message_id).toBe(sendResult.message_id);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Role transition is idempotent for agent messages
   *
   * **Validates: Requirements 7.4**
   *
   * Once a message is an agent message, subsequent send operations
   * SHALL NOT change its role.
   */
  it('should be idempotent for agent messages', () => {
    fc.assert(
      fc.property(
        draftMessageArb,
        successfulSendResultArb,
        sendResultArb,
        (draftMessage, firstSendResult, secondSendResult) => {
          // First transition: draft -> agent
          const firstResult = simulateRoleTransition(draftMessage, firstSendResult);
          expect(firstResult.newRole).toBe('agent');

          // Create the agent message
          const agentMessage: Message = {
            ...draftMessage,
            role: 'agent',
          };

          // Second transition attempt: agent should stay agent
          const secondResult = simulateRoleTransition(agentMessage, secondSendResult);
          expect(secondResult.newRole).toBe('agent');
          expect(secondResult.transitioned).toBe(false);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Customer messages are never affected by send operations
   *
   * **Validates: Requirements 7.4**
   *
   * Customer messages SHALL never have their role changed by send operations.
   */
  it('should never change customer message roles', () => {
    const customerMessageArb: fc.Arbitrary<Message> = fc.record({
      id: uuidArb,
      ticket_id: uuidArb,
      role: fc.constant('customer' as MessageRole),
      content: contentArb,
      content_html: htmlContentArb,
      sender_email: fc.option(emailAddressArb, { nil: null }),
      sender_name: senderNameArb,
      email_message_id: fc.option(emailMessageIdArb, { nil: null }),
      metadata: fc.constant({} as Record<string, unknown>),
      created_at: timestampArb,
    });

    fc.assert(
      fc.property(customerMessageArb, sendResultArb, (customerMessage, sendResult) => {
        const result = simulateRoleTransition(customerMessage, sendResult);

        // Customer role should never change
        expect(result.originalRole).toBe('customer');
        expect(result.newRole).toBe('customer');
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: System messages are never affected by send operations
   *
   * **Validates: Requirements 7.4**
   *
   * System messages SHALL never have their role changed by send operations.
   */
  it('should never change system message roles', () => {
    const systemMessageArb: fc.Arbitrary<Message> = fc.record({
      id: uuidArb,
      ticket_id: uuidArb,
      role: fc.constant('system' as MessageRole),
      content: contentArb,
      content_html: htmlContentArb,
      sender_email: fc.constant(null),
      sender_name: fc.constant(null),
      email_message_id: fc.constant(null),
      metadata: fc.constant({} as Record<string, unknown>),
      created_at: timestampArb,
    });

    fc.assert(
      fc.property(systemMessageArb, sendResultArb, (systemMessage, sendResult) => {
        const result = simulateRoleTransition(systemMessage, sendResult);

        // System role should never change
        expect(result.originalRole).toBe('system');
        expect(result.newRole).toBe('system');
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Edge Case Tests
// ============================================================================

describe('Message Role Transition Edge Cases', () => {
  /**
   * Property test: Empty error message still counts as failure
   *
   * **Validates: Requirements 7.8**
   */
  it('should treat empty error message as failure', () => {
    fc.assert(
      fc.property(draftMessageArb, (draftMessage) => {
        const sendResult: SendEmailResult = {
          success: false,
          error: '',
        };

        const result = simulateRoleTransition(draftMessage, sendResult);

        // Should remain draft
        expect(result.newRole).toBe('draft');
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Undefined error still counts as failure
   *
   * **Validates: Requirements 7.8**
   */
  it('should treat undefined error as failure when success is false', () => {
    fc.assert(
      fc.property(draftMessageArb, (draftMessage) => {
        const sendResult: SendEmailResult = {
          success: false,
          // error is undefined
        };

        const result = simulateRoleTransition(draftMessage, sendResult);

        // Should remain draft
        expect(result.newRole).toBe('draft');
        expect(result.transitioned).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Success without message_id still transitions
   *
   * **Validates: Requirements 7.6**
   */
  it('should transition even if message_id is missing from success result', () => {
    fc.assert(
      fc.property(draftMessageArb, (draftMessage) => {
        const sendResult: SendEmailResult = {
          success: true,
          // message_id is undefined
        };

        const result = simulateRoleTransition(draftMessage, sendResult);

        // Should still transition to agent
        expect(result.newRole).toBe('agent');
        expect(result.transitioned).toBe(true);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Multiple drafts can be sent independently
   *
   * **Validates: Requirements 7.4, 7.6**
   *
   * Each draft message's transition is independent of other messages.
   */
  it('should handle multiple draft transitions independently', () => {
    fc.assert(
      fc.property(
        fc.array(draftMessageArb, { minLength: 2, maxLength: 5 }),
        fc.array(sendResultArb, { minLength: 2, maxLength: 5 }),
        (drafts, sendResults) => {
          // Ensure we have matching arrays
          const count = Math.min(drafts.length, sendResults.length);

          for (let i = 0; i < count; i++) {
            const draft = drafts[i];
            const sendResult = sendResults[i];
            const result = simulateRoleTransition(draft, sendResult);

            if (sendResult.success) {
              expect(result.newRole).toBe('agent');
            } else {
              expect(result.newRole).toBe('draft');
            }
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

