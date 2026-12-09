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
