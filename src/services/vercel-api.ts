import axios, { AxiosError } from 'axios';
import {
  VercelUser,
  VercelTeam,
  VercelProject,
  VercelDeployment,
  VercelLogEvent,
  WebAnalyticsResult,
  VercelWebhookRecord,
} from './vercel-types.js';

export const DEFAULT_VERCEL_WEBHOOK_EVENTS = [
  'deployment.created',
  'deployment.succeeded',
  'deployment.error',
  'deployment.canceled',
  'deployment.promoted',
  'deployment.rollback',
  'project.created',
  'project.removed',
  'project.renamed',
] as const;

const VERCEL_API_BASE = 'https://api.vercel.com';

function createClient(token: string, teamId?: string | null) {
  const params: Record<string, string> = {};
  if (teamId) {
    params.teamId = teamId;
  }

  return axios.create({
    baseURL: VERCEL_API_BASE,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    params,
    timeout: 10000,
  });
}

function handleApiError(error: unknown, action: string): never {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const message =
      (error.response?.data as { error?: { message?: string } })?.error
        ?.message || error.message;

    if (status === 401) {
      throw new Error(`Unauthorized (401): The Vercel token is invalid or expired.`);
    }
    if (status === 403) {
      throw new Error(`Forbidden (403): You do not have permission to ${action}.`);
    }
    if (status === 404) {
      throw new Error(`Not Found (404): The requested resource does not exist.`);
    }

    throw new Error(`Vercel API error while trying to ${action}: ${message}`);
  }

  throw new Error(`Unexpected error during ${action}: ${(error as Error).message}`);
}

/**
 * Validates a Vercel Personal Access Token and returns the authenticated user profile.
 */
export async function verifyUser(token: string): Promise<VercelUser> {
  try {
    const client = createClient(token);
    const response = await client.get<{ user: VercelUser }>('/v2/user');
    return response.data.user;
  } catch (err) {
    handleApiError(err, 'verify user token');
  }
}

/**
 * Retrieves the teams the authenticated user has access to.
 */
export async function getTeams(token: string): Promise<VercelTeam[]> {
  try {
    const client = createClient(token);
    const response = await client.get<{ teams: VercelTeam[] }>('/v2/teams');
    return response.data.teams || [];
  } catch (err) {
    handleApiError(err, 'fetch teams');
  }
}

/**
 * Retrieves all projects in the selected workspace (personal account or team).
 */
export async function getProjects(
  token: string,
  teamId?: string | null,
  limit = 20
): Promise<{ projects: VercelProject[] }> {
  try {
    const client = createClient(token, teamId);
    const response = await client.get<{ projects: VercelProject[] }>('/v9/projects', {
      params: { limit },
    });
    return response.data;
  } catch (err) {
    handleApiError(err, 'fetch projects');
  }
}

/**
 * Retrieves details for a specific project by name or ID.
 */
export async function getProject(
  token: string,
  projectIdOrName: string,
  teamId?: string | null
): Promise<VercelProject> {
  try {
    const client = createClient(token, teamId);
    const response = await client.get<VercelProject>(
      `/v9/projects/${encodeURIComponent(projectIdOrName)}`
    );
    return response.data;
  } catch (err) {
    handleApiError(err, `fetch project "${projectIdOrName}"`);
  }
}

/**
 * Retrieves deployment history for a project (or the active workspace when projectId is omitted).
 */
export async function getDeployments(
  token: string,
  projectId?: string,
  limit = 5,
  teamId?: string | null
): Promise<VercelDeployment[]> {
  try {
    const client = createClient(token, teamId);
    const params: { limit: number; projectId?: string } = { limit };
    if (projectId) {
      params.projectId = projectId;
    }
    const response = await client.get<{ deployments: VercelDeployment[] }>(
      '/v6/deployments',
      { params }
    );
    return response.data.deployments || [];
  } catch (err) {
    handleApiError(
      err,
      projectId
        ? `fetch deployments for project "${projectId}"`
        : 'fetch recent deployments'
    );
  }
}

function parseLogEvents(raw: unknown): VercelLogEvent[] {
  if (Array.isArray(raw)) {
    return raw as VercelLogEvent[];
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? (parsed as VercelLogEvent[]) : [];
      } catch {
        return [];
      }
    }
    const events: VercelLogEvent[] = [];
    for (const line of trimmed.split('\n')) {
      const clean = line.trim();
      if (!clean) continue;
      try {
        events.push(JSON.parse(clean) as VercelLogEvent);
      } catch {
        // Ignore malformed NDJSON lines
      }
    }
    return events;
  }
  return [];
}

/**
 * Retrieves build & error logs for a specific deployment.
 * Returns formatted string representing the tail of the build log.
 */
export async function getDeploymentLogs(
  token: string,
  deploymentId: string,
  teamId?: string | null,
  limit = 50
): Promise<string> {
  try {
    const client = createClient(token, teamId);
    const response = await client.get<VercelLogEvent[] | string>(
      `/v3/deployments/${encodeURIComponent(deploymentId)}/events`,
      {
        params: {
          direction: 'backward',
          limit,
        },
      }
    );

    const events = parseLogEvents(response.data);
    if (events.length === 0) {
      return 'No log events available for this deployment.';
    }

    // `direction=backward` returns newest events first; reverse to read chronologically
    const lines = events
      .map((e) => (e.payload?.text ?? e.text)?.trim())
      .filter((text): text is string => Boolean(text))
      .reverse();

    if (lines.length === 0) {
      return 'Log records exist, but contained no terminal text output.';
    }

    // Return the latest lines, capped safely for Telegram's message limit
    const combined = lines.join('\n');
    if (combined.length > 3500) {
      return '...(truncated)...\n' + combined.slice(-3500);
    }
    return combined;
  } catch (err) {
    handleApiError(err, `fetch logs for deployment "${deploymentId}"`);
  }
}

