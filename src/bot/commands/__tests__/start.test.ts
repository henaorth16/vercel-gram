import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleStart } from '../start.js';
import { prisma } from '../../../db/client.js';
import type { BotContext } from '../../types.js';

describe('/start command and BotUser persistence', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('upserts BotUser with username and firstName on first /start', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({
      id: 'bu_1',
      telegramId: '424242',
      username: 'alice_dev',
      firstName: 'Alice',
      startCount: 1,
      firstStartedAt: new Date(),
      lastStartedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any);

    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 424242, is_bot: false, first_name: 'Alice', username: 'alice_dev' },
      message: { text: '/start' },
      updateMeta: { update_type: 'message', command: '/start' },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy).toHaveBeenCalledWith({
      where: { telegramId: '424242' },
      create: expect.objectContaining({
        telegramId: '424242',
        username: 'alice_dev',
        firstName: 'Alice',
        startCount: 1,
        firstStartedAt: expect.any(Date),
        lastStartedAt: expect.any(Date),
      }),
      update: expect.objectContaining({
        username: 'alice_dev',
        firstName: 'Alice',
        startCount: { increment: 1 },
        lastStartedAt: expect.any(Date),
      }),
    });
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining('Welcome to vercel-gram!'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });

  it('stores null username when Telegram user has no @username', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 999, is_bot: false, first_name: 'NoUsername' },
      message: { text: '/start ref_123' },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { telegramId: '999' },
        create: expect.objectContaining({
          telegramId: '999',
          username: null,
          firstName: 'NoUsername',
        }),
        update: expect.objectContaining({
          username: null,
          firstName: 'NoUsername',
        }),
      })
    );
  });

  it('persists /start@botname invocations without requiring updateMeta', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 777, is_bot: false, first_name: 'Bot Mention', username: 'bob' },
      message: { text: '/start@vercelgram_bot payload' },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('does not record BotUser when invoked via /help', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 424242, is_bot: false, first_name: 'Alice', username: 'alice_dev' },
      message: { text: '/help' },
      updateMeta: { update_type: 'message', command: '/help' },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('does not record BotUser when invoked via /help without updateMeta', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 424242, is_bot: false, first_name: 'Alice', username: 'alice_dev' },
      message: { text: '/help@vercelgram_bot' },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('skips recording when ctx.from is missing or is a bot', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});

    await handleStart({
      message: { text: '/start' },
      dbUser: null,
      reply,
    } as unknown as BotContext);

    await handleStart({
      from: { id: 123, is_bot: true, first_name: 'OtherBot', username: 'other_bot' },
      message: { text: '/start' },
      dbUser: null,
      reply,
    } as unknown as BotContext);

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledTimes(2);
  });

  it('logs DB errors and still sends welcome message', async () => {
    const dbError = new Error('SQLITE_BUSY');
    vi.spyOn(prisma.botUser, 'upsert').mockRejectedValue(dbError);
    const errorLog = vi.fn();
    const reply = vi.fn().mockResolvedValue({});

    const ctx = {
      from: { id: 555, is_bot: false, first_name: 'Charlie', username: 'charlie' },
      message: { text: '/start' },
      updateMeta: { update_type: 'message', command: '/start' },
      logger: { error: errorLog },
      dbUser: null,
      reply,
    } as unknown as BotContext;

    await expect(handleStart(ctx)).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledWith(
      expect.objectContaining({
        processing_step: 'record_bot_user_start',
        telegram_user_id: '555',
        error: 'SQLITE_BUSY',
      }),
      'Failed to record bot user start in database'
    );
    expect(reply).toHaveBeenCalledTimes(1);
  });

  it('records BotUser and shows connected status for connected users', async () => {
    const upsertSpy = vi.spyOn(prisma.botUser, 'upsert').mockResolvedValue({} as any);
    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      from: { id: 888, is_bot: false, first_name: 'Dana', username: 'dana_tg' },
      message: { text: '/start' },
      updateMeta: { update_type: 'message', command: '/start' },
      dbUser: { encryptedToken: 'enc', vercelUsername: 'dana-vercel' },
      reply,
    } as unknown as BotContext;

    await handleStart(ctx);

    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining('*Status: Connected* as *dana-vercel*'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });
});
