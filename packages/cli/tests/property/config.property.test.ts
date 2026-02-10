/**
 * Property-based tests for Configuration Persistence Round-Trip
 *
 * **Validates: Requirements 10.2**
 *
 * Property 14: Configuration Persistence Round-Trip
 * *For any* valid SopranosConfig object, saving it via Config_Manager and then
 * loading it SHALL produce an equivalent object with all fields preserved.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConfigManager, SopranosConfig, ConfigCorruptedError } from '../../src/lib/config.js';

/**
 * Arbitrary generator for valid email addresses
 */
const emailArb = fc.tuple(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789._+-'.split('')), { minLength: 1, maxLength: 20 }),
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')), { minLength: 1, maxLength: 10 }),
  fc.constantFrom('com', 'org', 'net', 'io', 'dev', 'co.uk', 'example.com')
).map(([local, domain, tld]) => `${local}@${domain}.${tld}`);

/**
 * Arbitrary generator for valid URLs
 */
const urlArb = fc.tuple(
  fc.constantFrom('https://', 'http://'),
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), { minLength: 1, maxLength: 20 }),
  fc.constantFrom('.com', '.org', '.net', '.io', '.dev'),
  fc.option(fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789/-_'.split('')), { minLength: 1, maxLength: 30 }), { nil: undefined })
).map(([protocol, domain, tld, path]) => `${protocol}${domain}${tld}${path ? `/${path}` : ''}`);

/**
 * Arbitrary generator for project IDs (format: proj_<alphanumeric>)
 */
const projectIdArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 8, maxLength: 24 }
).map(s => `proj_${s}`);

/**
 * Arbitrary generator for API keys (format: sk_<alphanumeric>)
 */
const apiKeyArb = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
  { minLength: 16, maxLength: 48 }
).map(s => `sk_${s}`);

/**
 * Arbitrary generator for project names
 * Includes unicode characters, special characters, and various string types
 */
const projectNameArb = fc.oneof(
  // Simple alphanumeric names
  fc.string({ minLength: 1, maxLength: 50 }),
  // Names with special characters
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_&@#!'.split('')), { minLength: 1, maxLength: 50 }),
  // Unicode names
  fc.unicodeString({ minLength: 1, maxLength: 30 }),
  // Names with quotes and HTML-like characters
  fc.constantFrom(
    'Test "Project" Name',
    "Project's Name",
    '<Project> & Co.',
    'Проект',
    '日本語プロジェクト',
    '🚀 Rocket Project 🎉',
    'Project\twith\ttabs',
    'Project\nwith\nnewlines'
  )
);

/**
 * Arbitrary generator for domain names
 */
const domainArb = fc.tuple(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), { minLength: 1, maxLength: 20 }),
  fc.constantFrom('.com', '.org', '.net', '.io', '.dev')
).map(([name, tld]) => `${name}${tld}`);

/**
 * Arbitrary generator for local file paths
 */
const localPathArb = fc.tuple(
  fc.constantFrom('/home/user', '/Users/user', '/tmp'),
  fc.array(
    fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_'.split('')), { minLength: 1, maxLength: 15 }),
    { minLength: 1, maxLength: 4 }
  )
).map(([base, parts]) => `${base}/${parts.join('/')}`);

/**
 * Arbitrary generator for ISO date strings or null
 */
const lastSyncedArb = fc.oneof(
  fc.constant(null),
  fc.date({ min: new Date('2020-01-01'), max: new Date('2030-12-31') })
    .map(d => d.toISOString())
);

/**
 * Arbitrary generator for valid SopranosConfig objects
 */
const sopranosConfigArb: fc.Arbitrary<SopranosConfig> = fc.record({
  version: fc.constant(1), // Currently only version 1 is supported
  project_id: projectIdArb,
  project_name: projectNameArb,
  api_key: apiKeyArb,
  server_url: urlArb,
  support_email: emailArb,
  docs: fc.record({
    type: fc.constant('mintlify' as const),
    url: urlArb,
    local_path: localPathArb,
    last_synced: lastSyncedArb,
  }),
  emailr: fc.record({
    domain: domainArb,
    inbound_address: emailArb,
  }),
});

