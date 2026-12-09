/**
 * P0/P1 验收：外部渲染任务网关（幂等提交、状态推进、产物回写、验收证据、批量与成本）。
 *
 * 真实文件落库（临时 DATA_DIR），不 mock drama-store：幂等与重启恢复这类性质
 * 只有走真读写才测得出来。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSeedDramaProjects,
  type DramaMediaReference,
  type DramaProject,
  type DramaReferenceRole,
} from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-external-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/drama-store.js');
let gateway: typeof import('../src/services/drama-external-render.js');

const PROJECT_ID = 'drama-wuyin-town';
const SHOT_ID = 'wuyin-shot-2';

const contract = {
  modelKey: 'dynamic-model-x',
  maxDurationSec: 30,
  maxReferences: 2,
  supportedReferenceRoles: ['first-frame', 'character-identity', 'scene'] as DramaReferenceRole[],
  supportsFirstFrame: true,
  nativeAudio: true,
  supportedLanguages: ['zh'],
  inputKinds: ['text', 'image'] as Array<'text' | 'image' | 'video' | 'audio'>,
  pricing: { currency: 'CNY' as const, perSecond: 0.6, source: 'provider-live' as const },
};

function makeReference(overrides: Partial<DramaMediaReference> & { id: string; role: DramaReferenceRole }): DramaMediaReference {
  return {
    label: overrides.id,
    required: false,
    source: 'project',
    file: `${overrides.id}.png`,
    ...overrides,
  };
}

/** 每个用例用独立 userId，互不干扰（drama-store 按用户分文件）。 */
function seedProject(userId: string): DramaProject {
  const project = createSeedDramaProjects()[0];
  project.proposals[0].recipe.engineRecipe = {
    engine: 'libtv',
    modelKey: 'recipe-model',
    pricing: { currency: 'CNY', perSecond: 0.6, source: 'provider-live' },
  };
  project.selectedProposalId = project.proposals[0].id;
  store.saveDramaProjects(userId, [project]);
  return project;
}

function shotOf(userId: string) {
  const project = store.getDramaProject(userId, PROJECT_ID)!;
  return project.episodes.flatMap((episode) => episode.shots).find((shot) => shot.id === SHOT_ID)!;
}

beforeAll(async () => {
  store = await import('../src/services/drama-store.js');
  gateway = await import('../src/services/drama-external-render.js');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows keeps handles briefly after the worker finishes.
  }
});

