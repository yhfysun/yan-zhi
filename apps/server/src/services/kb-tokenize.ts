/**
 * 知识库关键词检索的纯函数分词/排序层（§4.2 P0）。
 *
 * 背景：此前关键词路是整串 `content LIKE %query%`，用户换个说法（改写、加限定词）
 * 就基本命中不了。本模块把 query 切成检索项（词 + 中文二元组），用「命中的去重项数」
 * 打分排序，替代「整串子串」匹配。纯函数、无 DB、无新依赖，sql.js(WASM)/原生均可用，
 * 因此不依赖 FTS5；FTS5 仍可作为后续加速层，但不是正确性前提。
 *
 * 设计取舍：
 * - 分词优先用 `Intl.Segmenter`（word 粒度），不可用时降级为滑窗；
 * - 对 CJK 额外产出相邻**二元组**（bigram），兼顾「中文短词」与「无空格连写」两类命中；
 * - 去重、去标点/空白、统一小写；项数上限做保护，避免超长 query 产生爆炸式 LIKE。
 */

/** 最多取多少个检索项参与 OR 匹配（防止极端长 query 生成上千个 LIKE 条件）。 */
export const MAX_QUERY_TERMS = 24;

let _segmenter: Intl.Segmenter | null | undefined;
function getWordSegmenter(): Intl.Segmenter | null {
  if (_segmenter !== undefined) return _segmenter;
  try {
    // 语言用 'none' 走通用分词；多数引擎对 CJK 按字/词切。构造失败则降级。
    _segmenter = typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function'
      ? new Intl.Segmenter('zh', { granularity: 'word' })
      : null;
  } catch {
    _segmenter = null;
  }
  return _segmenter;
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/; // 含扩展A、基本、兼容表意文字
// nodejs-mobile 的老 V8 不支持 Unicode 属性转义字面量；运行时构造失败时回退显式字符类。
const WORD_RE: RegExp = (() => {
  try {
    return new RegExp('[\\p{L}\\p{N}]+', 'gu');
  } catch {
    return /[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]+/g;
  }
})();
const WORD_CHAR_RE: RegExp = (() => {
  try {
    return new RegExp('[\\p{L}\\p{N}]', 'u');
  } catch {
    return /[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/;
  }
})();

function isCjk(ch: string): boolean {
  return CJK_RE.test(ch);
}

/** 从一段 CJK 连续串里切出「字 + 相邻二元组」，例如「知识库」→ 知/识/库/知识/识库。 */
function cjkUnigramsAndBigrams(run: string, out: Set<string>) {
  const chars = Array.from(run);
  for (const ch of chars) out.add(ch);
  for (let i = 0; i < chars.length - 1; i++) out.add(chars[i] + chars[i + 1]);
}

/**
 * 把任意文本切成检索项集合。供 query 与（可选）入库归一共用。
 * 返回顺序稳定（按首次出现），已去重、已过滤空白与标点。
 */
export function segmentTokens(text: string): string[] {
  if (!text) return [];
  const raw = text.normalize('NFKC').toLowerCase();
  const out = new Set<string>();

  // 1) 词粒度：优先 Intl.Segmenter，取其 word 段。
  const seg = getWordSegmenter();
  if (seg) {
    for (const s of seg.segment(raw)) {
      if (s.isWordLike) {
        const t = s.segment.trim();
        if (!t) continue;
        // 词内部若全是 CJK，再补字/二元组，提高短词召回
        if (Array.from(t).every(isCjk)) cjkUnigramsAndBigrams(t, out);
        else out.add(t);
      }
    }
  }

  // 2) 兜底/补充：按字母数字段切词 + 对每个 CJK 连续段补字/二元组。
  //    （Segmenter 不可用、或对某些连写切得过粗时，这条路保证召回不回退。）
  let lastIndex = 0;
  const re = new RegExp(WORD_RE);
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const token = m[0];
    // token 前的 CJK 串
    const gap = raw.slice(lastIndex, m.index);
    emitCjkRuns(gap, out);
    lastIndex = m.index + token.length;
    // token 本身可能混排（罕见），含 CJK 也补
    if (Array.from(token).some(isCjk)) emitCjkRuns(token, out);
    else out.add(token);
  }
  emitCjkRuns(raw.slice(lastIndex), out);

  // 3) 过滤：长度>0，且非「单个标点符号」噪声。
  const terms: string[] = [];
  for (const t of out) {
    if (!t) continue;
    if (t.length === 1 && !isCjk(t) && !WORD_CHAR_RE.test(t)) continue;
    terms.push(t);
    if (terms.length >= MAX_QUERY_TERMS) break;
  }
  return terms;
}

/** 从字符串中提取所有 CJK 连续段，各自切字 + 二元组。 */
function emitCjkRuns(s: string, out: Set<string>) {
  if (!s) return;
  const chars = Array.from(s);
  let run = '';
  for (const ch of chars) {
    if (isCjk(ch)) run += ch;
    else if (run) { cjkUnigramsAndBigrams(run, out); run = ''; }
  }
  if (run) cjkUnigramsAndBigrams(run, out);
}

/** 是否为「弱项」：单个 CJK 字（召回广但精度低，不能单独判定命中）。 */
function isWeakTerm(t: string): boolean {
  return Array.from(t).length === 1 && isCjk(t);
}

/**
 * 纯函数打分：给定候选条目（含 content/id）与 query，按「命中的去重项」排序。
 *
 * 精度优先（避免「机」把无关的「机制」捞进来）：
 * - **主命中** = 整词 / 二元组（非单字）命中的去重项数 `strong`；
 * - **辅助命中** = 单字命中数 `weak`，只以 0.3 权重加分；
 * - 单字**不单独构成候选**：当 query 含任一主命中项时，条目必须至少命中一个主项才算相关；
 *   若 query 全是单字（如单个汉字检索），才允许仅凭单字命中入选；
 * - 整串原样命中 → +0.5 精确奖励，保证旧「子串」结果仍靠前。
 */
export function rankChunksByTokens<T extends { content?: string | null }>(
  items: T[],
  query: string,
  opts: { minScore?: number; topK?: number } = {},
): Array<{ item: T; score: number }> {
  const tokens = segmentTokens(query);
  const strongTokens = tokens.filter((t) => !isWeakTerm(t));
  const queryHasStrong = strongTokens.length > 0;
  const exact = (query || '').normalize('NFKC').toLowerCase().trim();
  const minScore = opts.minScore ?? 0;

  const scored = items.map((item) => {
    const hay = (item.content || '').normalize('NFKC').toLowerCase();
    let strong = 0;
    let weak = 0;
    for (const t of tokens) {
      if (!hay.includes(t)) continue;
      if (isWeakTerm(t)) weak++;
      else strong++;
    }
    const exactHit = !!exact && hay.includes(exact);
    // 候选资格：主命中 > 0，或（query 无主项时）单字命中，或整串精确命中
    const eligible = strong > 0 || (!queryHasStrong && weak > 0) || exactHit;
    const score = eligible ? strong + 0.3 * weak + (exactHit ? 0.5 : 0) : 0;
    return { item, score };
  });

  const kept = scored.filter((x) => x.score > 0 && x.score >= minScore);
  kept.sort((a, b) => b.score - a.score);
  const topK = opts.topK != null ? Math.max(0, opts.topK) : kept.length;
  return kept.slice(0, topK);
}
