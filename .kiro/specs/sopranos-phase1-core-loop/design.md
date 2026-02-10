# Design Document: Sopranos Phase 1 - Core Loop

## Overview

Sopranos Phase 1 implements a CLI-first customer support infrastructure with a core workflow: initialize project → receive emails → search docs → draft replies → send replies. The architecture follows a monorepo pattern with two main packages:

1. **CLI Package** (`packages/cli`): Node.js + TypeScript + Commander.js application that provides all user-facing commands
2. **Server Package** (`packages/server`): Cloudflare Workers API using Hono + Hono OpenAPI with D1 for persistence, R2 for storage, and KV for caching

The system integrates with external services:
- **emailr.dev**: Email send/receive via webhooks
- **qmd**: Local RAG tool for documentation indexing and search
- **OpenCode**: AI assistant for drafting replies

## Architecture

```mermaid
graph TB
    subgraph "Local Environment"
        CLI[Sopranos CLI]
        Config[~/.sopranos/config.json]
        LocalDB[(~/.sopranos/local.db)]
        Docs[~/.sopranos/docs/]
        QMD[qmd CLI]
        OpenCode[OpenCode AI]
    end

    subgraph "Cloudflare Workers"
        Server[Hono API Server]
        D1[(D1 SQLite)]
        R2[(R2 Storage)]
        KV[(KV Cache)]
    end

    subgraph "External Services"
        Emailr[emailr.dev]
        Mintlify[Mintlify Docs]
    end

    CLI --> Config
    CLI --> LocalDB
    CLI --> Docs
    CLI --> QMD
    CLI --> OpenCode
    CLI <--> Server

    Server --> D1
    Server --> R2
    Server --> KV

    Emailr -->|Inbound Webhook| Server
    Server -->|Send Email| Emailr
    CLI -->|Fetch Sitemap| Mintlify

    Customer[Customer] -->|Email| Emailr
    Emailr -->|Reply| Customer
```

### Data Flow

```mermaid
sequenceDiagram
    participant C as Customer
    participant E as emailr.dev
    participant S as Server (Hono)
    participant CLI as Sopranos CLI
    participant Q as qmd
    participant AI as OpenCode

    C->>E: Send support email
    E->>S: POST /api/email/inbound
    S->>S: Create ticket + message in D1

    CLI->>S: sopranos pull
    S-->>CLI: Return new tickets
    CLI->>CLI: Store in local.db

    CLI->>CLI: sopranos inbox
    CLI-->>CLI: Display tickets

    CLI->>Q: sopranos search "query"
    Q-->>CLI: Return doc matches

    CLI->>AI: sopranos reply <id>
    AI-->>CLI: Generate draft

    CLI->>S: sopranos reply <id> --draft
    S->>S: Store draft message

    CLI->>S: sopranos send <id>
    S->>E: Send email via API
    E->>C: Deliver reply
```

## Components and Interfaces

### CLI Package Components

#### 1. Command Entry Point (`src/index.ts`)

```typescript
interface CLIProgram {
  name: string;
  version: string;
  commands: Command[];
}

// Commander.js program setup with all subcommands
```

#### 2. Config Manager (`src/lib/config.ts`)

```typescript
interface SopranosConfig {
  version: number;
  project_id: string;
  project_name: string;
  api_key: string;
  server_url: string;
  support_email: string;
  docs: {
    type: 'mintlify';
    url: string;
    local_path: string;
    last_synced: string | null;
  };
  emailr: {
    domain: string;
    inbound_address: string;
  };
}

interface ConfigManager {
  load(): Promise<SopranosConfig | null>;
  save(config: SopranosConfig): Promise<void>;
  getConfigPath(): string;
  ensureConfigDir(): Promise<void>;
}
```

#### 3. API Client (`src/lib/api.ts`)

```typescript
interface APIClient {
  baseUrl: string;
  apiKey: string;

  createProject(data: CreateProjectRequest): Promise<CreateProjectResponse>;
  listTickets(params?: ListTicketsParams): Promise<Ticket[]>;
  getTicket(id: string): Promise<TicketWithMessages>;
  createMessage(ticketId: string, data: CreateMessageRequest): Promise<Message>;
  pull(since?: string): Promise<PullResponse>;
  push(data: PushRequest): Promise<PushResponse>;
  sendEmail(ticketId: string): Promise<SendEmailResponse>;
}

interface CreateProjectRequest {
  name: string;
  docs_url: string;
  support_email: string;
}

interface CreateProjectResponse {
  project_id: string;
  api_key: string;
  slug: string;
}

interface ListTicketsParams {
  status?: 'open' | 'closed' | 'all';
  limit?: number;
  offset?: number;
}

interface PullResponse {
  tickets: TicketWithMessages[];
  sync_timestamp: string;
}

interface PushRequest {
  messages: LocalMessage[];
}

interface PushResponse {
  synced_count: number;
  conflicts: SyncConflict[];
}
```

