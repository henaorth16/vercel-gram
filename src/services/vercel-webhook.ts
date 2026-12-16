import { Bot, InlineKeyboard } from 'grammy';
import { BotContext } from '../bot/types.js';
import { prisma } from '../db/client.js';

export interface VercelWebhookEvent {
  id: string;
  type: string;
  createdAt: number;
  region?: string;
  payload: {
    deployment?: {
      id: string;
      url?: string;
      name?: string;
      target?: 'production' | 'staging' | null;
      meta?: {
        githubCommitRef?: string;
        githubCommitMessage?: string;
        githubCommitAuthorName?: string;
      };
    };
    project?: {
      id?: string;
      name?: string;
    };
    team?: {
      id: string;
    };
    user?: {
      id: string;
    };
    budgetId?: string;
    budgetAmount?: number;
    currentSpend?: number;
    thresholdPercent?: number;
    scope?: string;
    scopeId?: string;
    scopeName?: string;
    previousName?: string;
    reason?: string;
    [key: string]: unknown;
  };
}

export interface WebhookTargetUser {
  id?: string;
  telegramId: string;
  notifyOnSuccess: boolean;
  notifyOnError: boolean;
  notifyOnCreated: boolean;
  notifyOnPause?: boolean;
  mutePreviewBuilds: boolean;
}

