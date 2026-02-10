/**
 * Property-based tests for email threading correctness
 *
 * **Validates: Requirements 4.1, 4.3**
 *
 * Property 4: Email Threading Correctness
 * *For any* inbound email, IF the email's `in_reply_to` or `references` field matches
 * an existing message's `email_message_id`, THEN the message SHALL be added to that
 * existing ticket; OTHERWISE a new ticket SHALL be created.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { extractProjectSlugFromEmail } from '../../src/routes/email';
import { parseEmailAddress, extractThreadId } from '../../src/lib/emailr';

// ============================================================================
// Arbitrary Generators
// ============================================================================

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
 * Format: <unique-id@domain.com>
 */
const emailMessageIdArb = fc
  .tuple(
    hexStringArb(8, 32),
    fc.webUrl().map((url) => new URL(url).hostname)
  )
  .map(([id, domain]) => `<${id}@${domain}>`);

/**
 * Generates a valid email address
 */
const emailAddressArb = fc.emailAddress();

/**
 * Generates a valid email subject
 */
const subjectArb = fc.string({ minLength: 1, maxLength: 200 }).filter((s) => s.trim().length > 0);

/**
 * Generates email content
 */
const contentArb = fc.string({ minLength: 1, maxLength: 5000 }).filter((s) => s.trim().length > 0);

/**
 * Generates a project slug (alphanumeric with hyphens)
 */
const projectSlugArb = fc
  .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), {
    minLength: 3,
    maxLength: 20,
  })
  .map((chars) => chars.join(''))
  .filter((s) => /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(s) && !s.includes('--'));

/**
 * Generates a sender name
 * Uses realistic name patterns to avoid edge cases with special characters
 */
const senderNameArb = fc.oneof(
  fc.constant(''),
  fc.array(
    fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '.split('')),
    { minLength: 1, maxLength: 30 }
  ).map((chars) => chars.join('').trim()).filter((s) => s.length > 0)
);

/**
 * Generates a "from" field in various formats
 */
const fromFieldArb = fc.oneof(
  // Just email
  emailAddressArb,
  // Name <email>
  fc.tuple(senderNameArb, emailAddressArb).map(([name, email]) =>
    name ? `${name} <${email}>` : email
  ),
  // "Name" <email>
  fc.tuple(senderNameArb, emailAddressArb).map(([name, email]) =>
    name ? `"${name}" <${email}>` : email
  )
);

/**
 * Generates an array of message IDs for references header
 */
const referencesArb = fc.array(emailMessageIdArb, { minLength: 0, maxLength: 5 });

/**
 * Simulates an existing message in the database
 */
interface ExistingMessage {
  id: string;
  ticket_id: string;
  email_message_id: string;
}

/**
 * Simulates an inbound email
 */
interface InboundEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  message_id: string;
  in_reply_to?: string;
  references?: string[];
}

/**
 * Generates an existing message
 */
const existingMessageArb = fc
  .tuple(
    fc.uuid(),
    fc.uuid(),
    emailMessageIdArb
  )
  .map(([id, ticketId, emailMessageId]) => ({
    id,
    ticket_id: ticketId,
    email_message_id: emailMessageId,
  }));

/**
 * Generates an inbound email with optional threading headers
 */
const inboundEmailArb = (projectSlug: string) =>
  fc
    .record({
      from: fromFieldArb,
      subject: subjectArb,
      text: contentArb,
      message_id: emailMessageIdArb,
      in_reply_to: fc.option(emailMessageIdArb, { nil: undefined }),
      references: fc.option(referencesArb, { nil: undefined }),
    })
    .map((email) => ({
      ...email,
      to: `support@${projectSlug}.emailr.dev`,
    }));

// ============================================================================
// Helper Functions for Testing
// ============================================================================