#### 4. Doc Downloader (`src/lib/docs.ts`)

```typescript
interface DocDownloader {
  fetchSitemap(docsUrl: string): Promise<string[]>;
  downloadPage(url: string): Promise<PageContent>;
  downloadAll(urls: string[], outputDir: string): Promise<DownloadResult>;
  indexWithQmd(docsDir: string): Promise<void>;
}

interface PageContent {
  url: string;
  title: string;
  content: string;
  markdown: string;
}

interface DownloadResult {
  success: number;
  failed: number;
  errors: DownloadError[];
}

interface DownloadError {
  url: string;
  error: string;
}
```

#### 5. QMD Integration (`src/lib/qmd.ts`)

```typescript
interface QmdClient {
  isInstalled(): Promise<boolean>;
  index(docsDir: string): Promise<void>;
  search(query: string): Promise<SearchResult[]>;
}

interface SearchResult {
  file: string;
  snippet: string;
  score: number;
}
```

#### 6. Local Cache (`src/lib/cache.ts`)

```typescript
interface LocalCache {
  dbPath: string;

  init(): Promise<void>;
  getTickets(): Promise<LocalTicket[]>;
  getTicket(id: string): Promise<LocalTicketWithMessages | null>;
  upsertTickets(tickets: TicketWithMessages[]): Promise<void>;
  addLocalMessage(ticketId: string, message: LocalMessage): Promise<void>;
  getPendingMessages(): Promise<LocalMessage[]>;
  markMessageSynced(messageId: string): Promise<void>;
  getLastSyncTimestamp(): Promise<string | null>;
  setLastSyncTimestamp(timestamp: string): Promise<void>;
}

interface LocalMessage extends Message {
  local_id: string;
  synced: boolean;
}
```

### Server Package Components

#### 1. Hono App Entry Point (`src/index.ts`)

```typescript
import { Hono } from 'hono';
import { OpenAPIHono } from '@hono/zod-openapi';

interface Env {
  DB: D1Database;
  STORAGE: R2Bucket;
  CACHE: KVNamespace;
  EMAILR_API_KEY: string;
  EMAILR_WEBHOOK_SECRET: string;
}

// OpenAPIHono app with typed environment bindings
```

#### 2. Database Layer (`src/lib/db.ts`)

```typescript
interface DatabaseClient {
  // Projects
  createProject(data: CreateProjectData): Promise<Project>;
  getProjectByApiKey(apiKey: string): Promise<Project | null>;
  getProjectBySlug(slug: string): Promise<Project | null>;

  // Tickets
  createTicket(data: CreateTicketData): Promise<Ticket>;
  getTicket(id: string, projectId: string): Promise<TicketWithMessages | null>;
  listTickets(projectId: string, params: ListParams): Promise<Ticket[]>;
  updateTicket(id: string, data: UpdateTicketData): Promise<Ticket>;
  getTicketsSince(projectId: string, since: string): Promise<TicketWithMessages[]>;

  // Messages
  createMessage(data: CreateMessageData): Promise<Message>;
  getMessageByEmailId(emailMessageId: string): Promise<Message | null>;
  updateMessage(id: string, data: UpdateMessageData): Promise<Message>;
}
```

#### 3. Email Handler (`src/lib/emailr.ts`)

```typescript
interface EmailrClient {
  validateWebhook(signature: string, body: string): boolean;
  parseInboundEmail(payload: InboundEmailPayload): ParsedEmail;
  sendEmail(params: SendEmailParams): Promise<SendEmailResult>;
}

interface InboundEmailPayload {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  message_id: string;
  in_reply_to?: string;
  references?: string[];
}

interface ParsedEmail {
  from_email: string;
  from_name: string;
  subject: string;
  content: string;
  content_html?: string;
  message_id: string;
  thread_id?: string;
}

interface SendEmailParams {
  to: string;
  from: string;
  subject: string;
  text: string;
  html?: string;
  in_reply_to?: string;
  references?: string[];
}
```

#### 4. Auth Middleware (`src/middleware/auth.ts`)

