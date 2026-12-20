// 文档切块（纯函数，无 DB / 无外部依赖，便于单测）。
// 与服务端 services/kb.ts、本地态 packages/core/src/kb/local-knowledge.ts 的切块逻辑保持一致——
// 三处必须同步：kb.ts 直接复用本模块；local-knowledge.ts 为跨包镜像，改了这里要同步过去。

export type Segment = { text: string; atomic: boolean };

const FENCE_RE = /^\s*(```|~~~)/;
const HEADING_RE = /^#{1,6}\s/;

/**
 * 按结构把文本切成「原子段」：
 * - 代码块（``` / ~~~ 围栏）整体成一段，标记 atomic=true，绝不内部拆分；
 * - Markdown 标题（# ~ ######）自成一段起点（标题与其后正文同段，保留上下文）；
 * - 其余按空行分段。
 */
export function splitIntoSegments(text: string): Segment[] {
  const lines = text.split('\n');
  const out: Segment[] = [];
  let cur: string[] = [];
  const flushCur = () => {
    const t = cur.join('\n').trim();
    if (t) out.push({ text: t, atomic: false });
    cur = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (FENCE_RE.test(line)) {
      flushCur();
      const code: string[] = [line];
      i++;
      while (i < lines.length) {
        code.push(lines[i]);
        if (FENCE_RE.test(lines[i])) { i++; break; }
        i++;
      }
      out.push({ text: code.join('\n'), atomic: true });
      continue;
    }
    if (HEADING_RE.test(line)) {
      flushCur();
      cur.push(line);
      i++;
      continue;
    }
    if (line.trim() === '') { flushCur(); i++; continue; }
    cur.push(line);
    i++;
  }
  flushCur();
  return out;
}

/**
 * 切块：结构优先、长度为兜底。
 * - 代码块（atomic 段）整体成一个 chunk，不被腰斩；
 * - 标题 / 段落按 maxLength 贪心打包，超长时带 overlap 滑窗；
 * - 单个超长纯文本段兜底硬切（保留 overlap）。
 * 旧版「只按空行 + 滑窗盲切」会把跨行参数 / 一段代码从中间切断，导致检索只召回半截、引用溯源跟着碎。
 */
export function chunkText(text: string, maxLength = 1200, overlap = 120): string[] {
  if (!text || !text.trim()) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const segments = splitIntoSegments(normalized);
  const chunks: string[] = [];
  let buffer = '';
  const flush = () => { if (buffer.trim()) chunks.push(buffer.trim()); buffer = ''; };
  for (const seg of segments) {
    if (seg.atomic) {
      flush();
      chunks.push(seg.text.trim());
      continue;
    }
    if (buffer && (buffer + '\n\n' + seg.text).length > maxLength) {
      chunks.push(buffer.trim());
      buffer = buffer.slice(-overlap) + '\n\n' + seg.text;
    } else {
      buffer = buffer ? `${buffer}\n\n${seg.text}` : seg.text;
    }
    while (buffer.length > maxLength) {
      chunks.push(buffer.slice(0, maxLength).trim());
      buffer = buffer.slice(Math.max(0, maxLength - overlap));
    }
  }
  flush();
  return chunks;
}
