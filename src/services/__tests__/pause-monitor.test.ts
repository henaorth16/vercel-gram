import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { Bot } from 'grammy';
import { BotContext } from '../../bot/types.js';
import { prisma } from '../../db/client.js';
import { encryptToken } from '../../security/crypto.js';
import {
  detectProjectPausedState,
  checkPausedProjects,
} from '../pause-monitor.js';
import * as vercelApi from '../vercel-api.js';

vi.mock('axios');

describe('Pause Monitor Service', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('detectProjectPausedState detects 503 DEPLOYMENT_PAUSED header', async () => {
    vi.mocked(axios.head).mockResolvedValue({
      status: 503,
      headers: { 'x-vercel-error': 'DEPLOYMENT_PAUSED' },
    } as any);

    const state = await detectProjectPausedState({
      id: 'prj_1',
      name: 'paused-app',
      accountId: 'acc_1',
      createdAt: 1,
      updatedAt: 1,
      targets: {
        production: {
          id: 'dpl_1',
          url: 'paused-app.vercel.app',
          readyState: 'READY',
          createdAt: 1,
        },
      },
    });

    expect(state).toBe('PAUSED');
  });

  it('detectProjectPausedState returns ACTIVE for 200 OK', async () => {
    vi.mocked(axios.head).mockResolvedValue({
      status: 200,
      headers: {},
    } as any);

    const state = await detectProjectPausedState({
      id: 'prj_1',
      name: 'healthy-app',
      accountId: 'acc_1',
      createdAt: 1,
      updatedAt: 1,
      targets: {
        production: {
          id: 'dpl_1',
          url: 'healthy-app.vercel.app',
          readyState: 'READY',
          createdAt: 1,
        },
      },
    });

    expect(state).toBe('ACTIVE');
  });

  it('checkPausedProjects sends alert on ACTIVE -> PAUSED transition', async () => {
    const enc = encryptToken('vercel_pat_123');
    vi.spyOn(prisma.user, 'findMany').mockResolvedValue([
      {
        id: 'usr_1',
        telegramId: '999000',
        encryptedToken: enc.encrypted,
        tokenIv: enc.iv,
        tokenTag: enc.tag,
        defaultTeamId: null,
        notifyOnPause: true,
        trackedProjects: [],
      },
    ] as any);

    vi.spyOn(vercelApi, 'getProjects').mockResolvedValue({
      projects: [
        {
          id: 'prj_paused',
          name: 'billing-paused-app',
          accountId: 'acc_1',
          createdAt: 1,
          updatedAt: 1,
          paused: true,
        } as any,
      ],
    });

    const upsertSpy = vi
      .spyOn(prisma.trackedProject, 'upsert')
      .mockResolvedValue({} as any);

    const mockBot = {
      api: {
        sendMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
      },
    } as unknown as Bot<BotContext>;

    const result = await checkPausedProjects(mockBot);

    expect(result).toEqual({
      checkedUsers: 1,
      checkedProjects: 1,
      alertsSent: 1,
    });
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          projectId: 'prj_paused',
          lastKnownState: 'PAUSED',
        }),
      })
    );
    expect(mockBot.api.sendMessage).toHaveBeenCalledWith(
      '999000',
      expect.stringContaining('App Paused — billing-paused-app'),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
  });
});
