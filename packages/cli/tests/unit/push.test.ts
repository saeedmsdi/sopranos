/**
 * Sopranos CLI - Push Command Unit Tests
 * Tests for the sopranos push command
 *
 * Requirements:
 * - 8.4: WHEN a user runs `sopranos push`, THE CLI SHALL send all unsynced local messages to the server
 * - 8.5: THE Push_Operation SHALL only send messages where synced = false
 * - 8.7: AFTER a successful push, THE CLI SHALL mark pushed messages as synced
 * - 8.8: IF a sync conflict occurs, THE CLI SHALL preserve both versions and notify the user
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPushCommand } from '../../src/commands/push.js';

// Mock dependencies
vi.mock('../../src/lib/config.js', () => ({
  ConfigManager: vi.fn(),
  ConfigNotFoundError: class ConfigNotFoundError extends Error {
    constructor() {
      super('Config not found');
      this.name = 'ConfigNotFoundError';
    }
  },
  ConfigCorruptedError: class ConfigCorruptedError extends Error {
    constructor() {
      super('Config corrupted');
      this.name = 'ConfigCorruptedError';
    }
  },
}));

vi.mock('../../src/lib/api.js', () => ({
  APIClient: vi.fn(),
  APIError: class APIError extends Error {
    statusCode: number;
    errorCode: string;
    constructor(message: string, statusCode: number, errorCode: string) {
      super(message);
      this.name = 'APIError';
      this.statusCode = statusCode;
      this.errorCode = errorCode;
    }
  },
  AuthenticationError: class AuthenticationError extends Error {
    constructor(message = 'Auth failed') {
      super(message);
      this.name = 'AuthenticationError';
    }
  },
  NetworkError: class NetworkError extends Error {
    constructor(message = 'Network error') {
      super(message);
      this.name = 'NetworkError';
    }
  },
}));

vi.mock('../../src/lib/cache.js', () => ({
  LocalCache: vi.fn(),
}));

describe('Push Command', () => {
  let mockConsoleLog: ReturnType<typeof vi.spyOn>;
  let mockConsoleError: ReturnType<typeof vi.spyOn>;
  let mockProcessExit: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockConsoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockConsoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockProcessExit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    mockConsoleLog.mockRestore();
    mockConsoleError.mockRestore();
    mockProcessExit.mockRestore();
  });

  describe('Command Structure', () => {
    it('should create a command named "push"', () => {
      const command = createPushCommand();
      expect(command.name()).toBe('push');
    });

    it('should have a description', () => {
      const command = createPushCommand();
      expect(command.description()).toContain('Push local');
    });
  });

  describe('Push Logic', () => {
    it('should get pending messages from cache and push to server', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPendingMessages = [
        {
          id: 'msg-1',
          local_id: 'local-1',
          ticket_id: 'ticket-1',
          role: 'draft',
          content: 'Test message',
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: '2024-01-01T00:00:00.000Z',
          synced: false,
        },
      ];

      const mockPushResponse = {
        synced_count: 1,
        conflicts: [],
      };

      // Setup mocks
      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      const mockMarkMessageSynced = vi.fn().mockResolvedValue(undefined);
      const mockCacheInstance = {
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue(mockPendingMessages),
        markMessageSynced: mockMarkMessageSynced,
        close: vi.fn(),
      };
      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => mockCacheInstance);

      const mockPush = vi.fn().mockResolvedValue(mockPushResponse);
      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: mockPush,
      }));

      const command = createPushCommand();
      await command.parseAsync(['node', 'test']);

      // Verify push was called with pending messages
      expect(mockPush).toHaveBeenCalledWith({
        messages: expect.arrayContaining([
          expect.objectContaining({
            id: 'msg-1',
            ticket_id: 'ticket-1',
            role: 'draft',
            content: 'Test message',
          }),
        ]),
      });

      // Verify message was marked as synced
      expect(mockMarkMessageSynced).toHaveBeenCalledWith('msg-1');
    });

    it('should display "nothing to push" when no pending messages', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue([]),
        close: vi.fn(),
      }));

      const command = createPushCommand();
      await command.parseAsync(['node', 'test']);

      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('Nothing to push')
      );
    });

    it('should not mark conflicting messages as synced', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPendingMessages = [
        {
          id: 'msg-1',
          local_id: 'local-1',
          ticket_id: 'ticket-1',
          role: 'draft',
          content: 'Local version',
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: '2024-01-01T00:00:00.000Z',
          synced: false,
        },
        {
          id: 'msg-2',
          local_id: 'local-2',
          ticket_id: 'ticket-1',
          role: 'draft',
          content: 'Another message',
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: '2024-01-01T00:00:00.000Z',
          synced: false,
        },
      ];

      const mockPushResponse = {
        synced_count: 1,
        conflicts: [
          {
            message_id: 'msg-1',
            local_version: {
              id: 'msg-1',
              ticket_id: 'ticket-1',
              role: 'draft',
              content: 'Local version',
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: '2024-01-01T00:00:00.000Z',
            },
            server_version: {
              id: 'msg-1',
              ticket_id: 'ticket-1',
              role: 'draft',
              content: 'Server version',
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: '2024-01-01T00:00:00.000Z',
            },
            resolution: 'keep_both',
          },
        ],
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      const mockMarkMessageSynced = vi.fn().mockResolvedValue(undefined);
      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue(mockPendingMessages),
        markMessageSynced: mockMarkMessageSynced,
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: vi.fn().mockResolvedValue(mockPushResponse),
      }));

      const command = createPushCommand();
      await command.parseAsync(['node', 'test']);

      // msg-1 should NOT be marked as synced (it has a conflict)
      expect(mockMarkMessageSynced).not.toHaveBeenCalledWith('msg-1');
      // msg-2 should be marked as synced
      expect(mockMarkMessageSynced).toHaveBeenCalledWith('msg-2');
    });
  });

  describe('Conflict Handling', () => {
    it('should display conflict information to user', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPendingMessages = [
        {
          id: 'msg-1',
          local_id: 'local-1',
          ticket_id: 'ticket-1',
          role: 'draft',
          content: 'Local version',
          content_html: null,
          sender_email: null,
          sender_name: null,
          email_message_id: null,
          metadata: {},
          created_at: '2024-01-01T00:00:00.000Z',
          synced: false,
        },
      ];

      const mockPushResponse = {
        synced_count: 0,
        conflicts: [
          {
            message_id: 'msg-1',
            local_version: {
              id: 'msg-1',
              ticket_id: 'ticket-1',
              role: 'draft',
              content: 'Local version',
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: '2024-01-01T00:00:00.000Z',
            },
            server_version: {
              id: 'msg-1',
              ticket_id: 'ticket-1',
              role: 'draft',
              content: 'Server version',
              content_html: null,
              sender_email: null,
              sender_name: null,
              email_message_id: null,
              metadata: {},
              created_at: '2024-01-01T00:00:00.000Z',
            },
            resolution: 'keep_both',
          },
        ],
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue(mockPendingMessages),
        markMessageSynced: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: vi.fn().mockResolvedValue(mockPushResponse),
      }));

      const command = createPushCommand();
      await command.parseAsync(['node', 'test']);

      // Verify conflict information is displayed
      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('conflict')
      );
      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('msg-1')
      );
    });
  });

  describe('Error Handling', () => {
    it('should handle config not found error', async () => {
      const { ConfigManager, ConfigNotFoundError } = await import('../../src/lib/config.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockRejectedValue(new ConfigNotFoundError()),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      }));

      const command = createPushCommand();

      await expect(command.parseAsync(['node', 'test'])).rejects.toThrow('process.exit called');
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('No project configured')
      );
    });

    it('should handle network error', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient, NetworkError } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue([{ id: 'msg-1' }]),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: vi.fn().mockRejectedValue(new NetworkError()),
      }));

      const command = createPushCommand();

      await expect(command.parseAsync(['node', 'test'])).rejects.toThrow('process.exit called');
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('Cannot connect to server')
      );
    });

    it('should handle authentication error', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient, AuthenticationError } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue([{ id: 'msg-1' }]),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: vi.fn().mockRejectedValue(new AuthenticationError()),
      }));

      const command = createPushCommand();

      await expect(command.parseAsync(['node', 'test'])).rejects.toThrow('process.exit called');
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('Authentication failed')
      );
    });
  });

  describe('Output Messages', () => {
    it('should display success message with count', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPendingMessages = [
        { id: 'msg-1', ticket_id: 'ticket-1', role: 'draft', content: 'Test 1' },
        { id: 'msg-2', ticket_id: 'ticket-1', role: 'draft', content: 'Test 2' },
      ];

      const mockPushResponse = {
        synced_count: 2,
        conflicts: [],
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getPendingMessages: vi.fn().mockResolvedValue(mockPendingMessages),
        markMessageSynced: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        push: vi.fn().mockResolvedValue(mockPushResponse),
      }));

      const command = createPushCommand();
      await command.parseAsync(['node', 'test']);

      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('Successfully pushed 2 messages')
      );
    });
  });
});
