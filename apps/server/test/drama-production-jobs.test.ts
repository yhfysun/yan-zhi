import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSeedDramaProjects } from '@yan-zhi/shared';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-jobs-'));
process.env.DATA_DIR = dataDir;

let db: typeof import('../src/db.js')['db'];
let store: typeof import('../src/services/drama-store.js');
let jobs: typeof import('../src/services/background-jobs.js');
let production: typeof import('../src/services/drama-production-jobs.js');

const USER = 'guest';
const CONV = 'conv_drama_job';

beforeAll(async () => {
  ({ db } = await import('../src/db.js'));
  store = await import('../src/services/drama-store.js');
  jobs = await import('../src/services/background-jobs.js');
  production = await import('../src/services/drama-production-jobs.js');
  db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(USER, 'guest-drama-job', '!test-no-login', 0);
  db.prepare(
    'INSERT OR IGNORE INTO conversation (id, user_id, title, permission_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(CONV, USER, 'AI 导演队列测试', 'default', 0, 0);
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may keep the SQLite handle briefly after the worker exits.
  }
});

describe('AI 导演制片队列', () => {
  it('创建持久任务并把 jobId 写回作品派发记录', () => {
    const project = createSeedDramaProjects()[0];
    project.productionHandoff = {
      id: 'handoff-queue-1',
      episodeId: project.episodes[0].id,
      channel: 'agent',
      tier: 'balanced',
      estimatedCost: 8,
      status: 'dispatched',
      conversationId: CONV,
      error: '上一次任务失败',
      createdAt: 1,
      updatedAt: 1,
    };
    store.saveDramaProjects(USER, [project]);

    const job = production.createDramaProductionJob({
      userId: USER,
      projectId: project.id,
      episodeId: project.episodes[0].id,
      handoffId: 'handoff-queue-1',
      conversationId: CONV,
      title: '第 1 集 · 雾中的车票',
      budgetCny: 8,
      modelLabel: 'agnes 3.0 Flash',
    });

    expect(job.kind).toBe('drama_production');
    expect(job.status).toBe('queued');
    expect(job.wakePolicy).toBe('silent');
    expect(job.controlCapabilities).toEqual({ pause: false, resume: false, cancel: true });
    expect(job.spec).toEqual(expect.objectContaining({
      dramaProjectId: project.id,
      episodeId: project.episodes[0].id,
      handoffId: 'handoff-queue-1',
      budgetCny: 8,
    }));

    const saved = store.getDramaProject(USER, project.id)!;
    expect(saved.productionHandoff).toEqual(expect.objectContaining({
      jobId: job.id,
      status: 'dispatched',
    }));
    expect(saved.productionHandoff?.error).toBeUndefined();
  });

  it('按镜头状态和产物计算真实进度、费用并同步到作品', () => {
    const project = store.listDramaProjects(USER)[0];
    const episode = project.episodes[0];
    episode.shots[0].status = 'approved';
    episode.shots[0].outputs = [{
      id: 'out-shot-1',
      kind: 'image',
      file: 'C:/output/shot-1.png',
      createdAt: 2,
    }];
    delete project.productionHandoff!.costCny;
    project.productionHandoff!.status = 'producing';
    const savedProject = store.upsertDramaProject(USER, project);
    const job = jobs.listBackgroundJobs({ userId: USER, kind: 'drama_production', limit: 10 })[0];
    db.prepare(`
      INSERT OR REPLACE INTO conversation_usage
        (conversation_id, user_id, input_tokens, output_tokens, cost_cny, updated_at)
      VALUES (?, ?, 10, 20, ?, ?)
    `).run(CONV, USER, 3.25, Date.now());

    const synced = production.syncDramaProductionJobFromProject(job.id, savedProject);
    expect(synced?.progress).toBeGreaterThan(0);
    expect(synced?.result).toEqual(expect.objectContaining({
      costCny: 3.25,
      completedShots: expect.any(Number),
      totalShots: episode.shots.length,
    }));
    const handoff = store.getDramaProject(USER, project.id)?.productionHandoff;
    expect(handoff?.completedShots).toBeGreaterThan(0);
    expect(handoff?.totalShots).toBe(episode.shots.length);
    expect(handoff?.costCny).toBe(3.25);
  });

  it('没有活动 LLM 任务时取消队列也会终止后台任务并回写作品', async () => {
    const project = store.listDramaProjects(USER)[0];
    const job = jobs.listBackgroundJobs({ userId: USER, kind: 'drama_production', limit: 10 })[0];

    const result = await production.controlDramaProductionJob(job, 'cancel');
    expect(result.ok).toBe(true);
    expect(jobs.getBackgroundJob(job.id, USER)?.status).toBe('cancelled');
    expect(store.getDramaProject(USER, project.id)?.productionHandoff?.status).toBe('cancelled');
  });

  it('监控 LLM 任务完成态后把制片任务收敛为 completed', () => {
    const project = createSeedDramaProjects()[0];
    project.productionHandoff = {
      id: 'handoff-queue-complete',
      episodeId: project.episodes[0].id,
      channel: 'agent',
      tier: 'balanced',
      estimatedCost: 8,
      status: 'dispatched',
      conversationId: CONV,
      createdAt: 2,
      updatedAt: 2,
    };
    store.saveDramaProjects(USER, [project]);
    const job = production.createDramaProductionJob({
      userId: USER,
      projectId: project.id,
      episodeId: project.episodes[0].id,
      handoffId: 'handoff-queue-complete',
      conversationId: CONV,
      title: '完成态同步',
      budgetCny: 8,
    });
    db.prepare(`
      INSERT OR REPLACE INTO llm_task
        (id, user_id, conversation_id, origin, status, step, error, created_at, updated_at)
      VALUES (?, ?, ?, 'chat', 'completed', 3, NULL, ?, ?)
    `).run('task_drama_completed', USER, CONV, Date.now(), Date.now());

    const refreshed = production.refreshDramaProductionJob(job);
    expect(refreshed?.status).toBe('completed');
    expect(store.getDramaProject(USER, project.id)?.productionHandoff?.status).toBe('completed');
  });

  it('服务重启遗留的中断任务转为可继续，而不是直接丢掉队列', () => {
    const project = createSeedDramaProjects()[0];
    project.productionHandoff = {
      id: 'handoff-queue-resume',
      episodeId: project.episodes[0].id,
      channel: 'agent',
      tier: 'balanced',
      estimatedCost: 8,
      status: 'dispatched',
      conversationId: CONV,
      createdAt: 3,
      updatedAt: 3,
    };
    store.saveDramaProjects(USER, [project]);
    const job = production.createDramaProductionJob({
      userId: USER,
      projectId: project.id,
      episodeId: project.episodes[0].id,
      handoffId: 'handoff-queue-resume',
      conversationId: CONV,
      title: '重启后续跑',
      budgetCny: 8,
    });
    db.prepare(`
      INSERT OR REPLACE INTO llm_task
        (id, user_id, conversation_id, origin, status, step, error, params_json, created_at, updated_at)
      VALUES (?, ?, ?, 'chat', 'interrupted', 4, ?, ?, ?, ?)
    `).run(
      'task_drama_interrupted',
      USER,
      CONV,
      '服务重启，任务被中断',
      JSON.stringify({ platformId: 'p_test', modelId: 'm_test', agentId: 'a_test' }),
      Date.now(),
      Date.now(),
    );

    const refreshed = production.refreshDramaProductionJob(job);
    expect(refreshed?.status).toBe('paused');
    expect(refreshed?.controlCapabilities).toEqual({ pause: false, resume: true, cancel: true });
    expect(store.getDramaProject(USER, project.id)?.productionHandoff?.status).toBe('paused');
  });
});
