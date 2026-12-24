import { createLogger } from '../logger.js';
import { KuaishouPublishAdapter } from './adapters/kuaishou.js';
import { BilibiliPublishAdapter } from './adapters/bilibili.js';
import { DouyinPublishAdapter } from './adapters/douyin.js';
import { WechatOfficialPublishAdapter } from './adapters/wechat-official.js';
import { WeiboPublishAdapter } from './adapters/weibo.js';
import { PublishAdapterError } from './adapters/common.js';
import { defaultPublishOAuthService } from './oauth.js';
import {
  approvePublishTarget,
  getPublishAccountWithCredentials,
  getPublishTarget,
  getPublishTargetContext,
  recordPublishAttempt,
  recordPublishMetric,
  transitionPublishTarget,
  listPublishAccounts,
} from './store.js';
import type {
  ChannelCapabilities,
  PreflightResult,
  PublishAdapter,
  PublishAdapterContext,
  PublishTargetRecord,
} from './types.js';

const logger = createLogger('publishing');

function defaultAdapters(): Record<string, PublishAdapter> {
  return {
    kuaishou: new KuaishouPublishAdapter(),
    bilibili: new BilibiliPublishAdapter(),
    douyin: new DouyinPublishAdapter(),
    wechat: new WechatOfficialPublishAdapter(),
    weibo: new WeiboPublishAdapter(),
  };
}

let adapters: Record<string, PublishAdapter> = defaultAdapters();
const inFlightTargets = new Set<string>();

export function setPublishingAdapters(next: Record<string, PublishAdapter>): void {
  adapters = { ...next };
}

export function resetPublishingAdapters(): void {
  adapters = defaultAdapters();
}

export function listPublishingCapabilities(): ChannelCapabilities[] {
  return Object.values(adapters).map((adapter) => adapter.capabilities);
}

function sanitizeEvidence(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeEvidence(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (/token|secret|cookie|authorization|password/i.test(key)) continue;
    out[key] = sanitizeEvidence(raw, depth + 1);
  }
  return out;
}

async function buildAdapterContext(userId: string, targetId: string): Promise<{
  adapter: PublishAdapter;
  context: PublishAdapterContext;
}> {
  const found = getPublishTargetContext(userId, targetId);
  if (!found) throw new PublishAdapterError('发布目标不存在', { code: 'TARGET_NOT_FOUND' });
  const { content, target } = found;
  if (target.channel !== 'official_api') {
    throw new PublishAdapterError(`平台 ${target.platform} 当前目标不是官方 API 通道`, {
      code: 'CHANNEL_NOT_OFFICIAL',
    });
  }
  const adapter = adapters[target.platform];
  if (!adapter) {
    throw new PublishAdapterError(`平台 ${target.platform} 暂未实现官方发布适配器`, {
      code: 'ADAPTER_UNAVAILABLE',
    });
  }
  if (!target.accountId) {
    throw new PublishAdapterError('官方发布通道必须先选择账号', { code: 'ACCOUNT_REQUIRED' });
  }
  let account = getPublishAccountWithCredentials(userId, target.accountId);
  if (!account) throw new PublishAdapterError('发布账号不存在', { code: 'ACCOUNT_NOT_FOUND' });
  if (account.platform !== target.platform) {
    throw new PublishAdapterError('账号平台与发布目标不一致', { code: 'ACCOUNT_PLATFORM_MISMATCH' });
  }
  try {
    account = await defaultPublishOAuthService().refreshIfNeeded(userId, account);
  } catch (error) {
    throw new PublishAdapterError(`OAuth 令牌续期失败：${String((error as Error)?.message || error)}`, {
      code: 'OAUTH_REFRESH_FAILED',
    });
  }
  const videoPath = String(target.variant.videoPath || content.mediaPaths[0] || '').trim() || null;
  const coverPath = String(target.variant.coverPath || content.mediaPaths[1] || '').trim() || null;
  return {
    adapter,
    context: { content, target, account, videoPath, coverPath },
  };
}

export async function preflightPublishTarget(userId: string, targetId: string): Promise<PreflightResult> {
  try {
    const { adapter, context } = await buildAdapterContext(userId, targetId);
    return await adapter.validate(context);
  } catch (error) {
    const err = error instanceof PublishAdapterError
      ? error
      : new PublishAdapterError(String((error as Error)?.message || error), { code: 'PREFLIGHT_FAILED' });
    return {
      ok: false,
      errors: [{ code: err.code, message: err.message }],
      warnings: [],
    };
  }
}

