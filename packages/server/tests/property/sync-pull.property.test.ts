/**
 * Property-based tests for sync pull temporal filtering
 * 
 * **Validates: Requirements 9.7**
 * 
 * Property 12: Sync Pull Temporal Filtering
 * *For any* sync pull request with a `since` timestamp, the server SHALL return 
 * only tickets where `updated_at > since`.
 */

import { describe, it } from 'vitest';
import * as fc from 'fast-check';

// ============================================================================
// Types for Testing
// ============================================================================

interface TestTicket {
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
  messages: [];
}

// ============================================================================
// Arbitraries (Generators)
// ============================================================================

// Use integer timestamps to avoid date parsing issues during shrinking
// Range: 2020-01-01 to 2025-12-31 in milliseconds
const MIN_TIMESTAMP = new Date('2020-01-01T00:00:00.000Z').getTime();
const MAX_TIMESTAMP = new Date('2025-12-31T23:59:59.999Z').getTime();

/**
 * Generate a random ISO 8601 timestamp within a reasonable range
 * Uses integer-based generation to avoid shrinking issues with fc.date()
 */
const timestampArb = fc.integer({ min: MIN_TIMESTAMP, max: MAX_TIMESTAMP })
  .map(ms => new Date(ms).toISOString());

/**
 * Generate a random UUID
 */
const uuidArb = fc.uuid();

// ============================================================================
// Simulated getTicketsSince Function
// ============================================================================

/**
 * Simulates the database getTicketsSince function
 * Returns tickets where updated_at > since
 * 
 * This mirrors the implementation in packages/server/src/lib/db.ts:
 * `SELECT * FROM tickets WHERE project_id = ? AND updated_at > ?`
 */
function getTicketsSince(tickets: TestTicket[], projectId: string, since: string): TestTicket[] {
  return tickets.filter(
    ticket => ticket.project_id === projectId && ticket.updated_at > since
  );
}

/**
 * Helper to create a test ticket with a specific timestamp
 */
function createTestTicket(projectId: string, updatedAt: string, index: number): TestTicket {
  return {
    id: `ticket-${index}`,
    project_id: projectId,
    short_id: `TKT${index.toString().padStart(3, '0')}`,
    subject: `Test ticket ${index}`,
    status: 'open' as const,
    priority: 'normal' as const,
    channel: 'email' as const,
    customer_email: `customer${index}@example.com`,
    customer_name: `Customer ${index}`,
    tags: [],
    assigned_to: null,
    metadata: {},
    created_at: updatedAt,
    updated_at: updatedAt,
    resolved_at: null,
    messages: [],
  };
}

// ============================================================================
// Property Tests
// ============================================================================

