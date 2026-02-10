/**
 * Sopranos CLI - QMD Setup
 * Handles first-run installation of Bun and qmd
 */

import { spawn, execSync } from 'node:child_process';
import * as p from '@clack/prompts';
import { platform } from 'node:os';

/**
 * Get common paths where a command might be installed
 */
function getCommandPaths(cmd: string): string[] {
  const home = process.env.HOME || '';
  return [
    cmd, // Try PATH first
    `${home}/.bun/bin/${cmd}`,
    `/usr/local/bin/${cmd}`,
    `/opt/homebrew/bin/${cmd}`,
    `${home}/.local/bin/${cmd}`,
  ];
}

/**
 * Check if a command exists in PATH or common locations
 */
export async function commandExists(cmd: string): Promise<boolean> {
  const paths = getCommandPaths(cmd);
  
  for (const path of paths) {
    // For qmd, use 'status' command since --version returns non-zero
    const args = cmd === 'qmd' ? ['status'] : ['--version'];
    
    const exists = await new Promise<boolean>((resolve) => {
      const proc = spawn(path, args, {
        stdio: ['ignore', 'ignore', 'ignore'],
        timeout: 5000,
      });

      proc.on('error', () => resolve(false));
      proc.on('close', (code) => resolve(code === 0));
    });
    
    if (exists) return true;
  }
  
  return false;
}

/**
 * Check if Bun is installed
 */
export async function isBunInstalled(): Promise<boolean> {
  return commandExists('bun');
}

/**
 * Check if qmd is installed
 */
export async function isQmdInstalled(): Promise<boolean> {
  return commandExists('qmd');
}

/**
 * Install Bun using the official installer
 */
export async function installBun(): Promise<boolean> {
  const os = platform();
  
  if (os === 'win32') {
    p.log.error('Automatic Bun installation is not supported on Windows.');
    p.log.info('Please install Bun manually: https://bun.sh/docs/installation');
    return false;
  }

  p.log.info('Installing Bun...');
  
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', 'curl -fsSL https://bun.sh/install | bash'], {
      stdio: 'inherit',
      timeout: 120000,
    });

    proc.on('error', (err) => {
      p.log.error(`Failed to install Bun: ${err.message}`);
      resolve(false);
    });

    proc.on('close', (code) => {
      if (code === 0) {
        p.log.success('Bun installed successfully!');
        p.log.info('You may need to restart your terminal or run: source ~/.bashrc');
        resolve(true);
      } else {
        p.log.error(`Bun installation failed with code ${code}`);
        resolve(false);
      }
    });
  });
}


/**
 * Install qmd using Bun
 */
export async function installQmd(): Promise<boolean> {
  p.log.info('Installing qmd...');
  
  // Try to find bun in common locations
  const bunPaths = [
    'bun',
    `${process.env.HOME}/.bun/bin/bun`,
    '/usr/local/bin/bun',
  ];

  let bunPath = 'bun';
  for (const path of bunPaths) {
    try {
      execSync(`${path} --version`, { stdio: 'ignore' });
      bunPath = path;
      break;
    } catch {
      continue;
    }
  }

  return new Promise((resolve) => {
    const proc = spawn(bunPath, ['install', '-g', 'github:tobi/qmd'], {
      stdio: 'inherit',
      timeout: 300000, // 5 minutes for model downloads
    });

    proc.on('error', (err) => {
      p.log.error(`Failed to install qmd: ${err.message}`);
      resolve(false);
    });

    proc.on('close', (code) => {
      if (code === 0) {
        p.log.success('qmd installed successfully!');
        resolve(true);
      } else {
        p.log.error(`qmd installation failed with code ${code}`);
        resolve(false);
      }
    });
  });
}

/**
 * Interactive setup for qmd - prompts user to install if missing
 * Returns true if qmd is available, false otherwise
 */
export async function ensureQmdInstalled(): Promise<boolean> {
  // Check if qmd is already installed
  if (await isQmdInstalled()) {
    return true;
  }

  p.log.warn('qmd is required for documentation search but is not installed.');
  p.log.info('qmd is a local search engine for markdown docs: https://github.com/tobi/qmd');

  const shouldInstall = await p.confirm({
    message: 'Would you like to install qmd now?',
    initialValue: true,
  });

  if (p.isCancel(shouldInstall) || !shouldInstall) {
    p.log.info('Skipping qmd installation. Search features will be unavailable.');
    return false;
  }

  // Check if Bun is installed
  if (!(await isBunInstalled())) {
    p.log.info('qmd requires Bun runtime.');
    
    const shouldInstallBun = await p.confirm({
      message: 'Bun is not installed. Install it now?',
      initialValue: true,
    });

    if (p.isCancel(shouldInstallBun) || !shouldInstallBun) {
      p.log.info('Cannot install qmd without Bun.');
      return false;
    }

    const bunInstalled = await installBun();
    if (!bunInstalled) {
      return false;
    }
  }

  // Install qmd
  const qmdInstalled = await installQmd();
  return qmdInstalled;
}
