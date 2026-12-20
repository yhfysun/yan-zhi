/**
 * Notion 记忆同步处理器（2026-12-19）。
 *
 * 从已授权的 Notion OAuth connector 拉取最近编辑的页面：
 * - POST /v1/search（按 last_edited_time > watermark 增量）
 * - 提取页面正文 → 纯文本摘要
 *
 * 配置项：
 * - workspaceId（可选，限定搜索范围）
 * - filterPages（可选，逗号分隔的页面标题关键词过滤）
 */
import { registerSyncHandler, type SyncSource } from './memory-sync-scheduler.js';
import { createLogger } from './logger.js';

const logger = createLogger('memory-sync-notion');

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

interface NotionPage {
  id: string;
  object?: string;
  last_edited_time: string;
  url: string;
  parent: { type: string; database_id?: string; page_id?: string };
  properties: Record<string, any>;
}

interface NotionBlock {
  id: string;
  type: string;
  paragraph?: { rich_text: Array<{ plain_text: string }> };
  heading_1?: { rich_text: Array<{ plain_text: string }> };
  heading_2?: { rich_text: Array<{ plain_text: string }> };
  heading_3?: { rich_text: Array<{ plain_text: string }> };
  bulleted_list_item?: { rich_text: Array<{ plain_text: string }> };
  numbered_list_item?: { rich_text: Array<{ plain_text: string }> };
  code?: { rich_text: Array<{ plain_text: string }>; language?: string };
  quote?: { rich_text: Array<{ plain_text: string }> };
  callout?: { rich_text: Array<{ plain_text: string }> };
}

function extractBlockText(block: NotionBlock): string {
  const rt = block.paragraph?.rich_text || block.heading_1?.rich_text || block.heading_2?.rich_text
    || block.heading_3?.rich_text || block.bulleted_list_item?.rich_text || block.numbered_list_item?.rich_text
    || block.quote?.rich_text || block.callout?.rich_text || block.code?.rich_text;
  if (!rt) return '';
  const text = rt.map((r) => r.plain_text).join('');
  if (block.heading_1) return `# ${text}`;
  if (block.heading_2) return `## ${text}`;
  if (block.heading_3) return `### ${text}`;
  if (block.bulleted_list_item) return `- ${text}`;
  if (block.numbered_list_item) return `1. ${text}`;
  if (block.code) return `\`\`\`${block.code.language || ''}\n${text}\n\`\`\``;
  if (block.quote) return `> ${text}`;
  return text;
}

async function fetchNotionPages(accessToken: string, since?: string, filterKeyword?: string): Promise<Array<{
  title: string; content: string; tags: string[]; idempotencyKey: string; externalUrl?: string;
}>> {
  const body: Record<string, unknown> = {
    timestamp: 'last_edited_time',
    order: 'descending',
    page_size: 20,
  };
  if (since) {
    body.filter = {
      property: 'last_edited_time',
      timestamp: 'last_edited_time',
      last_edited_time: { after: since },
    };
  }

  const resp = await fetch(`${NOTION_API}/search`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    throw new Error(`Notion search API ${resp.status}: ${await resp.text().catch(() => '')}`);
  }
  const data = await resp.json() as { results: NotionPage[] };
  const pages = data.results.filter((p) => p.object === 'page' || !p.object); // 只取 page 类型

  const results: Array<{ title: string; content: string; tags: string[]; idempotencyKey: string; externalUrl?: string }> = [];

  for (const page of pages) {
    // 提取标题
    let title = '未命名';
    for (const [, prop] of Object.entries(page.properties)) {
      if (prop?.type === 'title') {
        title = (prop.title || []).map((t: any) => t.plain_text).join('') || title;
        break;
      }
    }

    // 关键词过滤
    if (filterKeyword && !title.includes(filterKeyword)) continue;

    // 获取页面正文（取前 30 个 block 作为摘要）
    let content = '';
    try {
      const blocksResp = await fetch(`${NOTION_API}/blocks/${page.id}/children?page_size=30`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Notion-Version': NOTION_VERSION,
        },
      });
      if (blocksResp.ok) {
        const blocks = (await blocksResp.json()) as { results: NotionBlock[] };
        content = blocks.results
          .map(extractBlockText)
          .filter(Boolean)
          .join('\n')
          .slice(0, 3000); // 限制 3000 token 左右
      }
    } catch (e) {
      logger.warn(`[notion-sync] 获取页面内容失败 (${title}):`, e instanceof Error ? e.message : e);
      content = `（内容获取失败，仅记录标题和编辑时间）`;
    }

    if (!content.trim()) continue;

    results.push({
      title: `[Notion] ${title}`,
      content: `编辑时间: ${page.last_edited_time}\n\n${content}`,
      tags: ['notion', `edited:${page.last_edited_time.slice(0, 10)}`],
      idempotencyKey: `notion-page:${page.id}:${page.last_edited_time}`,
      externalUrl: page.url,
    });
  }

  return results;
}

// 注册处理器
registerSyncHandler({
  type: 'notion',
  async fetchDelta(source: SyncSource, accessToken: string) {
    const since = source.watermark;
    const filterKeyword = source.config?.filterPages?.trim() || undefined;
    return fetchNotionPages(accessToken, since, filterKeyword);
  },
});
