/**
 * 独立审查设置的守门测试（2026-12-05 用户拍板）
 *
 * ★ 三条命门：
 *   ① 门禁默认关 —— 审查不强制（用户拍板：「审查门禁不是强制的」）。
 *      读不到配置/表不存在时也必须回落"关"，绝不能 fail-open 成强制。
 *   ② 配置走表单（app_config），不是环境变量 —— 用户拍板「用户怎么可能配置环境变量」。
 *   ③ 清洗只认白名单字段 —— 脏值（NaN/超长/非布尔）绝不写进 app_config。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { db } from '../src/db.js';
import {
  DEFAULT_REVIEWER_SETTINGS,
  getReviewerSettings,
  sanitizeReviewerSettings,
} from '../src/routes/reviewer-settings.js';
import { isReviewGateEnabled, resolveReviewerModel } from '../src/services/code-review.js';

const KEY = 'reviewer_settings';

function saveRaw(value: unknown): void {
  db.prepare(
    'INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  ).run(KEY, JSON.stringify(value), Date.now());
}

describe('★ 门禁默认关（不强制）', () => {
  beforeEach(() => { db.prepare('DELETE FROM app_config WHERE key = ?').run(KEY); });
  afterEach(() => { db.prepare('DELETE FROM app_config WHERE key = ?').run(KEY); });

  it('没有配置 ⇒ 默认关', () => {
    expect(DEFAULT_REVIEWER_SETTINGS.enabled).toBe(false);
    expect(getReviewerSettings().enabled).toBe(false);
    expect(isReviewGateEnabled()).toBe(false);
  });

  it('表里没这行（首次使用）⇒ 也返回默认（不抛错）', () => {
    const s = getReviewerSettings();
    expect(s).toEqual({ enabled: false, platformId: '', modelId: '' });
  });

  it('开启后 isReviewGateEnabled 为 true', () => {
    saveRaw({ enabled: true });
    expect(isReviewGateEnabled()).toBe(true);
  });

  it('脏值 enabled: "yes" 不算开启（只认布尔 true）', () => {
    saveRaw({ enabled: 'yes' });
    expect(isReviewGateEnabled()).toBe(false);
  });
});

describe('★ 清洗：只认白名单字段', () => {
  it('超长字符串被截断（防把大文本塞进 app_config）', () => {
    const s = sanitizeReviewerSettings({ platformId: 'x'.repeat(500) });
    expect(s.platformId.length).toBe(200);
  });

  it('非字符串/缺失字段回落空串，enabled 只认布尔', () => {
    const s = sanitizeReviewerSettings({ platformId: 123, modelId: null, enabled: 1 });
    expect(s).toEqual({ enabled: false, platformId: '', modelId: '' });
  });

  it('空白被 trim', () => {
    const s = sanitizeReviewerSettings({ platformId: '  pf_1  ', modelId: ' m_1 ' });
    expect(s.platformId).toBe('pf_1');
    expect(s.modelId).toBe('m_1');
  });
});

describe('★★ 模型解析：表单为主，env 仅兜底', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM app_config WHERE key = ?').run(KEY);
    delete process.env.YANZHI_REVIEWER_PLATFORM_ID;
    delete process.env.YANZHI_REVIEWER_MODEL_ID;
  });
  afterEach(() => {
    db.prepare('DELETE FROM app_config WHERE key = ?').run(KEY);
    delete process.env.YANZHI_REVIEWER_PLATFORM_ID;
    delete process.env.YANZHI_REVIEWER_MODEL_ID;
  });

  it('★ 什么都不配 ⇒ 空 ⇒ runSubAgent 沿用主智能体模型', () => {
    expect(resolveReviewerModel()).toEqual({});
  });

  it('表单配置了平台/模型 ⇒ 以表单为准（主入口）', () => {
    saveRaw({ enabled: false, platformId: 'pf_form', modelId: 'md_form' });
    expect(resolveReviewerModel()).toEqual({ platformId: 'pf_form', modelId: 'md_form' });
  });

  it('显式传参优先于表单', () => {
    saveRaw({ enabled: false, platformId: 'pf_form', modelId: '' });
    expect(resolveReviewerModel({ platformId: 'pf_explicit' }).platformId).toBe('pf_explicit');
  });

  it('表单只配了平台 ⇒ 平台用表单，模型仍可走 env 兜底', () => {
    process.env.YANZHI_REVIEWER_MODEL_ID = 'md_env';
    saveRaw({ enabled: false, platformId: 'pf_form', modelId: '' });
    const r = resolveReviewerModel();
    expect(r.platformId).toBe('pf_form');
    expect(r.modelId).toBe('md_env');
  });
});
