/**
 * 对比中心计算核心的守门测试（2026-12-14）。
 *
 * 覆盖三件最容易悄悄坏掉的事：
 *  1. 目录对照的**状态判定**（新增/删除/修改/相同）与忽略规则语义
 *  2. 遍历口径（跳过 node_modules、附加 glob、上限截断）—— 与资源管理器同一份忽略表
 *  3. hunk 合并的**字节保真**：全选必须逐字节等于 incoming（行尾/末尾换行不能被动过）
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  compareDirs,
  compareFiles,
  mergeByHunks,
  normalizeForCompare,
  readBaseline,
  readTextSideLoose,
} from '../src/services/diff-compare.js';
import { walkFiles, resolveInside } from '../src/services/workspace-tree.js';

let root = '';

function write(rel: string, content: string | Buffer): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-diff-'));
  write('a/same.txt', 'hello\nworld\n');
  write('b/same.txt', 'hello\nworld\n');
  write('a/changed.txt', 'line1\nline2\nline3\n');
  write('b/changed.txt', 'line1\nline2 changed\nline3\n');
  write('a/only-a.txt', 'only a\n');
  write('b/only-b.txt', 'only b\n');
  write('a/ws.txt', 'a  b\nc\n');
  write('b/ws.txt', 'a b\nc\n');
  write('a/node_modules/pkg/index.js', 'ignored\n');
  write('b/node_modules/pkg/index.js', 'ignored2\n');
  write('a/skip.log', 'x\n');
  write('b/skip.log', 'y\n');
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
});

describe('normalizeForCompare', () => {
  it('忽略空白：折叠连续空格并去行尾空白', () => {
    expect(normalizeForCompare('a  b\nc  \n', { ignoreWhitespace: true })).toBe('a b\nc\n');
  });
  it('忽略换行：CRLF 与 LF 等价', () => {
    expect(normalizeForCompare('a\r\nb', { ignoreEol: true })).toBe('a\nb');
  });
  it('忽略大小写', () => {
    expect(normalizeForCompare('AbC', { ignoreCase: true })).toBe('abc');
  });
  it('无选项时原样返回（不做隐式归一）', () => {
    expect(normalizeForCompare('a  b\r\n')).toBe('a  b\r\n');
  });
});

describe('walkFiles / resolveInside', () => {
  it('跳过 TREE_IGNORED 目录（node_modules）', () => {
    const r = walkFiles(path.join(root, 'a'));
    expect([...r.files.keys()].some((k) => k.startsWith('node_modules/'))).toBe(false);
    expect(r.files.has('same.txt')).toBe(true);
  });

  it('附加 glob 生效（*.log）', () => {
    const r = walkFiles(path.join(root, 'a'), { ignorePatterns: ['*.log'] });
    expect(r.files.has('skip.log')).toBe(false);
  });

  it('超条目上限置 truncated 而不是静默截断', () => {
    const r = walkFiles(path.join(root, 'a'), { maxEntries: 1 });
    expect(r.files.size).toBeLessThanOrEqual(1);
    expect(r.truncated).toBe(true);
  });

  it('相对路径拒绝穿越', () => {
    expect(resolveInside(root, '../etc/passwd')).toBeNull();
    expect(resolveInside(root, 'a/same.txt')).toBe(path.join(root, 'a', 'same.txt'));
  });
});

describe('compareDirs', () => {
  it('四态齐全且计数正确', () => {
    const r = compareDirs(path.join(root, 'a'), path.join(root, 'b'));
    const byRel = new Map(r.entries.map((e) => [e.rel, e.status]));
    expect(byRel.get('same.txt')).toBe('unchanged');
    expect(byRel.get('changed.txt')).toBe('modified');
    expect(byRel.get('only-a.txt')).toBe('removed');
    expect(byRel.get('only-b.txt')).toBe('added');
    // a/b 各有 same.txt(同) / changed.txt(异) / ws.txt(异) / skip.log(异)，外加各一个独有文件
    expect(r.summary).toMatchObject({ added: 1, removed: 1, modified: 3, unchanged: 1, total: 6 });
  });

  it('默认不把 node_modules 算进来', () => {
    const r = compareDirs(path.join(root, 'a'), path.join(root, 'b'));
    expect(r.entries.some((e) => e.rel.startsWith('node_modules/'))).toBe(false);
  });

  it('忽略空白后 ws.txt 变 unchanged', () => {
    const strict = compareDirs(path.join(root, 'a'), path.join(root, 'b'));
    expect(strict.entries.find((e) => e.rel === 'ws.txt')?.status).toBe('modified');
    const loose = compareDirs(path.join(root, 'a'), path.join(root, 'b'), { ignoreWhitespace: true });
    expect(loose.entries.find((e) => e.rel === 'ws.txt')?.status).toBe('unchanged');
  });

  it('ignorePatterns 让 skip.log 整体消失', () => {
    const r = compareDirs(path.join(root, 'a'), path.join(root, 'b'), { ignorePatterns: ['*.log'] });
    expect(r.entries.some((e) => e.rel === 'skip.log')).toBe(false);
  });

  it('includeUnchanged=false 只留差异', () => {
    const r = compareDirs(path.join(root, 'a'), path.join(root, 'b'), { includeUnchanged: false });
    expect(r.entries.every((e) => e.status !== 'unchanged')).toBe(true);
  });
});

describe('compareFiles', () => {
  it('返回两侧正文与行级统计', () => {
    const r = compareFiles(path.join(root, 'a', 'changed.txt'), path.join(root, 'b', 'changed.txt'));
    expect(r.binary).toBe(false);
    expect(r.a.text).toContain('line2');
    expect(r.b.text).toContain('line2 changed');
    expect(r.stat.truncated).toBe(false);
  });

  it('不存在的一侧返回 exists=false（新增/删除文件仍可对比）', () => {
    const r = compareFiles(path.join(root, 'a', 'only-a.txt'), path.join(root, 'b', 'only-a.txt'));
    expect(r.a.exists).toBe(true);
    expect(r.b.exists).toBe(false);
    expect(r.b.text).toBe('');
  });

  it('二进制文件不返回正文', () => {
    const p = path.join(root, 'a', 'bin.dat');
    fs.writeFileSync(p, Buffer.from([0x00, 0x01, 0x02, 0x00, 0xff]));
    const r = compareFiles(p, p);
    expect(r.binary).toBe(true);
    expect(r.a.text).toBe('');
  });
});

describe('mergeByHunks（字节保真）', () => {
  const base = 'l1\r\nl2\r\nl3\r\nl4\r\n';      // CRLF 基底
  const incoming = 'l1\r\nL2\r\nl3\r\nl4 changed\r\n';

  it('全选两处 → 逐字节等于 incoming', () => {
    const merged = mergeByHunks(base, incoming, [{ newStart: 1, newEnd: 2 }, { newStart: 3, newEnd: 4 }]);
    expect(merged).toBe(incoming);
  });

  it('相邻改动合成同一个 hunk（上下文 3 行内）→ 选一处即整块生效', () => {
    const merged = mergeByHunks(base, incoming, [{ newStart: 1, newEnd: 2 }]);
    expect(merged).toBe(incoming);
  });

  it('相隔够远时是两个 hunk：只选第一处 → 第二处回退为 base，行尾仍是 CRLF', () => {
    const farBase = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12'].join('\r\n') + '\r\n';
    const farIncoming = ['l1', 'L2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10', 'L11', 'l12'].join('\r\n') + '\r\n';
    const all = mergeByHunks(farBase, farIncoming, [{ newStart: 1, newEnd: 12 }]);
    expect(all).toBe(farIncoming);
    const first = mergeByHunks(farBase, farIncoming, [{ newStart: 1, newEnd: 2 }]);
    expect(first).toContain('L2');
    expect(first).toContain('l11');
    expect(first).not.toContain('L11');
    expect(first).toContain('\r\n');
  });

  it('只选第二处 → 第一处回退为 base', () => {
    const farBase = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12'].join('\n') + '\n';
    const farIncoming = ['l1', 'L2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10', 'L11', 'l12'].join('\n') + '\n';
    const merged = mergeByHunks(farBase, farIncoming, [{ newStart: 11, newEnd: 12 }]);
    expect(merged).toContain('l2');
    expect(merged).not.toContain('L2');
    expect(merged).toContain('L11');
  });

  it('空选择 / 不匹配区间 → null（调用方报错，不能静默写空）', () => {
    expect(mergeByHunks(base, incoming, [])).toBeNull();
    expect(mergeByHunks(base, incoming, [{ newStart: 900, newEnd: 901 }])).toBeNull();
  });

  it('无差异时也返回 null（没有可接受的内容）', () => {
    expect(mergeByHunks(base, base, [{ newStart: 1, newEnd: 1 }])).toBeNull();
  });
});

describe('readBaseline', () => {
  it('读到当前文本；不存在返回 null', () => {
    expect(readBaseline(path.join(root, 'a', 'same.txt'))).toContain('hello');
    expect(readBaseline(path.join(root, 'a', 'nope.txt'))).toBeNull();
  });

  it('readTextSideLoose 对目录/不存在都返回 exists=false', () => {
    expect(readTextSideLoose(path.join(root, 'a')).exists).toBe(false);
    expect(readTextSideLoose(path.join(root, 'a', 'ghost')).exists).toBe(false);
  });
});

/**
 * 纯删除块的**老坐标**兼容（2026-12-14）。
 *
 * 背景：纯删除的 hunk 在 B 侧没有任何对应字符，前端拿不到可点的 B 侧区间，只能
 * "按上下文猜行号"再塞进 newStart/newEnd —— 猜错就 400（用户看到"所选 hunk 与差异不匹配"）。
 * 所以 mergeByHunks 必须同时接受 {newStart,newEnd} 与 {oldStart,oldEnd}。
 */
