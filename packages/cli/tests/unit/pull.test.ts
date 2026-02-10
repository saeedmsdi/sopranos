/**
 * Sopranos CLI - Pull Command Unit Tests
 * Tests for the sopranos pull command
 *
 * Requirements:
 * - 8.1: WHEN a user runs `sopranos pull`, THE CLI SHALL fetch tickets from the server since the last sync timestamp
 * - 8.2: THE Pull_Operation SHALL store fetched tickets in the local SQLite cache
 * - 8.6: AFTER a successful pull, THE CLI SHALL display a summary of new and updated tickets
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPullCommand } from '../../src/commands/pull.js';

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

describe('Pull Command', () => {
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
    it('should create a command named "pull"', () => {
      const command = createPullCommand();
      expect(command.name()).toBe('pull');
    });

    it('should have a description', () => {
      const command = createPullCommand();
      expect(command.description()).toContain('Fetch tickets');
    });

    it('should have --all option', () => {
      const command = createPullCommand();
      const allOption = command.options.find(opt => opt.long === '--all');
      expect(allOption).toBeDefined();
      expect(allOption?.short).toBe('-a');
    });
  });

  describe('Pull Logic', () => {
    it('should use last sync timestamp for incremental pull', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockLastSync = '2024-01-01T00:00:00.000Z';
      const mockPullResponse = {
        tickets: [],
        sync_timestamp: '2024-01-15T00:00:00.000Z',
      };

      // Setup mocks
      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      const mockCacheInstance = {
        init: vi.fn().mockResolvedValue(undefined),
        getLastSyncTimestamp: vi.fn().mockResolvedValue(mockLastSync),
        upsertTickets: vi.fn().mockResolvedValue(undefined),
        setLastSyncTimestamp: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      };
      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => mockCacheInstance);

      const mockPull = vi.fn().mockResolvedValue(mockPullResponse);
      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: mockPull,
      }));

      const command = createPullCommand();
      await command.parseAsync(['node', 'test']);

      // Verify pull was called with the last sync timestamp
      expect(mockPull).toHaveBeenCalledWith(mockLastSync);
      expect(mockCacheInstance.setLastSyncTimestamp).toHaveBeenCalledWith(mockPullResponse.sync_timestamp);
    });

    it('should pull all tickets when --all flag is set', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPullResponse = {
        tickets: [],
        sync_timestamp: '2024-01-15T00:00:00.000Z',
      };

      // Setup mocks
      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      const mockCacheInstance = {
        init: vi.fn().mockResolvedValue(undefined),
        getLastSyncTimestamp: vi.fn().mockResolvedValue('2024-01-01T00:00:00.000Z'),
        upsertTickets: vi.fn().mockResolvedValue(undefined),
        setLastSyncTimestamp: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      };
      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => mockCacheInstance);

      const mockPull = vi.fn().mockResolvedValue(mockPullResponse);
      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: mockPull,
      }));

      const command = createPullCommand();
      await command.parseAsync(['node', 'test', '--all']);

      // Verify pull was called without timestamp (undefined)
      expect(mockPull).toHaveBeenCalledWith(undefined);
    });

    it('should store fetched tickets in local cache', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockTickets = [
        {
          id: 'ticket-1',
          project_id: 'proj-1',
          short_id: 'T-001',
          subject: 'Test ticket',
          status: 'open',
          priority: 'normal',
          channel: 'email',
          customer_email: 'test@example.com',
          customer_name: 'Test User',
          tags: [],
          assigned_to: null,
          metadata: {},
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-15T00:00:00.000Z',
          resolved_at: null,
          messages: [],
        },
      ];

      const mockPullResponse = {
        tickets: mockTickets,
        sync_timestamp: '2024-01-15T00:00:00.000Z',
      };

      // Setup mocks
      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      const mockCacheInstance = {
        init: vi.fn().mockResolvedValue(undefined),
        getLastSyncTimestamp: vi.fn().mockResolvedValue(null),
        upsertTickets: vi.fn().mockResolvedValue(undefined),
        setLastSyncTimestamp: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      };
      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => mockCacheInstance);

      const mockPull = vi.fn().mockResolvedValue(mockPullResponse);
      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: mockPull,
      }));

      const command = createPullCommand();
      await command.parseAsync(['node', 'test']);

      // Verify tickets were stored in cache
      expect(mockCacheInstance.upsertTickets).toHaveBeenCalledWith(mockTickets);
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

      const command = createPullCommand();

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
        getLastSyncTimestamp: vi.fn().mockResolvedValue(null),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: vi.fn().mockRejectedValue(new NetworkError()),
      }));

      const command = createPullCommand();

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
        getLastSyncTimestamp: vi.fn().mockResolvedValue(null),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: vi.fn().mockRejectedValue(new AuthenticationError()),
      }));

      const command = createPullCommand();

      await expect(command.parseAsync(['node', 'test'])).rejects.toThrow('process.exit called');
      expect(mockConsoleError).toHaveBeenCalledWith(
        expect.stringContaining('Authentication failed')
      );
    });
  });

  describe('Output Messages', () => {
    it('should display "up to date" message when no new tickets', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockPullResponse = {
        tickets: [],
        sync_timestamp: '2024-01-15T00:00:00.000Z',
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getLastSyncTimestamp: vi.fn().mockResolvedValue('2024-01-01T00:00:00.000Z'),
        upsertTickets: vi.fn().mockResolvedValue(undefined),
        setLastSyncTimestamp: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: vi.fn().mockResolvedValue(mockPullResponse),
      }));

      const command = createPullCommand();
      await command.parseAsync(['node', 'test']);

      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('Already up to date')
      );
    });

    it('should display count of pulled tickets', async () => {
      const { ConfigManager } = await import('../../src/lib/config.js');
      const { APIClient } = await import('../../src/lib/api.js');
      const { LocalCache } = await import('../../src/lib/cache.js');

      const mockConfig = {
        server_url: 'https://api.example.com',
        api_key: 'test-key',
      };

      const mockTickets = [
        { id: 'ticket-1', messages: [] },
        { id: 'ticket-2', messages: [] },
        { id: 'ticket-3', messages: [] },
      ];

      const mockPullResponse = {
        tickets: mockTickets,
        sync_timestamp: '2024-01-15T00:00:00.000Z',
      };

      (ConfigManager as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        load: vi.fn().mockResolvedValue(mockConfig),
      }));

      (LocalCache as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        init: vi.fn().mockResolvedValue(undefined),
        getLastSyncTimestamp: vi.fn().mockResolvedValue('2024-01-01T00:00:00.000Z'),
        upsertTickets: vi.fn().mockResolvedValue(undefined),
        setLastSyncTimestamp: vi.fn().mockResolvedValue(undefined),
        close: vi.fn(),
      }));

      (APIClient as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => ({
        pull: vi.fn().mockResolvedValue(mockPullResponse),
      }));

      const command = createPullCommand();
      await command.parseAsync(['node', 'test']);

      expect(mockConsoleLog).toHaveBeenCalledWith(
        expect.stringContaining('Pulled 3 updated tickets')
      );
    });
  });
});
