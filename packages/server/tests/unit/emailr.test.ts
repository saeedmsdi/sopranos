/**
 * Unit tests for the emailr client
 * Tests webhook signature validation, email parsing, and email sending
 *
 * Requirements: 4.5, 4.6
 * - 4.5: THE Server SHALL validate the emailr.dev webhook signature before processing inbound emails
 * - 4.6: IF webhook validation fails, THEN THE Server SHALL return a 401 status and not process the email
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createEmailrClient,
  parseEmailAddress,
  extractThreadId,
  computeHmacSignature,
  timingSafeEqual,
  validateWebhookSignature,
  type InboundEmailPayload,
  type SendEmailParams,
} from '../../src/lib/emailr';

describe('parseEmailAddress', () => {
  it('should parse "Name <email>" format', () => {
    const result = parseEmailAddress('John Doe <john@example.com>');
    expect(result).toEqual({
      name: 'John Doe',
      email: 'john@example.com',
    });
  });

  it('should parse "<email>" format without name', () => {
    const result = parseEmailAddress('<john@example.com>');
    expect(result).toEqual({
      name: '',
      email: 'john@example.com',
    });
  });

  it('should parse plain email format', () => {
    const result = parseEmailAddress('john@example.com');
    expect(result).toEqual({
      name: '',
      email: 'john@example.com',
    });
  });

  it('should handle quoted names', () => {
    const result = parseEmailAddress('"John Doe" <john@example.com>');
    expect(result).toEqual({
      name: 'John Doe',
      email: 'john@example.com',
    });
  });

  it('should handle single-quoted names', () => {
    const result = parseEmailAddress("'John Doe' <john@example.com>");
    expect(result).toEqual({
      name: 'John Doe',
      email: 'john@example.com',
    });
  });

  it('should lowercase email addresses', () => {
    const result = parseEmailAddress('John Doe <JOHN@EXAMPLE.COM>');
    expect(result).toEqual({
      name: 'John Doe',
      email: 'john@example.com',
    });
  });

  it('should trim whitespace', () => {
    const result = parseEmailAddress('  John Doe <john@example.com>  ');
    expect(result).toEqual({
      name: 'John Doe',
      email: 'john@example.com',
    });
  });

  it('should handle names with special characters', () => {
    const result = parseEmailAddress('John O\'Brien <john@example.com>');
    expect(result).toEqual({
      name: "John O'Brien",
      email: 'john@example.com',
    });
  });
});

describe('extractThreadId', () => {
  it('should return first reference as thread ID', () => {
    const result = extractThreadId(
      '<reply@example.com>',
      ['<thread-root@example.com>', '<middle@example.com>', '<reply@example.com>']
    );
    expect(result).toBe('<thread-root@example.com>');
  });

  it('should return in_reply_to when no references', () => {
    const result = extractThreadId('<reply@example.com>', undefined);
    expect(result).toBe('<reply@example.com>');
  });

  it('should return in_reply_to when references is empty', () => {
    const result = extractThreadId('<reply@example.com>', []);
    expect(result).toBe('<reply@example.com>');
  });

  it('should return undefined when no threading info', () => {
    const result = extractThreadId(undefined, undefined);
    expect(result).toBeUndefined();
  });

  it('should return undefined when both are empty', () => {
    const result = extractThreadId(undefined, []);
    expect(result).toBeUndefined();
  });

  it('should prefer references over in_reply_to', () => {
    const result = extractThreadId(
      '<in-reply@example.com>',
      ['<ref-root@example.com>']
    );
    expect(result).toBe('<ref-root@example.com>');
  });
});

describe('computeHmacSignature', () => {
  it('should compute consistent HMAC-SHA256 signature', async () => {
    const secret = 'test-secret';
    const body = '{"test": "data"}';

    const sig1 = await computeHmacSignature(secret, body);
    const sig2 = await computeHmacSignature(secret, body);

    expect(sig1).toBe(sig2);
    expect(sig1).toMatch(/^[a-f0-9]{64}$/); // SHA-256 produces 64 hex chars
  });

  it('should produce different signatures for different bodies', async () => {
    const secret = 'test-secret';

    const sig1 = await computeHmacSignature(secret, 'body1');
    const sig2 = await computeHmacSignature(secret, 'body2');

    expect(sig1).not.toBe(sig2);
  });

  it('should produce different signatures for different secrets', async () => {
    const body = 'same-body';

    const sig1 = await computeHmacSignature('secret1', body);
    const sig2 = await computeHmacSignature('secret2', body);

    expect(sig1).not.toBe(sig2);
  });
});

describe('timingSafeEqual', () => {
  it('should return true for equal strings', () => {
    expect(timingSafeEqual('abc123', 'abc123')).toBe(true);
  });

  it('should return false for different strings', () => {
    expect(timingSafeEqual('abc123', 'abc124')).toBe(false);
  });

  it('should return false for different length strings', () => {
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });

  it('should return true for empty strings', () => {
    expect(timingSafeEqual('', '')).toBe(true);
  });

  it('should return false for empty vs non-empty', () => {
    expect(timingSafeEqual('', 'a')).toBe(false);
  });
});

describe('validateWebhookSignature', () => {
  const secret = 'webhook-secret-123';
  const body = '{"from":"test@example.com","subject":"Test"}';

  it('should return true for valid signature', async () => {
    const expectedSig = await computeHmacSignature(secret, body);
    const result = await validateWebhookSignature(expectedSig, body, secret);
    expect(result).toBe(true);
  });

  it('should return true for valid signature with sha256= prefix', async () => {
    const expectedSig = await computeHmacSignature(secret, body);
    const result = await validateWebhookSignature(`sha256=${expectedSig}`, body, secret);
    expect(result).toBe(true);
  });

  it('should return false for invalid signature', async () => {
    const result = await validateWebhookSignature('invalid-signature', body, secret);
    expect(result).toBe(false);
  });

  it('should return false for empty signature', async () => {
    const result = await validateWebhookSignature('', body, secret);
    expect(result).toBe(false);
  });

  it('should return false for empty body', async () => {
    const sig = await computeHmacSignature(secret, body);
    const result = await validateWebhookSignature(sig, '', secret);
    expect(result).toBe(false);
  });

  it('should return false for empty secret', async () => {
    const sig = await computeHmacSignature(secret, body);
    const result = await validateWebhookSignature(sig, body, '');
    expect(result).toBe(false);
  });

  it('should be case-insensitive for signature comparison', async () => {
    const expectedSig = await computeHmacSignature(secret, body);
    const upperSig = expectedSig.toUpperCase();
    const result = await validateWebhookSignature(upperSig, body, secret);
    expect(result).toBe(true);
  });
});

describe('createEmailrClient', () => {
  const webhookSecret = 'test-webhook-secret';
  const apiKey = 'test-api-key';
  const apiBaseUrl = 'https://api.emailr.dev';

  describe('validateWebhook', () => {
    it('should return true for valid webhook signature', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const body = '{"test":"data"}';
      const signature = await computeHmacSignature(webhookSecret, body);

      const result = await client.validateWebhook(signature, body);
      expect(result).toBe(true);
    });

    it('should return false for invalid webhook signature', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const body = '{"test":"data"}';

      const result = await client.validateWebhook('invalid-sig', body);
      expect(result).toBe(false);
    });

    it('should return false for tampered body', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const originalBody = '{"test":"data"}';
      const tamperedBody = '{"test":"tampered"}';
      const signature = await computeHmacSignature(webhookSecret, originalBody);

      const result = await client.validateWebhook(signature, tamperedBody);
      expect(result).toBe(false);
    });

    it('should handle sha256= prefix in signature', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const body = '{"test":"data"}';
      const signature = await computeHmacSignature(webhookSecret, body);

      const result = await client.validateWebhook(`sha256=${signature}`, body);
      expect(result).toBe(true);
    });
  });

  describe('parseInboundEmail', () => {
    it('should parse a complete inbound email payload', () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const payload: InboundEmailPayload = {
        from: 'John Doe <john@example.com>',
        to: 'support@myapp.com',
        subject: 'Help with my account',
        text: 'I need help with my account.',
        html: '<p>I need help with my account.</p>',
        message_id: '<msg-123@example.com>',
        in_reply_to: '<original-msg@example.com>',
        references: ['<thread-root@example.com>', '<original-msg@example.com>'],
      };

      const result = client.parseInboundEmail(payload);

      expect(result).toEqual({
        from_email: 'john@example.com',
        from_name: 'John Doe',
        subject: 'Help with my account',
        content: 'I need help with my account.',
        content_html: '<p>I need help with my account.</p>',
        message_id: '<msg-123@example.com>',
        thread_id: '<thread-root@example.com>',
      });
    });

    it('should parse email without threading info', () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const payload: InboundEmailPayload = {
        from: 'jane@example.com',
        to: 'support@myapp.com',
        subject: 'New question',
        text: 'This is a new question.',
        message_id: '<new-msg@example.com>',
      };

      const result = client.parseInboundEmail(payload);

      expect(result).toEqual({
        from_email: 'jane@example.com',
        from_name: '',
        subject: 'New question',
        content: 'This is a new question.',
        content_html: undefined,
        message_id: '<new-msg@example.com>',
        thread_id: undefined,
      });
    });

    it('should parse email with only in_reply_to (no references)', () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);
      const payload: InboundEmailPayload = {
        from: 'Customer <customer@example.com>',
        to: 'support@myapp.com',
        subject: 'Re: Your ticket',
        text: 'Thanks for the help!',
        message_id: '<reply-msg@example.com>',
        in_reply_to: '<original@example.com>',
      };

      const result = client.parseInboundEmail(payload);

      expect(result.thread_id).toBe('<original@example.com>');
    });
  });

  describe('sendEmail', () => {
    let originalFetch: typeof global.fetch;

    beforeEach(() => {
      originalFetch = global.fetch;
    });

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('should send email successfully', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ message_id: '<sent-msg@emailr.dev>' }),
      });

      const params: SendEmailParams = {
        to: 'customer@example.com',
        from: 'support@myapp.com',
        subject: 'Re: Your question',
        text: 'Here is the answer to your question.',
        html: '<p>Here is the answer to your question.</p>',
      };

      const result = await client.sendEmail(params);

      expect(result).toEqual({
        success: true,
        message_id: '<sent-msg@emailr.dev>',
      });

      expect(global.fetch).toHaveBeenCalledWith(
        'https://api.emailr.dev/v1/send',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-api-key',
          },
        })
      );
    });

    it('should include threading headers when provided', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ message_id: '<reply@emailr.dev>' }),
      });

      const params: SendEmailParams = {
        to: 'customer@example.com',
        from: 'support@myapp.com',
        subject: 'Re: Your question',
        text: 'Follow-up response.',
        in_reply_to: '<original@example.com>',
        references: ['<thread-root@example.com>', '<original@example.com>'],
      };

      await client.sendEmail(params);

      const fetchCall = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      const body = JSON.parse(fetchCall[1].body);

      expect(body.headers).toEqual({
        'In-Reply-To': '<original@example.com>',
        References: '<thread-root@example.com> <original@example.com>',
      });
    });

    it('should handle API error response', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: async () => ({ message: 'Invalid recipient email' }),
      });

      const params: SendEmailParams = {
        to: 'invalid-email',
        from: 'support@myapp.com',
        subject: 'Test',
        text: 'Test message',
      };

      const result = await client.sendEmail(params);

      expect(result).toEqual({
        success: false,
        error: 'Invalid recipient email',
      });
    });

    it('should handle API error without message', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: async () => ({}),
      });

      const params: SendEmailParams = {
        to: 'customer@example.com',
        from: 'support@myapp.com',
        subject: 'Test',
        text: 'Test message',
      };

      const result = await client.sendEmail(params);

      expect(result).toEqual({
        success: false,
        error: 'HTTP 500: Internal Server Error',
      });
    });

    it('should handle network error', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      const params: SendEmailParams = {
        to: 'customer@example.com',
        from: 'support@myapp.com',
        subject: 'Test',
        text: 'Test message',
      };

      const result = await client.sendEmail(params);

      expect(result).toEqual({
        success: false,
        error: 'Network error',
      });
    });

    it('should handle non-Error exceptions', async () => {
      const client = createEmailrClient(webhookSecret, apiKey, apiBaseUrl);

      global.fetch = vi.fn().mockRejectedValue('String error');

      const params: SendEmailParams = {
        to: 'customer@example.com',
        from: 'support@myapp.com',
        subject: 'Test',
        text: 'Test message',
      };

      const result = await client.sendEmail(params);

      expect(result).toEqual({
        success: false,
        error: 'Unknown error occurred',
      });
    });

    it('should use custom API base URL', async () => {
      const customUrl = 'https://custom.emailr.dev';
      const client = createEmailrClient(webhookSecret, apiKey, customUrl);

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ message_id: '<msg@emailr.dev>' }),
      });

      await client.sendEmail({
        to: 'test@example.com',
        from: 'support@myapp.com',
        subject: 'Test',
        text: 'Test',
      });

      expect(global.fetch).toHaveBeenCalledWith(
        'https://custom.emailr.dev/v1/send',
        expect.any(Object)
      );
    });
  });
});
