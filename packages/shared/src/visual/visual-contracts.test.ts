import { describe, expect, it } from 'vitest';
import {
  escapeVisualHtml,
  findVisualForbiddenClaims,
  normalizeVisualLayoutSpec,
  reorderVisualModules,
  sanitizeVisualColor,
  sanitizeVisualCopy,
  validateVisualPlan,
  type VisualModule,
  type VisualPlan,
} from './visual-contracts';

function makeModule(id: string, order: number, overrides: Partial<VisualModule> = {}): VisualModule {
  return {
    id,
    type: 'feature',
    order,
    title: '标题',
    body: '正文',
    layoutSpec: { background: '#FFFFFF', titleSize: 36 },
    assetSlots: [{ id: `${id}-slot`, role: 'module-image' }],
    renderMode: 'image-plus-layout',
    ...overrides,
  };
}

function makePlan(overrides: Partial<VisualPlan> = {}): VisualPlan {
  return {
    id: 'plan_1',
    projectId: 'vp_1',
    templateId: 'tpl_detail',
    templateVersion: 1,
    target: 'detail-page',
    delivery: 'both',
    canvas: { width: 750, height: 1200, unit: 'px' },
    modules: [makeModule('m1', 0), makeModule('m2', 1)],
    warnings: [],
    createdAt: 1,
    ...overrides,
  };
}

describe('视觉创作共享契约', () => {
  it('layoutSpec 只保留受控键并对数值限幅，拒绝非法颜色与脚本', () => {
    const spec = normalizeVisualLayoutSpec({
      background: '#112233',
      accentColor: 'url(javascript:alert(1))',
      titleSize: 999,
      bodySize: 2,
      padding: -5,
      align: 'center',
      badge: '<script>alert(1)</script>',
      innerHTML: '<img onerror=alert(1)>',
    });
    expect(spec).toEqual({
      background: '#112233',
      titleSize: 120,
      bodySize: 10,
      padding: 0,
      align: 'center',
    });
    expect('innerHTML' in spec).toBe(false);
    expect(sanitizeVisualColor('red')).toBeUndefined();
    expect(sanitizeVisualColor('#abc', '#000000')).toBe('#abc');
  });

  it('文案消毒与 HTML 转义阻断标签注入', () => {
    expect(sanitizeVisualCopy('<b>纯文本</b>  javascript:void(0)')).toBe('纯文本 void(0)');
    expect(escapeVisualHtml('<img src="x" onerror="alert(1)">')).toBe(
      '&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;',
    );
  });

  it('模块排序按给定 id 顺序，缺失 id 稳定追加', () => {
    const sorted = reorderVisualModules([makeModule('m1', 0), makeModule('m2', 1)], ['m2', 'm1']);
    expect(sorted.map((m) => m.id)).toEqual(['m2', 'm1']);
    expect(sorted.map((m) => m.order)).toEqual([0, 1]);
    const partial = reorderVisualModules([makeModule('m1', 0), makeModule('m2', 1)], ['m2']);
    expect(partial.map((m) => m.id)).toEqual(['m2', 'm1']);
  });

  it('禁用宣称命中模块文案并给出模块 id', () => {
    const modules = [makeModule('m1', 0, { body: '全网第一，绝对正品' })];
    expect(findVisualForbiddenClaims(modules, ['全网第一', '包治百病'])).toEqual([
      { moduleId: 'm1', claim: '全网第一' },
    ]);
  });

  it('VisualPlan 校验拒绝非法 target、重复模块 id、未知版式键与标记注入', () => {
    expect(validateVisualPlan(makePlan()).ok).toBe(true);
    expect(validateVisualPlan(makePlan({ target: 'unknown' as any })).errors).toContain('target 非法');
    expect(validateVisualPlan(makePlan({ modules: [makeModule('dup', 0), makeModule('dup', 1)] })).errors)
      .toContain('模块 id 重复或为空');
    expect(validateVisualPlan(makePlan({
      modules: [makeModule('m1', 0, { layoutSpec: { script: 'alert(1)' } as any })],
    })).errors.join(' ')).toContain('不受支持的版式键');
    expect(validateVisualPlan(makePlan({
      modules: [makeModule('m1', 0, { title: '<script>x</script>' })],
    })).errors.join(' ')).toContain('非法标记');
  });

  it('blocking 警告在校验结果中保留', () => {
    const plan = makePlan({
      warnings: [{ code: 'NO_IMAGE_MODEL', message: '未配置生图模型', severity: 'blocking' }],
    });
    const result = validateVisualPlan(plan);
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(1);
  });
});
