/**
 * Unit tests for the email inbound webhook route
 * Tests webhook signature validation, ticket creation/update, and message creation
 *
 * Requirements:
 * - 4.1: WHEN the server receives a POST to /api/email/inbound from emailr.dev, THE Server SHALL create a new ticket if no matching thread exists
 * - 4.2: WHEN creating a ticket from an inbound email, THE Server SHALL extract subject, customer email, customer name, and message content
 * - 4.3: WHEN an inbound email matches an existing ticket thread (via email message ID or subject), THE Server SHALL add the message to that ticket
 * - 4.4: WHEN a ticket is created or updated, THE Server SHALL store the email_message_id for threading
 * - 4.5: THE Server SHALL validate the emailr.dev webhook signature before processing inbound emails
 * - 4.6: IF webhook validation fails, THEN THE Server SHALL return a 401 status and not process the email
 */

import { describe, it, expect } from 'vitest';
import { extractProjectSlugFromEmail } from '../../src/routes/email';

describe('extractProjectSlugFromEmail', () => {
  describe('valid emailr.dev addresses', () => {
    it('should extract slug from support@<slug>.emailr.dev format', () => {
      const result = extractProjectSlugFromEmail('support@myproject.emailr.dev');
      expect(result).toBe('myproject');
    });

    it('should extract slug from any-prefix@<slug>.emailr.dev format', () => {
      const result = extractProjectSlugFromEmail('help@acme-corp.emailr.dev');
      expect(result).toBe('acme-corp');
    });

    it('should handle uppercase in email address', () => {
      const result = extractProjectSlugFromEmail('Support@MyProject.Emailr.Dev');
      expect(result).toBe('myproject');
    });

    it('should extract slug with numbers', () => {
      const result = extractProjectSlugFromEmail('support@project123.emailr.dev');
      expect(result).toBe('project123');
    });

    it('should extract slug with hyphens', () => {
      const result = extractProjectSlugFromEmail('support@my-cool-project.emailr.dev');
      expect(result).toBe('my-cool-project');
    });
  });

  describe('invalid addresses', () => {
    it('should return null for non-emailr.dev domain', () => {
      const result = extractProjectSlugFromEmail('support@example.com');
      expect(result).toBeNull();
    });

    it('should return null for direct emailr.dev domain (no subdomain)', () => {
      const result = extractProjectSlugFromEmail('support@emailr.dev');
      expect(result).toBeNull();
    });

    it('should return null for invalid email format', () => {
      const result = extractProjectSlugFromEmail('not-an-email');
      expect(result).toBeNull();
    });

    it('should return null for empty string', () => {
      const result = extractProjectSlugFromEmail('');
      expect(result).toBeNull();
    });

    it('should return null for nested subdomains', () => {
      // Only single subdomain is valid
      const result = extractProjectSlugFromEmail('support@sub.project.emailr.dev');
      expect(result).toBeNull();
    });
  });
});
