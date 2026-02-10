/**
 * Unit tests for the inbox command
 * 
 * Requirements tested:
 * - 5.1: WHEN a user runs `sopranos inbox`, THE CLI SHALL fetch and display a list of tickets from the server
 * - 5.3: WHEN a user runs `sopranos inbox <id>`, THE CLI SHALL fetch and display the full ticket thread with all messages
 * - 5.5: IF the API request fails, THEN THE CLI SHALL display an error message with the failure reason
 * - 5.6: IF no tickets exist, THEN THE CLI SHALL display a message indicating the inbox is empty
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Command } from 'commander';
import { createInboxCommand } from '../../src/commands/inbox.js';
import type { Ticket, TicketWithMessages } from '../../src/lib/api.js';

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

// Mock the formatters module
vi.mock('../../src/lib/formatters.js', () => ({
  formatTicketList: vi.fn(),
  formatTicketThread: vi.fn(),
}));

import { ConfigManager, ConfigNotFoundError, ConfigCorruptedError } from '../../src/lib/config.js';
import { APIClient, AuthenticationError, NotFoundError, NetworkError, APIError } from '../../src/lib/api.js';
import { formatTicketList, formatTicketThread } from '../../src/lib/formatters.js';

describe('inbox command', () => {
  let mockConfigManager: {
    load: ReturnType<typeof vi.fn>;
  };
  let mockAPIClient: {
    listTickets: ReturnType<typeof vi.fn>;
    getTicket: ReturnType<typeof vi.fn>;
  };
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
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

  const mockTickets: Ticket[] = [
    {
      id: 'ticket_1',
      project_id: 'proj_123',
      short_id: 'TKT-001',
      subject: 'Test ticket 1',
      status: 'open',
      priority: 'normal',
      channel: 'email',
      customer_email: 'customer1@test.com',
      customer_name: 'Customer One',
      tags: [],
      assigned_to: null,
      metadata: {},
      created_at: '2024-01-15T10:00:00Z',
      updated_at: '2024-01-15T10:00:00Z',
      resolved_at: null,
    },
    {
      id: 'ticket_2',
      project_id: 'proj_123',
      short_id: 'TKT-002',
      subject: 'Test ticket 2',
      status: 'pending',
      priority: 'high',
      channel: 'email',
      customer_email: 'customer2@test.com',
      customer_name: 'Customer Two',
      tags: [],
      assigned_to: null,
      metadata: {},
      created_at: '2024-01-16T10:00:00Z',
      updated_at: '2024-01-16T10:00:00Z',
      resolved_at: null,
    },
  ];

  const mockTicketWithMessages: TicketWithMessages = {
    ...mockTickets[0],
    messages: [
      {
        id: 'msg_1',
        ticket_id: 'ticket_1',
        role: 'customer',
        content: 'Hello, I need help!',
        content_html: null,
        sender_email: 'customer1@test.com',
        sender_name: 'Customer One',
        email_message_id: 'email_123',
        metadata: {},
        created_at: '2024-01-15T10:00:00Z',
      },
      {
        id: 'msg_2',
        ticket_id: 'ticket_1',
        role: 'agent',
        content: 'Hi! How can I help you?',
        content_html: null,
        sender_email: 'support@test.com',
        sender_name: 'Support Agent',
        email_message_id: 'email_124',
        metadata: {},
        created_at: '2024-01-15T10:05:00Z',
      },
    ],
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
      listTickets: vi.fn(),
      getTicket: vi.fn(),
    };
    vi.mocked(APIClient).mockImplementation(() => mockAPIClient as unknown as APIClient);

    // Setup console spies
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });

    // Setup formatter mocks
    vi.mocked(formatTicketList).mockReturnValue('Formatted ticket list');
    vi.mocked(formatTicketThread).mockReturnValue('Formatted ticket thread');
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    processExitSpy.mockRestore();
  });

  describe('createInboxCommand', () => {
    it('should create a command with correct name and description', () => {
      const command = createInboxCommand();
      expect(command.name()).toBe('inbox');
      expect(command.description()).toBe('View and manage support tickets');
    });

    it('should have optional id argument', () => {
      const command = createInboxCommand();
      const args = command.registeredArguments;
      expect(args).toHaveLength(1);
      expect(args[0].name()).toBe('id');
      expect(args[0].required).toBe(false);
    });

    it('should have status option', () => {
      const command = createInboxCommand();
      const statusOption = command.options.find(opt => opt.long === '--status');
      expect(statusOption).toBeDefined();
      expect(statusOption?.short).toBe('-s');
    });
  });

  describe('list tickets (sopranos inbox)', () => {
    it('should load config and fetch tickets from server', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockResolvedValue(mockTickets);

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'inbox']);

      expect(mockConfigManager.load).toHaveBeenCalled();
      expect(APIClient).toHaveBeenCalledWith(mockConfig.server_url, mockConfig.api_key);
      expect(mockAPIClient.listTickets).toHaveBeenCalledWith(undefined);
      expect(formatTicketList).toHaveBeenCalledWith(mockTickets);
      expect(consoleLogSpy).toHaveBeenCalledWith('Formatted ticket list');
    });

    it('should pass status filter when provided', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockResolvedValue(mockTickets);

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'inbox', '--status', 'open']);

      expect(mockAPIClient.listTickets).toHaveBeenCalledWith({ status: 'open' });
    });

    /**
     * Requirement 5.6: IF no tickets exist, THEN THE CLI SHALL display a message indicating the inbox is empty
     */
    it('should display empty inbox message when no tickets exist', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockResolvedValue([]);

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'inbox']);

      expect(consoleLogSpy).toHaveBeenCalledWith('Your inbox is empty. No tickets found.');
      expect(formatTicketList).not.toHaveBeenCalled();
    });

    /**
     * Requirement 5.5: IF the API request fails, THEN THE CLI SHALL display an error message with the failure reason
     */
    it('should display error when config not found', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigNotFoundError('No config'));

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No project configured. Run `sopranos init` to get started.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when config is corrupted', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigCorruptedError('Corrupted'));

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Config file is corrupted. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on network failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockRejectedValue(new NetworkError());

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Cannot connect to server. Check your internet connection.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on authentication failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockRejectedValue(new AuthenticationError());

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on server error', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.listTickets.mockRejectedValue(new APIError('Internal server error', 500, 'internal_error'));

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Server error: Internal server error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('show ticket (sopranos inbox <id>)', () => {
    /**
     * Requirement 5.3: WHEN a user runs `sopranos inbox <id>`, THE CLI SHALL fetch and display the full ticket thread
     */
    it('should fetch and display ticket thread when id is provided', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithMessages);

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'inbox', 'TKT-001']);

      expect(mockConfigManager.load).toHaveBeenCalled();
      expect(APIClient).toHaveBeenCalledWith(mockConfig.server_url, mockConfig.api_key);
      expect(mockAPIClient.getTicket).toHaveBeenCalledWith('TKT-001');
      expect(formatTicketThread).toHaveBeenCalledWith(mockTicketWithMessages);
      expect(consoleLogSpy).toHaveBeenCalledWith('Formatted ticket thread');
    });

    it('should display error when ticket not found', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NotFoundError());

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox', 'TKT-999'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Ticket not found. It may have been deleted.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on network failure when fetching ticket', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NetworkError());

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Cannot connect to server. Check your internet connection.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on authentication failure when fetching ticket', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new AuthenticationError());

      const command = createInboxCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'inbox', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });
});
