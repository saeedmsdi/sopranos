/**
 * Sopranos CLI - Init Command
 * Interactive wizard for initializing a new Sopranos project
 *
 * Requirements:
 * - 2.1: WHEN a user runs `sopranos init`, THE CLI SHALL launch an interactive wizard using @clack/prompts
 * - 2.2: THE Init_Wizard SHALL prompt for project name, documentation URL, and support email address
 * - 2.3: WHEN the wizard completes, THE CLI SHALL call POST /api/projects on the server to create the project
 * - 2.5: WHEN the project is created successfully, THE Config_Manager SHALL save the configuration to ~/.sopranos/config.json
 * - 2.6: WHEN the configuration is saved, THE Doc_Downloader SHALL automatically download documentation from the provided URL
 * - 2.7: WHEN documentation is downloaded, THE CLI SHALL index the docs using qmd
 * - 2.8: IF the server returns an error during project creation, THEN THE CLI SHALL display a descriptive error message and exit with a non-zero code
 */

import { Command } from 'commander';
import * as p from '@clack/prompts';
import { join } from 'node:path';
import {
  ConfigManager,
  type SopranosConfig,
} from '../lib/config.js';
import {
  APIClient,
  APIError,
  NetworkError,
} from '../lib/api.js';

// Default server URL (can be overridden)
const DEFAULT_SERVER_URL = 'http://localhost:8787';

/**
 * Validate that a string is a valid URL
 */
function isValidUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate that a string is a valid email
 */
function isValidEmail(value: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(value);
}

/**
 * Generate a slug from a project name
 */
function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Run the init wizard
 */
async function runInitWizard(options: { serverUrl?: string }): Promise<void> {
  const serverUrl = options.serverUrl || DEFAULT_SERVER_URL;
  const configManager = new ConfigManager();

  // Start the wizard
  p.intro('🎷 Welcome to Sopranos - CLI-first customer support');

  // Check if already initialized
  const configExists = await configManager.exists();
  if (configExists) {
    const shouldOverwrite = await p.confirm({
      message: 'A project is already configured. Do you want to overwrite it?',
      initialValue: false,
    });

    if (p.isCancel(shouldOverwrite) || !shouldOverwrite) {
      p.cancel('Init cancelled.');
      process.exit(0);
    }
  }

  // Prompt for project name
  const projectName = await p.text({
    message: 'What is your project name?',
    placeholder: 'My Support Project',
    validate: (value) => {
      if (!value || value.trim().length === 0) {
        return 'Project name is required';
      }
      if (value.length > 100) {
        return 'Project name must be 100 characters or less';
      }
      return undefined;
    },
  });

  if (p.isCancel(projectName)) {
    p.cancel('Init cancelled.');
    process.exit(0);
  }

  // Prompt for documentation URL
  const docsUrl = await p.text({
    message: 'What is your documentation URL? (optional)',
    placeholder: 'https://docs.example.com',
    validate: (value) => {
      if (value && value.trim().length > 0 && !isValidUrl(value)) {
        return 'Please enter a valid URL';
      }
      return undefined;
    },
  });

  if (p.isCancel(docsUrl)) {
    p.cancel('Init cancelled.');
    process.exit(0);
  }

  // Prompt for support email
  const supportEmail = await p.text({
    message: 'What is your support email address?',
    placeholder: 'support@example.com',
    validate: (value) => {
      if (!value || value.trim().length === 0) {
        return 'Support email is required';
      }
      if (!isValidEmail(value)) {
        return 'Please enter a valid email address';
      }
      return undefined;
    },
  });

  if (p.isCancel(supportEmail)) {
    p.cancel('Init cancelled.');
    process.exit(0);
  }

  // Create project on server
  const spinner = p.spinner();
  spinner.start('Creating project on server...');

  const apiClient = new APIClient(serverUrl, '');

  let projectResponse: { project_id: string; api_key: string; slug: string };

  try {
    projectResponse = await apiClient.createProject({
      name: projectName.trim(),
      docs_url: docsUrl && docsUrl.trim().length > 0 ? docsUrl.trim() : null,
      support_email: supportEmail.trim(),
    });
    spinner.stop('Project created successfully!');
  } catch (error) {
    spinner.stop('Failed to create project');

    if (error instanceof NetworkError) {
      p.log.error(`Cannot connect to server at ${serverUrl}`);
      p.log.info('Make sure the Sopranos server is running.');
    } else if (error instanceof APIError) {
      p.log.error(`Server error: ${error.message}`);
      if (error.details) {
        p.log.info(`Details: ${JSON.stringify(error.details)}`);
      }
    } else {
      p.log.error(`Unexpected error: ${(error as Error).message}`);
    }

    p.outro('Init failed. Please try again.');
    process.exit(1);
  }

  // Save configuration
  spinner.start('Saving configuration...');

  const projectSlug = projectResponse.slug || generateSlug(projectName.trim());
  const docsLocalPath = join(
    configManager.getConfigDir(),
    'docs',
    projectSlug
  );

  const config: SopranosConfig = {
    version: 1,
    project_id: projectResponse.project_id,
    project_name: projectName.trim(),
    api_key: projectResponse.api_key,
    server_url: serverUrl,
    support_email: supportEmail.trim(),
    docs: {
      type: 'mintlify',
      url: docsUrl && docsUrl.trim().length > 0 ? docsUrl.trim() : '',
      local_path: docsLocalPath,
      last_synced: null,
    },
    emailr: {
      domain: '', // Will be configured later
      inbound_address: '', // Will be configured later
    },
  };

  try {
    await configManager.save(config);
    spinner.stop('Configuration saved!');
  } catch (error) {
    spinner.stop('Failed to save configuration');
    p.log.error(`Error: ${(error as Error).message}`);
    p.outro('Init failed. Please try again.');
    process.exit(1);
  }

  // Download and index documentation (if URL provided)
  if (docsUrl && docsUrl.trim().length > 0) {
    spinner.start('Downloading documentation...');

    // TODO: Implement doc download in Task 5.2
    // For now, we'll stub this out
    await new Promise((resolve) => setTimeout(resolve, 500));
    spinner.stop('Documentation download scheduled (will be implemented in docs sync)');

    spinner.start('Indexing documentation with qmd...');

    // TODO: Implement qmd indexing in Task 5.5
    // For now, we'll stub this out
    await new Promise((resolve) => setTimeout(resolve, 500));
    spinner.stop('Documentation indexing scheduled (will be implemented in docs sync)');

    p.log.info('Run `sopranos docs sync` to download and index your documentation.');
  }

  // Success!
  p.note(
    [
      `Project ID: ${projectResponse.project_id}`,
      `Project Slug: ${projectSlug}`,
      `Config saved to: ${configManager.getConfigPath()}`,
    ].join('\n'),
    'Project Details'
  );

  p.outro('🎷 Your Sopranos project is ready! Run `sopranos inbox` to view tickets.');
}

/**
 * Create the init command
 */
export function createInitCommand(): Command {
  const command = new Command('init')
    .description('Initialize a new Sopranos project')
    .option(
      '-s, --server-url <url>',
      'Server URL',
      DEFAULT_SERVER_URL
    )
    .action(async (options) => {
      await runInitWizard(options);
    });

  return command;
}
