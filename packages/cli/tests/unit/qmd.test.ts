import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import {
  QmdClient,
  createQmdClient,
  getQmdClient,
  QmdNotInstalledError,
  NoDocsIndexedError,
  QmdCommandError,
} from '../../src/lib/qmd.js';

// Mock child_process
vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
  execSync: vi.fn(),
}));

// Mock qmd-setup module
vi.mock('../../src/lib/qmd-setup.js', () => ({
  isQmdInstalled: vi.fn(),
  ensureQmdInstalled: vi.fn(),
  isBunInstalled: vi.fn(),
  commandExists: vi.fn(),
}));

// Mock qmd-mcp module
vi.mock('../../src/lib/qmd-mcp.js', () => ({
  getQmdMcpClient: vi.fn(),
  disconnectQmdMcp: vi.fn(),
}));

import { isQmdInstalled } from '../../src/lib/qmd-setup.js';
import { getQmdMcpClient } from '../../src/lib/qmd-mcp.js';

const mockSpawn = spawn as Mock;
const mockIsQmdInstalled = isQmdInstalled as Mock;
const mockGetQmdMcpClient = getQmdMcpClient as Mock;

/**
 * Helper to create a mock process that emits events
 */
function createMockProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
  };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  return proc;
}

/**
 * Unit tests for QMD Integration
 * Tests Requirements: 3.5, 6.1, 6.3, 6.4
 */