```typescript
interface AuthMiddleware {
  // Validates API key from Authorization header
  // Sets project context on request
  validateApiKey(c: Context, next: Next): Promise<Response | void>;
}
```

### API Routes (Hono OpenAPI)

#### Projects Route (`src/routes/projects.ts`)

```typescript
// POST /api/projects - Create new project
// Request: { name, docs_url, support_email }
// Response: { project_id, api_key, slug }
```

#### Tickets Route (`src/routes/tickets.ts`)

```typescript
// GET /api/tickets - List tickets
// Query: { status?, limit?, offset? }
// Response: Ticket[]

// GET /api/tickets/:id - Get ticket with messages
// Response: TicketWithMessages

// POST /api/tickets - Create ticket (internal/webhook use)
// Request: CreateTicketRequest
// Response: Ticket

// POST /api/tickets/:id/messages - Add message
// Request: { role, content, content_html? }
// Response: Message
```

#### Email Route (`src/routes/email.ts`)

```typescript
// POST /api/email/inbound - emailr.dev webhook
// Validates signature, creates/updates ticket
```

#### Sync Route (`src/routes/sync.ts`)

```typescript
// POST /api/sync/pull - Get tickets since timestamp
// Request: { since?: string }
// Response: { tickets: TicketWithMessages[], sync_timestamp: string }

// POST /api/sync/push - Push local changes
// Request: { messages: Message[] }
// Response: { synced_count: number, conflicts: SyncConflict[] }
```

## Data Models

### Server Database Schema (D1)

```sql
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
```

### Local Cache Schema (SQLite)

