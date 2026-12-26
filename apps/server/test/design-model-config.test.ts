import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  DESIGN_MODEL_CONFIG_KEY,
  resolveDesignAnalysisCandidates,
  resolveDesignMediaPreference,
  resolveDesignVisionCandidates,
  saveDesignStudioModelConfig,
  validateDesignModelConfigInput,
} from '../src/services/design-model-config.js';
import {
  friendlyGenerationError,
  listPromptImageOptions,
} from '../src/services/design-prompt-image.js';
import { ensureCodexPlatform, persistCodexSession } from '../src/services/subscription-store.js';

const seededUser = db.prepare('SELECT id FROM user LIMIT 1').get() as { id?: string } | undefined;
const USER = seededUser?.id || 'guest';

function insertPlatform(id: string, name: string, protocol: string, apiUrl: string, extra: {
  presetKey?: string;
  builtin?: number;
} = {}): void {
  db.prepare(
    `INSERT INTO platform (id, user_id, name, protocol, api_url, api_key_enc, headers_json, status, is_builtin, preset_key, llm_enabled, pause_min_ms, pause_max_ms, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, '{}', 1, ?, ?, 1, 0, 0, ?)`,
  ).run(id, USER, name, protocol, apiUrl, extra.builtin ?? 0, extra.presetKey ?? null, Date.now());
}

function insertModel(input: {
  id: string;
  platformId: string;
  modelId: string;
  type: string;
  capabilities: string[];
  alias?: string;
  default?: boolean;
  priority?: number;
  created?: number;
}): void {
  db.prepare(
    `INSERT INTO model (id, platform_id, user_id, model_id, alias, type, context_window, capabilities_json, pricing_json, description, enabled, visible, is_default, priority, is_builtin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, '{}', NULL, 1, 1, ?, ?, 0, ?)`,
  ).run(
    input.id,
    input.platformId,
    USER,
    input.modelId,
    input.alias ?? input.modelId,
    input.type,
    JSON.stringify(input.capabilities),
    input.default ? 1 : 0,
    input.priority ?? 0,
    input.created ?? Date.now(),
  );
}

beforeEach(() => {
  db.prepare('DELETE FROM app_config WHERE key = ?').run(DESIGN_MODEL_CONFIG_KEY);
  db.prepare('DELETE FROM web_session_quota_usage').run();
  db.prepare('DELETE FROM model WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM platform WHERE user_id = ?').run(USER);

  insertPlatform('p-tiancai', '天材 AI（内置）', 'web-session', 'https://vip.tiancaiai.cn', {
    presetKey: 'tiancai-web',
    builtin: 1,
  });
  db.prepare('UPDATE platform SET headers_json = ? WHERE id = ?').run(
    JSON.stringify({ webSession: { preset: 'tiancai' } }),
    'p-tiancai',
  );
  insertModel({ id: 'm-gpt6', platformId: 'p-tiancai', modelId: 'gpt-6-thinking', type: 'llm', capabilities: ['reasoning'], default: true, created: 1 });
  insertModel({ id: 'm-gpt5mini', platformId: 'p-tiancai', modelId: 'gpt-5-mini', type: 'llm', capabilities: ['reasoning'], created: 2 });
  insertModel({ id: 'm-banana', platformId: 'p-tiancai', modelId: 'nano-banana', type: 'image', capabilities: ['image'], created: 3 });
  insertModel({ id: 'm-banana-pro', platformId: 'p-tiancai', modelId: 'nano-banana-pro', type: 'image', capabilities: ['image'], created: 4 });

  insertPlatform('p-agnes', 'agnes', 'openai', 'https://apihub.agnes-ai.com');
  insertModel({ id: 'm-agnes', platformId: 'p-agnes', modelId: 'agnes-3.0-flash', type: 'llm', capabilities: [], default: true, created: 5 });
  insertModel({ id: 'm-agnes-image', platformId: 'p-agnes', modelId: 'agnes-image-2.5-flash', type: 'image', capabilities: ['image'], created: 6 });
  insertModel({ id: 'm-agnes-image-20', platformId: 'p-agnes', modelId: 'agnes-image-2.0-flash', type: 'image', capabilities: ['image'], created: 7 });
  insertModel({ id: 'm-video', platformId: 'p-agnes', modelId: 'agnes-video-2.5-flash', type: 'video', capabilities: ['video'], created: 8 });

  insertPlatform('p-xf', '讯飞星辰 MaaS', 'openai', 'https://maas-api.cn-huabei-1.xf-yun.com/v2');
  insertModel({ id: 'm-xf-vision', platformId: 'p-xf', modelId: 'spark-x2.6-1.7b', type: 'llm', capabilities: ['reasoning', 'vision'], created: 6 });
  insertModel({ id: 'm-xf-text', platformId: 'p-xf', modelId: 'spark-x2.6-4b', type: 'llm', capabilities: ['reasoning'], created: 7 });
});

