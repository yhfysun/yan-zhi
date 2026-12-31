/**
 * 模拟面试 + 定期复盘 API 全链路测试（2026-12-31 求职优化）。
 *
 * 真库（career-interview / career_interview_answer 表）+ createCareerRouter 注入 AI 生成器：
 *   ① 开题（注入生成器生效 / 注入抛错回退确定性题库 / 无 jobId 直接开题）；
 *   ② 逐题记录回答（同题补答覆盖）；③ finish 后复盘汇总口径（未回答计入未答）；
 *   ④ 404 / 422 错误分支（会话不存在、题序越界、结束会话拒答、空回答）。
 */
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
  userId = 'career-interview-user';
  const app = express();
  app.use(express.json({ limit: '512kb' }));
  app.use('/api/career', createCareerRouter(
    (req, _res, next) => {
      (req as typeof req & { user: { userId: string } }).user = { userId };
      next();
    },
    {
      generateInterview: async (_owner, input) => {
        // 注入生成器：返回可识别的 AI 题库（含真实 JD 要素引用，验证入参透传）
        if (!input.requirements.length) throw new Error('无 JD 可用'); // 验证回退分支
        return [
          { index: 0, category: '自我介绍' as const, question: `AI 题：针对${input.jobTitle}的 90 秒自我介绍`, focus: '测试' },
          { index: 1, category: '岗位匹配' as const, question: `AI 题：JD 要求「${input.requirements[0]}」的证据`, focus: '测试' },
        ];
      },
    },
  ));
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}/api/career`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  // 清理本用户数据，避免污染其他用例
  db.prepare("DELETE FROM career_interview WHERE user_id = 'career-interview-user'").run();
  db.prepare("DELETE FROM career_interview_answer WHERE user_id = 'career-interview-user'").run();
  db.prepare("DELETE FROM career_job WHERE user_id = 'career-interview-user'").run();
});

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

describe('POST /interviews · 开题', () => {
  it('★★ 带 jobId 开题：注入生成器生效，JD 要求透传，题库落库', async () => {
    const jobRes = await api('POST', '/jobs', {
      title: '测试岗位甲',
      company: '测试公司甲',
      status: 'prepare',
      requirements: [{ requirement: '通用能力甲：能独立交付', evidenceIds: [], strength: 'strong', note: '' }],
    });
    expect(jobRes.status).toBe(201);
    const jobId = jobRes.json.data.id;

    const res = await api('POST', '/interviews', { jobId });
    expect(res.status).toBe(200);
    const session = res.json.data;
    expect(session.jobId).toBe(jobId);
    expect(session.jobTitle).toBe('测试岗位甲');
    expect(session.status).toBe('ongoing');
    expect(session.questions.length).toBe(2);
    expect(session.questions[0].question).toContain('AI 题');
    expect(session.questions[1].question).toContain('通用能力甲：能独立交付');

    // 记录 + finish 后复盘要用：把 ids 存到全局复用
    (globalThis as any).__careerInterviewId = session.id;
    (globalThis as any).__careerInterviewJobId = jobId;
  });

  it('★★ 注入生成器抛错 → 回退确定性题库（流程不断）', async () => {
    const res = await api('POST', '/interviews', { jobTitle: '测试岗位乙（无 JD）' });
    expect(res.status).toBe(200);
    const session = res.json.data;
    expect(session.questions.length).toBeGreaterThanOrEqual(6); // 1+4+1 确定性兜底
    expect(session.questions[0].question).not.toContain('AI 题');
    (globalThis as any).__careerInterviewId2 = session.id;
  });

  it('★ 无 jobId 且无 jobTitle → 422', async () => {
    const res = await api('POST', '/interviews', {});
    expect(res.status).toBe(422);
  });
});

describe('POST /interviews/:id/answers · 逐题记录', () => {
  it('★★ 记录回答；同题补答覆盖（追问口径）；stuck/note 落库', async () => {
    const id = (globalThis as any).__careerInterviewId;
    const r1 = await api('POST', `/interviews/${id}/answers`, { questionIndex: 0, answer: '第一版回答', stuck: false });
    expect(r1.status).toBe(200);
    const r2 = await api('POST', `/interviews/${id}/answers`, { questionIndex: 0, answer: '追问后补答（含量化口径）', stuck: false });
    expect(r2.status).toBe(200);
    const r3 = await api('POST', `/interviews/${id}/answers`, { questionIndex: 1, answer: '答岔了', stuck: true, note: '没讲清量化口径' });
    expect(r3.status).toBe(200);
    expect(r3.json.data.stuck).toBe(true);

    const detail = await api('GET', `/interviews/${id}`);
    expect(detail.status).toBe(200);
    const answers = detail.json.data.answers;
    expect(answers.length).toBe(2); // 同题覆盖后只剩 2 条
    expect(answers.find((a: any) => a.questionIndex === 0).answer).toContain('追问后补答');
  });

  it('★ 题序越界 → 422；空回答 → 422', async () => {
    const id = (globalThis as any).__careerInterviewId;
    expect((await api('POST', `/interviews/${id}/answers`, { questionIndex: 99, answer: 'x' })).status).toBe(422);
    expect((await api('POST', `/interviews/${id}/answers`, { questionIndex: 0, answer: '  ' })).status).toBe(422);
  });

  it('★ 会话不存在 → 404', async () => {
    expect((await api('POST', '/interviews/iv_missing/answers', { questionIndex: 0, answer: 'x' })).status).toBe(404);
  });
});

describe('POST /interviews/:id/finish + GET /retros/summary · 复盘口径', () => {
  it('★★ finish 后回答封口；复盘汇总含未答题与卡壳；按 jobId 过滤生效', async () => {
    const id = (globalThis as any).__careerInterviewId;
    const jobId = (globalThis as any).__careerInterviewJobId;

    const fin = await api('POST', `/interviews/${id}/finish`);
    expect(fin.status).toBe(200);
    expect(fin.json.data.status).toBe('finished');
    expect((await api('POST', `/interviews/${id}/answers`, { questionIndex: 1, answer: '迟到回答' })).status).toBe(422);

    const summary = await api('GET', `/retros/summary?jobId=${jobId}`);
    expect(summary.status).toBe(200);
    const data = summary.json.data;
    expect(data.totalSessions).toBe(1);
    // 2 题：1 答 + 1 未答（finish 前只答了 2 题中的第 0/1 题？实际 0、1 都有记录 →
    // 但第 1 题记录为 stuck=true 且 answered=true —— 答了但卡壳，也算「回答了」
    expect(data.totalQuestions).toBe(2);
    expect(data.stuckByCategory.some((s: any) => s.category === '岗位匹配')).toBe(true);
    expect(data.suggestions.length).toBeGreaterThan(0);

    // 第二个会话（未 finish）不计入复盘
    const all = await api('GET', '/retros/summary');
    expect(all.json.data.totalSessions).toBe(1);
  });

  it('★ finish 幂等（重复 finish 不报错）', async () => {
    const id = (globalThis as any).__careerInterviewId;
    expect((await api('POST', `/interviews/${id}/finish`)).status).toBe(200);
  });

  it('★ 复盘会话不存在返回空汇总（无数据如实提示）', async () => {
    const res = await api('GET', '/retros/summary?jobId=job_none');
    expect(res.status).toBe(200);
    expect(res.json.data.totalSessions).toBe(0);
    expect(res.json.data.suggestions[0]).toContain('先');
  });
});
