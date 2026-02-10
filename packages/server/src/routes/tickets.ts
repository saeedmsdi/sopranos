/**
 * Sopranos Server - Tickets Route
 * GET /api/tickets - List tickets
 * GET /api/tickets/:id - Get ticket with messages
 * POST /api/tickets - Create ticket (internal/webhook use)
 * POST /api/tickets/:id/messages - Add message to ticket
 * 
 * Requirements: 9.3, 9.4, 9.5, 9.6
 * - THE Server SHALL expose GET /api/tickets to list tickets for the authenticated project
 * - THE Server SHALL expose GET /api/tickets/:id to retrieve a ticket with all its messages
 * - THE Server SHALL expose POST /api/tickets to create tickets (used by email webhook)
 * - THE Server SHALL expose POST /api/tickets/:id/messages to add messages to a ticket
 * 
 * Note: All routes in this file REQUIRE authentication (auth middleware)
 */

import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Env, Variables } from '../index';
import { createDatabaseClient } from '../lib/db';
import { getAuthenticatedProjectId } from '../middleware/auth';

// ============================================================================
// Zod Schemas for OpenAPI
// ============================================================================

const TicketStatusSchema = z.enum(['open', 'closed', 'pending']).openapi({
  description: 'Ticket status',
  example: 'open',
});

const TicketPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent']).openapi({
  description: 'Ticket priority',
  example: 'normal',
});

const TicketChannelSchema = z.enum(['email', 'api']).openapi({
  description: 'Ticket channel',
  example: 'email',
});

const MessageRoleSchema = z.enum(['customer', 'agent', 'draft', 'system']).openapi({
  description: 'Message role',
  example: 'customer',
});

const MessageSchema = z.object({
  id: z.string().uuid(),
  ticket_id: z.string().uuid(),
  role: MessageRoleSchema,
  content: z.string(),
  content_html: z.string().nullable(),
  sender_email: z.string().nullable(),
  sender_name: z.string().nullable(),
  email_message_id: z.string().nullable(),
  metadata: z.record(z.unknown()),
  created_at: z.string().datetime(),
}).openapi('Message');

const TicketSchema = z.object({
  id: z.string().uuid(),
  project_id: z.string().uuid(),
  short_id: z.string(),
  subject: z.string(),
  status: TicketStatusSchema,
  priority: TicketPrioritySchema,
  channel: TicketChannelSchema,
  customer_email: z.string().nullable(),
  customer_name: z.string().nullable(),
  tags: z.array(z.string()),
  assigned_to: z.string().nullable(),
  metadata: z.record(z.unknown()),
  created_at: z.string().datetime(),
  updated_at: z.string().datetime(),
  resolved_at: z.string().datetime().nullable(),
}).openapi('Ticket');

const TicketWithMessagesSchema = TicketSchema.extend({
  messages: z.array(MessageSchema),
}).openapi('TicketWithMessages');

const ListTicketsQuerySchema = z.object({
  status: z.enum(['open', 'closed', 'pending', 'all']).optional().openapi({
    description: 'Filter by ticket status',
    example: 'open',
  }),
  limit: z.string().transform(Number).pipe(z.number().int().min(1).max(100)).optional().openapi({
    description: 'Maximum number of tickets to return',
    example: '50',
  }),
  offset: z.string().transform(Number).pipe(z.number().int().min(0)).optional().openapi({
    description: 'Number of tickets to skip',
    example: '0',
  }),
}).openapi('ListTicketsQuery');

const CreateTicketRequestSchema = z.object({
  subject: z.string().min(1).max(500).openapi({
    description: 'Ticket subject',
    example: 'Help with billing',
  }),
  status: TicketStatusSchema.optional(),
  priority: TicketPrioritySchema.optional(),
  channel: TicketChannelSchema.optional(),
  customer_email: z.string().email().optional().nullable().openapi({
    description: 'Customer email address',
    example: 'customer@example.com',
  }),
  customer_name: z.string().optional().nullable().openapi({
    description: 'Customer name',
    example: 'John Doe',
  }),
  tags: z.array(z.string()).optional().openapi({
    description: 'Ticket tags',
    example: ['billing', 'urgent'],
  }),
  metadata: z.record(z.unknown()).optional().openapi({
    description: 'Additional metadata',
  }),
}).openapi('CreateTicketRequest');