describe('智造设计模型角色配置', () => {
  it('未配置时分析优先天材免费/ GPT 问答模型，而不是默认 Agnes', () => {
    const candidates = resolveDesignAnalysisCandidates(USER);
    expect(candidates.slice(0, 3).map((item) => item.model_id)).toEqual(['gpt-5-mini', 'gpt-6-thinking', 'agnes-3.0-flash']);
  });

  it('后台显式指定分析模型后该模型排第一', () => {
    const saved = saveDesignStudioModelConfig({ analysisModelId: 'm-agnes' });
    expect(saved.analysisModelId).toBe('m-agnes');
    expect(resolveDesignAnalysisCandidates(USER)[0].model_id).toBe('agnes-3.0-flash');
  });

  it('识图候选包含讯飞视觉模型，显式配置后排第一，文本模型不能配成识图模型', () => {
    // 讯飞 /v2 文本兼容端点吞图，自动模式不选；显式配置时才尝试。
    expect(resolveDesignVisionCandidates(USER)).toEqual([]);
    saveDesignStudioModelConfig({ visionModelId: 'm-xf-vision' });
    expect(resolveDesignVisionCandidates(USER)[0]).toMatchObject({ modelRowId: 'm-xf-vision', model_id: 'spark-x2.6-1.7b' });

    const rejected = validateDesignModelConfigInput(USER, { visionModelId: 'm-xf-text' });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error).toContain('能力不匹配');
  });

  it('文生图 / 图生图分别配置，默认都优先天材 nano-banana', () => {
    const defaultText = listPromptImageOptions(USER, 'text-to-image');
    const defaultImage = listPromptImageOptions(USER, 'image-to-image');
    expect(defaultText.models[0]).toMatchObject({ modelId: 'nano-banana', supportsReferenceImage: true });
    expect(defaultImage.models[0]).toMatchObject({ modelId: 'nano-banana', supportsReferenceImage: true });

    saveDesignStudioModelConfig({ textToImageModelId: 'm-banana', imageToImageModelId: 'm-banana-pro' });
    expect(listPromptImageOptions(USER, 'text-to-image').models[0].modelId).toBe('nano-banana');
    expect(listPromptImageOptions(USER, 'image-to-image').models[0].modelId).toBe('nano-banana-pro');
  });

  it('可用的高优先级图生图模型自动排第一，显式设计配置仍是最高覆盖', () => {
    insertPlatform('p-local', '本机模型（llm）', 'openai', 'https://vigorduovex.xyz/local-llm/v1');
    insertModel({
      id: 'm-local-sdxl',
      platformId: 'p-local',
      modelId: 'sdxl-3080ti',
      alias: '本机 SDXL 3080Ti',
      type: 'image',
      capabilities: ['image', 'text-to-image', 'image-to-image'],
      default: true,
      priority: 100,
      created: 100,
    });

    expect(listPromptImageOptions(USER, 'text-to-image').models[0]).toMatchObject({
      modelId: 'sdxl-3080ti',
      supportsReferenceImage: true,
      available: true,
    });
    expect(listPromptImageOptions(USER, 'image-to-image').models[0]).toMatchObject({
      modelId: 'sdxl-3080ti',
      supportsReferenceImage: true,
      available: true,
    });

    saveDesignStudioModelConfig({ imageToImageModelId: 'm-banana-pro' });
    expect(listPromptImageOptions(USER, 'image-to-image').models[0].modelId).toBe('nano-banana-pro');
  });

  it('分析与识图自动候选同样服从模型平台优先级，显式设计配置仍是最高覆盖', () => {
    insertPlatform('p-local-ai', '本机模型（llm）', 'openai', 'https://vigorduovex.xyz/local-llm/v1');
    insertModel({
      id: 'm-local-llm',
      platformId: 'p-local-ai',
      modelId: 'local-chat',
      type: 'llm',
      capabilities: ['reasoning'],
      priority: 100,
      created: 101,
    });
    insertModel({
      id: 'm-local-vision',
      platformId: 'p-local-ai',
      modelId: 'local-vision',
      type: 'llm',
      capabilities: ['reasoning', 'vision'],
      priority: 90,
      created: 102,
    });

    expect(resolveDesignAnalysisCandidates(USER)[0].modelId).toBe('local-chat');
    expect(resolveDesignVisionCandidates(USER)[0].modelId).toBe('local-vision');

    saveDesignStudioModelConfig({ analysisModelId: 'm-agnes', visionModelId: 'm-xf-vision' });
    expect(resolveDesignAnalysisCandidates(USER)[0].modelId).toBe('agnes-3.0-flash');
    expect(resolveDesignVisionCandidates(USER)[0].modelId).toBe('spark-x2.6-1.7b');
  });

  it('内置天材对普通成员共享，成员图生图默认也能拿到 nano-banana', () => {
    const memberId = 'user-design-member-test';
    const options = listPromptImageOptions(memberId, 'image-to-image');
    expect(options.models[0]).toMatchObject({
      modelId: 'nano-banana',
      protocol: 'web-session',
      supportsReferenceImage: true,
    });
    expect(options.models.some((item) => item.modelId === 'nano-banana-pro')).toBe(true);
  });

  it('天材本小时额度用尽时模型标记不可用并给出恢复原因', () => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const value = (type: string) => parts.find((part) => part.type === type)?.value || '00';
    const hourKey = `${value('year')}-${value('month')}-${value('day')}T${value('hour')}`;
    db.prepare(
      `INSERT INTO web_session_quota_usage
       (platform_id, window_key, window_kind, used_count, updated_at)
       VALUES (?, ?, 'hour', 6, ?)`,
    ).run('p-tiancai', hourKey, Date.now());

    const options = listPromptImageOptions(USER, 'image-to-image');
    const banana = options.models.find((item) => item.modelId === 'nano-banana');
    expect(banana).toMatchObject({
      available: false,
      quota: { hourlyUsed: 6, hourlyLimit: 6 },
    });
    expect(banana?.unavailableReason).toContain('本小时网页会话额度已用尽（6/6）');
  });

  it('上游限频先于超时分类，并压缩为可操作提示', () => {
    const result = friendlyGenerationError(
      '网页会话生图失败：网页会话等待图片生成超时：您已经触发使用频率限制，【nano-banana】模型的限制为5次，请等待15小时1分钟后再试，或者切换其它模型继续使用。【次数刷新机制不是国内习惯】',
      false,
    );
    expect(result).toMatchObject({ status: 429, code: 'IMAGE_RATE_LIMITED' });
    expect(result.error).toContain('nano-banana 模型已触发天材 AI 使用频率限制（5 次）');
    expect(result.error).toContain('15小时1分钟');
    expect(result.error).not.toContain('次数刷新机制');
  });

  it('网页会话占用与本地额度都返回可读错误', () => {
    expect(friendlyGenerationError('网页会话生图失败：网页会话正在处理上一条问题，请等待完成后再试', false))
      .toEqual({
        status: 429,
        code: 'IMAGE_SESSION_BUSY',
        error: '天材 AI 会话仍在处理上一张图片，请稍等片刻再试。',
      });
    const quota = friendlyGenerationError('网页会话生图失败：网页会话本小时额度已用尽（6/6）。', false);
    expect(quota.status).toBe(429);
    expect(quota.error).toContain('本小时网页会话额度已用尽（6/6）');
    expect(quota.error).toContain('下一个整点自动恢复');
  });

  it('普通网页超时保留明确根因提示，不回传整段上游日志', () => {
    const timeout = friendlyGenerationError(
      '网页会话等待图片生成超时：请检查页面是否出现验证码或登录失效',
      false,
    );
    expect(timeout).toEqual({
      status: 504,
      code: 'IMAGE_GENERATION_TIMEOUT',
      error: '网页会话等待图片生成超时，请稍后重试；若持续失败，请在模型平台检查验证码或登录状态。',
    });
  });

  it('天材 GPT 模型进入生图后备队列，并可在后台显式设为图生图首选', () => {
    insertModel({ id: 'm-gpt62-image', platformId: 'p-tiancai', modelId: 'gpt-6.2-sol-wm', type: 'llm', capabilities: ['reasoning'], created: 2 });
    insertModel({ id: 'm-gpt56-image', platformId: 'p-tiancai', modelId: 'gpt-5-6-pro', type: 'llm', capabilities: ['reasoning'], created: 2 });
    const options = listPromptImageOptions(USER, 'image-to-image').models;
    const ids = options.map((item) => item.modelId);
    expect(ids.indexOf('gpt-6.2-sol-wm')).toBeGreaterThan(ids.indexOf('nano-banana-pro'));
    expect(options.find((item) => item.modelId === 'gpt-6.2-sol-wm')).toMatchObject({
      protocol: 'web-session',
      supportsReferenceImage: true,
    });

    const validation = validateDesignModelConfigInput(USER, {
      imageToImageModelId: 'm-gpt62-image',
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    saveDesignStudioModelConfig(validation.config);
    expect(listPromptImageOptions(USER, 'image-to-image').models[0].modelId).toBe('gpt-6.2-sol-wm');
  });

  it('已连接 Codex 订阅时默认优先使用 GPT Image 2，而不是 Nano Banana', () => {
    const platform = ensureCodexPlatform(USER);
    try {
      persistCodexSession(USER, platform.id, {
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        expiresAt: Date.now() + 3600_000,
        accountId: 'acct-design-gpt-image',
        email: 'design@example.com',
        planType: 'plus',
      });
      const options = listPromptImageOptions(USER, 'image-to-image').models;
      expect(options[0]).toMatchObject({
        modelId: 'gpt-image-2',
        source: 'codex',
        supportsReferenceImage: true,
      });
    } finally {
      db.prepare('DELETE FROM subscription_account WHERE platform_id = ?').run(platform.id);
      db.prepare('DELETE FROM platform WHERE id = ?').run(platform.id);
    }
  });

  it('Agnes 图片模型仅支持文生图，不能进入图生图候选或后台图生图配置', () => {
    const previousKey = process.env.AGNES_API_KEY;
    process.env.AGNES_API_KEY = 'test-agnes-key';
    try {
      const options = listPromptImageOptions(USER, 'image-to-image').models;
      const agnes = options.find((item) => item.modelId === 'agnes-image-2.5-flash');
      expect(agnes?.supportsReferenceImage).toBe(false);
      expect(options.find((item) => item.modelId === 'agnes-image-2.0-flash')?.supportsReferenceImage).toBe(false);
    } finally {
      if (previousKey === undefined) delete process.env.AGNES_API_KEY;
      else process.env.AGNES_API_KEY = previousKey;
    }

    const validation = validateDesignModelConfigInput(USER, { imageToImageModelId: 'm-agnes-image' });
    expect(validation.ok).toBe(false);
    if (!validation.ok) expect(validation.error).toContain('能力不匹配');
  });

  it('家庭电脑 /local-llm 网关已支持图生图，z-image/sdxl 可作为参考图候选', () => {
    insertPlatform('p-local', '本机模型（llm）', 'openai', 'https://vigorduovex.xyz/local-llm/v1');
    insertModel({ id: 'm-local-zimage', platformId: 'p-local', modelId: 'z-image-turbo', type: 'image', capabilities: ['image'], created: 9 });
    insertModel({ id: 'm-local-sdxl', platformId: 'p-local', modelId: 'sdxl', type: 'image', capabilities: [], created: 10 });

    const options = listPromptImageOptions(USER, 'image-to-image').models;
    expect(options.find((item) => item.modelId === 'z-image-turbo')).toMatchObject({
      provider: '本机模型（llm）',
      supportsTextToImage: true,
      supportsReferenceImage: true,
      available: true,
    });
    expect(options.find((item) => item.modelId === 'sdxl')?.supportsReferenceImage).toBe(true);

    expect(validateDesignModelConfigInput(USER, { textToImageModelId: 'm-local-zimage' }).ok).toBe(true);
    expect(validateDesignModelConfigInput(USER, { imageToImageModelId: 'm-local-zimage' }).ok).toBe(true);
  });

  it('百炼 z-image 与文本 qwen-image 不冒充图生图，显式声明编辑能力的模型才可进入', () => {
    insertPlatform('p-dashscope', '阿里百炼', 'openai', 'https://dashscope.aliyuncs.com/compatible-mode/v1');
    db.prepare('UPDATE platform SET api_key_enc = ? WHERE id = ?').run('test-dashscope-key', 'p-dashscope');
    insertModel({ id: 'm-zimage', platformId: 'p-dashscope', modelId: 'z-image-turbo', type: 'image', capabilities: ['image'], created: 20 });
    insertModel({ id: 'm-qwen-image', platformId: 'p-dashscope', modelId: 'qwen-image-3.0-pro', type: 'image', capabilities: ['image'], created: 21 });
    insertModel({ id: 'm-qwen-edit', platformId: 'p-dashscope', modelId: 'qwen-image-edit-plus', type: 'image', capabilities: ['image', 'image-to-image'], created: 22 });

    const options = listPromptImageOptions(USER, 'image-to-image').models;
    expect(options.find((item) => item.modelId === 'z-image-turbo')?.supportsReferenceImage).toBe(false);
    expect(options.find((item) => item.modelId === 'qwen-image-3.0-pro')?.supportsReferenceImage).toBe(false);
    expect(options.find((item) => item.modelId === 'qwen-image-edit-plus')?.supportsReferenceImage).toBe(true);

    const rejected = validateDesignModelConfigInput(USER, { imageToImageModelId: 'm-zimage' });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error).toContain('能力不匹配');
    expect(validateDesignModelConfigInput(USER, { imageToImageModelId: 'm-qwen-edit' }).ok).toBe(true);
  });

  it('本机生图模型运行时报错转为可行动提示，不堆整段上游日志', () => {
    const result = friendlyGenerationError(
      '生图请求失败 HTTP 500: {"error":{"message":"image generation error: KeyError: \'diffusion_model.layers.23.ffn_norm1.weight\'"}}',
      false,
    );
    expect(result).toMatchObject({ status: 502, code: 'IMAGE_LOCAL_MODEL_FAILED' });
    expect(result.error).toContain('本机生图模型运行失败');
    expect(result.error).toContain('diffusion_model.layers.23.ffn_norm1.weight');
    expect(result.error).toContain('模型权重与推理服务');
  });

  it('本机生图超时给出 10 分钟和家里电脑检查建议，不误报成天材网页会话超时', () => {
    const result = friendlyGenerationError('本机生图模型响应超时（超过 10 分钟）', false);
    expect(result).toMatchObject({ status: 504, code: 'IMAGE_GENERATION_TIMEOUT' });
    expect(result.error).toContain('超过 10 分钟未完成');
    expect(result.error).toContain('家里电脑');
    expect(result.error).not.toContain('验证码或登录状态');
  });

  it('文生视频 / 图生视频分别配置并进入媒体偏好解析', () => {
    expect(resolveDesignMediaPreference(USER, 'text-to-video')).toBeNull();
    const validation = validateDesignModelConfigInput(USER, {
      textToVideoModelId: 'm-video',
      imageToVideoModelId: 'm-video',
    });
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    saveDesignStudioModelConfig(validation.config);
    expect(resolveDesignMediaPreference(USER, 'text-to-video')).toMatchObject({
      platformId: 'p-agnes',
      modelId: 'agnes-video-2.5-flash',
    });
    expect(resolveDesignMediaPreference(USER, 'image-to-video')).toMatchObject({
      platformId: 'p-agnes',
      modelId: 'agnes-video-2.5-flash',
    });
  });

  it('配置校验拒绝不存在的模型并允许清空回自动', () => {
    const invalid = validateDesignModelConfigInput(USER, { analysisModelId: 'not-exist' });
    expect(invalid.ok).toBe(false);
    const cleared = validateDesignModelConfigInput(USER, {
      textToImageModelId: '',
      imageToImageModelId: '',
      analysisModelId: '',
      visionModelId: '',
      textToVideoModelId: '',
      imageToVideoModelId: '',
    });
    expect(cleared).toEqual({ ok: true, config: {} });
  });
});
