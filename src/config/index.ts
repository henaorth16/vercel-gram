import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  BOT_TOKEN: z.string().min(1, 'BOT_TOKEN is required'),
  ENCRYPTION_KEY: z
    .string()
    .length(64, 'ENCRYPTION_KEY must be a 64-character hex string (32 bytes)'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().default('file:./dev.db'),
  TURSO_DATABASE_URL: z.string().optional(),
  TURSO_AUTH_TOKEN: z.string().optional(),
  VERCEL_WEBHOOK_SECRET: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  ALLOWED_TELEGRAM_USERS: z.string().optional(),
  VERCEL_URL: z.string().optional(),
  APP_BASE_URL: z.string().optional(),
  CRON_SECRET: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formatted = JSON.stringify(parsed.error.format(), null, 2);
  console.error('❌ Environment configuration error:', formatted);
  throw new Error(`Environment configuration error:\n${formatted}`);
}

export const config = {
  ...parsed.data,
  allowedUserIds: parsed.data.ALLOWED_TELEGRAM_USERS
    ? parsed.data.ALLOWED_TELEGRAM_USERS.split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .map(Number)
    : [],
};

/**
 * Resolves the public HTTPS base URL for constructing user-facing Vercel webhook URLs.
 */
export function getWebhookBaseUrl(): string | null {
  const explicit = config.APP_BASE_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, '');
  }

  const vercelUrl = config.VERCEL_URL?.trim();
  if (vercelUrl) {
    const normalized = vercelUrl.startsWith('http')
      ? vercelUrl
      : `https://${vercelUrl}`;
    return normalized.replace(/\/+$/, '');
  }

  return null;
}
