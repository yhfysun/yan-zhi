import { describe, expect, it } from 'vitest';
import {
  buildDramaProductionConfirmPlan,
  buildDramaExternalCostReport,
  buildLibtvVideoGenerateRequest,
  canTransitionDramaExternalTask,
  computeDramaRenderIdempotencyKey,
  createDramaExternalRenderTask,
  createDramaShotEvidence,
  DRAMA_SHOT_PRODUCTION_STATE_LABEL,
  ENGINE_LABELS,
  estimateLibtvVideoCostCny,
  evaluateDramaShotEvidence,
  LIBTV_CONNECTOR_TEMPLATE,
  normalizeDramaEngineRecipe,
  planDramaExternalBatch,
  resolveDramaEngine,
  resolveDramaShotProductionState,
  toDramaOutputFromExternalTask,
  transitionDramaExternalTask,
  validateDramaReferencesAgainstContract,
  type DramaExternalRenderTask,
  type DramaMediaReference,
  type DramaProposalRecipeWithEngine,
  type DramaReferenceRole,
} from './libtv';
import { buildDramaEpisodeProductionPlan, normalizeDramaProject, type DramaProject } from './production';

/** normalizeDramaProject 负责运行期健壮性，测试夹具按最小字段构造后统一断言。 */
const asProjectInput = (input: unknown): Partial<DramaProject> => input as Partial<DramaProject>;

describe('normalizeDramaEngineRecipe', () => {
  it('缺省时返回 undefined（原生通道）', () => {
    expect(normalizeDramaEngineRecipe(undefined)).toBeUndefined();
    expect(normalizeDramaEngineRecipe('nope')).toBeUndefined();
    expect(resolveDramaEngine({} as DramaProposalRecipeWithEngine)).toEqual({ engine: 'native' });
  });

  it('libtv 引擎保留字段并补默认值', () => {
    const recipe = normalizeDramaEngineRecipe({
      engine: 'libtv',
      modelKey: 'm1',
      platformId: 'libtv',
      maxDurationSec: 45.7,
      pricing: { currency: 'CNY', perSecond: 0.6, source: 'provider-live' },
    });
    expect(recipe).toMatchObject({
      engine: 'libtv',
      modelKey: 'm1',
      maxDurationSec: 45,
      pricing: { currency: 'CNY', perSecond: 0.6, source: 'provider-live' },
    });
  });

  it('happywan 是独立官方引擎，不借用 libtv 身份', () => {
    const recipe = normalizeDramaEngineRecipe({ engine: 'happywan', modelKey: 'happywan', maxDurationSec: 45 });
    expect(recipe).toMatchObject({ engine: 'happywan', modelKey: 'happywan', maxDurationSec: 45 });
    expect(resolveDramaEngine({} as DramaProposalRecipeWithEngine).engine).toBe('native');
    expect(ENGINE_LABELS.happywan).toContain('HappyWan');
  });

  it('未知价格来源降级为 unknown', () => {
    const recipe = normalizeDramaEngineRecipe({
      engine: 'libtv',
      pricing: { currency: 'CNY', perSecond: 99, source: 'marketing' as never },
    });
    expect(recipe?.pricing?.source).toBe('unknown');
  });
});

