import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getApiToolRegistry, getToolRegistry } from '@yan-zhi/core';
import { APP_GUIDE_DOCS, APP_GUIDE_VERSION } from '@yan-zhi/shared';
import {
  buildBuiltinGuideDocs,
  collectBuiltinGuideTools,
} from '../src/services/builtin-guide';
import { ensureToolsInitialized } from '../src/mcp';
import { isApiExecutableTool } from '../src/mcp/api-tool-executor';

beforeAll(() => ensureToolsInitialized());

const tools = [
  { name: 'route_agent', description: '自动选择最合适的主智能体执行任务', source: 'builtin' as const, executable: true },
  { name: 'tool_list', description: '分类浏览全部工具', source: 'builtin' as const, executable: true },
  { name: 'tool_search', description: '按关键词搜索工具', source: 'api' as const, executable: true },
  { name: 'tool_detail', description: '读取完整工具定义与参数', source: 'api' as const, executable: true },
  { name: 'notes_add', description: '创建用户明确要求记录的笔记', source: 'builtin' as const, executable: true },
  { name: 'news_get_feed', description: '读取资讯中心内容流', source: 'builtin' as const, executable: true },
  { name: 'learning_get_course_step', description: '只读取一个沉浸学习步骤', source: 'builtin' as const, executable: true },
  { name: 'office_create', description: '新建 Word、Excel 或 PPT 文档', source: 'builtin' as const, executable: true },
];

describe('内置应用说明动态目录', () => {
  const docs = buildBuiltinGuideDocs({
    baseDocs: [{ name: '静态说明', content: '# 静态说明\n基础产品说明' }],
    tools,
  });

  it('保留静态产品说明并追加模块索引和 MCP 调用说明', () => {
    expect(docs[0]).toEqual({ name: '静态说明', content: '# 静态说明\n基础产品说明' });
    expect(docs.map((doc) => doc.name)).toContain('模块功能索引');
    expect(docs.map((doc) => doc.name)).toContain('MCP 工具调用索引');
  });

  it('模块索引包含状态、职责和工具入口', () => {
    const modules = docs.find((doc) => doc.name === '模块功能索引')!.content;
    expect(modules).toContain('notes');
    expect(modules).toContain('notes_');
    expect(modules).toContain('news');
    expect(modules).toContain('tooled');
    expect(modules).toContain('internal');
  });

  it('按分类生成工具目录，并包含真实工具名和描述', () => {
    const allCatalog = docs
      .filter((doc) => doc.name.startsWith('工具目录 · '))
      .map((doc) => doc.content)
      .join('\n');
    for (const tool of tools) {
      expect(allCatalog).toContain(tool.name);
      expect(allCatalog).toContain(tool.description);
    }
    expect(docs.map((doc) => doc.name)).toContain('工具目录 · orchestrate');
    expect(docs.map((doc) => doc.name)).toContain('工具目录 · notes');
    expect(docs.map((doc) => doc.name)).toContain('工具目录 · news');
    expect(docs.map((doc) => doc.name)).toContain('工具目录 · learning');
  });

  it('重复工具名只保留一条，避免知识库目录重复', () => {
    const dup = buildBuiltinGuideDocs({
      baseDocs: [],
      tools: [tools[0], tools[0]],
    });
    const catalog = dup.find((doc) => doc.name === '工具目录 · orchestrate')!.content;
    expect(catalog.match(/route_agent/g)?.length).toBe(1);
  });

  it('MCP 重置入口不再用空文档清空内置知识库', () => {
    const repo = resolve(__dirname, '..', '..', '..');
    const source = readFileSync(resolve(repo, 'apps/server/src/mcp/api-tool-executor.ts'), 'utf8');
    expect(source).toContain("case 'api_kb_builtin_guide_reset'");
    expect(source).toContain('buildBuiltinGuideDocs({ baseDocs: APP_GUIDE_DOCS, tools })');
    expect(source).not.toContain('resetBuiltinAppGuide(uid, [])');
  });

  it('真实注册表能生成 route_agent、笔记、资讯和学习工具目录', () => {
    const realTools = collectBuiltinGuideTools({
      builtin: getToolRegistry().list(),
      api: [...getApiToolRegistry().values()],
      isExecutable: isApiExecutableTool,
    });
    const realDocs = buildBuiltinGuideDocs({ baseDocs: [], tools: realTools });
    const catalog = realDocs.map((doc) => doc.content).join('\n');
    for (const name of [
      'route_agent', 'notes_add', 'news_get_feed',
      'learning_get_course_step', 'office_create', 'tool_detail',
    ]) {
      expect(catalog).toContain(name);
    }
    expect(realTools.length).toBeGreaterThan(100);
  });

  it('服务启动时会确保内置说明随工具目录刷新，而不是等用户手动打开知识库页', () => {
    const repo = resolve(__dirname, '..', '..', '..');
    const source = readFileSync(resolve(repo, 'apps/server/src/index.ts'), 'utf8');
    expect(source).toContain('ensureBuiltinAppGuide');
    expect(source).toContain('buildBuiltinGuideDocs');
    expect(source).toContain('builtinGuideVersion');
  });

  it('内置知识库包含测试模式、一键渗透验证和常用协议说明', () => {
    expect(APP_GUIDE_VERSION).toBeGreaterThanOrEqual(15);
    const docs = APP_GUIDE_DOCS.find((doc) => doc.name === '测试模式与一键渗透验证');
    expect(docs).toBeTruthy();
    expect(docs!.content).toContain('SSE');
    expect(docs!.content).toContain('自定义');
    expect(docs!.content).toContain('一键渗透验证');
    expect(docs!.content).toContain('JWT');
    expect(docs!.content).toContain('SQL 注入');
    expect(docs!.content).toContain('AppScan');
  });

  it('内置知识库同步办公模板中心与四项跨工具机制', () => {
    const docs = APP_GUIDE_DOCS.find((doc) =>
      doc.name === '办公模板、Skill 分发、资讯日报、语音成稿与决策考古');
    expect(docs).toBeTruthy();
    expect(docs!.content).toContain('office_template_list');
    expect(docs!.content).toContain('AGENTS.md');
    expect(docs!.content).toContain('POST /api/news/digest/generate');
    expect(docs!.content).toContain('说话即成稿与选区改写');
    expect(docs!.content).toContain('note_meeting_item');
    expect(docs!.content).toContain('meeting_items_search');
  });
});
