import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createSeedDramaProjects,
  type DramaExternalEngineId,
  type DramaProject,
  type DramaReferenceRole,
} from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-media-engine-dispatch-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/drama-store.js');
let gateway: typeof import('../src/services/drama-external-render.js');
let mediaHub: typeof import('../src/services/media-engine-gateway.js');

const USER = 'u-media-dispatch';
const PROJECT_ID = 'drama-wuyin-town';
const SHOT_ID = 'wuyin-shot-2';

const contract = {
  modelKey: 'dynamic-model',
  maxDurationSec: 30,
  maxReferences: 4,
  supportedReferenceRoles: ['first-frame', 'scene', 'character-identity'] as DramaReferenceRole[],
  supportsFirstFrame: true,
  nativeAudio: true,
  supportedLanguages: ['zh'],
  inputKinds: ['text', 'image'] as Array<'text' | 'image' | 'video' | 'audio'>,
};

function seedProject(userId: string, engine: DramaExternalEngineId): DramaProject {
  const project = createSeedDramaProjects()[0];
  project.proposals[0].recipe.engineRecipe = { engine, modelKey: 'dynamic-model' };
  project.selectedProposalId = project.proposals[0].id;
  store.saveDramaProjects(userId, [project]);
  return project;
}

function adapter(
  id: DramaExternalEngineId,
  overrides: Partial<import('../src/services/media-engine-gateway.js').MediaEngineAdapter> = {},
) {
  return {
    id,
    probe: vi.fn(async () => ({ engine: id, status: 'ready' as const, detail: 'ok', guidance: [] })),
    discoverModels: vi.fn(async () => []),
    submit: vi.fn(async () => ({ ok: true, taskId: 'remote-default', status: 'queued' as const })),
    poll: vi.fn(async () => ({ ok: true, taskId: 'remote-default', status: 'running' as const })),
    ...overrides,
  };
}

function registry(libtv: ReturnType<typeof adapter>, happywan: ReturnType<typeof adapter>) {
  return { libtv, happywan } as unknown as import('../src/services/media-engine-gateway.js').MediaEngineRegistry;
}

beforeAll(async () => {
  store = await import('../src/services/drama-store.js');
  gateway = await import('../src/services/drama-external-render.js');
  mediaHub = await import('../src/services/media-engine-gateway.js');
});

afterAll(() => {
  try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch {}
});

