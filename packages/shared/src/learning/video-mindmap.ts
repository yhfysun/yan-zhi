/**
 * 视频课笔记 → ```mind 导图大纲（纯函数，零依赖）。
 * 供 VideoLessonPane「思维导图」按钮与 agent 工具 video_mindmap 共用同一口径。
 */

/** 把带时间戳/列表符号的笔记行整理为 simple-mind-map 可读的大纲文本。 */
export function buildMindOutline(input: { title?: string; notes?: string; maxNodes?: number }): {
  outline: string;
  fence: string;
  nodeCount: number;
} {
  const root = String(input.title || '').replace(/^#+\s*/, '').trim().slice(0, 60) || '视频课';
  const maxNodes = Math.min(Math.max(Number(input.maxNodes) || 60, 1), 200);
  const lines = String(input.notes || '').split(/\r?\n/);
  const out: string[] = [`# ${root}`];
  let count = 0;
  let baseDepth = 1; // 最近一级标题的层级；其下列表项挂在标题下一层

  for (const raw of lines) {
    if (count >= maxNodes) break;
    const indent = (raw.match(/^\s*/)?.[0] || '').length;
    const trimmed = raw.trim();
    const heading = trimmed.match(/^(#{2,6})\s+/);
    const clean = trimmed
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/⏱\d{1,2}(?::\d{1,2}){1,2}/g, '')
      .replace(/\[[^\]]*\]\([^)]*\)/g, '$1')
      .replace(/[*_`]/g, '')
      .trim();
    if (!clean || clean === root) continue;
    // 标题决定父层，列表项再按缩进细分；最多三层，避免窄栏导图过宽
    let depth: number;
    if (heading) {
      depth = Math.min(heading[1].length - 1, 3);
      baseDepth = depth + 1; // 标题下的列表项挂在下一层
    } else {
      depth = Math.min(baseDepth + Math.floor(indent / 2), 3);
    }
    out.push(`${'  '.repeat(depth - 1)}- ${clean.slice(0, 120)}`);
    count += 1;
  }
  if (!count) {
    out.push('\n## 起步\n- 双击节点改字，Tab 加子节点');
    count = 2;
  }
  const outline = `${out.join('\n')}\n`;
  return { outline, fence: `\n\`\`\`mind\n${outline}\`\`\`\n`, nodeCount: count + 1 };
}
