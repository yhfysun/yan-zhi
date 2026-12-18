// 单词闯关「词表 → 可玩工程」构建器（game-studio · 学习教育）
//
// 作用：把老师手里的任意词表（结构化 JSON、或 Word/表格导出的纯文本）规范化成
//   VocabQuestSpec.words，调用模板生成器 buildVocabQuestFiles 产出完整工程文件，
//   再落成**独立游戏工程**（不是模板）。这样：
//   - HTTP 接口 POST /vocab-quest/build 与后端工具 game_vocab_quest_build 共用同一逻辑；
//   - AI 代玩链路：用户说「把这份词书做成闯关」→ agent 用 read_word 读出词表文本 → 调本工具 → 直接得到可试玩/可发布工程。
//
// 硬约束（对齐本仓库规范）：
//   - 不碰 learning_word / db.ts：产物落在 game-studio 自己的工程/工作区体系，零跨域；
//   - 缺字段优雅降级：无音标/例句/词根的词条自动补占位，保证 6 关仍可确定性跑通；
//   - 词数下限保护：< 3 词拒绝（出题需要干扰项）。
import { randomUUID } from 'node:crypto';
import type { PluginContext } from '@yan-zhi/core';
import {
  GameStoreError,
  createGameProject,
  deleteGameProject,
  getGameProject,
} from '../../services/game-project-store.js';
import { writeProjectRevision } from '../../services/game-revision-service.js';
import { manifestJson } from './scaffold.js';
import {
  buildVocabQuestFiles,
  VOCAB_QUEST_DEFAULT,
  type VocabQuestSpec,
  type VocabWord,
} from './vocab-quest-template.js';

/** 调用方可提供的词条（宽松：只 word + gloss 必填，其余可选，缺则补） */
export interface VocabInput {
  word?: string;
  gloss?: string;
  meaning?: string; // 兼容别名
  phonetic?: string;
  example?: string;
  pos?: string;
  difficulty?: number;
  emoji?: string;
  root?: string;
  mnemonic?: string;
}

export interface BuildVocabQuestInput {
  /** 结构化词表（优先） */
  words?: VocabInput[];
  /** 纯文本词表：每行一个词条，"word [音标] 释义" / 逗号 / 制表 / 连字符分隔均可 */
  text?: string;
  title?: string;
  description?: string;
  perLevel?: unknown;
  passRatio?: unknown;
}

