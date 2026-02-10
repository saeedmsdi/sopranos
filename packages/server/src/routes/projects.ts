/**
 * Sopranos Server - Projects Route
 * POST /api/projects - Create new project
 * 
 * Requirements: 9.2
 * - THE Server SHALL expose POST /api/projects to create new projects with name, docs_url, and support_email
 * 
 * Note: This route is UNPROTECTED (no auth middleware required)
 */

import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Env, Variables } from '../index';
import { createDatabaseClient } from '../lib/db';

// ============================================================================
// Zod Schemas for OpenAPI
// ============================================================================

const CreateProjectRequestSchema = z.object({
  name: z.string().min(1).max(100).openapi({
    description: 'Project name',
    example: 'My Support Project',
  }),
  docs_url: z.string().url().optional().nullable().openapi({
    description: 'Documentation URL (e.g., Mintlify docs)',
    example: 'https://docs.example.com',
  }),
  support_email: z.string().email().optional().nullable().openapi({
    description: 'Support email address',
    example: 'support@example.com',
  }),
}).openapi('CreateProjectRequest');

const CreateProjectResponseSchema = z.object({
  project_id: z.string().uuid().openapi({
    description: 'Unique project identifier',
    example: '550e8400-e29b-41d4-a716-446655440000',
  }),
  api_key: z.string().openapi({
    description: 'API key for authentication (store securely)',
    example: 'sk_1234567890abcdef1234567890abcdef',
  }),
  slug: z.string().openapi({
    description: 'URL-friendly project slug',
    example: 'my-support-project-abc123',
  }),
}).openapi('CreateProjectResponse');

const ErrorResponseSchema = z.object({
  error: z.string().openapi({
    description: 'Error code',
    example: 'bad_request',
  }),
  message: z.string().openapi({
    description: 'Human-readable error message',
    example: 'Validation error',
  }),
  details: z.array(z.object({
    path: z.array(z.string()),
    message: z.string(),
  })).optional().openapi({
    description: 'Validation error details',
  }),
}).openapi('ErrorResponse');

// ============================================================================
// Route Definitions
// ============================================================================

const createProjectRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Projects'],
  summary: 'Create a new project',
  description: 'Creates a new Sopranos project with the given name, documentation URL, and support email. Returns the project ID, API key, and slug.',
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateProjectRequestSchema,
        },
      },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'Project created successfully',
      content: {
        'application/json': {
          schema: CreateProjectResponseSchema,
        },
      },
    },
    400: {
      description: 'Invalid request body',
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
// Router
// ============================================================================

const projectsRouter = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

projectsRouter.openapi(createProjectRoute, async (c) => {
  const body = c.req.valid('json');
  
  const db = createDatabaseClient(c.env.DB);
  
  const project = await db.createProject({
    name: body.name,
    docs_url: body.docs_url ?? null,
    support_email: body.support_email ?? null,
  });

  return c.json({
    project_id: project.id,
    api_key: project.api_key,
    slug: project.slug,
  }, 201);
});

export { projectsRouter };
