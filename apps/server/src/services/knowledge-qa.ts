/**
 * 知识工作台 · 带出处问答（2026-12-05 · 三栏改造方案 §4.4 / 任务 5）
 *
 * ★ 方案 §5.4 的问答顺序：索引/总览 → 知识页检索 → 回查原文 → 答案分开「事实/推断/冲突/缺口」
 *   → 关键结论附库内引用。
 *
 * ★ 本文件只做**可确定性验证**的三件事：
 *   ① 上下文组装（页面索引 + 相关页内容，不塞整库正文）；
 *   ② 答案解析（照 parseProposal 的容错模式）；
 *   ③ **引用校验** —— 答案里每条引用都必须能回查到原文版本与原句；
 *      引用不成立 ⇒ 整条引用标记无效（调用方剔除或降级为"未证实"），**不能让幻觉引用上屏**。
 *   LLM 调用走依赖注入（registerQaRunner），未注册时明确报错。
 */

import { db } from '../db.js';
import { ensureKnowledgeWorkbenchSchema } from './knowledge-workbench.js';
import { quoteHashOf } from './knowledge-compile.js';
import { resolveDocSourceUrl } from './kb.js';

export interface QaRunnerDeps {
  runQaAgent: (input: {
    question: string;
    context: string;
    platformId?: string;
    modelId?: string;
  }) => Promise<string>;
}

let qaDeps: QaRunnerDeps | null = null;
export function registerQaDeps(d: QaRunnerDeps): void { qaDeps = d; }

export interface QaCitation {
  claimId: string;
  sourceDocId: string;
  sourceVersion: number;
  quote: string;
  /** 原文地址：由系统从 knowledge_doc 元数据补全（非模型生成），供前端可点对照。 */
  sourceUrl?: string | null;
}

export interface QaAnswer {
  answer: string;
  facts: string[];
  inferences: string[];
  conflicts: string[];
  gaps: string[];
  citations: QaCitation[];
}

export function parseQaAnswer(raw: string): QaAnswer | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let obj: any;
  try {
    obj = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
  const arr = (x: any): string[] => (Array.isArray(x) ? x.map((s) => String(s)).filter(Boolean) : []);
  return {
    answer: String(obj?.answer || '').trim(),
    facts: arr(obj?.facts),
    inferences: arr(obj?.inferences),
    conflicts: arr(obj?.conflicts),
    gaps: arr(obj?.gaps),
    citations: (Array.isArray(obj?.citations) ? obj.citations : [])
      .map((c: any): QaCitation | null => {
        if (!c || typeof c !== 'object') return null;
        const claimId = String(c.claimId || '').trim();
        const sourceDocId = String(c.sourceDocId || '').trim();
        const quote = String(c.quote || '').trim();
        const version = Number(c.sourceVersion);
        if (!claimId || !sourceDocId || !quote || !Number.isFinite(version)) return null;
        return { claimId, sourceDocId, sourceVersion: Math.max(1, Math.floor(version)), quote };
      })
      .filter((c: any): c is QaCitation => c !== null),
  };
}

const QUERY_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'at', 'be', 'by', 'did', 'do', 'does', 'for', 'from',
  'how', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was',
  'were', 'what', 'when', 'where', 'which', 'who', 'why', 'with', 'about', 'can',
  'could', 'would', 'should', 'please', 'tell', 'me',
]);

function queryTerms(text: string): string[] {
  const terms = new Set<string>();
  const segments = String(text || '').toLowerCase().match(/[a-z0-9_]+|[\u3400-\u9fff]+/gu) || [];
  for (const segment of segments) {
    if (/^[a-z0-9_]/.test(segment)) {
      if (segment.length >= 2 && !QUERY_STOPWORDS.has(segment)) terms.add(segment);
      continue;
    }
    if (segment.length >= 2) terms.add(segment);
    for (let i = 0; i < segment.length - 1; i += 1) terms.add(segment.slice(i, i + 2));
  }
  return [...terms];
}

/** 从本库原始资料中挑出与问题最相关的章节，供刚导入的公版书直接参与带出处问答。 */
function buildRawSourceContext(baseId: string, question: string): string {
  const docs = db.prepare(`
    SELECT d.id, d.name, d.content, d.source_path, d.metadata_json,
           COALESCE((SELECT MAX(v.version) FROM knowledge_source_version v WHERE v.doc_id = d.id), 1) AS source_version
      FROM knowledge_doc d
     WHERE d.base_id = ?
     ORDER BY d.created_at ASC
  `).all(baseId) as any[];
  if (!docs.length) return '';

  const terms = queryTerms(question);
  const scored = docs.map((doc, index) => {
    const haystack = `${doc.name || ''}\n${doc.content || ''}`.toLowerCase();
    const hits = terms.reduce((count, term) => count + (haystack.includes(term) ? 1 : 0), 0);
    return { doc, index, hits };
  }).sort((a, b) => b.hits - a.hits || a.index - b.index);
  const matched = scored.filter((x) => x.hits > 0).slice(0, 6);
  const selected = matched.length ? matched : scored.slice(0, 4);

  return selected.map(({ doc }) => {
    const sourceUrl = resolveDocSourceUrl(doc);
    const version = Math.max(1, Number(doc.source_version) || 1);
    return [
      `### [sourceDocId=${doc.id}, sourceVersion=${version}] ${doc.name || '未命名资料'}`,
      `原文地址：${sourceUrl || '（无）'}`,
      String(doc.content || '').slice(0, 6000),
    ].join('\n');
  }).join('\n\n');
}

