/**
 * Property-based tests for email data extraction completeness
 *
 * **Validates: Requirements 4.2, 4.4**
 *
 * Property 5: Email Data Extraction Completeness
 * *For any* valid inbound email payload, the server SHALL extract and store:
 * sender email, sender name (if present), subject, content, and email_message_id.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  createEmailrClient,
  parseEmailAddress,
  type InboundEmailPayload,
  type ParsedEmail,
} from '../../src/lib/emailr';

// ============================================================================
// Arbitrary Generators
// ============================================================================

/**
 * Generates a valid email address
 */
const emailAddressArb = fc.emailAddress();

/**
 * Generates a sender name (can be empty for emails without display name)
 * Uses realistic name patterns to avoid edge cases with special characters
 */
const senderNameArb = fc.oneof(
  // Empty name (just email address)
  fc.constant(''),
  // Simple alphabetic names (most common case)
  fc.array(
    fc.constantFrom(
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '.split('')
    ),
    { minLength: 1, maxLength: 30 }
  ).map((chars) => chars.join('').trim()).filter((s) => s.length > 0),
  // Names with numbers
  fc.array(
    fc.constantFrom(
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 '.split('')
    ),
    { minLength: 1, maxLength: 30 }
  ).map((chars) => chars.join('').trim()).filter((s) => s.length > 0),
);

/**
 * Generates a "from" field in various valid formats
 */
const fromFieldArb = fc.oneof(
  // Just email: john@example.com
  emailAddressArb,
  // Name <email>: John Doe <john@example.com>
  fc.tuple(
    senderNameArb.filter((n) => n.length > 0),
    emailAddressArb
  ).map(([name, email]) => `${name} <${email}>`),
  // "Name" <email>: "John Doe" <john@example.com>
  fc.tuple(
    senderNameArb.filter((n) => n.length > 0),
    emailAddressArb
  ).map(([name, email]) => `"${name}" <${email}>`),
  // <email>: <john@example.com>
  emailAddressArb.map((email) => `<${email}>`),
);

/**
 * Generates a valid email subject
 */
const subjectArb = fc.string({ minLength: 1, maxLength: 200 }).filter((s) => s.trim().length > 0);

/**
 * Generates email content (plain text)
 */
const contentArb = fc.string({ minLength: 1, maxLength: 5000 }).filter((s) => s.trim().length > 0);

/**
 * Generates optional HTML content
 */
const htmlContentArb = fc.option(
  fc.string({ minLength: 1, maxLength: 5000 }).map((s) => `<html><body>${s}</body></html>`),
  { nil: undefined }
);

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
 * Generates a complete valid inbound email payload
 */
