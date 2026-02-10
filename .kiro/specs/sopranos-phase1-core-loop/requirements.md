# Requirements Document

## Introduction

Sopranos Phase 1 implements the core loop for a CLI-first customer support infrastructure tool. This phase establishes the foundational workflow: `sopranos init` → receive email → search docs → draft reply → send reply. The system uses a monorepo architecture with a Node.js CLI and Cloudflare Workers backend, integrating emailr.dev for email handling and qmd for local RAG-based documentation search.

## Glossary

- **CLI**: The command-line interface application built with Node.js, TypeScript, and Commander.js
- **Server**: The Cloudflare Workers backend using Hono framework with Hono OpenAPI, D1 (SQLite), R2 (storage), and KV
- **Project**: A Sopranos instance representing a single customer support configuration
- **Ticket**: A customer support conversation thread containing messages
- **Message**: An individual communication within a ticket thread
- **Doc_Source**: A documentation source (e.g., Mintlify docs) associated with a project
- **qmd**: Local CLI tool for RAG-based documentation indexing and search
- **emailr**: Email service (emailr.dev) for sending and receiving support emails
- **OpenCode**: AI tool bundled with default skill for drafting replies
- **Config_Manager**: Component responsible for reading/writing ~/.sopranos/config.json
- **API_Client**: Component that communicates with the Sopranos server
- **Doc_Downloader**: Component that fetches and stores documentation from Mintlify sitemaps
- **Local_Cache**: SQLite database at ~/.sopranos/local.db for offline ticket storage

## Requirements

### Requirement 1: Project Bootstrap

**User Story:** As a developer, I want to set up the Sopranos monorepo with proper tooling, so that I can develop the CLI and server packages efficiently.

#### Acceptance Criteria

1. THE Bootstrap_Process SHALL create a Turborepo monorepo with npm workspaces containing packages/cli and packages/server directories
2. THE CLI_Package SHALL be configured with TypeScript and Commander.js as dependencies
3. THE Server_Package SHALL be configured as a Cloudflare Worker using Hono and Hono OpenAPI with D1, R2, and KV bindings
4. WHEN the server is deployed, THE D1_Database SHALL contain the projects, tickets, messages, and doc_sources tables with the specified schema
5. THE Monorepo SHALL support running `npm run dev` from the root to start both packages in development mode

### Requirement 2: Project Initialization (sopranos init)

**User Story:** As a support team lead, I want to initialize a new Sopranos project interactively, so that I can quickly set up customer support for my product.

#### Acceptance Criteria

1. WHEN a user runs `sopranos init`, THE CLI SHALL launch an interactive wizard using @clack/prompts
2. THE Init_Wizard SHALL prompt for project name, documentation URL, and support email address
3. WHEN the wizard completes, THE CLI SHALL call POST /api/projects on the server to create the project
4. WHEN the server creates a project, THE Server SHALL generate a unique project ID and API key and return them to the CLI
5. WHEN the project is created successfully, THE Config_Manager SHALL save the configuration to ~/.sopranos/config.json
6. WHEN the configuration is saved, THE Doc_Downloader SHALL automatically download documentation from the provided URL
7. WHEN documentation is downloaded, THE CLI SHALL index the docs using qmd
8. IF the server returns an error during project creation, THEN THE CLI SHALL display a descriptive error message and exit with a non-zero code

### Requirement 3: Mintlify Documentation Downloader

**User Story:** As a support agent, I want my product documentation automatically downloaded and indexed, so that I can search it locally when drafting replies.

#### Acceptance Criteria

1. WHEN downloading docs, THE Doc_Downloader SHALL fetch sitemap.xml from the documentation URL
2. WHEN the sitemap is fetched, THE Doc_Downloader SHALL parse all page URLs from the sitemap XML
3. FOR EACH page URL in the sitemap, THE Doc_Downloader SHALL fetch the page content
4. THE Doc_Downloader SHALL store downloaded documentation in ~/.sopranos/docs/<project-slug>/ directory
5. WHEN all pages are downloaded, THE CLI SHALL invoke qmd to index the documentation directory
6. IF a sitemap URL fails to fetch, THEN THE Doc_Downloader SHALL log a warning and continue with remaining URLs
7. IF the sitemap.xml cannot be fetched, THEN THE Doc_Downloader SHALL return an error indicating the docs URL may be invalid
8. WHEN `sopranos docs sync` is run, THE Doc_Downloader SHALL re-download and re-index all documentation

### Requirement 4: Email Integration

**User Story:** As a support team, I want to receive customer emails as tickets and send replies via email, so that I can manage support through my existing email workflow.

#### Acceptance Criteria

1. WHEN the server receives a POST to /api/email/inbound from emailr.dev, THE Server SHALL create a new ticket if no matching thread exists
2. WHEN creating a ticket from an inbound email, THE Server SHALL extract subject, customer email, customer name, and message content
3. WHEN an inbound email matches an existing ticket thread (via email message ID or subject), THE Server SHALL add the message to that ticket
4. WHEN a ticket is created or updated, THE Server SHALL store the email_message_id for threading
5. THE Server SHALL validate the emailr.dev webhook signature before processing inbound emails
6. IF webhook validation fails, THEN THE Server SHALL return a 401 status and not process the email

