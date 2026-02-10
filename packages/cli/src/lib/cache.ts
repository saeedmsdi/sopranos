/**
 * Sopranos CLI - Local Cache
 * SQLite-based local cache for offline ticket storage
 * 
 * Requirements:
 * - 8.2: THE Pull_Operation SHALL store fetched tickets in the local SQLite cache at ~/.sopranos/local.db
 * - 8.3: THE Local_Cache SHALL mirror the server schema for tickets and messages tables
 */

import Database from 'better-sqlite3';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { promises as fs } from 'node:fs';
import type {
  Ticket,
  Message,
  TicketWithMessages,
  TicketStatus,
  TicketPriority,
  TicketChannel,
  MessageRole,
} from './api.js';

// ============================================================================
// Types
// ============================================================================

/**
 * A local ticket stored in the cache
 */
export interface LocalTicket extends Ticket {
  server_updated_at: string;
}

/**
 * A local ticket with all its messages
 */
export interface LocalTicketWithMessages extends LocalTicket {
  messages: LocalMessage[];
}

/**
 * A local message with sync tracking
 */
export interface LocalMessage extends Message {
  local_id: string;
  synced: boolean;
}

/**
 * Database row for a ticket
 */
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
  server_updated_at: string;
}

/**
 * Database row for a message
 */
interface MessageRow {
  id: string;
  local_id: string | null;
  ticket_id: string;
  role: string;
  content: string;
  content_html: string | null;
  sender_email: string | null;
  sender_name: string | null;
  email_message_id: string | null;
  metadata: string;
  created_at: string;
  synced: number;
}

/**
 * Database row for sync metadata
 */
interface SyncMetaRow {
  key: string;
  value: string;
}

// ============================================================================
// SQL Schema
// ============================================================================

const SCHEMA_SQL = `
-- Mirror of server tickets for offline access
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  short_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  priority TEXT DEFAULT 'normal',
  channel TEXT DEFAULT 'email',
  customer_email TEXT,
  customer_name TEXT,
  tags TEXT DEFAULT '[]',
  assigned_to TEXT,
  metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  server_updated_at TEXT NOT NULL
);

-- Messages with local sync tracking
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  local_id TEXT UNIQUE,
  ticket_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  content_html TEXT,
  sender_email TEXT,
  sender_name TEXT,
  email_message_id TEXT,
  metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL,
  synced INTEGER DEFAULT 1,
  FOREIGN KEY (ticket_id) REFERENCES tickets(id)
);

-- Sync metadata
CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Create indexes for better query performance
CREATE INDEX IF NOT EXISTS idx_tickets_project_id ON tickets(project_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_messages_ticket_id ON messages(ticket_id);
CREATE INDEX IF NOT EXISTS idx_messages_synced ON messages(synced);
`;

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Convert a ticket row from the database to a LocalTicket object
 */
function rowToTicket(row: TicketRow): LocalTicket {
  return {
    id: row.id,
    project_id: row.project_id,
    short_id: row.short_id,
    subject: row.subject,
    status: row.status as TicketStatus,
    priority: row.priority as TicketPriority,
    channel: row.channel as TicketChannel,
    customer_email: row.customer_email,
    customer_name: row.customer_name,
    tags: JSON.parse(row.tags) as string[],
    assigned_to: row.assigned_to,
    metadata: JSON.parse(row.metadata) as Record<string, unknown>,
    created_at: row.created_at,
    updated_at: row.updated_at,
    resolved_at: row.resolved_at,
    server_updated_at: row.server_updated_at,
  };
}

/**
 * Convert a message row from the database to a LocalMessage object
 */
function rowToMessage(row: MessageRow): LocalMessage {
  return {
    id: row.id,
    local_id: row.local_id ?? row.id,
    ticket_id: row.ticket_id,
    role: row.role as MessageRole,
    content: row.content,
    content_html: row.content_html,
    sender_email: row.sender_email,
    sender_name: row.sender_name,
    email_message_id: row.email_message_id,
    metadata: JSON.parse(row.metadata) as Record<string, unknown>,
    created_at: row.created_at,
    synced: row.synced === 1,
  };
}

/**
 * Generate a unique local ID for messages created locally
 */
function generateLocalId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `local_${timestamp}_${random}`;
}

// ============================================================================
// LocalCache Implementation
// ============================================================================

/**
 * Local SQLite cache for offline ticket storage
 * 
 * Implements the LocalCache interface from the design document.
 * Stores tickets and messages locally for offline access and sync.
 */
