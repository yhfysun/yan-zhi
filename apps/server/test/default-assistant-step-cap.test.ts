/**
 * 默认智能体步数残留守门（2026-12-31，用户实报「任务还在 500 步被砍，丢代码了？」）。
 *
 * 事实链（库内实据）：
 *   · 2026-12-31 DEFAULT_MAX_REACT_STEPS 已 1000 → 0（0 = 不限步数，见 long-task-continuation.test.ts）；
 *   · 但 a_default_assistant 的 seed 条目历史上**不带 force_sync、不带 config_json**，
 *     upsertAgentDefs 对非 force_sync 行只「补空不覆盖」→ 旧库 config_json 里的
 *     maxReActSteps=500 永远洗不掉，用户看到的就是「源码改了、任务还在 500 步被砍」。
 *
 * 守门契约：
 *   ① seed 条目显式带 config_json { maxReActSteps: 0 }（新库直出「不限」）；
 *   ② upsertAgentDefs 之后必须有残留清洗块：对仍等于旧种子值 500 的行摘掉 maxReActSteps
 *     （其余 config 字段保留；用户手动改过的值不误伤）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = readFileSync(resolve(__dirname, '../src/db.ts'), 'utf8');

describe('a_default_assistant 步数残留（旧库 500 洗不掉 → 任务被砍）', () => {
  it('★ seed 条目显式 config_json maxReActSteps=0（新库直出不限步数）', () => {
    const i = SRC.indexOf("id: 'a_default_assistant'");
    expect(i, '★ 找不到 a_default_assistant seed 条目').toBeGreaterThan(-1);
    // 条目体到下一个 seed id 为止
    const body = SRC.slice(i, SRC.indexOf("id: 'a_builtin_page_agent'"));
    expect(body, '★ a_default_assistant seed 缺 config_json（旧库 500 残留的根源之一）').toMatch(/config_json:\s*JSON\.stringify\(\{\s*maxReActSteps:\s*0\s*\}\)/);
  });

  it('★★★ upsertAgentDefs 之后必须有 500 残留清洗（只摘旧值，不碰用户改过的值）', () => {
    const anchor = SRC.indexOf('upsertAgentDefs(seedAgents);');
    expect(anchor, '★ 找不到 upsertAgentDefs(seedAgents) 调用点').toBeGreaterThan(-1);
    const after = SRC.slice(anchor, anchor + 2200);
    expect(after, '★ 缺 a_default_assistant 残留清洗块').toMatch(/maxReActSteps\s*===\s*500/);
    expect(after, '★ 清洗块必须只删 maxReActSteps，保留其余 config 字段').toMatch(/delete\s+legacyCfg\.maxReActSteps/);
    // 不许无脑清空整份 config_json（会把用户手动调过的其他配置一起冲掉）
    expect(after, '★ 清洗块必须写回剩余字段（空对象才落 null）').toMatch(/JSON\.stringify\(legacyCfg\)/);
  });
});
