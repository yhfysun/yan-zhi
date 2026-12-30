/**
 * 系统提示词重复块清理（2026-12-30）。
 *
 * 旧库 `a_default_assistant.system_prompt` 被两代增量迁移各追加了一次
 * 「【网页登录与页面操作 · 委派 pageAgent】」块（其中一代还带旧版细则），
 * 同一段约 1.9k 字符白烧每轮输入。此处只保留**最后一次**（最新版）块，
 * 其余段落原样不动。
 *
 * 纯函数、零 IO，可穷举单测。
 */

export function dedupeRepeatedPromptBlocks(prompt: string, marker: string): {
  text: string;
  removed: number;
} {
  const text = String(prompt ?? '');
  const key = String(marker ?? '').trim();
  if (!text || !key) return { text, removed: 0 };

  const lines = text.split('\n');
  const isHeading = (line: string) => /^(?:【|## )/.test(line);
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isHeading(lines[i])) starts.push(i);
  }
  const dupRanges: Array<[number, number]> = [];
  for (let k = 0; k < starts.length; k += 1) {
    const from = starts[k];
    const to = k + 1 < starts.length ? starts[k + 1] : lines.length;
    if (lines[from].startsWith(key)) dupRanges.push([from, to]);
  }
  if (dupRanges.length <= 1) return { text, removed: 0 };

  const drop = new Set<number>();
  for (const [from, to] of dupRanges.slice(0, -1)) {
    for (let i = from; i < to; i += 1) drop.add(i);
  }
  const kept = lines.filter((_, i) => !drop.has(i));
  return { text: kept.join('\n'), removed: text.length - kept.join('\n').length };
}
