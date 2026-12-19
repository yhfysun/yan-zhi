import type { ToolDefinition } from '../../types';
import type { ApiModuleName } from './index';

// 页面数据集工具（2026-12-19）：把"爬取/手动/运行结果"沉淀成的结构化数据集，
// 像页面资产一样暴露 list/detail/写入 给模型，让模型自主发现、查询、回写。
// 并入现有 'page-asset' 模块（不新增 ApiModuleName，避免破坏既有分类/计数断言）。
const DATASET_TOOLS: ToolDefinition[] = [
  {
    name: 'api_dataset_list',
    description: '列出当前用户可见的页面数据集（爬取/手动/从运行固化的结构化数据表）。返回摘要（标题/来源/列数/行数/URL）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        sourceKind: { type: 'string', enum: ['browser', 'manual', 'run', 'import'] },
        page: { type: 'number' },
        pageSize: { type: 'number' },
      },
    },
  },
  {
    name: 'api_dataset_get',
    description: '读取一个数据集的一页表格数据：返回列定义、本页行、服务端权威 total 与分页状态；支持关键字过滤与按列排序。脱敏列服务端即返回掩码。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        page: { type: 'number' },
        pageSize: { type: 'number' },
        filter: { type: 'string', description: '命中任意单元格子串' },
        sortKey: { type: 'string' },
        sortDir: { type: 'string', enum: ['asc', 'desc'] },
      },
      required: ['id'],
    },
  },
  {
    name: 'api_dataset_create',
    description: '创建一个页面数据集：声明列（key/label/type=text|number|date、masked 脱敏、primary 去重键），可带初始行。用于把 pageAgent 爬到的结构化数据落库。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        columns: { type: 'array', items: { type: 'object' } },
        rows: { type: 'array', items: { type: 'object' } },
        sourceKind: { type: 'string', enum: ['browser', 'manual', 'run', 'import'] },
        url: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'columns'],
    },
  },
  {
    name: 'api_dataset_append',
    description: '向已有数据集追加行；若列声明了 primary，则按主键幂等去重（重复主键跳过，不产生整页重复）。超行数上限会淘汰最旧并如实回报 dropped。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        rows: { type: 'array', items: { type: 'object' } },
      },
      required: ['id', 'rows'],
    },
  },
  {
    name: 'api_dataset_delete',
    description: '删除自己创建的数据集（含其行）。内置/他人数据集不可删。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
];

export function registerDatasetTools(m: Map<ApiModuleName, ToolDefinition[]>) {
  const arr = m.get('page-asset') || [];
  for (const t of DATASET_TOOLS) if (!arr.some((x) => x.name === t.name)) arr.push(t);
  m.set('page-asset', arr);
}
