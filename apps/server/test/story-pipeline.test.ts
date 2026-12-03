import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-story-pipeline-'));
process.env.DATA_DIR = dataDir;

let store: typeof import('../src/services/story-store.js');
let pipeline: typeof import('../src/services/story-pipeline.js');

beforeAll(async () => {
  store = await import('../src/services/story-store.js');
  pipeline = await import('../src/services/story-pipeline.js');
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows may keep a short-lived handle after the test worker exits.
  }
});

function draftLlm(calls: string[]) {
  return vi.fn(async (input: { user: string; system: string }) => {
    calls.push(`${input.system}\n${input.user}`);
    if (input.system.includes('审稿')) {
      return {
        ok: true as const,
        text: '{"score":88,"summary":"连续性通过。","issues":[]}',
        data: { score: 88, summary: '连续性通过。', issues: [] },
        tokens: 12,
      };
    }
    return {
      ok: true as const,
      text: JSON.stringify({
        title: '第一章 退潮',
        content: '林砚在退潮后的码头捡到一张船票。\n妹妹没有同行，钥匙仍在她手里。',
        facts: [{ subject: '船票', predicate: '发现于', object: '退潮码头', sourceChapter: 1 }],
      }),
      data: {
        title: '第一章 退潮',
        content: '林砚在退潮后的码头捡到一张船票。\n妹妹没有同行，钥匙仍在她手里。',
        facts: [{ subject: '船票', predicate: '发现于', object: '退潮码头', sourceChapter: 1 }],
      },
      tokens: 40,
    };
  });
}

describe('story chapter generation pipeline', () => {
  it('runs every real stage and settles chapter, review and memory', async () => {
    const project = store.createStoryProject('writer', {
      title: '流水线验收',
      kind: 'long-novel',
      logline: '一张船票引出旧码头的秘密。',
    });
    const chapter = project.chapters[0];
    const stages: string[] = [];
    const calls: string[] = [];
    const result = await pipeline.runStoryChapterPipeline('writer', project.id, chapter.id, {
      llm: draftLlm(calls),
      onStage: (stage) => stages.push(stage),
    });

    expect(stages).toEqual(['plan', 'context', 'draft', 'review', 'settle']);
    expect(result.chapter.content).toContain('船票');
    expect(store.getStoryChapter('writer', project.id, chapter.id).content).toContain('船票');
    expect(store.getStoryProject('writer', project.id)?.reviews?.[0].source).toBe('ai');
    expect(store.getStoryProject('writer', project.id)?.memory?.facts[0].subject).toBe('船票');
    expect(calls[1]).toContain('审稿');
  });

  it('leaves the chapter untouched when the model fails', async () => {
    const project = store.createStoryProject('writer', { title: '流水线失败', kind: 'short-story' });
    const chapter = project.chapters[0];
    await expect(pipeline.runStoryChapterPipeline('writer', project.id, chapter.id, {
      llm: async () => ({ ok: false as const, code: 'upstream' as const, error: '模型不可用' }),
    })).rejects.toThrowError(/模型不可用/);
    expect(store.getStoryChapter('writer', project.id, chapter.id).content).toBe('');
  });
});