const inboundEmailPayloadArb = (projectSlug: string) =>
  fc.record({
    from: fromFieldArb,
    to: fc.constant(`support@${projectSlug}.emailr.dev`),
    subject: subjectArb,
    text: contentArb,
    html: htmlContentArb,
    message_id: emailMessageIdArb,
    in_reply_to: fc.option(emailMessageIdArb, { nil: undefined }),
    references: fc.option(
      fc.array(emailMessageIdArb, { minLength: 0, maxLength: 5 }),
      { nil: undefined }
    ),
  }) as fc.Arbitrary<InboundEmailPayload>;

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 5: Email Data Extraction Completeness', () => {
  /**
   * Property test: Sender email is always extracted from valid payloads
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload, the sender email SHALL be extracted.
   */
  it('should always extract sender email from valid payloads', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');
            const parsed = client.parseInboundEmail(payload);

            // Sender email must be extracted and non-empty
            expect(parsed.from_email).toBeDefined();
            expect(typeof parsed.from_email).toBe('string');
            expect(parsed.from_email.length).toBeGreaterThan(0);

            // Sender email should be a valid email format (contains @)
            expect(parsed.from_email).toContain('@');

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });

  /**
   * Property test: Sender name is extracted when present in the from field
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload with a sender name in the from field,
   * the sender name SHALL be extracted.
   */
  it('should extract sender name when present in from field', () => {
    fc.assert(
      fc.property(
        senderNameArb.filter((n) => n.length > 0),
        emailAddressArb,
        projectSlugArb,
        subjectArb,
        contentArb,
        emailMessageIdArb,
        (name, email, projectSlug, subject, text, messageId) => {
          const client = createEmailrClient('test-secret', 'test-api-key');

          // Test "Name <email>" format
          const payload1: InboundEmailPayload = {
            from: `${name} <${email}>`,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
          };

          const parsed1 = client.parseInboundEmail(payload1);
          expect(parsed1.from_name).toBeDefined();
          expect(parsed1.from_name.length).toBeGreaterThan(0);

          // Test '"Name" <email>' format
          const payload2: InboundEmailPayload = {
            from: `"${name}" <${email}>`,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
          };

          const parsed2 = client.parseInboundEmail(payload2);
          expect(parsed2.from_name).toBeDefined();
          expect(parsed2.from_name.length).toBeGreaterThan(0);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Sender name is empty string when not present
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload without a sender name (just email address),
   * the sender name SHALL be an empty string.
   */
  it('should return empty sender name when not present in from field', () => {
    fc.assert(
      fc.property(
        emailAddressArb,
        projectSlugArb,
        subjectArb,
        contentArb,
        emailMessageIdArb,
        (email, projectSlug, subject, text, messageId) => {
          const client = createEmailrClient('test-secret', 'test-api-key');

          // Test plain email format
          const payload1: InboundEmailPayload = {
            from: email,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
          };

          const parsed1 = client.parseInboundEmail(payload1);
          expect(parsed1.from_name).toBe('');

          // Test <email> format
          const payload2: InboundEmailPayload = {
            from: `<${email}>`,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
          };

          const parsed2 = client.parseInboundEmail(payload2);
          expect(parsed2.from_name).toBe('');

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Subject is always extracted from valid payloads
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload, the subject SHALL be extracted exactly as provided.
   */
  it('should always extract subject from valid payloads', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');
            const parsed = client.parseInboundEmail(payload);

            // Subject must be extracted
            expect(parsed.subject).toBeDefined();
            expect(typeof parsed.subject).toBe('string');

            // Subject should match the original payload
            expect(parsed.subject).toBe(payload.subject);

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });

  /**
   * Property test: Content is always extracted from valid payloads
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload, the content SHALL be extracted exactly as provided.
   */
  it('should always extract content from valid payloads', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');
            const parsed = client.parseInboundEmail(payload);

            // Content must be extracted
            expect(parsed.content).toBeDefined();
            expect(typeof parsed.content).toBe('string');

            // Content should match the original payload text
            expect(parsed.content).toBe(payload.text);

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });

  /**
   * Property test: email_message_id is always extracted from valid payloads
   *
   * **Validates: Requirements 4.4**
   *
   * For any valid inbound email payload, the email_message_id SHALL be extracted
   * exactly as provided for threading purposes.
   */
  it('should always extract email_message_id from valid payloads', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');
            const parsed = client.parseInboundEmail(payload);

            // email_message_id must be extracted
            expect(parsed.message_id).toBeDefined();
            expect(typeof parsed.message_id).toBe('string');
            expect(parsed.message_id.length).toBeGreaterThan(0);

            // email_message_id should match the original payload
            expect(parsed.message_id).toBe(payload.message_id);

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });

  /**
   * Property test: HTML content is extracted when present
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload with HTML content,
   * the HTML content SHALL be extracted.
   */
  it('should extract HTML content when present', () => {
    fc.assert(
      fc.property(
        fromFieldArb,
        projectSlugArb,
        subjectArb,
        contentArb,
        fc.string({ minLength: 1, maxLength: 1000 }).map((s) => `<html><body>${s}</body></html>`),
        emailMessageIdArb,
        (from, projectSlug, subject, text, html, messageId) => {
          const client = createEmailrClient('test-secret', 'test-api-key');

          const payload: InboundEmailPayload = {
            from,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            html,
            message_id: messageId,
          };

          const parsed = client.parseInboundEmail(payload);

          // HTML content should be extracted
          expect(parsed.content_html).toBeDefined();
          expect(parsed.content_html).toBe(html);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: HTML content is undefined when not present
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload without HTML content,
   * the content_html field SHALL be undefined.
   */
  it('should have undefined HTML content when not present', () => {
    fc.assert(
      fc.property(
        fromFieldArb,
        projectSlugArb,
        subjectArb,
        contentArb,
        emailMessageIdArb,
        (from, projectSlug, subject, text, messageId) => {
          const client = createEmailrClient('test-secret', 'test-api-key');

          const payload: InboundEmailPayload = {
            from,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
            // No html field
          };

          const parsed = client.parseInboundEmail(payload);

          // HTML content should be undefined
          expect(parsed.content_html).toBeUndefined();

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All required fields are extracted together
   *
   * **Validates: Requirements 4.2, 4.4**
   *
   * For any valid inbound email payload, ALL required fields SHALL be extracted:
   * sender email, sender name (if present), subject, content, and email_message_id.
   */
  it('should extract all required fields from any valid payload', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');
            const parsed = client.parseInboundEmail(payload);

            // Verify all required fields are present
            expect(parsed).toHaveProperty('from_email');
            expect(parsed).toHaveProperty('from_name');
            expect(parsed).toHaveProperty('subject');
            expect(parsed).toHaveProperty('content');
            expect(parsed).toHaveProperty('message_id');

            // Verify types
            expect(typeof parsed.from_email).toBe('string');
            expect(typeof parsed.from_name).toBe('string');
            expect(typeof parsed.subject).toBe('string');
            expect(typeof parsed.content).toBe('string');
            expect(typeof parsed.message_id).toBe('string');

            // Verify non-empty required fields
            expect(parsed.from_email.length).toBeGreaterThan(0);
            expect(parsed.subject.length).toBeGreaterThan(0);
            expect(parsed.content.length).toBeGreaterThan(0);
            expect(parsed.message_id.length).toBeGreaterThan(0);

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });

  /**
   * Property test: Extracted email is normalized to lowercase
   *
   * **Validates: Requirements 4.2**
   *
   * For any valid inbound email payload, the extracted sender email
   * SHALL be normalized to lowercase.
   */
  it('should normalize sender email to lowercase', () => {
    fc.assert(
      fc.property(
        emailAddressArb,
        projectSlugArb,
        subjectArb,
        contentArb,
        emailMessageIdArb,
        (email, projectSlug, subject, text, messageId) => {
          const client = createEmailrClient('test-secret', 'test-api-key');

          // Create payload with mixed case email
          const mixedCaseEmail = email
            .split('')
            .map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase()))
            .join('');

          const payload: InboundEmailPayload = {
            from: mixedCaseEmail,
            to: `support@${projectSlug}.emailr.dev`,
            subject,
            text,
            message_id: messageId,
          };

          const parsed = client.parseInboundEmail(payload);

          // Email should be lowercase
          expect(parsed.from_email).toBe(parsed.from_email.toLowerCase());

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Extraction is deterministic
   *
   * **Validates: Requirements 4.2, 4.4**
   *
   * For any valid inbound email payload, parsing it multiple times
   * SHALL always produce the same result.
   */
  it('should produce deterministic extraction results', () => {
    fc.assert(
      fc.property(projectSlugArb, (projectSlug) => {
        return fc.assert(
          fc.property(inboundEmailPayloadArb(projectSlug), (payload) => {
            const client = createEmailrClient('test-secret', 'test-api-key');

            // Parse multiple times
            const parsed1 = client.parseInboundEmail(payload);
            const parsed2 = client.parseInboundEmail(payload);
            const parsed3 = client.parseInboundEmail(payload);

            // All results should be identical
            expect(parsed1.from_email).toBe(parsed2.from_email);
            expect(parsed2.from_email).toBe(parsed3.from_email);

            expect(parsed1.from_name).toBe(parsed2.from_name);
            expect(parsed2.from_name).toBe(parsed3.from_name);

            expect(parsed1.subject).toBe(parsed2.subject);
            expect(parsed2.subject).toBe(parsed3.subject);

            expect(parsed1.content).toBe(parsed2.content);
            expect(parsed2.content).toBe(parsed3.content);

            expect(parsed1.message_id).toBe(parsed2.message_id);
            expect(parsed2.message_id).toBe(parsed3.message_id);

            return true;
          }),
          { numRuns: 50 }
        );
      }),
      { numRuns: 2 }
    );
  });
});

// ============================================================================
// Helper Function Tests
// ============================================================================

describe('Email Data Extraction Helper Functions', () => {
  /**
   * Property test: parseEmailAddress extracts email from all valid formats
   *
   * **Validates: Requirements 4.2**
   */
  it('should extract email from all valid from field formats', () => {
    fc.assert(
      fc.property(emailAddressArb, (email) => {
        // Plain email
        const result1 = parseEmailAddress(email);
        expect(result1.email).toBe(email.toLowerCase());

        // <email> format
        const result2 = parseEmailAddress(`<${email}>`);
        expect(result2.email).toBe(email.toLowerCase());

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: parseEmailAddress extracts name correctly
   *
   * **Validates: Requirements 4.2**
   */
  it('should extract name from "Name <email>" format', () => {
    // Use simple alphabetic names for this test
    const simpleNameArb = fc.array(
      fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '.split('')),
      { minLength: 2, maxLength: 20 }
    ).map((chars) => chars.join('').trim()).filter((s) => s.length > 0);

    fc.assert(
      fc.property(
        simpleNameArb,
        emailAddressArb,
        (name, email) => {
          // Name <email> format
          const result1 = parseEmailAddress(`${name} <${email}>`);
          expect(result1.email).toBe(email.toLowerCase());
          expect(result1.name.length).toBeGreaterThan(0);

          // "Name" <email> format - outer quotes should be stripped
          const result2 = parseEmailAddress(`"${name}" <${email}>`);
          expect(result2.email).toBe(email.toLowerCase());
          // Name should be extracted (quotes stripped)
          expect(result2.name).toBe(name);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: parseEmailAddress returns empty name for email-only formats
   *
   * **Validates: Requirements 4.2**
   */
  it('should return empty name for email-only formats', () => {
    fc.assert(
      fc.property(emailAddressArb, (email) => {
        // Plain email
        const result1 = parseEmailAddress(email);
        expect(result1.name).toBe('');

        // <email> format
        const result2 = parseEmailAddress(`<${email}>`);
        expect(result2.name).toBe('');

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: parseEmailAddress handles whitespace correctly
   *
   * **Validates: Requirements 4.2**
   */
  it('should handle whitespace in from field', () => {
    fc.assert(
      fc.property(emailAddressArb, (email) => {
        // Email with leading/trailing whitespace
        const result1 = parseEmailAddress(`  ${email}  `);
        expect(result1.email).toBe(email.toLowerCase());

        // <email> with whitespace
        const result2 = parseEmailAddress(`  <${email}>  `);
        expect(result2.email).toBe(email.toLowerCase());

        return true;
      }),
      { numRuns: 100 }
    );
  });
});
