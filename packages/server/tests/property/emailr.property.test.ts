/**
 * Property-based tests for webhook signature validation
 *
 * **Validates: Requirements 4.5, 4.6**
 *
 * Property 6: Webhook Signature Validation
 * *For any* POST request to /api/email/inbound, IF the webhook signature is invalid
 * or missing, THEN the server SHALL return 401 status AND SHALL NOT create or modify
 * any tickets or messages.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  validateWebhookSignature,
  computeHmacSignature,
  createEmailrClient,
  timingSafeEqual,
} from '../../src/lib/emailr';

describe('Property 6: Webhook Signature Validation', () => {
  /**
   * Arbitrary generator for webhook secrets
   * Secrets are typically alphanumeric strings of varying lengths
   */
  const webhookSecretArb = fc.oneof(
    // Short secrets
    fc.string({ minLength: 8, maxLength: 16 }),
    // Medium secrets (typical)
    fc.string({ minLength: 32, maxLength: 64 }),
    // Long secrets
    fc.string({ minLength: 64, maxLength: 128 }),
    // Hex-like secrets
    fc.array(
      fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
      { minLength: 32, maxLength: 64 }
    ).map((arr) => arr.join('')),
    // UUID-based secrets
    fc.uuid(),
  ).filter((s) => s.length > 0);

  /**
   * Arbitrary generator for request bodies
   * Bodies are typically JSON strings representing email payloads
   */
  const requestBodyArb = fc.oneof(
    // Simple JSON objects
    fc.record({
      from: fc.emailAddress(),
      to: fc.emailAddress(),
      subject: fc.string({ minLength: 1, maxLength: 200 }),
      text: fc.string({ minLength: 1, maxLength: 5000 }),
      message_id: fc.string({ minLength: 10, maxLength: 100 }),
    }).map((obj) => JSON.stringify(obj)),
    // Arbitrary JSON strings
    fc.json(),
    // Plain text bodies
    fc.string({ minLength: 1, maxLength: 1000 }),
  ).filter((s) => s.length > 0);

  /**
   * Arbitrary generator for invalid/random signatures
   * These should never match a valid HMAC signature
   */
  const invalidSignatureArb = fc.oneof(
    // Random strings
    fc.string({ minLength: 1, maxLength: 100 }),
    // Random hex-like strings (wrong length)
    fc.array(
      fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
      { minLength: 1, maxLength: 63 } // SHA-256 is 64 chars, so these are wrong length
    ).map((arr) => arr.join('')),
    // Hex strings with wrong length (too long)
    fc.array(
      fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'),
      { minLength: 65, maxLength: 128 }
    ).map((arr) => arr.join('')),
    // Base64-like strings
    fc.base64String({ minLength: 1, maxLength: 100 }),
    // With sha256= prefix but wrong value
    fc.string({ minLength: 1, maxLength: 64 }).map((s) => `sha256=${s}`),
  );

  /**
   * Property test: Valid signatures computed with correct secret pass validation
   *
   * **Validates: Requirements 4.5**
   *
   * For any webhook secret and request body, a signature computed using the correct
   * secret SHALL pass validation.
   */
  it('should accept valid signatures computed with correct secret', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        // Compute the valid signature
        const validSignature = await computeHmacSignature(secret, body);

        // Validate should return true
        const result = await validateWebhookSignature(validSignature, body, secret);
        expect(result).toBe(true);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Valid signatures with sha256= prefix pass validation
   *
   * **Validates: Requirements 4.5**
   *
   * For any webhook secret and request body, a signature with sha256= prefix
   * computed using the correct secret SHALL pass validation.
   */
  it('should accept valid signatures with sha256= prefix', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        // Compute the valid signature with prefix
        const validSignature = await computeHmacSignature(secret, body);
        const prefixedSignature = `sha256=${validSignature}`;

        // Validate should return true
        const result = await validateWebhookSignature(prefixedSignature, body, secret);
        expect(result).toBe(true);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Signatures computed with wrong secret fail validation
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any two different webhook secrets and any request body, a signature computed
   * with one secret SHALL NOT pass validation with a different secret.
   */
  it('should reject signatures computed with wrong secret', async () => {
    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        webhookSecretArb,
        requestBodyArb,
        async (correctSecret, wrongSecret, body) => {
          // Skip if secrets happen to be the same
          fc.pre(correctSecret !== wrongSecret);

          // Compute signature with wrong secret
          const wrongSignature = await computeHmacSignature(wrongSecret, body);

          // Validate with correct secret should return false
          const result = await validateWebhookSignature(wrongSignature, body, correctSecret);
          expect(result).toBe(false);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Signatures fail validation when body is tampered
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any webhook secret and two different request bodies, a signature computed
   * for one body SHALL NOT pass validation for a different body.
   */
  it('should reject signatures when body is tampered', async () => {
    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        requestBodyArb,
        requestBodyArb,
        async (secret, originalBody, tamperedBody) => {
          // Skip if bodies happen to be the same
          fc.pre(originalBody !== tamperedBody);

          // Compute signature for original body
          const signature = await computeHmacSignature(secret, originalBody);

          // Validate with tampered body should return false
          const result = await validateWebhookSignature(signature, tamperedBody, secret);
          expect(result).toBe(false);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Random/invalid signatures fail validation
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any webhook secret, request body, and random signature string,
   * validation SHALL fail (with extremely high probability).
   */
  it('should reject random/invalid signatures', async () => {
    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        requestBodyArb,
        invalidSignatureArb,
        async (secret, body, invalidSignature) => {
          // Validate should return false for random signatures
          const result = await validateWebhookSignature(invalidSignature, body, secret);
          expect(result).toBe(false);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Missing/empty signatures fail validation
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any webhook secret and request body, an empty or missing signature
   * SHALL fail validation.
   */
  it('should reject missing/empty signatures', async () => {
    const emptySignatureArb = fc.constantFrom('', ' ', '\t', '\n', '   ');

    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        requestBodyArb,
        emptySignatureArb,
        async (secret, body, emptySignature) => {
          // Validate should return false for empty signatures
          const result = await validateWebhookSignature(emptySignature, body, secret);
          expect(result).toBe(false);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty body fails validation
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any webhook secret and signature, an empty body SHALL fail validation.
   */
  it('should reject empty body', async () => {
    const emptyBodyArb = fc.constantFrom('', ' ', '\t', '\n');

    await fc.assert(
      fc.asyncProperty(webhookSecretArb, emptyBodyArb, async (secret, emptyBody) => {
        // Even with a "valid" signature for empty body, validation should fail
        // because the implementation rejects empty bodies
        const signature = await computeHmacSignature(secret, 'some-body');
        const result = await validateWebhookSignature(signature, emptyBody, secret);
        expect(result).toBe(false);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty secret fails validation
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any signature and body, an empty secret SHALL fail validation.
   */
  it('should reject empty secret', async () => {
    const emptySecretArb = fc.constantFrom('', ' ', '\t', '\n');

    await fc.assert(
      fc.asyncProperty(requestBodyArb, emptySecretArb, async (body, emptySecret) => {
        const signature = 'any-signature';
        const result = await validateWebhookSignature(signature, body, emptySecret);
        expect(result).toBe(false);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Signature validation is case-insensitive for hex characters
   *
   * **Validates: Requirements 4.5**
   *
   * For any valid signature, both uppercase and lowercase hex representations
   * SHALL pass validation.
   */
  it('should accept signatures regardless of hex case', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        // Compute the valid signature
        const validSignature = await computeHmacSignature(secret, body);

        // Test uppercase
        const upperResult = await validateWebhookSignature(
          validSignature.toUpperCase(),
          body,
          secret
        );
        expect(upperResult).toBe(true);

        // Test lowercase
        const lowerResult = await validateWebhookSignature(
          validSignature.toLowerCase(),
          body,
          secret
        );
        expect(lowerResult).toBe(true);

        // Test mixed case
        const mixedCase = validSignature
          .split('')
          .map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase()))
          .join('');
        const mixedResult = await validateWebhookSignature(mixedCase, body, secret);
        expect(mixedResult).toBe(true);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: EmailrClient.validateWebhook behaves consistently with standalone function
   *
   * **Validates: Requirements 4.5, 4.6**
   *
   * For any inputs, the EmailrClient.validateWebhook method SHALL produce the same
   * result as the standalone validateWebhookSignature function.
   */
  it('should have consistent behavior between client method and standalone function', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        const client = createEmailrClient(secret, 'api-key');

        // Compute valid signature
        const validSignature = await computeHmacSignature(secret, body);

        // Both should return true for valid signature
        const clientResult = await client.validateWebhook(validSignature, body);
        const standaloneResult = await validateWebhookSignature(validSignature, body, secret);
        expect(clientResult).toBe(standaloneResult);
        expect(clientResult).toBe(true);

        // Both should return false for invalid signature
        const invalidSig = 'invalid-signature';
        const clientInvalidResult = await client.validateWebhook(invalidSig, body);
        const standaloneInvalidResult = await validateWebhookSignature(invalidSig, body, secret);
        expect(clientInvalidResult).toBe(standaloneInvalidResult);
        expect(clientInvalidResult).toBe(false);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: HMAC signature is deterministic
   *
   * **Validates: Requirements 4.5**
   *
   * For any secret and body, computing the HMAC signature multiple times
   * SHALL always produce the same result.
   */
  it('should produce deterministic HMAC signatures', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        const sig1 = await computeHmacSignature(secret, body);
        const sig2 = await computeHmacSignature(secret, body);
        const sig3 = await computeHmacSignature(secret, body);

        expect(sig1).toBe(sig2);
        expect(sig2).toBe(sig3);
        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: HMAC signature has correct format (64 hex characters)
   *
   * **Validates: Requirements 4.5**
   *
   * For any secret and body, the computed HMAC-SHA256 signature SHALL be
   * exactly 64 lowercase hexadecimal characters.
   */
  it('should produce signatures with correct format (64 hex chars)', async () => {
    await fc.assert(
      fc.asyncProperty(webhookSecretArb, requestBodyArb, async (secret, body) => {
        const signature = await computeHmacSignature(secret, body);

        // Should be exactly 64 characters (SHA-256 = 256 bits = 32 bytes = 64 hex chars)
        expect(signature.length).toBe(64);

        // Should only contain lowercase hex characters
        expect(signature).toMatch(/^[a-f0-9]{64}$/);

        return true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: timingSafeEqual is reflexive
   *
   * **Validates: Requirements 4.5**
   *
   * For any string, comparing it to itself SHALL return true.
   */
  it('should have reflexive timingSafeEqual', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        return timingSafeEqual(s, s) === true;
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: timingSafeEqual is symmetric
   *
   * **Validates: Requirements 4.5**
   *
   * For any two strings, timingSafeEqual(a, b) SHALL equal timingSafeEqual(b, a).
   */
  it('should have symmetric timingSafeEqual', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        return timingSafeEqual(a, b) === timingSafeEqual(b, a);
      }),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Different strings produce different signatures
   *
   * **Validates: Requirements 4.5**
   *
   * For any secret and two different bodies, the computed signatures SHALL be different.
   */
  it('should produce different signatures for different bodies', async () => {
    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        requestBodyArb,
        requestBodyArb,
        async (secret, body1, body2) => {
          fc.pre(body1 !== body2);

          const sig1 = await computeHmacSignature(secret, body1);
          const sig2 = await computeHmacSignature(secret, body2);

          expect(sig1).not.toBe(sig2);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Different secrets produce different signatures
   *
   * **Validates: Requirements 4.5**
   *
   * For any body and two different secrets, the computed signatures SHALL be different.
   */
  it('should produce different signatures for different secrets', async () => {
    await fc.assert(
      fc.asyncProperty(
        webhookSecretArb,
        webhookSecretArb,
        requestBodyArb,
        async (secret1, secret2, body) => {
          fc.pre(secret1 !== secret2);

          const sig1 = await computeHmacSignature(secret1, body);
          const sig2 = await computeHmacSignature(secret2, body);

          expect(sig1).not.toBe(sig2);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
