import type { BuiltInTool } from '@yan-zhi/core';
import { getStoryChapter, getStoryProject, saveStoryChapter } from '../../services/story-store.js';

export interface NovelChapterToolDeps {
  /** 显式传入用户（测试或非请求链路用）；缺省时从工具上下文 ctx.userId 取。 */
  userId?: (ctx?: { userId?: string }) => string;
  writeChapter?: (input: {
    userId: string;
    projectId: string;
    chapterId: string;
    content: string;
    title?: string;
    expectedRevision: number;
  }) => Promise<{ revision: number; wordCount: number }>;
  readChapter?: (input: {
    userId: string;
    projectId: string;
    chapterId: string;
  }) => Promise<{ title: string; content: string; revision: number }>;
}

const ok = (text: string) => ({ content: [{ type: 'text', text }] });
const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 给 AI 的作者助手补章节读写能力。
 *
 * ★ 没有这两个工具时，模型只能「聊」小说，改不了正文——用户看到的就是「AI 在改，
 *   但编辑器没变化」。写入必须是**乐观并发**：模型要带上自己读到的 revision，
 *   过期就返回冲突让它重读，绝不静默覆盖作者的手改。
 */
export function buildNovelChapterTools(deps?: Partial<NovelChapterToolDeps>): BuiltInTool[] {
  // 默认从工具上下文取用户：插件工具执行时调用方会带上 ctx.userId。
  const userIdOf = deps?.userId || ((ctx?: { userId?: string }) => {
    const id = String(ctx?.userId || '').trim();
    if (!id) throw new Error('缺少用户上下文');
    return id;
  });

  const readChapter = deps?.readChapter || (async (input) => {
    const project = getStoryProject(input.userId, input.projectId);
    if (!project) throw new Error('小说项目不存在');
    const chapter = getStoryChapter(input.userId, input.projectId, input.chapterId);
    return { title: chapter.title, content: chapter.content, revision: project.revision };
  });

  const writeChapter = deps?.writeChapter || (async (input) => {
    const saved = saveStoryChapter(input.userId, input.projectId, input.chapterId, {
      ...(input.title ? { title: input.title } : {}),
      content: input.content,
      expectedRevision: input.expectedRevision,
    });
    return { revision: saved.project.revision, wordCount: saved.chapter.wordCount };
  });

  return [
    {
      name: 'novel_read_chapter',
      description:
        '读取小说项目某一章的当前正文与项目 revision。改正文前必须先读，拿到的 revision 要带回写入调用。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: '小说项目 id' },
          chapterId: { type: 'string', description: '章节 id' },
        },
        required: ['projectId', 'chapterId'],
      },
      async execute(args, ctx) {
        const projectId = str(args.projectId);
        const chapterId = str(args.chapterId);
        if (!projectId || !chapterId) return fail('projectId 与 chapterId 必填');
        try {
          const chapter = await readChapter({ userId: userIdOf(ctx), projectId, chapterId });
          return ok(JSON.stringify({ revision: chapter.revision, title: chapter.title, content: chapter.content }));
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    },
    {
      name: 'novel_write_chapter',
      description:
        '把整章新正文写回小说项目。必须带 expectedRevision（来自 novel_read_chapter）；revision 过期会返回冲突，先重读再写。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: { type: 'string', description: '小说项目 id' },
          chapterId: { type: 'string', description: '章节 id' },
          content: { type: 'string', description: '整章正文（不是片段）' },
          title: { type: 'string', description: '可选：同时改章节标题' },
          expectedRevision: { type: 'number', description: '读取时拿到的项目 revision' },
        },
        required: ['projectId', 'chapterId', 'content', 'expectedRevision'],
      },
      async execute(args, ctx) {
        const projectId = str(args.projectId);
        const chapterId = str(args.chapterId);
        const content = typeof args.content === 'string' ? args.content : '';
        const expectedRevision = Number(args.expectedRevision);
        if (!projectId || !chapterId) return fail('projectId 与 chapterId 必填');
        if (!content.trim()) return fail('正文为空：清空章节请明确说明，本工具拒绝写入空内容');
        if (!Number.isInteger(expectedRevision)) return fail('expectedRevision 必须是整数');
        try {
          const result = await writeChapter({
            userId: userIdOf(ctx),
            projectId,
            chapterId,
            content,
            ...(str(args.title) ? { title: str(args.title) } : {}),
            expectedRevision,
          });
          return ok(JSON.stringify({ saved: true, revision: result.revision, wordCount: result.wordCount }));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (/STORY_PROJECT_CONFLICT/u.test(message)) {
            return fail(`写入冲突：正文在你读取后被改过。请先 novel_read_chapter 重读，再基于最新内容改写。${message}`);
          }
          return fail(message);
        }
      },
    },
  ];
}
