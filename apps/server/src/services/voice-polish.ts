// 语音成稿：把口语音转文字整理成能直接发出去的书面稿（2026-12-28，机制参考腾讯 Chatterfly）
//
// ★ 三条不可退让的行为：
//   1. 只整理、不编造 —— 不新增原文里没有的人名/时间/事实；
//   2. 失败绝不吞字 —— 任何异常/无模型/超长都返回原文或 ok:false，由调用方保留已插入的文字；
//   3. 默认关闭 —— 用户没主动打开过，语音链路的行为与改造前完全一致。
import { db } from '../db.js';
import { callModel, findDefaultModel } from './memory-llm.js';
import { createLogger } from './logger.js';

const logger = createLogger('voice-polish');

export const POLISH_SETTINGS_KEY = 'voice.polish.settings';

export type PolishScene = 'chat' | 'doc' | 'mail' | 'task';
export type PolishTone = 'concise' | 'formal' | 'as-is';

export interface PolishSettings {
  enabled: boolean;
  scene: PolishScene;
  tone: PolishTone;
}

export const DEFAULT_POLISH_SETTINGS: PolishSettings = { enabled: false, scene: 'chat', tone: 'as-is' };

/** ★ 默认关闭（enabled:false + tone:'as-is'）：不静默改变现有语音行为 */
export function getPolishSettings(userId = 'guest'): PolishSettings {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(`${POLISH_SETTINGS_KEY}:${userId || 'guest'}`) as { value: string | null } | undefined;
    if (!row?.value) return { ...DEFAULT_POLISH_SETTINGS };
    const p = JSON.parse(row.value) as Partial<PolishSettings>;
    return {
      enabled: p.enabled === true,
      scene: (['chat', 'doc', 'mail', 'task'] as const).includes(p.scene as any) ? (p.scene as PolishScene) : 'chat',
      tone: (['concise', 'formal', 'as-is'] as const).includes(p.tone as any) ? (p.tone as PolishTone) : 'as-is',
    };
  } catch {
    return { ...DEFAULT_POLISH_SETTINGS };
  }
}

export function savePolishSettings(userId: string, patch: Partial<PolishSettings>): PolishSettings {
  const cur = getPolishSettings(userId);
  const next: PolishSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    scene: (['chat', 'doc', 'mail', 'task'] as const).includes(patch.scene as any) ? (patch.scene as PolishScene) : cur.scene,
    tone: (['concise', 'formal', 'as-is'] as const).includes(patch.tone as any) ? (patch.tone as PolishTone) : cur.tone,
  };
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(`${POLISH_SETTINGS_KEY}:${userId || 'guest'}`, JSON.stringify(next), Date.now());
  return next;
}

const SCENE_BRIEF: Record<PolishScene, string> = {
  chat: '整理成一条可直接发送的工作消息：口语化但不啰嗦。',
  doc: '整理成一段书面表达：可用于文档或说明，句子完整。',
  mail: '整理成邮件正文：开头一句点明来意，随后分点。',
  task: '整理成可执行的任务描述：一句话目标 + 要点列表。',
};

/** 超过这个长度基本不是"语音输入"（多半是粘贴），不值得为它花 token */
export const POLISH_MAX_CHARS = 4000;

export interface PolishResult {
  ok: boolean;
  text: string;
  reason?: string;
}

export async function polishTranscript(
  userId: string,
  input: { raw: string; scene?: PolishScene; tone?: PolishTone },
): Promise<PolishResult> {
  const raw = String(input.raw || '').trim();
  if (!raw) return { ok: false, text: '', reason: 'EMPTY' };
  const tone: PolishTone = input.tone || 'concise';
  if (tone === 'as-is') return { ok: true, text: raw, reason: 'AS_IS' };
  if (raw.length > POLISH_MAX_CHARS) return { ok: false, text: raw, reason: 'TOO_LONG' };
  const settings = getPolishSettings(userId);
  if (!settings.enabled) return { ok: false, text: raw, reason: 'DISABLED' };

  const model = findDefaultModel(userId);
  if (!model) return { ok: false, text: raw, reason: 'NO_MODEL' };

  const scene: PolishScene = input.scene || settings.scene || 'chat';
  try {
    const out = await callModel(model, [
      {
        role: 'system',
        content: [
          `你是语音输入的成稿助手。目标：${SCENE_BRIEF[scene]}`,
          tone === 'formal' ? '语气：正式书面。' : '语气：简洁直接。',
          '硬性规则：',
          '1. 只做整理：调整语序、去掉口头禅与重复、补全标点和分段。',
          '2. 不得新增原文里没有的事实、人名、时间、数字、承诺。',
          '3. 专有名词与数字必须原样保留，不要"纠正"你不确定的写法。',
          '4. 只输出整理后的正文本身，不要解释、不要标题、不要用引号或代码块包裹。',
          '5. 原文里没头没尾的碎片就保留原样，不要猜测补全。',
        ].join('\n'),
      },
      { role: 'user', content: raw },
    ]);
    const text = stripModelWrapper(out);
    if (!text) return { ok: false, text: raw, reason: 'EMPTY_OUTPUT' };
    return { ok: true, text };
  } catch (e: any) {
    logger.warn(`语音成稿失败，保留原文：${e?.message || e}`);
    return { ok: false, text: raw, reason: 'MODEL_ERROR' };
  }
}

/** 去掉模型爱加的代码块/引号包裹与"以下是整理结果："这类前言 */
export function stripModelWrapper(raw: string): string {
  let t = String(raw || '').trim();
  t = t.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/i, '').trim();
  // 首行是"好的/以下是/整理如下"之类的前言 ⇒ 去掉那一行
  const firstBreak = t.indexOf('\n');
  const firstLine = (firstBreak > 0 ? t.slice(0, firstBreak) : t).trim();
  if (firstBreak > 0 && /^(好的|以下是|整理如下|整理后|成稿|结果)[：:]?/.test(firstLine) && firstLine.length <= 24) {
    t = t.slice(firstBreak + 1).trim();
  }
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”'))) t = t.slice(1, -1).trim();
  return t;
}
