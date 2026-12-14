/**
 * 脚本改盘观察的守门测试（2026-12-14）。
 *
 * 这套逻辑存在的唯一意义：让"模型跑脚本批量改文件"不再静默。它**不写库、不给回退**，
 * 所以测试重点在 ① 变化判定别误报/漏报 ② 报文必须把"没有基线、不可回退"说清楚
 * （否则用户/模型会以为能和 file_edit 一样点回退）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectChanges,
  formatChangeNote,
  observeScriptChanges,
  snapshotWorkspaceIndex,
} from '../src/services/cmd-change-observer.js';

let root = '';

function write(rel: string, content: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-cmd-observe-'));
  write('keep.txt', 'same\n');
  write('grow.txt', 'a\n');
  write('gone.txt', 'bye\n');
  write('node_modules/x/index.js', 'noise\n');
});

afterAll(() => {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
});

describe('snapshotWorkspaceIndex', () => {
  it('建立索引并跳过 node_modules', () => {
    const idx = snapshotWorkspaceIndex(root);
    expect(idx).not.toBeNull();
    expect(idx!.files.has('keep.txt')).toBe(true);
    expect([...idx!.files.keys()].some((k) => k.startsWith('node_modules/'))).toBe(false);
    expect(idx!.partial).toBe(false);
  });

  it('目录不存在 / 不是目录 → null（调用方据此跳过观察）', () => {
    expect(snapshotWorkspaceIndex(path.join(root, 'nope'))).toBeNull();
    expect(snapshotWorkspaceIndex(path.join(root, 'keep.txt'))).toBeNull();
    expect(snapshotWorkspaceIndex('')).toBeNull();
  });

  it('超时间预算 → partial=true（"没发现变化"不能当"没变化"用）', () => {
    // 第一次调用是起点时间，之后直接跳到 5s 后 —— 模拟"目录大到走不完"
    let calls = 0;
    const slowClock = () => {
      calls += 1;
      return calls === 1 ? 0 : 5000;
    };
    const idx = snapshotWorkspaceIndex(root, slowClock);
    expect(idx).not.toBeNull();
    expect(idx!.partial).toBe(true);
  });
});

describe('detectChanges', () => {
  it('识别新增 / 删除 / 修改，且不误报未变文件', () => {
    const before = snapshotWorkspaceIndex(root)!;
    write('grow.txt', 'a\nb\n');       // size 变
    write('brand-new.txt', 'hi\n');    // 新增
    fs.unlinkSync(path.join(root, 'gone.txt')); // 删除
    const after = snapshotWorkspaceIndex(root)!;

    const changes = detectChanges(before, after);
    const byRel = new Map(changes.map((c) => [c.rel, c.kind]));
    expect(byRel.get('grow.txt')).toBe('modified');
    expect(byRel.get('brand-new.txt')).toBe('added');
    expect(byRel.get('gone.txt')).toBe('removed');
    expect(byRel.has('keep.txt')).toBe(false);
  });

  it('任一侧缺失索引 → 空结果（不抛错）', () => {
    expect(detectChanges(null, snapshotWorkspaceIndex(root))).toEqual([]);
    expect(detectChanges(snapshotWorkspaceIndex(root), null)).toEqual([]);
  });
});

describe('formatChangeNote', () => {
  it('计数与逐行清单正确，并写明"不在应用/回退名单"', () => {
    const note = formatChangeNote([
      { rel: 'a.ts', kind: 'modified' },
      { rel: 'b.ts', kind: 'added' },
      { rel: 'c.ts', kind: 'removed' },
    ]);
    expect(note).toContain('修改了 3 个文件');
    expect(note).toContain('新增 1 / 删除 1 / 修改 1');
    expect(note).toContain('✎ a.ts');
    expect(note).toContain('+ b.ts');
    expect(note).toContain('- c.ts');
    expect(note).toContain('不在');
    expect(note).toContain('对比中心');
  });

  it('超过 20 条只列前 20 并给"另有 N 个"', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ rel: `f${i}.ts`, kind: 'modified' as const }));
    const note = formatChangeNote(many);
    expect(note).toContain('另有 5 个文件');
    expect(note).toContain('✎ f19.ts');
    expect(note).not.toContain('f20.ts');
  });

  it('空变化 → 空串（不要给模型发一段"什么都没变"）', () => {
    expect(formatChangeNote([])).toBe('');
  });

  it('partial 时明确提示可能不完整', () => {
    const note = formatChangeNote([{ rel: 'a.ts', kind: 'modified' }], { partial: true });
    expect(note).toContain('可能不完整');
  });
});

describe('observeScriptChanges（执行前后端到端）', () => {
  it('脚本改盘后给出清单；无变化时返回空串', () => {
    const before = snapshotWorkspaceIndex(root);
    expect(observeScriptChanges(before, root)).toBe('');

    fs.writeFileSync(path.join(root, 'keep.txt'), 'changed by script\n');
    const note = observeScriptChanges(before, root);
    expect(note).toContain('keep.txt');
    expect(note).toContain('修改了 1 个文件');
  });

  it('before 为 null → 空串（没有基线就什么都不说）', () => {
    expect(observeScriptChanges(null, root)).toBe('');
  });
});
