/**
 * Sopranos Server - Authentication Middleware
 * Validates API key from Authorization header and attaches project to context
 * 
 * Requirements: 9.10, 9.11
 * - ALL API endpoints except POST /api/projects and GET /api/docs SHALL require API key authentication
 * - IF authentication fails, THEN THE Server SHALL return 401 Unauthorized with an error message
 */

import type { Context, Next } from 'hono';
import type { Env, Variables } from '../index';
import { createDatabaseClient } from '../lib/db';

/**
 * Error response format for authentication failures
 */
interface AuthErrorResponse {
  error: 'unauthorized';
  message: string;
}

/**
 * Extracts the Bearer token from the Authorization header
 * @param authHeader - The Authorization header value
 * @returns The token if valid Bearer format, null otherwise
 */
export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) {
    return null;
  }

  // Check for Bearer prefix (case-insensitive)
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return null;
  }

  const token = parts[1].trim();
  
  // Return null for empty tokens
  if (!token) {
    return null;
  }

  return token;
}

/**
 * Authentication middleware that validates API key from Authorization header
 * and attaches the authenticated project to the request context.
 * 
 * Usage:
 *   app.use('/api/tickets/*', authMiddleware);
 *   app.use('/api/sync/*', authMiddleware);
 * 
 * @param c - Hono context
 * @param next - Next middleware function
 * @returns Response for auth failures, or continues to next middleware
 */
export async function authMiddleware(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  next: Next
): Promise<Response | void> {
  const authHeader = c.req.header('Authorization');
  const apiKey = extractBearerToken(authHeader);

  // Check if API key is present
  if (!apiKey) {
    const errorResponse: AuthErrorResponse = {
      error: 'unauthorized',
      message: 'Invalid or missing API key',
    };
    return c.json(errorResponse, 401);
  }

  // Look up project by API key
  const db = createDatabaseClient(c.env.DB);
  const project = await db.getProjectByApiKey(apiKey);

  // Check if project exists
  if (!project) {
    const errorResponse: AuthErrorResponse = {
      error: 'unauthorized',
      message: 'Invalid or missing API key',
    };
    return c.json(errorResponse, 401);
  }

  // Attach project info to context for use in route handlers
  c.set('projectId', project.id);
  c.set('project', {
    id: project.id,
    name: project.name,
    slug: project.slug,
    api_key: project.api_key,
    support_email: project.support_email,
    docs_url: project.docs_url,
  });

  // Continue to next middleware/handler
  await next();
}

/**
 * Type-safe helper to get the authenticated project from context
 * Throws if called on a route without auth middleware
 * 
 * @param c - Hono context
 * @returns The authenticated project
 * @throws Error if project is not set (auth middleware not applied)
 */
export function getAuthenticatedProject(
  c: Context<{ Bindings: Env; Variables: Variables }>
): NonNullable<Variables['project']> {
  const project = c.get('project');
  if (!project) {
    throw new Error('Authentication middleware not applied - project not found in context');
  }
  return project;
}

/**
 * Type-safe helper to get the authenticated project ID from context
 * Throws if called on a route without auth middleware
 * 
 * @param c - Hono context
 * @returns The authenticated project ID
 * @throws Error if projectId is not set (auth middleware not applied)
 */
export function getAuthenticatedProjectId(
  c: Context<{ Bindings: Env; Variables: Variables }>
): string {
  const projectId = c.get('projectId');
  if (!projectId) {
    throw new Error('Authentication middleware not applied - projectId not found in context');
  }
  return projectId;
}
