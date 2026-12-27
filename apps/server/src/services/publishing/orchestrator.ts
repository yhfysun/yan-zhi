import { createLogger } from '../logger.js';
import { KuaishouPublishAdapter } from './adapters/kuaishou.js';
import { BilibiliPublishAdapter } from './adapters/bilibili.js';
import { DouyinPublishAdapter } from './adapters/douyin.js';
import { WechatOfficialPublishAdapter } from './adapters/wechat-official.js';
import { WeiboPublishAdapter } from './adapters/weibo.js';
import { PublishAdapterError } from './adapters/common.js';
import { defaultPublishOAuthService } from './oauth.js';
import { relayContentMedia } from './media-relay.js';
import {
  approvePublishTarget,
  getPublishAccountWithCredentials,
  getPublishContent,
  getPublishTarget,
  getPublishTargetContext,
  recordPublishAttempt,
  recordPublishMetric,
  resetPublishTargetForRetry,
  transitionPublishTarget,
  updatePublishContentBody,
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

  const { adapter, context: builtContext } = await buildAdapterContext(userId, targetId);
  let context = builtContext;
  if (!opts.fromQueued) {
    const preflight = await adapter.validate(context);
    if (!preflight.ok) return targetAfterPreflightFailure(userId, target, preflight);
    target = transitionPublishTarget(userId, targetId, 'queued');
  }

  const startedAt = Date.now();
  target = transitionPublishTarget(userId, targetId, 'uploading', { incrementAttempt: true });
  // media_relay：正文图片转存到目标平台图床，替换 URL 并回写内容哈希
  if (adapter.uploadMedia && String(context.content.content || '').trim()) {
    try {
      const relay = await relayContentMedia({
        content: String(context.content.content || ''),
        upload: (media) => adapter.uploadMedia!({ ...context, target }, media),
      });
      if (relay.relayed.length) {
        const updated = updatePublishContentBody(userId, context.content.id, { content: relay.content });
        context = { ...context, content: updated };
      }
      if (relay.relayed.length || relay.skipped.length) {
        recordPublishAttempt({
          userId,
          targetId,
          action: 'media_relay',
          status: relay.skipped.length && !relay.relayed.length ? 'failed' : 'success',
          platformCode: 'MEDIA_RELAY',
          message: `转存 ${relay.relayed.length} 张图片，跳过 ${relay.skipped.length} 张`,
          evidence: sanitizeEvidence(relay) as Record<string, unknown>,
          startedAt,
          finishedAt: Date.now(),
        });
      }
    } catch (error) {
      logger.warn(`[publishing] target=${targetId} media_relay 失败: ${(error as Error)?.message || error}`);
    }
  }
  const contentSha = String(context.content.contentHash || '');
  // ★ 草稿关联更新（2026-12-27，对标 Wechat Converter）：内容修订后重推，
  //   若平台适配器支持更新远端草稿且内容哈希已变化，则更新已有草稿而不是新建第二份。
  const updatingRemote = !!(
    target.remoteRef
    && adapter.updateRemote
    && target.remoteContentSha
    && target.remoteContentSha !== contentSha
  );
  try {
    const result = updatingRemote
      ? await adapter.updateRemote!({ ...context, target }, target.remoteRef!)
      : await adapter.publish({ ...context, target });
    const remoteRef = result.remoteRef ?? target.remoteRef ?? null;
    let next = transitionPublishTarget(userId, targetId, 'submitted', {
      platformContentId: result.platformContentId,
      platformUrl: result.platformUrl || null,
      remoteRef,
      remoteContentSha: contentSha,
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
      action: updatingRemote ? 'update_draft' : 'publish',
      status: 'success',
      platformCode: result.platformContentId,
      message: updatingRemote
        ? `已更新远端草稿并提交，平台 ID：${result.platformContentId}`
        : `已提交，平台 ID：${result.platformContentId}`,
      evidence: sanitizeEvidence({ ...result.raw, remoteRef: remoteRef || undefined }) as Record<string, unknown>,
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
      action: updatingRemote ? 'update_draft' : 'publish',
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

/** 失败单项重试：重置为 approved 后重新入队（保留 remote_ref，内容修订仍走更新草稿） */
export async function retryPublishTarget(
  userId: string,
  targetId: string,
): Promise<{ target: PublishTargetRecord; queued: boolean; preflight: PreflightResult }> {
  resetPublishTargetForRetry(userId, targetId);
  return await queuePublishTarget(userId, targetId);
}

/** 内容级批量重试：只重放失败项，已成功/审核中/已发布目标不动 */
export async function retryFailedTargetsForContent(
  userId: string,
  contentId: string,
): Promise<Array<{ targetId: string; platform: string; ok: boolean; error?: string }>> {
  const content = getPublishContent(userId, contentId);
  if (!content) throw new PublishAdapterError('发布内容不存在', { code: 'CONTENT_NOT_FOUND' });
  const failed = content.targets.filter((t) => ['failed', 'needs_user_action', 'retry_wait'].includes(t.status));
  const out: Array<{ targetId: string; platform: string; ok: boolean; error?: string }> = [];
  for (const t of failed) {
    try {
      const result = await retryPublishTarget(userId, t.id);
      out.push({ targetId: t.id, platform: t.platform, ok: result.queued });
    } catch (error) {
      out.push({ targetId: t.id, platform: t.platform, ok: false, error: String((error as Error)?.message || error) });
    }
  }
  return out;
}

export function publishingAccountSummary(userId: string): Record<string, Array<{ id: string; label: string }>> {
  const out: Record<string, Array<{ id: string; label: string }>> = {};
  for (const account of listPublishAccounts(userId)) {
    (out[account.platform] ||= []).push({ id: account.id, label: account.label });
  }
  return out;
}
