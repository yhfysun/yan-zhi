// 静态接线断言（2026-12-27）：英语单词线 / 阅读线 / 发布增强 / 笔记增强的 UI 入口不丢。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('英语单词线前端接线', () => {
  const wb = read('packages/ui/src/components/learning/VocabWorkbench.vue');
  it('包含单词卡详情、三态标签、听写闭环、考试日倒数', () => {
    expect(wb).toContain('data-word-card');
    expect(wb).toContain('距已掌握还差');
    expect(wb).toContain('recentAnswers');
    expect(wb).toContain('state-new');
    expect(wb).toContain('state-learning');
    expect(wb).toContain('state-mastered');
    expect(wb).toContain('新词');
    expect(wb).toContain('学习中');
    expect(wb).toContain('已掌握');
    expect(wb).toContain('data-dict-slow');
    expect(wb).toContain('data-dict-hint');
    expect(wb).toContain('只重练错词');
    expect(wb).toContain('data-vocab-round');
    expect(wb).toContain('data-round-submit');
    expect(wb).toContain('10 词一轮');
    expect(wb).toContain('/learning/review/submit');
    expect(wb).toContain('examAt');
    expect(wb).toContain('nativeSpeak');
  });
  it('LearningV2 英语总览提供单词入口并挂载工作台', () => {
    const lv2 = read('packages/ui/src/views/LearningV2.vue');
    expect(lv2).toContain("import VocabWorkbench from '../components/learning/VocabWorkbench.vue'");
    expect(lv2).toContain('data-vocab-entry');
    expect(lv2).toContain('data-mobile-vocab-entry');
    expect(lv2).toContain('<VocabWorkbench');
    expect(lv2).toContain("selectedSubjectKey === 'english'");
  });
});

describe('阅读线增强前端接线', () => {
  const reader = read('packages/ui/src/components/learning/v2/LearningBookReader.vue');
  it('划词词典 + 收词 + 标注沉淀笔记 + 云同步', () => {
    expect(reader).toContain('@mouseup="onSelectText"');
    expect(reader).toContain('/learning/dictionary/lookup');
    expect(reader).toContain('/learning/dictionary/collect');
    expect(reader).toContain('data-dict-popup');
    expect(reader).toContain('/learning/reading/annotations');
    expect(reader).toContain('沉淀到笔记');
    expect(reader).toContain('/learning/library/state');
    expect(reader).toContain('syncCloudReadingState');
  });
});

describe('发布中心增强前端接线', () => {
  const tab = read('packages/ui/src/components/chat/PublishQueueTab.vue');
  it('media_relay 重试 UI / 平台×状态×草稿矩阵 / url_clip 采集入口', () => {
    expect(tab).toContain('data-publish-matrix');
    expect(tab).toContain('data-retry-target');
    expect(tab).toContain('/publishing/targets/${target.id}/retry');
    expect(tab).toContain('canRetryTarget');
    expect(tab).toContain('data-publish-clip');
    expect(tab).toContain('/publishing/contents/clip');
    expect(tab).toContain('草稿链接');
  });
});

describe('笔记增强前端接线', () => {
  const notes = read('packages/ui/src/views/Notes.vue');
  it('私密锁 / 扫描 OCR / 导出 入口与接口', () => {
    expect(notes).toContain('data-notes-lock');
    expect(notes).toContain('data-notes-unlock');
    expect(notes).toContain('/notes/lock/setup');
    expect(notes).toContain('/unlock');
    expect(notes).toContain('data-notes-scan');
    expect(notes).toContain("'/notes/scan'");
    expect(notes).toContain('data-notes-export');
    expect(notes).toContain('/export?format=');
    expect(notes).toContain('长图');
  });
});