function targetAfterPreflightFailure(
  userId: string,
  target: PublishTargetRecord,
  result: PreflightResult,
): PublishTargetRecord {
  const first = result.errors[0];
  recordPublishAttempt({
    userId,
    targetId: target.id,
    action: 'preflight',
    status: 'failed',
    platformCode: first?.code || 'PREFLIGHT_FAILED',
    message: result.errors.map((item) => item.message).join('；'),
    evidence: sanitizeEvidence(result) as Record<string, unknown>,
  });
  if (['approved', 'pending_confirm', 'needs_user_action', 'failed', 'queued'].includes(target.status)) {
    try {
      return transitionPublishTarget(userId, target.id, 'needs_user_action', {
        errorCode: first?.code || 'PREFLIGHT_FAILED',
        errorMessage: result.errors.map((item) => item.message).join('；'),
      });
    } catch {
      // 状态机已推进时保留当前状态，预检证据仍可追踪。
    }
  }
  return target;
}

export async function publishTargetNow(
  userId: string,
  targetId: string,
  opts: { fromQueued?: boolean } = {},
): Promise<PublishTargetRecord> {
  let target = getPublishTarget(userId, targetId);
  if (!target) throw new PublishAdapterError('发布目标不存在', { code: 'TARGET_NOT_FOUND' });
  if (!opts.fromQueued && target.status !== 'approved') {
    throw new PublishAdapterError(
      target.status === 'unknown'
        ? '上次提交结果未知，请先查询对账，不能直接重试'
        : `当前状态 ${target.status} 不能发布，必须先完成确认`,
      { code: 'TARGET_NOT_APPROVED' },
    );
  }
  if (opts.fromQueued && target.status !== 'queued') {
    throw new PublishAdapterError(`目标状态应为 queued，当前为 ${target.status}`, { code: 'TARGET_NOT_QUEUED' });
  }

  const { adapter, context } = await buildAdapterContext(userId, targetId);
  if (!opts.fromQueued) {
    const preflight = await adapter.validate(context);
    if (!preflight.ok) return targetAfterPreflightFailure(userId, target, preflight);
    target = transitionPublishTarget(userId, targetId, 'queued');
  }

  const startedAt = Date.now();
  target = transitionPublishTarget(userId, targetId, 'uploading', { incrementAttempt: true });
  try {
    const result = await adapter.publish({ ...context, target });
    let next = transitionPublishTarget(userId, targetId, 'submitted', {
      platformContentId: result.platformContentId,
      platformUrl: result.platformUrl || null,
      submittedAt: Date.now(),
      errorCode: null,
      errorMessage: null,
    });
    if (result.status === 'under_review') {
      next = transitionPublishTarget(userId, targetId, 'under_review', {
        platformContentId: result.platformContentId,
        platformUrl: result.platformUrl || null,
      });
    } else if (result.status === 'published') {
      next = transitionPublishTarget(userId, targetId, 'published', {
        platformContentId: result.platformContentId,
        platformUrl: result.platformUrl || null,
        publishedAt: Date.now(),
      });
    }
    recordPublishAttempt({
      userId,
      targetId,
      action: 'publish',
      status: 'success',
      platformCode: result.platformContentId,
      message: `已提交，平台 ID：${result.platformContentId}`,
      evidence: sanitizeEvidence(result.raw) as Record<string, unknown>,
      startedAt,
      finishedAt: Date.now(),
    });
    logger.info(`[publishing] target=${targetId} platform=${target.platform} -> ${next.status}`);
    return next;
  } catch (error) {
    const err = error instanceof PublishAdapterError
      ? error
      : new PublishAdapterError(String((error as Error)?.message || error), { code: 'PUBLISH_FAILED' });
    const unknown = err.outcomeUnknown;
    const next = transitionPublishTarget(userId, targetId, unknown ? 'unknown' : 'failed', {
      errorCode: err.platformCode || err.code,
      errorMessage: err.message,
    });
    recordPublishAttempt({
      userId,
      targetId,
      action: 'publish',
      status: 'failed',
      platformCode: err.platformCode || err.code,
      message: err.message,
      evidence: sanitizeEvidence(err.raw) as Record<string, unknown>,
      startedAt,
      finishedAt: Date.now(),
    });
    logger.warn(`[publishing] target=${targetId} failed: ${err.message}`);
    return next;
  }
}

