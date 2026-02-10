/**
 * Unit tests for the authentication middleware
 * Tests API key extraction, validation, and error responses
 * 
 * Requirements: 9.10, 9.11
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { authMiddleware, extractBearerToken } from '../../src/middleware/auth';
import type { Env, Variables } from '../../src/index';

describe('extractBearerToken', () => {
  it('should extract token from valid Bearer header', () => {
    const token = extractBearerToken('Bearer sk_abc123');
    expect(token).toBe('sk_abc123');
  });

  it('should handle lowercase bearer prefix', () => {
    const token = extractBearerToken('bearer sk_abc123');
    expect(token).toBe('sk_abc123');
  });

  it('should handle mixed case bearer prefix', () => {
    const token = extractBearerToken('BEARER sk_abc123');
    expect(token).toBe('sk_abc123');
  });

  it('should return null for undefined header', () => {
    const token = extractBearerToken(undefined);
    expect(token).toBeNull();
  });

  it('should return null for empty header', () => {
    const token = extractBearerToken('');
    expect(token).toBeNull();
  });

  it('should return null for header without Bearer prefix', () => {
    const token = extractBearerToken('sk_abc123');
    expect(token).toBeNull();
  });

  it('should return null for header with wrong prefix', () => {
    const token = extractBearerToken('Basic sk_abc123');
    expect(token).toBeNull();
  });

  it('should return null for Bearer without token', () => {
    const token = extractBearerToken('Bearer ');
    expect(token).toBeNull();
  });

  it('should return null for Bearer with only spaces', () => {
    const token = extractBearerToken('Bearer    ');
    expect(token).toBeNull();
  });

  it('should return null for malformed header with extra spaces between Bearer and token', () => {
    // Standard Bearer format requires exactly one space between "Bearer" and token
    const token = extractBearerToken('Bearer   sk_abc123');
    expect(token).toBeNull();
  });
});

describe('authMiddleware', () => {
  // Mock D1 database
  const createMockDb = (project: Record<string, unknown> | null) => ({
    prepare: () => ({
      bind: () => ({
        first: async () => project,
      }),
    }),
  });

  const createApp = (mockProject: Record<string, unknown> | null = null) => {
    const app = new Hono<{ Bindings: Env; Variables: Variables }>();
    
    // Apply auth middleware to protected route
    app.use('/api/protected/*', authMiddleware);
    
    // Protected route that returns project info
    app.get('/api/protected/test', (c) => {
      const project = c.get('project');
      const projectId = c.get('projectId');
      return c.json({ project, projectId });
    });

    // Unprotected route
    app.get('/api/public', (c) => {
      return c.json({ message: 'public' });
    });

    return {
      app,
      mockDb: createMockDb(mockProject),
    };
  };

  describe('missing Authorization header', () => {
    it('should return 401 with error message', async () => {
      const { app, mockDb } = createApp();
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body).toEqual({
        error: 'unauthorized',
        message: 'Invalid or missing API key',
      });
    });
  });

  describe('invalid Authorization header format', () => {
    it('should return 401 for non-Bearer token', async () => {
      const { app, mockDb } = createApp();
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
        headers: {
          'Authorization': 'Basic sk_abc123',
        },
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body).toEqual({
        error: 'unauthorized',
        message: 'Invalid or missing API key',
      });
    });

    it('should return 401 for empty Bearer token', async () => {
      const { app, mockDb } = createApp();
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer ',
        },
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body).toEqual({
        error: 'unauthorized',
        message: 'Invalid or missing API key',
      });
    });
  });

  describe('invalid API key', () => {
    it('should return 401 when project not found', async () => {
      const { app, mockDb } = createApp(null); // No project found
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer sk_invalid_key',
        },
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(401);
      const body = await res.json();
      expect(body).toEqual({
        error: 'unauthorized',
        message: 'Invalid or missing API key',
      });
    });
  });

  describe('valid API key', () => {
    it('should attach project to context and continue', async () => {
      const mockProject = {
        id: 'proj-123',
        name: 'Test Project',
        slug: 'test-project',
        api_key: 'sk_valid_key',
        support_email: 'support@test.com',
        docs_url: 'https://docs.test.com',
        docs_type: 'mintlify',
        settings: '{}',
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      };
      
      const { app, mockDb } = createApp(mockProject);
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer sk_valid_key',
        },
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.projectId).toBe('proj-123');
      expect(body.project).toEqual({
        id: 'proj-123',
        name: 'Test Project',
        slug: 'test-project',
        api_key: 'sk_valid_key',
        support_email: 'support@test.com',
        docs_url: 'https://docs.test.com',
      });
    });

    it('should handle project with null optional fields', async () => {
      const mockProject = {
        id: 'proj-456',
        name: 'Minimal Project',
        slug: 'minimal-project',
        api_key: 'sk_minimal_key',
        support_email: null,
        docs_url: null,
        docs_type: 'mintlify',
        settings: '{}',
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      };
      
      const { app, mockDb } = createApp(mockProject);
      
      const res = await app.request('/api/protected/test', {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer sk_minimal_key',
        },
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.project.support_email).toBeNull();
      expect(body.project.docs_url).toBeNull();
    });
  });

  describe('unprotected routes', () => {
    it('should not require authentication for unprotected routes', async () => {
      const { app, mockDb } = createApp();
      
      const res = await app.request('/api/public', {
        method: 'GET',
      }, {
        DB: mockDb as unknown as D1Database,
        STORAGE: {} as R2Bucket,
        CACHE: {} as KVNamespace,
        EMAILR_API_KEY: '',
        EMAILR_WEBHOOK_SECRET: '',
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ message: 'public' });
    });
  });
});
