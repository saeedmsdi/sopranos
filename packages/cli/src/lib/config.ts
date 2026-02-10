import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

/**
 * Configuration structure for Sopranos CLI
 * Stored at ~/.sopranos/config.json
 */
export interface SopranosConfig {
  version: number;
  project_id: string;
  project_name: string;
  api_key: string;
  server_url: string;
  support_email: string;
  docs: {
    type: 'mintlify';
    url: string;
    local_path: string;
    last_synced: string | null;
  };
  emailr: {
    domain: string;
    inbound_address: string;
  };
}

/**
 * Error thrown when config file contains invalid JSON
 */
export class ConfigCorruptedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigCorruptedError';
  }
}

/**
 * Error thrown when config file does not exist
 */
export class ConfigNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigNotFoundError';
  }
}

/**
 * Config Manager for Sopranos CLI
 * Handles reading/writing configuration from ~/.sopranos/config.json
 * 
 * Requirements:
 * - 10.1: Read configuration from ~/.sopranos/config.json
 * - 10.2: Write configuration with project_id, api_key, server_url, and docs settings
 * - 10.3: When no configuration exists, prompt user to run `sopranos init`
 * - 10.4: Store API key with appropriate file permissions (readable only by owner)
 * - 10.5: If config file is corrupted or invalid JSON, display error and suggest re-running init
 */
export class ConfigManager {
  private configDir: string;
  private configPath: string;

  constructor(configDir?: string) {
    this.configDir = configDir ?? join(homedir(), '.sopranos');
    this.configPath = join(this.configDir, 'config.json');
  }

  /**
   * Get the path to the config file
   */
  getConfigPath(): string {
    return this.configPath;
  }

  /**
   * Get the path to the config directory
   */
  getConfigDir(): string {
    return this.configDir;
  }

  /**
   * Ensure the config directory exists
   * Creates ~/.sopranos/ if it doesn't exist
   */
  async ensureConfigDir(): Promise<void> {
    try {
      await fs.mkdir(this.configDir, { recursive: true, mode: 0o700 });
    } catch (error) {
      // Directory already exists is fine
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }

  /**
   * Load configuration from ~/.sopranos/config.json
   * 
   * @returns The loaded config, or null if file doesn't exist
   * @throws ConfigCorruptedError if the file contains invalid JSON
   * @throws ConfigNotFoundError if the file doesn't exist
   */
  async load(): Promise<SopranosConfig> {
    let content: string;
    
    try {
      content = await fs.readFile(this.configPath, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new ConfigNotFoundError(
          'No project configured. Run `sopranos init` to get started.'
        );
      }
      throw error;
    }

    try {
      const config = JSON.parse(content) as SopranosConfig;
      return config;
    } catch {
      throw new ConfigCorruptedError(
        'Config file is corrupted. Run `sopranos init` to reconfigure.'
      );
    }
  }

  /**
   * Save configuration to ~/.sopranos/config.json
   * Sets file permissions to 0600 (readable only by owner) for security
   * 
   * @param config The configuration to save
   */
  async save(config: SopranosConfig): Promise<void> {
    // Ensure the config directory exists
    await this.ensureConfigDir();

    const content = JSON.stringify(config, null, 2);
    
    // Write the file
    await fs.writeFile(this.configPath, content, { encoding: 'utf-8' });
    
    // Set permissions to 0600 (owner read/write only)
    // This ensures the API key is protected (Requirement 10.4)
    await fs.chmod(this.configPath, 0o600);
  }

  /**
   * Check if a config file exists
   */
  async exists(): Promise<boolean> {
    try {
      await fs.access(this.configPath);
      return true;
    } catch {
      return false;
    }
  }
}

// Default singleton instance
let defaultConfigManager: ConfigManager | null = null;

/**
 * Get the default ConfigManager instance
 */
export function getConfigManager(): ConfigManager {
  if (!defaultConfigManager) {
    defaultConfigManager = new ConfigManager();
  }
  return defaultConfigManager;
}

/**
 * Create a new ConfigManager with a custom config directory
 * Useful for testing
 */
export function createConfigManager(configDir: string): ConfigManager {
  return new ConfigManager(configDir);
}
