import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  APIClient,
  createAPIClient,
  createAPIClientFromConfig,
  APIError,
  AuthenticationError,
  NotFoundError,
  ServerError,
  BadRequestError,
  NetworkError,
  type Ticket,
  type TicketWithMessages,
  type Message,
  type CreateProjectResponse,
  type PullResponse,
  type PushResponse,
} from '../../src/lib/api.js';

/**
 * Unit tests for APIClient
 * Tests Requirements: 9.2, 9.3, 9.4, 9.6, 9.7, 9.8
 */
describe('APIClient', () => {
  const mockBaseUrl = 'https://api.sopranos.dev';
  const mockApiKey = 'sk_test_abc123';
  let client: APIClient;
  let fetchMock: ReturnType<typeof vi.fn>;

  // Helper to create mock responses
  const createMockResponse = (
    data: unknown,
    status: number = 200,
    ok: boolean = true
  ): Response => {
    return {
      ok,
      status,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => data,
      text: async () => JSON.stringify(data),
    } as Response;
  };

  // Sample test data
  const sampleTicket: Ticket = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    project_id: 'proj_123',
    short_id: 'TKT-001',
    subject: 'Help with billing',
    status: 'open',
    priority: 'normal',
    channel: 'email',
    customer_email: 'customer@example.com',
    customer_name: 'John Doe',
    tags: ['billing'],
    assigned_to: null,
    metadata: {},
    created_at: '2024-01-01T00:00:00.000Z',
    updated_at: '2024-01-01T00:00:00.000Z',
    resolved_at: null,
  };

  const sampleMessage: Message = {
    id: '660e8400-e29b-41d4-a716-446655440001',
    ticket_id: '550e8400-e29b-41d4-a716-446655440000',
    role: 'customer',
    content: 'I need help with my billing.',
    content_html: null,
    sender_email: 'customer@example.com',
    sender_name: 'John Doe',
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-01T00:00:00.000Z',
  };

  const sampleTicketWithMessages: TicketWithMessages = {
    ...sampleTicket,
    messages: [sampleMessage],
  };

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock;
    client = new APIClient(mockBaseUrl, mockApiKey);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('should store baseUrl and apiKey', () => {
      expect(client.baseUrl).toBe(mockBaseUrl);
      expect(client.apiKey).toBe(mockApiKey);
    });

    it('should remove trailing slash from baseUrl', () => {
      const clientWithSlash = new APIClient('https://api.sopranos.dev/', mockApiKey);
      expect(clientWithSlash.baseUrl).toBe('https://api.sopranos.dev');
    });
  });

  describe('createProject', () => {
    /**
     * Requirement 9.2: POST /api/projects to create new projects
     */
    it('should create a project successfully', async () => {
      const response: CreateProjectResponse = {
        project_id: 'proj_new123',
        api_key: 'sk_new_key',
        slug: 'my-project-abc123',
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response, 201));

      const result = await client.createProject({
        name: 'My Project',
        docs_url: 'https://docs.example.com',
        support_email: 'support@example.com',
      });

      expect(result).toEqual(response);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/projects`,
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({
            name: 'My Project',
            docs_url: 'https://docs.example.com',
            support_email: 'support@example.com',
          }),
        })
      );
    });

    it('should not include Authorization header for createProject', async () => {
      const response: CreateProjectResponse = {
        project_id: 'proj_new123',
        api_key: 'sk_new_key',
        slug: 'my-project-abc123',
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response, 201));

      await client.createProject({ name: 'My Project' });

      const callArgs = fetchMock.mock.calls[0];
      expect(callArgs[1].headers).not.toHaveProperty('Authorization');
    });
  });

  describe('listTickets', () => {
    /**
     * Requirement 9.3: GET /api/tickets to list tickets
     */
    it('should list tickets successfully', async () => {
      const tickets = [sampleTicket];
      fetchMock.mockResolvedValueOnce(createMockResponse(tickets));

      const result = await client.listTickets();

      expect(result).toEqual(tickets);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets`,
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'Authorization': `Bearer ${mockApiKey}`,
          }),
        })
      );
    });

    it('should include query parameters when provided', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse([]));

      await client.listTickets({
        status: 'open',
        limit: 10,
        offset: 5,
      });

      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets?status=open&limit=10&offset=5`,
        expect.any(Object)
      );
    });

    it('should omit undefined query parameters', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse([]));

      await client.listTickets({ status: 'open' });

      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets?status=open`,
        expect.any(Object)
      );
    });
  });

  describe('getTicket', () => {
    /**
     * Requirement 9.4: GET /api/tickets/:id to retrieve a ticket with messages
     */
    it('should get a ticket with messages successfully', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse(sampleTicketWithMessages));

      const result = await client.getTicket(sampleTicket.id);

      expect(result).toEqual(sampleTicketWithMessages);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets/${sampleTicket.id}`,
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'Authorization': `Bearer ${mockApiKey}`,
          }),
        })
      );
    });

    it('should URL-encode ticket ID', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse(sampleTicketWithMessages));

      await client.getTicket('ticket/with/slashes');

      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets/ticket%2Fwith%2Fslashes`,
        expect.any(Object)
      );
    });

    it('should throw NotFoundError for 404 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse({ error: 'not_found', message: 'Ticket not found' }, 404, false)
      );

      await expect(client.getTicket('nonexistent')).rejects.toThrow(NotFoundError);
    });
  });

  describe('createMessage', () => {
    /**
     * Requirement 9.6: POST /api/tickets/:id/messages to add messages
     */
    it('should create a message successfully', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse(sampleMessage, 201));

      const result = await client.createMessage(sampleTicket.id, {
        role: 'agent',
        content: 'Thank you for reaching out.',
      });

      expect(result).toEqual(sampleMessage);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets/${sampleTicket.id}/messages`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            role: 'agent',
            content: 'Thank you for reaching out.',
          }),
        })
      );
    });

    it('should include content_html when provided', async () => {
      fetchMock.mockResolvedValueOnce(createMockResponse(sampleMessage, 201));

      await client.createMessage(sampleTicket.id, {
        role: 'agent',
        content: 'Hello',
        content_html: '<p>Hello</p>',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: JSON.stringify({
            role: 'agent',
            content: 'Hello',
            content_html: '<p>Hello</p>',
          }),
        })
      );
    });
  });

  describe('pull', () => {
    /**
     * Requirement 9.7: POST /api/sync/pull to return tickets since timestamp
     */
    it('should pull tickets successfully', async () => {
      const response: PullResponse = {
        tickets: [sampleTicketWithMessages],
        sync_timestamp: '2024-01-15T12:00:00.000Z',
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response));

      const result = await client.pull();

      expect(result).toEqual(response);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/sync/pull`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ since: undefined }),
        })
      );
    });

    it('should include since timestamp when provided', async () => {
      const response: PullResponse = {
        tickets: [],
        sync_timestamp: '2024-01-15T12:00:00.000Z',
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response));

      await client.pull('2024-01-01T00:00:00.000Z');

      expect(fetchMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: JSON.stringify({ since: '2024-01-01T00:00:00.000Z' }),
        })
      );
    });
  });

  describe('push', () => {
    /**
     * Requirement 9.8: POST /api/sync/push to accept bulk message updates
     */
    it('should push messages successfully', async () => {
      const response: PushResponse = {
        synced_count: 2,
        conflicts: [],
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response));

      const result = await client.push({
        messages: [
          {
            ticket_id: sampleTicket.id,
            role: 'draft',
            content: 'Draft reply',
          },
        ],
      });

      expect(result).toEqual(response);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/sync/push`,
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('should return conflicts when they occur', async () => {
      const response: PushResponse = {
        synced_count: 0,
        conflicts: [
          {
            message_id: sampleMessage.id,
            local_version: sampleMessage,
            server_version: { ...sampleMessage, content: 'Different content' },
            resolution: 'keep_both',
          },
        ],
      };
      fetchMock.mockResolvedValueOnce(createMockResponse(response));

      const result = await client.push({ messages: [] });

      expect(result.conflicts).toHaveLength(1);
      expect(result.conflicts[0].resolution).toBe('keep_both');
    });
  });

  describe('sendEmail', () => {
    it('should send email successfully', async () => {
      const response = { success: true, message_id: 'msg_123' };
      fetchMock.mockResolvedValueOnce(createMockResponse(response));

      const result = await client.sendEmail(sampleTicket.id);

      expect(result).toEqual(response);
      expect(fetchMock).toHaveBeenCalledWith(
        `${mockBaseUrl}/api/tickets/${sampleTicket.id}/send`,
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Authorization': `Bearer ${mockApiKey}`,
          }),
        })
      );
    });
  });

  describe('error handling', () => {
    it('should throw AuthenticationError for 401 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'unauthorized', message: 'Invalid API key' },
          401,
          false
        )
      );

      await expect(client.listTickets()).rejects.toThrow(AuthenticationError);
    });

    it('should throw NotFoundError for 404 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'not_found', message: 'Not found' },
          404,
          false
        )
      );

      await expect(client.getTicket('nonexistent')).rejects.toThrow(NotFoundError);
    });

    it('should throw BadRequestError for 400 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'bad_request', message: 'Invalid input', details: ['name is required'] },
          400,
          false
        )
      );

      await expect(client.createProject({ name: '' })).rejects.toThrow(BadRequestError);
    });

    it('should throw ServerError for 500 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'internal_error', message: 'Server error' },
          500,
          false
        )
      );

      await expect(client.listTickets()).rejects.toThrow(ServerError);
    });

    it('should throw ServerError for 502 response', async () => {
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'bad_gateway', message: 'Bad gateway' },
          502,
          false
        )
      );

      await expect(client.listTickets()).rejects.toThrow(ServerError);
    });

    it('should throw NetworkError when fetch fails', async () => {
      fetchMock.mockRejectedValueOnce(new Error('Network error'));

      await expect(client.listTickets()).rejects.toThrow(NetworkError);
    });

    it('should throw ServerError for invalid JSON response', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => { throw new Error('Invalid JSON'); },
        text: async () => 'not json',
      } as unknown as Response);

      await expect(client.listTickets()).rejects.toThrow(ServerError);
    });

    it('should handle non-JSON error responses', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        headers: new Headers({ 'content-type': 'text/plain' }),
        json: async () => { throw new Error('Not JSON'); },
        text: async () => 'Internal Server Error',
      } as unknown as Response);

      await expect(client.listTickets()).rejects.toThrow(APIError);
    });

    it('should include error details in BadRequestError', async () => {
      const details = [{ path: ['name'], message: 'Required' }];
      fetchMock.mockResolvedValueOnce(
        createMockResponse(
          { error: 'bad_request', message: 'Validation error', details },
          400,
          false
        )
      );

      try {
        await client.createProject({ name: '' });
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestError);
        expect((error as BadRequestError).details).toEqual(details);
      }
    });
  });

  describe('factory functions', () => {
    it('createAPIClient should create a client with given params', () => {
      const client = createAPIClient('https://api.test.com', 'test_key');
      
      expect(client.baseUrl).toBe('https://api.test.com');
      expect(client.apiKey).toBe('test_key');
    });

    it('createAPIClientFromConfig should create a client from config object', () => {
      const config = {
        server_url: 'https://api.config.com',
        api_key: 'config_key',
      };
      
      const client = createAPIClientFromConfig(config);
      
      expect(client.baseUrl).toBe('https://api.config.com');
      expect(client.apiKey).toBe('config_key');
    });
  });
});
