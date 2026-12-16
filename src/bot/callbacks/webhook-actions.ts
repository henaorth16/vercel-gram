import { BotContext } from '../types.js';
import { prisma } from '../../db/client.js';
import { encryptToken } from '../../security/crypto.js';
import { getWebhookBaseUrl } from '../../config/index.js';
import {
  createVercelWebhook,
  deleteVercelWebhook,
  DEFAULT_VERCEL_WEBHOOK_EVENTS,
  getProject,
} from '../../services/vercel-api.js';
import {
  buildWebhookStatusView,
  generateWebhookPublicId,
  getOrCreateUserWebhook,
} from '../commands/webhook.js';
import {
  makeAlertPreferencesKeyboard,
  makeProjectActionKeyboard,
} from '../helpers/keyboards.js';
import { formatProjectSummary } from '../helpers/formatters.js';
import { safeEditMessageText } from '../helpers/telegram.js';

type AlertPrefField =
  | 'notifyOnSuccess'
  | 'notifyOnError'
  | 'notifyOnCreated'
  | 'notifyOnPause'
  | 'mutePreviewBuilds';

const ALLOWED_ALERT_FIELDS = new Set<AlertPrefField>([
  'notifyOnSuccess',
  'notifyOnError',
  'notifyOnCreated',
  'notifyOnPause',
  'mutePreviewBuilds',
]);

async function renderAlertPreferences(ctx: BotContext): Promise<void> {
  if (!ctx.dbUser) return;

  const user = await prisma.user.findUnique({
    where: { id: ctx.dbUser.id },
  });
  if (!user) return;

  const text =
    `🔔 *Notification Preferences*\n\n` +
    `Choose which Vercel events trigger Telegram notifications:\n` +
    `_(Applies to both webhook events and pause alerts)_`;

  await safeEditMessageText(ctx, text, {
    parse_mode: 'Markdown',
    reply_markup: makeAlertPreferencesKeyboard({
      notifyOnSuccess: user.notifyOnSuccess,
      notifyOnError: user.notifyOnError,
      notifyOnCreated: user.notifyOnCreated,
      notifyOnPause: user.notifyOnPause,
      mutePreviewBuilds: user.mutePreviewBuilds,
    }),
  });
}

export async function handleWebhookCallback(ctx: BotContext): Promise<void> {
  const data = ctx.callbackQuery?.data;
  if (!data) return;

  if (!ctx.dbUser) {
    await ctx.answerCallbackQuery({ text: 'Connect with /connect first.' });
    return;
  }

  const action = data.split(':')[1];
  const user = ctx.dbUser;
  const teamId = user.defaultTeamId;

  if (action === 'refresh') {
    await ctx.answerCallbackQuery({ text: 'Refreshed webhook status' });
    const webhook = await getOrCreateUserWebhook(user.id, teamId);
    const view = buildWebhookStatusView(webhook, teamId);
    await safeEditMessageText(ctx, view.text, {
      parse_mode: 'Markdown',
      reply_markup: view.keyboard,
      link_preview_options: { is_disabled: true },
    });
    return;
  }

  if (action === 'secret_help') {
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `🔑 *Set Webhook Signing Secret*\n\n` +
        `Send the command below with the signing secret from your Vercel Webhook settings:\n` +
        `\`/webhook secret <YOUR_SIGNING_SECRET>\`\n\n` +
        `_Your message will be deleted immediately and the secret will be encrypted with AES-256-GCM._`,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  if (action === 'test') {
    await ctx.answerCallbackQuery({ text: 'Sending test alert...' });
    await ctx.reply(
      `🧪 *Test Webhook Alert*\n\n` +
        `Your Telegram chat is ready to receive Vercel webhook notifications!\n` +
        `• Workspace: ${teamId ? `Team (\`${teamId}\`)` : 'Personal Account'}\n` +
        `• Events: Deployments, Budget/Pause Alerts, Project Changes`,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  if (action === 'toggle_active') {
    const webhook = await getOrCreateUserWebhook(user.id, teamId);
    const updated = await prisma.userWebhook.update({
      where: { id: webhook.id },
      data: { isActive: !webhook.isActive },
    });
    await ctx.answerCallbackQuery({
      text: updated.isActive ? 'Webhook resumed' : 'Webhook paused',
    });
    const view = buildWebhookStatusView(updated, teamId);
    await safeEditMessageText(ctx, view.text, {
      parse_mode: 'Markdown',
      reply_markup: view.keyboard,
      link_preview_options: { is_disabled: true },
    });
    return;
  }

  if (action === 'rotate_url') {
    const webhook = await getOrCreateUserWebhook(user.id, teamId);
    const updated = await prisma.userWebhook.update({
      where: { id: webhook.id },
      data: {
        publicId: generateWebhookPublicId(),
        vercelWebhookId: null,
      },
    });
    await ctx.answerCallbackQuery({ text: 'Generated new webhook URL' });
    const view = buildWebhookStatusView(updated, teamId);
    await safeEditMessageText(ctx, view.text, {
      parse_mode: 'Markdown',
      reply_markup: view.keyboard,
      link_preview_options: { is_disabled: true },
    });
    return;
  }

  if (action === 'auto_create') {
    const token = ctx.getVercelToken ? ctx.getVercelToken() : null;
    const baseUrl = getWebhookBaseUrl();
    if (!token) {
      await ctx.answerCallbackQuery({ text: 'Missing Vercel token. Run /connect.' });
      return;
    }
    if (!baseUrl) {
      await ctx.answerCallbackQuery({
        text: 'APP_BASE_URL or VERCEL_URL must be configured.',
      });
      return;
    }

    await ctx.answerCallbackQuery({ text: 'Registering webhook in Vercel...' });
    const webhook = await getOrCreateUserWebhook(user.id, teamId);
    const targetUrl = `${baseUrl}/api/vercel/${webhook.publicId}`;

    try {
      // Remove previous auto-registered webhook on Vercel if re-syncing
      if (webhook.vercelWebhookId) {
        await deleteVercelWebhook(token, webhook.vercelWebhookId, teamId).catch(
          () => {}
        );
      }

      const created = await createVercelWebhook(
        token,
        targetUrl,
        [...DEFAULT_VERCEL_WEBHOOK_EVENTS],
        teamId
      );

      let secretFields: {
        encryptedSecret?: string;
        secretIv?: string;
        secretTag?: string;
      } = {};
      if (created.secret) {
        const enc = encryptToken(created.secret);
        secretFields = {
          encryptedSecret: enc.encrypted,
          secretIv: enc.iv,
          secretTag: enc.tag,
        };
      }

      const updated = await prisma.userWebhook.update({
        where: { id: webhook.id },
        data: {
          vercelWebhookId: created.id,
          isActive: true,
          ...secretFields,
        },
      });

      const view = buildWebhookStatusView(updated, teamId);
      await safeEditMessageText(
        ctx,
        `✅ *Webhook registered on Vercel automatically!*\n\n${view.text}`,
        {
          parse_mode: 'Markdown',
          reply_markup: view.keyboard,
          link_preview_options: { is_disabled: true },
        }
      );
    } catch (err) {
      const msg = (err as Error).message || 'Failed to create webhook';
      await ctx.reply(
        `⚠️ *Could not auto-register webhook in Vercel*\n\n` +
          `${msg}\n\n` +
          `If you are on a Vercel Hobby plan or using a scoped token, you can still paste your Webhook URL manually into Vercel / Spend Management and set the secret via \`/webhook secret <secret>\`.`,
        { parse_mode: 'Markdown' }
      );
    }
    return;
  }

  if (action === 'delete') {
    const webhook = await prisma.userWebhook.findFirst({
      where: { userId: user.id, teamId: teamId || null },
    });

    if (webhook) {
      const token = ctx.getVercelToken ? ctx.getVercelToken() : null;
      if (token && webhook.vercelWebhookId) {
        await deleteVercelWebhook(token, webhook.vercelWebhookId, teamId).catch(
          () => {}
        );
      }
      await prisma.userWebhook.delete({ where: { id: webhook.id } });
    }

    await ctx.answerCallbackQuery({ text: 'Webhook removed' });
    await safeEditMessageText(
      ctx,
      `🗑️ *Webhook Removed*\n\nRun \`/webhook\` anytime to generate a new webhook endpoint.`,
      { parse_mode: 'Markdown' }
    );
  }
}

