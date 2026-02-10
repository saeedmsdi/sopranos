/**
 * Sopranos Server - Database Layer
 * Implements CRUD operations for projects, tickets, and messages using D1 (SQLite)
 */

import type {
  Project,
  CreateProjectData,
  Ticket,
  CreateTicketData,
  UpdateTicketData,
  ListTicketsParams,
  Message,
  CreateMessageData,
  UpdateMessageData,
  TicketWithMessages,
} from '../types';

// ============================================================================
// ID Generation Utilities
// ============================================================================

/**
 * Generates a unique ID using crypto.randomUUID()
 * Format: UUID v4 (e.g., "550e8400-e29b-41d4-a716-446655440000")
 */
export function generateId(): string {
  return crypto.randomUUID();
}

/**
 * Generates a secure API key for project authentication
 * Format: "sk_" prefix + 32 random hex characters
 */
export function generateApiKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sk_${hex}`;
}

/**
 * Generates a URL-friendly slug from a project name
 * Converts to lowercase, replaces spaces/special chars with hyphens
 */
export function generateSlug(name: string): string {
  const baseSlug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  
  // Add random suffix to ensure uniqueness
  const suffix = Math.random().toString(36).substring(2, 8);
  
  // If baseSlug is empty (e.g., name was only special chars), just use suffix
  return baseSlug ? `${baseSlug}-${suffix}` : suffix;
}

/**
 * Generates a short ticket ID for human-readable reference
 * Format: 6 alphanumeric characters (e.g., "ABC123")
 */
export function generateShortId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 6; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

// ============================================================================
// Database Row Types (raw from D1)
// ============================================================================

interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  api_key: string;
  support_email: string | null;
  docs_url: string | null;
  docs_type: string;
  settings: string;
  created_at: string;
  updated_at: string;
}

interface TicketRow {
  id: string;
  project_id: string;
  short_id: string;
  subject: string;
  status: string;
  priority: string;
  channel: string;
  customer_email: string | null;
  customer_name: string | null;
  tags: string;
  assigned_to: string | null;
  metadata: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface MessageRow {
  id: string;
  ticket_id: string;
  role: string;
  content: string;
  content_html: string | null;
  sender_email: string | null;
  sender_name: string | null;
  email_message_id: string | null;
  metadata: string;
  created_at: string;
}

// ============================================================================
// Row to Entity Transformers
// ============================================================================

function projectFromRow(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    api_key: row.api_key,
    support_email: row.support_email,
    docs_url: row.docs_url,
    docs_type: row.docs_type as 'mintlify',
    settings: JSON.parse(row.settings || '{}'),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function ticketFromRow(row: TicketRow): Ticket {
  return {
    id: row.id,
    project_id: row.project_id,
    short_id: row.short_id,
    subject: row.subject,
    status: row.status as Ticket['status'],
    priority: row.priority as Ticket['priority'],
    channel: row.channel as Ticket['channel'],
    customer_email: row.customer_email,
    customer_name: row.customer_name,
    tags: JSON.parse(row.tags || '[]'),
    assigned_to: row.assigned_to,
    metadata: JSON.parse(row.metadata || '{}'),
    created_at: row.created_at,
    updated_at: row.updated_at,
    resolved_at: row.resolved_at,
  };
}

function messageFromRow(row: MessageRow): Message {
  return {
    id: row.id,
    ticket_id: row.ticket_id,
    role: row.role as Message['role'],
    content: row.content,
    content_html: row.content_html,
    sender_email: row.sender_email,
    sender_name: row.sender_name,
    email_message_id: row.email_message_id,
    metadata: JSON.parse(row.metadata || '{}'),
    created_at: row.created_at,
  };
}

// ============================================================================
// DatabaseClient Interface
// ============================================================================

export interface DatabaseClient {
  // Projects
  createProject(data: CreateProjectData): Promise<Project>;
  getProjectByApiKey(apiKey: string): Promise<Project | null>;
  getProjectBySlug(slug: string): Promise<Project | null>;

  // Tickets
  createTicket(data: CreateTicketData): Promise<Ticket>;
  getTicket(id: string, projectId: string): Promise<TicketWithMessages | null>;
  listTickets(projectId: string, params?: ListTicketsParams): Promise<Ticket[]>;
  updateTicket(id: string, data: UpdateTicketData): Promise<Ticket>;
  getTicketsSince(projectId: string, since: string): Promise<TicketWithMessages[]>;

  // Messages
  createMessage(data: CreateMessageData): Promise<Message>;
  getMessageByEmailId(emailMessageId: string): Promise<Message | null>;
  updateMessage(id: string, data: UpdateMessageData): Promise<Message>;
}

// ============================================================================
// D1 Database Client Implementation
// ============================================================================

export class D1DatabaseClient implements DatabaseClient {
  constructor(private db: D1Database) {}

  // ==========================================================================
  // Project Operations
  // ==========================================================================

  async createProject(data: CreateProjectData): Promise<Project> {
    const id = generateId();
    const apiKey = generateApiKey();
    const slug = generateSlug(data.name);
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO projects (id, name, slug, api_key, support_email, docs_url, docs_type, settings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        data.name,
        slug,
        apiKey,
        data.support_email ?? null,
        data.docs_url ?? null,
        'mintlify',
        '{}',
        now,
        now
      )
      .run();

    return {
      id,
      name: data.name,
      slug,
      api_key: apiKey,
      support_email: data.support_email ?? null,
      docs_url: data.docs_url ?? null,
      docs_type: 'mintlify',
      settings: {},
      created_at: now,
      updated_at: now,
    };
  }

  async getProjectByApiKey(apiKey: string): Promise<Project | null> {
    const result = await this.db
      .prepare('SELECT * FROM projects WHERE api_key = ?')
      .bind(apiKey)
      .first<ProjectRow>();

    return result ? projectFromRow(result) : null;
  }

  async getProjectBySlug(slug: string): Promise<Project | null> {
    const result = await this.db
      .prepare('SELECT * FROM projects WHERE slug = ?')
      .bind(slug)
      .first<ProjectRow>();

    return result ? projectFromRow(result) : null;
  }

  // ==========================================================================
  // Ticket Operations
  // ==========================================================================

  async createTicket(data: CreateTicketData): Promise<Ticket> {
    const id = generateId();
    const shortId = generateShortId();
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO tickets (id, project_id, short_id, subject, status, priority, channel, customer_email, customer_name, tags, metadata, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        data.project_id,
        shortId,
        data.subject,
        data.status ?? 'open',
        data.priority ?? 'normal',
        data.channel ?? 'email',
        data.customer_email ?? null,
        data.customer_name ?? null,
        JSON.stringify(data.tags ?? []),
        JSON.stringify(data.metadata ?? {}),
        now,
        now
      )
      .run();

    return {
      id,
      project_id: data.project_id,
      short_id: shortId,
      subject: data.subject,
      status: data.status ?? 'open',
      priority: data.priority ?? 'normal',
      channel: data.channel ?? 'email',
      customer_email: data.customer_email ?? null,
      customer_name: data.customer_name ?? null,
      tags: data.tags ?? [],
      assigned_to: null,
      metadata: data.metadata ?? {},
      created_at: now,
      updated_at: now,
      resolved_at: null,
    };
  }

  async getTicket(id: string, projectId: string): Promise<TicketWithMessages | null> {
    const ticketRow = await this.db
      .prepare('SELECT * FROM tickets WHERE id = ? AND project_id = ?')
      .bind(id, projectId)
      .first<TicketRow>();

    if (!ticketRow) {
      return null;
    }

    const messageRows = await this.db
      .prepare('SELECT * FROM messages WHERE ticket_id = ? ORDER BY created_at ASC')
      .bind(id)
      .all<MessageRow>();

    const ticket = ticketFromRow(ticketRow);
    const messages = (messageRows.results || []).map(messageFromRow);

    return {
      ...ticket,
      messages,
    };
  }

  async listTickets(projectId: string, params?: ListTicketsParams): Promise<Ticket[]> {
    const limit = params?.limit ?? 50;
    const offset = params?.offset ?? 0;
    const status = params?.status;

    let query: string;
    let bindings: (string | number)[];

    if (status && status !== 'all') {
      query = `SELECT * FROM tickets WHERE project_id = ? AND status = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
      bindings = [projectId, status, limit, offset];
    } else {
      query = `SELECT * FROM tickets WHERE project_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
      bindings = [projectId, limit, offset];
    }

    const result = await this.db
      .prepare(query)
      .bind(...bindings)
      .all<TicketRow>();

    return (result.results || []).map(ticketFromRow);
  }

  async updateTicket(id: string, data: UpdateTicketData): Promise<Ticket> {
    const now = new Date().toISOString();
    const updates: string[] = ['updated_at = ?'];
    const values: (string | null)[] = [now];

    if (data.subject !== undefined) {
      updates.push('subject = ?');
      values.push(data.subject);
    }
    if (data.status !== undefined) {
      updates.push('status = ?');
      values.push(data.status);
    }
    if (data.priority !== undefined) {
      updates.push('priority = ?');
      values.push(data.priority);
    }
    if (data.assigned_to !== undefined) {
      updates.push('assigned_to = ?');
      values.push(data.assigned_to);
    }
    if (data.tags !== undefined) {
      updates.push('tags = ?');
      values.push(JSON.stringify(data.tags));
    }
    if (data.metadata !== undefined) {
      updates.push('metadata = ?');
      values.push(JSON.stringify(data.metadata));
    }
    if (data.resolved_at !== undefined) {
      updates.push('resolved_at = ?');
      values.push(data.resolved_at);
    }

    values.push(id);

    await this.db
      .prepare(`UPDATE tickets SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();

    const result = await this.db
      .prepare('SELECT * FROM tickets WHERE id = ?')
      .bind(id)
      .first<TicketRow>();

    if (!result) {
      throw new Error(`Ticket not found: ${id}`);
    }

    return ticketFromRow(result);
  }

  async getTicketsSince(projectId: string, since: string): Promise<TicketWithMessages[]> {
    const ticketRows = await this.db
      .prepare(
        `SELECT * FROM tickets WHERE project_id = ? AND updated_at > ? ORDER BY updated_at ASC`
      )
      .bind(projectId, since)
      .all<TicketRow>();

    const tickets: TicketWithMessages[] = [];

    for (const ticketRow of ticketRows.results || []) {
      const messageRows = await this.db
        .prepare('SELECT * FROM messages WHERE ticket_id = ? ORDER BY created_at ASC')
        .bind(ticketRow.id)
        .all<MessageRow>();

      const ticket = ticketFromRow(ticketRow);
      const messages = (messageRows.results || []).map(messageFromRow);

      tickets.push({
        ...ticket,
        messages,
      });
    }

    return tickets;
  }

  // ==========================================================================
  // Message Operations
  // ==========================================================================

  async createMessage(data: CreateMessageData): Promise<Message> {
    const id = generateId();
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO messages (id, ticket_id, role, content, content_html, sender_email, sender_name, email_message_id, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        data.ticket_id,
        data.role,
        data.content,
        data.content_html ?? null,
        data.sender_email ?? null,
        data.sender_name ?? null,
        data.email_message_id ?? null,
        JSON.stringify(data.metadata ?? {}),
        now
      )
      .run();

    // Also update the ticket's updated_at timestamp
    await this.db
      .prepare('UPDATE tickets SET updated_at = ? WHERE id = ?')
      .bind(now, data.ticket_id)
      .run();

    return {
      id,
      ticket_id: data.ticket_id,
      role: data.role,
      content: data.content,
      content_html: data.content_html ?? null,
      sender_email: data.sender_email ?? null,
      sender_name: data.sender_name ?? null,
      email_message_id: data.email_message_id ?? null,
      metadata: data.metadata ?? {},
      created_at: now,
    };
  }

  async getMessageByEmailId(emailMessageId: string): Promise<Message | null> {
    const result = await this.db
      .prepare('SELECT * FROM messages WHERE email_message_id = ?')
      .bind(emailMessageId)
      .first<MessageRow>();

    return result ? messageFromRow(result) : null;
  }

  async updateMessage(id: string, data: UpdateMessageData): Promise<Message> {
    const updates: string[] = [];
    const values: (string | null)[] = [];

    if (data.role !== undefined) {
      updates.push('role = ?');
      values.push(data.role);
    }
    if (data.content !== undefined) {
      updates.push('content = ?');
      values.push(data.content);
    }
    if (data.content_html !== undefined) {
      updates.push('content_html = ?');
      values.push(data.content_html);
    }
    if (data.metadata !== undefined) {
      updates.push('metadata = ?');
      values.push(JSON.stringify(data.metadata));
    }

    if (updates.length === 0) {
      // No updates to make, just return the existing message
      const result = await this.db
        .prepare('SELECT * FROM messages WHERE id = ?')
        .bind(id)
        .first<MessageRow>();

      if (!result) {
        throw new Error(`Message not found: ${id}`);
      }

      return messageFromRow(result);
    }

    values.push(id);

    await this.db
      .prepare(`UPDATE messages SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();

    const result = await this.db
      .prepare('SELECT * FROM messages WHERE id = ?')
      .bind(id)
      .first<MessageRow>();

    if (!result) {
      throw new Error(`Message not found: ${id}`);
    }

    return messageFromRow(result);
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Creates a new DatabaseClient instance for the given D1 database
 */
export function createDatabaseClient(db: D1Database): DatabaseClient {
  return new D1DatabaseClient(db);
}