export async function processVercelWebhook(
  event: VercelWebhookEvent,
  bot: Bot<BotContext>,
  queryTelegramId?: string,
  preResolvedUsers?: WebhookTargetUser[]
): Promise<{ dispatchedCount: number }> {
  const vercelUserId = event.payload?.user?.id;
  const vercelTeamId = event.payload?.team?.id;

  // 1. Find target Telegram users to notify
  let targetUsers: WebhookTargetUser[] = [];

  if (preResolvedUsers && preResolvedUsers.length > 0) {
    targetUsers = preResolvedUsers;
  } else if (queryTelegramId) {
    const user = await prisma.user.findUnique({
      where: { telegramId: queryTelegramId },
    });
    if (user) targetUsers = [user];
  } else if (vercelUserId || vercelTeamId) {
    targetUsers = await prisma.user.findMany({
      where: {
        OR: [
          ...(vercelUserId ? [{ vercelUserId }] : []),
          ...(vercelTeamId ? [{ defaultTeamId: vercelTeamId }] : []),
        ],
      },
    });
  }

  if (targetUsers.length === 0) {
    return { dispatchedCount: 0 };
  }

  const { type, payload } = event;
  const deployment = payload.deployment;
  const projectId = payload.project?.id;
  const projectName = payload.project?.name || deployment?.name || 'Vercel Project';
  const isProd = deployment?.target === 'production';
  const isPreviewDeployment = Boolean(deployment) && !isProd;
  const branch = deployment?.meta?.githubCommitRef || (isProd ? 'main' : 'preview');
  const author = deployment?.meta?.githubCommitAuthorName || 'Unknown';
  const commitMsg = deployment?.meta?.githubCommitMessage
    ? deployment.meta.githubCommitMessage.split('\n')[0].slice(0, 60)
    : undefined;

  let message = '';
  const keyboard = new InlineKeyboard();
  let eventCategory: 'created' | 'success' | 'error' | 'pause' | 'other' = 'other';

  switch (type) {
    case 'deployment.created':
      eventCategory = 'created';
      message = `🚀 *Deployment Started — ${projectName}*\n\n`;
      message += `• Target: \`${isProd ? 'Production' : 'Preview'}\` (${branch})\n`;
      if (commitMsg) message += `• Commit: _"${commitMsg}"_ by ${author}\n`;
      if (deployment?.id) message += `• ID: \`${deployment.id}\`\n`;
      break;

    case 'deployment.succeeded':
      eventCategory = 'success';
      message = `✅ *Deployment Succeeded — ${projectName}*\n\n`;
      message += `• Target: \`${isProd ? 'Production' : 'Preview'}\` (${branch})\n`;
      if (commitMsg) message += `• Commit: _"${commitMsg}"_ by ${author}\n`;
      if (deployment?.url) {
        message += `• Live URL: https://${deployment.url}\n`;
        keyboard.url('🌐 Open Live URL', `https://${deployment.url}`).row();
      }
      keyboard
        .text('📜 Deployments', `deployments:${projectName}`)
        .text('📊 Analytics', `analytics:${projectName}`)
        .row();
      break;

    case 'deployment.promoted':
      eventCategory = 'success';
      message = `🚀 *Deployment Promoted to Production — ${projectName}*\n\n`;
      if (deployment?.url) {
        message += `• Live URL: https://${deployment.url}\n`;
        keyboard.url('🌐 Open Live URL', `https://${deployment.url}`).row();
      }
      if (deployment?.id) message += `• ID: \`${deployment.id}\`\n`;
      keyboard.text('📜 Deployments', `deployments:${projectName}`).row();
      break;

    case 'deployment.rollback':
      eventCategory = 'other';
      message = `⏪ *Deployment Rollback — ${projectName}*\n\n`;
      if (deployment?.url) {
        message += `• URL: https://${deployment.url}\n`;
      }
      if (deployment?.id) message += `• ID: \`${deployment.id}\`\n`;
      keyboard.text('📜 Deployments', `deployments:${projectName}`).row();
      break;

    case 'deployment.error':
      eventCategory = 'error';
      message = `🔴 *Deployment Failed — ${projectName}*\n\n`;
      message += `• Target: \`${isProd ? 'Production' : 'Preview'}\` (${branch})\n`;
      if (commitMsg) message += `• Commit: _"${commitMsg}"_ by ${author}\n`;
      if (deployment?.id) {
        message += `• ID: \`${deployment.id}\`\n`;
        keyboard.text('📄 View Build Error Logs', `logs:${deployment.id}`).row();
        keyboard.text(
          '🔄 Redeploy',
          `redeploy_prompt:${projectName}:${deployment.id}`
        );
      }
      break;

    case 'deployment.canceled':
    case 'deployment.cancelled':
      message = `⚪ *Deployment Canceled — ${projectName}*\n\n`;
      message += `• Target: \`${isProd ? 'Production' : 'Preview'}\` (${branch})\n`;
      break;

    case 'project.created':
      message = `📁 *New Vercel Project Created: ${projectName}*\n`;
      keyboard.text('📂 View in /projects', 'projects_refresh');
      break;

    case 'project.removed':
      message = `🗑️ *Vercel Project Removed: ${projectName}*\n`;
      break;

    case 'project.renamed':
      message = `✏️ *Vercel Project Renamed*\n\n`;
      if (payload.previousName) {
        message += `• Previous: \`${payload.previousName}\`\n`;
      }
      message += `• New Name: *${projectName}*\n`;
      keyboard.text('📂 Open Project', `project:${projectName}`);
      break;

    case 'budget.reached': {
      eventCategory = 'pause';
      const threshold = payload.thresholdPercent;
      const isLimitHit = typeof threshold === 'number' && threshold >= 100;
      const scopeLabel = payload.scopeName || payload.scope || 'Vercel Workspace';
      message = isLimitHit
        ? `🛑 *Spend Budget Limit Reached (${threshold}%)*\n\n`
        : `⚠️ *Spend Budget Alert${threshold !== undefined ? ` (${threshold}%)` : ''}*\n\n`;
      message += `• Scope: *${scopeLabel}*\n`;
      if (
        typeof payload.currentSpend === 'number' &&
        typeof payload.budgetAmount === 'number'
      ) {
        message += `• Spend: *$${payload.currentSpend.toFixed(2)}* / $${payload.budgetAmount.toFixed(2)}\n`;
      }
      if (isLimitHit) {
        message += `\n_If auto-pause is enabled on this budget, your projects may now be paused._`;
      }
      keyboard.text('📂 Check Projects', 'projects_refresh');
      break;
    }

    case 'project.paused':
    case 'deployment.paused':
      eventCategory = 'pause';
      message = `⏸️ *App Paused — ${projectName}*\n\n`;
      if (payload.reason) {
        message += `• Reason: ${payload.reason}\n`;
      }
      message += `_Visitors may see a 503 DEPLOYMENT\\_PAUSED error until the project is resumed._`;
      if (projectName !== 'Vercel Project') {
        keyboard.text('📂 View Project', `project:${projectName}`);
      }
      break;

    case 'project.resumed':
      eventCategory = 'pause';
      message = `▶️ *App Resumed — ${projectName}*\n\n`;
      message += `Your project is active again.`;
      if (projectName !== 'Vercel Project') {
        keyboard.text('📂 View Project', `project:${projectName}`);
      }
      break;

    default:
      message = `ℹ️ *Vercel Event: ${type}*\nProject: *${projectName}*`;
      break;
  }

  // 2. Filter out users who explicitly muted this project
  const mutedUserIds = new Set<string>();
  const userIdsWithIds = targetUsers
    .map((u) => u.id)
    .filter((id): id is string => Boolean(id));

  if (userIdsWithIds.length > 0 && (projectId || payload.project?.name || deployment?.name)) {
    try {
      const orConditions: Array<{ projectId?: string; projectName?: string }> = [];
      if (projectId) orConditions.push({ projectId });
      if (payload.project?.name) orConditions.push({ projectName: payload.project.name });
      else if (deployment?.name) orConditions.push({ projectName: deployment.name });

      if (orConditions.length > 0 && prisma.trackedProject?.findMany) {
        const mutedRows = await prisma.trackedProject.findMany({
          where: {
            userId: { in: userIdsWithIds },
            isMuted: true,
            OR: orConditions,
          },
          select: { userId: true },
        });
        for (const row of mutedRows) {
          mutedUserIds.add(row.userId);
        }
      }
    } catch {
      // Non-fatal if TrackedProject table is unavailable in unit tests
    }
  }

  let dispatchedCount = 0;

  for (const user of targetUsers) {
    if (user.id && mutedUserIds.has(user.id)) continue;

    // Respect user notification preferences
    if (eventCategory === 'created' && !user.notifyOnCreated) continue;
    if (eventCategory === 'success' && !user.notifyOnSuccess) continue;
    if (eventCategory === 'error' && !user.notifyOnError) continue;
    if (eventCategory === 'pause' && user.notifyOnPause === false) continue;
    if (isPreviewDeployment && user.mutePreviewBuilds) continue;

    try {
      await bot.api.sendMessage(user.telegramId, message, {
        parse_mode: 'Markdown',
        reply_markup: keyboard.inline_keyboard.length > 0 ? keyboard : undefined,
        link_preview_options: { is_disabled: true },
      });
      dispatchedCount++;
    } catch (sendErr) {
      console.error(
        `Failed to send notification to Telegram user ${user.telegramId}:`,
        sendErr
      );
    }
  }

  return { dispatchedCount };
}
