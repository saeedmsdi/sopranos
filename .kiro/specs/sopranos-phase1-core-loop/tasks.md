# Implementation Plan: Sopranos Phase 1 - Core Loop

## Overview

This plan implements the Sopranos CLI-first customer support infrastructure. Tasks are organized to build incrementally: monorepo setup → server foundation → CLI foundation → feature commands. Each task builds on previous work with no orphaned code.

## Tasks

- [x] 1. Project Bootstrap - Monorepo Setup
  - [x] 1.1 Initialize Turborepo monorepo with npm workspaces
    - Create root package.json with workspaces: ["packages/*"]
    - Create turbo.json with build/dev/test pipelines
    - Create packages/cli and packages/server directories
    - _Requirements: 1.1, 1.5_

  - [x] 1.2 Set up CLI package with TypeScript and Commander.js
    - Create packages/cli/package.json with dependencies: commander, @clack/prompts, better-sqlite3
    - Create packages/cli/tsconfig.json
    - Create packages/cli/src/index.ts entry point with Commander program
    - _Requirements: 1.2_

  - [x] 1.3 Set up Server package with Hono and Cloudflare Workers
    - Create packages/server/package.json with dependencies: hono, @hono/zod-openapi, zod
    - Create packages/server/tsconfig.json
    - Create packages/server/wrangler.toml with D1, R2, KV bindings
    - Create packages/server/src/index.ts with Hono app skeleton
    - _Requirements: 1.3_

  - [x] 1.4 Create D1 database schema
    - Create packages/server/schema.sql with projects, tickets, messages, doc_sources tables
    - Add indexes for api_key, project_id, ticket_id, email_message_id
    - _Requirements: 1.4_

- [x] 2. Server Foundation - Core Infrastructure
  - [x] 2.1 Implement database layer
    - Create packages/server/src/lib/db.ts with DatabaseClient
    - Implement createProject, getProjectByApiKey, getProjectBySlug
    - Implement createTicket, getTicket, listTickets, updateTicket
    - Implement createMessage, getMessageByEmailId, updateMessage
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6_

  - [x] 2.2 Write property test for project ID/API key uniqueness
    - **Property 1: Project ID and API Key Uniqueness**
    - **Validates: Requirements 2.4**

  - [x] 2.3 Implement authentication middleware
    - Create packages/server/src/middleware/auth.ts
    - Extract API key from Authorization header (Bearer token)
    - Look up project by API key, attach to context
    - Return 401 for invalid/missing keys
    - _Requirements: 9.10, 9.11_

  - [x] 2.4 Write property test for API authentication enforcement
    - **Property 13: API Authentication Enforcement**
    - **Validates: Requirements 9.10, 9.11**

  - [x] 2.5 Implement Hono OpenAPI routes structure
    - Create packages/server/src/routes/projects.ts with POST /api/projects
    - Create packages/server/src/routes/tickets.ts with GET/POST endpoints
    - Create packages/server/src/routes/sync.ts with pull/push endpoints
    - Set up OpenAPI documentation at GET /api/docs
    - _Requirements: 9.1, 9.9_

- [x] 3. Checkpoint - Server Foundation
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. CLI Foundation - Config and API Client
  - [x] 4.1 Implement Config Manager
    - Create packages/cli/src/lib/config.ts
    - Implement load() to read ~/.sopranos/config.json
    - Implement save() to write config with 0600 permissions
    - Implement ensureConfigDir() to create ~/.sopranos/
    - Handle missing file, corrupted JSON errors
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x] 4.2 Write property test for config round-trip
    - **Property 14: Configuration Persistence Round-Trip**
    - **Validates: Requirements 10.2**

  - [x] 4.3 Write property test for invalid config handling
    - **Property 15: Invalid Config Handling**
    - **Validates: Requirements 10.5**

  - [x] 4.4 Implement API Client
    - Create packages/cli/src/lib/api.ts
    - Implement createProject(), listTickets(), getTicket()
    - Implement createMessage(), pull(), push(), sendEmail()
    - Handle HTTP errors, parse JSON responses
    - _Requirements: 9.2, 9.3, 9.4, 9.6, 9.7, 9.8_

