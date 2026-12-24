import type { Model, Platform } from '@yan-zhi/shared';

/**
 * 识别“事实上可看图”的模型。
 *
 * 很多自定义/本机模型没有回填 capabilities=["vision"]；仅凭该字段会漏掉
 * qwen3.5-4b-vlm、gpt-4o、gemini 等明显可看图的候选，最后错误落到 OCR。
 */
export function isLikelyVisionModel(model: Model): boolean {
  const caps = (model.capabilities || []).map((c) => String(c).toLowerCase());
  if (caps.some((c) => c === 'vision' || c === 'multimodal' || c === 'image-input')) return true;
  const text = `${model.modelId || ''} ${model.alias || ''} ${model.description || ''}`.toLowerCase();
  if (/(^|[\s._/-])(vlm|vision|vl)([\s._/-]|$)/.test(text)) return true;
  if (/支持(?:视觉|看图|识图)|视觉|看图|识图|多模态/.test(text)) return true;
  return /gpt-4o|gpt-4\.1|gemini-|qwen.*(?:vl|vlm)|llava|pixtral|claude-(?:3|4|sonnet|opus)/.test(text);
}

/** 本机/家庭电脑接入的视觉模型（线上通常是 /local-llm/v1）。 */
export function isHomeLocalVisionModel(model: Model, platform?: Platform): boolean {
  if (!isLikelyVisionModel(model)) return false;
  const p = `${platform?.name || ''} ${platform?.apiUrl || ''}`.toLowerCase();
  return p.includes('/local-llm')
    || p.includes('本机模型')
    || p.includes('ollama')
    || p.includes('localhost')
    || p.includes('127.0.0.1')
    || /(^|[-_.])vlm([-_.]|$)/.test(String(model.modelId || '').toLowerCase());
}

/**
 * image_analyze 候选顺序：
 * 1) 本机/家庭电脑 VLM（用户明确要求优先）；
 * 2) 当前会话视觉模型；
 * 3) 显式标注 vision 的模型；
 * 4) 按名称/描述推断可看图的模型。
 *
 * 文本模型不会进入候选，避免先拿 spark/deepseek 白试一轮再落 OCR。
 */
export function orderVisionCandidates(
  models: Model[],
  platforms: Platform[],
  current?: Model,
): Model[] {
  const platformById = new Map(platforms.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const entries: Array<{ model: Model; rank: number; index: number }> = [];
  let index = 0;
  for (const m of models) {
    if (!m || seen.has(m.id)) continue;
    seen.add(m.id);
    if (!m.enabled || m.visible === false || !isLikelyVisionModel(m)) continue;
    const platform = platformById.get(m.platformId);
    // 网页会话/订阅账号协议目前只有文字对话通道，没有图片消息实现；不能因为模型名像
    // gemini/gpt-4o 就把它们排进视觉候选，否则会误打 /api/llm/chat/completions 返回 502。
    const protocol = String(platform?.protocol || '').toLowerCase();
    if (protocol === 'web-session' || protocol === 'subscription') continue;
    const explicitVision = (m.capabilities || []).some((c) => String(c).toLowerCase() === 'vision');
    const rank = isHomeLocalVisionModel(m, platform)
      ? 0
      : current?.id === m.id
        ? 1
        : explicitVision
          ? 2
          : 3;
    entries.push({ model: m, rank, index });
    index += 1;
  }
  entries.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));
  return entries.map((e) => e.model);
}
