import type {
  StoryChapter,
  StoryFact,
  StoryProject,
  StoryReview,
  StoryReviewIssue,
} from '@yan-zhi/shared';
import { llmJson, type LlmJsonResult } from '../host-bridge.js';
import { getStoryChapter, getStoryProject, saveStoryChapter, saveStoryProject } from './story-store.js';

export type StoryPipelineStage = 'plan' | 'context' | 'draft' | 'review' | 'settle';

export interface StoryPipelineOptions {
  llm?: (input: {
    userId: string;
    system: string;
    user: string;
    maxTokens?: number;
    timeoutMs?: number;
  }) => Promise<LlmJsonResult>;
  onStage?: (stage: StoryPipelineStage) => void;
}

export interface StoryPipelineResult {
  project: StoryProject;
  chapter: StoryChapter;
  review: StoryReview;
  facts: StoryFact[];
}

const DRAFT_SYSTEM = `你是言智小说工作室的章节写作者。只输出 JSON：{"title":"章节标题","content":"章节正文","facts":[{"subject":"","predicate":"","object":"","sourceChapter":1}]}。正文必须连续、具体，严格使用给定上下文里的事实与人物知识，不杜撰已明确禁止的内容。`;
const REVIEW_SYSTEM = `你是言智小说工作室的连续性审稿员。只输出 JSON：{"score":0-100,"summary":"评语","issues":[{"kind":"continuity","excerpt":"原文片段","note":"问题说明"}]}。`;

function objectOf(result: LlmJsonResult): Record<string, unknown> | null {
  if (!result.ok) return null;
  if (result.data && typeof result.data === 'object' && !Array.isArray(result.data)) {
    return result.data as Record<string, unknown>;
  }
  const match = result.text.match(/\{[\s\S]*\}/u);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function deterministicReview(project: StoryProject, chapterNo: number, content: string): StoryReview {
  const words = content.replace(/\s+/gu, '').length;
  const issues: StoryReviewIssue[] = [];
  if (words < Math.min(200, project.brief.targetChapterWords)) {
    issues.push({
      id: `issue-wordcount-${chapterNo}`,
      kind: 'wordcount',
      excerpt: '',
      note: `本章 ${words} 字，低于目标 ${project.brief.targetChapterWords} 字。`,
      resolved: false,
    });
  }
  return {
    chapterId: '',
    source: 'manual',
    score: issues.length ? 70 : 90,
    summary: issues.length ? '确定性检查发现字数不足。' : '确定性检查通过，未发现字数或结构问题。',
    issues,
    updatedAt: Date.now(),
  };
}

/** 真实章节生成流水线：规划 → 上下文 → 草稿 → 审稿 → 结算。模型失败不写正文。 */
export async function runStoryChapterPipeline(
  userId: string,
  projectId: string,
  chapterId: string,
  options: StoryPipelineOptions = {},
): Promise<StoryPipelineResult> {
  const project = getStoryProject(userId, projectId);
  if (!project) throw new Error('小说项目不存在');
  const chapter = getStoryChapter(userId, projectId, chapterId);
  const llm = options.llm || ((input) => llmJson({ ...input, userId }));
  const stage = options.onStage || (() => {});

  stage('plan');
  const confirmedFacts = (project.memory?.facts || []).filter((fact) => fact.status === 'confirmed');
  const openHooks = (project.memory?.hooks || []).filter((hook) => hook.status === 'open' || hook.status === 'progressing');
  const plan = {
    goal: `完成第 ${chapter.no} 章：${chapter.title}`,
    mustKeep: confirmedFacts.slice(0, 4),
    mustAvoid: project.bible.rules,
    advancingHooks: openHooks.slice(0, 8).map((hook) => hook.id),
    targetWords: project.brief.targetChapterWords,
  };

  stage('context');
  const context = {
    logline: project.brief.logline,
    genre: project.brief.genre,
    authorIntent: project.controls.authorIntent,
    currentFocus: project.controls.currentFocus,
    premise: project.bible.premise,
    characters: project.bible.characters,
    facts: confirmedFacts.slice(0, 8),
    hooks: openHooks.slice(0, 8),
    recentChapters: project.chapters
      .filter((item) => item.no < chapter.no)
      .slice(-3)
      .map((item) => ({ no: item.no, title: item.title, wordCount: item.wordCount })),
  };

  stage('draft');
  const draftResult = await llm({
    userId,
    system: DRAFT_SYSTEM,
    user: JSON.stringify({ plan, context }),
    maxTokens: Math.min(4096, project.brief.targetChapterWords * 3),
  });
  const draft = objectOf(draftResult);
  if (!draft) throw new Error(draftResult.ok ? '草稿解析失败' : draftResult.error);
  const content = String(draft.content || '').trim();
  if (!content) throw new Error('模型没有返回章节正文');
  const title = String(draft.title || chapter.title).trim().slice(0, 240) || chapter.title;

  stage('review');
  const reviewResult = await llm({
    userId,
    system: REVIEW_SYSTEM,
    user: JSON.stringify({ title, content, facts: confirmedFacts, rules: project.bible.rules }),
    maxTokens: 1024,
  });
  const reviewData = objectOf(reviewResult);
  const baseReview = deterministicReview(project, chapter.no, content);
  const review: StoryReview = reviewData
    ? {
      chapterId,
      source: 'ai',
      score: Math.max(0, Math.min(100, Number(reviewData.score) || baseReview.score)),
      summary: String(reviewData.summary || 'AI 审稿未给出评语。').slice(0, 4_000),
      issues: Array.isArray(reviewData.issues)
        ? reviewData.issues.flatMap((raw, index) => {
          const item = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
          const note = String(item.note || '').trim();
          if (!note) return [];
          return [{
            id: `ai-issue-${Date.now()}-${index}`,
            kind: (['continuity', 'wordcount', 'style', 'other'] as const).includes(item.kind as StoryReviewIssue['kind'])
              ? item.kind as StoryReviewIssue['kind']
              : 'other',
            excerpt: String(item.excerpt || '').slice(0, 2_000),
            note: note.slice(0, 2_000),
            resolved: false,
          }];
        }).slice(0, 50)
        : baseReview.issues,
      updatedAt: Date.now(),
    }
    : { ...baseReview, chapterId };

  stage('settle');
  const saved = saveStoryChapter(userId, projectId, chapterId, {
    title,
    content,
    expectedRevision: project.revision,
  });
  const rawFacts = Array.isArray(draft.facts) ? draft.facts : [];
  const facts: StoryFact[] = rawFacts.flatMap((raw, index) => {
    const item = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const subject = String(item.subject || '').trim();
    const object = String(item.object || '').trim();
    if (!subject || !object) return [];
    return [{
      id: `fact-${Date.now()}-${index}`,
      subject: subject.slice(0, 160),
      predicate: String(item.predicate || '关联').trim().slice(0, 160),
      object: object.slice(0, 500),
      sourceChapter: chapter.no,
      status: 'observed' as const,
    }];
  });
  const nextProject = saveStoryProject(userId, {
    id: projectId,
    memory: {
      facts: [...(project.memory?.facts || []), ...facts],
      hooks: project.memory?.hooks || [],
    },
    reviews: [...(project.reviews || []).filter((item) => item.chapterId !== chapterId), review],
  }, saved.project.revision);

  return { project: nextProject, chapter: saved.chapter, review, facts };
}
