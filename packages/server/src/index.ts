import { OpenAPIHono } from '@hono/zod-openapi';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { prettyJSON } from 'hono/pretty-json';
import { swaggerUI } from '@hono/swagger-ui';

// Route imports
import { projectsRouter } from './routes/projects';
import { ticketsRouter } from './routes/tickets';
import { syncRouter } from './routes/sync';
import { emailRouter } from './routes/email';

// Middleware imports
import { authMiddleware } from './middleware/auth';

/**
 * Environment bindings for Cloudflare Workers
 * These are configured in wrangler.toml
 */
export interface Env {
  DB: D1Database;
  STORAGE: R2Bucket;
  CACHE: KVNamespace;
  EMAILR_API_KEY: string;
  EMAILR_WEBHOOK_SECRET: string;
}

/**
 * Application context variables
 * Extended by middleware to include authenticated project info
 */
export interface Variables {
  projectId?: string;
  project?: {
    id: string;
    name: string;
    slug: string;
    api_key: string;
    support_email: string | null;
    docs_url: string | null;
  };
}

// Create OpenAPIHono app with typed environment and variables
const app = new OpenAPIHono<{ Bindings: Env; Variables: Variables }>();

// Global middleware
app.use('*', logger());
app.use('*', prettyJSON());
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  })
);

// Health check endpoint
app.get('/', (c) => {
  return c.json({
    name: 'Sopranos Server',
    version: '0.1.0',
    status: 'healthy',
  });
});

// ============================================================================
// OpenAPI Documentation (Requirement 9.9)
// GET /api/docs - Serve OpenAPI documentation
// Note: This route is UNPROTECTED
// ============================================================================

// OpenAPI JSON schema endpoint
app.doc('/api/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'Sopranos API',
    version: '0.1.0',
    description: 'CLI-first customer support infrastructure API',
  },
  servers: [
    {
      url: 'http://localhost:8787',
      description: 'Local development server',
    },
  ],
  security: [{ bearerAuth: [] }],
});

// Register security scheme for OpenAPI
app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'API Key',
  description: 'API key authentication. Use the API key returned from POST /api/projects.',
});

// Swagger UI at GET /api/docs (Requirement 9.9)
app.get('/api/docs', swaggerUI({ url: '/api/openapi.json' }));

// ============================================================================
// Route Mounting
// ============================================================================

// Projects route - UNPROTECTED (Requirement 9.10)
// POST /api/projects does not require authentication
app.route('/api/projects', projectsRouter);

// Apply auth middleware to protected routes (Requirement 9.10)
// All endpoints except POST /api/projects and GET /api/docs require API key authentication
app.use('/api/tickets/*', authMiddleware);
app.use('/api/sync/*', authMiddleware);

// Tickets route - PROTECTED
app.route('/api/tickets', ticketsRouter);

// Sync route - PROTECTED
app.route('/api/sync', syncRouter);

// Email route - Uses webhook signature validation (not API key auth)
// POST /api/email/inbound validates X-Emailr-Signature header
app.route('/api/email', emailRouter);

// ============================================================================
// Error Handlers
// ============================================================================

// 404 handler
app.notFound((c) => {
  return c.json(
    {
      error: 'not_found',
      message: 'The requested resource was not found',
    },
    404
  );
});

// Error handler
app.onError((err, c) => {
  console.error('Server error:', err);
  return c.json(
    {
      error: 'internal_error',
      message: 'An unexpected error occurred',
    },
    500
  );
});

export default app;