export class LocalCache {
  public readonly dbPath: string;
  private db: Database.Database | null = null;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? join(homedir(), '.sopranos', 'local.db');
  }

  /**
   * Initialize the database connection and create tables
   */
  async init(): Promise<void> {
    // Ensure the directory exists
    const dbDir = dirname(this.dbPath);
    await fs.mkdir(dbDir, { recursive: true });

    // Open the database
    this.db = new Database(this.dbPath);
    
    // Enable foreign keys
    this.db.pragma('foreign_keys = ON');
    
    // Create tables
    this.db.exec(SCHEMA_SQL);
  }

  /**
   * Get the database instance, throwing if not initialized
   */
  private getDb(): Database.Database {
    if (!this.db) {
      throw new Error('LocalCache not initialized. Call init() first.');
    }
    return this.db;
  }

  /**
   * Close the database connection
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  // ==========================================================================
  // Ticket Methods
  // ==========================================================================

  /**
   * Get all tickets from the local cache
   */
  async getTickets(): Promise<LocalTicket[]> {
    const db = this.getDb();
    const rows = db.prepare(`
      SELECT * FROM tickets
      ORDER BY updated_at DESC
    `).all() as TicketRow[];

    return rows.map(rowToTicket);
  }

  /**
   * Get a single ticket with all its messages
   */
  async getTicket(id: string): Promise<LocalTicketWithMessages | null> {
    const db = this.getDb();
    
    // Get the ticket
    const ticketRow = db.prepare(`
      SELECT * FROM tickets WHERE id = ?
    `).get(id) as TicketRow | undefined;

    if (!ticketRow) {
      return null;
    }

    // Get the messages for this ticket
    const messageRows = db.prepare(`
      SELECT * FROM messages
      WHERE ticket_id = ?
      ORDER BY created_at ASC
    `).all(id) as MessageRow[];

    const ticket = rowToTicket(ticketRow);
    const messages = messageRows.map(rowToMessage);

    return {
      ...ticket,
      messages,
    };
  }

  /**
   * Upsert tickets and their messages into the local cache
   * This is used during sync pull to store fetched tickets
   */
  async upsertTickets(tickets: TicketWithMessages[]): Promise<void> {
    const db = this.getDb();

    const upsertTicket = db.prepare(`
      INSERT INTO tickets (
        id, project_id, short_id, subject, status, priority, channel,
        customer_email, customer_name, tags, assigned_to, metadata,
        created_at, updated_at, resolved_at, server_updated_at
      ) VALUES (
        @id, @project_id, @short_id, @subject, @status, @priority, @channel,
        @customer_email, @customer_name, @tags, @assigned_to, @metadata,
        @created_at, @updated_at, @resolved_at, @server_updated_at
      )
      ON CONFLICT(id) DO UPDATE SET
        project_id = excluded.project_id,
        short_id = excluded.short_id,
        subject = excluded.subject,
        status = excluded.status,
        priority = excluded.priority,
        channel = excluded.channel,
        customer_email = excluded.customer_email,
        customer_name = excluded.customer_name,
        tags = excluded.tags,
        assigned_to = excluded.assigned_to,
        metadata = excluded.metadata,
        updated_at = excluded.updated_at,
        resolved_at = excluded.resolved_at,
        server_updated_at = excluded.server_updated_at
    `);

    const upsertMessage = db.prepare(`
      INSERT INTO messages (
        id, local_id, ticket_id, role, content, content_html,
        sender_email, sender_name, email_message_id, metadata,
        created_at, synced
      ) VALUES (
        @id, @local_id, @ticket_id, @role, @content, @content_html,
        @sender_email, @sender_name, @email_message_id, @metadata,
        @created_at, @synced
      )
      ON CONFLICT(id) DO UPDATE SET
        local_id = excluded.local_id,
        ticket_id = excluded.ticket_id,
        role = excluded.role,
        content = excluded.content,
        content_html = excluded.content_html,
        sender_email = excluded.sender_email,
        sender_name = excluded.sender_name,
        email_message_id = excluded.email_message_id,
        metadata = excluded.metadata,
        created_at = excluded.created_at,
        synced = excluded.synced
    `);

    // Use a transaction for atomicity
    const transaction = db.transaction(() => {
      for (const ticket of tickets) {
        // Upsert the ticket
        upsertTicket.run({
          id: ticket.id,
          project_id: ticket.project_id,
          short_id: ticket.short_id,
          subject: ticket.subject,
          status: ticket.status,
          priority: ticket.priority,
          channel: ticket.channel,
          customer_email: ticket.customer_email,
          customer_name: ticket.customer_name,
          tags: JSON.stringify(ticket.tags),
          assigned_to: ticket.assigned_to,
          metadata: JSON.stringify(ticket.metadata),
          created_at: ticket.created_at,
          updated_at: ticket.updated_at,
          resolved_at: ticket.resolved_at,
          server_updated_at: ticket.updated_at, // Use updated_at as server_updated_at
        });

        // Upsert the messages
        for (const message of ticket.messages) {
          upsertMessage.run({
            id: message.id,
            local_id: message.id, // Server messages use their ID as local_id
            ticket_id: message.ticket_id,
            role: message.role,
            content: message.content,
            content_html: message.content_html,
            sender_email: message.sender_email,
            sender_name: message.sender_name,
            email_message_id: message.email_message_id,
            metadata: JSON.stringify(message.metadata),
            created_at: message.created_at,
            synced: 1, // Messages from server are already synced
          });
        }
      }
    });

    transaction();
  }

  // ==========================================================================
  // Message Methods
  // ==========================================================================

  /**
   * Add a local message to a ticket
   * The message will be marked as unsynced until pushed to the server
   */
  async addLocalMessage(ticketId: string, message: Omit<LocalMessage, 'local_id' | 'synced'>): Promise<LocalMessage> {
    const db = this.getDb();

    const localId = generateLocalId();
    const messageId = message.id || localId;

    const stmt = db.prepare(`
      INSERT INTO messages (
        id, local_id, ticket_id, role, content, content_html,
        sender_email, sender_name, email_message_id, metadata,
        created_at, synced
      ) VALUES (
        @id, @local_id, @ticket_id, @role, @content, @content_html,
        @sender_email, @sender_name, @email_message_id, @metadata,
        @created_at, @synced
      )
    `);

    stmt.run({
      id: messageId,
      local_id: localId,
      ticket_id: ticketId,
      role: message.role,
      content: message.content,
      content_html: message.content_html ?? null,
      sender_email: message.sender_email ?? null,
      sender_name: message.sender_name ?? null,
      email_message_id: message.email_message_id ?? null,
      metadata: JSON.stringify(message.metadata ?? {}),
      created_at: message.created_at,
      synced: 0, // Local messages start as unsynced
    });

    return {
      ...message,
      id: messageId,
      local_id: localId,
      synced: false,
    };
  }

  /**
   * Get all messages that haven't been synced to the server
   */
  async getPendingMessages(): Promise<LocalMessage[]> {
    const db = this.getDb();
    
    const rows = db.prepare(`
      SELECT * FROM messages
      WHERE synced = 0
      ORDER BY created_at ASC
    `).all() as MessageRow[];

    return rows.map(rowToMessage);
  }

  /**
   * Mark a message as synced after it has been pushed to the server
   */
  async markMessageSynced(messageId: string): Promise<void> {
    const db = this.getDb();
    
    db.prepare(`
      UPDATE messages SET synced = 1 WHERE id = ? OR local_id = ?
    `).run(messageId, messageId);
  }

  // ==========================================================================
  // Sync Metadata Methods
  // ==========================================================================

  /**
   * Get the last sync timestamp
   */
  async getLastSyncTimestamp(): Promise<string | null> {
    const db = this.getDb();
    
    const row = db.prepare(`
      SELECT value FROM sync_meta WHERE key = 'last_sync_timestamp'
    `).get() as SyncMetaRow | undefined;

    return row?.value ?? null;
  }

  /**
   * Set the last sync timestamp
   */
  async setLastSyncTimestamp(timestamp: string): Promise<void> {
    const db = this.getDb();
    
    db.prepare(`
      INSERT INTO sync_meta (key, value)
      VALUES ('last_sync_timestamp', @timestamp)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run({ timestamp });
  }
}

// ============================================================================
// Factory Functions
// ============================================================================

/**
 * Create a new LocalCache instance with the default path
 */
export function createLocalCache(): LocalCache {
  return new LocalCache();
}

/**
 * Create a new LocalCache instance with a custom path
 * Useful for testing
 */
export function createLocalCacheWithPath(dbPath: string): LocalCache {
  return new LocalCache(dbPath);
}
