/**
 * 公版书 / 学习库章节 → 知识库（接入向量 RAG）。
 *
 * 复用现成 KB 管道（addKnowledgeDoc）：结构化切分（见 kb-chunk，P1）+ 后台向量化 +
 * 出处 URL（metadata.url，P2 的 resolveDocSourceUrl 直接带出章节原文地址）——
 * 不另造检索栈。让「向整本书/某章提问、答案带原文引用与链接」成为可能。
 *
 * ★ 纯编排 + 依赖注入 readChapter：生产注入 book-source-service 的 readXxx；测试喂假数据，零网络。
 */
import { addKnowledgeDoc } from '../services/kb.js';
import { ensureSourceVersion } from '../services/knowledge-workbench.js';
import type { SourceChapter } from './book-source-engine.js';
import type { SourceChapterContent } from './book-source-service.js';

export interface IngestChaptersInput {
  userId: string;
  baseId: string;
  bookName: string;
  chapters: SourceChapter[];
  /** 读取单章正文（章节标题 + 段落数组）。生产 = service.readBuiltin/readCustom。 */
  readChapter: (chapter: SourceChapter, index: number) => Promise<SourceChapterContent>;
  /** 最多导入多少章（防超大书一次性灌爆；默认 200）。 */
  maxChapters?: number;
}

export interface IngestChaptersResult {
  docCount: number;
  chunkCount: number;
  skipped: number;
}

/** 把章节列表逐章写入知识库：一章一文档，检索粒度合适；正文拼成带标题的 markdown。 */
export async function ingestChaptersToKb(input: IngestChaptersInput): Promise<IngestChaptersResult> {
  const cap = Math.max(1, Math.min(Number(input.maxChapters) || 200, 1000));
  let docCount = 0;
  let chunkCount = 0;
  let skipped = 0;
  const chapterWindow = input.chapters.slice(0, cap);
  for (let index = 0; index < chapterWindow.length; index += 1) {
    const ch = chapterWindow[index];
    const content = await input.readChapter(ch, index);
    const body = (content?.paragraphs || []).map((p) => String(p).trim()).filter(Boolean).join('\n\n');
    if (!body.trim()) { skipped++; continue; } // 空章不入库
    const title = String(content?.title || ch.title || '').trim() || '未命名章节';
    const docContent = `# ${title}\n\n${body}`;
    const added = await addKnowledgeDoc(input.userId, input.baseId, {
      name: `${input.bookName} · ${title}`.slice(0, 200),
      content: docContent,
      // url 让 P2 的 resolveDocSourceUrl 带出章节原文地址，供问答引用/检索可点
      metadata: { url: ch.url || null, source: 'public-domain-book', bookName: input.bookName, chapterTitle: title },
    });
    ensureSourceVersion(added.doc.id, docContent);
    docCount++;
    chunkCount += added.chunkCount;
  }
  return { docCount, chunkCount, skipped };
}