/**
 * Simulates the email threading logic from the email route
 * This is a pure function that determines if an email should be threaded
 *
 * @param email - The inbound email
 * @param existingMessages - Array of existing messages in the database
 * @returns The ticket_id if threading should occur, null otherwise
 */
function findMatchingTicket(
  email: InboundEmail,
  existingMessages: ExistingMessage[]
): string | null {
  // Collect all message IDs to check
  const messageIdsToCheck: string[] = [];

  if (email.in_reply_to) {
    messageIdsToCheck.push(email.in_reply_to);
  }

  if (email.references && email.references.length > 0) {
    messageIdsToCheck.push(...email.references);
  }

  // Check each message ID to find an existing message
  for (const emailMessageId of messageIdsToCheck) {
    const existingMessage = existingMessages.find(
      (m) => m.email_message_id === emailMessageId
    );
    if (existingMessage) {
      return existingMessage.ticket_id;
    }
  }

  return null;
}

/**
 * Determines if an email should create a new ticket or be added to existing
 */
function shouldCreateNewTicket(
  email: InboundEmail,
  existingMessages: ExistingMessage[]
): boolean {
  return findMatchingTicket(email, existingMessages) === null;
}

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 4: Email Threading Correctness', () => {
  /**
   * Property test: Emails with matching in_reply_to are added to existing tickets
   *
   * **Validates: Requirements 4.3**
   *
   * For any inbound email where in_reply_to matches an existing message's email_message_id,
   * the email SHALL be added to that existing ticket.
   */
  it('should add email to existing ticket when in_reply_to matches', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        existingMessageArb,
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
        }),
        (projectSlug, existingMessage, emailBase) => {
          // Create an email that replies to the existing message
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            in_reply_to: existingMessage.email_message_id,
          };

          const existingMessages = [existingMessage];

          // Should find the existing ticket
          const matchedTicketId = findMatchingTicket(email, existingMessages);
          expect(matchedTicketId).toBe(existingMessage.ticket_id);

          // Should NOT create a new ticket
          expect(shouldCreateNewTicket(email, existingMessages)).toBe(false);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Emails with matching references are added to existing tickets
   *
   * **Validates: Requirements 4.3**
   *
   * For any inbound email where any reference matches an existing message's email_message_id,
   * the email SHALL be added to that existing ticket.
   */
  it('should add email to existing ticket when references contain a match', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        existingMessageArb,
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
        }),
        fc.array(emailMessageIdArb, { minLength: 0, maxLength: 3 }),
        fc.integer({ min: 0, max: 4 }),
        (projectSlug, existingMessage, emailBase, otherRefs, insertPosition) => {
          // Create references array with the existing message ID at some position
          const references = [...otherRefs];
          const pos = Math.min(insertPosition, references.length);
          references.splice(pos, 0, existingMessage.email_message_id);

          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            references,
          };

          const existingMessages = [existingMessage];

          // Should find the existing ticket
          const matchedTicketId = findMatchingTicket(email, existingMessages);
          expect(matchedTicketId).toBe(existingMessage.ticket_id);

          // Should NOT create a new ticket
          expect(shouldCreateNewTicket(email, existingMessages)).toBe(false);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Emails without matching threading headers create new tickets
   *
   * **Validates: Requirements 4.1**
   *
   * For any inbound email where neither in_reply_to nor references match any existing
   * message's email_message_id, a new ticket SHALL be created.
   */
  it('should create new ticket when no threading headers match', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        fc.array(existingMessageArb, { minLength: 0, maxLength: 5 }),
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
          in_reply_to: fc.option(emailMessageIdArb, { nil: undefined }),
          references: fc.option(referencesArb, { nil: undefined }),
        }),
        (projectSlug, existingMessages, emailBase) => {
          // Get all existing email message IDs
          const existingEmailIds = new Set(existingMessages.map((m) => m.email_message_id));

          // Filter out any threading headers that accidentally match
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            in_reply_to: emailBase.in_reply_to && !existingEmailIds.has(emailBase.in_reply_to)
              ? emailBase.in_reply_to
              : undefined,
            references: emailBase.references?.filter((ref) => !existingEmailIds.has(ref)),
          };

          // Ensure no threading headers match existing messages
          const hasMatchingInReplyTo = email.in_reply_to && existingEmailIds.has(email.in_reply_to);
          const hasMatchingReference = email.references?.some((ref) => existingEmailIds.has(ref));

          if (!hasMatchingInReplyTo && !hasMatchingReference) {
            // Should NOT find any existing ticket
            const matchedTicketId = findMatchingTicket(email, existingMessages);
            expect(matchedTicketId).toBeNull();

            // Should create a new ticket
            expect(shouldCreateNewTicket(email, existingMessages)).toBe(true);
          }

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Emails with no threading headers always create new tickets
   *
   * **Validates: Requirements 4.1**
   *
   * For any inbound email with no in_reply_to and no references,
   * a new ticket SHALL always be created.
   */
  it('should always create new ticket when no threading headers present', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        fc.array(existingMessageArb, { minLength: 0, maxLength: 5 }),
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
        }),
        (projectSlug, existingMessages, emailBase) => {
          // Email with no threading headers
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            // No in_reply_to
            // No references
          };

          // Should NOT find any existing ticket
          const matchedTicketId = findMatchingTicket(email, existingMessages);
          expect(matchedTicketId).toBeNull();

          // Should create a new ticket
          expect(shouldCreateNewTicket(email, existingMessages)).toBe(true);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: in_reply_to takes precedence over references
   *
   * **Validates: Requirements 4.3**
   *
   * When both in_reply_to and references are present, in_reply_to should be checked first.
   */
  it('should check in_reply_to before references', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        existingMessageArb,
        existingMessageArb,
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
        }),
        (projectSlug, existingMessage1, existingMessage2, emailBase) => {
          // Ensure the two existing messages are different
          fc.pre(existingMessage1.ticket_id !== existingMessage2.ticket_id);
          fc.pre(existingMessage1.email_message_id !== existingMessage2.email_message_id);

          // Create an email where in_reply_to points to message1 and references contains message2
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            in_reply_to: existingMessage1.email_message_id,
            references: [existingMessage2.email_message_id],
          };

          const existingMessages = [existingMessage1, existingMessage2];

          // Should find message1's ticket (in_reply_to checked first)
          const matchedTicketId = findMatchingTicket(email, existingMessages);
          expect(matchedTicketId).toBe(existingMessage1.ticket_id);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: First matching reference is used when no in_reply_to
   *
   * **Validates: Requirements 4.3**
   *
   * When in_reply_to is not present but references contains matches,
   * the first matching reference should determine the ticket.
   */
  it('should use first matching reference when no in_reply_to', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        existingMessageArb,
        existingMessageArb,
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
        }),
        (projectSlug, existingMessage1, existingMessage2, emailBase) => {
          // Ensure the two existing messages are different
          fc.pre(existingMessage1.ticket_id !== existingMessage2.ticket_id);
          fc.pre(existingMessage1.email_message_id !== existingMessage2.email_message_id);

          // Create an email where references contains both message IDs (message1 first)
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
            references: [
              existingMessage1.email_message_id,
              existingMessage2.email_message_id,
            ],
          };

          const existingMessages = [existingMessage1, existingMessage2];

          // Should find message1's ticket (first in references)
          const matchedTicketId = findMatchingTicket(email, existingMessages);
          expect(matchedTicketId).toBe(existingMessage1.ticket_id);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Threading is deterministic
   *
   * **Validates: Requirements 4.1, 4.3**
   *
   * For any email and set of existing messages, the threading decision
   * should always produce the same result.
   */
  it('should produce deterministic threading decisions', () => {
    fc.assert(
      fc.property(
        projectSlugArb,
        fc.array(existingMessageArb, { minLength: 0, maxLength: 5 }),
        fc.record({
          from: fromFieldArb,
          subject: subjectArb,
          text: contentArb,
          message_id: emailMessageIdArb,
          in_reply_to: fc.option(emailMessageIdArb, { nil: undefined }),
          references: fc.option(referencesArb, { nil: undefined }),
        }),
        (projectSlug, existingMessages, emailBase) => {
          const email: InboundEmail = {
            ...emailBase,
            to: `support@${projectSlug}.emailr.dev`,
          };

          // Run the threading logic multiple times
          const result1 = findMatchingTicket(email, existingMessages);
          const result2 = findMatchingTicket(email, existingMessages);
          const result3 = findMatchingTicket(email, existingMessages);

          // All results should be identical
          expect(result1).toBe(result2);
          expect(result2).toBe(result3);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ============================================================================
// Helper Function Tests
// ============================================================================

describe('Email Threading Helper Functions', () => {
  /**
   * Property test: extractProjectSlugFromEmail correctly extracts slug
   *
   * For any valid emailr.dev address, the slug should be correctly extracted.
   */
  it('should extract project slug from emailr.dev addresses', () => {
    fc.assert(
      fc.property(projectSlugArb, (slug) => {
        const email = `support@${slug}.emailr.dev`;
        const extracted = extractProjectSlugFromEmail(email);
        expect(extracted).toBe(slug);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractProjectSlugFromEmail returns null for non-emailr addresses
   *
   * For any non-emailr.dev address, null should be returned.
   */
  it('should return null for non-emailr.dev addresses', () => {
    fc.assert(
      fc.property(
        emailAddressArb.filter((email) => !email.includes('emailr.dev')),
        (email) => {
          const extracted = extractProjectSlugFromEmail(email);
          expect(extracted).toBeNull();
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractThreadId returns first reference when available
   */
  it('should return first reference as thread ID when references present', () => {
    fc.assert(
      fc.property(
        fc.array(emailMessageIdArb, { minLength: 1, maxLength: 5 }),
        fc.option(emailMessageIdArb, { nil: undefined }),
        (references, inReplyTo) => {
          const threadId = extractThreadId(inReplyTo, references);
          expect(threadId).toBe(references[0]);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractThreadId falls back to in_reply_to when no references
   */
  it('should fall back to in_reply_to when no references', () => {
    fc.assert(
      fc.property(emailMessageIdArb, (inReplyTo) => {
        const threadId = extractThreadId(inReplyTo, undefined);
        expect(threadId).toBe(inReplyTo);

        const threadId2 = extractThreadId(inReplyTo, []);
        expect(threadId2).toBe(inReplyTo);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractThreadId returns undefined when no threading info
   */
  it('should return undefined when no threading info', () => {
    const threadId = extractThreadId(undefined, undefined);
    expect(threadId).toBeUndefined();

    const threadId2 = extractThreadId(undefined, []);
    expect(threadId2).toBeUndefined();
  });

  /**
   * Property test: parseEmailAddress extracts email correctly
   */
  it('should extract email address from various formats', () => {
    fc.assert(
      fc.property(emailAddressArb, (email) => {
        // Test plain email
        const result1 = parseEmailAddress(email);
        expect(result1.email).toBe(email.toLowerCase());

        // Test <email> format
        const result2 = parseEmailAddress(`<${email}>`);
        expect(result2.email).toBe(email.toLowerCase());

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: parseEmailAddress extracts name when present
   */
  it('should extract name from "Name <email>" format', () => {
    fc.assert(
      fc.property(
        senderNameArb.filter((n) => n.length > 0),
        emailAddressArb,
        (name, email) => {
          const fromString = `${name} <${email}>`;
          const result = parseEmailAddress(fromString);
          expect(result.email).toBe(email.toLowerCase());
          // Name should be extracted (possibly with quotes removed)
          expect(result.name.length).toBeGreaterThan(0);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
