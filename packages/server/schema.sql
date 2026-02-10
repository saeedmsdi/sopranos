-- Sopranos Phase 1 - D1 Database Schema
-- This schema defines the core tables for the customer support infrastructure

-- Projects (each sopranos instance)
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  api_key TEXT UNIQUE NOT NULL,
  support_email TEXT,
  docs_url TEXT,
  docs_type TEXT DEFAULT 'mintlify',
  settings TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_projects_api_key ON projects(api_key);
CREATE INDEX idx_projects_slug ON projects(slug);

-- Tickets
CREATE TABLE tickets (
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
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  resolved_at TEXT,
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE INDEX idx_tickets_project_id ON tickets(project_id);
CREATE INDEX idx_tickets_status ON tickets(status);
CREATE INDEX idx_tickets_updated_at ON tickets(updated_at);

-- Messages (ticket thread)
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  content_html TEXT,
  sender_email TEXT,
  sender_name TEXT,
  email_message_id TEXT,
  metadata TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (ticket_id) REFERENCES tickets(id)
);

CREATE INDEX idx_messages_ticket_id ON messages(ticket_id);
CREATE INDEX idx_messages_email_message_id ON messages(email_message_id);

-- Doc sources
CREATE TABLE doc_sources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  type TEXT NOT NULL,
  url TEXT,
  config TEXT DEFAULT '{}',
  last_synced_at TEXT,
  page_count INTEGER DEFAULT 0,
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE INDEX idx_doc_sources_project_id ON doc_sources(project_id);
