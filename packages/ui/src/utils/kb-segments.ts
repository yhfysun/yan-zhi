// 知识库分段卡片口径（2027-01-02；依据 MaxKB 透明分段管理）
// 分段字数可见、边界可微调；召回统计由服务端真实数据提供，无数据时显示「—」不造假。
export interface KbSegment {
  id: string;
  text: string;
  chars: number;
  recallCount?: number;
  lastRecallAt?: string;
}

export function splitIntoSegments(text: string, maxChars = 240): string[] {
  const src = String(text || '').trim();
  if (!src) return [];
  const paragraphs = src.split(/\n{2,}/);
  const out: string[] = [];
  for (const para of paragraphs) {
    let buf = para.trim();
    if (!buf) continue;
    // 每个段落独立成段；超长段落按句号切分，不硬截断语义、不跨段合并
    while (buf.length > maxChars) {
      const cut = buf.lastIndexOf('。', maxChars);
      const idx = cut > maxChars / 2 ? cut + 1 : maxChars;
      out.push(buf.slice(0, idx).trim());
      buf = buf.slice(idx).trim();
    }
    if (buf) out.push(buf);
  }
  return out;
}

export function buildKbSegments(text: string, maxChars = 240, recalls: Record<number, { count: number; at?: string }> = {}): KbSegment[] {
  return splitIntoSegments(text, maxChars).map((chunk, i) => ({
    id: `seg-${i + 1}`,
    text: chunk,
    chars: chunk.length,
    recallCount: recalls[i]?.count,
    lastRecallAt: recalls[i]?.at,
  }));
}

/** 合并相邻两段（边界微调），重算字数 */
export function mergeSegments(segments: KbSegment[], idx: number): KbSegment[] {
  if (idx < 0 || idx + 1 >= segments.length) return segments;
  const a = segments[idx];
  const b = segments[idx + 1];
  const text = `${a.text}\n\n${b.text}`;
  return [
    ...segments.slice(0, idx),
    { ...a, text, chars: text.length, recallCount: (a.recallCount || 0) + (b.recallCount || 0) },
    ...segments.slice(idx + 2),
  ];
}
