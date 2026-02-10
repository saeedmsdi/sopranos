/**
 * Sopranos Server - TypeScript Types
 * Core entity types for projects, tickets, and messages
 */

// ============================================================================
// Project Types
// ============================================================================

export interface Project {
  id: string;
  name: string;
  slug: string;
  api_key: string;
  support_email: string | null;
  docs_url: string | null;
  docs_type: 'mintlify';
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CreateProjectData {
  name: string;
  docs_url?: string | null;
  support_email?: string | null;
}

// ============================================================================
// Ticket Types
// ============================================================================

export type TicketStatus = 'open' | 'closed' | 'pending';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketChannel = 'email' | 'api';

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

export interface CreateTicketData {
  project_id: string;
  subject: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  channel?: TicketChannel;
  customer_email?: string | null;
  customer_name?: string | null;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface UpdateTicketData {
  subject?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assigned_to?: string | null;
  tags?: string[];
  metadata?: Record<string, unknown>;
  resolved_at?: string | null;
}

export interface ListTicketsParams {
  status?: TicketStatus | 'all';
  limit?: number;
  offset?: number;
}

// ============================================================================
// Message Types
// ============================================================================

export type MessageRole = 'customer' | 'agent' | 'draft' | 'system';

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

export interface CreateMessageData {
  ticket_id: string;
  role: MessageRole;
  content: string;
  content_html?: string | null;
  sender_email?: string | null;
  sender_name?: string | null;
  email_message_id?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UpdateMessageData {
  role?: MessageRole;
  content?: string;
  content_html?: string | null;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// Composite Types
// ============================================================================

export interface TicketWithMessages extends Ticket {
  messages: Message[];
}

// ============================================================================
// Doc Source Types
// ============================================================================

export type DocSourceType = 'mintlify' | 'custom';

export interface DocSource {
  id: string;
  project_id: string;
  type: DocSourceType;
  url: string | null;
  config: Record<string, unknown>;
  last_synced_at: string | null;
  page_count: number;
}