describe('参考矩阵契约校验', () => {
  const contract = {
    maxReferences: 3,
    supportedReferenceRoles: ['first-frame', 'character-identity', 'scene'] as DramaReferenceRole[],
    supportsFirstFrame: true,
    nativeAudio: true,
  };

  const refs: DramaMediaReference[] = [
    { id: 'r1', role: 'first-frame', file: 'a.png', label: '首帧', required: true, source: 'generated' },
    { id: 'r2', role: 'character-identity', file: 'b.png', label: '主角', required: false, source: 'project' },
  ];

  it('合法参考通过', () => {
    const result = validateDramaReferencesAgainstContract(refs, contract);
    expect(result.ok).toBe(true);
  });

  it('数量超限给出问题与可删除项', () => {
    const result = validateDramaReferencesAgainstContract([...refs, ...refs.map((r, i) => ({ ...r, id: `x${i}` }))], contract);
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'count-exceeded')).toBe(true);
    // 必需参考（首帧）不在可删除候选里，非必需参考全部可删。
    expect(result.removableReferenceIds).toContain('r2');
    expect(result.removableReferenceIds).not.toContain('r1');
  });

  it('不支持的角色被拒绝并可移除', () => {
    const withAudio: DramaMediaReference[] = [...refs, {
      id: 'r3', role: 'audio', url: 'https://x/a.mp3', label: '环境声', required: false, source: 'user',
    }];
    const result = validateDramaReferencesAgainstContract(withAudio, { ...contract, nativeAudio: false });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'audio-unsupported' && issue.referenceId === 'r3')).toBe(true);
    expect(result.removableReferenceIds).toContain('r3');
  });

  it('时长超过模型单次上限需要拆镜', () => {
    const result = validateDramaReferencesAgainstContract(refs, { ...contract, maxDurationSec: 8 }, { requestedDurationSec: 45 });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === 'duration-exceeded')).toBe(true);
  });

  it('契约上限未知（0）时不误判数量或时长超限', () => {
    const result = validateDramaReferencesAgainstContract(refs, {
      ...contract,
      maxReferences: 0,
      maxDurationSec: 0,
    }, { requestedDurationSec: 45 });
    expect(result.ok).toBe(true);
  });

  it('必需参考缺素材被拦截', () => {
    const missing: DramaMediaReference[] = [{ ...refs[0], file: undefined }];
    const result = validateDramaReferencesAgainstContract(missing, contract);
    expect(result.issues.some((issue) => issue.code === 'missing-required')).toBe(true);
  });
});

describe('外部渲染任务', () => {
  const key = computeDramaRenderIdempotencyKey({
    shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8,
  });

  it('幂等键稳定且参数变化则变化', () => {
    const key2 = computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8,
    });
    const key3 = computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p2', durationSec: 8,
    });
    expect(key).toBe(key2);
    expect(key).not.toBe(key3);
  });

  it('P2 语言变体：不同语言产生不同幂等键（A/B 变体不互相合并）', () => {
    const zh = computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8, language: 'zh',
    });
    const en = computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8, language: 'en',
    });
    const none = computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8,
    });
    expect(zh).not.toBe(en);
    expect(none).not.toBe(zh);
    // 同语言重复提交仍是同一键（幂等恢复）
    expect(computeDramaRenderIdempotencyKey({
      shotId: 's1', engine: 'libtv', modelKey: 'm1', prompt: 'p', durationSec: 8, language: 'zh',
    })).toBe(zh);
  });

  it('状态迁移遵循白名单', () => {
    const task = createDramaExternalRenderTask({ id: 't1', shotId: 's1', idempotencyKey: key });
    expect(task.status).toBe('queued');
    expect(canTransitionDramaExternalTask('queued', 'completed')).toBe(false);
    const running = transitionDramaExternalTask(task, 'running', { taskId: 'remote-1' });
    expect(running.taskId).toBe('remote-1');
    const review = transitionDramaExternalTask(running, 'review');
    expect(review.status).toBe('review');
    expect(() => transitionDramaExternalTask(review, 'queued')).toThrow(/不允许/);
  });

  it('完成后不允许回到 queued（防绕过验收）', () => {
    const task: DramaExternalRenderTask = createDramaExternalRenderTask({ id: 't2', shotId: 's1', idempotencyKey: key });
    const completed = transitionDramaExternalTask(
      transitionDramaExternalTask(transitionDramaExternalTask(task, 'running'), 'review'),
      'completed',
      { actualCostCny: 4.8 },
    );
    expect(completed.actualCostCny).toBe(4.8);
    expect(canTransitionDramaExternalTask('completed', 'queued')).toBe(false);
  });

  it('允许同状态补 provider 字段，并允许直出型引擎 queued → review', () => {
    const task = createDramaExternalRenderTask({
      id: 't3',
      shotId: 's1',
      engine: 'happywan',
      idempotencyKey: key,
    });
    expect(task.engine).toBe('happywan');
    expect(canTransitionDramaExternalTask('queued', 'review')).toBe(true);
    const patched = transitionDramaExternalTask(task, 'queued', { taskId: 'remote-3' });
    expect(patched.taskId).toBe('remote-3');
  });
});

