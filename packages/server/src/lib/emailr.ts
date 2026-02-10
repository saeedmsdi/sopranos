/**
 * Sopranos Server - Emailr Client
 * Handles email integration with emailr.dev for sending and receiving support emails
 *
 * Requirements:
 * - 4.5: THE Server SHALL validate the emailr.dev webhook signature before processing inbound emails
 * - 4.6: IF webhook validation fails, THEN THE Server SHALL return a 401 status and not process the email
 */

// ============================================================================
// Types
// ============================================================================

/**
 * Inbound email payload from emailr.dev webhook
 */
export interface InboundEmailPayload {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  message_id: string;
  in_reply_to?: string;
  references?: string[];
}

/**
 * Parsed email with extracted fields
 */
export interface ParsedEmail {
  from_email: string;
  from_name: string;
  subject: string;
  content: string;
  content_html?: string;
  message_id: string;
  thread_id?: string;
}

/**
 * Parameters for sending an email
 */
export interface SendEmailParams {
  to: string;
  from: string;
  subject: string;
  text: string;
  html?: string;
  in_reply_to?: string;
  references?: string[];
}

/**
 * Result from sending an email
 */
export interface SendEmailResult {
  success: boolean;
  message_id?: string;
  error?: string;
}

/**
 * Emailr client interface
 */
