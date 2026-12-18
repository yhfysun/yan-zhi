import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCareerRouter } from '../src/career/routes.js';
import { db } from '../src/db.js';

let server: Server;
let baseUrl = '';
let userId = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '512kb' }));
  app.use('/api/career', createCareerRouter(
    (req, _res, next) => {
      (req as typeof req & { user: { userId: string } }).user = { userId };
      next();
    },
    {
      evaluateWithAi: async (_owner, jobId) => ({
        id: jobId,
        evaluationSource: 'ai',
        evaluationVersion: 'career-ai-v1',
      }),
      generateApplication: async (owner, jobId, kind, claimIds) => ({
        id: `generated-${owner}-${jobId}`,
        jobId,
        kind,
        claimIds,
        content: '生成草稿',
      }),
      autoSyncJobs: async (_owner, syncOptions) => ({
        jobs: [],
        imported: 2,
        duplicates: 3,
        skipped: 1,
        queries: [syncOptions.query || '目标岗位'],
        sourceIds: [syncOptions.sourceId || 'ncss'],
        errors: [],
        syncedAt: 1,
      }),
      recommendJobs: async (_owner, recommendOptions) => ({
        items: [{
          sourceId: 'ncss',
          sourceName: '国家大学生就业服务平台',
          externalId: 'rec-1',
          company: '知行智能',
          title: 'AI 平台工程师',
          location: '上海',
          salary: '35-50K',
          education: '本科',
          industry: '企业软件',
          tags: ['Agent'],
          publishedAt: 1,
          detailUrl: 'https://example.com/job',
          fetchedAt: 1,
          matchScore: 90,
          matchReasons: ['命中 Agent'],
          ai: {
            fitScore: 90,
            fitLevel: 'strong',
            reason: 'Agent 平台经历直接对口。',
            gaps: [],
            nextStep: '打开详情核对 JD。',
            model: 'test-model',
          },
        }],
        summary: '推荐平台方向',
        model: 'test-model',
        generatedAt: 1,
        candidateCount: recommendOptions?.refresh ? 8 : 16,
        profileConfigured: true,
      }),
    },
  ));
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/career`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function api(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

describe('求职工作台 API', () => {
  it('requires explicit consent before AI job recommendations', async () => {
    userId = `career-recommend-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const denied = await api('/recommendations', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(denied.status).toBe(422);
    expect(denied.body.error.code).toBe('AI_CONSENT_REQUIRED');

    const allowed = await api('/recommendations', {
      method: 'POST',
      body: JSON.stringify({ consent: true, refresh: true }),
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body.data).toMatchObject({
      summary: '推荐平台方向',
      model: 'test-model',
      candidateCount: 8,
    });
    expect(allowed.body.data.items[0].ai.fitScore).toBe(90);
  });

  it('auto-syncs target-role jobs without requiring manual selection', async () => {
    userId = `career-auto-sync-${Date.now()}`;
    const synced = await api('/auto-sync', {
      method: 'POST',
      body: JSON.stringify({ query: 'Java 平台工程师', sourceId: 'ncss', refresh: true }),
    });
    expect(synced.status).toBe(200);
    expect(synced.body.data).toMatchObject({
      imported: 2,
      duplicates: 3,
      queries: ['Java 平台工程师'],
    });
  });

  it('persists profile, jobs, evaluation, resumes and stories for the signed-in user', async () => {
    userId = `career-api-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const profile = await api('/profile', {
      method: 'PUT',
      body: JSON.stringify({
        headline: '高级后端工程师',
        targetRoles: ['高级后端工程师', '平台工程师'],
        locations: ['上海', '杭州'],
        experiences: [
          {
            id: 'exp-1',
            company: '知行智能',
            role: '高级后端工程师',
            period: '2020 - 2023',
            description: '平台与模型网关',
          },
          {
            id: 'exp-2',
            company: '远川科技',
            role: '平台工程师',
            period: '2023 - 至今',
            description: '容量治理',
          },
        ],
        skills: ['Java', 'Agent'],
        salaryFloor: 30,
      }),
    });
    expect(profile.status).toBe(200);
    expect(profile.body.data.headline).toBe('高级后端工程师');
    expect(profile.body.data.targetRoles).toEqual(['高级后端工程师', '平台工程师']);
    expect(profile.body.data.locations).toEqual(['上海', '杭州']);
    expect(profile.body.data.experiences).toHaveLength(2);

    const created = await api('/jobs', {
      method: 'POST',
      body: JSON.stringify({
        id: 'job-1',
        company: '知行智能',
        title: 'AI 应用平台高级后端工程师',
        location: '上海',
        workMode: '混合办公',
        salary: '35-50K',
        source: '官方招聘页',
        jdText: '负责 Java Agent 平台与模型路由，要求分布式系统经验。',
        status: 'review',
      }),
    });
    expect(created.status).toBe(201);
    expect(created.body.data.id).toBe('job-1');

    const evaluated = await api('/jobs/job-1/evaluate', { method: 'POST' });
    expect(evaluated.status).toBe(200);
    expect(evaluated.body.data.evaluationVersion).toBe('career-rules-v1');
    expect(evaluated.body.data.score).toBeGreaterThan(0);
    expect(evaluated.body.data.gates).toHaveLength(3);

    const resume = await api('/resumes', {
      method: 'POST',
      body: JSON.stringify({
        jobId: 'job-1',
        company: '知行智能',
        jobTitle: 'AI 应用平台高级后端工程师',
        headline: '高级后端工程师',
        summary: '基于真实证据的概述',
        bullets: [{ id: 'b1', text: '设计 Agent 平台', claimIds: ['CLM-021'] }],
      }),
    });
    expect(resume.status).toBe(201);

    const story = await api('/stories', {
      method: 'POST',
      body: JSON.stringify({
        title: '统一模型网关',
        result: '成本下降 18%',
        tags: ['平台', '成本'],
        situation: '供应商分散',
        task: '统一入口',
        action: '设计路由',
        reflection: '先建立评测',
      }),
    });
    expect(story.status).toBe(201);

    const claim = await api('/claims', {
      method: 'POST',
      body: JSON.stringify({
        title: '模型路由',
        detail: '统一 4 家模型供应商接口，降低 18% 推理成本。',
        source: '主简历 · 项目经历',
        strength: 'strong',
        allowedIn: ['resume', 'interview'],
      }),
    });
    expect(claim.status).toBe(201);

    const bootstrap = await api('/bootstrap');
    expect(bootstrap.status).toBe(200);
    expect(bootstrap.body.data.jobs).toHaveLength(1);
    expect(bootstrap.body.data.resumeVersions).toHaveLength(1);
    expect(bootstrap.body.data.stories).toHaveLength(1);
    expect(bootstrap.body.data.claims).toHaveLength(1);

    const deletedClaim = await api(`/claims/${claim.body.data.id}`, { method: 'DELETE' });
    expect(deletedClaim.status).toBe(200);
    const claimsAfterDelete = await api('/claims');
    expect(claimsAfterDelete.body.data).toEqual([]);
  });

  it('keeps records isolated between users and validates oversized input', async () => {
    userId = `career-owner-${Date.now()}`;
    await api('/jobs', {
      method: 'POST',
      body: JSON.stringify({ id: 'private-job', company: 'A', title: '私有岗位', status: 'review' }),
    });

    userId = `career-other-${Date.now()}`;
    const other = await api('/jobs/private-job');
    expect(other.status).toBe(404);

    const invalid = await api('/jobs', {
      method: 'POST',
      body: JSON.stringify({ id: 'huge', company: 'A', title: 'B', jdText: 'x'.repeat(31000) }),
    });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('supports paginated job lists', async () => {
    userId = `career-list-${Date.now()}`;
    for (let index = 0; index < 3; index += 1) {
      await api('/jobs', {
        method: 'POST',
        body: JSON.stringify({
          id: `job-${index}`,
          company: '分页公司',
          title: `岗位 ${index}`,
          status: index === 0 ? 'applied' : 'review',
        }),
      });
    }
    const list = await api('/jobs?page=2&pageSize=2');
    expect(list.status).toBe(200);
    expect(list.body.pagination).toEqual({
      page: 2,
      pageSize: 2,
      totalItems: 3,
      totalPages: 2,
    });
    expect(list.body.data).toHaveLength(1);

    const batch = await api('/jobs/evaluate-batch', {
      method: 'POST',
      body: JSON.stringify({ ids: ['job-0', 'job-1', 'job-2'] }),
    });
    expect(batch.status).toBe(200);
    expect(batch.body.data.evaluated).toBe(3);
    expect(batch.body.data.failed).toBe(0);
    expect(batch.body.data.jobs).toHaveLength(3);
  });

  it('exports, reimports and clears the career data archive', async () => {
    userId = `career-archive-${Date.now()}`;
    await api('/profile', {
      method: 'PUT',
      body: JSON.stringify({ headline: '归档测试', skills: ['Java'] }),
    });
    await api('/claims', {
      method: 'POST',
      body: JSON.stringify({
        id: 'archive-claim',
        title: '归档证据',
        detail: '可核验的证据内容',
        source: '测试来源',
        strength: 'strong',
      }),
    });
    const exported = await api('/export');
    expect(exported.status).toBe(200);
    expect(exported.body.data.claims).toHaveLength(1);

    userId = `career-archive-import-${Date.now()}`;
    const imported = await api('/import', {
      method: 'POST',
      body: JSON.stringify(exported.body.data),
    });
    expect(imported.status).toBe(200);
    expect(imported.body.data.profile.headline).toBe('归档测试');
    expect(imported.body.data.claims).toHaveLength(1);

    const cleared = await api('/data', { method: 'DELETE' });
    expect(cleared.status).toBe(200);
    const after = await api('/bootstrap');
    expect(after.body.data.jobs).toEqual([]);
    expect(after.body.data.claims).toEqual([]);
  });

  it('runs structured AI evaluation, fact checks, application drafts, reminders and encrypted storage', async () => {
    userId = `career-advanced-${Date.now()}`;
    await api('/profile', {
      method: 'PUT',
      body: JSON.stringify({ skills: ['Java', 'Agent'] }),
    });
    const claim = await api('/claims', {
      method: 'POST',
      body: JSON.stringify({
        id: 'advanced-claim',
        title: '模型路由',
        detail: '参与统一 4 家模型供应商接口，推理成本下降 18%。',
        source: '主简历',
        strength: 'strong',
        allowedIn: ['resume', 'cover', 'email', 'interview'],
      }),
    });
    expect(claim.status).toBe(201);
    await api('/jobs', {
      method: 'POST',
      body: JSON.stringify({
        id: 'advanced-job',
        company: '深核科技',
        title: 'AI 平台工程师',
        status: 'review',
        jdText: '负责 Java Agent 平台与模型路由。',
      }),
    });

    const rejectedAi = await api('/jobs/advanced-job/evaluate-ai', {
      method: 'POST',
      body: JSON.stringify({ consent: false }),
    });
    expect(rejectedAi.status).toBe(422);
    expect(rejectedAi.body.error.code).toBe('AI_CONSENT_REQUIRED');

    const ai = await api('/jobs/advanced-job/evaluate-ai', {
      method: 'POST',
      body: JSON.stringify({ consent: true }),
    });
    expect(ai.status).toBe(200);
    expect(ai.body.data.evaluationSource).toBe('ai');

    const verified = await api('/resumes/verify', {
      method: 'POST',
      body: JSON.stringify({
        summary: '平台工程经验',
        bullets: [{
          id: 'bullet-1',
          text: '参与统一 4 家模型供应商接口，推理成本下降 18%。',
          claimIds: ['advanced-claim'],
        }],
      }),
    });
    expect(verified.status).toBe(200);
    expect(verified.body.data.passed).toBe(true);

    const unsupported = await api('/resumes/verify', {
      method: 'POST',
      body: JSON.stringify({
        summary: '',
        bullets: [{
          id: 'bullet-2',
          text: '负责统一 7 家模型供应商接口。',
          claimIds: ['advanced-claim'],
        }],
      }),
    });
    expect(unsupported.body.data.passed).toBe(false);
    expect(unsupported.body.data.issues.some((item: any) => item.code === 'unsupported_metric')).toBe(true);

    const template = await api('/applications/template', {
      method: 'POST',
      body: JSON.stringify({ jobId: 'advanced-job', kind: 'cover' }),
    });
    expect(template.status).toBe(200);
    expect(template.body.data.claimIds).toContain('advanced-claim');

    const application = await api('/applications', {
      method: 'POST',
      body: JSON.stringify({
        jobId: 'advanced-job',
        company: '深核科技',
        jobTitle: 'AI 平台工程师',
        kind: 'cover',
        subject: '求职信',
        content: '参与统一 4 家模型供应商接口，推理成本下降 18%。',
        claimIds: ['advanced-claim'],
      }),
    });
    expect(application.status).toBe(201);
    expect(application.body.data.status).toBe('verified');

    const generated = await api('/applications/generate', {
      method: 'POST',
      body: JSON.stringify({
        jobId: 'advanced-job',
        kind: 'email',
        claimIds: ['advanced-claim'],
        consent: true,
      }),
    });
    expect(generated.status).toBe(200);
    expect(generated.body.data.kind).toBe('email');

    const dueAt = Date.now() - 1000;
    await api('/jobs/advanced-job', {
      method: 'PATCH',
      body: JSON.stringify({
        nextAction: '发送补充材料',
        nextActionAt: dueAt,
        timeline: [{ id: 'follow-1', type: 'follow-up', at: dueAt, note: '发送补充材料' }],
      }),
    });
    const due = await api('/reminders/due');
    expect(due.status).toBe(200);
    expect(due.body.data.items).toHaveLength(1);
    expect(due.body.data.items[0].jobId).toBe('advanced-job');
    const ack = await api('/reminders/ack', {
      method: 'POST',
      body: JSON.stringify({ ids: [due.body.data.items[0].id] }),
    });
    expect(ack.body.data.acknowledged).toBe(1);
    expect((await api('/reminders/due')).body.data.items).toEqual([]);

    const raw = db.prepare(
      'SELECT job_json FROM career_job WHERE user_id = ? AND id = ?',
    ).get(userId, 'advanced-job') as { job_json: string };
    expect(raw.job_json.startsWith('career:v1:')).toBe(true);
    expect(raw.job_json).not.toContain('深核科技');

    const started = await api('/jobs/evaluate-batch-async', {
      method: 'POST',
      body: JSON.stringify({ ids: ['advanced-job'] }),
    });
    expect(started.status).toBe(202);
    expect(started.body.data.kind).toBe('career_evaluation');
    let batchStatus = started.body.data.status;
    for (let attempt = 0; attempt < 40 && !['completed', 'failed', 'stalled'].includes(batchStatus); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const status = await api(`/jobs/evaluate-batch-async/${started.body.data.jobId}`);
      batchStatus = status.body.data.status;
      if (batchStatus === 'completed') {
        expect(status.body.data.result.evaluated).toBe(1);
        expect(status.body.data.progress).toBe(100);
      }
    }
    expect(batchStatus).toBe('completed');
  });
});