describe('生成请求归一化', () => {
  it('时长裁剪到模型契约上限，不硬编码 45 秒', () => {
    const request = buildLibtvVideoGenerateRequest({
      shotId: 's1',
      prompt: 'p',
      idempotencyKey: 'k',
      desiredMode: 'long-take-video',
      durationSec: 45,
      contract: { modelKey: 'dynamic-model', maxDurationSec: 30, nativeAudio: true },
    });
    expect(request.durationSec).toBe(30);
    expect(request.mode).toBe('long-take-video');
    expect(request.longTake).toBe(true);
    expect(request.modelKey).toBe('dynamic-model');
  });

  it('契约存在但时长上限未知时不擅自截成 1 秒', () => {
    const request = buildLibtvVideoGenerateRequest({
      shotId: 's1',
      prompt: 'p',
      idempotencyKey: 'k',
      desiredMode: 'long-take-video',
      durationSec: 20,
      contract: { modelKey: 'unknown-limit', maxDurationSec: 0, nativeAudio: true },
    });
    expect(request.durationSec).toBe(20);
  });

  it('没有契约时保守按 8 秒裁剪', () => {
    const request = buildLibtvVideoGenerateRequest({
      shotId: 's1', prompt: 'p', idempotencyKey: 'k', desiredMode: 'image-to-video', durationSec: 45, stillFile: 'f.png',
    });
    expect(request.durationSec).toBe(8);
    expect(request.mode).toBe('image-to-video');
    expect(request.firstFrameFile).toBe('f.png');
  });

  it('模型不支持首帧时降级为文生/参考生成并丢弃首帧', () => {
    const request = buildLibtvVideoGenerateRequest({
      shotId: 's1', prompt: 'p', idempotencyKey: 'k', desiredMode: 'image-to-video', durationSec: 5,
      contract: { modelKey: 'm', maxDurationSec: 10, nativeAudio: false, supportsFirstFrame: false },
      stillFile: 'f.png',
      references: [{ id: 'r1', role: 'scene', file: 'scene.png' } as DramaMediaReference],
    });
    expect(request.firstFrameFile).toBeUndefined();
    expect(request.mode).toBe('reference-to-video');
  });

  it('费用估算依赖实时价格来源', () => {
    expect(estimateLibtvVideoCostCny({ durationSec: 10 }, { currency: 'CNY', perSecond: 0.6, source: 'provider-live' })).toBe(6);
    expect(estimateLibtvVideoCostCny({ durationSec: 10 }, { currency: 'CNY', source: 'unknown' })).toBeUndefined();
    expect(estimateLibtvVideoCostCny({ durationSec: 10 })).toBeUndefined();
  });
});

describe('生产前确认', () => {
  it('预算超支时强制标记', () => {
    const plan = buildDramaProductionConfirmPlan({
      recipe: { imageModel: '', videoModel: '', voiceEngine: '', sampleEpisodes: 0, draftFirst: false, engineRecipe: normalizeDramaEngineRecipe({ engine: 'libtv', modelKey: 'm1' }) },
      contract: { modelKey: 'm1', nativeAudio: true, supportedLanguages: ['zh'], pricing: { currency: 'CNY', perSecond: 0.6, source: 'provider-live' } },
      scope: 'episode',
      shotCount: 10,
      totalDurationSec: 60,
      budgetRemainingCny: 20,
    });
    expect(plan.budgetExceeded).toBe(true);
    expect(plan.estimatedCostCny).toBe(36);
    expect(plan.authorizationScope).toBe('batch');
    expect(plan.warnings.some((w) => w.includes('预算'))).toBe(true);
  });

  it('价格未知时给出提示而不是编造金额', () => {
    const plan = buildDramaProductionConfirmPlan({ totalDurationSec: 30 });
    expect(plan.estimatedCostCny).toBeUndefined();
    expect(plan.warnings.some((w) => w.includes('价格来源未知'))).toBe(true);
  });
});

describe('验收证据', () => {
  it('全部通过才算通过', () => {
    const evidence = createDramaShotEvidence();
    expect(evaluateDramaShotEvidence(evidence).verdict).toBe('pending');
    const allPass = {
      ...evidence,
      checklist: evidence.checklist.map((item) => ({ ...item, status: 'pass' as const })),
    };
    expect(evaluateDramaShotEvidence(allPass).verdict).toBe('approved');
    const withFail = {
      ...evidence,
      checklist: evidence.checklist.map((item) => (item.key === 'identity' ? { ...item, status: 'fail' as const } : item)),
    };
    const result = evaluateDramaShotEvidence(withFail);
    expect(result.verdict).toBe('redo');
    expect(result.failedKeys).toEqual(['identity']);
  });

  it('not-applicable 不阻塞验收', () => {
    const evidence = createDramaShotEvidence();
    const evaluated = {
      ...evidence,
      checklist: evidence.checklist.map((item) => ({
        ...item,
        status: item.key === 'audio' ? ('not-applicable' as const) : ('pass' as const),
      })),
    };
    expect(evaluateDramaShotEvidence(evaluated).verdict).toBe('approved');
  });
});

