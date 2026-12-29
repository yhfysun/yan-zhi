import { describe, expect, it } from 'vitest';
import {
  PROMO_CUSTOMER_SERVICE_SKILL_IDS,
  PROMO_SALES_SKILL_IDS,
  YANZHI_SALES_AGENT_ID,
  YANZHI_SERVICE_AGENT_ID,
  builtinPromoAgentDefs,
} from '../src/builtin-promo-agents.js';
import { builtinPromoSkillDefaults } from '../src/builtin-promo-skills.js';

describe('言智客服 / 销售智能体内置定义', () => {
  it('名称与 id 稳定，且都是主智能体', () => {
    expect(builtinPromoAgentDefs.map((agent) => [agent.id, agent.name])).toEqual([
      [YANZHI_SERVICE_AGENT_ID, '言智客服'],
      [YANZHI_SALES_AGENT_ID, '销售智能体'],
    ]);
    for (const agent of builtinPromoAgentDefs) {
      expect(agent.type).toBe('harness');
      expect(agent.is_builtin).toBe(1);
      expect(agent.agent_kind).toBe('main');
      expect(agent.force_sync).toBe(true);
    }
  });

  it('两个智能体都挂载真实存在且未超过注入预算的 Skill', () => {
    const known = new Set(builtinPromoSkillDefaults.map((skill) => skill.id));
    expect(builtinPromoSkillDefaults.map((skill) => skill.id)).toEqual([
      'skill_yanzhi_product_facts',
      'skill_customer_service_method',
      'skill_sales_discovery',
      'skill_clear_promo_copy',
    ]);
    for (const ids of [PROMO_CUSTOMER_SERVICE_SKILL_IDS, PROMO_SALES_SKILL_IDS]) {
      expect(ids.length).toBeGreaterThanOrEqual(3);
      for (const id of ids) expect(known.has(id)).toBe(true);
    }
    for (const skill of builtinPromoSkillDefaults) {
      expect(skill.body.length).toBeLessThan(2000);
      expect(skill.description.length).toBeGreaterThan(20);
      expect(skill.body).not.toContain('delve');
    }
  });

  it('产品事实底稿使用 22 个模式口径', () => {
    const facts = builtinPromoSkillDefaults.find((skill) => skill.id === 'skill_yanzhi_product_facts');
    expect(facts?.description).toContain('22 个模式');
    expect(facts?.body).toContain('22 个专业模式');
    for (const mode of ['测试', '建模工作室', '数控工作室', '电子工坊', '带货视频']) {
      expect(facts?.body).toContain(mode);
    }
    expect(facts?.body).toContain('Android 个人版');
    expect(facts?.body).toContain('默认使用本机内嵌后端');
    expect(facts?.body).not.toContain('17 个模式');
    expect(facts?.body).not.toContain('17 个专业模式');
  });

  it('提示词包含咨询流程与禁止编造、禁止索要凭证的边界', () => {
    const service = builtinPromoAgentDefs[0];
    const sales = builtinPromoAgentDefs[1];
    expect(String(service.system_prompt)).toContain('产品线');
    expect(String(service.system_prompt)).toContain('API Key');
    expect(String(service.system_prompt)).toContain('不编造');
    expect(String(sales.system_prompt)).toContain('SPIN');
    expect(String(sales.system_prompt)).toContain('预算');
    expect(String(sales.system_prompt)).toContain('不编造');
    expect(String(sales.system_prompt)).toContain('不硬推定制');
  });
});