describe('统一媒体引擎真实 dispatch / refresh', () => {
  it('确认后真实提交一次；重复确认只回读；refresh 下载产物并建立验收证据', async () => {
    const userId = 'u-dispatch-once';
    seedProject(userId, 'libtv');
    const submit = vi.fn(async () => ({
      ok: true,
      taskId: 'remote-1',
      nodeId: 'node-1',
      projectId: 'remote-project',
      status: 'queued' as const,
    }));
    const poll = vi.fn(async () => ({
      ok: true,
      taskId: 'remote-1',
      status: 'completed' as const,
      outputFile: 'C:/out/shot2.mp4',
      actualCostCny: 2.4,
    }));
    const libtv = adapter('libtv', { submit, poll });
    const happywan = adapter('happywan');
    const reg = registry(libtv, happywan);

    const first = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, reg);
    expect(first.dispatched).toBe(true);
    expect(first.task.engine).toBe('libtv');
    expect(first.task.taskId).toBe('remote-1');
    expect(first.task.nodeId).toBe('node-1');
    expect(first.task.status).toBe('queued');
    expect(submit).toHaveBeenCalledTimes(1);

    const second = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, reg);
    expect(second.resumed).toBe(true);
    expect(second.dispatched).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);

    const refreshed = await gateway.refreshDramaExternalRenderTasks({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID,
    }, reg);
    expect(refreshed.completed).toBe(1);
    const shot = refreshed.project.episodes.flatMap((episode) => episode.shots)
      .find((item) => item.id === SHOT_ID)!;
    expect(shot.outputs?.at(-1)?.file).toBe('C:/out/shot2.mp4');
    expect(shot.externalTasks?.[0].status).toBe('review');
    expect(shot.externalTasks?.[0].actualCostCny).toBe(2.4);
    expect(shot.evidence?.checklist).toHaveLength(7);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('HappyWan 配方自动选择 happywan 适配器，而不是默认 LibTV', async () => {
    const userId = 'u-dispatch-happywan';
    seedProject(userId, 'happywan');
    const submit = vi.fn(async () => ({
      ok: true,
      taskId: 'hw-1',
      status: 'queued' as const,
    }));
    const libtv = adapter('libtv');
    const happywan = adapter('happywan', { submit });

    const result = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, registry(libtv, happywan));
    expect(result.task.engine).toBe('happywan');
    expect(result.task.taskId).toBe('hw-1');
    expect(happywan.submit).toHaveBeenCalledTimes(1);
    expect(libtv.submit).not.toHaveBeenCalled();
  });

  it('提交结果未知时持久化拦截标记；同一幂等键再次确认不会自动重提', async () => {
    const userId = 'u-dispatch-unknown';
    seedProject(userId, 'happywan');
    const submit = vi.fn(async () => ({
      ok: false,
      outcomeUnknown: true,
      traceId: 'trace-9',
      error: '上游结果未知，可能已受理',
    }));
    const reg = registry(adapter('libtv'), adapter('happywan', { submit }));

    await expect(gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, reg)).rejects.toThrow(/结果未知/);

    const failed = store.getDramaProject(userId, PROJECT_ID)!.episodes
      .flatMap((episode) => episode.shots).find((item) => item.id === SHOT_ID)!;
    expect(failed.externalTasks?.[0].submissionUnknown).toBe(true);
    expect(failed.externalTasks?.[0].traceId).toBe('trace-9');

    const again = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract, retryFailed: true,
    }, reg);
    expect(again.resumed).toBe(true);
    expect(again.dispatched).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('失败任务只有显式 retryFailed 才重新提交，普通重复确认只回读', async () => {
    const userId = 'u-dispatch-explicit-retry';
    seedProject(userId, 'libtv');
    let counter = 0;
    const submit = vi.fn(async () => ({
      ok: true,
      taskId: `remote-${++counter}`,
      status: 'queued' as const,
    }));
    const reg = registry(adapter('libtv', { submit }), adapter('happywan'));

    const first = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, reg);
    gateway.updateDramaExternalRenderTask({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId: first.task.id,
      status: 'failed',
      patch: { error: '临时错误' },
    });

    const passive = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract,
    }, reg);
    expect(passive.dispatched).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);

    const explicit = await gateway.dispatchDramaExternalRender({
      userId, projectId: PROJECT_ID, shotId: SHOT_ID, contract, retryFailed: true,
    }, reg);
    expect(explicit.dispatched).toBe(true);
    expect(explicit.task.status).toBe('queued');
    expect(explicit.task.taskId).toBe('remote-2');
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('媒体引擎注册表可注入探针/模型发现，默认入口不硬编码供应商', async () => {
    const libtv = adapter('libtv', {
      probe: vi.fn(async () => ({ engine: 'libtv', status: 'needs_auth' as const, detail: '未授权', guidance: [] })),
      discoverModels: vi.fn(async () => [{ modelKey: 'm1', maxDurationSec: 10, maxReferences: 2, supportedReferenceRoles: [], nativeAudio: false, supportedLanguages: [], inputKinds: ['text'], contractSource: 'provider-live' as const }]),
    });
    const reg = registry(libtv, adapter('happywan'));
    const probe = await mediaHub.probeMediaEngine('libtv', USER, reg);
    expect(probe.status).toBe('needs_auth');
    const models = await mediaHub.discoverMediaEngineModels('libtv', USER, {}, reg);
    expect(models[0].modelKey).toBe('m1');
  });
});