describe('镜头生产状态', () => {
  it('按文档 §10 推导状态', () => {
    expect(resolveDramaShotProductionState({ hasRecipe: false, hasModel: false })).toBe('unconfigured');
    expect(resolveDramaShotProductionState({
      hasRecipe: true, hasModel: true, hasPlanAndBudget: true, isGenerating: true,
    })).toBe('generating');
    expect(resolveDramaShotProductionState({
      hasRecipe: true, hasModel: true, hasOutput: true,
    })).toBe('pending-review');
    expect(resolveDramaShotProductionState({
      hasRecipe: true, hasModel: true, hasOutput: true, evidenceVerdict: 'redo',
    })).toBe('needs-redo');
    expect(resolveDramaShotProductionState({
      hasRecipe: true, hasModel: true, hasOutput: true, evidenceVerdict: 'approved',
    })).toBe('approved');
    expect(resolveDramaShotProductionState({
      hasRecipe: true, hasModel: true, externalAssetChanged: true,
    })).toBe('stale');
    expect(DRAMA_SHOT_PRODUCTION_STATE_LABEL.stale).toBe('已失效');
  });
});

describe('P2 批量队列与成本报表', () => {
  const key = 'drt-x';
  const tasks: Record<string, DramaExternalRenderTask[]> = {
    s1: [createDramaExternalRenderTask({ id: 't1', shotId: 's1', idempotencyKey: key })],
    s2: [transitionDramaExternalTask(
      transitionDramaExternalTask(
        createDramaExternalRenderTask({ id: 't2', shotId: 's2', idempotencyKey: key }),
        'running', { taskId: 'remote-2' },
      ),
      'failed', { error: '上游超时' },
    )],
    s3: [transitionDramaExternalTask(
      transitionDramaExternalTask(
        transitionDramaExternalTask(
          createDramaExternalRenderTask({ id: 't3', shotId: 's3', idempotencyKey: key, requestedDurationSec: 8 }),
          'running',
        ),
        'review',
      ),
      'completed', { actualCostCny: 4.8 },
    )],
  };

  it('恢复优先、失败按原幂等键重试、未经授权跳过', () => {
    const plan = planDramaExternalBatch({
      shotIds: ['s1', 's2', 's3', 's4'],
      tasksByShotId: tasks,
      approvedShotIds: ['s1', 's4'],
    });
    expect(plan.find((item) => item.shotId === 's1')?.action).toBe('resume');
    expect(plan.find((item) => item.shotId === 's2')?.action).toBe('retry');
    expect(plan.find((item) => item.shotId === 's3')?.action).toBe('skip');
    expect(plan.find((item) => item.shotId === 's4')?.action).toBe('submit');
  });

  it('超预算镜头跳过而不是静默重跑', () => {
    const plan = planDramaExternalBatch({
      shotIds: ['s1'],
      tasksByShotId: {},
      approvedShotIds: ['s1'],
      budgetRemainingCny: 1,
      estimatedCostByShotId: { s1: 5 },
    });
    expect(plan[0].action).toBe('skip');
    expect(plan[0].reason).toContain('预算');
  });

  it('提交结果未知的任务跳过自动重试，避免重复扣费', () => {
    const unknown = transitionDramaExternalTask(
      createDramaExternalRenderTask({ id: 'tu', shotId: 'su', idempotencyKey: key }),
      'failed',
      { submissionUnknown: true, traceId: 'trace-9' },
    );
    const plan = planDramaExternalBatch({
      shotIds: ['su'],
      tasksByShotId: { su: [unknown] },
      approvedShotIds: ['su'],
    });
    expect(plan[0].action).toBe('skip');
    expect(plan[0].reason).toContain('结果未知');
  });

  it('成本报表统计并标注缺失费用', () => {
    const report = buildDramaExternalCostReport(tasks.s3.concat(tasks.s2));
    expect(report.completedCount).toBe(1);
    expect(report.failedCount).toBe(1);
    expect(report.actualCostCny).toBe(4.8);
    expect(report.totalDurationSec).toBe(8);
    expect(report.notes.some((note) => note.includes('缺少实际费用'))).toBe(false);
  });
});