/** 给问答员的上下文：库内页面 + 命中原始资料（不塞整库） */
export function buildQaContext(baseId: string, question: string): string {
  const pages = db.prepare(
    "SELECT path, title, content_md FROM knowledge_page WHERE base_id = ? AND status = 'active' ORDER BY path",
  ).all(baseId) as any[];
  const q = question.toLowerCase();
  // 关键词命中优先（简单包含匹配；向量检索由 qaAgent 自身的工具承担，这里保证离线可用）
  const scored = pages
    .map((p) => {
      const hay = `${p.title} ${p.path} ${p.content_md}`.toLowerCase();
      const hits = q.split(/\s+/).filter((w) => w.length > 1 && hay.includes(w)).length;
      return { p, hits };
    })
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 8);
  const body = scored.map(({ p }) => `### ${p.path}（${p.title}）\n${String(p.content_md || '').slice(0, 8000)}`).join('\n\n');
  const rawSources = buildRawSourceContext(baseId, question);
  return [
    '# 知识问答（基于本库知识页与原始资料）',
    '',
    `## 问题\n${question}`,
    '',
    '## 相关知识页',
    body || '（本库还没有知识页，请如实回答库内暂无相关沉淀）',
    '',
    '## 相关原始资料（可直接引用）',
    rawSources || '（本库没有可引用的原始资料）',
    '',
    '## 你要输出的结构（严格只输出一个 JSON 对象）',
    '{',
    '  "answer": "直接回答（关键结论引用 claimId）",',
    '  "facts": ["有引用支撑的事实"],',
    '  "inferences": ["推断（明确标注是推断）"],',
    '  "conflicts": ["库内结论冲突点"],',
    '  "gaps": ["知识缺口：库里没有的内容"],',
    '  "citations": [ { "claimId": "c1", "sourceDocId": "来源doc id", "sourceVersion": 1, "quote": "支撑原句（逐字摘自上面的资料）" } ]',
    '}',
    '',
    '## 硬性要求',
    '- answer 里的事实必须出现在 facts 并有 citation 支撑；库里没有的明确写进 gaps，禁止编造。',
    '- quote 必须逐字摘自上面的相关知识页或相关原始资料；sourceDocId / sourceVersion 必须照抄资料标题里的值。',
    '- 引用**不要自己写 URL**：原文地址由系统按来源元数据补全，你只需给 sourceDocId + 逐字 quote。',
    '- 你是只读问答员：不能写入知识页，保存答案走提案流程。',
  ].join('\n');
}

export interface ValidatedQaAnswer {
  answer: QaAnswer;
  /** 校验通过的引用（带 quoteHash） */
  citations: Array<QaCitation & { quoteHash: string }>;
  /** 被剔除的无效引用（幻觉引用不删条目，但要可见） */
  invalidCitations: Array<QaCitation & { reason: string }>;
}

/** 校验答案引用：每条必须能回查到原文版本与原句；不成立者进 invalidCitations */
export function validateQaCitations(answer: QaAnswer): ValidatedQaAnswer {
  const valid: Array<QaCitation & { quoteHash: string }> = [];
  const invalid: Array<QaCitation & { reason: string }> = [];
  for (const c of answer.citations) {
    const doc = db.prepare('SELECT id, content, source_path, metadata_json FROM knowledge_doc WHERE id = ?').get(c.sourceDocId) as any;
    if (!doc) { invalid.push({ ...c, reason: '来源文档不存在' }); continue; }
    const sourceUrl = resolveDocSourceUrl(doc);
    const ver = db.prepare(
      'SELECT raw_content FROM knowledge_source_version WHERE doc_id = ? AND version = ?',
    ).get(c.sourceDocId, c.sourceVersion) as any;
    // 兼容升级前直接写入 knowledge_doc 的公版书章节：v1 无版本链时回查文档正文。
    const rawContent = ver ? String(ver.raw_content || '') : (c.sourceVersion === 1 ? String(doc.content || '') : '');
    if (!ver && c.sourceVersion !== 1) {
      invalid.push({ ...c, sourceUrl, reason: '来源版本不存在' });
      continue;
    }
    if (!normalizeWhitespace(rawContent).includes(normalizeWhitespace(c.quote))) {
      invalid.push({ ...c, sourceUrl, reason: '原句无法在原文中回查' });
      continue;
    }
    valid.push({ ...c, sourceUrl, quoteHash: quoteHashOf(c.quote) });
  }
  return { answer, citations: valid, invalidCitations: invalid };
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export interface QaResult extends ValidatedQaAnswer {
  /** 按方案 §5.4：高价值问答「保存为问题分析页」走提案流程，本字段只是前端入口提示 */
  saveHint: string;
}

export async function answerFromKnowledgeBase(
  userId: string,
  baseId: string,
  question: string,
  prefer?: { platformId?: string; modelId?: string },
): Promise<QaResult> {
  ensureKnowledgeWorkbenchSchema();
  if (!qaDeps) throw new Error('问答员未就绪（执行器未注册）');
  if (!question?.trim()) throw new Error('问题不能为空');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!base || base.user_id !== userId) throw new Error('无权操作该知识库');

  const raw = await qaDeps.runQaAgent({
    question,
    context: buildQaContext(baseId, question),
    platformId: prefer?.platformId,
    modelId: prefer?.modelId,
  });
  const answer = parseQaAnswer(raw);
  if (!answer) throw new Error('问答输出无法解析为结构化结果');
  return {
    ...validateQaCitations(answer),
    saveHint: '保存为问题分析页请走提案流程（不直接写入）',
  };
}
