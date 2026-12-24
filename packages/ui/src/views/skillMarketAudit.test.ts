import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

describe('Skill 体检入口', () => {
  it('本地商城调用只读体检接口并显示检查项', () => {
    const store = read('../stores/skill.ts');
    const market = read('./skill-market/LocalSkillMarket.vue');
    expect(store).toContain("api.post<SkillAuditResult>('/skills/audit'");
    expect(market).toContain('@click="runAudit(s)"');
    expect(market).toContain('auditResult.checks');
    expect(market).toContain('不会执行 Skill、子文件或其中的命令');
  });
});
