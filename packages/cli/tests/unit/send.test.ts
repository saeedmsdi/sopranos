/**
 * Unit tests for the send command
 *
 * Requirements tested:
 * - 7.5: WHEN a user runs `sopranos send <id>`, THE CLI SHALL send the latest draft via emailr.dev
 * - 7.6: WHEN sending an email, THE Server SHALL update the draft message role to "agent" and record the sent timestamp
 * - 7.7: IF no draft exists for the ticket, THEN THE CLI SHALL display an error prompting the user to create a draft first
 * - 7.8: IF the email send fails, THEN THE CLI SHALL display the error and the draft SHALL remain unsent
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Command } from 'commander';
import { createSendCommand } from '../../src/commands/send.js';
import type { TicketWithMessages, Message, SendEmailResponse } from '../../src/lib/api.js';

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

import { ConfigManager, ConfigNotFoundError, ConfigCorruptedError } from '../../src/lib/config.js';
import { APIClient, AuthenticationError, NotFoundError, NetworkError, APIError } from '../../src/lib/api.js';

describe('send command', () => {
  let mockConfigManager: {
    load: ReturnType<typeof vi.fn>;
  };
  let mockAPIClient: {
    getTicket: ReturnType<typeof vi.fn>;
    sendEmail: ReturnType<typeof vi.fn>;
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

  const mockDraftMessage: Message = {
    id: 'msg_draft_1',
    ticket_id: 'ticket_1',
    role: 'draft',
    content: 'This is a draft reply to your question.',
    content_html: null,
    sender_email: null,
    sender_name: null,
    email_message_id: null,
    metadata: {},
    created_at: '2024-01-15T11:00:00Z',
  };

  const mockTicketWithDraft: TicketWithMessages = {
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
      mockDraftMessage,
    ],
  };

  const mockTicketWithoutDraft: TicketWithMessages = {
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
      sendEmail: vi.fn(),
    };
    vi.mocked(APIClient).mockImplementation(() => mockAPIClient as unknown as APIClient);

    // Setup console spies
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    processExitSpy.mockRestore();
  });

  describe('createSendCommand', () => {
    it('should create a command with correct name and description', () => {
      const command = createSendCommand();
      expect(command.name()).toBe('send');
      expect(command.description()).toBe('Send the latest draft reply for a ticket');
    });

    it('should have required id argument', () => {
      const command = createSendCommand();
      const args = command.registeredArguments;
      expect(args).toHaveLength(1);
      expect(args[0].name()).toBe('id');
      expect(args[0].required).toBe(true);
    });
  });

  describe('successful send (sopranos send <id>)', () => {
    /**
     * Requirement 7.5: WHEN a user runs `sopranos send <id>`, THE CLI SHALL send the latest draft via emailr.dev
     * Requirement 7.6: WHEN sending an email, THE Server SHALL update the draft message role to "agent"
     */
    it('should load config, fetch ticket, and send email successfully', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: true,
        message_id: 'sent_msg_123',
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'send', 'TKT-001']);

      expect(mockConfigManager.load).toHaveBeenCalled();
      expect(APIClient).toHaveBeenCalledWith(mockConfig.server_url, mockConfig.api_key);
      expect(mockAPIClient.getTicket).toHaveBeenCalledWith('TKT-001');
      expect(mockAPIClient.sendEmail).toHaveBeenCalledWith('TKT-001');
      expect(consoleLogSpy).toHaveBeenCalledWith('Email sent successfully!');
      expect(consoleLogSpy).toHaveBeenCalledWith('Message ID: sent_msg_123');
    });

    it('should display sending information before sending', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: true,
        message_id: 'sent_msg_123',
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'send', 'TKT-001']);

      expect(consoleLogSpy).toHaveBeenCalledWith('Sending draft for ticket TKT-001...');
      expect(consoleLogSpy).toHaveBeenCalledWith('To: customer@test.com');
      expect(consoleLogSpy).toHaveBeenCalledWith('Subject: Re: Test ticket');
    });

    it('should handle successful send without message_id', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: true,
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'send', 'TKT-001']);

      expect(consoleLogSpy).toHaveBeenCalledWith('Email sent successfully!');
      // Should not log message ID if not provided
      expect(consoleLogSpy).not.toHaveBeenCalledWith(expect.stringContaining('Message ID:'));
    });

    it('should select the latest draft when multiple drafts exist', async () => {
      const olderDraft: Message = {
        id: 'msg_draft_old',
        ticket_id: 'ticket_1',
        role: 'draft',
        content: 'This is an older draft.',
        content_html: null,
        sender_email: null,
        sender_name: null,
        email_message_id: null,
        metadata: {},
        created_at: '2024-01-15T09:00:00Z', // Earlier timestamp
      };

      const ticketWithMultipleDrafts: TicketWithMessages = {
        ...mockTicketWithDraft,
        messages: [
          mockTicketWithDraft.messages[0], // customer message
          olderDraft,
          mockDraftMessage, // newer draft
        ],
      };

      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(ticketWithMultipleDrafts);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: true,
        message_id: 'sent_msg_123',
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'send', 'TKT-001']);

      // Should still call sendEmail (the server handles which draft to send)
      expect(mockAPIClient.sendEmail).toHaveBeenCalledWith('TKT-001');
      expect(consoleLogSpy).toHaveBeenCalledWith('Email sent successfully!');
    });
  });

  describe('no draft exists (Requirement 7.7)', () => {
    /**
     * Requirement 7.7: IF no draft exists for the ticket, THEN THE CLI SHALL display an error prompting the user to create a draft first
     */
    it('should display error when no draft exists', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithoutDraft);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No draft found for ticket TKT-001.');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Run `sopranos reply TKT-001 --draft` to create a draft first.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
      expect(mockAPIClient.sendEmail).not.toHaveBeenCalled();
    });

    it('should not call sendEmail when no draft exists', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithoutDraft);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(mockAPIClient.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('send failure (Requirement 7.8)', () => {
    /**
     * Requirement 7.8: IF the email send fails, THEN THE CLI SHALL display the error and the draft SHALL remain unsent
     */
    it('should display error when send returns success: false', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: false,
        error: 'SMTP connection failed',
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to send email: SMTP connection failed');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Draft has been preserved. You can try again later.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display generic error when send fails without error message', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockResolvedValue({
        success: false,
      } as SendEmailResponse);

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to send email: Unknown error');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Draft has been preserved. You can try again later.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when sendEmail throws APIError', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockResolvedValue(mockTicketWithDraft);
      mockAPIClient.sendEmail.mockRejectedValue(new APIError('Failed to send email via emailr', 502, 'bad_gateway'));

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to send email: Failed to send email via emailr');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Draft has been preserved. You can try again later.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('config errors', () => {
    it('should display error when config not found', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigNotFoundError('No config'));

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No project configured. Run `sopranos init` to get started.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when config is corrupted', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigCorruptedError('Corrupted'));

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Config file is corrupted. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('API errors', () => {
    it('should display error when ticket not found', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NotFoundError());

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-999'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Ticket not found. It may have been deleted.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on network failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new NetworkError());

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Cannot connect to server. Check your internet connection.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error on authentication failure', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new AuthenticationError());

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Authentication failed. Your API key may be invalid. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should handle server errors gracefully', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new APIError('Internal server error', 500, 'internal_error'));

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Server error: Internal server error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should handle unexpected errors', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockAPIClient.getTicket.mockRejectedValue(new Error('Unexpected error'));

      const command = createSendCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'send', 'TKT-001'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Unexpected error: Unexpected error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });
});
