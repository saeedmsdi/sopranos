/**
 * Sopranos Server - Email Route
 * POST /api/email/inbound - emailr.dev webhook handler
 *
 * Requirements:
 * - 4.1: WHEN the server receives a POST to /api/email/inbound from emailr.dev, THE Server SHALL create a new ticket if no matching thread exists
 * - 4.2: WHEN creating a ticket from an inbound email, THE Server SHALL extract subject, customer email, customer name, and message content
 * - 4.3: WHEN an inbound email matches an existing ticket thread (via email message ID or subject), THE Server SHALL add the message to that ticket
 * - 4.4: WHEN a ticket is created or updated, THE Server SHALL store the email_message_id for threading
 * - 4.5: THE Server SHALL validate the emailr.dev webhook signature before processing inbound emails
 * - 4.6: IF webhook validation fails, THEN THE Server SHALL return a 401 status and not process the email
 *
 * Note: This route uses webhook signature validation instead of API key authentication
 */

import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Env, Variables } from '../index';
import { createDatabaseClient } from '../lib/db';
import {
  createEmailrClient,
  type InboundEmailPayload,
} from '../lib/emailr';

// ============================================================================
// Zod Schemas for OpenAPI
// ============================================================================

const InboundEmailRequestSchema = z.object({
  from: z.string().openapi({
    description: 'Sender email address (may include name)',
    example: 'John Doe <john@example.com>',
  }),
  to: z.string().openapi({
    description: 'Recipient email address',
    example: 'support@myproject.emailr.dev',
  }),
  subject: z.string().openapi({
    description: 'Email subject',
    example: 'Help with my account',
  }),
  text: z.string().openapi({
    description: 'Plain text content of the email',
    example: 'I need help with...',
  }),
  html: z.string().optional().openapi({
    description: 'HTML content of the email',
  }),
  message_id: z.string().openapi({
    description: 'Unique message ID from the email headers',
    example: '<abc123@mail.example.com>',
  }),
  in_reply_to: z.string().optional().openapi({
    description: 'Message ID this email is replying to',
    example: '<def456@mail.example.com>',
  }),
  references: z.array(z.string()).optional().openapi({
    description: 'Array of message IDs in the thread',
    example: ['<def456@mail.example.com>', '<ghi789@mail.example.com>'],
  }),
}).openapi('InboundEmailRequest');

const InboundEmailResponseSchema = z.object({
  success: z.boolean().openapi({
    description: 'Whether the email was processed successfully',
    example: true,
  }),
  ticket_id: z.string().uuid().openapi({
    description: 'ID of the created or updated ticket',
    example: '550e8400-e29b-41d4-a716-446655440000',
  }),
  message_id: z.string().uuid().openapi({
    description: 'ID of the created message',
    example: '660e8400-e29b-41d4-a716-446655440001',
  }),
  is_new_ticket: z.boolean().openapi({
    description: 'Whether a new ticket was created',
    example: true,
  }),
}).openapi('InboundEmailResponse');

const ErrorResponseSchema = z.object({
  error: z.string(),
  message: z.string(),
}).openapi('EmailErrorResponse');

// ============================================================================
// Route Definitions
// ============================================================================

