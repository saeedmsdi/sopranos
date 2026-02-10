/**
 * Property-based tests for API authentication enforcement
 * 
 * **Validates: Requirements 9.10, 9.11**
 * 
 * Property 13: API Authentication Enforcement
 * *For any* API endpoint except POST /api/projects and GET /api/docs, IF the request 
 * lacks a valid API key in the Authorization header, THEN the server SHALL return 
 * 401 Unauthorized.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { Hono } from 'hono';
import { authMiddleware, extractBearerToken } from '../../src/middleware/auth';
import type { Env, Variables } from '../../src/index';

/**
 * Expected error response format for authentication failures
 */
const EXPECTED_ERROR_RESPONSE = {
  error: 'unauthorized',
  message: 'Invalid or missing API key',
};

/**
 * Create a mock D1 database that returns null for any API key lookup
 * (simulating invalid/non-existent API keys)
 */
const createMockDbWithNoProject = () => ({
  prepare: () => ({
    bind: () => ({
      first: async () => null,
    }),
  }),
});

/**
 * Create a test Hono app with auth middleware applied to protected routes
 */
const createTestApp = () => {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  
  // Apply auth middleware to all protected routes
  app.use('/api/tickets/*', authMiddleware);
  app.use('/api/sync/*', authMiddleware);
  app.use('/api/email/inbound', authMiddleware);
  
  // Protected endpoints
  app.get('/api/tickets', (c) => c.json({ tickets: [] }));
  app.get('/api/tickets/:id', (c) => c.json({ ticket: null }));
  app.post('/api/tickets', (c) => c.json({ created: true }));
  app.post('/api/tickets/:id/messages', (c) => c.json({ message: null }));
  app.post('/api/sync/pull', (c) => c.json({ tickets: [] }));
  app.post('/api/sync/push', (c) => c.json({ synced: 0 }));
  app.post('/api/email/inbound', (c) => c.json({ received: true }));
  
  // Unprotected endpoints (for comparison)
  app.post('/api/projects', (c) => c.json({ project_id: 'test' }));
  app.get('/api/docs', (c) => c.json({ openapi: '3.1.0' }));
  
  return app;
};

/**
 * Create mock environment bindings for testing
 */
const createMockEnv = (mockDb: ReturnType<typeof createMockDbWithNoProject>) => ({
  DB: mockDb as unknown as D1Database,
  STORAGE: {} as R2Bucket,
  CACHE: {} as KVNamespace,
  EMAILR_API_KEY: '',
  EMAILR_WEBHOOK_SECRET: '',
});

/**
 * Protected endpoints that require authentication
 */
const PROTECTED_ENDPOINTS = [
  { method: 'GET', path: '/api/tickets' },
  { method: 'GET', path: '/api/tickets/123' },
  { method: 'POST', path: '/api/tickets' },
  { method: 'POST', path: '/api/tickets/123/messages' },
  { method: 'POST', path: '/api/sync/pull' },
  { method: 'POST', path: '/api/sync/push' },
  { method: 'POST', path: '/api/email/inbound' },
] as const;