/**
 * Triggers a redeployment of an existing deployment.
 */
export async function redeploy(
  token: string,
  deploymentId: string,
  projectName: string,
  teamId?: string | null
): Promise<{ id: string; url: string; readyState: string }> {
  try {
    const client = createClient(token, teamId);
    const response = await client.post<{
      id: string;
      url: string;
      readyState: string;
    }>(
      '/v13/deployments',
      {
        name: projectName,
        deploymentId,
      },
      {
        params: { forceNew: '1' },
      }
    );
    return response.data;
  } catch (err) {
    handleApiError(err, `redeploy "${projectName}"`);
  }
}

interface VercelVisitsCountFields {
  visitors?: number;
  pageviews?: number;
  value?: number;
}

interface VercelVisitsCountResponse extends VercelVisitsCountFields {
  data?: VercelVisitsCountFields;
}

function extractVisitsMetrics(payload?: VercelVisitsCountResponse): {
  visitors: number;
  pageviews: number | null;
} {
  const source = payload?.data ?? payload;
  const visitors = source?.visitors ?? source?.value ?? 0;
  const pageviews = typeof source?.pageviews === 'number' ? source.pageviews : null;
  return { visitors, pageviews };
}

/**
 * Queries Vercel Web Analytics for 24-hour and 7-day visit metrics.
 * Gracefully handles projects where Web Analytics is disabled.
 */
export async function getWebAnalytics(
  token: string,
  projectId: string,
  teamId?: string | null
): Promise<WebAnalyticsResult> {
  try {
    const client = createClient(token, teamId);
    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

    const fetchRange = (since: number) =>
      client.get<VercelVisitsCountResponse>(
        '/v1/query/web-analytics/visits/count',
        {
          params: {
            projectId,
            since,
            until: now,
          },
        }
      );

    const [res24h, res7d] = await Promise.all([
      fetchRange(oneDayAgo),
      fetchRange(sevenDaysAgo),
    ]);

    const metrics24h = extractVisitsMetrics(res24h.data);
    const metrics7d = extractVisitsMetrics(res7d.data);

    return {
      isEnabled: true,
      visits24h: metrics24h.visitors,
      visits7d: metrics7d.visitors,
      pageviews24h: metrics24h.pageviews,
      pageviews7d: metrics7d.pageviews,
    };
  } catch (err) {
    // If Web Analytics is not enabled or not supported on this project tier, return friendly fallback
    if (axios.isAxiosError(err)) {
      const status = err.response?.status;
      if (status === 400 || status === 403 || status === 404) {
        return {
          isEnabled: false,
          visits24h: null,
          visits7d: null,
          pageviews24h: null,
          pageviews7d: null,
          message:
            'Web Analytics is not enabled for this project. You can enable it in Project Settings ➔ Analytics on Vercel.',
        };
      }
    }

    return {
      isEnabled: false,
      visits24h: null,
      visits7d: null,
      pageviews24h: null,
      pageviews7d: null,
      message: `Unable to fetch analytics: ${(err as Error).message}`,
    };
  }
}

/**
 * Creates a Vercel Account/Team Webhook (available on Pro and Enterprise plans).
 * Returns the created webhook including its one-time signing secret.
 */
export async function createVercelWebhook(
  token: string,
  url: string,
  events: string[] = [...DEFAULT_VERCEL_WEBHOOK_EVENTS],
  teamId?: string | null,
  projectIds?: string[]
): Promise<VercelWebhookRecord> {
  try {
    const client = createClient(token, teamId);
    const body: { url: string; events: string[]; projectIds?: string[] } = {
      url,
      events,
    };
    if (projectIds && projectIds.length > 0) {
      body.projectIds = projectIds;
    }
    const response = await client.post<VercelWebhookRecord>('/v1/webhooks', body);
    return response.data;
  } catch (err) {
    if (axios.isAxiosError(err)) {
      const status = err.response?.status;
      const apiMsg =
        (err.response?.data as { error?: { message?: string } })?.error?.message ||
        err.message;

      if (status === 402 || status === 403) {
        throw new Error(
          `Vercel denied webhook creation (${status}): ${apiMsg}. ` +
            `Note: Programmatic Account/Team Webhooks require a Vercel Pro or Enterprise team.`
        );
      }
    }
    handleApiError(err, 'create Vercel webhook');
  }
}

/**
 * Lists existing Vercel webhooks for the authenticated user or team.
 */
export async function listVercelWebhooks(
  token: string,
  teamId?: string | null
): Promise<VercelWebhookRecord[]> {
  try {
    const client = createClient(token, teamId);
    const response = await client.get<
      VercelWebhookRecord[] | { webhooks?: VercelWebhookRecord[] }
    >('/v1/webhooks');
    if (Array.isArray(response.data)) {
      return response.data;
    }
    return response.data.webhooks || [];
  } catch (err) {
    handleApiError(err, 'list Vercel webhooks');
  }
}

/**
 * Deletes a Vercel webhook by ID.
 */
export async function deleteVercelWebhook(
  token: string,
  webhookId: string,
  teamId?: string | null
): Promise<void> {
  try {
    const client = createClient(token, teamId);
    await client.delete(`/v1/webhooks/${encodeURIComponent(webhookId)}`);
  } catch (err) {
    handleApiError(err, `delete Vercel webhook "${webhookId}"`);
  }
}