const inboundEmailRoute = createRoute({
  method: 'post',
  path: '/inbound',
  tags: ['Email'],
  summary: 'Receive inbound email webhook',
  description: 'Webhook endpoint for emailr.dev to deliver inbound emails. Creates or updates tickets based on email threading.',
  request: {
    body: {
      content: {
        'application/json': {
          schema: InboundEmailRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Email processed successfully',
      content: {
        'application/json': {
          schema: InboundEmailResponseSchema,
        },
      },
    },
    401: {
      description: 'Invalid webhook signature',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    400: {
      description: 'Invalid request',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    500: {
      description: 'Internal server error',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Extracts the project slug from the recipient email address
 * Expected format: support@<project-slug>.emailr.dev or <anything>@<project-slug>.emailr.dev
 *
 * @param toAddress - The recipient email address
 * @returns The project slug or null if not found
 */
export function extractProjectSlugFromEmail(toAddress: string): string | null {
  // Parse the email address to get the domain
  const emailMatch = toAddress.match(/@([^@]+)$/);
  if (!emailMatch) {
    return null;
  }

  const domain = emailMatch[1].toLowerCase();

  // Check if it's an emailr.dev domain
  const slugMatch = domain.match(/^([^.]+)\.emailr\.dev$/);
  if (!slugMatch) {
    return null;
  }

  return slugMatch[1];
}

/**
 * Finds an existing ticket by checking message references
 * Looks up messages by email_message_id from in_reply_to or references
 *
 * @param db - Database client
 * @param projectId - Project ID to scope the search
 * @param inReplyTo - The in_reply_to header value
 * @param references - Array of message IDs from references header
 * @returns The ticket ID if found, null otherwise
 */
async function findExistingTicketByThread(
  db: ReturnType<typeof createDatabaseClient>,
  projectId: string,
  inReplyTo?: string,
  references?: string[]
): Promise<string | null> {
  // Collect all message IDs to check
  const messageIdsToCheck: string[] = [];

  if (inReplyTo) {
    messageIdsToCheck.push(inReplyTo);
  }

  if (references && references.length > 0) {
    messageIdsToCheck.push(...references);
  }

  // Check each message ID to find an existing message
  for (const emailMessageId of messageIdsToCheck) {
    const existingMessage = await db.getMessageByEmailId(emailMessageId);
    if (existingMessage) {
      // Verify the ticket belongs to this project by fetching it
      const ticket = await db.getTicket(existingMessage.ticket_id, projectId);
      if (ticket) {
        return existingMessage.ticket_id;
      }
    }
  }

  return null;
}

// ============================================================================
// Router
// ============================================================================

const emailRouter = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

// POST /api/email/inbound - emailr.dev webhook
emailRouter.openapi(inboundEmailRoute, async (c) => {
  // Get the raw body for signature validation
  const rawBody = await c.req.text();

  // Get the signature from the header
  const signature = c.req.header('X-Emailr-Signature') ?? '';

  // Create emailr client for validation
  const emailrClient = createEmailrClient(
    c.env.EMAILR_WEBHOOK_SECRET,
    c.env.EMAILR_API_KEY
  );

  // Validate webhook signature (Requirements 4.5, 4.6)
  const isValid = await emailrClient.validateWebhook(signature, rawBody);

  if (!isValid) {
    return c.json(
      {
        error: 'unauthorized',
        message: 'Invalid webhook signature',
      },
      401
    );
  }

  // Parse the body as JSON
  let payload: InboundEmailPayload;
  try {
    payload = JSON.parse(rawBody) as InboundEmailPayload;
  } catch {
    return c.json(
      {
        error: 'bad_request',
        message: 'Invalid JSON payload',
      },
      400
    );
  }

  // Extract project slug from recipient email
  const projectSlug = extractProjectSlugFromEmail(payload.to);

  if (!projectSlug) {
    return c.json(
      {
        error: 'bad_request',
        message: 'Could not determine project from recipient email',
      },
      400
    );
  }

  // Get database client
  const db = createDatabaseClient(c.env.DB);

  // Look up project by slug
  const project = await db.getProjectBySlug(projectSlug);

  if (!project) {
    return c.json(
      {
        error: 'bad_request',
        message: `Project not found for slug: ${projectSlug}`,
      },
      400
    );
  }

  // Parse the inbound email to extract fields (Requirement 4.2)
  const parsedEmail = emailrClient.parseInboundEmail(payload);

  // Try to find an existing ticket by thread (Requirement 4.3)
  const existingTicketId = await findExistingTicketByThread(
    db,
    project.id,
    payload.in_reply_to,
    payload.references
  );

  let ticketId: string;
  let isNewTicket: boolean;

  if (existingTicketId) {
    // Add message to existing ticket (Requirement 4.3)
    ticketId = existingTicketId;
    isNewTicket = false;
  } else {
    // Create a new ticket (Requirement 4.1)
    const newTicket = await db.createTicket({
      project_id: project.id,
      subject: parsedEmail.subject,
      status: 'open',
      priority: 'normal',
      channel: 'email',
      customer_email: parsedEmail.from_email,
      customer_name: parsedEmail.from_name || null,
    });

    ticketId = newTicket.id;
    isNewTicket = true;
  }

  // Create the message with extracted data (Requirements 4.2, 4.4)
  const message = await db.createMessage({
    ticket_id: ticketId,
    role: 'customer',
    content: parsedEmail.content,
    content_html: parsedEmail.content_html ?? null,
    sender_email: parsedEmail.from_email,
    sender_name: parsedEmail.from_name || null,
    email_message_id: parsedEmail.message_id, // Requirement 4.4
  });

  return c.json(
    {
      success: true,
      ticket_id: ticketId,
      message_id: message.id,
      is_new_ticket: isNewTicket,
    },
    200
  );
});

export { emailRouter };
