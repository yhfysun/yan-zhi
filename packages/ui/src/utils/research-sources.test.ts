import { describe, expect, it } from 'vitest';
import {
  buildResearchConversationState,
  extractResearchCitationIds,
  groupResearchSources,
  mergeResearchReadPayload,
  parseResearchToolResult,
  researchToolName,
} from './research-sources';

function toolEnvelope(payload: unknown, isError = false): string {
  return JSON.stringify({
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError,
  });
}

describe('research tool result parsing', () => {
  it('turns a joint search tool result into grouped, stable sources', () => {
    const state = buildResearchConversationState([
      {
        role: 'assistant',
        toolCalls: [{
          id: 'call-search',
          function: {
            name: 'research_search',
            arguments: JSON.stringify({ query: '官方资料', channels: ['web', 'github'] }),
          },
        }],
      },
      {
        role: 'tool',
        toolCallId: 'call-search',
        content: toolEnvelope({
          ok: true,
          partial: false,
          query: '官方资料',
          failures: [],
          budget: {
            action: 'search',
            used: 1,
            limit: 20,
            remaining: 19,
            resetAt: 1,
            maxSources: 30,
            maxChars: 40_000,
            timeoutMs: 25_000,
          },
          items: [
            {
              sourceId: 'S1',
              channel: 'web',
              title: '官方规范',
              url: 'https://example.com/spec',
              author: 'Example',
              publishedAt: '2026-12-03',
              text: '官方说明正文',
            },
            {
              sourceId: 'S2',
              channel: 'github',
              title: '示例仓库',
              url: 'https://github.com/example/repo',
              author: 'example',
              publishedAt: '2026-12-02',
              text: 'README 摘要',
            },
          ],
        }),
      },
    ]);

    expect(state.sources.map((source) => source.sourceId)).toEqual(['S1', 'S2']);
    expect(state.groups.map((group) => group.label)).toEqual(['网页', 'GitHub']);
    expect(state.groups[0].sources[0]).toMatchObject({
      title: '官方规范',
      summary: '官方说明正文',
      contentLoaded: false,
    });
    expect(state.steps[0]).toMatchObject({
      action: 'search',
      status: 'ok',
      sourceIds: ['S1', 'S2'],
    });
  });

  it('keeps a partial result visible with channel failures and quota metadata', () => {
    const state = buildResearchConversationState([
      {
        role: 'assistant',
        toolCalls: [{
          id: 'call-search',
          toolName: 'research_search',
          arguments: { query: '联合检索' },
        }],
      },
      {
        role: 'tool',
        toolCallId: 'call-search',
        content: toolEnvelope({
          ok: true,
          partial: true,
          items: [{
            sourceId: 'S1',
            channel: 'web',
            title: '可用来源',
            url: 'https://example.com/ok',
            text: '正文',
          }],
          failures: [{
            channel: 'bilibili',
            code: 'RATE_LIMITED',
            message: 'B 站限流',
            hint: '稍后重试',
          }],
          budget: {
            action: 'search',
            used: 20,
            limit: 20,
            remaining: 0,
            maxSources: 30,
            maxChars: 40_000,
            timeoutMs: 25_000,
          },
        }),
      },
    ]);

    expect(state.steps[0].status).toBe('partial');
    expect(state.failures).toEqual([
      expect.objectContaining({ channel: 'bilibili', code: 'RATE_LIMITED' }),
    ]);
    expect(state.latestBudget?.remaining).toBe(0);
  });

  it('parses the shared tool envelope and tool name shapes', () => {
    const parsed = parseResearchToolResult(toolEnvelope({ ok: true, items: [] }));
    expect(parsed?.payload.ok).toBe(true);
    expect(researchToolName({ function: { name: 'research_read' } })).toBe('research_read');
    expect(researchToolName({ toolName: 'research_transcript' })).toBe('research_transcript');
  });
});

describe('research source reads and citations', () => {
  it('merges continued reading content into the same source id', () => {
    const base = groupResearchSources([
      {
        sourceId: 'S1',
        channel: 'web',
        title: '官方规范',
        url: 'https://example.com/spec',
        author: 'Example',
        publishedAt: '2026-12-03',
        summary: '检索摘要',
        content: '',
        contentLoaded: false,
        truncated: false,
        toolCallId: 'call-search',
      },
    ]).flatMap((group) => group.sources);

    const merged = mergeResearchReadPayload(base, {
      ok: true,
      url: 'https://example.com/spec',
      sourceId: 'S1',
      items: [{
        sourceId: 'S1',
        channel: 'web',
        title: '官方规范',
        url: 'https://example.com/spec',
        author: 'Example',
        publishedAt: '2026-12-03',
        text: '清洗后的正文\n\n[内容已截断：原长度 50000 字符]',
        images: ['https://example.com/image-1.jpg'],
        comments: [{
          author: '评论者',
          text: '公开评论',
          likes: 3,
        }],
      }],
      budget: {
        action: 'read',
        used: 2,
        limit: 30,
        remaining: 28,
        resetAt: 1,
        maxSources: 30,
        maxChars: 40_000,
        timeoutMs: 25_000,
      },
    });

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      sourceId: 'S1',
      contentLoaded: true,
      truncated: true,
      images: ['https://example.com/image-1.jpg'],
      comments: [expect.objectContaining({ author: '评论者', text: '公开评论', likes: 3 })],
    });
    expect(merged[0].content).toContain('清洗后的正文');
  });

  it('extracts only validated research citation ids', () => {
    expect(extractResearchCitationIds('结论见 [S1]，旁证见【S2，S3】。')).toEqual(['S1', 'S2', 'S3']);
    expect(extractResearchCitationIds('普通链接 [官网](https://example.com) 与 [S9]')).toEqual(['S9']);
  });
});
