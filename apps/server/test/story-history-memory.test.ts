import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-history-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/story-store.js');

beforeAll(async () => {
  store = await import('../src/services/story-store.js');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may keep a short-lived handle after the test worker exits.
  }
});

describe('story memory and chapter history', () => {
  it('keeps immutable chapter versions and restores an earlier snapshot', () => {
    const project = store.createStoryProject('writer', { title: '版本历史', kind: 'long-novel' });
    const chapter = project.chapters[0];
    const first = store.saveStoryChapter('writer', project.id, chapter.id, {
      title: '初稿',
      content: '第一版正文。',
      expectedRevision: project.revision,
    });
    const second = store.saveStoryChapter('writer', project.id, chapter.id, {
      title: '修订',
      content: '第二版正文。',
      expectedRevision: first.project.revision,
    });

    const versions = store.listStoryChapterVersions('writer', project.id, chapter.id);
    expect(versions.map((version) => version.content)).toEqual(['第一版正文。', '第二版正文。']);
    expect(store.getStoryChapterVersion('writer', project.id, chapter.id, versions[0].version).content)
      .toBe('第一版正文。');

    const restored = store.restoreStoryChapterVersion(
      'writer',
      project.id,
      chapter.id,
      versions[0].version,
      second.project.revision,
    );
    expect(restored.chapter.content).toBe('第一版正文。');
    expect(restored.project.revision).toBe(second.project.revision + 1);
    expect(store.listStoryChapterVersions('writer', project.id, chapter.id)).toHaveLength(3);
  });

  it('persists story bible, memory and review data under optimistic revision', () => {
    const project = store.createStoryProject('writer', { title: '记忆测试', kind: 'long-novel' });
    const saved = store.saveStoryProject('writer', {
      id: project.id,
      title: '记忆测试',
      bible: {
        premise: '雨夜码头的两封信。',
        themes: ['误会', '归还'],
        rules: ['钥匙一旦交出就不再回到原主人口袋'],
        characters: [{ id: 'char-1', name: '林砚', role: '主角', traits: ['谨慎'] }],
      },
      memory: {
        facts: [{ id: 'fact-1', subject: '钥匙', predicate: '持有者', object: '妹妹', sourceChapter: 1, status: 'confirmed' }],
        hooks: [{ id: 'hook-1', description: '第七码头的灯为何熄灭', status: 'open', startChapter: 1 }],
      },
      reviews: [{
        chapterId: project.chapters[0].id,
        source: 'manual',
        score: 78,
        summary: '需要补一处钥匙归属说明。',
        issues: [{ id: 'issue-1', kind: 'continuity', excerpt: '从口袋掏出钥匙', note: '与已确认事实冲突', resolved: false }],
        updatedAt: Date.now(),
      }],
    }, project.revision);

    expect(saved.bible.characters[0].name).toBe('林砚');
    expect(saved.memory?.facts[0].object).toBe('妹妹');
    expect(saved.reviews?.[0].issues[0].kind).toBe('continuity');
    expect(() => store.saveStoryProject('writer', { id: project.id, title: '过期修改' }, project.revision))
      .toThrowError(/STORY_PROJECT_CONFLICT/);
  });
});
