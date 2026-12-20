/**
 * 智能模型路由：意图分类器（2026-12-19，融入 OpenHuman O5）。
 *
 * ★ 设计：纯函数、零依赖、规则先行（不用 ML，避免引入外部模型与不确定性）。
 *   OpenHuman 的思路是「推理→前沿模型，快问→轻量模型，看图→视觉模型」。
 *   言智已有四槽位（llm/vision/image/video）模型池，本分类器只做
 *   「用户消息 → 意图 → 建议槽位 + 池内档位」的映射，路由消费点在 llm-task-manager。
 *
 * 输出既给自动路由用（auto_routing 开启时），也可被前端「模型建议」提示复用。
 * 规则只作离线兜底，命中不确定时回落 'reasoning'（最强档），宁可多花不选错。
 */

export type TaskIntent =
  | 'reasoning'   // 复杂推理/分析 → llm 首选（前沿）
  | 'quick_qa'    // 简单问答/寒暄 → llm 末选（轻量）
  | 'vision'      // 涉及图片理解 → vision 槽
  | 'image_gen'   // 要生成图片 → image 槽
  | 'video_gen'   // 要生成视频 → video 槽
  | 'code_gen'    // 写代码/调试 → llm 首选
  | 'summarize'   // 总结/整理 → llm 次选（可走轻量）
  | 'translate'   // 翻译 → llm 次选
  | 'creative';   // 创作/文案 → llm 首选

export interface IntentSignal {
  intent: TaskIntent;
  /** 建议落到哪个模型槽位 */
  slot: 'llm' | 'vision' | 'image' | 'video';
  /** 池内建议档位：0=首选(最强) / -1=末选(最省) / undefined=按既定优先级 */
  poolIndex?: number;
  /** 置信度 0~1（规则命中的强弱） */
  confidence: number;
  /** 命中理由（可观测/提示用） */
  reason: string;
}

// ── 关键词表（中文为主，兼容英文）──

const VISION_HINTS = [/(这|那|此|本)?[张幅个只]?(图|图片|照片|截图|画面|图像)/, /看图|看下这|识别.{0,6}(图|照片)|截图里|海报上|图片里|what.*(this|image|picture|photo)/i, /ocr|提取文字|读一下这/];
const IMAGE_GEN_HINTS = [/画[一张个]?/, /生成.{0,12}(图|图片|插画|海报|logo|封面|头像|壁纸)/i, /生图|出图|做.{0,10}(海报|封面|插画)/, /text.?to.?image|draw|generate.{0,10}(image|picture)/i];
const VIDEO_GEN_HINTS = [/生成.{0,14}(视频|短片|动画|片子)/, /做.{0,10}(视频|片子|动画)/, /视频生成|text.?to.?video|generate.{0,10}video/i];
const CODE_HINTS = [/写[个段份]?代码/, /实现|函数|方法|重构|debug|调试|报错|修 ?bug|编译|跑不通|接口|算法|脚本/i, /代码|code/i, /单元测试|单测/];
const SUMMARIZE_HINTS = [/总结|概括|摘要|归纳|纪要|提炼|梳理|帮我读.{0,6}(长|文|报告|文档)/, /summarize|tl;?dr/i];
const TRANSLATE_HINTS = [/翻译|translate|英译中|中译英|翻成|译成/];
const CREATIVE_HINTS = [/写[个首篇支份]?[^，。]{0,8}(诗|歌|文案|故事|小说|歌词|标题|段子)/, /文案|标题党|起名|命名|润色|改写|扩写|脑洞|创意|灵感/];
const REASONING_HINTS = [/分析|证明|推导|为什么|原因|对比.{0,6}(优劣|好坏)|评估|方案|架构|权衡|取舍|推理|计算|数学|逻辑/];

function countHits(text: string, patterns: RegExp[]): number {
  let n = 0;
  for (const p of patterns) if (p.test(text)) n++;
  return n;
}

/**
 * 分类用户消息意图。
 * @param userMsg 用户原始文本
 * @param opts.hasImageAttachment 本轮是否带图片附件（强信号 → vision）
 * @param opts.hasCodeContext 是否处于代码模式/有代码上下文（提升 code 权重）
 */
