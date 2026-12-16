import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Bot } from 'grammy';
import { BotContext } from '../../bot/types.js';
import { config } from '../../config/index.js';
import { prisma } from '../../db/client.js';
import { decryptToken, verifyWebhookSignature } from '../../security/crypto.js';
import { processVercelWebhook, VercelWebhookEvent } from '../../services/vercel-webhook.js';

interface WebhookQuery {
  telegramId?: string;
  secret?: string;
  hook?: string;
}

interface WebhookParams {
  hookId?: string;
}

export function registerVercelWebhookRoute(
  server: FastifyInstance,
  bot: Bot<BotContext>
): void {
  const verifySignatureOrReply = (
    request: FastifyRequest,
    reply: FastifyReply,
    secret: string
  ): boolean => {
    const signature = request.headers['x-vercel-signature'] as string | undefined;
    const rawBody = (request as unknown as { rawBody?: string | Buffer }).rawBody;

    if (!rawBody) {
      request.log.error('Raw body unavailable for signature verification');
      reply.status(400).send({ error: 'Missing raw body' });
      return false;
    }

    const isValid = verifyWebhookSignature(rawBody, signature, secret);
    if (!isValid) {
      request.log.warn({ signature }, 'Invalid Vercel webhook signature');
      reply.status(401).send({ error: 'Invalid webhook signature' });
      return false;
    }

    return true;
  };

  const handler = async (
    request: FastifyRequest<{
      Params: WebhookParams;
      Querystring: WebhookQuery;
      Body: VercelWebhookEvent;
    }>,
    reply: FastifyReply
  ) => {
    const hookId = request.params?.hookId || request.query?.hook;
    const event = request.body;

    // 1. Per-user webhook endpoint (/api/vercel/:hookId or ?hook=<hookId>)
    if (hookId) {
      const userWebhook = await prisma.userWebhook.findUnique({
        where: { publicId: hookId },
        include: { user: true },
      });

      if (!userWebhook) {
        return reply.status(404).send({ error: 'Webhook not found' });
      }

      if (!userWebhook.isActive) {
        return reply.status(200).send({
          success: true,
          ignored: true,
          reason: 'Webhook is paused',
        });
      }

      if (
        userWebhook.encryptedSecret &&
        userWebhook.secretIv &&
        userWebhook.secretTag
      ) {
        let decryptedSecret: string;
        try {
          decryptedSecret = decryptToken(
            userWebhook.encryptedSecret,
            userWebhook.secretIv,
            userWebhook.secretTag
          );
        } catch (err) {
          request.log.error(err, 'Failed to decrypt user webhook secret');
          return reply.status(500).send({ error: 'Webhook configuration error' });
        }

        if (!verifySignatureOrReply(request, reply, decryptedSecret)) {
          return;
        }
      }

      try {
        const { dispatchedCount } = await processVercelWebhook(
          event,
          bot,
          undefined,
          [userWebhook.user]
        );

        await prisma.userWebhook
          .update({
            where: { id: userWebhook.id },
            data: {
              lastEventAt: new Date(),
              lastEventType: event?.type || 'unknown',
            },
          })
          .catch((updateErr) => {
            request.log.warn(updateErr, 'Failed to update webhook lastEventAt');
          });

        request.log.info(
          {
            hookId,
            eventType: event?.type,
            eventId: event?.id,
            dispatchedCount,
          },
          'Processed user Vercel webhook'
        );

        return reply.status(200).send({
          success: true,
          eventId: event?.id,
          dispatched: dispatchedCount,
        });
      } catch (err) {
        request.log.error(err, 'Failed to process user Vercel webhook');
        return reply.status(500).send({ error: 'Internal processing error' });
      }
    }

    // 2. Legacy global webhook endpoint (/api/vercel or /api/webhook/vercel)
    const configuredSecret = request.query.secret || config.VERCEL_WEBHOOK_SECRET;
    if (configuredSecret) {
      if (!verifySignatureOrReply(request, reply, configuredSecret)) {
        return;
      }
    }

    const queryTelegramId = request.query.telegramId;

    try {
      const { dispatchedCount } = await processVercelWebhook(
        event,
        bot,
        queryTelegramId
      );

      request.log.info(
        { eventType: event?.type, eventId: event?.id, dispatchedCount },
        'Processed Vercel webhook'
      );

      return reply.status(200).send({
        success: true,
        eventId: event?.id,
        dispatched: dispatchedCount,
      });
    } catch (err) {
      request.log.error(err, 'Failed to process Vercel webhook');
      return reply.status(500).send({ error: 'Internal processing error' });
    }
  };

  server.post('/api/webhook/vercel', handler);
  server.post('/api/webhook/vercel/:hookId', handler);
  server.post('/api/vercel', handler);
  server.post('/api/vercel/:hookId', handler);
}