```sql
-- Mirror of server tickets for offline access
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  server_updated_at TEXT NOT NULL
);

-- Messages with local sync tracking
CREATE TABLE messages (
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
CREATE TABLE sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

### TypeScript Types

```typescript
// Core entities
interface Project {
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

interface Ticket {
  id: string;
  project_id: string;
  short_id: string;
  subject: string;
  status: 'open' | 'closed' | 'pending';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  channel: 'email' | 'api';
  customer_email: string | null;
  customer_name: string | null;
  tags: string[];
  assigned_to: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

interface Message {
  id: string;
  ticket_id: string;
  role: 'customer' | 'agent' | 'draft' | 'system';
  content: string;
  content_html: string | null;
  sender_email: string | null;
  sender_name: string | null;
  email_message_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface TicketWithMessages extends Ticket {
  messages: Message[];
}

interface DocSource {
  id: string;
  project_id: string;
  type: 'mintlify' | 'custom';
  url: string | null;
  config: Record<string, unknown>;
  last_synced_at: string | null;
  page_count: number;
}

// Sync types
interface SyncConflict {
  message_id: string;
  local_version: Message;
  server_version: Message;
  resolution: 'keep_local' | 'keep_server' | 'keep_both';
}
```



## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Project ID and API Key Uniqueness

*For any* two projects created by the server, their project IDs SHALL be different AND their API keys SHALL be different.

**Validates: Requirements 2.4**

### Property 2: Sitemap URL Extraction Completeness

*For any* valid sitemap XML containing N `<loc>` elements, the Doc_Downloader SHALL extract exactly N URLs.

**Validates: Requirements 3.2**

### Property 3: Documentation Download Resilience

*For any* set of URLs where some fail to fetch, the Doc_Downloader SHALL successfully download and store all URLs that do not fail, and the count of stored documents SHALL equal the count of successful fetches.

**Validates: Requirements 3.3, 3.6**

### Property 4: Email Threading Correctness

*For any* inbound email, IF the email's `in_reply_to` or `references` field matches an existing message's `email_message_id`, THEN the message SHALL be added to that existing ticket; OTHERWISE a new ticket SHALL be created.

**Validates: Requirements 4.1, 4.3**

### Property 5: Email Data Extraction Completeness

*For any* valid inbound email payload, the server SHALL extract and store: sender email, sender name (if present), subject, content, and email_message_id.

**Validates: Requirements 4.2, 4.4**

### Property 6: Webhook Signature Validation

*For any* POST request to /api/email/inbound, IF the webhook signature is invalid or missing, THEN the server SHALL return 401 status AND SHALL NOT create or modify any tickets or messages.

**Validates: Requirements 4.5, 4.6**

### Property 7: Display Formatting Completeness

*For any* ticket displayed in the inbox list, the output SHALL contain: short_id, subject, status, customer_email, and created_at. *For any* message displayed in a ticket view, the output SHALL contain: role, sender_name, content, and created_at. *For any* search result displayed, the output SHALL contain: file path and content snippet.

**Validates: Requirements 5.2, 5.4, 6.2**

### Property 8: Reply Context Completeness

*For any* ticket being replied to, the context provided to OpenCode SHALL include: all messages in the ticket thread AND the top N documentation search results relevant to the customer's question.

**Validates: Requirements 7.2**

### Property 9: Message Role State Transitions

*For any* draft message, WHEN the email is successfully sent, the message role SHALL transition from "draft" to "agent". *For any* draft message, IF the email send fails, the message role SHALL remain "draft".

**Validates: Requirements 7.4, 7.6, 7.8**

### Property 10: Local Cache Sync Integrity

*For any* pull operation, all tickets returned by the server SHALL be stored in the local cache with matching field values. *For any* push operation, only messages with `synced = false` SHALL be sent to the server.

**Validates: Requirements 8.2, 8.5**

### Property 11: Sync Conflict Preservation

*For any* sync conflict (where local and server versions differ), both versions SHALL be preserved in the local cache AND the user SHALL be notified of the conflict.

**Validates: Requirements 8.8**

### Property 12: Sync Pull Temporal Filtering

*For any* sync pull request with a `since` timestamp, the server SHALL return only tickets where `updated_at > since`.

**Validates: Requirements 9.7**

### Property 13: API Authentication Enforcement

*For any* API endpoint except POST /api/projects and GET /api/docs, IF the request lacks a valid API key in the Authorization header, THEN the server SHALL return 401 Unauthorized.

**Validates: Requirements 9.10, 9.11**

### Property 14: Configuration Persistence Round-Trip

*For any* valid SopranosConfig object, saving it via Config_Manager and then loading it SHALL produce an equivalent object with all fields preserved.

**Validates: Requirements 10.2**

### Property 15: Invalid Config Handling

*For any* config file containing invalid JSON, the Config_Manager SHALL return an error rather than a partial or corrupted config object.

**Validates: Requirements 10.5**

## Error Handling

### CLI Error Handling

| Error Condition | Handling Strategy | User Message |
|----------------|-------------------|--------------|
| No config file exists | Prompt to run init | "No project configured. Run `sopranos init` to get started." |
| Invalid/corrupted config | Suggest re-init | "Config file is corrupted. Run `sopranos init` to reconfigure." |
| Server unreachable | Show connection error | "Cannot connect to server. Check your internet connection." |
| API returns 401 | Suggest re-auth | "Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure." |
| API returns 404 | Show not found | "Ticket not found. It may have been deleted." |
| API returns 5xx | Show server error | "Server error. Please try again later." |
| qmd not installed | Show install instructions | "qmd is not installed. Install it with: npm install -g qmd" |
| No docs indexed | Prompt sync | "No documentation indexed. Run `sopranos docs sync` first." |
| Sitemap fetch fails | Show URL error | "Could not fetch sitemap from {url}. Check the documentation URL." |
| No draft exists | Prompt to create | "No draft found for this ticket. Run `sopranos reply {id} --draft` first." |
| Email send fails | Preserve draft, show error | "Failed to send email: {error}. Draft has been preserved." |

### Server Error Handling

| Error Condition | HTTP Status | Response Body |
|----------------|-------------|---------------|
| Invalid API key | 401 | `{ "error": "unauthorized", "message": "Invalid or missing API key" }` |
| Invalid webhook signature | 401 | `{ "error": "unauthorized", "message": "Invalid webhook signature" }` |
| Project not found | 404 | `{ "error": "not_found", "message": "Project not found" }` |
| Ticket not found | 404 | `{ "error": "not_found", "message": "Ticket not found" }` |
| Invalid request body | 400 | `{ "error": "bad_request", "message": "Validation error", "details": [...] }` |
| Duplicate project slug | 409 | `{ "error": "conflict", "message": "Project with this name already exists" }` |
| Database error | 500 | `{ "error": "internal_error", "message": "An unexpected error occurred" }` |
| Email send failure | 502 | `{ "error": "bad_gateway", "message": "Failed to send email via emailr" }` |

### Sync Conflict Resolution

When a sync conflict is detected (local and server versions of a message differ):

1. **Detection**: Compare `updated_at` timestamps and content hashes
2. **Preservation**: Store both versions in local cache with conflict flag
3. **Notification**: Display conflict to user with both versions
4. **Resolution Options**:
   - `--keep-local`: Use local version, overwrite server
   - `--keep-server`: Use server version, discard local
   - `--keep-both`: Create new message with local content (default)

## Testing Strategy

### Unit Testing

Unit tests focus on specific examples, edge cases, and error conditions:

- **Config Manager**: Test load/save with valid configs, missing files, corrupted JSON
- **API Client**: Test request formatting, response parsing, error handling (with mocked HTTP)
- **Doc Downloader**: Test sitemap parsing, URL extraction, file storage
- **Local Cache**: Test CRUD operations, sync flag management
- **Display Formatters**: Test output formatting for tickets, messages, search results

### Property-Based Testing

Property tests verify universal properties across randomly generated inputs. Use `fast-check` for TypeScript property-based testing.

**Configuration**: Each property test runs minimum 100 iterations.

**Property Test Mapping**:

| Property | Test Description | Tag |
|----------|------------------|-----|
| Property 1 | Generate N projects, verify all IDs and API keys unique | Feature: sopranos-phase1-core-loop, Property 1: Project ID and API Key Uniqueness |
| Property 2 | Generate random valid sitemaps, verify URL count matches | Feature: sopranos-phase1-core-loop, Property 2: Sitemap URL Extraction Completeness |
| Property 3 | Generate URL lists with random failures, verify successful count | Feature: sopranos-phase1-core-loop, Property 3: Documentation Download Resilience |
| Property 4 | Generate emails with/without thread refs, verify correct routing | Feature: sopranos-phase1-core-loop, Property 4: Email Threading Correctness |
| Property 5 | Generate email payloads, verify all fields extracted | Feature: sopranos-phase1-core-loop, Property 5: Email Data Extraction Completeness |
| Property 6 | Generate requests with invalid signatures, verify 401 and no side effects | Feature: sopranos-phase1-core-loop, Property 6: Webhook Signature Validation |
| Property 7 | Generate tickets/messages/results, verify display contains required fields | Feature: sopranos-phase1-core-loop, Property 7: Display Formatting Completeness |
| Property 8 | Generate tickets with messages, verify context includes all | Feature: sopranos-phase1-core-loop, Property 8: Reply Context Completeness |
| Property 9 | Generate draft messages, simulate send success/failure, verify role transitions | Feature: sopranos-phase1-core-loop, Property 9: Message Role State Transitions |
| Property 10 | Generate tickets, pull/push, verify cache integrity | Feature: sopranos-phase1-core-loop, Property 10: Local Cache Sync Integrity |
| Property 11 | Generate conflicting versions, verify both preserved | Feature: sopranos-phase1-core-loop, Property 11: Sync Conflict Preservation |
| Property 12 | Generate tickets with various timestamps, verify temporal filtering | Feature: sopranos-phase1-core-loop, Property 12: Sync Pull Temporal Filtering |
| Property 13 | Generate requests without/with invalid API keys, verify 401 | Feature: sopranos-phase1-core-loop, Property 13: API Authentication Enforcement |
| Property 14 | Generate valid configs, save then load, verify equality | Feature: sopranos-phase1-core-loop, Property 14: Configuration Persistence Round-Trip |
| Property 15 | Generate invalid JSON strings, verify error returned | Feature: sopranos-phase1-core-loop, Property 15: Invalid Config Handling |

### Integration Testing

Integration tests verify end-to-end flows:

1. **Init Flow**: Run init wizard → verify project created → verify config saved → verify docs downloaded
2. **Email Inbound Flow**: POST webhook → verify ticket created → verify message stored
3. **Reply Flow**: Create draft → save to server → send email → verify role transition
4. **Sync Flow**: Create local changes → push → pull on another client → verify consistency

### Test Organization

```
packages/cli/
├── src/
│   └── ...
└── tests/
    ├── unit/
    │   ├── config.test.ts
    │   ├── api.test.ts
    │   ├── docs.test.ts
    │   ├── cache.test.ts
    │   └── formatters.test.ts
    └── property/
        ├── config.property.test.ts
        ├── docs.property.test.ts
        └── formatters.property.test.ts

packages/server/
├── src/
│   └── ...
└── tests/
    ├── unit/
    │   ├── db.test.ts
    │   ├── emailr.test.ts
    │   └── auth.test.ts
    ├── property/
    │   ├── projects.property.test.ts
    │   ├── tickets.property.test.ts
    │   ├── email.property.test.ts
    │   ├── sync.property.test.ts
    │   └── auth.property.test.ts
    └── integration/
        ├── email-flow.test.ts
        └── sync-flow.test.ts
```