export function classifyIntent(userMsg: string, opts: { hasImageAttachment?: boolean; hasCodeContext?: boolean } = {}): IntentSignal {
  const text = String(userMsg || '').trim();
  if (!text) {
    return { intent: 'quick_qa', slot: 'llm', poolIndex: undefined, confidence: 0.2, reason: '空输入，默认轻量' };
  }

  // 强信号：图片附件 → vision
  if (opts.hasImageAttachment) {
    return { intent: 'vision', slot: 'vision', poolIndex: undefined, confidence: 0.95, reason: '本轮含图片附件' };
  }

  // 打分
  const scores: Array<{ intent: TaskIntent; slot: IntentSignal['slot']; poolIndex?: number; score: number; reason: string }> = [
    { intent: 'image_gen', slot: 'image', score: countHits(text, IMAGE_GEN_HINTS), reason: '命中生图意图' },
    { intent: 'video_gen', slot: 'video', score: countHits(text, VIDEO_GEN_HINTS), reason: '命中生视频意图' },
    { intent: 'vision', slot: 'vision', score: countHits(text, VISION_HINTS), reason: '命中看图意图' },
    { intent: 'code_gen', slot: 'llm', poolIndex: 0, score: countHits(text, CODE_HINTS) + (opts.hasCodeContext ? 1 : 0), reason: '命中编码意图' },
    { intent: 'summarize', slot: 'llm', poolIndex: undefined, score: countHits(text, SUMMARIZE_HINTS), reason: '命中总结意图' },
    { intent: 'translate', slot: 'llm', poolIndex: undefined, score: countHits(text, TRANSLATE_HINTS), reason: '命中翻译意图' },
    { intent: 'creative', slot: 'llm', poolIndex: 0, score: countHits(text, CREATIVE_HINTS), reason: '命中创作意图' },
    { intent: 'reasoning', slot: 'llm', poolIndex: 0, score: countHits(text, REASONING_HINTS), reason: '命中推理意图' },
  ];

  // 生成类（image/video/vision）是「换槽」强信号，优先于文本意图判定
  const genHit = scores.find((s) => (s.intent === 'image_gen' || s.intent === 'video_gen') && s.score >= 1);
  if (genHit) return { intent: genHit.intent, slot: genHit.slot, poolIndex: undefined, confidence: 0.8, reason: genHit.reason };
  const visionHit = scores.find((s) => s.intent === 'vision' && s.score >= 1);
  if (visionHit) return { intent: 'vision', slot: 'vision', poolIndex: undefined, confidence: 0.7, reason: visionHit.reason };

  // 文本意图里取最高分
  const best = scores
    .filter((s) => s.slot === 'llm')
    .sort((a, b) => b.score - a.score)[0];

  if (best && best.score >= 1) {
    // 快问短输入特判：极短、非疑问外、无强意图 → 轻量
    return { intent: best.intent, slot: 'llm', poolIndex: best.poolIndex, confidence: Math.min(0.85, 0.5 + best.score * 0.15), reason: best.reason };
  }

  // 兜底：短输入(≤12字)且问号结尾 → 视为快问；否则默认 reasoning（宁强勿错）
  if (text.length <= 12 && /[?？]/.test(text)) {
    return { intent: 'quick_qa', slot: 'llm', poolIndex: -1, confidence: 0.55, reason: '短问句，建议轻量' };
  }
  return { intent: 'reasoning', slot: 'llm', poolIndex: 0, confidence: 0.4, reason: '无明确信号，默认强模型' };
}

/**
 * 给定模型池与意图，选出建议的 model.id。
 * @param poolIds 槽位候选池（有序，[0] 首选）
 * @param signal 意图信号
 * @returns 建议的 model.id（无可用返回 null）
 */
export function pickModelByIntent(poolIds: string[], signal: IntentSignal): string | null {
  if (!poolIds.length) return null;
  if (signal.poolIndex === -1) return poolIds[poolIds.length - 1]; // 末选(最省)
  if (signal.poolIndex === 0) return poolIds[0];                    // 首选(最强)
  return poolIds[0];                                                // 默认按既定优先级
}

/** 把意图翻成中文标签（提示/日志用）。 */
export const INTENT_LABELS: Record<TaskIntent, string> = {
  reasoning: '复杂推理',
  quick_qa: '简单问答',
  vision: '图片理解',
  image_gen: '生成图片',
  video_gen: '生成视频',
  code_gen: '编码',
  summarize: '总结整理',
  translate: '翻译',
  creative: '创意写作',
};
