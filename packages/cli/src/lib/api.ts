/**
 * Sopranos CLI - API Client
 * Handles all communication with the Sopranos server
 * 
 * Requirements:
 * - 9.2: POST /api/projects to create new projects
 * - 9.3: GET /api/tickets to list tickets
 * - 9.4: GET /api/tickets/:id to retrieve a ticket with messages
 * - 9.6: POST /api/tickets/:id/messages to add messages
 * - 9.7: POST /api/sync/pull to return tickets since timestamp
 * - 9.8: POST /api/sync/push to accept bulk message updates
 */

// ============================================================================
// Types
// ============================================================================

/**
 * Ticket status values
 */
export type TicketStatus = 'open' | 'closed' | 'pending';

/**
 * Ticket priority values
 */
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

/**
 * Ticket channel values
 */
export type TicketChannel = 'email' | 'api';

/**
 * Message role values
 */
export type MessageRole = 'customer' | 'agent' | 'draft' | 'system';

/**
 * A ticket in the system
 */
export interface Ticket {
  id: string;
  project_id: string;
  short_id: string;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  channel: TicketChannel;
  customer_email: string | null;
  customer_name: string | null;
  tags: string[];
  assigned_to: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

/**
 * A message within a ticket thread
 */
export interface Message {
  id: string;
  ticket_id: string;
  role: MessageRole;
  content: string;
  content_html: string | null;
  sender_email: string | null;
  sender_name: string | null;
  email_message_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

/**
 * A ticket with all its messages
 */
export interface TicketWithMessages extends Ticket {
  messages: Message[];
}

/**
 * Request body for creating a project
 */
export interface CreateProjectRequest {
  name: string;
  docs_url?: string | null;
  support_email?: string | null;
}

/**
 * Response from creating a project
 */
export interface CreateProjectResponse {
  project_id: string;
  api_key: string;
  slug: string;
}

/**
 * Parameters for listing tickets
 */
export interface ListTicketsParams {
  status?: 'open' | 'closed' | 'pending' | 'all';
  limit?: number;
  offset?: number;
}

/**
 * Request body for creating a message
 */
export interface CreateMessageRequest {
  role: MessageRole;
  content: string;
  content_html?: string | null;
}

/**
 * Response from sync pull operation
 */
export interface PullResponse {
  tickets: TicketWithMessages[];
  sync_timestamp: string;
}

/**
 * A local message to be pushed to the server
 */
export interface LocalMessage {
  id?: string;
  ticket_id: string;
  role: MessageRole;
  content: string;
  content_html?: string | null;
  sender_email?: string | null;
  sender_name?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Request body for sync push operation
 */
export interface PushRequest {
  messages: LocalMessage[];
}

/**
 * A sync conflict between local and server versions
 */
export interface SyncConflict {
  message_id: string;
  local_version: Message;
  server_version: Message;
  resolution: 'keep_local' | 'keep_server' | 'keep_both';
}

/**
 * Response from sync push operation
 */
export interface PushResponse {
  synced_count: number;
  conflicts: SyncConflict[];
}

/**
 * Response from sending an email
 */
export interface SendEmailResponse {
  success: boolean;
  message_id?: string;
  error?: string;
}

// ============================================================================
// Error Classes
// ============================================================================

/**
 * Base error class for API errors
 */
export class APIError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode: number,
    errorCode: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'APIError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
  }
}

/**
 * Error thrown when authentication fails (401)
 */
export class AuthenticationError extends APIError {
  constructor(message: string = 'Authentication failed. Your API key may be invalid.') {
    super(message, 401, 'unauthorized');
    this.name = 'AuthenticationError';
  }
}

/**
 * Error thrown when a resource is not found (404)
 */
export class NotFoundError extends APIError {
  constructor(message: string = 'Resource not found') {
    super(message, 404, 'not_found');
    this.name = 'NotFoundError';
  }
}

/**
 * Error thrown when the server returns an error (5xx)
 */
export class ServerError extends APIError {
  constructor(message: string = 'Server error. Please try again later.') {
    super(message, 500, 'internal_error');
    this.name = 'ServerError';
  }
}

/**
 * Error thrown when the request is invalid (400)
 */
export class BadRequestError extends APIError {
  constructor(message: string = 'Invalid request', details?: unknown) {
    super(message, 400, 'bad_request', details);
    this.name = 'BadRequestError';
  }
}

/**
 * Error thrown when there's a network/connection error
 */
export class NetworkError extends Error {
  constructor(message: string = 'Cannot connect to server. Check your internet connection.') {
    super(message);
    this.name = 'NetworkError';
  }
}

// ============================================================================
// API Client Implementation
// ============================================================================

/**
 * API Client for communicating with the Sopranos server
 */
export class APIClient {
  public readonly baseUrl: string;
  public readonly apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    // Remove trailing slash from baseUrl
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
  }

