/**
 * Sopranos CLI - Docs Command
 * Manage documentation downloading and indexing
 *
 * Requirements:
 * - 3.8: WHEN `sopranos docs sync` is run, THE Doc_Downloader SHALL re-download and re-index all documentation
 */

import { Command } from 'commander';
import * as p from '@clack/prompts';
import {
  ConfigManager,
  ConfigNotFoundError,
  ConfigCorruptedError,
  type SopranosConfig,
} from '../lib/config.js';
import {
  DocDownloader,
  SitemapFetchError,
  SitemapParseError,
} from '../lib/docs.js';
import {
  QmdClient,
  QmdNotInstalledError,
  QmdCommandError,
} from '../lib/qmd.js';
import { ensureQmdInstalled } from '../lib/qmd-setup.js';

/**
 * Run the docs sync operation
 * 1. Load config to get docs URL and project slug
 * 2. Fetch sitemap from docs URL
 * 3. Download all pages to ~/.sopranos/docs/<project-slug>/
 * 4. Index the docs directory with qmd
 * 5. Update config with last_synced timestamp
 * 6. Display progress and summary to user
 */
async function runDocsSync(): Promise<void> {
  const configManager = new ConfigManager();
  const docDownloader = new DocDownloader({
    logger: (msg) => p.log.warn(msg),
  });
  const qmdClient = new QmdClient({
    logger: (msg) => p.log.info(msg),
  });

  p.intro('📚 Sopranos Documentation Sync');

  // Step 1: Load configuration
  let config: SopranosConfig;
  try {
    config = await configManager.load();
  } catch (error) {
    if (error instanceof ConfigNotFoundError) {
      p.log.error('No project configured. Run `sopranos init` to get started.');
      p.outro('Sync failed.');
      process.exit(1);
    }
    if (error instanceof ConfigCorruptedError) {
      p.log.error('Config file is corrupted. Run `sopranos init` to reconfigure.');
      p.outro('Sync failed.');
      process.exit(1);
    }
    throw error;
  }

  // Check if docs URL is configured
  if (!config.docs.url || config.docs.url.trim().length === 0) {
    p.log.error('No documentation URL configured.');
    p.log.info('Run `sopranos init` to configure your documentation URL.');
    p.outro('Sync failed.');
    process.exit(1);
  }

  const docsUrl = config.docs.url;
  const docsLocalPath = config.docs.local_path;

  p.log.info(`Documentation URL: ${docsUrl}`);
  p.log.info(`Local path: ${docsLocalPath}`);

  // Step 2: Fetch sitemap
  const sitemapSpinner = p.spinner();
  sitemapSpinner.start('Fetching sitemap...');

  let urls: string[];
  try {
    urls = await docDownloader.fetchSitemap(docsUrl);
    sitemapSpinner.stop(`Found ${urls.length} pages in sitemap`);
  } catch (error) {
    sitemapSpinner.stop('Failed to fetch sitemap');

    if (error instanceof SitemapFetchError) {
      p.log.error(`Could not fetch sitemap from ${docsUrl}`);
      p.log.info('Check that the documentation URL is correct and accessible.');
    } else if (error instanceof SitemapParseError) {
      p.log.error('Invalid sitemap XML format.');
      p.log.info('The documentation site may not have a valid sitemap.xml.');
    } else {
      p.log.error(`Unexpected error: ${(error as Error).message}`);
    }

    p.outro('Sync failed.');
    process.exit(1);
  }

  if (urls.length === 0) {
    p.log.warn('No pages found in sitemap.');
    p.outro('Sync completed with no pages to download.');
    return;
  }

  // Step 3: Download all pages
  const downloadSpinner = p.spinner();
  downloadSpinner.start(`Downloading ${urls.length} pages...`);

  let downloadResult;
  try {
    downloadResult = await docDownloader.downloadAll(urls, docsLocalPath);
    downloadSpinner.stop(
      `Downloaded ${downloadResult.success} pages (${downloadResult.failed} failed)`
    );
  } catch (error) {
    downloadSpinner.stop('Failed to download pages');
    p.log.error(`Download error: ${(error as Error).message}`);
    p.outro('Sync failed.');
    process.exit(1);
  }

  // Show download errors if any
  if (downloadResult.errors.length > 0) {
    p.log.warn(`${downloadResult.errors.length} pages failed to download:`);
    // Show first 5 errors
    const errorsToShow = downloadResult.errors.slice(0, 5);
    for (const err of errorsToShow) {
      p.log.warn(`  - ${err.url}: ${err.error}`);
    }
    if (downloadResult.errors.length > 5) {
      p.log.warn(`  ... and ${downloadResult.errors.length - 5} more`);
    }
  }

  // Step 4: Index with qmd
  const indexSpinner = p.spinner();
  
  // First ensure qmd is installed
  const qmdInstalled = await ensureQmdInstalled();
  
  if (!qmdInstalled) {
    p.log.warn('qmd is not installed. Documentation was downloaded but not indexed.');
    p.log.info('Search features will be unavailable until qmd is installed.');
  } else {
    indexSpinner.start('Indexing documentation with qmd...');

    try {
      await qmdClient.index(docsLocalPath);
      indexSpinner.stop('Documentation indexed successfully');
    } catch (error) {
      indexSpinner.stop('Failed to index documentation');

      if (error instanceof QmdNotInstalledError) {
        p.log.error('qmd is not installed.');
        p.log.info('Install it with: bun install -g github:tobi/qmd');
        p.log.info('Documentation was downloaded but not indexed.');
      } else if (error instanceof QmdCommandError) {
        p.log.error(`qmd indexing failed: ${error.message}`);
        if (error.stderr) {
          p.log.info(`Details: ${error.stderr}`);
        }
        p.log.info('Documentation was downloaded but indexing failed.');
      } else {
        p.log.error(`Unexpected error: ${(error as Error).message}`);
      }

      // Don't exit - we still want to update the config with download timestamp
      p.log.warn('Continuing without indexing...');
    }
  }

  // Step 5: Update config with last_synced timestamp
  const now = new Date().toISOString();
  config.docs.last_synced = now;

  try {
    await configManager.save(config);
    p.log.success('Configuration updated with sync timestamp');
  } catch (error) {
    p.log.warn(`Failed to update config: ${(error as Error).message}`);
  }

  // Step 6: Display summary
  p.note(
    [
      `Pages downloaded: ${downloadResult.success}`,
      `Pages failed: ${downloadResult.failed}`,
      `Local path: ${docsLocalPath}`,
      `Last synced: ${now}`,
    ].join('\n'),
    'Sync Summary'
  );

  p.outro('📚 Documentation sync complete!');
}

/**
 * Create the docs command with subcommands
 */
export function createDocsCommand(): Command {
  const command = new Command('docs')
    .description('Manage documentation');

  // Add sync subcommand
  command
    .command('sync')
    .description('Re-download and re-index all documentation')
    .action(async () => {
      await runDocsSync();
    });

  return command;
}
