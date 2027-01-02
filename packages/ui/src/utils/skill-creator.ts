// Skill 创建器四来源统一口径（2027-01-02）
// ① 对话蒸馏（复用现有 /distill 工作台与 DistillDialog，草稿互通）
// ② 模板新建 ③ 导入并改造 ④ 空白开始
// 后三者收敛进 LocalSkillMarket 的同一份编辑器表单与保存链路。
export interface SkillDraftFields {
  name: string;
  description: string;
  triggersText: string;
  bodyMd: string;
}

export const SKILL_TEMPLATES: Record<string, { label: string; desc: string; fields: SkillDraftFields }> = {
  'repeat-flow': {
    label: '重复流程固化',
    desc: '把每次都要重复讲的要求一次性固定下来',
    fields: {
      name: '我的重复流程',
      description: '把重复的 SOP 固化为可复用 Skill，触发后按固定步骤执行',
      triggersText: '按流程执行,固定步骤',
      bodyMd: '# 我的重复流程\n\n## 何时触发\n用户要求按固定流程处理同类任务时。\n\n## 执行步骤\n1. 确认输入与目标\n2. 按既定顺序执行，不擅自增项\n3. 输出可核对的结果与下一步\n\n## 边界\n不确定时先询问，不编造数据。',
    },
  },
  'domain-expert': {
    label: '领域专家',
    desc: '从通用助手变成贴合你业务的专属专家',
    fields: {
      name: '领域专家',
      description: '针对特定领域提供带着边界判断的专业输出',
      triggersText: '领域咨询,专业判断',
      bodyMd: '# 领域专家\n\n## 角色与边界\n只基于可核对的事实与来源作答；区分「确定信息」与「AI 建议」。\n\n## 输出结构\n- 结论\n- 依据\n- 风险与边界\n- 下一步动作',
    },
  },
  'team-sop': {
    label: '团队 SOP',
    desc: '沉淀为全团队共用的知识资产，可导出分享',
    fields: {
      name: '团队 SOP',
      description: '团队统一的工作规范与验收清单，支持导出分享',
      triggersText: '团队规范,验收清单',
      bodyMd: '# 团队 SOP\n\n## 适用范围\n写明适用团队与场景。\n\n## 必做检查\n- [ ] 输入核对\n- [ ] 结果与验收标准比对\n- [ ] 记录产物位置\n\n## 禁止事项\n不得跳过验收步骤。',
    },
  },
};

export function emptySkillFields(): SkillDraftFields {
  return { name: '', description: '', triggersText: '', bodyMd: '' };
}

/** 解析导入的 SKILL.md（YAML frontmatter + 正文），生成可编辑表单字段 */
export function parseImportedSkillMd(md: string): SkillDraftFields {
  const src = String(md || '').trim();
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  const front = fm ? fm[1] : '';
  const body = fm ? src.slice(fm[0].length) : src;
  const read = (key: string): string => {
    const m = new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'im').exec(front);
    return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  };
  const triggersRaw = read('triggers');
  const triggers = triggersRaw
    ? triggersRaw.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean).join(', ')
    : '';
  const firstHeading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || '';
  return {
    name: read('name') || firstHeading || '导入的 Skill',
    description: read('description'),
    triggersText: triggers,
    bodyMd: body.trim(),
  };
}
