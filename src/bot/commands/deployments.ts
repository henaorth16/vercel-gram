import { BotContext } from '../types.js';
import { getDeployments, getProject } from '../../services/vercel-api.js';
import { formatDeploymentCard } from '../helpers/formatters.js';
import { escapeHtml } from '../helpers/telegram.js';
import { InlineKeyboard } from 'grammy';

export async function handleDeployments(ctx: BotContext): Promise<void> {
  const token = ctx.getVercelToken ? ctx.getVercelToken() : null;

  if (!token || !ctx.dbUser) {
    await ctx.reply(
      '⚠️ You must connect your Vercel account first using `/connect <token>`.',
      { parse_mode: 'Markdown' }
    );
    return;
  }

  const text = ctx.message?.text || '';
  const parts = text.trim().split(/\s+/);
  const projectName = parts[1]?.trim();

  const teamId = ctx.dbUser.defaultTeamId;
  const statusMsg = await ctx.reply(
    projectName
      ? `⏳ <b>Fetching deployments for ${escapeHtml(projectName)}...</b>`
      : '⏳ <b>Fetching recent deployments...</b>',
    { parse_mode: 'HTML' }
  );

  try {
    const project = projectName
      ? await getProject(token, projectName, teamId)
      : null;
    const deployments = await getDeployments(token, project?.id, 5, teamId);

    if (deployments.length === 0) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        statusMsg.message_id,
        projectName
          ? `📜 No deployments found for <b>${escapeHtml(projectName)}</b>.`
          : '📜 No recent deployments found in this workspace.',
        { parse_mode: 'HTML' }
      );
      return;
    }

    const title = projectName
      ? `Recent Deployments — ${escapeHtml(projectName)}`
      : 'Recent Deployments (Workspace)';
    let msg = `📜 <b>${title}</b>\n\n`;
    for (const d of deployments) {
      msg += `${formatDeploymentCard(d)}\n`;
    }

    const keyboard = new InlineKeyboard();
    const latest = deployments[0];
    const latestId = latest?.uid || latest?.id;
    if (
      latest &&
      latestId &&
      (latest.readyState === 'ERROR' || latest.state === 'ERROR')
    ) {
      keyboard.text('📄 View Build Error Logs', `logs:${latestId}`).row();
    }
    if (projectName) {
      keyboard.text('🔄 Refresh', `deployments:${projectName}`);
      keyboard.text('⬅️ Back to Project', `project:${projectName}`);
    } else {
      keyboard.text('📂 Browse Projects', 'projects_refresh');
    }

    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      msg,
      {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      }
    );
  } catch (err) {
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `❌ Failed to fetch deployments: ${(err as Error).message}`
    );
  }
}
