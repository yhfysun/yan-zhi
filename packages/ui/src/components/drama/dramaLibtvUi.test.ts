// LibTV 融合 · UI 纯逻辑单测（方案 §5 / §10）
import { describe, expect, it } from 'vitest';
import {
  createDramaShotEvidence,
  validateDramaReferencesAgainstContract,
  type DramaExternalRenderTask,
  type DramaMediaReference,
  type DramaShot,
} from '@yan-zhi/shared';
import {
  buildShotProductionStateInput,
  formatWaited,
  latestExternalTask,
  matrixReferences,
  mergeEvidenceChecklist,
  productionStateTone,
  recipeContract,
  shotProductionState,
  taskWaitedSec,
} from './dramaLibtvUi';

function makeShot(patch: Partial<DramaShot> = {}): DramaShot {
  return {
    id: 'shot-1',
    no: 1,
    title: '夜市追击',
    duration: 6,
    shotSize: '中景',
    action: '主角穿过人群',
    dialogue: '',
    characterIds: ['char-1'],
    sceneId: 'scene-1',
    status: 'draft',
    stage: { location: '夜市', notes: '', camera: { angle: '平视', movement: '跟随', axis: '左' }, actors: [] },
    ...patch,
  };
}

function makeTask(patch: Partial<DramaExternalRenderTask> = {}): DramaExternalRenderTask {
  const now = 1_700_000_000_000;
  return {
    id: 'task-1',
    shotId: 'shot-1',
    engine: 'libtv',
    idempotencyKey: 'drt-x',
    status: 'queued',
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

describe('shotProductionState · 方案 §10 七态映射', () => {
  it('draft 且无配方计划 → 未配置', () => {
    expect(shotProductionState(makeShot())).toBe('unconfigured');
  });

  it('ready（有计划与预算，未扣费）→ 待试拍', () => {
    expect(shotProductionState(makeShot({ status: 'ready' }))).toBe('ready-to-trial');
  });

  it('旧口径 queued/generating → 生成中', () => {
    expect(shotProductionState(makeShot({ status: 'generating' }))).toBe('generating');
  });

  it('外部任务 queued/running → 生成中（重启后仍可见原任务）', () => {
    expect(shotProductionState(makeShot({ externalTasks: [makeTask({ status: 'running' })] }))).toBe('generating');
  });

  it('视频已返回但未验收 → 待验收', () => {
    expect(shotProductionState(makeShot({ status: 'review', externalTasks: [makeTask({ status: 'review' })] })))
      .toBe('pending-review');
  });

  it('证据有失败项 → 需重做', () => {
    const evidence = createDramaShotEvidence();
    evidence.checklist = evidence.checklist.map((item) =>
      item.key === 'identity' ? { ...item, status: 'fail' as const } : item);
    expect(shotProductionState(makeShot({ evidence }))).toBe('needs-redo');
  });

  it('验收通过 → 已通过', () => {
    const evidence = createDramaShotEvidence();
    evidence.checklist = evidence.checklist.map((item) => ({ ...item, status: 'pass' as const }));
    evidence.verdict = 'approved';
    expect(shotProductionState(makeShot({ evidence }))).toBe('approved');
  });

  it('外部素材变更 → 已失效（优先级最高）', () => {
    expect(shotProductionState(makeShot(), { externalAssetChanged: true })).toBe('stale');
  });

  it('LibTV 引擎未授权 → 未配置', () => {
    expect(shotProductionState(makeShot({ status: 'ready' }), { hasAuthorization: false })).toBe('unconfigured');
  });

  it('七种状态都有中文标签且 tone 档位合法', () => {
    const states = [
      shotProductionState(makeShot()),
      shotProductionState(makeShot({ status: 'ready' })),
      shotProductionState(makeShot({ status: 'generating' })),
      shotProductionState(makeShot({ status: 'review' })),
      shotProductionState(makeShot(), { evidenceFailedKeys: ['identity'] }),
      shotProductionState(makeShot({ status: 'approved' })),
      shotProductionState(makeShot(), { externalAssetChanged: true }),
    ] as const;
    for (const state of states) {
      expect(productionStateTone(state)).toMatch(/^(ok|warn|danger|busy|muted)$/);
    }
  });
});

describe('recipeContract / matrixReferences / validateShotReferences', () => {
  it('native 或缺省配方不产生契约（避免误判）', () => {
    expect(recipeContract(undefined)).toBeNull();
    expect(recipeContract({ engine: 'native' })).toBeNull();
  });

  it('libtv 配方给出最小契约，缺省上限用保守默认', () => {
    const contract = recipeContract({ engine: 'libtv' });
    expect(contract).not.toBeNull();
    expect(contract!.maxReferences).toBeGreaterThan(0);
    expect(contract!.supportedReferenceRoles.length).toBeGreaterThan(0);
    expect(contract!.nativeAudio).toBe(true);
  });

  it('HappyWan 配方同样进入参考矩阵与时长校验，不因引擎升级被误判为空', () => {
    const contract = recipeContract({
      engine: 'happywan',
      modelKey: 'happywan',
      maxDurationSec: 45,
      maxReferences: 70,
      nativeAudio: true,
    });
    expect(contract).toMatchObject({
      maxDurationSec: 45,
      maxReferences: 70,
      nativeAudio: true,
    });
  });

  it('renderReferences 兜底映射：still→首帧、previs→视频动作', () => {
    const refs = matrixReferences(makeShot({
      renderReferences: [
        { id: 'r1', kind: 'still', file: 'a.png', mimeType: 'image/png', width: 1080, height: 1920, createdAt: 1 },
        { id: 'r2', kind: 'previs', file: 'b.mp4', mimeType: 'video/mp4', width: 1080, height: 1920, durationSec: 4, createdAt: 2 },
      ],
    }));
    expect(refs.map((item) => item.role)).toEqual(['first-frame', 'video-motion']);
    expect(refs.every((item) => item.source === 'project')).toBe(true);
  });

  it('结构化 references 优先于 renderReferences 兜底', () => {
    const structured: DramaMediaReference[] = [{
      id: 's1', role: 'character-identity', nodeId: 'node-1', label: '主角身份', required: true, source: 'project',
    }];
    expect(matrixReferences(makeShot({ references: structured, renderReferences: [
      { id: 'r1', kind: 'still', file: 'a.png', mimeType: 'image/png', width: 1, height: 1, createdAt: 1 },
    ] }))).toHaveLength(1);
  });

  it('超上限时给出被阻止结果与可删除候选', () => {
    const contract = recipeContract({ engine: 'libtv', maxReferences: 1 })!;
    const direct = validateDramaReferencesAgainstContract([
      { id: 'a', role: 'scene', file: 'x.png', label: '场景', required: false, source: 'user' },
      { id: 'b', role: 'prop', file: 'y.png', label: '道具', required: false, source: 'user' },
    ], { maxReferences: 1, supportedReferenceRoles: contract.supportedReferenceRoles, nativeAudio: true });
    expect(direct.ok).toBe(false);
    expect(direct.issues.some((issue) => issue.code === 'count-exceeded')).toBe(true);
    expect(direct.removableReferenceIds.sort()).toEqual(['a', 'b']);
  });
});

describe('外部任务视图辅助', () => {
  it('latestExternalTask 按 updatedAt 取最新', () => {
    const latest = latestExternalTask([
      makeTask({ id: 'old', updatedAt: 100 }),
      makeTask({ id: 'new', updatedAt: 200 }),
    ]);
    expect(latest?.id).toBe('new');
  });

  it('taskWaitedSec：运行中按当前时间累计，终态按 updatedAt 结算', () => {
    const now = 1_700_000_120_000;
    expect(taskWaitedSec(makeTask({ createdAt: now - 90_000, status: 'running' }), now)).toBe(90);
    expect(taskWaitedSec(makeTask({ createdAt: now - 90_000, updatedAt: now - 30_000, status: 'failed' }), now)).toBe(60);
  });

  it('formatWaited 中文口径', () => {
    expect(formatWaited(45)).toBe('45 秒');
    expect(formatWaited(90)).toBe('1 分 30 秒');
    expect(formatWaited(120)).toBe('2 分钟');
  });
});

describe('mergeEvidenceChecklist / buildShotProductionStateInput', () => {
  it('旧清单与模板对齐：模板新增项补 pending，历史多余项丢弃', () => {
    const evidence = createDramaShotEvidence();
    evidence.checklist = [
      { key: 'identity', label: '旧标签', detail: '旧说明', status: 'pass' },
      { key: 'legacy-x', label: '历史项', detail: '', status: 'pass' },
    ] as unknown as typeof evidence.checklist;
    const merged = mergeEvidenceChecklist(evidence);
    expect(merged).toHaveLength(7);
    expect(merged.find((item) => item.key === 'identity')?.status).toBe('pass');
    expect(merged.every((item) => item.status === 'pending' || item.status === 'pass')).toBe(true);
  });

  it('overrides 覆盖默认推断（授权状态由外壳透传）', () => {
    const input = buildShotProductionStateInput(makeShot({ status: 'ready' }), { hasAuthorization: false });
    expect(input.hasAuthorization).toBe(false);
    expect(input.hasPlanAndBudget).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// P2 · UI 辅助函数
// ---------------------------------------------------------------------------

import {
  compareRowToContract,
  formatCostCny,
  languageVariantLabel,
  modelCompareRows,
  normalizeDiscoveredModels,
  parseAbAxes,
  queueProgressTone,
  taskStatusLabel,
} from './dramaLibtvUi';

describe('normalizeDiscoveredModels', () => {
  it('数组与 {models:[]} 均可解析，无 modelKey 的条目丢弃', () => {
    const arr = [{ modelKey: 'm1', maxDurationSec: 10 }, { name: 'm2', max_duration_sec: 20 }];
    expect(normalizeDiscoveredModels(arr)).toHaveLength(2);
    expect(normalizeDiscoveredModels({ models: arr })).toHaveLength(2);
    expect(normalizeDiscoveredModels([{ foo: 'bar' }])).toHaveLength(0);
    expect(normalizeDiscoveredModels(null)).toHaveLength(0);
  });

  it('snake_case 字段归一，重复 modelKey 去重', () => {
    const rows = normalizeDiscoveredModels([
      { model_key: 'a', per_second: 0.8 },
      { model_key: 'a', per_second: 1.0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].modelKey).toBe('a');
  });
});

describe('modelCompareRows', () => {
  const models = [
    { modelKey: 'm-short', maxDurationSec: 3, maxReferences: 9, languages: [], perSecond: 0.5 },
    { modelKey: 'm-refs', maxDurationSec: 10, maxReferences: 1, languages: [], perSecond: 0.5 },
    { modelKey: 'm-ok', maxDurationSec: 10, maxReferences: 9, languages: [], perSecond: 0.5 },
  ];

  it('时长超限 → blockedReason，不隐藏行', () => {
    const shot = { id: 's1', duration: 8, references: [], renderReferences: [] } as never;
    const rows = modelCompareRows(models, shot);
    expect(rows.find((r) => r.modelKey === 'm-short')?.blockedReason).toContain('超限');
    expect(rows).toHaveLength(3);
  });

  it('参考超限 → blockedReason', () => {
    const shot = {
      id: 's1', duration: 5,
      references: [
        { id: 'r1', role: 'character-identity', label: '林哥', required: true },
        { id: 'r2', role: 'scene', label: '街道', required: true },
      ],
      renderReferences: [],
    } as never;
    const rows = modelCompareRows(models, shot);
    expect(rows.find((r) => r.modelKey === 'm-refs')?.blockedReason).toContain('参考超限');
  });

  it('有 perSecond 时给出 estimatedCostCny', () => {
    const shot = { id: 's1', duration: 5, references: [], renderReferences: [] } as never;
    const rows = modelCompareRows(models, shot);
    const ok = rows.find((r) => r.modelKey === 'm-ok');
    expect(ok?.estimatedCostCny).toBeGreaterThan(0);
  });
});

describe('compareRowToContract', () => {
  it('有 perSecond 时 contractSource = provider-live', () => {
    const contract = compareRowToContract({
      modelKey: 'm1', perSecond: 1.0, languages: ['zh'],
    });
    expect(contract.contractSource).toBe('provider-live');
    expect(contract.pricing?.perSecond).toBe(1.0);
  });

  it('无 perSecond 时 recipe 价格兜底', () => {
    const recipe = { engine: 'libtv', modelKey: 'm1', pricing: { currency: 'CNY', perSecond: 0.3, source: 'preset' } } as never;
    const contract = compareRowToContract({ modelKey: 'm1', languages: [] }, recipe);
    expect(contract.contractSource).toBe('unknown');
    expect(contract.pricing?.perSecond).toBe(0.3);
  });
});

describe('formatCostCny', () => {
  it('undefined 时显示"待补价"，不误读成免费', () => {
    expect(formatCostCny(undefined)).toBe('待补价');
    expect(formatCostCny(3.14)).toBe('¥3.14');
  });
});

describe('parseAbAxes', () => {
  it('全角/半角冒号均可解析为 label/instruction', () => {
    const axes = parseAbAxes('钩子前置：冲突前置\n产品特写：材质微距');
    expect(axes).toHaveLength(2);
    expect(axes[0].label).toBe('钩子前置');
    expect(axes[0].instruction).toBe('冲突前置');
    expect(axes[1].key).toBe('axis-2');
  });

  it('无冒号行以"变体 N"为标签，整行作为指令', () => {
    const axes = parseAbAxes('快节奏开场');
    expect(axes[0].label).toBe('变体 1');
    expect(axes[0].instruction).toBe('快节奏开场');
  });
});

describe('queueProgressTone', () => {
  it('有失败项 → danger 档位', () => {
    const result = queueProgressTone({ total: 5, inFlight: 1, failed: 2, review: 0, settled: false });
    expect(result.tone).toBe('danger');
    expect(result.label).toContain('2');
  });

  it('空队列 → muted 档位', () => {
    expect(queueProgressTone({ total: 0, inFlight: 0, failed: 0, review: 0, settled: true }).tone).toBe('muted');
  });

  it('全部就绪 → ok 档位', () => {
    expect(queueProgressTone({ total: 3, inFlight: 0, failed: 0, review: 0, settled: true }).tone).toBe('ok');
  });
});

describe('taskStatusLabel', () => {
  it('各状态有中文标签', () => {
    expect(taskStatusLabel('running')).toBe('生成中');
    expect(taskStatusLabel('failed')).toBe('失败');
    expect(taskStatusLabel('completed')).toBe('已完成');
    expect(taskStatusLabel('not-started')).toBe('未开始');
  });
});

describe('languageVariantLabel', () => {
  it('常见语言码返回中文标签', () => {
    expect(languageVariantLabel('zh')).toBe('中文');
    expect(languageVariantLabel('en')).toBe('英语');
  });
  it('未知语言码原样返回', () => {
    expect(languageVariantLabel('sw')).toBe('sw');
  });
});