describe('Property 14: Configuration Persistence Round-Trip', () => {
  let testDir: string;
  let configManager: ConfigManager;

  beforeEach(async () => {
    // Create a unique temp directory for each test
    testDir = join(tmpdir(), `sopranos-pbt-${Date.now()}-${Math.random().toString(36).slice(2)}`);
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

  /**
   * Property test: Save then load produces equivalent config
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig object, saving it via Config_Manager and then
   * loading it SHALL produce an equivalent object with all fields preserved.
   */
  it('should preserve all fields through save and load round-trip', async () => {
    await fc.assert(
      fc.asyncProperty(
        sopranosConfigArb,
        async (config) => {
          // Save the config
          await configManager.save(config);

          // Load it back
          const loaded = await configManager.load();

          // Verify all fields are preserved
          expect(loaded).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Multiple save/load cycles preserve data
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig object, multiple consecutive save/load cycles
   * SHALL produce equivalent objects each time.
   */
  it('should preserve data through multiple save/load cycles', async () => {
    await fc.assert(
      fc.asyncProperty(
        sopranosConfigArb,
        fc.integer({ min: 2, max: 5 }),
        async (config, cycles) => {
          let currentConfig = config;

          for (let i = 0; i < cycles; i++) {
            await configManager.save(currentConfig);
            currentConfig = await configManager.load();
          }

          // After multiple cycles, should still equal original
          expect(currentConfig).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Overwriting config preserves latest version
   *
   * **Validates: Requirements 10.2**
   *
   * For any two valid SopranosConfig objects, saving the second after the first
   * SHALL result in loading the second config.
   */
  it('should preserve latest config when overwriting', async () => {
    await fc.assert(
      fc.asyncProperty(
        sopranosConfigArb,
        sopranosConfigArb,
        async (config1, config2) => {
          // Save first config
          await configManager.save(config1);

          // Overwrite with second config
          await configManager.save(config2);

          // Load should return second config
          const loaded = await configManager.load();
          expect(loaded).toEqual(config2);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Null values in last_synced are preserved
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig with null last_synced, the null value
   * SHALL be preserved through save/load.
   */
  it('should preserve null values in optional fields', async () => {
    const configWithNullArb = sopranosConfigArb.map(config => ({
      ...config,
      docs: {
        ...config.docs,
        last_synced: null,
      },
    }));

    await fc.assert(
      fc.asyncProperty(
        configWithNullArb,
        async (config) => {
          await configManager.save(config);
          const loaded = await configManager.load();

          expect(loaded.docs.last_synced).toBeNull();
          expect(loaded).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Unicode strings are preserved
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig with unicode characters in string fields,
   * all unicode characters SHALL be preserved through save/load.
   */
  it('should preserve unicode characters in all string fields', async () => {
    const unicodeConfigArb = fc.record({
      version: fc.constant(1),
      project_id: projectIdArb,
      project_name: fc.unicodeString({ minLength: 1, maxLength: 50 }),
      api_key: apiKeyArb,
      server_url: urlArb,
      support_email: emailArb,
      docs: fc.record({
        type: fc.constant('mintlify' as const),
        url: urlArb,
        local_path: localPathArb,
        last_synced: lastSyncedArb,
      }),
      emailr: fc.record({
        domain: domainArb,
        inbound_address: emailArb,
      }),
    });

    await fc.assert(
      fc.asyncProperty(
        unicodeConfigArb,
        async (config) => {
          await configManager.save(config);
          const loaded = await configManager.load();

          expect(loaded.project_name).toBe(config.project_name);
          expect(loaded).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Special characters in strings are preserved
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig with special characters (quotes, HTML entities, etc.),
   * all special characters SHALL be preserved through save/load.
   */
  it('should preserve special characters in string fields', async () => {
    const specialCharsArb = fc.constantFrom(
      'Test "Project" with quotes',
      "Project's apostrophe",
      '<Project> & <Company>',
      'Path\\with\\backslashes',
      'Tab\there',
      'New\nline',
      'Carriage\rreturn',
      'Mixed\t\n\rwhitespace',
      '   Leading spaces',
      'Trailing spaces   ',
      '   Both sides   '
    );

    const specialConfigArb = sopranosConfigArb.chain(config =>
      specialCharsArb.map(specialName => ({
        ...config,
        project_name: specialName,
      }))
    );

    await fc.assert(
      fc.asyncProperty(
        specialConfigArb,
        async (config) => {
          await configManager.save(config);
          const loaded = await configManager.load();

          expect(loaded.project_name).toBe(config.project_name);
          expect(loaded).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty strings are preserved where valid
   *
   * **Validates: Requirements 10.2**
   *
   * Note: This test uses empty strings only in fields where they might be valid.
   * The config structure requires non-empty values for most fields.
   */
  it('should handle edge case string values correctly', async () => {
    // Test with minimal valid strings
    const minimalConfigArb = fc.record({
      version: fc.constant(1),
      project_id: fc.constant('proj_a'),
      project_name: fc.constant('a'),
      api_key: fc.constant('sk_a'),
      server_url: fc.constant('https://a.com'),
      support_email: fc.constant('a@a.com'),
      docs: fc.record({
        type: fc.constant('mintlify' as const),
        url: fc.constant('https://a.com'),
        local_path: fc.constant('/a'),
        last_synced: fc.oneof(fc.constant(null), fc.constant('2024-01-01T00:00:00.000Z')),
      }),
      emailr: fc.record({
        domain: fc.constant('a.com'),
        inbound_address: fc.constant('a@a.com'),
      }),
    });

    await fc.assert(
      fc.asyncProperty(
        minimalConfigArb,
        async (config) => {
          await configManager.save(config);
          const loaded = await configManager.load();

          expect(loaded).toEqual(config);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Nested object structure is preserved
   *
   * **Validates: Requirements 10.2**
   *
   * For any valid SopranosConfig, the nested structure (docs, emailr objects)
   * SHALL be preserved exactly through save/load.
   */
  it('should preserve nested object structure', async () => {
    await fc.assert(
      fc.asyncProperty(
        sopranosConfigArb,
        async (config) => {
          await configManager.save(config);
          const loaded = await configManager.load();

          // Verify nested docs object
          expect(loaded.docs).toBeDefined();
          expect(loaded.docs.type).toBe(config.docs.type);
          expect(loaded.docs.url).toBe(config.docs.url);
          expect(loaded.docs.local_path).toBe(config.docs.local_path);
          expect(loaded.docs.last_synced).toBe(config.docs.last_synced);

          // Verify nested emailr object
          expect(loaded.emailr).toBeDefined();
          expect(loaded.emailr.domain).toBe(config.emailr.domain);
          expect(loaded.emailr.inbound_address).toBe(config.emailr.inbound_address);

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});


/**
 * Property-based tests for Invalid Config Handling
 *
 * **Validates: Requirements 10.5**
 *
 * Property 15: Invalid Config Handling
 * *For any* config file containing invalid JSON, the Config_Manager SHALL return
 * an error rather than a partial or corrupted config object.
 */
describe('Property 15: Invalid Config Handling', () => {
  let testDir: string;
  let configManager: ConfigManager;

  beforeEach(async () => {
    // Create a unique temp directory for each test
    testDir = join(tmpdir(), `sopranos-pbt-invalid-${Date.now()}-${Math.random().toString(36).slice(2)}`);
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

  /**
   * Arbitrary generator for truncated JSON strings
   * Takes valid JSON and truncates it at random positions
   */
  const truncatedJsonArb = fc.tuple(
    sopranosConfigArb,
    fc.integer({ min: 1, max: 100 })
  ).map(([config, truncatePercent]) => {
    const validJson = JSON.stringify(config, null, 2);
    // Truncate at a percentage of the string length (but not at 100%)
    const truncateAt = Math.floor(validJson.length * (truncatePercent / 101));
    return validJson.slice(0, truncateAt);
  }).filter(s => {
    // Filter out strings that might accidentally be valid JSON
    try {
      JSON.parse(s);
      return false;
    } catch {
      return true;
    }
  });

  /**
   * Arbitrary generator for malformed JSON with syntax errors
   */
  const malformedJsonArb = fc.oneof(
    // Missing closing braces
    fc.constant('{"version": 1, "project_id": "proj_123"'),
    fc.constant('{"version": 1, "project_id": "proj_123", "docs": {"type": "mintlify"'),
    // Missing quotes around keys
    fc.constant('{version: 1, project_id: "proj_123"}'),
    // Trailing commas
    fc.constant('{"version": 1, "project_id": "proj_123",}'),
    fc.constant('{"version": 1, "project_id": "proj_123", "docs": {"type": "mintlify",}}'),
    // Single quotes instead of double quotes
    fc.constant("{'version': 1, 'project_id': 'proj_123'}"),
    // Missing colons
    fc.constant('{"version" 1, "project_id" "proj_123"}'),
    // Extra commas
    fc.constant('{"version": 1,, "project_id": "proj_123"}'),
    // Missing value
    fc.constant('{"version": , "project_id": "proj_123"}'),
    // Unquoted string values
    fc.constant('{"version": 1, "project_id": proj_123}'),
    // Comments (not valid in JSON)
    fc.constant('{"version": 1, /* comment */ "project_id": "proj_123"}'),
    fc.constant('{"version": 1, // comment\n"project_id": "proj_123"}'),
    // Invalid escape sequences
    fc.constant('{"version": 1, "project_id": "proj\\x123"}'),
    // Nested unclosed structures
    fc.constant('{"version": 1, "docs": {"type": "mintlify", "nested": {"deep":'),
    // Undefined (not valid JSON)
    fc.constant('undefined'),
    // NaN and Infinity (not valid JSON)
    fc.constant('{"version": NaN}'),
    fc.constant('{"version": Infinity}'),
    // Hex numbers (not valid JSON)
    fc.constant('{"version": 0x1}'),
    // Leading zeros (not valid JSON in strict mode)
    fc.constant('{"version": 01}')
  );

  /**
   * Arbitrary generator for random byte sequences
   * These should never parse as valid JSON
   */
  const randomBytesArb = fc.uint8Array({ minLength: 1, maxLength: 500 })
    .map(arr => Buffer.from(arr).toString('utf-8'))
    .filter(s => {
      // Filter out strings that might accidentally be valid JSON
      try {
        JSON.parse(s);
        return false;
      } catch {
        return true;
      }
    });

  /**
   * Arbitrary generator for empty or whitespace-only content
   */
  const emptyContentArb = fc.oneof(
    fc.constant(''),
    fc.constant(' '),
    fc.constant('\n'),
    fc.constant('\t'),
    fc.constant('   \n\t   '),
    fc.stringOf(fc.constantFrom(' ', '\n', '\t', '\r'), { minLength: 1, maxLength: 20 })
  );

  /**
   * Arbitrary generator for partial/incomplete JSON objects
   */
  const partialJsonArb = fc.oneof(
    // Just opening brace
    fc.constant('{'),
    fc.constant('{ '),
    // Opening brace with partial key
    fc.constant('{"ver'),
    fc.constant('{"version'),
    fc.constant('{"version":'),
    fc.constant('{"version": '),
    // Partial nested structure
    fc.constant('{"version": 1, "docs": {'),
    fc.constant('{"version": 1, "docs": {"type":'),
    // Missing closing brackets
    fc.constant('{"version": 1, "docs": {"type": "mintlify"}'),
    // Corrupted in the middle
    fc.constant('{"version": 1, "project_id": "proj_123", CORRUPTED "api_key": "sk_abc"}')
  );

  /**
   * Arbitrary generator for JSON with wrong structure (valid JSON but wrong schema)
   * Note: These are valid JSON but should still be handled gracefully
   */
  const wrongStructureJsonArb = fc.oneof(
    // Empty object
    fc.constant('{}'),
    // Missing required fields
    fc.constant('{"version": 1}'),
    fc.constant('{"version": 1, "project_id": "proj_123"}'),
    // Wrong types for fields
    fc.constant('{"version": "one", "project_id": 123}'),
    fc.constant('{"version": 1, "project_id": "proj_123", "docs": "not an object"}'),
    // Null values for required fields
    fc.constant('{"version": null, "project_id": null}')
  );

  /**
   * Combined arbitrary for all types of invalid JSON
   */
  const invalidJsonArb = fc.oneof(
    truncatedJsonArb,
    malformedJsonArb,
    randomBytesArb,
    emptyContentArb,
    partialJsonArb
  );

  /**
   * Property test: Invalid JSON throws ConfigCorruptedError
   *
   * **Validates: Requirements 10.5**
   *
   * For any config file containing invalid JSON, the Config_Manager SHALL
   * return an error rather than a partial or corrupted config object.
   */
  it('should throw ConfigCorruptedError for any invalid JSON content', async () => {
    await fc.assert(
      fc.asyncProperty(
        invalidJsonArb,
        async (invalidContent) => {
          // Write invalid content to config file
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, invalidContent, 'utf-8');

          // Attempt to load should throw ConfigCorruptedError
          let thrownError: Error | null = null;
          let loadedConfig: SopranosConfig | null = null;

          try {
            loadedConfig = await configManager.load();
          } catch (error) {
            thrownError = error as Error;
          }

          // Verify error was thrown
          expect(thrownError).not.toBeNull();
          expect(thrownError).toBeInstanceOf(ConfigCorruptedError);
          expect(thrownError?.name).toBe('ConfigCorruptedError');

          // Verify no partial config was returned
          expect(loadedConfig).toBeNull();

          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Truncated JSON always throws error
   *
   * **Validates: Requirements 10.5**
   *
   * For any valid config that is truncated at any position,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for truncated JSON at any position', async () => {
    await fc.assert(
      fc.asyncProperty(
        truncatedJsonArb,
        async (truncatedJson) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, truncatedJson, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Malformed JSON syntax always throws error
   *
   * **Validates: Requirements 10.5**
   *
   * For any JSON with syntax errors (missing quotes, trailing commas, etc.),
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for malformed JSON syntax', async () => {
    await fc.assert(
      fc.asyncProperty(
        malformedJsonArb,
        async (malformedJson) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, malformedJson, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Random bytes always throw error
   *
   * **Validates: Requirements 10.5**
   *
   * For any random byte sequence that is not valid JSON,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for random byte content', async () => {
    await fc.assert(
      fc.asyncProperty(
        randomBytesArb,
        async (randomBytes) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, randomBytes, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Empty files throw error
   *
   * **Validates: Requirements 10.5**
   *
   * For any empty or whitespace-only config file,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for empty or whitespace-only files', async () => {
    await fc.assert(
      fc.asyncProperty(
        emptyContentArb,
        async (emptyContent) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, emptyContent, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Partial JSON structures throw error
   *
   * **Validates: Requirements 10.5**
   *
   * For any partially written JSON structure,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for partial JSON structures', async () => {
    await fc.assert(
      fc.asyncProperty(
        partialJsonArb,
        async (partialJson) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, partialJson, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Error message suggests re-running init
   *
   * **Validates: Requirements 10.5**
   *
   * For any invalid JSON, the error message SHALL suggest
   * re-running `sopranos init` to reconfigure.
   */
  it('should include helpful error message suggesting init', async () => {
    await fc.assert(
      fc.asyncProperty(
        invalidJsonArb,
        async (invalidContent) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, invalidContent, 'utf-8');

          try {
            await configManager.load();
            // Should not reach here
            return false;
          } catch (error) {
            const err = error as ConfigCorruptedError;
            expect(err.message).toContain('init');
            expect(err.message.toLowerCase()).toMatch(/corrupt|reconfigure/i);
            return true;
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Binary data throws error
   *
   * **Validates: Requirements 10.5**
   *
   * For any binary data written to the config file,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for binary data', async () => {
    // Generate various binary patterns
    const binaryDataArb = fc.oneof(
      // Null bytes
      fc.constant(Buffer.from([0x00, 0x00, 0x00]).toString('utf-8')),
      // High bytes
      fc.constant(Buffer.from([0xFF, 0xFE, 0xFD]).toString('utf-8')),
      // Mixed binary
      fc.uint8Array({ minLength: 10, maxLength: 100 })
        .map(arr => Buffer.from(arr).toString('utf-8'))
    ).filter(s => {
      try {
        JSON.parse(s);
        return false;
      } catch {
        return true;
      }
    });

    await fc.assert(
      fc.asyncProperty(
        binaryDataArb,
        async (binaryData) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, binaryData, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Corrupted valid JSON (with injected garbage) throws error
   *
   * **Validates: Requirements 10.5**
   *
   * For any valid JSON that has garbage injected at random positions,
   * the Config_Manager SHALL throw ConfigCorruptedError.
   */
  it('should throw ConfigCorruptedError for JSON with injected garbage', async () => {
    const corruptedJsonArb = fc.tuple(
      sopranosConfigArb,
      fc.integer({ min: 5, max: 50 }), // Position percentage
      fc.stringOf(fc.constantFrom(...'!@#$%^&*()_+=[]{}|;:<>?/~`'.split('')), { minLength: 1, maxLength: 10 })
    ).map(([config, posPercent, garbage]) => {
      const validJson = JSON.stringify(config, null, 2);
      const insertPos = Math.floor(validJson.length * (posPercent / 100));
      return validJson.slice(0, insertPos) + garbage + validJson.slice(insertPos);
    }).filter(s => {
      try {
        JSON.parse(s);
        return false;
      } catch {
        return true;
      }
    });

    await fc.assert(
      fc.asyncProperty(
        corruptedJsonArb,
        async (corruptedJson) => {
          const configPath = join(testDir, 'config.json');
          await fs.writeFile(configPath, corruptedJson, 'utf-8');

          await expect(configManager.load()).rejects.toThrow(ConfigCorruptedError);
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});