export async function queuePublishTarget(
  userId: string,
  targetId: string,
): Promise<{
  target: PublishTargetRecord;
  queued: boolean;
  preflight: PreflightResult;
}> {
  let target = getPublishTarget(userId, targetId);
  if (!target) throw new PublishAdapterError('发布目标不存在', { code: 'TARGET_NOT_FOUND' });
  if (target.status !== 'approved') {
    throw new PublishAdapterError(`当前状态 ${target.status} 不能发布，必须先完成确认`, {
      code: 'TARGET_NOT_APPROVED',
    });
  }
  const preflight = await preflightPublishTarget(userId, targetId);
  if (!preflight.ok) {
    return {
      target: targetAfterPreflightFailure(userId, target, preflight),
      queued: false,
      preflight,
    };
  }
  if (inFlightTargets.has(targetId)) {
    return { target, queued: false, preflight };
  }
  target = transitionPublishTarget(userId, targetId, 'queued');
  inFlightTargets.add(targetId);
  setImmediate(() => {
    void publishTargetNow(userId, targetId, { fromQueued: true })
      .catch((error) => logger.error(`[publishing] target=${targetId} runner error`, error))
      .finally(() => inFlightTargets.delete(targetId));
  });
  return { target, queued: true, preflight };
}

export async function refreshPublishTarget(userId: string, targetId: string): Promise<PublishTargetRecord> {
  const target = getPublishTarget(userId, targetId);
  if (!target) throw new PublishAdapterError('发布目标不存在', { code: 'TARGET_NOT_FOUND' });
  const { adapter, context } = await buildAdapterContext(userId, targetId);
  if (!target.platformContentId) {
    throw new PublishAdapterError('该目标还没有平台内容 ID，无法查询状态', { code: 'MISSING_PLATFORM_ID' });
  }
  const startedAt = Date.now();
  try {
    const result = await adapter.query({
      content: context.content,
      target,
      account: context.account,
    });
    const nextStatus = result.status;
    let next = target;
    if (nextStatus !== target.status) {
      next = transitionPublishTarget(userId, targetId, nextStatus, {
        platformUrl: result.platformUrl || null,
        errorCode: result.errorCode || null,
        errorMessage: result.errorMessage || null,
        publishedAt: nextStatus === 'published' ? Date.now() : null,
      });
    }
    recordPublishAttempt({
      userId,
      targetId,
      action: 'query',
      status: result.status === 'failed' ? 'failed' : 'success',
      platformCode: result.errorCode || result.status,
      message: result.errorMessage || `平台状态：${result.status}`,
      evidence: sanitizeEvidence(result.raw) as Record<string, unknown>,
      startedAt,
      finishedAt: Date.now(),
    });
    if (result.status === 'published' && adapter.collectMetrics) {
      try {
        const metric = await adapter.collectMetrics({
          content: context.content,
          target: next,
          account: context.account,
        });
        if (metric) {
          recordPublishMetric({
            userId,
            targetId,
            views: metric.views,
            likes: metric.likes,
            comments: metric.comments,
            shares: metric.shares,
            favorites: metric.favorites,
            raw: metric.raw || {},
          });
        }
      } catch (error) {
        logger.warn(`[publishing] target=${targetId} 指标采集失败: ${(error as Error)?.message || error}`);
      }
    }
    return next;
  } catch (error) {
    const err = error instanceof PublishAdapterError
      ? error
      : new PublishAdapterError(String((error as Error)?.message || error), { code: 'QUERY_FAILED' });
    recordPublishAttempt({
      userId,
      targetId,
      action: 'query',
      status: 'failed',
      platformCode: err.platformCode || err.code,
      message: err.message,
      evidence: sanitizeEvidence(err.raw) as Record<string, unknown>,
      startedAt,
      finishedAt: Date.now(),
    });
    throw err;
  }
}

export function approveTargetForPublishing(userId: string, targetId: string): PublishTargetRecord {
  return approvePublishTarget(userId, targetId);
}

export function publishingAccountSummary(userId: string): Record<string, Array<{ id: string; label: string }>> {
  const out: Record<string, Array<{ id: string; label: string }>> = {};
  for (const account of listPublishAccounts(userId)) {
    (out[account.platform] ||= []).push({ id: account.id, label: account.label });
  }
  return out;
}
