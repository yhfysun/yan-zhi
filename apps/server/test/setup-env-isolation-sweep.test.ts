/**
 * 测试临时目录清扫（sweepStaleTestTmp）—— 单测。
 *
 * 背景（2026-12-31 真实故障）：C 盘爆满，%TEMP% 下堆了 9589 个
 * yz-test-data-* 目录（每个 ~8MB），合计 ~70GB。根源是测试进程被强杀后
 * afterAll 的 rmSync 没执行，临时库永久残留。
 *
 * 修复：setup-env-isolation 在每次 vitest 进程启动时清扫「30 分钟前」的
 * 陈旧 yz-test-data-* 目录。这里钉死行为：
 *   - 陈旧的 yz-test-data-* 被清掉
 *   - 新鲜的 yz-test-data-* 不动（可能正被并发测试使用）
 *   - 非 yz-test-data- 前缀不动（其它 yz-* 夹具不受影响）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sweepStaleTestTmp } from './setup-env-isolation';

describe('sweepStaleTestTmp', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-test-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const mkdir = (name: string): string => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  const age = (dir: string, ms: number): void => {
    const t = new Date(Date.now() - ms);
    fs.utimesSync(dir, t, t);
  };

  it('清掉陈旧的 yz-test-data-* 目录', () => {
    const dir = mkdir('yz-test-data-OLD001');
    age(dir, 60 * 60 * 1000); // 1 小时前

    const removed = sweepStaleTestTmp(root);

    expect(removed).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('保留新鲜的 yz-test-data-* 目录（可能正被并发测试使用）', () => {
    const dir = mkdir('yz-test-data-FRESH1');

    const removed = sweepStaleTestTmp(root);

    expect(removed).toBe(0);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it('保留非 yz-test-data- 前缀的目录（其它测试夹具不受影响）', () => {
    const keep = mkdir('yz-clip-e2e-abc');
    age(keep, 2 * 60 * 60 * 1000); // 2 小时前也不动

    const removed = sweepStaleTestTmp(root);

    expect(removed).toBe(0);
    expect(fs.existsSync(keep)).toBe(true);
  });

  it('混合场景：旧的清、新的留、非匹配的留', () => {
    const oldDir = mkdir('yz-test-data-OLD002');
    const freshDir = mkdir('yz-test-data-FRESH2');
    const otherDir = mkdir('yz-artifact-xyz');
    age(oldDir, 60 * 60 * 1000);
    age(otherDir, 60 * 60 * 1000);

    const removed = sweepStaleTestTmp(root);

    expect(removed).toBe(1);
    expect(fs.existsSync(oldDir)).toBe(false);
    expect(fs.existsSync(freshDir)).toBe(true);
    expect(fs.existsSync(otherDir)).toBe(true);
  });

  it('root 不存在 / 不可读时安全返回 0', () => {
    const removed = sweepStaleTestTmp(path.join(root, 'does-not-exist'));
    expect(removed).toBe(0);
  });
});