export interface EmailrClient {
  validateWebhook(signature: string, body: string): Promise<boolean>;
  parseInboundEmail(payload: InboundEmailPayload): ParsedEmail;
  sendEmail(params: SendEmailParams): Promise<SendEmailResult>;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Parses an email address string to extract name and email
 * Handles formats like:
 * - "John Doe <john@example.com>"
 * - "<john@example.com>"
 * - "john@example.com"
 *
 * @param fromString - The from field from the email
 * @returns Object with email and name (name may be empty string)
 */
export function parseEmailAddress(fromString: string): { email: string; name: string } {
  // Trim whitespace
  const trimmed = fromString.trim();

  // Check for "Name <email>" format
  const angleMatch = trimmed.match(/^(.+?)\s*<([^>]+)>$/);
  if (angleMatch) {
    return {
      name: angleMatch[1].trim().replace(/^["']|["']$/g, ''), // Remove surrounding quotes
      email: angleMatch[2].trim().toLowerCase(),
    };
  }

  // Check for "<email>" format (no name)
  const angleOnlyMatch = trimmed.match(/^<([^>]+)>$/);
  if (angleOnlyMatch) {
    return {
      name: '',
      email: angleOnlyMatch[1].trim().toLowerCase(),
    };
  }

  // Assume it's just an email address
  return {
    name: '',
    email: trimmed.toLowerCase(),
  };
}

/**
 * Extracts thread ID from in_reply_to or references
 * The thread ID is typically the first message ID in the thread
 *
 * @param inReplyTo - The in_reply_to header value
 * @param references - Array of message IDs from references header
 * @returns The thread ID (first reference or in_reply_to) or undefined
 */
export function extractThreadId(
  inReplyTo?: string,
  references?: string[]
): string | undefined {
  // If we have references, the first one is typically the thread root
  if (references && references.length > 0) {
    return references[0];
  }

  // Fall back to in_reply_to
  if (inReplyTo) {
    return inReplyTo;
  }

  return undefined;
}

/**
 * Converts a hex string to Uint8Array
 */
function hexToUint8Array(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

/**
 * Converts Uint8Array to hex string
 */
function uint8ArrayToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes HMAC-SHA256 signature using Web Crypto API
 *
 * @param secret - The webhook secret key
 * @param body - The request body to sign
 * @returns The hex-encoded HMAC signature
 */
export async function computeHmacSignature(
  secret: string,
  body: string
): Promise<string> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const messageData = encoder.encode(body);

  // Import the secret as a CryptoKey
  const key = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  // Sign the message
  const signature = await crypto.subtle.sign('HMAC', key, messageData);

  // Convert to hex string
  return uint8ArrayToHex(new Uint8Array(signature));
}

/**
 * Performs timing-safe comparison of two strings
 * This prevents timing attacks when comparing signatures
 *
 * @param a - First string
 * @param b - Second string
 * @returns true if strings are equal
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }

  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);

  let result = 0;
  for (let i = 0; i < aBytes.length; i++) {
    result |= aBytes[i] ^ bBytes[i];
  }

  return result === 0;
}

// ============================================================================
// EmailrClient Implementation
// ============================================================================

/**
 * Creates an EmailrClient instance
 *
 * @param webhookSecret - The secret used to validate webhook signatures
 * @param apiKey - The API key for sending emails via emailr.dev
 * @param apiBaseUrl - The base URL for the emailr.dev API (default: https://api.emailr.dev)
 * @returns EmailrClient instance
 */
export function createEmailrClient(
  webhookSecret: string,
  apiKey: string,
  apiBaseUrl: string = 'https://api.emailr.dev'
): EmailrClient {
  return {
    /**
     * Validates the webhook signature from emailr.dev
     * Uses HMAC-SHA256 with timing-safe comparison
     *
     * Requirements: 4.5, 4.6
     *
     * @param signature - The signature from the X-Emailr-Signature header
     * @param body - The raw request body
     * @returns true if signature is valid
     */
    async validateWebhook(signature: string, body: string): Promise<boolean> {
      // Empty or missing signature is invalid
      if (!signature || !body) {
        return false;
      }

      // Compute expected signature
      const expectedSignature = await computeHmacSignature(webhookSecret, body);

      // Handle signature with or without "sha256=" prefix
      const providedSignature = signature.startsWith('sha256=')
        ? signature.slice(7)
        : signature;

      // Use timing-safe comparison to prevent timing attacks
      return timingSafeEqual(providedSignature.toLowerCase(), expectedSignature.toLowerCase());
    },

    /**
     * Parses an inbound email payload into a structured format
     *
     * @param payload - The raw inbound email payload from emailr.dev
     * @returns Parsed email with extracted fields
     */
    parseInboundEmail(payload: InboundEmailPayload): ParsedEmail {
      const { email: fromEmail, name: fromName } = parseEmailAddress(payload.from);
      const threadId = extractThreadId(payload.in_reply_to, payload.references);

      return {
        from_email: fromEmail,
        from_name: fromName,
        subject: payload.subject,
        content: payload.text,
        content_html: payload.html,
        message_id: payload.message_id,
        thread_id: threadId,
      };
    },

    /**
     * Sends an email via the emailr.dev API
     *
     * @param params - Email parameters (to, from, subject, text, etc.)
     * @returns Result with success status and message_id or error
     */
    async sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
      try {
        const response = await fetch(`${apiBaseUrl}/v1/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            to: params.to,
            from: params.from,
            subject: params.subject,
            text: params.text,
            html: params.html,
            headers: {
              ...(params.in_reply_to && { 'In-Reply-To': params.in_reply_to }),
              ...(params.references &&
                params.references.length > 0 && {
                  References: params.references.join(' '),
                }),
            },
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          return {
            success: false,
            error:
              (errorData as { message?: string }).message ||
              `HTTP ${response.status}: ${response.statusText}`,
          };
        }

        const data = (await response.json()) as { message_id?: string };
        return {
          success: true,
          message_id: data.message_id,
        };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error occurred',
        };
      }
    },
  };
}

// ============================================================================
// Standalone Validation Function
// ============================================================================

/**
 * Standalone function to validate webhook signature
 * Useful for middleware that doesn't need the full client
 *
 * @param signature - The signature from the X-Emailr-Signature header
 * @param body - The raw request body
 * @param secret - The webhook secret
 * @returns true if signature is valid
 */
export async function validateWebhookSignature(
  signature: string,
  body: string,
  secret: string
): Promise<boolean> {
  if (!signature || !body || !secret) {
    return false;
  }

  const expectedSignature = await computeHmacSignature(secret, body);

  // Handle signature with or without "sha256=" prefix
  const providedSignature = signature.startsWith('sha256=')
    ? signature.slice(7)
    : signature;

  return timingSafeEqual(providedSignature.toLowerCase(), expectedSignature.toLowerCase());
}
