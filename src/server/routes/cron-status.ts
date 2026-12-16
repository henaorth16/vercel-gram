import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Bot } from 'grammy';
import { BotContext } from '../../bot/types.js';
import { config } from '../../config/index.js';
import { checkPausedProjects } from '../../services/pause-monitor.js';

export function registerCronStatusRoute(
  server: FastifyInstance,
  bot: Bot<BotContext>
): void {
  const handler = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!config.CRON_SECRET) {
      return reply.status(503).send({
        error: 'CRON_SECRET is not configured on the server',
      });
    }

    const authHeader = request.headers.authorization;
    const cronHeader = request.headers['x-cron-secret'] as string | undefined;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const providedSecret = bearerToken || cronHeader;

    if (!providedSecret || providedSecret !== config.CRON_SECRET) {
      return reply.status(401).send({ error: 'Unauthorized cron request' });
    }

    try {
      const summary = await checkPausedProjects(bot);
      request.log.info(summary, 'Completed pause-state monitoring run');
      return reply.status(200).send({ ok: true, ...summary });
    } catch (err) {
      request.log.error(err, 'Failed to run pause-state monitor');
      return reply.status(500).send({ error: 'Internal monitoring error' });
    }
  };

  server.get('/api/cron/check-paused', handler);
  server.post('/api/cron/check-paused', handler);
}
