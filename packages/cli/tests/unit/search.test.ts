/**
 * Unit tests for the search command
 * 
 * Requirements tested:
 * - 6.1: WHEN a user runs `sopranos search "query"`, THE CLI SHALL invoke qmd with the query against the local docs index
 * - 6.2: THE Search_Results SHALL display relevant documentation snippets with source file paths
 * - 6.3: IF qmd is not installed, THEN THE CLI SHALL display an error message with installation instructions
 * - 6.4: IF no docs are indexed, THEN THE CLI SHALL prompt the user to run `sopranos docs sync` first
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Command } from 'commander';
import { createSearchCommand } from '../../src/commands/search.js';
import type { SearchResult } from '../../src/lib/qmd.js';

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

// Mock the qmd module
vi.mock('../../src/lib/qmd.js', () => ({
  QmdClient: vi.fn(),
  QmdNotInstalledError: class QmdNotInstalledError extends Error {
    constructor() {
      super('qmd is not installed');
      this.name = 'QmdNotInstalledError';
    }
  },
  NoDocsIndexedError: class NoDocsIndexedError extends Error {
    constructor() {
      super('No docs indexed');
      this.name = 'NoDocsIndexedError';
    }
  },
  QmdCommandError: class QmdCommandError extends Error {
    exitCode: number | null;
    stderr: string;
    constructor(message: string, exitCode: number | null = null, stderr: string = '') {
      super(message);
      this.name = 'QmdCommandError';
      this.exitCode = exitCode;
      this.stderr = stderr;
    }
  },
  cleanup: vi.fn(),
}));

// Mock the qmd-setup module to prevent interactive prompts
vi.mock('../../src/lib/qmd-setup.js', () => ({
  ensureQmdInstalled: vi.fn(),
  isQmdInstalled: vi.fn(),
  isBunInstalled: vi.fn(),
}));

// Mock the formatters module
vi.mock('../../src/lib/formatters.js', () => ({
  formatSearchResults: vi.fn(),
}));

import { ConfigManager, ConfigNotFoundError, ConfigCorruptedError } from '../../src/lib/config.js';
import { QmdClient, QmdNotInstalledError, NoDocsIndexedError, QmdCommandError } from '../../src/lib/qmd.js';
import { formatSearchResults } from '../../src/lib/formatters.js';
import { ensureQmdInstalled } from '../../src/lib/qmd-setup.js';

describe('search command', () => {
  let mockConfigManager: {
    load: ReturnType<typeof vi.fn>;
  };
  let mockQmdClient: {
    search: ReturnType<typeof vi.fn>;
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
      last_synced: '2024-01-15T10:00:00Z',
    },
    emailr: {
      domain: 'test.com',
      inbound_address: 'support@test.com',
    },
  };

  const mockSearchResults: SearchResult[] = [
    {
      file: '/home/user/.sopranos/docs/test-project/getting-started.md',
      snippet: 'This is how you get started with the API...',
      score: 0.95,
    },
    {
      file: '/home/user/.sopranos/docs/test-project/api-reference.md',
      snippet: 'The API endpoint accepts the following parameters...',
      score: 0.82,
    },
  ];

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();

    // Setup mock ConfigManager
    mockConfigManager = {
      load: vi.fn(),
    };
    vi.mocked(ConfigManager).mockImplementation(() => mockConfigManager as unknown as ConfigManager);

    // Setup mock QmdClient
    mockQmdClient = {
      search: vi.fn(),
    };
    vi.mocked(QmdClient).mockImplementation(() => mockQmdClient as unknown as QmdClient);

    // Mock ensureQmdInstalled to return true by default (qmd is installed)
    vi.mocked(ensureQmdInstalled).mockResolvedValue(true);

    // Setup console spies
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit called');
    });

    // Setup formatter mock
    vi.mocked(formatSearchResults).mockReturnValue('Formatted search results');
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    processExitSpy.mockRestore();
  });

  describe('createSearchCommand', () => {
    it('should create a command with correct name and description', () => {
      const command = createSearchCommand();
      expect(command.name()).toBe('search');
      expect(command.description()).toBe('Search local documentation');
    });

    it('should have required query argument', () => {
      const command = createSearchCommand();
      const args = command.registeredArguments;
      expect(args).toHaveLength(1);
      expect(args[0].name()).toBe('query');
      expect(args[0].required).toBe(true);
    });
  });

  describe('search execution (sopranos search "query")', () => {
    /**
     * Requirement 6.1: WHEN a user runs `sopranos search "query"`, THE CLI SHALL invoke qmd with the query
     * Requirement 6.2: THE Search_Results SHALL display relevant documentation snippets with source file paths
     */
    it('should load config and search with qmd', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockResolvedValue(mockSearchResults);

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'search', 'how to get started']);

      expect(mockConfigManager.load).toHaveBeenCalled();
      expect(QmdClient).toHaveBeenCalled();
      expect(mockQmdClient.search).toHaveBeenCalledWith('how to get started', mockConfig.docs.local_path);
      expect(formatSearchResults).toHaveBeenCalledWith(mockSearchResults);
      expect(consoleLogSpy).toHaveBeenCalledWith('Formatted search results');
    });

    it('should handle empty search results', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockResolvedValue([]);
      vi.mocked(formatSearchResults).mockReturnValue('No results found.');

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'search', 'nonexistent topic']);

      expect(mockQmdClient.search).toHaveBeenCalledWith('nonexistent topic', mockConfig.docs.local_path);
      expect(formatSearchResults).toHaveBeenCalledWith([]);
      expect(consoleLogSpy).toHaveBeenCalledWith('No results found.');
    });

    it('should handle search query with special characters', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockResolvedValue(mockSearchResults);

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await program.parseAsync(['node', 'test', 'search', 'API "authentication" & tokens']);

      expect(mockQmdClient.search).toHaveBeenCalledWith('API "authentication" & tokens', mockConfig.docs.local_path);
    });
  });

  describe('config error handling', () => {
    it('should display error when config not found', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigNotFoundError('No config'));

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No project configured. Run `sopranos init` to get started.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when config is corrupted', async () => {
      mockConfigManager.load.mockRejectedValue(new ConfigCorruptedError('Corrupted'));

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Config file is corrupted. Run `sopranos init` to reconfigure.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('qmd error handling', () => {
    /**
     * Requirement 6.3: IF qmd is not installed, THEN THE CLI SHALL display an error message with installation instructions
     */
    it('should display installation instructions when qmd is not installed', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      // ensureQmdInstalled returns false when user declines or installation fails
      vi.mocked(ensureQmdInstalled).mockResolvedValue(false);

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('qmd is required for search. Please install it to use this feature.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display installation instructions when qmd throws QmdNotInstalledError during search', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      vi.mocked(ensureQmdInstalled).mockResolvedValue(true);
      mockQmdClient.search.mockRejectedValue(new QmdNotInstalledError());

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('qmd is not installed.');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Install it with: bun install -g github:tobi/qmd');
      expect(consoleErrorSpy).toHaveBeenCalledWith('More info: https://github.com/tobi/qmd');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    /**
     * Requirement 6.4: IF no docs are indexed, THEN THE CLI SHALL prompt the user to run `sopranos docs sync` first
     */
    it('should prompt to run docs sync when no docs are indexed', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockRejectedValue(new NoDocsIndexedError());

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('No documentation indexed. Run `sopranos docs sync` first to download and index your documentation.');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when qmd command fails', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockRejectedValue(new QmdCommandError('Search failed', 1, 'Error details'));

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Search failed: Search failed');
      expect(consoleErrorSpy).toHaveBeenCalledWith('Details: Error details');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should display error when qmd command fails without stderr', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockRejectedValue(new QmdCommandError('Search failed', 1, ''));

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Search failed: Search failed');
      // Should not log empty details
      expect(consoleErrorSpy).not.toHaveBeenCalledWith('Details: ');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });

    it('should handle unexpected errors', async () => {
      mockConfigManager.load.mockResolvedValue(mockConfig);
      mockQmdClient.search.mockRejectedValue(new Error('Unexpected error'));

      const command = createSearchCommand();
      const program = new Command();
      program.addCommand(command);

      await expect(program.parseAsync(['node', 'test', 'search', 'test query'])).rejects.toThrow('process.exit called');

      expect(consoleErrorSpy).toHaveBeenCalledWith('Unexpected error: Unexpected error');
      expect(processExitSpy).toHaveBeenCalledWith(1);
    });
  });
});
