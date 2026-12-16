import type { BotCommand } from 'grammy/types';

/**
 * Telegram command menu definitions synced via `setMyCommands`.
 */
export const BOT_COMMANDS: BotCommand[] = [
  { command: 'start', description: 'Welcome & setup instructions' },
  { command: 'projects', description: 'Browse Vercel projects & status' },
  { command: 'deployments', description: 'Recent deployments for a project' },
  { command: 'team', description: 'Switch personal or team workspace' },
  { command: 'webhook', description: 'Configure webhook & alert notifications' },
  { command: 'connect', description: 'Connect your Vercel token' },
  { command: 'disconnect', description: 'Remove stored token & data' },
  { command: 'about', description: 'Learn what this bot does' },
  { command: 'privacy', description: 'Privacy & security policy' },
  { command: 'help', description: 'Show available commands' },
];
