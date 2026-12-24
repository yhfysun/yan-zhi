import { describe, expect, it } from 'vitest';
import { prescribeSkills, scoreSkillPrescription } from '../src/services/skill-prescription.js';

const candidates = [
  {
    id: 'excel-chart',
    name: '表格分析与图表',
    description: '按商品编号对齐两张 Excel，清洗后生成销量对比图和看板。',
    triggers: ['excel', '表格分析', '图表'],
    category: '办公',
    enabled: true,
  },
  {
    id: 'meeting',
    name: '会议纪要',
    description: '把会议转写整理为决议和行动项。',
    triggers: ['会议纪要', '录音总结'],
    category: '办公',
    enabled: true,
  },
  {
    id: 'excel-disabled',
    name: '旧 Excel 助手',
    description: '处理 Excel 表格。',
    triggers: ['excel'],
    category: '办公',
    enabled: false,
  },
];

describe('Skill 任务处方', () => {
  it('按触发词、名称和描述给出可解释的确定性排序', () => {
    const matches = prescribeSkills(
      '我有两张 Excel 表，想按商品编号对齐，找出销量降幅最大的 10 款商品并做图表',
      candidates,
    );
    expect(matches[0]?.id).toBe('excel-chart');
    expect(matches[0]?.reasons.join('|')).toContain('命中触发词：excel');
    expect(matches[0]?.reasons.join('|')).toContain('描述相关');
    expect(matches.map((item) => item.id)).not.toContain('meeting');
  });

  it('未启用候选会被提醒性降权，但不会从候选池消失', () => {
    const enabled = scoreSkillPrescription('处理 excel 表格', { ...candidates[2], enabled: true });
    const disabled = scoreSkillPrescription('处理 excel 表格', candidates[2]);
    expect(disabled.score).toBe(enabled.score - 2);
  });
});