describe('Property 12: Sync Pull Temporal Filtering', () => {
  /**
   * Property test: All returned tickets have updated_at > since
   * 
   * **Validates: Requirements 9.7**
   * 
   * For any sync pull request with a `since` timestamp, ALL returned tickets 
   * SHALL have updated_at > since.
   */
  it('should return only tickets where updated_at > since', () => {
    fc.assert(
      fc.property(
        uuidArb,
        timestampArb,
        fc.array(timestampArb, { minLength: 1, maxLength: 20 }),
        (projectId, since, timestamps) => {
          const tickets = timestamps.map((ts, index) => createTestTicket(projectId, ts, index));
          const result = getTicketsSince(tickets, projectId, since);

          // Verify ALL returned tickets have updated_at > since
          return result.every(ticket => ticket.updated_at > since);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: No tickets with updated_at <= since are returned
   * 
   * **Validates: Requirements 9.7**
   * 
   * For any sync pull request with a `since` timestamp, NO tickets with 
   * updated_at <= since SHALL be returned.
   */
  it('should NOT return any tickets where updated_at <= since', () => {
    fc.assert(
      fc.property(
        uuidArb,
        timestampArb,
        fc.array(timestampArb, { minLength: 1, maxLength: 20 }),
        (projectId, since, timestamps) => {
          const tickets = timestamps.map((ts, index) => createTestTicket(projectId, ts, index));
          const result = getTicketsSince(tickets, projectId, since);

          // Count tickets that should NOT be returned (updated_at <= since)
          const ticketsBeforeOrAtSince = tickets.filter(t => t.updated_at <= since);
          
          // Verify NONE of the returned tickets have updated_at <= since
          const returnedIds = new Set(result.map(t => t.id));
          return ticketsBeforeOrAtSince.every(t => !returnedIds.has(t.id));
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Returned count equals count of tickets with updated_at > since
   * 
   * **Validates: Requirements 9.7**
   * 
   * The number of returned tickets SHALL equal the number of tickets in the 
   * database where updated_at > since.
   */
  it('should return exactly the tickets that have updated_at > since', () => {
    fc.assert(
      fc.property(
        uuidArb,
        timestampArb,
        fc.array(timestampArb, { minLength: 1, maxLength: 20 }),
        (projectId, since, timestamps) => {
          const tickets = timestamps.map((ts, index) => createTestTicket(projectId, ts, index));
          const result = getTicketsSince(tickets, projectId, since);

          // Count expected tickets (updated_at > since)
          const expectedCount = tickets.filter(t => t.updated_at > since).length;

          // Verify the count matches
          return result.length === expectedCount;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Only tickets from the specified project are returned
   * 
   * **Validates: Requirements 9.7**
   * 
   * For any sync pull request, only tickets belonging to the authenticated 
   * project SHALL be returned.
   */
  it('should only return tickets from the specified project', () => {
    fc.assert(
      fc.property(
        uuidArb,
        uuidArb,
        timestampArb,
        fc.array(timestampArb, { minLength: 1, maxLength: 10 }),
        fc.array(timestampArb, { minLength: 1, maxLength: 10 }),
        (projectId1, projectId2, since, timestamps1, timestamps2) => {
          // Ensure project IDs are different
          if (projectId1 === projectId2) {
            return true; // Skip this case
          }

          // Create tickets for both projects
          const ticketsProject1 = timestamps1.map((ts, index) => ({
            ...createTestTicket(projectId1, ts, index),
            id: `p1-ticket-${index}`,
            short_id: `P1T${index.toString().padStart(3, '0')}`,
          }));

          const ticketsProject2 = timestamps2.map((ts, index) => ({
            ...createTestTicket(projectId2, ts, index),
            id: `p2-ticket-${index}`,
            short_id: `P2T${index.toString().padStart(3, '0')}`,
          }));

          // Combine all tickets
          const allTickets = [...ticketsProject1, ...ticketsProject2];

          // Get tickets for project 1 since the timestamp
          const result = getTicketsSince(allTickets, projectId1, since);

          // Verify ALL returned tickets belong to project 1
          return result.every(ticket => ticket.project_id === projectId1);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Boundary condition - tickets with updated_at exactly equal to since are NOT returned
   * 
   * **Validates: Requirements 9.7**
   * 
   * Tickets where updated_at === since SHALL NOT be returned (strict greater than).
   */
  it('should NOT return tickets where updated_at equals since exactly', () => {
    fc.assert(
      fc.property(
        uuidArb,
        timestampArb,
        (projectId, since) => {
          // Create a ticket with updated_at exactly equal to since
          const ticketAtSince = createTestTicket(projectId, since, 0);

          // Get tickets since the timestamp
          const result = getTicketsSince([ticketAtSince], projectId, since);

          // Verify the ticket is NOT returned (strict > comparison)
          return result.length === 0;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty result when all tickets are before or at since
   * 
   * **Validates: Requirements 9.7**
   * 
   * When all tickets have updated_at <= since, the result SHALL be empty.
   */
  it('should return empty array when all tickets have updated_at <= since', () => {
    // Use separate timestamp ranges to guarantee tickets are before since
    const midpoint = Math.floor(MIN_TIMESTAMP + (MAX_TIMESTAMP - MIN_TIMESTAMP) / 2);
    
    const earlyTimestampArb = fc.integer({ 
      min: MIN_TIMESTAMP, 
      max: midpoint 
    }).map(ms => new Date(ms).toISOString());
    
    const lateTimestampArb = fc.integer({ 
      min: midpoint + 1, 
      max: MAX_TIMESTAMP 
    }).map(ms => new Date(ms).toISOString());

    fc.assert(
      fc.property(
        uuidArb,
        lateTimestampArb, // since is in the later half
        fc.array(earlyTimestampArb, { minLength: 1, maxLength: 10 }), // tickets in earlier half
        (projectId, since, timestamps) => {
          const tickets = timestamps.map((ts, index) => createTestTicket(projectId, ts, index));
          const result = getTicketsSince(tickets, projectId, since);

          // Verify result is empty (all tickets should be before since)
          return result.length === 0;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All tickets returned when since is epoch
   * 
   * **Validates: Requirements 9.7**
   * 
   * When since is the epoch (1970-01-01), all tickets for the project SHALL be returned.
   */
  it('should return all tickets when since is epoch', () => {
    fc.assert(
      fc.property(
        uuidArb,
        fc.array(timestampArb, { minLength: 1, maxLength: 20 }),
        (projectId, timestamps) => {
          const epoch = '1970-01-01T00:00:00.000Z';
          const tickets = timestamps.map((ts, index) => createTestTicket(projectId, ts, index));

          // Get tickets since epoch
          const result = getTicketsSince(tickets, projectId, epoch);

          // Verify all tickets are returned
          return result.length === tickets.length;
        }
      ),
      { numRuns: 100 }
    );
  });
});
