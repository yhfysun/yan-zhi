/**
 * GitHub 记忆同步处理器（2026-12-19）。
 *
 * 从已授权的 GitHub OAuth connector 拉取增量事件：
 * - notifications（未读 → 标记已读）
 * - received_events（用户相关 PR review/comment/push）
 *
 * 转换为 Markdown → 由调度器写入记忆。
 */
import { registerSyncHandler, type SyncSource } from './memory-sync-scheduler.js';
import { createLogger } from './logger.js';

const logger = createLogger('memory-sync-github');

const GITHUB_API = 'https://api.github.com';
const USER_AGENT = 'YanZhi-MemorySync/1.0';

interface GitHubEvent {
  id: string;
  type: string;
  created_at: string;
  repo?: { name: string };
  payload?: any;
}

interface GitHubNotification {
  id: string;
  unread: boolean;
  reason: string;
  subject: { title: string; type: string; url: string };
  repository: { full_name: string };
  updated_at: string;
}

async function fetchGitHubNotifications(accessToken: string, since?: string): Promise<Array<{
  title: string; content: string; tags: string[]; idempotencyKey: string; externalUrl?: string;
}>> {
  const url = new URL(`${GITHUB_API}/notifications`);
  if (since) url.searchParams.set('since', since);
  url.searchParams.set('all', 'false'); // 只看未读

  const resp = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
    },
  });
  if (!resp.ok) {
    throw new Error(`GitHub notifications API ${resp.status}: ${await resp.text().catch(() => '')}`);
  }
  const notifications = await resp.json() as GitHubNotification[];

  return notifications.map((n) => ({
    title: `[${n.reason}] ${n.subject.title}`,
    content: `仓库: ${n.repository.full_name}\n类型: ${n.subject.type}\n原因: ${n.reason}\n时间: ${n.updated_at}`,
    tags: ['github', `repo:${n.repository.full_name}`, `reason:${n.reason}`],
    idempotencyKey: `gh-notif:${n.id}`,
    externalUrl: n.subject.url?.replace('api.github.com/repos', 'github.com').replace(/\/(pulls|issues)\//, '/(pull|issues)/') || undefined,
  }));
}

async function fetchGitHubEvents(accessToken: string, username: string, since?: string): Promise<Array<{
  title: string; content: string; tags: string[]; idempotencyKey: string; externalUrl?: string;
}>> {
  const url = new URL(`${GITHUB_API}/users/${username}/received_events`);
  url.searchParams.set('per_page', '30');

  const resp = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
    },
  });
  if (!resp.ok) {
    throw new Error(`GitHub events API ${resp.status}: ${await resp.text().catch(() => '')}`);
  }
  let events = await resp.json() as GitHubEvent[];

  // 按时间过滤增量
  if (since) {
    const sinceDate = new Date(since).getTime();
    events = events.filter((e) => new Date(e.created_at).getTime() > sinceDate);
  }

  // 只保留有价值的 event 类型
  const INTERESTING = ['PullRequestEvent', 'PullRequestReviewEvent', 'PullRequestReviewCommentEvent', 'IssuesEvent', 'IssueCommentEvent', 'PushEvent', 'ReleaseEvent'];
  events = events.filter((e) => INTERESTING.includes(e.type));

  return events.map((e) => {
    const repoName = e.repo?.name || 'unknown';
    let title = '';
    let content = '';
    let extUrl = '';

    switch (e.type) {
      case 'PullRequestEvent': {
        const pr = e.payload?.pull_request;
        title = `PR ${e.payload?.action}: ${pr?.title || ''} (${repoName})`;
        content = `状态: ${pr?.state} | 作者: ${pr?.user?.login} | 合并: ${pr?.merged ? '是' : '否'}\n${pr?.body?.slice(0, 500) || ''}`;
        extUrl = pr?.html_url;
        break;
      }
      case 'PullRequestReviewEvent': {
        const review = e.payload?.review;
        const pr = e.payload?.pull_request;
        title = `PR Review (${review?.state}): ${pr?.title || ''} (${repoName})`;
        content = `审阅人: ${review?.user?.login} | 结论: ${review?.state}\n${review?.body?.slice(0, 300) || ''}`;
        extUrl = pr?.html_url;
        break;
      }
      case 'IssueCommentEvent': {
        const issue = e.payload?.issue;
        title = `Issue 评论: ${issue?.title || ''} (${repoName})`;
        content = `评论人: ${e.payload?.comment?.user?.login}\n${e.payload?.comment?.body?.slice(0, 500) || ''}`;
        extUrl = issue?.html_url;
        break;
      }
      case 'PushEvent': {
        const commits = (e.payload?.commits || []).slice(0, 5);
        title = `Push (${repoName}): ${commits.length} 个 commit`;
        content = commits.map((c: any) => `  - ${c.message?.split('\n')[0]} (${c.sha?.slice(0, 7)})`).join('\n');
        extUrl = `https://github.com/${repoName}`;
        break;
      }
      case 'ReleaseEvent': {
        const release = e.payload?.release;
        title = `Release: ${release?.tag_name} (${repoName})`;
        content = release?.body?.slice(0, 500) || '';
        extUrl = release?.html_url;
        break;
      }
      default:
        title = `${e.type} (${repoName})`;
        content = JSON.stringify(e.payload || {}).slice(0, 500);
    }

    return {
      title,
      content: `时间: ${e.created_at}\n${content}`,
      tags: ['github', `repo:${repoName}`, `event:${e.type}`],
      idempotencyKey: `gh-event:${e.id}`,
      externalUrl: extUrl || undefined,
    };
  });
}

// 注册处理器
registerSyncHandler({
  type: 'github',
  async fetchDelta(source: SyncSource, accessToken: string) {
    const since = source.watermark; // ISO date string
    const username = source.config?.username;

    const results: Array<{ title: string; content: string; tags: string[]; idempotencyKey: string; externalUrl?: string }> = [];

    // 1. 通知（不依赖 username，直接用 token 调）
    try {
      const notifs = await fetchGitHubNotifications(accessToken, since);
      results.push(...notifs);
    } catch (e) {
      logger.warn('[github-sync] 拉取通知失败:', e instanceof Error ? e.message : e);
    }

    // 2. 事件流（需要 username）
    if (username) {
      try {
        const events = await fetchGitHubEvents(accessToken, username, since);
        results.push(...events);
      } catch (e) {
        logger.warn('[github-sync] 拉取事件失败:', e instanceof Error ? e.message : e);
      }
    }

    // 去重（同一个 idempotencyKey 只保留一条）
    const seen = new Set<string>();
    return results.filter((r) => {
      if (seen.has(r.idempotencyKey)) return false;
      seen.add(r.idempotencyKey);
      return true;
    });
  },
});