describe('QMD Integration', () => {
  let testDir: string;

  beforeEach(async () => {
    testDir = join(tmpdir(), `sopranos-qmd-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
    vi.clearAllMocks();
  });

  afterEach(async () => {
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });


  describe('QmdClient.isInstalled', () => {
    it('should return true when qmd is installed', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const client = createQmdClient();
      const result = await client.isInstalled();
      
      expect(result).toBe(true);
      expect(mockIsQmdInstalled).toHaveBeenCalled();
    });

    it('should return false when qmd is not installed', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(false);

      const client = createQmdClient();
      const result = await client.isInstalled();
      
      expect(result).toBe(false);
    });
  });

  describe('QmdClient.addCollection', () => {
    it('should add collection successfully', async () => {
      await fs.writeFile(join(testDir, 'test.md'), '# Test Doc');
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValueOnce(mockProcess);

      const client = createQmdClient();
      const promise = client.addCollection(testDir, 'test-collection');

      // Use setTimeout to ensure the promise is set up before emitting
      await new Promise(resolve => setTimeout(resolve, 10));
      mockProcess.emit('close', 0);

      await promise;
      expect(mockSpawn).toHaveBeenCalledWith(
        'qmd',
        ['collection', 'add', testDir, '--name', 'test-collection'],
        expect.any(Object)
      );
    });

    it('should throw QmdNotInstalledError when qmd is not installed', async () => {
      await fs.writeFile(join(testDir, 'test.md'), '# Test Doc');
      mockIsQmdInstalled.mockResolvedValueOnce(false);

      const client = createQmdClient();
      await expect(client.addCollection(testDir)).rejects.toThrow(QmdNotInstalledError);
    });

    it('should throw NoDocsIndexedError when docs directory does not exist', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const client = createQmdClient();
      const nonExistentDir = join(testDir, 'non-existent');
      
      await expect(client.addCollection(nonExistentDir)).rejects.toThrow(NoDocsIndexedError);
    });
  });

  describe('QmdClient.embed', () => {
    it('should generate embeddings successfully', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValueOnce(mockProcess);

      const client = createQmdClient();
      const promise = client.embed();

      // Use setTimeout to ensure the promise is set up before emitting
      await new Promise(resolve => setTimeout(resolve, 10));
      mockProcess.emit('close', 0);

      await promise;
      expect(mockSpawn).toHaveBeenCalledWith('qmd', ['embed'], expect.any(Object));
    });

    it('should throw QmdNotInstalledError when qmd is not installed', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(false);

      const client = createQmdClient();
      await expect(client.embed()).rejects.toThrow(QmdNotInstalledError);
    });
  });


  describe('QmdClient.search', () => {
    it('should search via CLI and return results', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValueOnce(mockProcess);

      const client = createQmdClient();
      const promise = client.search('test query');

      // Use setTimeout to ensure the promise is set up before emitting
      await new Promise(resolve => setTimeout(resolve, 10));
      const results = JSON.stringify([
        { path: 'doc1.md', snippet: 'Test content', score: 0.95, title: 'Doc 1', docid: '#abc' },
        { path: 'doc2.md', snippet: 'More content', score: 0.85, title: 'Doc 2', docid: '#def' },
      ]);
      mockProcess.stdout.emit('data', Buffer.from(results));
      mockProcess.emit('close', 0);

      const searchResults = await promise;
      expect(searchResults).toHaveLength(2);
      expect(searchResults[0].file).toBe('doc1.md');
      expect(searchResults[0].snippet).toBe('Test content');
      expect(searchResults[0].score).toBe(0.95);
    });

    it('should use search command with correct arguments', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValueOnce(mockProcess);

      const client = createQmdClient();
      const promise = client.search('test query');

      // Use setTimeout to ensure the promise is set up before emitting
      await new Promise(resolve => setTimeout(resolve, 10));
      const results = JSON.stringify([
        { path: 'doc1.md', snippet: 'Test content', score: 0.95 },
      ]);
      mockProcess.stdout.emit('data', Buffer.from(results));
      mockProcess.emit('close', 0);

      await promise;
      expect(mockSpawn).toHaveBeenCalledWith(
        expect.stringContaining('qmd'),
        ['search', 'test query', '--json', '-n', '10'],
        expect.any(Object)
      );
    });

    it('should return empty array for no results', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const mockProcess = createMockProcess();
      mockSpawn.mockReturnValueOnce(mockProcess);

      const client = createQmdClient();
      const promise = client.search('nonexistent query');

      await new Promise(resolve => setTimeout(resolve, 10));
      mockProcess.stdout.emit('data', Buffer.from('[]'));
      mockProcess.emit('close', 0);

      const results = await promise;
      expect(results).toHaveLength(0);
    });

    it('should throw QmdNotInstalledError when qmd is not installed', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(false);

      const client = createQmdClient();
      await expect(client.search('test query')).rejects.toThrow(QmdNotInstalledError);
    });

    it('should throw NoDocsIndexedError when docs directory does not exist', async () => {
      mockIsQmdInstalled.mockResolvedValueOnce(true);

      const client = createQmdClient();
      const nonExistentDir = join(testDir, 'non-existent');
      
      await expect(client.search('test query', nonExistentDir)).rejects.toThrow(NoDocsIndexedError);
    });
  });

  describe('createQmdClient', () => {
    it('should create a QmdClient instance', () => {
      const client = createQmdClient();
      expect(client).toBeInstanceOf(QmdClient);
    });

    it('should accept custom options', () => {
      const mockLogger = vi.fn();
      const client = createQmdClient({
        timeout: 120000,
        logger: mockLogger,
        collectionName: 'custom-collection',
      });
      expect(client).toBeInstanceOf(QmdClient);
    });
  });

  describe('getQmdClient', () => {
    it('should return a QmdClient instance', () => {
      const client = getQmdClient();
      expect(client).toBeInstanceOf(QmdClient);
    });
  });

  describe('Error classes', () => {
    it('QmdNotInstalledError should have correct message', () => {
      const error = new QmdNotInstalledError();
      expect(error.name).toBe('QmdNotInstalledError');
      expect(error.message).toContain('qmd is not installed');
      expect(error.message).toContain('bun install -g github:tobi/qmd');
    });

    it('NoDocsIndexedError should have correct message', () => {
      const error = new NoDocsIndexedError();
      expect(error.name).toBe('NoDocsIndexedError');
      expect(error.message).toContain('No documentation indexed');
      expect(error.message).toContain('sopranos docs sync');
    });

    it('QmdCommandError should store exit code and stderr', () => {
      const error = new QmdCommandError('Command failed', 1, 'Error output');
      expect(error.name).toBe('QmdCommandError');
      expect(error.message).toBe('Command failed');
      expect(error.exitCode).toBe(1);
      expect(error.stderr).toBe('Error output');
    });
  });
});