const CreateMessageRequestSchema = z.object({
  role: MessageRoleSchema,
  content: z.string().min(1).openapi({
    description: 'Message content',
    example: 'Thank you for reaching out...',
  }),
  content_html: z.string().optional().nullable().openapi({
    description: 'HTML version of the message content',
  }),
}).openapi('CreateMessageRequest');

const ErrorResponseSchema = z.object({
  error: z.string(),
  message: z.string(),
}).openapi('ErrorResponse');

const TicketIdParamSchema = z.object({
  id: z.string().uuid().openapi({
    description: 'Ticket ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
  }),
}).openapi('TicketIdParam');

// ============================================================================
// Route Definitions
// ============================================================================

const listTicketsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Tickets'],
  summary: 'List tickets',
  description: 'Returns a list of tickets for the authenticated project',
  security: [{ bearerAuth: [] }],
  request: {
    query: ListTicketsQuerySchema,
  },
  responses: {
    200: {
      description: 'List of tickets',
      content: {
        'application/json': {
          schema: z.array(TicketSchema),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const getTicketRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Tickets'],
  summary: 'Get ticket with messages',
  description: 'Returns a ticket with all its messages',
  security: [{ bearerAuth: [] }],
  request: {
    params: TicketIdParamSchema,
  },
  responses: {
    200: {
      description: 'Ticket with messages',
      content: {
        'application/json': {
          schema: TicketWithMessagesSchema,
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    404: {
      description: 'Ticket not found',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const createTicketRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Tickets'],
  summary: 'Create ticket',
  description: 'Creates a new ticket (used by email webhook or API)',
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateTicketRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'Ticket created',
      content: {
        'application/json': {
          schema: TicketSchema,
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
    401: {
      description: 'Unauthorized',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const addMessageRoute = createRoute({
  method: 'post',
  path: '/{id}/messages',
  tags: ['Tickets'],
  summary: 'Add message to ticket',
  description: 'Adds a new message to an existing ticket',
  security: [{ bearerAuth: [] }],
  request: {
    params: TicketIdParamSchema,
    body: {
      content: {
        'application/json': {
          schema: CreateMessageRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'Message created',
      content: {
        'application/json': {
          schema: MessageSchema,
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
    401: {
      description: 'Unauthorized',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    404: {
      description: 'Ticket not found',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

// ============================================================================
// Router
// ============================================================================

const ticketsRouter = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

// GET /api/tickets - List tickets
ticketsRouter.openapi(listTicketsRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const query = c.req.valid('query');
  
  const db = createDatabaseClient(c.env.DB);
  
  const tickets = await db.listTickets(projectId, {
    status: query.status === 'all' ? undefined : query.status,
    limit: query.limit,
    offset: query.offset,
  });

  return c.json(tickets, 200);
});

// GET /api/tickets/:id - Get ticket with messages
ticketsRouter.openapi(getTicketRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const { id } = c.req.valid('param');
  
  const db = createDatabaseClient(c.env.DB);
  
  const ticket = await db.getTicket(id, projectId);
  
  if (!ticket) {
    return c.json({
      error: 'not_found',
      message: 'Ticket not found',
    }, 404);
  }

  return c.json(ticket, 200);
});

// POST /api/tickets - Create ticket
ticketsRouter.openapi(createTicketRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const body = c.req.valid('json');
  
  const db = createDatabaseClient(c.env.DB);
  
  const ticket = await db.createTicket({
    project_id: projectId,
    subject: body.subject,
    status: body.status,
    priority: body.priority,
    channel: body.channel,
    customer_email: body.customer_email ?? null,
    customer_name: body.customer_name ?? null,
    tags: body.tags,
    metadata: body.metadata,
  });

  return c.json(ticket, 201);
});

// POST /api/tickets/:id/messages - Add message
ticketsRouter.openapi(addMessageRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const { id } = c.req.valid('param');
  const body = c.req.valid('json');
  
  const db = createDatabaseClient(c.env.DB);
  
  // Verify ticket exists and belongs to project
  const ticket = await db.getTicket(id, projectId);
  
  if (!ticket) {
    return c.json({
      error: 'not_found',
      message: 'Ticket not found',
    }, 404);
  }
  
  const message = await db.createMessage({
    ticket_id: id,
    role: body.role,
    content: body.content,
    content_html: body.content_html ?? null,
  });

  return c.json(message, 201);
});

export { ticketsRouter };