describe('Property 13: API Authentication Enforcement', () => {
  /**
 * Arbitrary generator for malformed Authorization header formats
 * These are headers that don't follow the "Bearer <token>" format
 * and should result in extractBearerToken returning null
 */
const malformedAuthHeaderArb = fc.oneof(
  // Empty string
  fc.constant(''),
  // Random string without Bearer prefix
  fc.string({ minLength: 1, maxLength: 100 }).filter(s => !s.toLowerCase().startsWith('bearer ')),
  // Basic auth format (wrong scheme)
  fc.string({ minLength: 1, maxLength: 50 }).map(s => `Basic ${s}`),
  // Digest auth format (wrong scheme)
  fc.string({ minLength: 1, maxLength: 50 }).map(s => `Digest ${s}`),
  // Bearer with empty token
  fc.constant('Bearer '),
  // Bearer with only whitespace
  fc.integer({ min: 1, max: 10 }).map(n => `Bearer ${' '.repeat(n)}`),
  // Bearer with multiple spaces before token (malformed)
  fc.string({ minLength: 1, maxLength: 30 }).map(s => `Bearer   ${s}`),
  // Lowercase bearer with empty token
  fc.constant('bearer '),
  // Mixed case bearer with empty token
  fc.constant('BEARER '),
  // Just the word Bearer
  fc.constant('Bearer'),
  // Bearer with tab instead of space
  fc.string({ minLength: 1, maxLength: 30 }).map(s => `Bearer\t${s}`),
);

/**
 * Arbitrary generator for invalid Authorization headers that should cause 401
 * This includes both malformed headers AND valid Bearer format with tokens
 * that won't exist in the database
 */
const invalidAuthHeaderArb = fc.oneof(
  malformedAuthHeaderArb,
  // Valid Bearer format but with tokens that won't be in DB
  fc.string({ minLength: 1, maxLength: 50 }).filter(s => s.trim().length > 0 && !s.includes(' ')).map(s => `Bearer ${s}`),
);

  /**
   * Arbitrary generator for random API keys that won't exist in the database
   * These are syntactically valid but not registered
   */
  const nonExistentApiKeyArb = fc.oneof(
    // Random hex strings with sk_ prefix (valid format but not in DB)
    fc.array(fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'), { minLength: 32, maxLength: 32 })
      .map(arr => `sk_${arr.join('')}`),
    // Random alphanumeric strings
    fc.string({ minLength: 10, maxLength: 50 }),
    // UUID-like strings
    fc.uuid().map(u => `sk_${u.replace(/-/g, '')}`),
    // Short tokens
    fc.string({ minLength: 1, maxLength: 5 }),
    // Long tokens
    fc.string({ minLength: 100, maxLength: 200 }),
  );

  /**
   * Arbitrary generator for protected endpoint selection
   */
  const protectedEndpointArb = fc.constantFrom(...PROTECTED_ENDPOINTS);

  /**
   * Property test: Missing Authorization header returns 401
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any protected endpoint, if the Authorization header is missing,
   * the server SHALL return 401 Unauthorized with the expected error format.
   */
  it('should return 401 for any protected endpoint when Authorization header is missing', async () => {
    const app = createTestApp();
    const mockDb = createMockDbWithNoProject();
    const env = createMockEnv(mockDb);

    await fc.assert(
      fc.asyncProperty(
        protectedEndpointArb,
        async (endpoint) => {
          const res = await app.request(endpoint.path, {
            method: endpoint.method,
          }, env);

          expect(res.status).toBe(401);
          const body = await res.json();
          expect(body).toEqual(EXPECTED_ERROR_RESPONSE);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Invalid Authorization header formats return 401
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any protected endpoint and any invalid Authorization header format,
   * the server SHALL return 401 Unauthorized with the expected error format.
   */
  it('should return 401 for any protected endpoint with invalid Authorization header format', async () => {
    const app = createTestApp();
    const mockDb = createMockDbWithNoProject();
    const env = createMockEnv(mockDb);

    await fc.assert(
      fc.asyncProperty(
        protectedEndpointArb,
        invalidAuthHeaderArb,
        async (endpoint, invalidHeader) => {
          const res = await app.request(endpoint.path, {
            method: endpoint.method,
            headers: {
              'Authorization': invalidHeader,
            },
          }, env);

          expect(res.status).toBe(401);
          const body = await res.json();
          expect(body).toEqual(EXPECTED_ERROR_RESPONSE);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Non-existent API keys return 401
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any protected endpoint and any API key that doesn't exist in the database,
   * the server SHALL return 401 Unauthorized with the expected error format.
   */
  it('should return 401 for any protected endpoint with non-existent API key', async () => {
    const app = createTestApp();
    const mockDb = createMockDbWithNoProject();
    const env = createMockEnv(mockDb);

    await fc.assert(
      fc.asyncProperty(
        protectedEndpointArb,
        nonExistentApiKeyArb,
        async (endpoint, apiKey) => {
          const res = await app.request(endpoint.path, {
            method: endpoint.method,
            headers: {
              'Authorization': `Bearer ${apiKey}`,
            },
          }, env);

          expect(res.status).toBe(401);
          const body = await res.json();
          expect(body).toEqual(EXPECTED_ERROR_RESPONSE);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractBearerToken rejects all malformed formats
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any malformed Authorization header format, extractBearerToken SHALL return null.
   */
  it('should extract null from any malformed Authorization header format', () => {
    fc.assert(
      fc.property(
        malformedAuthHeaderArb,
        (malformedHeader) => {
          const token = extractBearerToken(malformedHeader);
          return token === null;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: extractBearerToken correctly extracts valid Bearer tokens
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any non-empty token string, a properly formatted Bearer header SHALL
   * result in the token being correctly extracted.
   */
  it('should correctly extract token from valid Bearer format', () => {
    // Generate non-empty tokens without leading/trailing whitespace
    const validTokenArb = fc.string({ minLength: 1, maxLength: 100 })
      .filter(s => s.trim().length > 0 && !s.includes(' '));

    fc.assert(
      fc.property(
        validTokenArb,
        (token) => {
          const header = `Bearer ${token}`;
          const extracted = extractBearerToken(header);
          return extracted === token;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Case-insensitive Bearer prefix handling
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any valid token and any case variation of "Bearer", the token SHALL be extracted.
   */
  it('should handle case-insensitive Bearer prefix', () => {
    const validTokenArb = fc.string({ minLength: 1, maxLength: 50 })
      .filter(s => s.trim().length > 0 && !s.includes(' '));
    
    const bearerCaseArb = fc.constantFrom('Bearer', 'bearer', 'BEARER', 'BeArEr', 'bEaReR');

    fc.assert(
      fc.property(
        bearerCaseArb,
        validTokenArb,
        (bearerCase, token) => {
          const header = `${bearerCase} ${token}`;
          const extracted = extractBearerToken(header);
          return extracted === token;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Error response format consistency
   * 
   * **Validates: Requirements 9.10, 9.11**
   * 
   * For any authentication failure scenario, the error response SHALL always
   * have the exact format: { "error": "unauthorized", "message": "Invalid or missing API key" }
   */
  it('should return consistent error response format for all auth failures', async () => {
    const app = createTestApp();
    const mockDb = createMockDbWithNoProject();
    const env = createMockEnv(mockDb);

    // Combine all failure scenarios
    const authFailureScenarioArb = fc.oneof(
      // Missing header
      fc.record({
        endpoint: protectedEndpointArb,
        header: fc.constant(undefined),
      }),
      // Invalid header format
      fc.record({
        endpoint: protectedEndpointArb,
        header: invalidAuthHeaderArb,
      }),
      // Non-existent API key
      fc.record({
        endpoint: protectedEndpointArb,
        header: nonExistentApiKeyArb.map(key => `Bearer ${key}`),
      }),
    );

    await fc.assert(
      fc.asyncProperty(
        authFailureScenarioArb,
        async (scenario) => {
          const headers: Record<string, string> = {};
          if (scenario.header !== undefined) {
            headers['Authorization'] = scenario.header;
          }

          const res = await app.request(scenario.endpoint.path, {
            method: scenario.endpoint.method,
            headers,
          }, env);

          // Verify status code
          expect(res.status).toBe(401);
          
          // Verify exact error response format
          const body = await res.json();
          expect(body).toHaveProperty('error', 'unauthorized');
          expect(body).toHaveProperty('message', 'Invalid or missing API key');
          expect(Object.keys(body)).toHaveLength(2);
          
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Unprotected endpoints don't require authentication
   * 
   * **Validates: Requirements 9.10**
   * 
   * POST /api/projects and GET /api/docs SHALL NOT require API key authentication.
   */
  it('should allow access to unprotected endpoints without authentication', async () => {
    const app = createTestApp();
    const mockDb = createMockDbWithNoProject();
    const env = createMockEnv(mockDb);

    const unprotectedEndpoints = [
      { method: 'POST', path: '/api/projects' },
      { method: 'GET', path: '/api/docs' },
    ] as const;

    const unprotectedEndpointArb = fc.constantFrom(...unprotectedEndpoints);

    await fc.assert(
      fc.asyncProperty(
        unprotectedEndpointArb,
        async (endpoint) => {
          // Request without any Authorization header
          const res = await app.request(endpoint.path, {
            method: endpoint.method,
          }, env);

          // Should NOT return 401
          expect(res.status).not.toBe(401);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
