/**
 * Sopranos Server - Sync Route
 * POST /api/sync/pull - Get tickets since timestamp
 * POST /api/sync/push - Push local changes
 * 
 * Requirements: 9.7, 9.8
 * - THE Server SHALL expose POST /api/sync/pull to return tickets updated since a given timestamp
 * - THE Server SHALL expose POST /api/sync/push to accept bulk draft/message updates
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

const MessageRoleSchema = z.enum(['customer', 'agent', 'draft', 'system']).openapi({
  description: 'Message role',
  example: 'agent',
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
}).openapi('SyncMessage');

const TicketStatusSchema = z.enum(['open', 'closed', 'pending']);
const TicketPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);
const TicketChannelSchema = z.enum(['email', 'api']);

const TicketWithMessagesSchema = z.object({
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
  messages: z.array(MessageSchema),
}).openapi('SyncTicketWithMessages');

const PullRequestSchema = z.object({
  since: z.string().datetime().optional().nullable().openapi({
    description: 'ISO 8601 timestamp to fetch tickets updated after this time',
    example: '2024-01-01T00:00:00.000Z',
  }),
}).openapi('PullRequest');

const PullResponseSchema = z.object({
  tickets: z.array(TicketWithMessagesSchema).openapi({
    description: 'Tickets updated since the given timestamp',
  }),
  sync_timestamp: z.string().datetime().openapi({
    description: 'Current server timestamp to use for next pull',
    example: '2024-01-15T12:00:00.000Z',
  }),
}).openapi('PullResponse');

const PushMessageSchema = z.object({
  id: z.string().uuid().optional().openapi({
    description: 'Message ID (optional for new messages)',
  }),
  ticket_id: z.string().uuid().openapi({
    description: 'Ticket ID this message belongs to',
  }),
  role: MessageRoleSchema,
  content: z.string().min(1).openapi({
    description: 'Message content',
  }),
  content_html: z.string().optional().nullable().openapi({
    description: 'HTML version of the message content',
  }),
  sender_email: z.string().email().optional().nullable(),
  sender_name: z.string().optional().nullable(),
  metadata: z.record(z.unknown()).optional(),
}).openapi('PushMessage');

const PushRequestSchema = z.object({
  messages: z.array(PushMessageSchema).openapi({
    description: 'Messages to push to the server',
  }),
}).openapi('PushRequest');

const SyncConflictSchema = z.object({
  message_id: z.string().uuid().openapi({
    description: 'ID of the conflicting message',
  }),
  local_version: MessageSchema.openapi({
    description: 'Local version of the message',
  }),
  server_version: MessageSchema.openapi({
    description: 'Server version of the message',
  }),
  resolution: z.enum(['keep_local', 'keep_server', 'keep_both']).openapi({
    description: 'Suggested resolution strategy',
  }),
}).openapi('SyncConflict');

const PushResponseSchema = z.object({
  synced_count: z.number().int().openapi({
    description: 'Number of messages successfully synced',
    example: 5,
  }),
  conflicts: z.array(SyncConflictSchema).openapi({
    description: 'List of sync conflicts that need resolution',
  }),
}).openapi('PushResponse');

const ErrorResponseSchema = z.object({
  error: z.string(),
  message: z.string(),
}).openapi('SyncErrorResponse');

// ============================================================================
// Route Definitions
// ============================================================================

const pullRoute = createRoute({
  method: 'post',
  path: '/pull',
  tags: ['Sync'],
  summary: 'Pull tickets since timestamp',
  description: 'Returns all tickets updated since the given timestamp for offline sync',
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: PullRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Tickets fetched successfully',
      content: {
        'application/json': {
          schema: PullResponseSchema,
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

const pushRoute = createRoute({
  method: 'post',
  path: '/push',
  tags: ['Sync'],
  summary: 'Push local changes',
  description: 'Pushes local message changes to the server, detecting and reporting conflicts',
  security: [{ bearerAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: PushRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Changes pushed successfully',
      content: {
        'application/json': {
          schema: PushResponseSchema,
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

// ============================================================================
// Router
// ============================================================================

const syncRouter = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

// POST /api/sync/pull - Get tickets since timestamp
syncRouter.openapi(pullRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const body = c.req.valid('json');
  
  const db = createDatabaseClient(c.env.DB);
  
  // Use epoch if no since timestamp provided (get all tickets)
  const since = body.since ?? '1970-01-01T00:00:00.000Z';
  
  const tickets = await db.getTicketsSince(projectId, since);
  
  // Current server timestamp for next pull
  const syncTimestamp = new Date().toISOString();

  return c.json({
    tickets,
    sync_timestamp: syncTimestamp,
  }, 200);
});

// POST /api/sync/push - Push local changes
syncRouter.openapi(pushRoute, async (c) => {
  const projectId = getAuthenticatedProjectId(c);
  const body = c.req.valid('json');
  
  const db = createDatabaseClient(c.env.DB);
  
  let syncedCount = 0;
  const conflicts: z.infer<typeof SyncConflictSchema>[] = [];
  
  for (const pushMessage of body.messages) {
    // Verify ticket belongs to project
    const ticket = await db.getTicket(pushMessage.ticket_id, projectId);
    
    if (!ticket) {
      // Skip messages for tickets that don't exist or don't belong to project
      continue;
    }
    
    // Check if message already exists (for conflict detection)
    if (pushMessage.id) {
      const existingMessage = ticket.messages.find(m => m.id === pushMessage.id);
      
      if (existingMessage) {
        // Check for conflict (content differs)
        if (existingMessage.content !== pushMessage.content) {
          conflicts.push({
            message_id: pushMessage.id,
            local_version: {
              id: pushMessage.id,
              ticket_id: pushMessage.ticket_id,
              role: pushMessage.role,
              content: pushMessage.content,
              content_html: pushMessage.content_html ?? null,
              sender_email: pushMessage.sender_email ?? null,
              sender_name: pushMessage.sender_name ?? null,
              email_message_id: null,
              metadata: pushMessage.metadata ?? {},
              created_at: existingMessage.created_at,
            },
            server_version: existingMessage,
            resolution: 'keep_both',
          });
          continue;
        }
        
        // No conflict, message already synced
        syncedCount++;
        continue;
      }
    }
    
    // Create new message
    await db.createMessage({
      ticket_id: pushMessage.ticket_id,
      role: pushMessage.role,
      content: pushMessage.content,
      content_html: pushMessage.content_html ?? null,
      sender_email: pushMessage.sender_email ?? null,
      sender_name: pushMessage.sender_name ?? null,
      metadata: pushMessage.metadata ?? {},
    });
    
    syncedCount++;
  }

  return c.json({
    synced_count: syncedCount,
    conflicts,
  }, 200);
});

export { syncRouter };
