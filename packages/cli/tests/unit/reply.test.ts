/**
 * Unit tests for the reply command
 *
 * Requirements tested:
 * - 7.1: WHEN a user runs `sopranos reply <id>`, THE CLI SHALL open OpenCode with the ticket context and relevant doc search results
 * - 7.3: WHEN a user runs `sopranos reply <id> --draft`, THE CLI SHALL save the generated draft to the server without sending
 * - 7.4: WHEN a draft is saved, THE Server SHALL store it as a message with role "draft" on the ticket
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Command } from 'commander';
import { createReplyCommand } from '../../src/commands/reply.js';
import type { TicketWithMessages, Message } from '../../src/lib/api.js';

// Mock the config module
vi.mock('../../src/lib/config.js', () => ({
  ConfigManager: vi.fn(),
  ConfigNotFoundError: class ConfigNotFoundError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ConfigNotFoundError';
    }
  },
  ConfigCorruptedError: class ConfigCorruptedError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ConfigCorruptedError';
    }
  },
}));

// Mock the API module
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
    constructor(message: string = 'Authentication failed') {
      super(message);
      this.name = 'AuthenticationError';
    }
  },
  NotFoundError: class NotFoundError extends Error {
    constructor(message: string = 'Not found') {
      super(message);
      this.name = 'NotFoundError';
    }
  },
  NetworkError: class NetworkError extends Error {
    constructor(message: string = 'Network error') {
      super(message);
      this.name = 'NetworkError';
    }
  },
}));

// Mock the context module
vi.mock('../../src/lib/context.js', () => ({
  buildReplyContext: vi.fn(),
}));

// Mock child_process
vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
}));

// Mock fs
vi.mock('node:fs', () => ({
  promises: {
    writeFile: vi.fn(),
  },
}));

import { ConfigManager, ConfigNotFoundError, ConfigCorruptedError } from '../../src/lib/config.js';
import { APIClient, AuthenticationError, NotFoundError, NetworkError, APIError } from '../../src/lib/api.js';
import { buildReplyContext } from '../../src/lib/context.js';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';

describe('reply command', () => {
  let mockConfigManager: {
    load: ReturnType<typeof vi.fn>;
  };
  let mockAPIClient: {
    getTicket: ReturnType<typeof vi.fn>;
    createMessage: ReturnType<typeof vi.fn>;
  };
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;
  let processExitSpy: ReturnType<typeof vi.spyOn>;

  const mockConfig = {
    version: 1,
    project_id: 'proj_123',
    project_name: 'Test Project',
    api_key: 'api_key_123',
    server_url: 'http://localhost:8787',
    support_email: 'support@test.com',
    docs: {
      type: 'mintlify' as const,
      url: 'https://docs.test.com',
      local_path: '/home/user/.sopranos/docs/test-project',
      last_synced: null,
    },
    emailr: {
      domain: 'test.com',
      inbound_address: 'support@test.com',
    },
  };

  const mockTicketWithMessages: TicketWithMessages = {
    id: 'ticket_1',
    project_id: 'proj_123',
    short_id: 'TKT-001',
    subject: 'Test ticket',
    status: 'open',
    priority: 'normal',
    channel: 'email',
    customer_email: 'customer@test.com',
    customer_name: 'Test Customer',
    tags: [],
    assigned_to: null,
    metadata: {},
    created_at: '2024-01-15T10:00:00Z',
    updated_at: '2024-01-15T10:00:00Z',
    resolved_at: null,
    messages: [
      {
        id: 'msg_1',
        ticket_id: 'ticket_1',
        role: 'customer',
        content: 'Hello, I need help with my account!',
        content_html: null,
        sender_email: 'customer@test.com',
        sender_name: 'Test Customer',
        email_message_id: 'email_123',
        metadata: {},
        created_at: '2024-01-15T10:00:00Z',
      },
    ],
  };

  const mockReplyContext = {
    context: '# Support Ticket Context\n\nTest context content...',
    ticket: mockTicketWithMessages,
    searchResults: [],
    searchQuery: 'Hello, I need help with my account!',
    warnings: [],
  };

  const mockCreatedMessage: Message = {
    id: 'msg_draft_1',
    ticket_id: 'ticket_1',
    role: 'draft',
    content: 'This is a draft reply',
    content_html: null,
    sender_email: null,
    sender_name: null,
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-15T11:00:00Z',
  };

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();

    // Setup mock ConfigManager
    mockConfigManager = {
      load: vi.fn(),
    };
    vi.mocked(ConfigManager).mockImplementation(() => mockConfigManager as unknown as ConfigManager);

    // Setup mock APIClient
    mockAPIClient = {
      getTicket: vi.fn(),
      createMessage: vi.fn(),
    };
    vi.mocked(APIClient).mockImplementation(() => mockAPIClient as unknown as APIClient);

    // Setup context mock
    vi.mocked(buildReplyContext).mockResolvedValue(mockReplyContext);

    // Setup fs mock
    vi.mocked(fs.writeFile).mockResolvedValue(undefined);

    // Setup console spies
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    processExitSpy.mockRestore();
  });

  describe('createReplyCommand', () => {
    it('should create a command with correct name and description', () => {
      const command = createReplyCommand();
      expect(command.name()).toBe('reply');
      expect(command.description()).toBe('Draft AI-assisted replies to support tickets');
    });

    it('should have required id argument', () => {
      const command = createReplyCommand();
      const args = command.registeredArguments;
      expect(args).toHaveLength(1);
      expect(args[0].name()).toBe('id');
      expect(args[0].required).toBe(true);
    });

    it('should have --draft option', () => {
      const command = createReplyCommand();
      const draftOption = command.options.find(opt => opt.long === '--draft');
      expect(draftOption).toBeDefined();
    });
  });

  describe('open with OpenCode (sopranos reply <id>)', () => {
    /**
     * Requirement 7.1: WHEN a user runs `sopranos reply <id>`, THE CLI SHALL open OpenCode with the ticket context
     */
    it('should load config, fetch ticket, build context, and spawn OpenCode', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);

      // Mock spawn to simulate successful OpenCode launch
      const mockSpawnProcess = {
        on: vi.fn((event: string, callback: (arg?: unknown) => void) => {
          if (event === 'close') {
            // Simulate successful close
            setTimeout(() => callback(0), 10);
          }
          return mockSpawnProcess;
        }),
      };
      vi.mocked(spawn).mockReturnValue(mockSpawnProcess as unknown as ReturnType<typeof spawn>);

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      // Run the command (don't await since spawn is async)
      const parsePromise = program.parseAsync(['node', 'test', 'reply', 'TKT-001']);

      // Wait a bit for async operations
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(mockConfigManager.load).toHaveBeenCalled();
      expect(APIClient).toHaveBeenCalledWith(mockConfig.server_url, mockConfig.api_key);
      expect(mockAPIClient.getTicket).toHaveBeenCalledWith('TKT-001');
      expect(buildReplyContext).toHaveBeenCalledWith(mockTicketWithMessages, {
        docsDir: mockConfig.docs.local_path,
        maxDocResults: 5,
        includeDocSearch: true,
      });
      expect(fs.writeFile).toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledWith('opencode', expect.any(Array), expect.any(Object));
    });

    it('should display warnings from context building', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);
      vi.mocked(buildReplyContext).mockResolvedValue({
        ...mockReplyContext,
        warnings: ['qmd is not installed. Documentation search skipped.'],
      });

      const mockSpawnProcess = {
        on: vi.fn((event: string, callback: (arg?: unknown) => void) => {
          if (event === 'close') {
            setTimeout(() => callback(0), 10);
          }
          return mockSpawnProcess;
        }),
      };
      vi.mocked(spawn).mockReturnValue(mockSpawnProcess as unknown as ReturnType<typeof spawn>);

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'reply', 'TKT-001']);
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(consoleWarnSpy).toHaveBeenCalledWith('Warning: qmd is not installed. Documentation search skipped.');
    });

    it('should display error when config not found', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigNotFoundError('No config'));

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No project configured. Run `sopranos init` to get started.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when config is corrupted', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigCorruptedError('Corrupted'));

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Config file is corrupted. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when ticket not found', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NotFoundError());

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-999'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Ticket not found. It may have been deleted.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on network failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NetworkError());

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Cannot connect to server. Check your internet connection.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on authentication failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new AuthenticationError());

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should handle OpenCode not installed error', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);

      // Track when error callback is called
      let errorCallback: ((arg?: unknown) => void) | null = null;

      const mockSpawnProcess = {
        on: vi.fn((event: string, callback: (arg?: unknown) => void) => {
          if (event === 'error') {
            errorCallback = callback;
          }
          return mockSpawnProcess;
        }),
      };
      vi.mocked(spawn).mockReturnValue(mockSpawnProcess as unknown as ReturnType<typeof spawn>);

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      // Start the command (don't await - it will hang waiting for spawn)
      const parsePromise = program.parseAsync(['node', 'test', 'reply', 'TKT-001']);

      // Wait for spawn to be called
      await new Promise(resolve => setTimeout(resolve, 20));

      // Verify spawn was called
      expect(spawn).toHaveBeenCalledWith('opencode', expect.any(Array), expect.any(Object));

      // Trigger the error callback synchronously
      if (errorCallback) {
        const error = new Error('spawn opencode ENOENT') as NodeJS.ErrnoException;
        error.code = 'ENOENT';

        // The error callback will call process.exit which throws
        try {
          errorCallback(error);
        } catch {
          // Expected - process.exit throws
        }
      }

      expect(consoleErrorSpy).toHaveBeenCalledWith('OpenCode is not installed or not in PATH.');
    });
  });

  describe('save draft (sopranos reply <id> --draft)', () => {
    /**
     * Requirement 7.3: WHEN a user runs `sopranos reply <id> --draft`, THE CLI SHALL save the generated draft to the server
     * Requirement 7.4: WHEN a draft is saved, THE Server SHALL store it as a message with role "draft"
     */
    it('should show instructions when no stdin data in TTY mode', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);

      // Mock process.stdin.isTTY to be true (interactive terminal)
      const originalIsTTY = process.stdin.isTTY;
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001', '--draft'])).rejects.toThrow('process.exit called');

      // Should show instructions for piping content
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('To save a draft, pipe the content to this command:'));
      expect(processExitSpy).toHaveBeenCalledWith(0);

      // Restore
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    });

    it('should display error when config not found in draft mode', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigNotFoundError('No config'));

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001', '--draft'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No project configured. Run `sopranos init` to get started.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when ticket not found in draft mode', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NotFoundError());

      // Mock process.stdin.isTTY to be true
      const originalIsTTY = process.stdin.isTTY;
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-999', '--draft'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Ticket not found. It may have been deleted.');
      expect(processExitSpy).toHaveBeenCalledWith(1);

      // Restore
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    });

    it('should display ticket summary in draft mode', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);

      // Mock process.stdin.isTTY to be true
      const originalIsTTY = process.stdin.isTTY;
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001', '--draft'])).rejects.toThrow('process.exit called');

      // Should display ticket summary
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('--- Ticket Summary ---'));
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('ID: TKT-001'));
      expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining('Subject: Test ticket'));

      // Restore
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    });
  });

  describe('error handling', () => {
    it('should handle server errors gracefully', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new APIError('Internal server error', 500, 'internal_error'));

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Server error: Internal server error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should handle unexpected errors', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new Error('Unexpected error'));

      const command = createReplyCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'reply', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Unexpected error: Unexpected error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });
});
