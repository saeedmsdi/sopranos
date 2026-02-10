import { describe, it, expect } from "vitest";
import { generateId, generateApiKey, generateSlug, generateShortId, D1DatabaseClient } from "../../src/lib/db";

describe("ID Generation Utilities", () => {
  describe("generateId", () => {
    it("should generate a valid UUID v4 format", () => {
      const id = generateId();
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      expect(id).toMatch(uuidRegex);
    });

    it("should generate unique IDs", () => {
      const ids = new Set<string>();
      for (let i = 0; i < 100; i++) {
        ids.add(generateId());
      }
      expect(ids.size).toBe(100);
    });
  });

  describe("generateApiKey", () => {
    it("should generate an API key with sk_ prefix", () => {
      const apiKey = generateApiKey();
      expect(apiKey).toMatch(/^sk_[0-9a-f]{32}$/);
    });

    it("should generate unique API keys", () => {
      const keys = new Set<string>();
      for (let i = 0; i < 100; i++) {
        keys.add(generateApiKey());
      }
      expect(keys.size).toBe(100);
    });
  });

  describe("generateSlug", () => {
    it("should convert name to lowercase slug", () => {
      const slug = generateSlug("My Project");
      expect(slug).toMatch(/^my-project-[a-z0-9]{6}$/);
    });

    it("should handle empty string", () => {
      const slug = generateSlug("");
      expect(slug).toMatch(/^[a-z0-9]{6}$/);
    });
  });

  describe("generateShortId", () => {
    it("should generate a 6-character alphanumeric ID", () => {
      const shortId = generateShortId();
      expect(shortId).toMatch(/^[A-Z0-9]{6}$/);
    });
  });
});

describe("D1DatabaseClient", () => {
  const createSimpleMock = () => ({
    prepare: () => ({
      bind: () => ({
        run: async () => ({ success: true }),
        first: async () => null,
        all: async () => ({ results: [] }),
      }),
    }),
  }) as unknown as D1Database;

  describe("constructor", () => {
    it("should create a client instance", () => {
      const client = new D1DatabaseClient(createSimpleMock());
      expect(client).toBeInstanceOf(D1DatabaseClient);
    });
  });

  describe("createProject", () => {
    it("should return a project with all required fields", async () => {
      const client = new D1DatabaseClient(createSimpleMock());
      const project = await client.createProject({
        name: "Test Project",
        docs_url: "https://docs.example.com",
        support_email: "support@example.com",
      });

      expect(project.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(project.api_key).toMatch(/^sk_[0-9a-f]{32}$/);
      expect(project.name).toBe("Test Project");
      expect(project.slug).toMatch(/^test-project-[a-z0-9]{6}$/);
      expect(project.docs_url).toBe("https://docs.example.com");
      expect(project.support_email).toBe("support@example.com");
      expect(project.docs_type).toBe("mintlify");
    });
  });

  describe("createTicket", () => {
    it("should return a ticket with all required fields", async () => {
      const client = new D1DatabaseClient(createSimpleMock());
      const ticket = await client.createTicket({
        project_id: "test-project-id",
        subject: "Test Ticket",
        customer_email: "customer@example.com",
        customer_name: "John Doe",
      });

      expect(ticket.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(ticket.short_id).toMatch(/^[A-Z0-9]{6}$/);
      expect(ticket.project_id).toBe("test-project-id");
      expect(ticket.subject).toBe("Test Ticket");
      expect(ticket.status).toBe("open");
      expect(ticket.priority).toBe("normal");
    });
  });

  describe("createMessage", () => {
    it("should return a message with all required fields", async () => {
      const client = new D1DatabaseClient(createSimpleMock());
      const message = await client.createMessage({
        ticket_id: "test-ticket-id",
        role: "customer",
        content: "Hello, I need help!",
        sender_email: "customer@example.com",
        sender_name: "Customer",
      });

      expect(message.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(message.ticket_id).toBe("test-ticket-id");
      expect(message.role).toBe("customer");
      expect(message.content).toBe("Hello, I need help!");
    });
  });

  describe("getProjectByApiKey", () => {
    it("should return null for non-existent API key", async () => {
      const client = new D1DatabaseClient(createSimpleMock());
      const result = await client.getProjectByApiKey("sk_nonexistent");
      expect(result).toBeNull();
    });
  });

  describe("listTickets", () => {
    it("should return empty array when no tickets exist", async () => {
      const client = new D1DatabaseClient(createSimpleMock());
      const tickets = await client.listTickets("test-project-id");
      expect(tickets).toEqual([]);
    });
  });
});
