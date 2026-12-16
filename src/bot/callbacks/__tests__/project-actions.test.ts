import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  handleAnalyticsCallback,
  handleProjectsRefresh,
  handleDeploymentsCallback,
  handleLogsCallback,
} from '../project-actions.js';
import * as vercelApi from '../../../services/vercel-api.js';
import type { BotContext } from '../../types.js';

vi.mock('../../../services/vercel-api.js', () => ({
  getProjects: vi.fn(),
  getProject: vi.fn(),
  getDeployments: vi.fn(),
  getDeploymentLogs: vi.fn(),
  getWebAnalytics: vi.fn(),
  redeploy: vi.fn(),
}));

function createMockCtx(data: string, editMessageTextImpl: ReturnType<typeof vi.fn>): BotContext {
  return {
    callbackQuery: { data },
    dbUser: { defaultTeamId: null },
    getVercelToken: () => 'test-token',
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
    editMessageText: editMessageTextImpl,
    reply: vi.fn().mockResolvedValue({}),
  } as unknown as BotContext;
}

describe('Project action callbacks - message not modified handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('handleAnalyticsCallback ignores Telegram "message is not modified" error on refresh', async () => {
    vi.mocked(vercelApi.getProject).mockResolvedValue({
      id: 'prj_123',
      name: 'my-app',
    } as any);
    vi.mocked(vercelApi.getWebAnalytics).mockResolvedValue({
      isEnabled: true,
      visits24h: 10,
      visits7d: 50,
    });

    const editMock = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Call to 'editMessageText' failed! (400: Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message)"
        )
      );
    const ctx = createMockCtx('analytics:my-app', editMock);

    await handleAnalyticsCallback(ctx);

    expect(ctx.answerCallbackQuery).toHaveBeenCalledWith({
      text: 'Fetching Web Analytics...',
    });
    expect(editMock).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('handleAnalyticsCallback still reports non-not-modified errors', async () => {
    vi.mocked(vercelApi.getProject).mockResolvedValue({
      id: 'prj_123',
      name: 'my-app',
    } as any);
    vi.mocked(vercelApi.getWebAnalytics).mockRejectedValue(new Error('Network timeout'));

    const editMock = vi.fn().mockResolvedValue({});
    const ctx = createMockCtx('analytics:my-app', editMock);

    await handleAnalyticsCallback(ctx);

    expect(ctx.reply).toHaveBeenCalledWith('❌ Failed to query analytics: Network timeout');
  });

  it('handleProjectsRefresh ignores "message is not modified" error', async () => {
    vi.mocked(vercelApi.getProjects).mockResolvedValue({
      projects: [{ id: 'prj_1', name: 'my-app', latestDeployments: [] }],
    } as any);

    const editMock = vi
      .fn()
      .mockRejectedValue({ description: 'Bad Request: message is not modified' });
    const ctx = createMockCtx('projects_refresh', editMock);

    await handleProjectsRefresh(ctx);

    expect(editMock).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('handleDeploymentsCallback ignores "message is not modified" error', async () => {
    vi.mocked(vercelApi.getProject).mockResolvedValue({
      id: 'prj_123',
      name: 'my-app',
    } as any);
    vi.mocked(vercelApi.getDeployments).mockResolvedValue([]);

    const editMock = vi
      .fn()
      .mockRejectedValue(new Error('400: Bad Request: message is not modified'));
    const ctx = createMockCtx('deployments:my-app', editMock);

    await handleDeploymentsCallback(ctx);

    expect(editMock).toHaveBeenCalledTimes(1);
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('handleDeploymentsCallback escapes HTML and formats commit messages with underscores/symbols', async () => {
    vi.mocked(vercelApi.getProject).mockResolvedValue({
      id: 'prj_123',
      name: 'my-app',
    } as any);
    vi.mocked(vercelApi.getDeployments).mockResolvedValue([
      {
        uid: 'dpl_err_1',
        name: 'my-app',
        url: 'my-app.vercel.app',
        created: Date.now() - 60_000,
        state: 'ERROR',
        readyState: 'ERROR',
        type: 'LAMBDAS',
        creator: { uid: 'u1', username: 'dev_user' },
        target: 'production',
        meta: {
          githubCommitRef: 'feat/cron_secret',
          githubCommitMessage: 'fix: update CRON_SECRET & <App />',
          githubCommitAuthorName: 'henok_dev',
        },
      },
    ]);

    const editMock = vi.fn().mockResolvedValue({});
    const ctx = createMockCtx('deployments:my-app', editMock);

    await handleDeploymentsCallback(ctx);

    expect(editMock).toHaveBeenCalledWith(
      expect.stringContaining('fix: update CRON_SECRET &amp; &lt;App /&gt;'),
      expect.objectContaining({
        parse_mode: 'HTML',
      })
    );
  });

  it('handleLogsCallback sends HTML-escaped preformatted logs', async () => {
    vi.mocked(vercelApi.getDeploymentLogs).mockResolvedValue(
      'Error in <App /> & ```code``` _test_'
    );

    const ctx = createMockCtx('logs:dpl_abc123', vi.fn());

    await handleLogsCallback(ctx);

    expect(ctx.reply).toHaveBeenCalledWith(
      '📄 <b>Build Logs for Deployment</b> <code>dpl_abc123</code>:\n\n<pre>Error in &lt;App /&gt; &amp; ```code``` _test_</pre>',
      { parse_mode: 'HTML' }
    );
  });
});