describe('连接器模板与产物回写', () => {
  it('LibTV 模板指向官方 Remote MCP，不硬编码模型名', () => {
    expect(LIBTV_CONNECTOR_TEMPLATE.url).toBe('https://mcp.liblib.tv/mcp');
    expect(LIBTV_CONNECTOR_TEMPLATE.auth.dynamicClientRegistration).toBe(true);
    expect(JSON.stringify(LIBTV_CONNECTOR_TEMPLATE)).not.toContain('HappyWan');
  });

  it('外部产物转换为 DramaOutput', () => {
    const task = transitionDramaExternalTask(
      transitionDramaExternalTask(
        createDramaExternalRenderTask({ id: 't9', shotId: 's1', idempotencyKey: 'k' }),
        'running', { taskId: 'remote-9', modelKey: 'm1' },
      ),
      'review',
    );
    const output = toDramaOutputFromExternalTask({ task, file: 'C:/out/v.mp4' });
    expect(output.kind).toBe('video');
    expect(output.model).toBe('m1');
    expect(output.file).toBe('C:/out/v.mp4');
    expect(output.note).toContain('remote-9');
  });
});

describe('normalizeDramaProject 兼容新字段', () => {
  it('保留 references / externalTasks / evidence，并放宽长镜头时长', () => {
    const base = normalizeDramaProject(asProjectInput({
      characters: [{ id: 'c1', name: '主角' }],
      scenes: [{ id: 'sc1', name: '场景' }],
      episodes: [{
        id: 'e1', no: 1, title: '第一集', shots: [{
          id: 'sh1', no: 1, title: '长镜头', duration: 45, shotSize: '全景', action: '追', dialogue: '',
          characterIds: ['c1'], sceneId: 'sc1', status: 'ready',
          references: [{ id: 'r1', role: 'first-frame', file: 'f.png', label: '首帧', required: false, source: 'generated' }],
          externalTasks: [{ id: 't1', shotId: 'sh1', engine: 'libtv', idempotencyKey: 'k', status: 'queued', createdAt: 1, updatedAt: 1 }],
          evidence: createDramaShotEvidence(),
        }],
      }],
    }));
    const shot = base?.episodes[0].shots[0];
    expect(shot?.duration).toBe(45);
    expect(shot?.references?.length).toBe(1);
    expect(shot?.externalTasks?.length).toBe(1);
    expect(shot?.evidence?.checklist.length).toBe(7);
    const invalid = normalizeDramaProject(asProjectInput({
      characters: [{ id: 'c1', name: '主角' }],
      scenes: [{ id: 'sc1', name: '场景' }],
      episodes: [{
        id: 'e1', no: 1, title: '第一集', shots: [{
          id: 'sh1', no: 1, title: '坏任务', duration: 3, shotSize: '全景', action: '', dialogue: '',
          characterIds: [], sceneId: 'sc1', status: 'draft',
          externalTasks: [{ id: 't2', shotId: 'sh1', engine: 'libtv', status: 'queued', createdAt: 1, updatedAt: 1 }],
        }],
      }],
    }));
    expect(invalid?.episodes[0].shots[0].externalTasks).toBeUndefined();
  });
});

describe('集级生产计划兼容新渲染模式', () => {
  it('既有 8 秒策略保持不变，长镜头由配方单独控制', () => {
    const project = normalizeDramaProject(asProjectInput({
      characters: [{ id: 'c1', name: '主角' }],
      scenes: [{ id: 'sc1', name: '场景' }],
      episodes: [{
        id: 'e1', no: 1, title: '第一集', shots: [{
          id: 'sh1', no: 1, title: '空镜', duration: 3, shotSize: '远景', action: '', dialogue: '',
          characterIds: [], sceneId: 'sc1', status: 'ready',
        }],
      }],
    }));
    const plan = buildDramaEpisodeProductionPlan(project!, project!.episodes[0]);
    expect(plan.decisions[0].mode).toBe('text-to-video');
    expect(plan.durationStrategy.maxSingleGenerationSec).toBe(8);
  });
});