  /**
   * Make an HTTP request to the API
   */
  private async request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      query?: Record<string, string | number | undefined>;
      authenticated?: boolean;
    } = {}
  ): Promise<T> {
    const { body, query, authenticated = true } = options;

    // Build URL with query parameters
    let url = `${this.baseUrl}${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          params.append(key, String(value));
        }
      }
      const queryString = params.toString();
      if (queryString) {
        url += `?${queryString}`;
      }
    }

    // Build headers
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authenticated) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    // Make the request
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      // Network error (no response received)
      throw new NetworkError();
    }

    // Parse response
    let data: unknown;
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        // Invalid JSON response
        throw new ServerError('Invalid JSON response from server');
      }
    } else {
      // Non-JSON response
      const text = await response.text();
      data = { message: text };
    }

    // Handle error responses
    if (!response.ok) {
      const errorData = data as { error?: string; message?: string; details?: unknown };
      const message = errorData.message || `HTTP ${response.status} error`;

      switch (response.status) {
        case 400:
          throw new BadRequestError(message, errorData.details);
        case 401:
          throw new AuthenticationError(message);
        case 404:
          throw new NotFoundError(message);
        case 500:
        case 502:
        case 503:
        case 504:
          throw new ServerError(message);
        default:
          throw new APIError(message, response.status, errorData.error || 'unknown', errorData.details);
      }
    }

    return data as T;
  }

  // ==========================================================================
  // Project Methods
  // ==========================================================================

  /**
   * Create a new project
   * POST /api/projects
   * 
   * Note: This endpoint does not require authentication
   * 
   * @param data Project creation data
   * @returns Created project info including API key
   */
  async createProject(data: CreateProjectRequest): Promise<CreateProjectResponse> {
    return this.request<CreateProjectResponse>('POST', '/api/projects', {
      body: data,
      authenticated: false,
    });
  }

  // ==========================================================================
  // Ticket Methods
  // ==========================================================================

  /**
   * List tickets for the authenticated project
   * GET /api/tickets
   * 
   * @param params Optional filtering parameters
   * @returns Array of tickets
   */
  async listTickets(params?: ListTicketsParams): Promise<Ticket[]> {
    return this.request<Ticket[]>('GET', '/api/tickets', {
      query: params ? {
        status: params.status,
        limit: params.limit,
        offset: params.offset,
      } : undefined,
    });
  }

  /**
   * Get a ticket with all its messages
   * GET /api/tickets/:id
   * 
   * @param id Ticket ID
   * @returns Ticket with messages
   */
  async getTicket(id: string): Promise<TicketWithMessages> {
    return this.request<TicketWithMessages>('GET', `/api/tickets/${encodeURIComponent(id)}`);
  }

  /**
   * Add a message to a ticket
   * POST /api/tickets/:id/messages
   * 
   * @param ticketId Ticket ID
   * @param data Message data
   * @returns Created message
   */
  async createMessage(ticketId: string, data: CreateMessageRequest): Promise<Message> {
    return this.request<Message>('POST', `/api/tickets/${encodeURIComponent(ticketId)}/messages`, {
      body: data,
    });
  }

  // ==========================================================================
  // Sync Methods
  // ==========================================================================

  /**
   * Pull tickets updated since a given timestamp
   * POST /api/sync/pull
   * 
   * @param since Optional ISO 8601 timestamp
   * @returns Tickets and new sync timestamp
   */
  async pull(since?: string): Promise<PullResponse> {
    return this.request<PullResponse>('POST', '/api/sync/pull', {
      body: { since },
    });
  }

  /**
   * Push local message changes to the server
   * POST /api/sync/push
   * 
   * @param data Messages to push
   * @returns Sync result with count and conflicts
   */
  async push(data: PushRequest): Promise<PushResponse> {
    return this.request<PushResponse>('POST', '/api/sync/push', {
      body: data,
    });
  }

  // ==========================================================================
  // Email Methods
  // ==========================================================================

  /**
   * Send an email for a ticket (sends the latest draft)
   * POST /api/tickets/:id/send
   * 
   * @param ticketId Ticket ID
   * @returns Send result
   */
  async sendEmail(ticketId: string): Promise<SendEmailResponse> {
    return this.request<SendEmailResponse>('POST', `/api/tickets/${encodeURIComponent(ticketId)}/send`);
  }
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create an API client with the given configuration
 * 
 * @param baseUrl Server base URL
 * @param apiKey API key for authentication
 * @returns Configured API client
 */
export function createAPIClient(baseUrl: string, apiKey: string): APIClient {
  return new APIClient(baseUrl, apiKey);
}

/**
 * Create an API client from a Sopranos config object
 * 
 * @param config Sopranos configuration
 * @returns Configured API client
 */
export function createAPIClientFromConfig(config: {
  server_url: string;
  api_key: string;
}): APIClient {
  return new APIClient(config.server_url, config.api_key);
}
