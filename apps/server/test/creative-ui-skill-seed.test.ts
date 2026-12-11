/**
 * antialgorithm / ui-state-coverage 两个内置 skill 种子守门测试（2026-12-11）。
 *
 * ★ 为什么要钉：
 *   新 Skill 最容易在两个地方劣化 —— ① 种子与 .claude/skills 真相源分叉；
 *   ② 正文被后续编辑降成泛泛的原则句，丢掉「说出默认答案」「五态」等硬步骤。
 *   这里钉的是 **agent 实际拿到的正文**，且同步校验 core/schema.ts 与 server/db.ts 两份。
 *
 * 同步脚本：node scripts/sync-two-skill-seeds.cjs [--check]
 * 手法与 novel-tuiwen-skill.test.ts 同口径：读源码文本，不 import（避免 core 的子路径别名问题）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // apps/server/test
const ROOT = path.resolve(HERE, '../../..');
const BT = String.fromCharCode(96);
const BS = String.fromCharCode(92);

function toLF(s: string): string { return s.split('\r\n').join('\n'); }
function sourceOf(dir: string): string {
  const md = toLF(readFileSync(path.join(ROOT, '.claude', 'skills', dir, 'SKILL.md'), 'utf8'));
  return md.replace(/^---\n[\s\S]*?\n---\n/, '');
}
function unescapedBacktickFrom(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] !== BT) continue;
    let n = 0;
    while (i - 1 - n >= 0 && s[i - 1 - n] === BS) n++;
    if (n % 2 === 0) return i;
  }
  return -1;
}
/** 从源码里解出某 skill 条目的 bodyMd/body 模板字面量内容 */
function seedBody(file: string, id: string, key: 'bodyMd' | 'body'): string {
  const src = readFileSync(path.join(ROOT, file), 'utf8');
  const ei = src.indexOf(`id: '${id}'`);
  if (ei < 0) throw new Error(`${file} 找不到 ${id}`);
  const k = src.indexOf(`${key}: ` + BT, ei);
  if (k < 0) throw new Error(`${file}/${id} 找不到 ${key}`);
  const start = k + (`${key}: ` + BT).length;
  const end = unescapedBacktickFrom(src, start);
  if (end < start) throw new Error(`${file}/${id} 模板闭引号定位失败`);
  return Function('return ' + BT + src.slice(start, end) + BT)();
}
const BODIES = (id: string, key: 'bodyMd' | 'body') => ({
  core: seedBody('packages/core/src/db/schema.ts', id, 'bodyMd'),
  server: seedBody('apps/server/src/db.ts', id, key),
});

describe('反套路创意 skill 种子', () => {
  const id = 'skill_antialgorithm';
  const bodies = BODIES(id, 'body');

  it('core/schema.ts 与 server/db.ts 两份种子正文一致', () => {
    expect(bodies.core).toBe(bodies.server);
  });

  it('★ 两份正文均与 .claude/skills 真相源逐字一致', () => {
    const source = sourceOf('antialgorithm');
    expect(bodies.core).toBe(source);
    expect(bodies.server).toBe(source);
  });

  it('★★ 三条硬约束在正文：项目理由 / 不换反义词 / 奇怪有解释', () => {
    for (const [name, body] of Object.entries(bodies)) {
      expect(body, name).toContain('理由来自项目本身');
      expect(body, name).toContain('不做反义词替换');
      expect(body, name).toContain('奇怪必须有解释');
      expect(body, name).toContain('只能属于这里');
    }
  });

  it('★★ 核心铁律：先说出默认答案 X，再离开它', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('先对自己说出那个最显然的默认答案');
      expect(body).toContain('否则不要用 X');
    }
  });

  it('逃逸清单存在（防止反套路变成新套路）', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('逃逸清单');
      expect(body).toContain('奶油色背景');
    }
  });

  it('★ 不接外部脚本：正文明确声明不执行 Python 脚本与 SVG 工具链', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('不执行任何外部 Python 脚本');
      expect(body).toContain('不依赖 SVG 渲染工具链');
    }
  });
});

describe('界面五态覆盖 skill 种子', () => {
  const id = 'skill_ui_state_coverage';
  const bodies = BODIES(id, 'body');

  it('core/schema.ts 与 server/db.ts 两份种子正文一致', () => {
    expect(bodies.core).toBe(bodies.server);
  });

  it('★ 两份正文均与 .claude/skills 真相源逐字一致', () => {
    const source = sourceOf('ui-state-coverage');
    expect(bodies.core).toBe(source);
    expect(bodies.server).toBe(source);
  });

  it('★★ 五态逐项在正文', () => {
    for (const body of Object.values(bodies)) {
      for (const state of ['Loading', 'Empty', 'Error', 'Populated', 'Edge']) {
        expect(body).toContain(state);
      }
      expect(body).toContain('五态清单');
    }
  });

  it('★★ Empty 区分「从来没有」与「筛选无结果」，Error 保留用户输入', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('区分"从来没有"与"筛选无结果"');
      expect(body).toContain('保留用户输入');
    }
  });

  it('★ 复用 EmptyState.vue，不另造空态组件', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('EmptyState.vue');
      expect(body).toContain('不要另造空态组件');
    }
  });

  it('★ 不引入 Figma/Paper/pen.dev、不新增用户侧提示', () => {
    for (const body of Object.values(bodies)) {
      expect(body).toContain('不引入 Figma / Paper / pen.dev');
      expect(body).toContain('不加用户侧提示');
      expect(body).not.toContain('npx skills add');
    }
  });
});
