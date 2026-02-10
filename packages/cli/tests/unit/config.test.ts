import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  ConfigManager,
  ConfigNotFoundError,
  ConfigCorruptedError,
  SopranosConfig,
} from '../../src/lib/config.js';

/**
 * Unit tests for ConfigManager
 * Tests Requirements: 10.1, 10.2, 10.3, 10.4, 10.5
 */
describe('ConfigManager', () => {
  let testDir: string;
  let configManager: ConfigManager;

  // Create a valid test config
  const createValidConfig = (): SopranosConfig => ({
    version: 1,
    project_id: 'proj_123',
    project_name: 'Test Project',
    api_key: 'sk_test_abc123',
    server_url: 'https://api.sopranos.dev',
    support_email: 'support@example.com',
    docs: {
      type: 'mintlify',
      url: 'https://docs.example.com',
      local_path: '/path/to/docs',
      last_synced: '2024-01-01T00:00:00Z',
    },
    emailr: {
      domain: 'example.com',
      inbound_address: 'support@inbound.emailr.dev',
    },
  });

  beforeEach(async () => {
    // Create a unique temp directory for each test
    testDir = join(tmpdir(), `sopranos-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testDir, { recursive: true });
    configManager = new ConfigManager(testDir);
  });

  afterEach(async () => {
    // Clean up test directory
    try {
      await fs.rm(testDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  describe('getConfigPath', () => {
    it('should return the correct config path', () => {
      const expectedPath = join(testDir, 'config.json');
      expect(configManager.getConfigPath()).toBe(expectedPath);
    });
  });

  describe('getConfigDir', () => {
    it('should return the correct config directory', () => {
      expect(configManager.getConfigDir()).toBe(testDir);
    });
  });

  describe('ensureConfigDir', () => {
    it('should create the config directory if it does not exist', async () => {
      const newDir = join(testDir, 'nested', 'config');
      const manager = new ConfigManager(newDir);
      
      await manager.ensureConfigDir();
      
      const stats = await fs.stat(newDir);
      expect(stats.isDirectory()).toBe(true);
    });

    it('should not throw if directory already exists', async () => {
      await configManager.ensureConfigDir();
      // Call again - should not throw
      await expect(configManager.ensureConfigDir()).resolves.not.toThrow();
    });
  });

  describe('load', () => {
    /**
     * Requirement 10.1: THE Config_Manager SHALL read configuration from ~/.sopranos/config.json
     */
    it('should load a valid config file', async () => {
      const config = createValidConfig();
      const configPath = join(testDir, 'config.json');
      await fs.writeFile(configPath, JSON.stringify(config, null, 2));

      const loaded = await configManager.load();

      expect(loaded).toEqual(config);
    });

    /**
     * Requirement 10.3: WHEN no configuration exists, THE CLI SHALL prompt the user to run `sopranos init`
     */
    it('should throw ConfigNotFoundError when config file does not exist', async () => {
      await expect(configManager.load()).rejects.toThrow(ConfigNotFoundError);
      await expect(configManager.load()).rejects.toThrow(
        'No project configured. Run `sopranos init` to get started.'
      );
    });

    /**
     * Requirement 10.5: IF the config file is corrupted or invalid JSON, 
     * THEN THE Config_Manager SHALL display an error and suggest re-running init
     */
    it('should throw ConfigCorruptedError for invalid JSON', async () => {
      const configPath = join(testDir, 'config.json');
      await fs.writeFile(configPath, 'not valid json {{{');

      await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
      await expect(configManager.load()).rejects.toThrow(
        'Config file is corrupted. Run `sopranos init` to reconfigure.'
      );
    });

    it('should throw ConfigCorruptedError for truncated JSON', async () => {
      const configPath = join(testDir, 'config.json');
      await fs.writeFile(configPath, '{"version": 1, "project_id":');

      await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
    });

    it('should throw ConfigCorruptedError for empty file', async () => {
      const configPath = join(testDir, 'config.json');
      await fs.writeFile(configPath, '');

      await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
    });
  });

  describe('save', () => {
    /**
     * Requirement 10.2: THE Config_Manager SHALL write configuration with 
     * project_id, api_key, server_url, and docs settings
     */
    it('should save config with all required fields', async () => {
      const config = createValidConfig();

      await configManager.save(config);

      const content = await fs.readFile(join(testDir, 'config.json'), 'utf-8');
      const saved = JSON.parse(content);
      
      expect(saved.project_id).toBe(config.project_id);
      expect(saved.api_key).toBe(config.api_key);
      expect(saved.server_url).toBe(config.server_url);
      expect(saved.docs).toEqual(config.docs);
    });

    /**
     * Requirement 10.4: THE Config_File SHALL store the API key with 
     * appropriate file permissions (readable only by owner)
     */
    it('should set file permissions to 0600', async () => {
      const config = createValidConfig();

      await configManager.save(config);

      const stats = await fs.stat(join(testDir, 'config.json'));
      // Check that only owner has read/write permissions (0600 = 384 in decimal)
      // On some systems, the mode includes file type bits, so we mask with 0o777
      const permissions = stats.mode & 0o777;
      expect(permissions).toBe(0o600);
    });

    it('should create config directory if it does not exist', async () => {
      const newDir = join(testDir, 'new-config-dir');
      const manager = new ConfigManager(newDir);
      const config = createValidConfig();

      await manager.save(config);

      const stats = await fs.stat(newDir);
      expect(stats.isDirectory()).toBe(true);
    });

    it('should overwrite existing config file', async () => {
      const config1 = createValidConfig();
      config1.project_name = 'First Project';
      
      const config2 = createValidConfig();
      config2.project_name = 'Second Project';

      await configManager.save(config1);
      await configManager.save(config2);

      const loaded = await configManager.load();
      expect(loaded.project_name).toBe('Second Project');
    });

    it('should format JSON with indentation', async () => {
      const config = createValidConfig();

      await configManager.save(config);

      const content = await fs.readFile(join(testDir, 'config.json'), 'utf-8');
      // Check that the JSON is formatted (contains newlines and spaces)
      expect(content).toContain('\n');
      expect(content).toContain('  '); // 2-space indentation
    });
  });

  describe('exists', () => {
    it('should return true when config file exists', async () => {
      const config = createValidConfig();
      await configManager.save(config);

      const exists = await configManager.exists();

      expect(exists).toBe(true);
    });

    it('should return false when config file does not exist', async () => {
      const exists = await configManager.exists();

      expect(exists).toBe(false);
    });
  });

  describe('round-trip', () => {
    /**
     * Test that saving and loading produces equivalent config
     * This validates the config persistence works correctly
     */
    it('should preserve all fields through save and load', async () => {
      const config = createValidConfig();

      await configManager.save(config);
      const loaded = await configManager.load();

      expect(loaded).toEqual(config);
    });

    it('should preserve null values', async () => {
      const config = createValidConfig();
      config.docs.last_synced = null;

      await configManager.save(config);
      const loaded = await configManager.load();

      expect(loaded.docs.last_synced).toBeNull();
    });

    it('should preserve special characters in strings', async () => {
      const config = createValidConfig();
      config.project_name = 'Test "Project" with <special> & chars';
      config.support_email = 'support+test@example.com';

      await configManager.save(config);
      const loaded = await configManager.load();

      expect(loaded.project_name).toBe(config.project_name);
      expect(loaded.support_email).toBe(config.support_email);
    });

    it('should preserve unicode characters', async () => {
      const config = createValidConfig();
      config.project_name = 'Проект 日本語 🚀';

      await configManager.save(config);
      const loaded = await configManager.load();

      expect(loaded.project_name).toBe(config.project_name);
    });
  });
});
