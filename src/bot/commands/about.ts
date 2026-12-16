import { BotContext } from '../types.js';

export async function handleAbout(ctx: BotContext): Promise<void> {
  const about =
    `*About vercel-gram*\n\n` +
    `vercel-gram connects to your Vercel account via a Personal Access Token so you can monitor and manage your projects directly from Telegram without opening the dashboard.\n\n` +
    `*What You Can Do*\n` +
    `• Browse your Vercel projects and check production or preview deployment statuses (\`/projects\`)\n` +
    `• Inspect recent deployments for any project (\`/deployments <projectName>\`)\n` +
    `• Read deployment build and error logs directly in chat\n` +
    `• View 24-hour and 7-day Web Analytics visits for projects with analytics enabled\n` +
    `• Trigger redeployments from Telegram with confirmation\n` +
    `• Switch between your Personal account and Vercel Teams (\`/team\`)\n` +
    `• Set up real-time deployment, spend budget, and app-pause alerts via Vercel webhooks (\`/webhook\`)\n` +
    `• Customize notification preferences and mute or unmute alerts per project\n\n` +
    `*Security & Control*\n` +
    `Your \`/connect\` and \`/webhook secret\` messages are deleted right after submission, tokens and webhook signing secrets are encrypted at rest using AES-256-GCM, and you can wipe all stored data anytime with \`/disconnect\`. See /privacy for full details.`;

  await ctx.reply(about, {
    parse_mode: 'Markdown',
    link_preview_options: { is_disabled: true },
  });
}
