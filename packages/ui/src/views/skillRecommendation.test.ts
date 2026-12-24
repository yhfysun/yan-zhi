import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

describe('Skill 任务处方入口', () => {
  it('商城按任务描述请求推荐，展示原因且不自动安装或挂载', () => {
    const store = read('../stores/skill.ts');
    const market = read('./skill-market/LocalSkillMarket.vue');
    expect(store).toContain("api.post<{ matches?:");
    expect(store).toContain("'/skills/recommend'");
    expect(market).toContain('按任务选 Skill');
    expect(market).toContain('不会自动安装或挂载');
    expect(market).toContain('item.reasons');
  });
});