describe('mergeByHunks（纯删除块 · old 坐标）', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i + 1}`);
  /** 删除末尾 3 行：B 侧只剩 7 行，new 区间覆盖不到第 8~10 行 */
  const tailBefore = lines(10).join('\n') + '\n';
  const tailAfter = lines(7).join('\n') + '\n';

  it('只给 old 区间 {oldStart,oldEnd} 也能命中纯删除块', () => {
    expect(mergeByHunks(tailBefore, tailAfter, [{ oldStart: 8, oldEnd: 10 }])).toBe(tailAfter);
  });

  it('旧式调用：把老行号塞进 newStart/newEnd 也能命中（兼容兜底，此前必然 400）', () => {
    expect(mergeByHunks(tailBefore, tailAfter, [{ newStart: 8, newEnd: 10 }])).toBe(tailAfter);
  });

  it('old 区间完全越界 → null（仍然不能静默写空）', () => {
    expect(mergeByHunks(tailBefore, tailAfter, [{ oldStart: 900, oldEnd: 901 }])).toBeNull();
    expect(mergeByHunks(tailBefore, tailAfter, [{ oldStart: 5 }])).toBeNull();
  });

  it('多 hunk 场景：只按 old 区间选删除块 → 另一处的修改回退为基底', () => {
    const before20 = lines(20).join('\n') + '\n';
    const after20 = ['l1', 'l2', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13', 'l14', 'NEW15', 'l16', 'l17', 'l18', 'l19', 'l20'].join('\n') + '\n';
    // 删除的是老文件第 3~5 行（A 侧老坐标，B 侧此刻是 l6）
    const merged = mergeByHunks(before20, after20, [{ oldStart: 3, oldEnd: 5 }])!;
    expect(merged).not.toContain('l3');
    expect(merged).not.toContain('l4');
    expect(merged).toContain('l15'); // 另一处改动（l15→NEW15）没被选中，保持基底
    expect(merged).not.toContain('NEW15');
  });

  it('useOldCoords=true：两套坐标都给时只按老坐标匹配（不误选 new 区间命中的另一块）', () => {
    const before20 = lines(20).join('\n') + '\n';
    const after20 = ['l1', 'l2', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13', 'l14', 'NEW15', 'l16', 'l17', 'l18', 'l19', 'l20'].join('\n') + '\n';
    // new 区间 12~13 落在第二块里，old 区间 3~5 落在删除块里
    const oldOnly = mergeByHunks(before20, after20, [
      { newStart: 12, newEnd: 13, oldStart: 3, oldEnd: 5, useOldCoords: true },
    ])!;
    expect(oldOnly).not.toContain('l3');
    expect(oldOnly).not.toContain('NEW15');

    // 同一个区间不带 useOldCoords → 两套坐标都算，两块都命中
    const both = mergeByHunks(before20, after20, [{ newStart: 12, newEnd: 13, oldStart: 3, oldEnd: 5 }])!;
    expect(both).not.toContain('l3');
    expect(both).toContain('NEW15');
  });

  it('new 坐标的历史行为不变：只选第二块 → 删除块保持基底', () => {
    const before20 = lines(20).join('\n') + '\n';
    const after20 = ['l1', 'l2', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12', 'l13', 'l14', 'NEW15', 'l16', 'l17', 'l18', 'l19', 'l20'].join('\n') + '\n';
    const merged = mergeByHunks(before20, after20, [{ newStart: 12, newEnd: 13 }])!;
    expect(merged).toContain('l3'); // 删除未被选中
    expect(merged).toContain('NEW15');
  });
});