- [x] 5. CLI Commands - Init and Docs
  - [x] 5.1 Implement sopranos init command
    - Create packages/cli/src/commands/init.ts
    - Use @clack/prompts for interactive wizard
    - Prompt for project name, docs URL, support email
    - Call API to create project, save config
    - Trigger doc download and indexing
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6, 2.7, 2.8_

  - [x] 5.2 Implement Doc Downloader
    - Create packages/cli/src/lib/docs.ts
    - Implement fetchSitemap() to GET sitemap.xml and parse URLs
    - Implement downloadPage() to fetch page content
    - Implement downloadAll() with parallel fetching and error handling
    - Store docs in ~/.sopranos/docs/<project-slug>/
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.6, 3.7_

  - [x] 5.3 Write property test for sitemap URL extraction
    - **Property 2: Sitemap URL Extraction Completeness**
    - **Validates: Requirements 3.2**

  - [x] 5.4 Write property test for download resilience
    - **Property 3: Documentation Download Resilience**
    - **Validates: Requirements 3.3, 3.6**

  - [x] 5.5 Implement QMD integration
    - Create packages/cli/src/lib/qmd.ts
    - Implement isInstalled() to check qmd availability
    - Implement index() to run qmd index on docs directory
    - Implement search() to run qmd search and parse results
    - _Requirements: 3.5, 6.1, 6.3, 6.4_

  - [x] 5.6 Implement sopranos docs sync command
    - Create packages/cli/src/commands/docs.ts
    - Re-download all docs from sitemap
    - Re-index with qmd
    - _Requirements: 3.8_

- [x] 6. Checkpoint - Init and Docs
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Server - Email Integration
  - [x] 7.1 Implement emailr client
    - Create packages/server/src/lib/emailr.ts
    - Implement validateWebhook() for signature verification
    - Implement parseInboundEmail() to extract fields
    - Implement sendEmail() to call emailr.dev API
    - _Requirements: 4.5, 4.6_

  - [x] 7.2 Write property test for webhook signature validation
    - **Property 6: Webhook Signature Validation**
    - **Validates: Requirements 4.5, 4.6**

  - [x] 7.3 Implement email inbound webhook route
    - Create packages/server/src/routes/email.ts
    - POST /api/email/inbound handler
    - Validate webhook signature
    - Parse email, find or create ticket
    - Create message with extracted data
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [x] 7.4 Write property test for email threading
    - **Property 4: Email Threading Correctness**
    - **Validates: Requirements 4.1, 4.3**

  - [x] 7.5 Write property test for email data extraction
    - **Property 5: Email Data Extraction Completeness**
    - **Validates: Requirements 4.2, 4.4**

