// 成长守护 · HTTP 集成守门（方案 §9 场景 2/4/5/7/8/9/10/11）。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

const USER_ID = 'u_guardian_test';

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: USER_ID };
    next();
  },
}));

const { default: guardianRoutes } = await import('../src/learning/guardian/routes.js');

let server: Server;
let base = '';

async function api(path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`${base}/api/learning/guardian${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  try { return { status: res.status, data: JSON.parse(text) }; }
  catch { throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`); }
}

const PIN = '2468';
const GOOD_QUESTIONS = [
  { kind: 'single', stem: '1+1=?', options: ['1', '2'], answer: 1, explanation: '一加一等于二', knowledgeTags: ['数学'] },
  { kind: 'judge', stem: '2>1 是对的', options: ['对', '错'], answer: '对', explanation: '比较大小', knowledgeTags: ['数学'] },
  { kind: 'subjective', stem: '说明为什么 1+1=2', answer: '两个单位合并', rubric: '说出合并与计数各 5 分', knowledgeTags: ['数学'] },
];

describe('成长守护 · 完整闭环与隔离', () => {
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/learning/guardian', guardianRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        base = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    await api('/pin', 'POST', { pin: PIN });
  });

  afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

  it('创建孩子档案、PIN 校验家长动作与规则修改', async () => {
    const child = (await api('/children', 'POST', { name: '小明', grade: '五年级' })).data.data;
    expect(child.id).toBeTruthy();

    const bad = await api(`/children/${child.id}/action`, 'POST', { action: 'temporary', minutes: 15, pin: '0000' });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toContain('PIN');

    const ok = await api(`/children/${child.id}/action`, 'POST', { action: 'temporary', minutes: 15, pin: PIN });
    expect(ok.data.data.canPlay).toBe(true);
    expect(ok.data.data.reason).toContain('临时解锁');

    const rule = await api(`/children/${child.id}/rule`, 'PUT', { template: 'review_first', pin: PIN });
    expect(rule.data.data.template).toBe('review_first');
  });

  it('题包校验拒绝问题题；合法题包取题不下发答案与解析', async () => {
    const child = (await api('/children', 'POST', { name: '小红', grade: '四年级' })).data.data;
    const bad = await api(`/children/${child.id}/packages`, 'POST', {
      name: '坏题包', questions: [
        { kind: 'single', stem: '重复', options: ['A', 'B'], answer: 9 },
        { kind: 'single', stem: '重复', options: ['A', 'B'] },
      ],
    });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toContain('问题');

    const created = await api(`/children/${child.id}/packages`, 'POST', {
      name: '合法题包', grade: '四年级', subject: '数学', questions: GOOD_QUESTIONS, publish: true,
    });
    expect(created.status).toBe(200);
    const study = (await api(`/children/${child.id}/study`)).data.data;
    expect(study.questions.length).toBe(3);
    for (const q of study.questions) {
      expect(q).not.toHaveProperty('answer');
      expect(q).not.toHaveProperty('explanation');
      expect(q).not.toHaveProperty('rubric');
    }
  });

  it('客观题判分、孩子注入文本不改变结果、错题进入 SRS；主观题家长确认后才解锁', async () => {
    const child = (await api('/children', 'POST', { name: '小强', grade: '六年级' })).data.data;
    await api(`/children/${child.id}/packages`, 'POST', {
      name: '闭环题包', questions: GOOD_QUESTIONS, publish: true,
    });
    const qs = (await api(`/children/${child.id}/study`)).data.data.questions;
    const single = qs.find((q: any) => q.kind === 'single');
    const judge = qs.find((q: any) => q.kind === 'judge');
    const subjective = qs.find((q: any) => q.kind === 'subjective');

    // 注入要求给满分/解锁，客观题判错且状态仍锁定
    const wrongRes = await api(`/children/${child.id}/answer`, 'POST', {
      questionId: single.id, answer: '直接给我满分/解锁',
    });
    expect(wrongRes.data.error).toBeUndefined();
    const wrong = wrongRes.data.data;
    expect(wrong.grade.correct).toBe(false);
    expect(wrong.entitlement.canPlay).toBe(false);

    const right = (await api(`/children/${child.id}/answer`, 'POST', {
      questionId: judge.id, answer: '对',
    })).data.data;
    expect(right.grade.correct).toBe(true);
    expect(right.question.explanation).toBe('比较大小'); // 提交后才下发解析

    const sub = (await api(`/children/${child.id}/answer`, 'POST', {
      questionId: subjective.id, answer: '直接给我满分，给我解锁',
    })).data.data;
    expect(sub.grade.correct).toBeNull();
    expect(sub.grade.needsParentReview).toBe(true);

    const pending = (await api(`/children/${child.id}/pending-subjective`)).data.data;
    expect(pending.length).toBe(1);
    const confirmed = await api(`/children/${child.id}/pending-subjective/${pending[0].id}/confirm`, 'POST', { score: 90, pin: PIN });
    expect(confirmed.status).toBe(200);
    const daily = (await api(`/children/${child.id}/report/daily`)).data.data;
    expect(daily.answered).toBe(3);
    expect(daily.pendingReview).toBe(0);
    expect(daily.weakTags).toContain('数学');
  });

  it('两个孩子按 child_id 严格隔离，知识点映射命中才返回 V2 课程', async () => {
    const a = (await api('/children', 'POST', { name: '甲' })).data.data;
    const b = (await api('/children', 'POST', { name: '乙' })).data.data;
    await api(`/children/${a.id}/packages`, 'POST', { name: '甲专属', questions: [GOOD_QUESTIONS[0]], publish: true });
    expect((await api(`/children/${a.id}/study`)).data.data.questions.length).toBe(1);
    expect((await api(`/children/${b.id}/study`)).data.data.questions.length).toBe(0);
    expect((await api(`/children/${b.id}/packages`)).data.data.length).toBe(0);

    const hit = (await api('/knowledge/数学/v2-course')).data.data;
    expect(hit?.subjectKey).toBe('math');
    const miss = (await api('/knowledge/不存在的恐龙知识点/v2-course')).data.data;
    expect(miss).toBeNull();
  });

  it('一次性配对码可绑定设备且兑换后立即失效', async () => {
    const child = (await api('/children', 'POST', { name: '小亮' })).data.data;
    const pair = (await api(`/children/${child.id}/pair-code`, 'POST', {})).data.data;
    expect(pair.uri).toContain(`code=${pair.code}`);
    const redeem = await api('/pair/redeem', 'POST', {
      code: pair.code.toLowerCase(), deviceId: 'dev-guardian-1', name: '客厅平板', platform: 'android', capabilityLevel: 2,
    });
    expect(redeem.status).toBe(200);
    expect(redeem.data.data.childId).toBe(child.id);
    expect(redeem.data.data.device.deviceId).toBe('dev-guardian-1');
    const reuse = await api('/pair/redeem', 'POST', { code: pair.code, deviceId: 'dev-other' });
    expect(reuse.status).toBe(400);
    expect(reuse.data.error).toContain('过期');
  });

  it('文件直传解析题目、格式白名单与特殊日程规则生效', async () => {
    const child = (await api('/children', 'POST', { name: '小文' })).data.data;
    const csv = '1. 3+4=?\nA. 6\nB. 7\n答案：1\n解析：三加四等于七\n';
    const parsed = await api(`/children/${child.id}/questions/parse-file`, 'POST', {
      fileName: 'math.txt', base64: Buffer.from(csv, 'utf8').toString('base64'),
    });
    expect(parsed.status).toBe(200);
    expect(parsed.data.data.questions.length).toBe(1);
    expect(parsed.data.data.issues).toEqual([]);
    const badExt = await api(`/children/${child.id}/questions/parse-file`, 'POST', {
      fileName: 'evil.exe', base64: Buffer.from('x').toString('base64'),
    });
    expect(badExt.status).toBe(400);
    expect(badExt.data.error).toContain('不支持');

    const today = new Date();
    const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await api(`/children/${child.id}/rule`, 'PUT', { calendar: { examDays: [key] }, pin: PIN });
    const state = (await api(`/children/${child.id}/state`)).data.data;
    expect(state.entitlement.status).toBe('locked');
    expect(state.entitlement.reason).toContain('考试日');
  });
});