export async function handleAlertsCallback(ctx: BotContext): Promise<void> {
  const data = ctx.callbackQuery?.data;
  if (!data) return;

  if (!ctx.dbUser) {
    await ctx.answerCallbackQuery({ text: 'Connect with /connect first.' });
    return;
  }

  const [, action, field] = data.split(':');

  if (action === 'menu') {
    await ctx.answerCallbackQuery();
    await renderAlertPreferences(ctx);
    return;
  }

  if (action === 'toggle' && field && ALLOWED_ALERT_FIELDS.has(field as AlertPrefField)) {
    const prefField = field as AlertPrefField;
    const currentUser = await prisma.user.findUnique({
      where: { id: ctx.dbUser.id },
    });
    if (!currentUser) return;

    const currentVal = Boolean(currentUser[prefField]);
    const updatedUser = await prisma.user.update({
      where: { id: currentUser.id },
      data: { [prefField]: !currentVal },
    });

    ctx.dbUser = updatedUser;
    await ctx.answerCallbackQuery({ text: 'Preference updated' });
    await renderAlertPreferences(ctx);
  }
}

export async function handleProjectMuteToggle(ctx: BotContext): Promise<void> {
  const data = ctx.callbackQuery?.data;
  if (!data) return;

  const [, projectName] = data.split(':');
  const token = ctx.getVercelToken ? ctx.getVercelToken() : null;
  if (!token || !ctx.dbUser || !projectName) {
    await ctx.answerCallbackQuery({ text: 'Connect with /connect first.' });
    return;
  }

  const teamId = ctx.dbUser.defaultTeamId;

  try {
    const project = await getProject(token, projectName, teamId);
    const existing = await prisma.trackedProject.findUnique({
      where: {
        userId_projectId: {
          userId: ctx.dbUser.id,
          projectId: project.id,
        },
      },
    });

    const nextMuted = !(existing?.isMuted ?? false);
    await prisma.trackedProject.upsert({
      where: {
        userId_projectId: {
          userId: ctx.dbUser.id,
          projectId: project.id,
        },
      },
      create: {
        userId: ctx.dbUser.id,
        projectId: project.id,
        projectName: project.name,
        isMuted: nextMuted,
      },
      update: {
        projectName: project.name,
        isMuted: nextMuted,
      },
    });

    await ctx.answerCallbackQuery({
      text: nextMuted
        ? `Muted alerts for ${project.name}`
        : `Unmuted alerts for ${project.name}`,
    });

    const latest = project.targets?.production || project.latestDeployments?.[0];
    const text = formatProjectSummary(project);
    await safeEditMessageText(ctx, text, {
      parse_mode: 'Markdown',
      reply_markup: makeProjectActionKeyboard(
        project.name,
        latest?.id,
        latest?.url,
        nextMuted
      ),
      link_preview_options: { is_disabled: true },
    });
  } catch (err) {
    await ctx.answerCallbackQuery({
      text: `Failed: ${(err as Error).message}`.slice(0, 180),
    });
  }
}
