import { describe, it, expect } from 'vitest';
import { buildSopIndex, experiencesToSopEntries, SOP_INDEX_MAX_CHARS } from '../src/services/sop-index.js';
import type { ExperienceFileSummary } from '../src/services/experience.js';

const summaries: ExperienceFileSummary[] = [
  { topic: 'sites/mp.weixin.qq.com', path: '/x', title: '公众号发布', summary: '先用草稿箱再群发', entryCount: 3 },
  { topic: 'dev-打包', path: '/x', title: 'Electron 打包', summary: 'electron-builder 需 Node 24', entryCount: 2 },
  { topic: 'workflow-发微信', path: '/x', title: '发微信流程', summary: '先搜联系人再点发送', entryCount: 4 },
  { topic: 'ops-nginx', path: '/x', title: 'nginx 排查', summary: '逐层查 nginx→docker→后端', entryCount: 1 },
  { topic: 'dev-依赖', path: '/x', title: '依赖镜像', summary: 'Tuna / rsproxy 国内源', entryCount: 2 },
  { topic: 'misc', path: '/x', title: '杂项', summary: '无关条目', entryCount: 1 },
];

describe('A2 · L1 极简 SOP 索引', () => {
  it('按当前任务文本召回 Top-5，不常驻无关条目', () => {
    const r = buildSopIndex(experiencesToSopEntries(summaries), '给好友发微信消息');
    expect(r.entries.some((e) => e.id === 'workflow-发微信')).toBe(true);
    expect(r.text).toContain('[workflow-发微信]');
    expect(r.text).toContain('api_experience_read');
    expect(r.text.length).toBeLessThanOrEqual(SOP_INDEX_MAX_CHARS);
    expect(r.text).not.toContain('L1 SOP 索引\n- [misc]');
  });

  it('无任务文本或无命中时返回空串，不浪费上下文', () => {
    expect(buildSopIndex(experiencesToSopEntries(summaries), '').text).toBe('');
    expect(buildSopIndex(experiencesToSopEntries(summaries), null).text).toBe('');
    const noHit = buildSopIndex(experiencesToSopEntries(summaries), 'qqqzzz不存在的主题');
    expect(noHit.text).toBe('');
    expect(noHit.omitted).toBe(summaries.length);
  });

  it('严格 ≤500 字符且条目格式含 id / 标题 / 一句话', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `dev-topic-${i}`, key: `dev-topic-${i}`, title: `主题${i}`,
      summary: '验证过的步骤 '.repeat(20), description: '', keywords: ['dev'],
    }));
    const r = buildSopIndex(many, 'dev 开发 主题');
    expect(r.text.length).toBeLessThanOrEqual(SOP_INDEX_MAX_CHARS);
    expect(r.text).toMatch(/^- \[dev-topic-\d+\] /m);
    expect(r.text).toContain('另有');
  });

  it('Top-K 可配置，且相同输入逐字节稳定（利于前缀缓存）', () => {
    const a = buildSopIndex(experiencesToSopEntries(summaries), 'dev-打包', { topK: 2 });
    const b = buildSopIndex(experiencesToSopEntries(summaries), 'dev-打包', { topK: 2 });
    expect(a.text).toBe(b.text);
    expect(a.entries.length).toBeLessThanOrEqual(2);
  });
});
