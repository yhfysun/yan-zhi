export interface WorkcellDiffLine {
  kind: 'add' | 'del' | 'context' | 'meta';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface WorkcellDiffHunk {
  id: string;
  header: string;
  oldStart: number;
  newStart: number;
  lines: WorkcellDiffLine[];
}

export interface WorkcellDiffFile {
  path: string;
  oldPath: string | null;
  newPath: string | null;
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'binary';
  additions: number;
  deletions: number;
  hunks: WorkcellDiffHunk[];
}

function cleanGitPath(raw: string): string {
  let value = raw.trim().replace(/^"(.*)"$/, '$1');
  if (value === '/dev/null') return '';
  value = value.replace(/^[ab]\//, '');
  return value;
}

export function parseUnifiedDiff(raw: string): WorkcellDiffFile[] {
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  const files: WorkcellDiffFile[] = [];
  let file: WorkcellDiffFile | null = null;
  let hunk: WorkcellDiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  const ensureFile = (): WorkcellDiffFile => {
    if (file) return file;
    file = {
      path: '(未知文件)',
      oldPath: null,
      newPath: null,
      status: 'modified',
      additions: 0,
      deletions: 0,
      hunks: [],
    };
    files.push(file);
    return file;
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      file = null;
      hunk = null;
      continue;
    }
    if (line.startsWith('new file mode ')) {
      ensureFile().status = 'added';
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      ensureFile().status = 'deleted';
      continue;
    }
    if (line.startsWith('rename from ')) {
      const target = ensureFile();
      target.status = 'renamed';
      target.oldPath = cleanGitPath(line.slice('rename from '.length));
      continue;
    }
    if (line.startsWith('rename to ')) {
      const target = ensureFile();
      target.status = 'renamed';
      target.newPath = cleanGitPath(line.slice('rename to '.length));
      target.path = target.newPath || target.path;
      continue;
    }
    if (line.startsWith('Binary files ')) {
      const target = ensureFile();
      target.status = 'binary';
      continue;
    }
    if (line.startsWith('--- ')) {
      const target = ensureFile();
      target.oldPath = cleanGitPath(line.slice(4));
      continue;
    }
    if (line.startsWith('+++ ')) {
      const target = ensureFile();
      target.newPath = cleanGitPath(line.slice(4));
      target.path = target.newPath || target.oldPath || target.path;
      continue;
    }
    if (line.startsWith('@@ ')) {
      const target = ensureFile();
      const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      const oldStart = Number(match?.[1]) || 0;
      const newStart = Number(match?.[2]) || 0;
      oldLine = oldStart;
      newLine = newStart;
      hunk = {
        id: `${target.path}:${oldStart}:${newStart}:${target.hunks.length}`,
        header: line,
        oldStart,
        newStart,
        lines: [],
      };
      target.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const currentFile = ensureFile();
    if (line.startsWith('\\ No newline at end of file')) {
      hunk.lines.push({ kind: 'meta', oldLine: null, newLine: null, content: line });
      continue;
    }
    if (line.startsWith('+')) {
      hunk.lines.push({ kind: 'add', oldLine: null, newLine: newLine++, content: line.slice(1) });
      currentFile.additions += 1;
      continue;
    }
    if (line.startsWith('-')) {
      hunk.lines.push({ kind: 'del', oldLine: oldLine++, newLine: null, content: line.slice(1) });
      currentFile.deletions += 1;
      continue;
    }
    if (line.startsWith(' ')) {
      hunk.lines.push({
        kind: 'context',
        oldLine: oldLine++,
        newLine: newLine++,
        content: line.slice(1),
      });
    }
  }
  return files.filter((item) => item.hunks.length > 0 || item.status === 'binary' || item.status === 'renamed');
}

export function lineContentForSide(
  line: WorkcellDiffLine,
  side: 'old' | 'new',
): { number: number; content: string } | null {
  if (side === 'old') {
    if (line.oldLine == null || line.kind === 'add') return null;
    return { number: line.oldLine, content: line.content };
  }
  if (line.newLine == null || line.kind === 'del') return null;
  return { number: line.newLine, content: line.content };
}

export function anchorContextForRange(
  hunk: WorkcellDiffHunk,
  side: 'old' | 'new',
  startLine: number,
  endLine: number,
): string {
  return hunk.lines
    .map((line) => lineContentForSide(line, side))
    .filter((item): item is { number: number; content: string } =>
      !!item && item.number >= startLine && item.number <= endLine)
    .map((item) => item.content)
    .join('\n')
    .slice(0, 12_000);
}

export function diffAnchorIsCurrent(
  files: WorkcellDiffFile[],
  anchor: {
    filePath: string;
    side: 'old' | 'new';
    startLine: number;
    endLine: number;
    anchorContext?: string | null;
  },
): boolean {
  const file = files.find((item) => item.path === anchor.filePath);
  if (!file) return false;
  const candidateLines = file.hunks.flatMap((hunk) =>
    hunk.lines
      .map((line) => lineContentForSide(line, anchor.side))
      .filter((item): item is { number: number; content: string } =>
        !!item && item.number >= anchor.startLine && item.number <= anchor.endLine),
  );
  if (!candidateLines.length) return false;
  const expected = String(anchor.anchorContext || '').trim();
  if (!expected) return true;
  const actual = candidateLines.map((item) => item.content).join('\n').trim();
  return actual === expected || actual.includes(expected) || expected.includes(actual);
}
