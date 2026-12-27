// GitHub 邪修 AI 融入方案（2026-12-26）新增技能种子守门。
// 守：id 稳定且并入 builtinSkillDefaults；中文索引层齐全；正文 ≤ 运行时注入截断上限（2000）；
// 正文只引用言智真实存在的机制/技能名（成本优先路由 routing=cost 已随本轮落地）。
import { describe, it, expect } from 'vitest';
import { builtinSkillDefaults } from '../src/db';
import { PROJECT_SKILL_BODY_MAX_CHARS, truncateSkillBody } from '../src/services/project-skills';
import { CONTRACTOR_COST_SKILL_SEEDS } from '../src/skills/contractor-cost-skills';

const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));

describe('邪修AI融入 · 包工头分级分包技能', () => {
  it('共 1 条，id 唯一且已并入 builtinSkillDefaults（否则不入库＝不生效）', () => {
    expect(CONTRACTOR_COST_SKILL_SEEDS.length).toBe(1);
    for (const s of CONTRACTOR_COST_SKILL_SEEDS) {
      expect(byId.has(s.id), `未并入: ${s.id}`).toBe(true);
    }
  });

  it('中文索引层齐全（名/述/触发词）', () => {
    for (const s of CONTRACTOR_COST_SKILL_SEEDS) {
      expect(/[一-龥]/.test(s.name), s.id).toBe(true);
      expect(s.description.length > 20 && /[一-龥]/.test(s.description), s.id).toBe(true);
      expect(s.triggers.length >= 6, `${s.id} 触发词偏少`).toBe(true);
    }
  });

  it('★ 正文不超运行时注入截断上限，红线不会被静默砍尾', () => {
    for (const s of CONTRACTOR_COST_SKILL_SEEDS) {
      expect(
        truncateSkillBody(s.body, PROJECT_SKILL_BODY_MAX_CHARS),
        `${s.id} 正文超过 ${PROJECT_SKILL_BODY_MAX_CHARS} 会被截断（实际 ${s.body.trim().length}）`,
      ).toBe(s.body);
    }
  });

  it('正文只引用言智真实存在的机制与技能名（不写空指针）', () => {
    const s = CONTRACTOR_COST_SKILL_SEEDS.find((x) => x.id === 'skill_contractor_split')!;
    // 成本优先路由本轮已落地（shared ModelPoolRouting + orderPoolEntries cost 分支）
    expect(s.body.includes('routing=cost'), '未引用成本优先路由').toBe(true);
    // 子任务派发与验收循环都挂在既有能力上
    expect(s.body.includes('spawn_subagent'), '未接子智能体派发').toBe(true);
    expect(s.body.includes('skill_visual_persistence_loop'), '未接客观验收循环范式').toBe(true);
    expect(byId.has('skill_visual_persistence_loop'), '引用的验收技能不存在').toBe(true);
  });
});
