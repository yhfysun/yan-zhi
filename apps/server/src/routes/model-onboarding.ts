/**
 * 模型接入向导 · 只读预检聚合（2027-01-01 方案 §3）。
 *
 * ★ 为什么单独聚合：模型不可用时前端需要一次性知道「本机有哪些现成可用来源」，
 *   而不是把 5 个接口各打一遍、再根据猜测排序。全部只读，不写凭据、不调用大模型。
 * ★ 安全：不返回 token / cookie / 本机登录文件路径，只返回脱敏状态与展示名。
 */
import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../auth.js';
import { db } from '../db.js';
import { inspectLocalTencentAuth, readLocalTencentAuth } from '../services/subscription-tencent-local.js';
import { GENERIC_SUBSCRIPTION_PROVIDERS } from '../services/subscription-generic-adapter.js';
import { computeFreeTierSavings, type FreeTierSavingsSummary } from '../services/free-tier-savings.js';

const router = Router();
router.use(authMiddleware);

export type OnboardingChannel = 'quick' | 'free' | 'api' | 'web' | 'local';

export interface OnboardingPreflight {
  tencentLocal: { found: boolean; encrypted?: boolean; reason?: string; account?: string; expiresAt?: number; nearExpiry?: boolean };
  ollama: { available: boolean; models: string[] };
  subscriptionProviders: Array<{
    presetKey: string;
    displayName: string;
    configured: boolean;
    enabled: boolean;
    baseUrl: string | null;
    isTencent: boolean;
  }>;
  platforms: Array<{
    id: string;
    name: string;
    protocol: string;
    status: string;
    llmEnabled: boolean;
    presetKey: string | null;
    modelCount: number;
  }>;
  freeTierSavings: FreeTierSavingsSummary;
  recommended: OnboardingChannel[];
}

const BASE_ORDER: OnboardingChannel[] = ['quick', 'free', 'api', 'web', 'local'];

/** 纯函数：按真实预检结果决定通道展示顺序（可独立单测，不依赖网络/数据库） */
export function recommendOnboardingChannels(input: {
  tencentLocalFound: boolean;
  ollamaAvailable: boolean;
  hasEnabledPlatform: boolean;
  hasConfiguredSubscription: boolean;
  freeSavingsCalls: number;
}): OnboardingChannel[] {
  const score: Record<OnboardingChannel, number> = {
    quick: 0, free: 0, api: 0, web: 0, local: 0,
  };
  if (input.tencentLocalFound) score.quick += 10;
  if (input.hasConfiguredSubscription) score.quick += 4;
  if (input.freeSavingsCalls > 0 || !input.hasEnabledPlatform) score.free += 6;
  if (input.ollamaAvailable) score.local += 5;
  if (!input.hasEnabledPlatform) {
    // 无任何可用平台时，把「最快能登录的」与「零成本的」顶到最前
    score.quick += 2;
    score.local += 2;
  }
  return [...BASE_ORDER].sort((a, b) => score[b] - score[a]);
}

async function probeOllama(): Promise<{ available: boolean; models: string[] }> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return { available: false, models: [] };
    const json = await res.json() as { models?: Array<{ name?: string }> };
    const models = Array.isArray(json.models)
      ? json.models.map((m) => String(m?.name || '')).filter(Boolean).slice(0, 40)
      : [];
    return { available: true, models };
  } catch {
    return { available: false, models: [] };
  }
}

router.get('/preflight', async (req: Request, res: Response) => {
  const uid = req.user!.userId;
  const [authInspect, ollama] = await Promise.all([
    inspectLocalTencentAuth().catch(() => ({ found: false, encrypted: false, reason: undefined })),
    probeOllama(),
  ]);
  const auth = authInspect.found ? await readLocalTencentAuth().catch(() => undefined) : undefined;

  const tencentLocal = authInspect.encrypted
    ? { found: false, encrypted: true, reason: authInspect.reason }
    : auth
      ? {
          found: true,
          account: auth.nickname || auth.uid || 'local',
          expiresAt: auth.expiresAt,
          nearExpiry: Date.now() + 60_000 >= auth.expiresAt,
        }
      : { found: false, ...(authInspect.reason ? { reason: authInspect.reason } : {}) };

  const providerRows = db.prepare(
    `SELECT p.id, p.preset_key, p.api_url, p.llm_enabled,
            EXISTS(SELECT 1 FROM subscription_account a WHERE a.platform_id = p.id AND a.user_id = p.user_id AND a.status = 'connected') AS connected
       FROM platform p
      WHERE p.user_id = ? AND p.protocol = 'subscription'`,
  ).all(uid) as Array<{ id: string; preset_key: string | null; api_url: string | null; llm_enabled: number; connected: number }>;

  const subscriptionProviders = GENERIC_SUBSCRIPTION_PROVIDERS.map((p) => {
    const row = providerRows.find((r) => r.preset_key === p.presetKey);
    return {
      presetKey: p.presetKey,
      displayName: p.displayName,
      configured: !!row?.connected,
      enabled: !!row?.llm_enabled,
      baseUrl: row?.api_url || null,
      isTencent: p.presetKey === 'codebuddy-subscription' || p.presetKey === 'workbuddy-subscription',
    };
  });

  const platformRows = db.prepare(
    `SELECT p.id, p.name, p.protocol, p.status, p.llm_enabled, p.preset_key,
            (SELECT COUNT(*) FROM model m WHERE m.platform_id = p.id AND m.user_id = p.user_id AND m.enabled = 1) AS model_count
       FROM platform p
      WHERE p.user_id = ?
      ORDER BY p.created_at DESC`,
  ).all(uid) as Array<{
    id: string; name: string; protocol: string; status: string;
    llm_enabled: number; preset_key: string | null; model_count: number;
  }>;

  const platforms = platformRows.map((r) => ({
    id: r.id,
    name: r.name,
    protocol: r.protocol,
    status: r.status,
    llmEnabled: r.llm_enabled !== 0,
    presetKey: r.preset_key,
    modelCount: Number(r.model_count || 0),
  }));

  const freeTierSavings = computeFreeTierSavings(uid);
  const hasEnabledPlatform = platforms.some((p) => p.llmEnabled && p.modelCount > 0);
  const recommended = recommendOnboardingChannels({
    tencentLocalFound: tencentLocal.found,
    ollamaAvailable: ollama.available,
    hasEnabledPlatform,
    hasConfiguredSubscription: subscriptionProviders.some((p) => p.configured),
    freeSavingsCalls: freeTierSavings.calls,
  });

  res.json({
    data: {
      tencentLocal,
      ollama,
      subscriptionProviders,
      platforms,
      freeTierSavings,
      recommended,
    } satisfies OnboardingPreflight,
  });
});

export default router;
