import axios from 'axios';
import { Bot, InlineKeyboard } from 'grammy';
import { BotContext } from '../bot/types.js';
import { prisma } from '../db/client.js';
import { decryptToken } from '../security/crypto.js';
import { getProjects } from './vercel-api.js';
import { VercelProject } from './vercel-types.js';

export type ProjectLiveState = 'ACTIVE' | 'PAUSED';

/**
 * Checks whether a Vercel project appears to be paused, either via its
 * API metadata (`paused` flag / `PAUSED` deployment state) or by probing
 * its production deployment URL for HTTP 503 DEPLOYMENT_PAUSED.
 */
export async function detectProjectPausedState(
  project: VercelProject & { paused?: boolean }
): Promise<ProjectLiveState> {
  if (project.paused === true) {
    return 'PAUSED';
  }

  const prodDeployment = project.targets?.production || project.latestDeployments?.[0];
  if (prodDeployment?.readyState === 'PAUSED') {
    return 'PAUSED';
  }

  const liveUrl = prodDeployment?.url;
  if (!liveUrl) {
    return 'ACTIVE';
  }

  try {
    const response = await axios.head(`https://${liveUrl}`, {
      timeout: 4000,
      maxRedirects: 2,
      validateStatus: () => true,
    });

    const vercelError = String(response.headers?.['x-vercel-error'] || '');
    if (
      response.status === 503 &&
      vercelError.toUpperCase().includes('DEPLOYMENT_PAUSED')
    ) {
      return 'PAUSED';
    }

    // Some paused responses only include DEPLOYMENT_PAUSED in the 503 body
    if (response.status === 503) {
      const getResp = await axios.get<string>(`https://${liveUrl}`, {
        timeout: 4000,
        maxRedirects: 2,
        responseType: 'text',
        validateStatus: () => true,
      });
      const bodyStr = typeof getResp.data === 'string' ? getResp.data : '';
      const getErr = String(getResp.headers?.['x-vercel-error'] || '');
      if (
        getErr.toUpperCase().includes('DEPLOYMENT_PAUSED') ||
        bodyStr.includes('DEPLOYMENT_PAUSED')
      ) {
        return 'PAUSED';
      }
    }
  } catch {
    // Network timeouts or DNS issues should not falsely mark a project as paused
  }

  return 'ACTIVE';
}

/**
 * Polls connected users' Vercel projects (for users with `notifyOnPause` enabled)
 * and sends Telegram alerts when a project transitions into or out of a PAUSED state.
 * Useful for Vercel Hobby accounts or manual pauses where Vercel emits no webhook.
 */
export async function checkPausedProjects(
  bot: Bot<BotContext>
): Promise<{ checkedUsers: number; checkedProjects: number; alertsSent: number }> {
  const users = await prisma.user.findMany({
    where: { notifyOnPause: true },
    include: { trackedProjects: true },
  });

  let checkedProjects = 0;
  let alertsSent = 0;

  for (const user of users) {
    let token: string;
    try {
      token = decryptToken(user.encryptedToken, user.tokenIv, user.tokenTag);
    } catch {
      continue;
    }

    let projects: Array<VercelProject & { paused?: boolean }> = [];
    try {
      const res = await getProjects(token, user.defaultTeamId, 50);
      projects = (res.projects || []) as Array<VercelProject & { paused?: boolean }>;
    } catch {
      continue;
    }

    const trackedByProjectId = new Map(
      user.trackedProjects.map((tp) => [tp.projectId, tp])
    );

    for (const project of projects) {
      const tracked = trackedByProjectId.get(project.id);
      if (tracked?.isMuted) {
        continue;
      }

      checkedProjects++;
      const currentState = await detectProjectPausedState(project);
      const previousState = (tracked?.lastKnownState as ProjectLiveState | null) || 'ACTIVE';

      if (currentState !== previousState) {
        await prisma.trackedProject.upsert({
          where: {
            userId_projectId: {
              userId: user.id,
              projectId: project.id,
            },
          },
          create: {
            userId: user.id,
            projectId: project.id,
            projectName: project.name,
            isMuted: false,
            lastKnownState: currentState,
          },
          update: {
            projectName: project.name,
            lastKnownState: currentState,
          },
        });

        const keyboard = new InlineKeyboard()
          .text('📂 View Project', `project:${project.name}`)
          .text('🔕 Mute Project', `project_mute:${project.name}`);

        const text =
          currentState === 'PAUSED'
            ? `⏸️ *App Paused — ${project.name}*\n\n` +
              `Your Vercel deployment is currently returning \`DEPLOYMENT_PAUSED\` (503).\n` +
              `Check your Vercel dashboard usage/spend settings or unpause the project.`
            : `▶️ *App Resumed — ${project.name}*\n\n` +
              `Your project is back online and serving traffic again.`;

        try {
          await bot.api.sendMessage(user.telegramId, text, {
            parse_mode: 'Markdown',
            reply_markup: keyboard,
            link_preview_options: { is_disabled: true },
          });
          alertsSent++;
        } catch {
          // Ignore Telegram delivery errors for individual users
        }
      } else if (!tracked) {
        // Seed initial state cleanly without sending an alert
        await prisma.trackedProject
          .create({
            data: {
              userId: user.id,
              projectId: project.id,
              projectName: project.name,
              isMuted: false,
              lastKnownState: currentState,
            },
          })
          .catch(() => {});
      }
    }
  }

  return {
    checkedUsers: users.length,
    checkedProjects,
    alertsSent,
  };
}
