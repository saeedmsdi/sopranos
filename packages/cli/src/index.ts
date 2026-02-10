#!/usr/bin/env node

import { Command } from 'commander';
import { createInitCommand } from './commands/init.js';
import { createDocsCommand } from './commands/docs.js';
import { createInboxCommand } from './commands/inbox.js';
import { createSearchCommand } from './commands/search.js';
import { createReplyCommand } from './commands/reply.js';
import { createSendCommand } from './commands/send.js';
import { createPullCommand } from './commands/pull.js';
import { createPushCommand } from './commands/push.js';

const program = new Command();

program
  .name('sopranos')
  .description('CLI-first customer support infrastructure tool')
  .version('0.1.0');

// Register all commands
program.addCommand(createInitCommand());
program.addCommand(createDocsCommand());
program.addCommand(createInboxCommand());
program.addCommand(createSearchCommand());
program.addCommand(createReplyCommand());
program.addCommand(createSendCommand());
program.addCommand(createPullCommand());
program.addCommand(createPushCommand());

program.parse();