/** 从一行文本里解析出一个词条；无法识别返回 null */
function parseLine(line: string): VocabInput | null {
  const raw = line.trim();
  if (!raw) return null;
  // 抽音标：任意 /.../
  let phonetic = '';
  const ph = raw.match(/\/[^/]+\/|【[^】]+】|\[[^\]]+\]/);
  let body = raw;
  if (ph) {
    phonetic = ph[0].replace(/^[/【\[]|[/】\]]$/g, '').trim();
    body = (raw.slice(0, ph.index) + ' ' + raw.slice((ph.index || 0) + ph[0].length)).trim();
  }
  // 分隔符：制表 / 逗号 / 连字符（含全角）/ 冒号 / 一个及以上空格
  let parts = body.split(/\t|,|，|:|：|—|-{1,}/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) {
    // 退化为空格分隔：首个 ASCII 单词为 word，其余为释义
    const m = body.match(/^([A-Za-z][A-Za-z'’\-. -]*?)\s+(\S.*)$/);
    if (m) parts = [m[1].trim(), m[2].trim()];
  }
  if (parts.length < 2) return null;
  const word = parts[0].replace(/\s+/g, ' ').trim();
  if (!/[A-Za-z]/.test(word)) return null;
  const gloss = parts.slice(1).join('；').trim();
  if (!gloss) return null;
  return { word, gloss, phonetic };
}

/** 纯文本 → 词条数组 */
export function parseWordsFromText(text: string): VocabInput[] {
  const out: VocabInput[] = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const w = parseLine(line);
    if (w) out.push(w);
  }
  return out;
}

/** 规范化：补全缺失字段 + 去重（按小写 word）+ 过滤无效 */
export function normalizeWords(inputs: VocabInput[]): VocabWord[] {
  const seen = new Set<string>();
  const out: VocabWord[] = [];
  for (const it of inputs || []) {
    const word = String(it?.word || '').trim();
    const gloss = String(it?.gloss || it?.meaning || '').trim();
    if (!word || !gloss) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const diffRaw = Number(it.difficulty);
    const difficulty = Number.isFinite(diffRaw) && diffRaw >= 1 && diffRaw <= 3 ? Math.round(diffRaw) : 1;
    const example = String(it.example || '').trim() || defaultExample(word);
    out.push({
      word,
      phonetic: String(it.phonetic || '').trim() || '',
      gloss,
      pos: String(it.pos || '').trim() || 'n./v./adj.',
      example: example.includes(word) ? example : `${cap(example)} (${word})`,
      difficulty,
      emoji: String(it.emoji || '').trim() || '📘',
      root: String(it.root || '').trim() || '—（可补充词根，强化构词记忆）',
      mnemonic: String(it.mnemonic || '').trim() || `记住：${word} = ${gloss}`,
    });
  }
  return out;
}

function defaultExample(w: string): string {
  return `Example with ${w}.`;
}
function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** 组装 spec（words 必须 ≥3） */
export function makeVocabQuestSpec(input: BuildVocabQuestInput): VocabQuestSpec {
  const fromArr = Array.isArray(input.words) && input.words.length
    ? input.words
    : parseWordsFromText(input.text || '');
  const words = normalizeWords(fromArr);
  if (words.length < 3) {
    throw new GameStoreError(
      'INVALID_INPUT',
      `有效词条不足（需≥3，收到 ${words.length}）。请检查词表格式：每行「单词 释义」，或传结构化 words 数组。`,
    );
  }
  return {
    slug: `vocab-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    title: String(input.title || '').trim() || '我的词书闯关',
    description: String(input.description || '').trim()
      || `自定义词库（${words.length} 词）生成的 6 关互动闯关：认词卡 / 听音选词 / 看义选词 / 拼写挑战 / 例句填空 / 错题复习。`,
    words,
    perLevel: clampInt(input.perLevel, 1, Math.min(words.length, 20)) ?? Math.min(5, words.length),
    passRatio: clampRatio(input.passRatio) ?? VOCAB_QUEST_DEFAULT.passRatio,
  };
}

function clampInt(v: unknown, lo: number, hi: number): number | null {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}
function clampRatio(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 1) return null;
  return n;
}

export interface CreatedVocabProject {
  project: ReturnType<typeof getGameProject>;
  revision: unknown;
  wordCount: number;
  spec: VocabQuestSpec;
}

/** 词表 → 规范化 → 生成文件 → 落成独立游戏工程 */
export function createVocabQuestProject(input: BuildVocabQuestInput, userId: string): CreatedVocabProject {
  const spec = makeVocabQuestSpec(input);
  const builtFiles = buildVocabQuestFiles(spec);
  const manifest = createGameProject({
    title: spec.title,
    runtime: 'canvas2d',
    engine: 'canvas',
    orientation: 'portrait',
    entry: 'index.html',
    templateId: null,
    provenance: {
      source: `yanzhi-vocab-quest:${spec.slug}`,
      license: 'UNLICENSED',
      author: '言智游戏工作室',
      modifications: `由词表自动生成（${spec.words.length} 词）：6 题型闯关 + 词根/联想/例句反馈 + 连击/爱心/关卡地图表现层，含 __yzGameTestHooks 与 design/knowledge.json 以支持 groundTruth / 六道验收`,
    },
    userId,
  });
  try {
    const result = writeProjectRevision({
      projectId: manifest.id,
      expectedRevision: 0,
      summary: `生成单词闯关工程（${spec.words.length} 词）`,
      files: [
        { path: 'game.json', content: manifestJson({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt }) },
        ...builtFiles,
      ],
      requestId: null,
    });
    return { project: getGameProject(manifest.id), revision: result.revision, wordCount: spec.words.length, spec };
  } catch (error) {
    deleteGameProject(manifest.id);
    throw error;
  }
}

interface McpResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}
function textResult(data: unknown, isError = false): McpResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], ...(isError ? { isError: true } : {}) };
}
function errorResult(error: unknown): McpResult {
  const e = error as { code?: string; message?: string; details?: unknown };
  return textResult({ code: e?.code || 'ERROR', message: e?.message || String(error), details: e?.details }, true);
}

/** 注册后端工具 game_vocab_quest_build：AI 代玩可在对话里把词书一键变成可玩工程 */
export function registerVocabQuestTool(ctx: PluginContext): void {
  ctx.registerTool({
    name: 'game_vocab_quest_build',
    description:
      '把英语词表（结构化 words 或原始 text 文本）一键生成「单词闯关」游戏工程并落库，返回工程 id 与预览链接。' +
      '典型链路：先用 read_word 读出老师 Word 里的词表，再调本工具；缺音标/例句/词根会自动补占位，词数需≥3。',
    inputSchema: {
      type: 'object',
      properties: {
        words: {
          type: 'array',
          description: '结构化词表，每项至少含 word 与 gloss(或 meaning)',
          items: {
            type: 'object',
            properties: {
              word: { type: 'string' },
              gloss: { type: 'string', description: '中文词义' },
              phonetic: { type: 'string', description: '音标（可选）' },
              example: { type: 'string', description: '例句（可选，建议含该词）' },
              pos: { type: 'string', description: '词性（可选）' },
              difficulty: { type: 'number', description: '难度 1-3（可选）' },
              emoji: { type: 'string', description: '视觉联想（可选）' },
              root: { type: 'string', description: '词根拆解（可选）' },
            },
          },
        },
        text: { type: 'string', description: '纯文本词表，每行「单词 释义」（逗号/制表/连字符分隔亦可），words 缺省时使用' },
        title: { type: 'string', description: '工程名称' },
        perLevel: { type: 'number', description: '每关题数（默认 5，自动夹到词数）' },
        passRatio: { type: 'number', description: '通关正确率阈值 0-1（默认 0.6）' },
        requestId: { type: 'string', description: '幂等请求 ID（可选）' },
      },
      required: [],
    },
    execute: async (args) => {
      try {
        const created = createVocabQuestProject(
          {
            words: args.words as VocabInput[] | undefined,
            text: typeof args.text === 'string' ? args.text : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            perLevel: args.perLevel,
            passRatio: args.passRatio,
          },
          'guest',
        );
        const p = created.project as { id?: string } | null;
        return textResult({
          project: created.project,
          revision: created.revision,
          wordCount: created.wordCount,
          preview: p?.id ? { projectId: p.id } : null,
          next: '可用 game_project_playtest / game_project_ground_truth / game_project_verify 验收，或 game_project_export 导出分享',
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  });
}
