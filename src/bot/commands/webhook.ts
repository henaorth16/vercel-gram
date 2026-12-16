import crypto from 'crypto';
import type { UserWebhook } from '@prisma/client';
import { BotContext } from '../types.js';
import { prisma } from '../../db/client.js';
import { encryptToken } from '../../security/crypto.js';
import { getWebhookBaseUrl } from '../../config/index.js';
import { makeWebhookKeyboard } from '../helpers/keyboards.js';
import { formatTimeAgo } from '../helpers/formatters.js';

export function generateWebhookPublicId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export async function getOrCreateUserWebhook(
  userId: string,
  teamId?: string | null
): Promise<UserWebhook> {
  const normalizedTeamId = teamId || null;

  const existing = await prisma.userWebhook.findFirst({
    where: {
      userId,
      teamId: normalizedTeamId,
    },
    orderBy: { createdAt: 'asc' },
  });

  if (existing) {
    return existing;
  }

  return prisma.userWebhook.create({
    data: {
      userId,
      teamId: normalizedTeamId,
      publicId: generateWebhookPublicId(),
      isActive: true,
    },
  });
}

export function buildWebhookStatusView(
  webhook: UserWebhook,
  teamId?: string | null
): { text: string; keyboard: ReturnType<typeof makeWebhookKeyboard> } {
  const baseUrl = getWebhookBaseUrl();
  const webhookUrl = baseUrl
    ? `${baseUrl}/api/vercel/${webhook.publicId}`
    : `/api/vercel/${webhook.publicId}`;

  const workspaceLabel = teamId ? `Team (\`${teamId}\`)` : 'Personal Account';
  const statusLabel = webhook.isActive ? '🟢 Active' : '⏸️ Paused';
  const secretLabel = webhook.encryptedSecret
    ? '🔒 Configured (AES-256-GCM)'
    : '⚠️ Not set (accepting unsigned payloads)';
  const lastEventLabel =
    webhook.lastEventAt && webhook.lastEventType
      ? `\`${webhook.lastEventType}\` (${formatTimeAgo(webhook.lastEventAt.getTime())})`
      : 'None received yet';

  let text = `🔔 *Vercel Webhook Configuration*\n\n`;
  text += `• Workspace: ${workspaceLabel}\n`;
  text += `• Status: ${statusLabel}\n`;
  text += `• Signing Secret: ${secretLabel}\n`;
  text += `• Last Event: ${lastEventLabel}\n`;
  if (webhook.vercelWebhookId) {
    text += `• Vercel Hook ID: \`${webhook.vercelWebhookId}\`\n`;
  }
  text += `\n*Your Webhook URL:*\n\`${webhookUrl}\`\n\n`;

  if (!baseUrl) {
    text += `⚠️ _Set \`APP_BASE_URL\` (or deploy to Vercel) to generate a full HTTPS URL._\n\n`;
  }

  text += `*How to Setup:*\n`;
  text += `1. *Pro / Enterprise:* Tap *Auto-Register in Vercel* below.\n`;
  text += `2. *Manual / Spend Budget Hook:* Paste the URL above into Vercel ➔ Settings ➔ Webhooks (or Spend Management), then save the signing secret via:\n`;
  text += `   \`/webhook secret <SIGNING_SECRET>\`\n`;

  const keyboard = makeWebhookKeyboard({
    isActive: webhook.isActive,
    hasVercelWebhookId: Boolean(webhook.vercelWebhookId),
    canAutoRegister: Boolean(baseUrl),
  });

  return { text, keyboard };
}

export async function handleWebhook(ctx: BotContext): Promise<void> {
  if (!ctx.dbUser) {
    await ctx.reply(
      '⚠️ *Not Connected*\n\nPlease connect your Vercel account first using `/connect <TOKEN>`.',
      { parse_mode: 'Markdown' }
    );
    return;
  }

  const rawText = ctx.message?.text || '';
  const parts = rawText.trim().split(/\s+/);
  const subcommand = parts[1]?.toLowerCase();

  // Subcommand: /webhook secret <SIGNING_SECRET>
  if (subcommand === 'secret') {
    try {
      await ctx.deleteMessage();
    } catch {
      // Non-fatal if bot cannot delete message in certain contexts
    }

    const secretValue = parts.slice(2).join(' ').trim();
    if (!secretValue) {
      await ctx.reply(
        '⚠️ *Missing Signing Secret*\n\nUsage: `/webhook secret <VERCEL_WEBHOOK_SECRET>`',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    const webhook = await getOrCreateUserWebhook(
      ctx.dbUser.id,
      ctx.dbUser.defaultTeamId
    );
    const { encrypted, iv, tag } = encryptToken(secretValue);

    const updated = await prisma.userWebhook.update({
      where: { id: webhook.id },
      data: {
        encryptedSecret: encrypted,
        secretIv: iv,
        secretTag: tag,
      },
    });

    const view = buildWebhookStatusView(updated, ctx.dbUser.defaultTeamId);
    await ctx.reply(
      `🔒 *Webhook signing secret saved and encrypted.*\n\n${view.text}`,
      {
        parse_mode: 'Markdown',
        reply_markup: view.keyboard,
        link_preview_options: { is_disabled: true },
      }
    );
    return;
  }

  const webhook = await getOrCreateUserWebhook(
    ctx.dbUser.id,
    ctx.dbUser.defaultTeamId
  );
  const view = buildWebhookStatusView(webhook, ctx.dbUser.defaultTeamId);

  await ctx.reply(view.text, {
    parse_mode: 'Markdown',
    reply_markup: view.keyboard,
    link_preview_options: { is_disabled: true },
  });
}
