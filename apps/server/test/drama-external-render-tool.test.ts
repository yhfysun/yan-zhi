/**
 * P0 接线验收：drama_project 的外部渲染 op 真的能从工具层走到网关。
 *
 * 只验证接线（参数解析 → 网关 → JSON 结果），业务语义由 drama-external-render.test.ts 覆盖。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSeedDramaProjects, type DramaReferenceRole } from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-external-tool-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/drama-store.js');
let executor: typeof import('../src/mcp/api-tool-executor.js');

const USER = 'u-ext-tool';
const PROJECT_ID = 'drama-wuyin-town';
const SHOT_ID = 'wuyin-shot-2';

const contract = {
  modelKey: 'dynamic-model-x',
  maxDurationSec: 30,
  maxReferences: 4,
  supportedReferenceRoles: ['first-frame', 'character-identity', 'scene'] as DramaReferenceRole[],
  supportsFirstFrame: true,
  nativeAudio: true,
  supportedLanguages: ['zh'],
  pricing: { currency: 'CNY' as const, perSecond: 0.6, source: 'provider-live' as const },
};

function parse(result: { content?: unknown }): any {
  const content = result.content as Array<{ type: string; text?: string }> | undefined;
  const text = content?.map((item) => item.text || '').join('\n') || '';
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

beforeAll(async () => {
  store = await import('../src/services/drama-store.js');
  executor = await import('../src/mcp/api-tool-executor.js');
  const project = createSeedDramaProjects()[0];
  project.proposals[0].recipe.engineRecipe = { engine: 'libtv', modelKey: 'recipe-model' };
  project.selectedProposalId = project.proposals[0].id;
  store.saveDramaProjects(USER, [project]);
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows keeps handles briefly after the worker finishes.
  }
});

describe('drama_project 外部渲染 op', () => {
  it('submit → update → complete → review_evidence → cost_report 全链路可用', async () => {
    const submitted = parse(await executor.dramaProjectTool({
      op: 'external_render_submit',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
    }, USER));
    expect(submitted.ok).toBe(true);
    expect(submitted.resumed).toBe(false);
    const taskId = submitted.task.id as string;

    // 同一参数再次提交只回读原任务。
    const again = parse(await executor.dramaProjectTool({
      op: 'external_render_submit',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
    }, USER));
    expect(again.resumed).toBe(true);
    expect(again.task.id).toBe(taskId);

    const running = parse(await executor.dramaProjectTool({
      op: 'external_render_update',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId,
      taskStatus: 'running',
      taskPatch: { taskId: 'remote-1' },
    }, USER));
    expect(running.task.status).toBe('running');
    expect(running.task.taskId).toBe('remote-1');

    const completed = parse(await executor.dramaProjectTool({
      op: 'external_render_complete',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      taskId,
      file: 'C:/out/shot2.mp4',
    }, USER));
    expect(completed.task.status).toBe('review');
    expect(completed.evidence.checklist).toHaveLength(7);

    const review = parse(await executor.dramaProjectTool({
      op: 'review_evidence',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      checklist: [{ key: 'identity', status: 'fail', note: '服装不一致' }],
      reviewer: 'user',
    }, USER));
    expect(review.verdict).toBe('redo');
    expect(review.failedKeys).toEqual(['identity']);

    const report = parse(await executor.dramaProjectTool({ op: 'cost_report', projectId: PROJECT_ID }, USER));
    expect(report.report.taskCount).toBe(1);

    const refresh = parse(await executor.dramaProjectTool({
      op: 'external_render_refresh',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
    }, USER));
    expect(refresh.ok).toBe(true);
    expect(refresh.refreshed).toBeGreaterThanOrEqual(0);
  });

  it('参考数超限时返回可行动的被阻止结果，而不是发起生成', async () => {
    const blocked = parse(await executor.dramaProjectTool({
      op: 'external_render_submit',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract: { ...contract, maxReferences: 1 },
      references: [
        { id: 'r1', role: 'first-frame', label: '首帧', required: true, source: 'generated', file: 'a.png' },
        { id: 'r2', role: 'scene', label: '场景', required: false, source: 'project', file: 'b.png' },
      ],
    }, USER));
    expect(blocked.ok).toBe(false);
    expect(blocked.blocked).toBe(true);
    expect(blocked.removableReferenceIds).toContain('r2');
  });

  it('production_confirm 与 batch_plan 返回确认单与队列计划', async () => {
    const plan = parse(await executor.dramaProjectTool({
      op: 'production_confirm',
      projectId: PROJECT_ID,
      scope: 'episode',
      contract,
      budgetRemainingCny: 1,
    }, USER));
    expect(plan.plan.engine).toBe('libtv');
    expect(plan.plan.budgetExceeded).toBe(true);
    expect(plan.plan.authorizationScope).toBe('batch');

    const batch = parse(await executor.dramaProjectTool({
      op: 'batch_plan',
      projectId: PROJECT_ID,
    }, USER));
    expect(Array.isArray(batch.items)).toBe(true);
    expect(batch.items.some((item: { shotId: string }) => item.shotId === SHOT_ID)).toBe(true);
  });

  it('未知 op 给出包含新 op 的可行动错误', async () => {
    const result = parse(await executor.dramaProjectTool({ op: 'nope', projectId: PROJECT_ID }, USER));
    expect(String(result.raw || '')).toContain('external_render_submit');
    expect(String(result.raw || '')).toContain('external_render_dispatch');
    expect(String(result.raw || '')).toContain('engine_status');
    expect(String(result.raw || '')).toContain('video_generate');
    expect(String(result.raw || '')).toContain('canvas_build');
  });
});