describe('外部渲染任务网关', () => {
  it('同一镜头同一参数重复提交只回读原任务，不重复发起付费生成', () => {
    const userId = 'u-ext-idempotent';
    seedProject(userId);
    const first = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    expect(first.resumed).toBe(false);
    expect(first.task.status).toBe('queued');
    expect(first.task.idempotencyKey).toMatch(/^drt-/);

    const second = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    expect(second.resumed).toBe(true);
    expect(second.task.id).toBe(first.task.id);
    expect(shotOf(userId).externalTasks).toHaveLength(1);
    // 请求里的幂等键原样传给执行层。
    expect(second.request.idempotencyKey).toBe(first.task.idempotencyKey);
  });

  it('时长超过模型单次上限时阻止并要求拆镜；上限内按请求时长提交', () => {
    const userId = 'u-ext-duration';
    seedProject(userId);
    // 45 秒不是硬编码能力：当前契约只支持 30 秒，必须在本地阻止并说明要拆镜。
    expect(() => gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      desiredMode: 'long-take-video',
      durationSec: 45,
      contract,
    })).toThrow(/拆镜/);
    expect(shotOf(userId).externalTasks).toBeUndefined();

    const result = gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      desiredMode: 'long-take-video',
      durationSec: 20,
      contract,
    });
    expect(result.request.durationSec).toBe(20);
    expect(result.request.mode).toBe('long-take-video');
    expect(result.request.longTake).toBe(true);
    expect(result.request.modelKey).toBe('dynamic-model-x');
  });

  it('参考数超过模型上限时在本地阻止并说明可删除项', () => {
    const userId = 'u-ext-blocked';
    seedProject(userId);
    const references: DramaMediaReference[] = [
      makeReference({ id: 'r1', role: 'first-frame', required: true }),
      makeReference({ id: 'r2', role: 'character-identity' }),
      makeReference({ id: 'r3', role: 'scene' }),
    ];
    let error: unknown;
    try {
      gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract, references });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(gateway.DramaExternalRenderBlockedError);
    const blocked = error as InstanceType<typeof gateway.DramaExternalRenderBlockedError>;
    expect(blocked.issues.some((issue) => issue.code === 'count-exceeded')).toBe(true);
    expect(blocked.removableReferenceIds).toEqual(expect.arrayContaining(['r2', 'r3']));
    expect(blocked.removableReferenceIds).not.toContain('r1');
    // 被阻止的提交不得落库任何任务。
    expect(shotOf(userId).externalTasks).toBeUndefined();
  });

  it('状态推进遵循白名单，并同步镜头状态', () => {
    const userId = 'u-ext-transition';
    seedProject(userId);
    const submitted = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    const running = gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'running',
      patch: { taskId: 'remote-task-1' },
    });
    expect(running.task.taskId).toBe('remote-task-1');
    expect(shotOf(userId).status).toBe('generating');
    // running 不能直接跳回 queued（防绕过与重复提交）。
    expect(() => gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'queued',
    })).toThrow(/不允许/);
  });

  it('产物回写镜头 outputs 并建立 7 项验收证据（有文件不等于完成）', () => {
    const userId = 'u-ext-complete';
    seedProject(userId);
    const submitted = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'running',
      patch: { taskId: 'remote-task-2' },
    });
    const done = gateway.completeDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      file: 'C:/out/shot2.mp4',
    });
    expect(done.task.status).toBe('review');
    expect(done.evidence.checklist).toHaveLength(7);
    expect(done.evidence.verdict).toBe('pending');

    const shot = shotOf(userId);
    expect(shot.outputs?.at(-1)?.file).toBe('C:/out/shot2.mp4');
    expect(shot.status).toBe('review');
    expect(shot.evidence?.checklist).toHaveLength(7);
  });

  it('验收证据：失败项触发重做，全部通过才算通过', () => {
    const userId = 'u-ext-review';
    seedProject(userId);
    const submitted = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    gateway.completeDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      file: 'C:/out/shot2.mp4',
    });

    const redo = gateway.reviewDramaShotEvidence({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      checklist: [{ key: 'identity', status: 'fail', note: '服装与参考不一致' }],
      reviewer: 'user',
      redoHint: '局部重做服装参考',
    });
    expect(redo.verdict).toBe('redo');
    expect(redo.failedKeys).toEqual(['identity']);
    expect(redo.productionState).toBe('needs-redo');

    const approved = gateway.reviewDramaShotEvidence({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      checklist: ['identity', 'action', 'emotion', 'space', 'audio', 'tech', 'cost'].map((key) => ({
        key: key as 'identity',
        status: 'pass' as const,
      })),
      reviewer: 'user',
    });
    expect(approved.verdict).toBe('approved');
    expect(approved.productionState).toBe('approved');
    expect(shotOf(userId).status).toBe('approved');
  });

  it('生产前确认单：实时价格、超预算标记与试拍/批量分开授权', () => {
    const userId = 'u-ext-confirm';
    seedProject(userId);
    const plan = gateway.buildDramaExternalRenderConfirmPlan({
      userId,
      projectId: PROJECT_ID,
      scope: 'episode',
      contract,
      budgetRemainingCny: 1,
    });
    expect(plan.engine).toBe('libtv');
    expect(plan.modelLabel).toBe('dynamic-model-x');
    expect(plan.authorizationScope).toBe('batch');
    expect(plan.budgetExceeded).toBe(true);
    expect(plan.pricingSource).toBe('provider-live');
    expect(plan.warnings.some((warning) => warning.includes('预算'))).toBe(true);

    const trial = gateway.buildDramaExternalRenderConfirmPlan({
      userId,
      projectId: PROJECT_ID,
      scope: 'shot',
      shotId: SHOT_ID,
      contract,
    });
    expect(trial.authorizationScope).toBe('trial-shot');
    expect(trial.shotCount).toBe(1);
  });

  it('批量队列恢复优先，成本报表保留费用证据缺口', () => {
    const userId = 'u-ext-batch';
    seedProject(userId);
    const submitted = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });

    const resume = gateway.planDramaExternalRenderBatch({ userId, projectId: PROJECT_ID });
    expect(resume.items.find((item) => item.shotId === SHOT_ID)?.action).toBe('resume');

    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'running',
      patch: { taskId: 'remote-task-3' },
    });
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'review',
    });
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'completed',
      patch: { actualCostCny: 4.8 },
    });

    const plan = gateway.planDramaExternalRenderBatch({ userId, projectId: PROJECT_ID });
    expect(plan.items.find((item) => item.shotId === SHOT_ID)?.action).toBe('skip');

    const report = gateway.reportDramaExternalRenderCost({ userId, projectId: PROJECT_ID });
    expect(report.taskCount).toBe(1);
    expect(report.completedCount).toBe(1);
    expect(report.actualCostCny).toBe(4.8);
    expect(report.unknownActualCostCount).toBe(0);
  });

  it('重启后仍能读到原任务与失败原因', () => {
    const userId = 'u-ext-restart';
    seedProject(userId);
    const submitted = gateway.submitDramaExternalRender({ userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract });
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'running',
      patch: { taskId: 'remote-task-4' },
    });
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: submitted.task.id,
      status: 'failed',
      patch: { error: '上游超时' },
    });

    // 重新从磁盘读（模拟应用重启），任务与失败原因仍在镜头下。
    const reloaded = shotOf(userId);
    expect(reloaded.externalTasks?.[0].status).toBe('failed');
    expect(reloaded.externalTasks?.[0].error).toBe('上游超时');
    expect(reloaded.externalTasks?.[0].taskId).toBe('remote-task-4');

    // 失败任务按原幂等键重试，不产生新幂等键。
    const retry = gateway.planDramaExternalRenderBatch({ userId, projectId: PROJECT_ID });
    const item = retry.items.find((entry) => entry.shotId === SHOT_ID)!;
    expect(item.action).toBe('retry');
    expect(item.idempotencyKey).toBe(submitted.task.idempotencyKey);
  });
});
