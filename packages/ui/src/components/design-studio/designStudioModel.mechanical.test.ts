/**
 * 机械域提案的模型驱动守门。
 *
 * ★ 为什么钉：旧文案写死「主孔 Ø32 H7」「质量估算 +0.82 kg」——
 *   H7 是公差带（内核不提供，也不许声称），质量需要密度假设（内核同样不提供）。
 *   这类「看起来专业、实际无依据」的文案会在评审里被当成结论引用。
 */
import { describe, expect, it } from 'vitest';
import { DESIGN_PROPOSALS, mechanicalProposal, proposalForDomain } from './designStudioModel';

describe('机械域提案 · 模型驱动', () => {
  const proposal = mechanicalProposal();

  it('scope 指向真实受影响的部件（稳定对象 ID）', () => {
    // 基件用 local 定义后不产出部件，受影响的是 rib1 / rib2 / rib3
    expect(proposal.scope).toContain('rib1');
    expect(proposal.scope).not.toContain('plate');
  });

  it('before / after 引用真实几何尺寸与体积', () => {
    expect(proposal.before).toContain('240 × 240 × 12');
    expect(proposal.before).toContain('体积');
    expect(proposal.after).toContain('100 × 10 × 12');
  });

  it('impact 是算出来的变化量，不是手写的估算', () => {
    expect(proposal.impact.some((line) => line.includes('rib1 体积'))).toBe(true);
    expect(proposal.impact.some((line) => line.includes('→'))).toBe(true);
  });

  it('checks 里几何项为 true，公差/工艺项仍为 false', () => {
    const byLabel = new Map(proposal.checks.map((c) => [c.label, c.ok]));
    expect(byLabel.get('全部部件水密')).toBe(true);
    expect(byLabel.get('提案后约束检查通过')).toBe(true);
    expect(byLabel.get('制造前仍需 CAM 与公差复核')).toBe(false);
  });

  it('不再出现无依据的公差带与质量估算', () => {
    const text = [proposal.title, proposal.before, proposal.after, ...proposal.impact].join('\n');
    expect(text).not.toContain('H7');
    expect(text).not.toContain('质量估算');
    expect(text).not.toContain('kg');
  });

  it('确定性：重复计算得到同一份提案', () => {
    expect(mechanicalProposal()).toEqual(proposal);
  });
});

describe('proposalForDomain', () => {
  it('机械域走模型驱动结果', () => {
    expect(proposalForDomain('mechanical').id).toBe('proposal-mechanical-rib');
    expect(proposalForDomain('mechanical').before).toContain('240');
  });

  it('其它域仍是既有静态提案（不改动建筑/室内/结构）', () => {
    for (const domain of ['architecture', 'interior', 'structure'] as const) {
      expect(proposalForDomain(domain)).toBe(DESIGN_PROPOSALS[domain]);
    }
  });
});
