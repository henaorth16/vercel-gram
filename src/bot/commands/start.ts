import { BotContext } from '../types.js';
import { prisma } from '../../db/client.js';
import { logger } from '../../logging/logger.js';

function isStartCommand(ctx: BotContext): boolean {
  if (ctx.updateMeta?.command) {
    return ctx.updateMeta.command.toLowerCase() === '/start';
  }
  const text = ctx.message?.text?.trim();
  if (text !== undefined) {
    return /^\/start(?:@\S+)?(?:\s|$)/i.test(text);
  }
  return true;
}

export async function recordBotUserStart(
  from: { id: number; username?: string; first_name?: string; is_bot?: boolean },
  log: Pick<typeof logger, 'error'> = logger
): Promise<void> {
  if (!from.id || from.is_bot) return;

  const telegramId = String(from.id);
  const username = from.username || null;
  const firstName = from.first_name || null;
  const now = new Date();

  try {
    await prisma.botUser.upsert({
      where: { telegramId },
      create: {
        telegramId,
        username,
        firstName,
        startCount: 1,
        firstStartedAt: now,
        lastStartedAt: now,
      },
      update: {
        username,
        firstName,
        startCount: { increment: 1 },
        lastStartedAt: now,
      },
    });
  } catch (err) {
    log.error(
      {
        processing_step: 'record_bot_user_start',
        telegram_user_id: telegramId,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      },
      'Failed to record bot user start in database'
    );
  }
}

export async function handleStart(ctx: BotContext): Promise<void> {
  if (isStartCommand(ctx) && ctx.from?.id) {
    await recordBotUserStart(ctx.from, ctx.logger || logger);
  }

  const isConnected = Boolean(ctx.dbUser?.encryptedToken);
  const username = ctx.dbUser?.vercelUsername;

  let message = `*Welcome to vercel-gram!*\n\n`;
  message += `Manage, monitor, and track your Vercel projects, deployments, build logs, and analytics right from Telegram.\n\n`;

  if (isConnected) {
    message += `*Status: Connected* as *${username}*\n\n`;
    message += `*Available Commands:*\n`;
    message += `• /projects — Browse projects and deployment statuses\n`;
    message += `• /team — Switch between Personal and Team workspaces\n`;
    message += `• /webhook — Set up real-time webhook & pause alerts\n`;
    message += `• /about — Learn more about this bot\n`;
    message += `• /privacy — View our detailed Privacy & Security Policy\n`;
    message += `• /disconnect — Purge all credentials and disconnect\n`;
  } else {
    message += `*Features:*\n`;
    message += `• View projects, deployments, and build logs directly in chat\n`;
    message += `• Switch between personal and team workspaces easily\n`;
    message += `• Simple and fast monitoring\n\n`;

    message += `*How to Connect:*\n`;
    message += `1. Go to your Vercel account settings.\n`;
    message += `2. Navigate to *Tokens* (or click [here](https://vercel.com/account/tokens)).\n`;
    message += `3. Click *Create* to generate a new Personal Access Token.\n`;
    message += `4. Copy the token and send it to me using the format:\n`;
    message += `   \`/connect <YOUR_TOKEN>\`\n\n`;
    message += `_Tip: You can create a restricted token with custom expiration or specific project permissions._`;
  }

  await ctx.reply(message, {
    parse_mode: 'Markdown',
    link_preview_options: { is_disabled: true },
  });
}
