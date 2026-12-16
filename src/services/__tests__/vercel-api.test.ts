import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import {
  verifyUser,
  getTeams,
  getProjects,
  getProject,
  getDeployments,
  getDeploymentLogs,
  redeploy,
  getWebAnalytics,
  createVercelWebhook,
  listVercelWebhooks,
  deleteVercelWebhook,
} from '../vercel-api.js';

vi.mock('axios');

describe('Vercel REST API Client', () => {
  const token = 'test_token_123';
  const teamId = 'team_abc123';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifyUser should return user profile', async () => {
    const mockUser = { id: 'usr_1', username: 'alex', email: 'alex@example.com' };
    const mockGet = vi.fn().mockResolvedValue({ data: { user: mockUser } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const user = await verifyUser(token);
    expect(user).toEqual(mockUser);
    expect(mockGet).toHaveBeenCalledWith('/v2/user');
  });

  it('getTeams should return teams list', async () => {
    const mockTeams = [{ id: 'team_1', slug: 'my-team', name: 'My Team' }];
    const mockGet = vi.fn().mockResolvedValue({ data: { teams: mockTeams } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const teams = await getTeams(token);
    expect(teams).toEqual(mockTeams);
    expect(mockGet).toHaveBeenCalledWith('/v2/teams');
  });

  it('getProjects should include limit and teamId', async () => {
    const mockProjects = [{ id: 'prj_1', name: 'app' }];
    const mockGet = vi.fn().mockResolvedValue({ data: { projects: mockProjects } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const res = await getProjects(token, teamId, 10);
    expect(res.projects).toEqual(mockProjects);
    expect(mockGet).toHaveBeenCalledWith('/v9/projects', { params: { limit: 10 } });
  });

  it('getProject should fetch single project by name or ID', async () => {
    const mockProject = { id: 'prj_1', name: 'my-web-app' };
    const mockGet = vi.fn().mockResolvedValue({ data: mockProject });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const res = await getProject(token, 'my-web-app', teamId);
    expect(res).toEqual(mockProject);
    expect(mockGet).toHaveBeenCalledWith('/v9/projects/my-web-app');
  });

  it('getDeployments should fetch deployment history', async () => {
    const mockDeployments = [
      { uid: 'dpl_1', name: 'app', state: 'READY', readyState: 'READY' },
    ];
    const mockGet = vi.fn().mockResolvedValue({ data: { deployments: mockDeployments } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const res = await getDeployments(token, 'prj_1', 5, teamId);
    expect(res).toEqual(mockDeployments);
    expect(mockGet).toHaveBeenCalledWith('/v6/deployments', {
      params: { projectId: 'prj_1', limit: 5 },
    });
  });

  it('getDeployments should omit projectId when fetching workspace deployments', async () => {
    const mockDeployments = [
      { uid: 'dpl_2', name: 'app-two', state: 'READY', readyState: 'READY' },
    ];
    const mockGet = vi.fn().mockResolvedValue({ data: { deployments: mockDeployments } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const res = await getDeployments(token, undefined, 5, teamId);
    expect(res).toEqual(mockDeployments);
    expect(mockGet).toHaveBeenCalledWith('/v6/deployments', {
      params: { limit: 5 },
    });
  });

  it('getDeploymentLogs should query /v3 events with direction=backward and format log text chronologically', async () => {
    const mockEvents = [
      { created: 2, payload: { text: 'Error: Cannot find module ./App' } },
      { created: 1, payload: { text: 'Building...' } },
    ];
    const mockGet = vi.fn().mockResolvedValue({ data: mockEvents });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const logs = await getDeploymentLogs(token, 'dpl_1');
    expect(mockGet).toHaveBeenCalledWith('/v3/deployments/dpl_1/events', {
      params: { direction: 'backward', limit: 50 },
    });
    expect(logs).toBe('Building...\nError: Cannot find module ./App');
  });

  it('getDeploymentLogs should parse NDJSON string responses and top-level text fields', async () => {
    const ndjson = [
      JSON.stringify({ created: 2, text: 'Done!' }),
      JSON.stringify({ created: 1, payload: { text: 'Starting...' } }),
    ].join('\n');
    const mockGet = vi.fn().mockResolvedValue({ data: ndjson });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const logs = await getDeploymentLogs(token, 'dpl_2');
    expect(logs).toBe('Starting...\nDone!');
  });

  it('redeploy should trigger deployment with forceNew=1', async () => {
    const mockResp = { id: 'dpl_2', url: 'https://app-new.vercel.app', readyState: 'BUILDING' };
    const mockPost = vi.fn().mockResolvedValue({ data: mockResp });
    vi.mocked(axios.create).mockReturnValue({ post: mockPost } as any);

    const res = await redeploy(token, 'dpl_1', 'my-app', teamId);
    expect(res).toEqual(mockResp);
    expect(mockPost).toHaveBeenCalledWith(
      '/v13/deployments',
      { name: 'my-app', deploymentId: 'dpl_1' },
      { params: { forceNew: '1' } }
    );
  });

  it('getWebAnalytics should query with since/until and parse visitors & pageviews', async () => {
    const mockGet = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: { visitors: 4, pageviews: 9 } } })
      .mockResolvedValueOnce({ data: { visitors: 21, pageviews: 48 } });
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const analytics = await getWebAnalytics(token, 'prj_1');

    expect(analytics).toEqual({
      isEnabled: true,
      visits24h: 4,
      visits7d: 21,
      pageviews24h: 9,
      pageviews7d: 48,
    });
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenNthCalledWith(1, '/v1/query/web-analytics/visits/count', {
      params: expect.objectContaining({
        projectId: 'prj_1',
        since: expect.any(Number),
        until: expect.any(Number),
      }),
    });
    const firstParams = mockGet.mock.calls[0][1].params;
    const secondParams = mockGet.mock.calls[1][1].params;
    expect(firstParams).not.toHaveProperty('from');
    expect(firstParams).not.toHaveProperty('to');
    expect(secondParams.since).toBeLessThan(firstParams.since);
  });

  it('getWebAnalytics should gracefully handle disabled analytics without throwing', async () => {
    const axiosError: any = new Error('Request failed with status code 404');
    axiosError.isAxiosError = true;
    axiosError.response = { status: 404 };

    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    const mockGet = vi.fn().mockRejectedValue(axiosError);
    vi.mocked(axios.create).mockReturnValue({ get: mockGet } as any);

    const analytics = await getWebAnalytics(token, 'prj_1');
    expect(analytics.isEnabled).toBe(false);
    expect(analytics.visits24h).toBeNull();
    expect(analytics.message).toContain('Web Analytics is not enabled');
  });

  it('createVercelWebhook should post to /v1/webhooks and return secret', async () => {
    const mockHook = {
      id: 'hook_1',
      url: 'https://bot.example.com/api/vercel/abc',
      events: ['deployment.error'],
      secret: 'sec_one_time',
      createdAt: 1,
      updatedAt: 1,
    };
    const mockPost = vi.fn().mockResolvedValue({ data: mockHook });
    vi.mocked(axios.create).mockReturnValue({ post: mockPost } as any);

    const res = await createVercelWebhook(
      token,
      'https://bot.example.com/api/vercel/abc',
      ['deployment.error'],
      teamId
    );
    expect(res).toEqual(mockHook);
    expect(mockPost).toHaveBeenCalledWith('/v1/webhooks', {
      url: 'https://bot.example.com/api/vercel/abc',
      events: ['deployment.error'],
    });
  });

  it('createVercelWebhook should surface plan restriction on 403', async () => {
    const axiosError: any = new Error('Forbidden');
    axiosError.isAxiosError = true;
    axiosError.response = {
      status: 403,
      data: { error: { message: 'Pro plan required' } },
    };
    vi.mocked(axios.isAxiosError).mockReturnValue(true);
    const mockPost = vi.fn().mockRejectedValue(axiosError);
    vi.mocked(axios.create).mockReturnValue({ post: mockPost } as any);

    await expect(
      createVercelWebhook(token, 'https://bot.example.com/api/vercel/abc')
    ).rejects.toThrow(/Pro or Enterprise/);
  });

  it('listVercelWebhooks and deleteVercelWebhook should call /v1/webhooks endpoints', async () => {
    const mockGet = vi.fn().mockResolvedValue({ data: [{ id: 'hook_1' }] });
    const mockDelete = vi.fn().mockResolvedValue({});
    vi.mocked(axios.create).mockReturnValue({
      get: mockGet,
      delete: mockDelete,
    } as any);

    const hooks = await listVercelWebhooks(token, teamId);
    expect(hooks).toEqual([{ id: 'hook_1' }]);
    expect(mockGet).toHaveBeenCalledWith('/v1/webhooks');

    await deleteVercelWebhook(token, 'hook_1', teamId);
    expect(mockDelete).toHaveBeenCalledWith('/v1/webhooks/hook_1');
  });
});
