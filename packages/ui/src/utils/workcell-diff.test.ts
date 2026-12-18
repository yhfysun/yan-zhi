import { describe, expect, it } from 'vitest';
import {
  anchorContextForRange,
  diffAnchorIsCurrent,
  parseUnifiedDiff,
} from './workcell-diff';

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,4 @@ export function a() {
 const one = 1;
-const two = 2;
+const two = 3;
+const three = 3;
 return one + two;
`;

describe('workcell diff parser', () => {
  it('解析文件、行号、增删与锚点上下文', () => {
    const files = parseUnifiedDiff(DIFF);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      path: 'src/a.ts',
      additions: 2,
      deletions: 1,
    });
    expect(files[0].hunks[0].lines.map((line) => [line.kind, line.oldLine, line.newLine])).toEqual([
      ['context', 10, 10],
      ['del', 11, null],
      ['add', null, 11],
      ['add', null, 12],
      ['context', 12, 13],
    ]);
    expect(anchorContextForRange(files[0].hunks[0], 'new', 11, 12))
      .toBe('const two = 3;\nconst three = 3;');
  });

  it('批注所处代码变化后判定锚点失效', () => {
    const files = parseUnifiedDiff(DIFF);
    expect(diffAnchorIsCurrent(files, {
      filePath: 'src/a.ts',
      side: 'new',
      startLine: 11,
      endLine: 11,
      anchorContext: 'const two = 3;',
    })).toBe(true);
    expect(diffAnchorIsCurrent(files, {
      filePath: 'src/a.ts',
      side: 'new',
      startLine: 11,
      endLine: 11,
      anchorContext: 'const two = 999;',
    })).toBe(false);
  });
});
