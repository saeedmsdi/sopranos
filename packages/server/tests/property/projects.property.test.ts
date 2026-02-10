/**
 * Property-based tests for project ID and API key uniqueness
 * 
 * **Validates: Requirements 2.4**
 * 
 * Property 1: Project ID and API Key Uniqueness
 * *For any* two projects created by the server, their project IDs SHALL be different 
 * AND their API keys SHALL be different.
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { generateId, generateApiKey } from '../../src/lib/db';

describe('Property 1: Project ID and API Key Uniqueness', () => {
  /**
   * Property test: All generated project IDs are unique
   * 
   * **Validates: Requirements 2.4**
   * 
   * For any N projects created, all N project IDs SHALL be different.
   */
  it('should generate unique project IDs for any number of projects', () => {
    fc.assert(
      fc.property(
        // Generate a count between 2 and 100 projects
        fc.integer({ min: 2, max: 100 }),
        (count) => {
          const ids = new Set<string>();
          
          for (let i = 0; i < count; i++) {
            ids.add(generateId());
          }
          
          // All IDs should be unique - set size should equal count
          return ids.size === count;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: All generated API keys are unique
   * 
   * **Validates: Requirements 2.4**
   * 
   * For any N projects created, all N API keys SHALL be different.
   */
  it('should generate unique API keys for any number of projects', () => {
    fc.assert(
      fc.property(
        // Generate a count between 2 and 100 projects
        fc.integer({ min: 2, max: 100 }),
        (count) => {
          const apiKeys = new Set<string>();
          
          for (let i = 0; i < count; i++) {
            apiKeys.add(generateApiKey());
          }
          
          // All API keys should be unique - set size should equal count
          return apiKeys.size === count;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Project IDs and API keys are mutually unique
   * 
   * **Validates: Requirements 2.4**
   * 
   * For any two projects, their IDs SHALL be different AND their API keys SHALL be different.
   * This tests that both uniqueness properties hold simultaneously.
   */
  it('should generate unique IDs AND unique API keys simultaneously for any number of projects', () => {
    fc.assert(
      fc.property(
        // Generate a count between 2 and 100 projects
        fc.integer({ min: 2, max: 100 }),
        (count) => {
          const ids = new Set<string>();
          const apiKeys = new Set<string>();
          
          for (let i = 0; i < count; i++) {
            ids.add(generateId());
            apiKeys.add(generateApiKey());
          }
          
          // Both IDs and API keys should be unique
          return ids.size === count && apiKeys.size === count;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Generated IDs follow UUID v4 format
   * 
   * **Validates: Requirements 2.4**
   * 
   * All generated project IDs SHALL be valid UUID v4 format.
   */
  it('should generate valid UUID v4 format for all project IDs', () => {
    const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        (count) => {
          for (let i = 0; i < count; i++) {
            const id = generateId();
            if (!uuidV4Regex.test(id)) {
              return false;
            }
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Property test: Generated API keys follow expected format
   * 
   * **Validates: Requirements 2.4**
   * 
   * All generated API keys SHALL have "sk_" prefix followed by 32 hex characters.
   */
  it('should generate valid API key format for all API keys', () => {
    const apiKeyRegex = /^sk_[0-9a-f]{32}$/;
    
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        (count) => {
          for (let i = 0; i < count; i++) {
            const apiKey = generateApiKey();
            if (!apiKeyRegex.test(apiKey)) {
              return false;
            }
          }
          return true;
        }
      ),
      { numRuns: 100 }
    );
  });
});
