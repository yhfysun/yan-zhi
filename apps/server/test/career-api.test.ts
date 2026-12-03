import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCareerRouter } from '../src/career/routes.js';

let server: Server;
let baseUrl = '';
let userId = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '512kb' }));
  app.use('/api/career', createCareerRouter((req, _res, next) => {
    (req as typeof req & { user: { userId: string } }).user = { userId };
    next();
  }));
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
  it('persists profile, jobs, evaluation, resumes and stories for the signed-in user', async () => {
    userId = `career-api-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const profile = await api('/profile', {
      method: 'PUT',
      body: JSON.stringify({
        headline: '高级后端工程师',
        locations: ['上海'],
        skills: ['Java', 'Agent'],
        salaryFloor: 30,
      }),
    });
    expect(profile.status).toBe(200);
    expect(profile.body.data.headline).toBe('高级后端工程师');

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
  });
});
