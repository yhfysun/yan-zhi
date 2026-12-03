export interface StoryTextDiffSegment {
  type: 'same' | 'added' | 'removed';
  text: string;
}

function linesOf(text: string): string[] {
  return String(text || '').split(/\r?\n/u);
}

/** 行级 LCS 差异：用于章节正文冲突对比，不做字符级高亮。 */
export function diffStoryChapterText(base: string, incoming: string): StoryTextDiffSegment[] {
  const before = linesOf(base);
  const after = linesOf(incoming);
  const table: number[][] = Array.from(
    { length: before.length + 1 },
    () => Array<number>(after.length + 1).fill(0),
  );
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const segments: StoryTextDiffSegment[] = [];
  const push = (type: StoryTextDiffSegment['type'], text: string) => {
    const last = segments[segments.length - 1];
    if (last?.type === type) last.text += `\n${text}`;
    else segments.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      push('same', before[i]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      push('removed', before[i]);
      i += 1;
    } else {
      push('added', after[j]);
      j += 1;
    }
  }
  while (i < before.length) {
    push('removed', before[i]);
    i += 1;
  }
  while (j < after.length) {
    push('added', after[j]);
    j += 1;
  }
  return segments.filter((segment) => segment.text.length > 0);
}

/** 合并策略：保留本地正文，并把服务端相对共同基线新增的段落补到末尾。 */
export function mergeStoryChapterText(base: string, local: string, server: string): string {
  const serverAdditions = diffStoryChapterText(base, server)
    .filter((segment) => segment.type === 'added')
    .flatMap((segment) => segment.text.split('\n'))
    .map((line) => line.trim())
    .filter((line) => line && !linesOf(local).some((existing) => existing.trim() === line));
  return [...linesOf(local), ...serverAdditions].join('\n').replace(/\n{3,}/gu, '\n\n');
}
