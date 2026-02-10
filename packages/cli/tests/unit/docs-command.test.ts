/**
 * Unit tests for the docs command
 * Tests the sopranos docs sync command functionality
 *
 * Requirements:
 * - 3.8: WHEN `sopranos docs sync` is run, THE Doc_Downloader SHALL re-download and re-index all documentation
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDocsCommand } from '../../src/commands/docs.js';

// Mock the dependencies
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

vi.mock('../../src/lib/docs.js', () => ({
  DocDownloader: vi.fn(),
  SitemapFetchError: class SitemapFetchError extends Error {
    constructor(url: string, message: string) {
      super(message);
      this.name = 'SitemapFetchError';
    }
  },
  SitemapParseError: class SitemapParseError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'SitemapParseError';
    }
  },
}));

vi.mock('../../src/lib/qmd.js', () => ({
  QmdClient: vi.fn(),
  QmdNotInstalledError: class QmdNotInstalledError extends Error {
    constructor() {
      super('qmd is not installed');
      this.name = 'QmdNotInstalledError';
    }
  },
  QmdCommandError: class QmdCommandError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'QmdCommandError';
    }
  },
}));

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
  spinner: vi.fn(() => ({
    start: vi.fn(),
    stop: vi.fn(),
  })),
  note: vi.fn(),
}));

describe('createDocsCommand', () => {
  it('should create a docs command with sync subcommand', () => {
    const command = createDocsCommand();

    expect(command.name()).toBe('docs');
    expect(command.description()).toBe('Manage documentation');

    // Check that sync subcommand exists
    const syncCommand = command.commands.find((cmd) => cmd.name() === 'sync');
    expect(syncCommand).toBeDefined();
    expect(syncCommand?.description()).toBe('Re-download and re-index all documentation');
  });

  it('should have the correct command structure', () => {
    const command = createDocsCommand();

    // The docs command should have subcommands
    expect(command.commands.length).toBeGreaterThan(0);

    // Verify sync is a subcommand
    const subcommandNames = command.commands.map((cmd) => cmd.name());
    expect(subcommandNames).toContain('sync');
  });
});

describe('docs sync command structure', () => {
  it('should be callable as sopranos docs sync', () => {
    const docsCommand = createDocsCommand();
    const syncCommand = docsCommand.commands.find((cmd) => cmd.name() === 'sync');

    expect(syncCommand).toBeDefined();
    expect(syncCommand?.name()).toBe('sync');
  });
});
