/**
 * 智造设计 · 零件「提案 → 接受」契约守门。
 *
 * ★ 为什么用源码断言而不是跑 DB：apps/server 的 db.ts 一 import 就会开 SQLite 并跑全套 seed，
 *   本机必须跑在 Electron 下（builtin-learning-agents.ts 的文件头已说明同一理由）。
 *   这里要钉的是**契约**（谁能不能写 revision），不是 SQL 语法。
 *
 * 核心契约（沿用 design-studio 既有铁律）：
 *   ① propose 只读 —— 算变更前后 + 受影响稳定对象 ID + 约束与检查结果，不写 revision；
 *   ② accept 必须用户明确确认（confirmed=true），否则拒绝；
 *   ③ accept 在事务里做「校验基准 revision + 标记 accepted + 写新 revision」；
 *   ④ 产物只表达几何事实，不含公差/工艺/结构复核。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FLANGE_PLATE,
  buildDesignPart,
  diffDesignPartModels,
  summarizeDesignPartDiff,
  ygeo,
} from '@yan-zhi/shared';

const REPO = path.resolve(__dirname, '../../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO, rel), 'utf-8');
}

const ROUTE = read('apps/server/src/routes/design-part.ts');
const STORE = read('apps/server/src/services/design-part-store.ts');
const SEED = read('apps/server/src/plugins/design-studio/seed.ts');

/** 取某个路由处理器的函数体（从 router.post('/name' 到下一个 router. 开头） */
function handlerBody(source: string, route: string): string {
  const start = source.indexOf(`router.post('${route}'`);
  expect(start, `找不到路由 ${route}`).toBeGreaterThan(-1);
  const next = source.indexOf('\nrouter.', start + 1);
  return source.slice(start, next < 0 ? source.length : next);
}

describe('零件路由：propose 只读', () => {
  const body = handlerBody(ROUTE, '/propose');

  it('propose 不写 design_part（只写提案表）', () => {
    expect(body).toContain('createDesignPartProposal');
    expect(body).not.toContain('createDesignPartRevision');
    expect(body).not.toContain('acceptDesignPartProposal');
    expect(body).not.toMatch(/INSERT INTO design_part\b/);
  });

  it('propose 返回变更前后、受影响稳定对象 ID、约束与检查结果', () => {
    expect(body).toContain('diffDesignPartModels');
    expect(body).toContain('summarizeDesignPartDiff');
    expect(body).toContain('facts');
    expect(body).toContain('baseRevision');
  });

  it('propose 的脚本用严格模式执行（约束不满足就拒绝，不产出半成品）', () => {
    expect(body).toContain("strict: true");
  });

  it('propose 的响应带 geometryOnly 标记', () => {
    expect(body).toContain('geometryOnly: true');
  });
});

describe('零件路由：accept 需要用户明确确认', () => {
  const body = handlerBody(ROUTE, '/accept');

  it('confirmed 不为 true 时拒绝', () => {
    expect(body).toContain("body.confirmed !== true");
    expect(body).toContain('需要用户明确确认');
  });

  it('只有 accept 会写 revision', () => {
    expect(body).toContain('acceptDesignPartProposal');
    expect(body).not.toContain('createDesignPartProposal');
  });
});

describe('零件存储：提案与 revision 分离', () => {
  it('两张表分别存提案与已接受的 revision', () => {
    expect(STORE).toContain('CREATE TABLE IF NOT EXISTS design_part (');
    expect(STORE).toContain('CREATE TABLE IF NOT EXISTS design_part_proposal (');
  });

  it('接受在事务里做三件事（基准校验 + 标记 accepted + 写新 revision）', () => {
    const start = STORE.indexOf('export function acceptDesignPartProposal');
    expect(start).toBeGreaterThan(-1);
    const body = STORE.slice(start);
    expect(body).toContain('db.transaction');
    expect(body).toContain("SET status = 'accepted'");
    expect(body).toContain('INSERT INTO design_part');
    expect(body).toContain('基准 revision 已变');
  });

  it('提案不能重复接受', () => {
    expect(STORE).toContain('不能重复接受');
  });

  it('createDesignPartRevision 只用于首次落库，已有零件必须走 propose', () => {
    expect(STORE).toContain('变更请走 propose → accept');
  });
});

describe('场景提示词', () => {
  it('写明 propose 不写 revision、accept 需要 confirmed', () => {
    expect(SEED).toContain('/api/design/part/propose');
    expect(SEED).toContain('不写 revision');
    expect(SEED).toContain('confirmed=true');
  });

  it('写明内核不做通用 CSG 与 B-Rep/STEP', () => {
    expect(SEED).toContain('不做通用 CSG 布尔');
    expect(SEED).toContain('不做 B-Rep 与 STEP');
  });

  it('仍然保留「不得称为可施工/可制造」的铁律', () => {
    expect(SEED).toContain('不得把程序化网格、演示图纸或估算数据称为可施工、可制造或已通过结构复核');
  });
});

describe('提案内容本身（纯函数，不需要 DB）', () => {
  const before = buildDesignPart(FLANGE_PLATE).model;

  it('变更提案带受影响稳定对象 ID 与体积变化', () => {
    const after = ygeo.runPipe(
      FLANGE_PLATE.script.replace('box(200, 200, 20)', 'box(200, 200, 24)'),
    ).model;
    const diff = diffDesignPartModels(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.changes.map((c) => c.partId)).toContain('flange');
    const lines = summarizeDesignPartDiff(diff).join('\n');
    expect(lines).toContain('对象 flange');
    expect(lines).toContain('体积');
  });

  it('提案摘要写明几何事实口径', () => {
    const lines = summarizeDesignPartDiff(diffDesignPartModels(before, before)).join('\n');
    expect(lines).toContain('不含公差、工艺与结构复核');
  });
});
