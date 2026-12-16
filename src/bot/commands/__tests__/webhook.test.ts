import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleWebhook } from '../webhook.js';
import {
  handleWebhookCallback,
  handleAlertsCallback,
  handleProjectMuteToggle,
} from '../../callbacks/webhook-actions.js';
import { prisma } from '../../../db/client.js';
import { decryptToken } from '../../../security/crypto.js';
import { config } from '../../../config/index.js';
import * as vercelApi from '../../../services/vercel-api.js';
import type { BotContext } from '../../types.js';

vi.mock('../../../services/vercel-api.js', async () => {
  const actual = await vi.importActual<typeof import('../../../services/vercel-api.js')>(
    '../../../services/vercel-api.js'
  );
  return {
    ...actual,
    createVercelWebhook: vi.fn(),
    deleteVercelWebhook: vi.fn(),
    getProject: vi.fn(),
  };
});

function createMockUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'usr_1',
    telegramId: '12345',
    telegramUsername: 'tester',
    encryptedToken: 'enc',
    tokenIv: 'iv',
    tokenTag: 'tag',
    vercelUserId: 'v_usr_1',
    vercelUsername: 'tester',
    vercelEmail: 'tester@example.com',
    defaultTeamId: null,
    notifyOnSuccess: true,
    notifyOnError: true,
    notifyOnCreated: false,
    notifyOnPause: true,
    mutePreviewBuilds: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function createMockWebhook(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wh_1',
    userId: 'usr_1',
    publicId: 'pub_abc123',
    teamId: null,
    vercelWebhookId: null,
    encryptedSecret: null,
    secretIv: null,
    secretTag: null,
    isActive: true,
    lastEventAt: null,
    lastEventType: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('/webhook command and callbacks', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('prompts /connect when user is not connected', async () => {
    const reply = vi.fn().mockResolvedValue({});
    const ctx = { dbUser: null, reply } as unknown as BotContext;

    await handleWebhook(ctx);
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining('Not Connected'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });

  it('displays generated webhook URL for connected user', async () => {
    const origAppBaseUrl = config.APP_BASE_URL;
    (config as any).APP_BASE_URL = 'https://vercelgram.example.com';

    const user = createMockUser();
    const webhook = createMockWebhook();

    vi.spyOn(prisma.userWebhook, 'findFirst').mockResolvedValue(webhook as any);

    const reply = vi.fn().mockResolvedValue({});
    const ctx = {
      dbUser: user,
      message: { text: '/webhook' },
      reply,
    } as unknown as BotContext;

    await handleWebhook(ctx);

    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining('https://vercelgram.example.com/api/vercel/pub_abc123'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );

    (config as any).APP_BASE_URL = origAppBaseUrl;
  });

  it('/webhook secret deletes message and stores AES-256-GCM encrypted secret', async () => {
    const user = createMockUser();
    const webhook = createMockWebhook();

    vi.spyOn(prisma.userWebhook, 'findFirst').mockResolvedValue(webhook as any);
    const updateSpy = vi
      .spyOn(prisma.userWebhook, 'update')
      .mockImplementation((async ({ data }: any) => ({
        ...webhook,
        ...data,
      })) as any);

    const deleteMessage = vi.fn().mockResolvedValue(true);
    const reply = vi.fn().mockResolvedValue({});

    const ctx = {
      dbUser: user,
      message: { text: '/webhook secret my_super_secret_key' },
      deleteMessage,
      reply,
    } as unknown as BotContext;

    await handleWebhook(ctx);

    expect(deleteMessage).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledTimes(1);

    const savedData = updateSpy.mock.calls[0][0].data as {
      encryptedSecret: string;
      secretIv: string;
      secretTag: string;
    };
    const decrypted = decryptToken(
      savedData.encryptedSecret,
      savedData.secretIv,
      savedData.secretTag
    );
    expect(decrypted).toBe('my_super_secret_key');
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining('signing secret saved and encrypted'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });

  it('handleWebhookCallback auto_create registers webhook in Vercel and saves encrypted secret', async () => {
    const origAppBaseUrl = config.APP_BASE_URL;
    (config as any).APP_BASE_URL = 'https://vercelgram.example.com';

    const user = createMockUser({ defaultTeamId: 'team_123' });
    const webhook = createMockWebhook({ teamId: 'team_123' });

    vi.spyOn(prisma.userWebhook, 'findFirst').mockResolvedValue(webhook as any);
    const updateSpy = vi
      .spyOn(prisma.userWebhook, 'update')
      .mockImplementation((async ({ data }: any) => ({
        ...webhook,
        ...data,
      })) as any);

    vi.mocked(vercelApi.createVercelWebhook).mockResolvedValue({
      id: 'account_hook_99',
      url: 'https://vercelgram.example.com/api/vercel/pub_abc123',
      events: ['deployment.error'],
      secret: 'vercel_returned_secret',
      createdAt: 1,
      updatedAt: 1,
    });

    const editMessageText = vi.fn().mockResolvedValue({});
    const answerCallbackQuery = vi.fn().mockResolvedValue(true);
    const ctx = {
      dbUser: user,
      getVercelToken: () => 'v_token',
      callbackQuery: { data: 'webhook:auto_create' },
      answerCallbackQuery,
      editMessageText,
      reply: vi.fn(),
    } as unknown as BotContext;

    await handleWebhookCallback(ctx);

    expect(vercelApi.createVercelWebhook).toHaveBeenCalledWith(
      'v_token',
      'https://vercelgram.example.com/api/vercel/pub_abc123',
      expect.arrayContaining(['deployment.error', 'deployment.succeeded']),
      'team_123'
    );
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vercelWebhookId: 'account_hook_99',
          encryptedSecret: expect.any(String),
        }),
      })
    );
    expect(editMessageText).toHaveBeenCalledWith(
      expect.stringContaining('Webhook registered on Vercel automatically'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );

    (config as any).APP_BASE_URL = origAppBaseUrl;
  });

  it('handleAlertsCallback toggles notifyOnPause preference', async () => {
    const user = createMockUser({ notifyOnPause: true });
    const updatedUser = createMockUser({ notifyOnPause: false });

    vi.spyOn(prisma.user, 'findUnique')
      .mockResolvedValueOnce(user as any)
      .mockResolvedValueOnce(updatedUser as any);
    const updateSpy = vi
      .spyOn(prisma.user, 'update')
      .mockResolvedValue(updatedUser as any);

    const editMessageText = vi.fn().mockResolvedValue({});
    const ctx = {
      dbUser: user,
      callbackQuery: { data: 'alerts:toggle:notifyOnPause' },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageText,
    } as unknown as BotContext;

    await handleAlertsCallback(ctx);

    expect(updateSpy).toHaveBeenCalledWith({
      where: { id: 'usr_1' },
      data: { notifyOnPause: false },
    });
    expect(editMessageText).toHaveBeenCalledWith(
      expect.stringContaining('Notification Preferences'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });

  it('handleProjectMuteToggle toggles TrackedProject.isMuted', async () => {
    const user = createMockUser();
    vi.mocked(vercelApi.getProject).mockResolvedValue({
      id: 'prj_1',
      name: 'my-app',
      accountId: 'acc_1',
      createdAt: 1,
      updatedAt: 1,
    } as any);

    vi.spyOn(prisma.trackedProject, 'findUnique').mockResolvedValue(null);
    const upsertSpy = vi
      .spyOn(prisma.trackedProject, 'upsert')
      .mockResolvedValue({ isMuted: true } as any);

    const ctx = {
      dbUser: user,
      getVercelToken: () => 'v_token',
      callbackQuery: { data: 'project_mute:my-app' },
      answerCallbackQuery: vi.fn().mockResolvedValue(true),
      editMessageText: vi.fn().mockResolvedValue({}),
    } as unknown as BotContext;

    await handleProjectMuteToggle(ctx);

    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ projectId: 'prj_1', isMuted: true }),
        update: expect.objectContaining({ isMuted: true }),
      })
    );
  });
});