### Requirement 5: Ticket Management (CLI)

**User Story:** As a support agent, I want to view and manage support tickets from the command line, so that I can work efficiently without leaving my terminal.

#### Acceptance Criteria

1. WHEN a user runs `sopranos inbox`, THE CLI SHALL fetch and display a list of tickets from the server
2. THE Inbox_List SHALL display ticket short_id, subject, status, customer email, and created date for each ticket
3. WHEN a user runs `sopranos inbox <id>`, THE CLI SHALL fetch and display the full ticket thread with all messages
4. THE Ticket_View SHALL display each message with role, sender name, content, and timestamp
5. IF the API request fails, THEN THE CLI SHALL display an error message with the failure reason
6. IF no tickets exist, THEN THE CLI SHALL display a message indicating the inbox is empty

### Requirement 6: Local Documentation Search

**User Story:** As a support agent, I want to search my product documentation locally, so that I can quickly find relevant information when helping customers.

#### Acceptance Criteria

1. WHEN a user runs `sopranos search "query"`, THE CLI SHALL invoke qmd with the query against the local docs index
2. THE Search_Results SHALL display relevant documentation snippets with source file paths
3. IF qmd is not installed, THEN THE CLI SHALL display an error message with installation instructions
4. IF no docs are indexed, THEN THE CLI SHALL prompt the user to run `sopranos docs sync` first

### Requirement 7: Reply Drafting and Sending

**User Story:** As a support agent, I want to draft AI-assisted replies and send them to customers, so that I can respond quickly with accurate information.

#### Acceptance Criteria

1. WHEN a user runs `sopranos reply <id>`, THE CLI SHALL open OpenCode with the ticket context and relevant doc search results
2. THE Reply_Context SHALL include the full ticket thread and top documentation matches for the customer's question
3. WHEN a user runs `sopranos reply <id> --draft`, THE CLI SHALL save the generated draft to the server without sending
4. WHEN a draft is saved, THE Server SHALL store it as a message with role "draft" on the ticket
5. WHEN a user runs `sopranos send <id>`, THE CLI SHALL send the latest draft via emailr.dev
6. WHEN sending an email, THE Server SHALL update the draft message role to "agent" and record the sent timestamp
7. IF no draft exists for the ticket, THEN THE CLI SHALL display an error prompting the user to create a draft first
8. IF the email send fails, THEN THE CLI SHALL display the error and the draft SHALL remain unsent

### Requirement 8: Offline Sync (Pull/Push)

**User Story:** As a support agent, I want to work offline and sync my changes later, so that I can handle support from anywhere regardless of connectivity.

#### Acceptance Criteria

1. WHEN a user runs `sopranos pull`, THE CLI SHALL fetch new and updated tickets from the server
2. THE Pull_Operation SHALL store fetched tickets in the local SQLite cache at ~/.sopranos/local.db
3. THE Local_Cache SHALL mirror the server schema for tickets and messages tables
4. WHEN a user runs `sopranos push`, THE CLI SHALL upload local drafts and replies to the server
5. THE Push_Operation SHALL only push messages that have been created or modified locally since last sync
6. WHEN pull completes, THE CLI SHALL display a summary of new and updated tickets
7. WHEN push completes, THE CLI SHALL display a summary of synced drafts and replies
8. IF a sync conflict occurs, THEN THE CLI SHALL preserve both versions and notify the user

### Requirement 9: Server API

**User Story:** As the CLI application, I need a reliable server API, so that I can manage projects, tickets, and messages.

#### Acceptance Criteria

1. THE Server SHALL be built using Hono framework with Hono OpenAPI for automatic API documentation
2. THE Server SHALL expose POST /api/projects to create new projects with name, docs_url, and support_email
3. THE Server SHALL expose GET /api/tickets to list tickets for the authenticated project
4. THE Server SHALL expose GET /api/tickets/:id to retrieve a ticket with all its messages
5. THE Server SHALL expose POST /api/tickets to create tickets (used by email webhook)
6. THE Server SHALL expose POST /api/tickets/:id/messages to add messages to a ticket
7. THE Server SHALL expose POST /api/sync/pull to return tickets updated since a given timestamp
8. THE Server SHALL expose POST /api/sync/push to accept bulk draft/message updates
9. THE Server SHALL expose GET /api/docs at the root to serve OpenAPI documentation
10. ALL API endpoints except POST /api/projects and GET /api/docs SHALL require API key authentication via Authorization header
11. IF authentication fails, THEN THE Server SHALL return 401 Unauthorized with an error message

### Requirement 10: Configuration Management

**User Story:** As a CLI user, I want my configuration persisted securely, so that I don't have to re-enter credentials on every command.

#### Acceptance Criteria

1. THE Config_Manager SHALL read configuration from ~/.sopranos/config.json
2. THE Config_Manager SHALL write configuration with project_id, api_key, server_url, and docs settings
3. WHEN no configuration exists, THE CLI SHALL prompt the user to run `sopranos init`
4. THE Config_File SHALL store the API key with appropriate file permissions (readable only by owner)
5. IF the config file is corrupted or invalid JSON, THEN THE Config_Manager SHALL display an error and suggest re-running init