- [x] 8. CLI Commands - Inbox and Search
  - [x] 8.1 Implement display formatters
    - Create packages/cli/src/lib/formatters.ts
    - Implement formatTicketList() with short_id, subject, status, email, date
    - Implement formatTicketThread() with messages showing role, sender, content, time
    - Implement formatSearchResults() with file path and snippet
    - _Requirements: 5.2, 5.4, 6.2_

  - [x] 8.2 Write property test for display formatting
    - **Property 7: Display Formatting Completeness**
    - **Validates: Requirements 5.2, 5.4, 6.2**

  - [x] 8.3 Implement sopranos inbox command
    - Create packages/cli/src/commands/inbox.ts
    - `sopranos inbox` - list tickets from server
    - `sopranos inbox <id>` - show ticket thread
    - Handle empty inbox, API errors
    - _Requirements: 5.1, 5.3, 5.5, 5.6_

  - [x] 8.4 Implement sopranos search command
    - Create packages/cli/src/commands/search.ts
    - Call qmd search with query
    - Display formatted results
    - Handle qmd not installed, no docs indexed
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [x] 9. CLI Commands - Reply and Send
  - [x] 9.1 Implement reply context builder
    - Create packages/cli/src/lib/context.ts
    - Build context with full ticket thread
    - Include top doc search results for customer question
    - Format for OpenCode consumption
    - _Requirements: 7.2_

  - [x] 9.2 Write property test for reply context completeness
    - **Property 8: Reply Context Completeness**
    - **Validates: Requirements 7.2**

  - [x] 9.3 Implement sopranos reply command
    - Create packages/cli/src/commands/reply.ts
    - `sopranos reply <id>` - open OpenCode with context
    - `sopranos reply <id> --draft` - save draft to server
    - Handle missing ticket, API errors
    - _Requirements: 7.1, 7.3, 7.4_

  - [x] 9.4 Implement sopranos send command
    - Create packages/cli/src/commands/send.ts
    - Fetch latest draft for ticket
    - Call server to send via emailr
    - Handle no draft exists, send failures
    - _Requirements: 7.5, 7.6, 7.7, 7.8_

  - [x] 9.5 Write property test for message role transitions
    - **Property 9: Message Role State Transitions**
    - **Validates: Requirements 7.4, 7.6, 7.8**

- [x] 10. Checkpoint - Reply and Send
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. CLI Commands - Pull/Push Sync
  - [x] 11.1 Implement Local Cache
    - Create packages/cli/src/lib/cache.ts
    - Initialize SQLite at ~/.sopranos/local.db
    - Implement getTickets(), getTicket(), upsertTickets()
    - Implement addLocalMessage(), getPendingMessages(), markMessageSynced()
    - Track sync timestamps
    - _Requirements: 8.2, 8.3_

  - [x] 11.2 Write property test for local cache sync integrity
    - **Property 10: Local Cache Sync Integrity**
    - **Validates: Requirements 8.2, 8.5**

  - [x] 11.3 Implement server sync endpoints
    - Update packages/server/src/routes/sync.ts
    - POST /api/sync/pull - return tickets since timestamp
    - POST /api/sync/push - accept bulk message updates, detect conflicts
    - _Requirements: 9.7, 9.8_

  - [x] 11.4 Write property test for sync pull temporal filtering
    - **Property 12: Sync Pull Temporal Filtering**
    - **Validates: Requirements 9.7**

  - [x] 11.5 Implement sopranos pull command
    - Create packages/cli/src/commands/pull.ts
    - Fetch tickets since last sync
    - Store in local cache
    - Display summary of new/updated tickets
    - _Requirements: 8.1, 8.2, 8.6_

  - [x] 11.6 Implement sopranos push command
    - Create packages/cli/src/commands/push.ts
    - Get pending local messages
    - Push to server
    - Handle conflicts, display summary
    - _Requirements: 8.4, 8.5, 8.7, 8.8_

  - [x] 11.7 Write property test for sync conflict preservation
    - **Property 11: Sync Conflict Preservation**
    - **Validates: Requirements 8.8**

- [x] 12. Final Integration and Wiring
  - [x] 12.1 Wire all CLI commands to main entry point
    - Update packages/cli/src/index.ts
    - Register all commands: init, inbox, search, reply, send, pull, push, docs
    - Add global --config flag for custom config path
    - Add --version and --help

  - [x] 12.2 Wire all server routes to main app
    - Update packages/server/src/index.ts
    - Mount all route handlers
    - Apply auth middleware to protected routes
    - Configure CORS for CLI access

  - [x] 12.3 Create default OpenCode skill
    - Create packages/cli/src/skills/default.md
    - Include instructions for drafting support replies
    - Reference doc search integration

- [x] 13. Final Checkpoint
  - Ensure all tests pass, ask the user if questions arise.
  - Verify `npm run dev` starts both packages
  - Verify `npm run build` produces CLI binary and Worker bundle

## Notes

- Tasks marked with `*` are optional property-based tests and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests use fast-check library for TypeScript
- Unit tests should cover edge cases and error conditions not covered by properties
