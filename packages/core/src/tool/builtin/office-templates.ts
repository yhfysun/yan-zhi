// 办公模板 AI 工具：先发现模板，再语义匹配或问用户，最后渲染；也支持把生成结果沉淀成新模板。
import type {
  OfficeTemplate,
  OfficeTemplatePublicItem,
  WorkspaceOfficeTemplate,
} from '@yan-zhi/shared';
import {
  OFFICE_TEMPLATE_KIND_EXT,
  OFFICE_TEMPLATE_KIND_LABEL,
  normalizeOfficeTemplateValues,
  toPublicOfficeTemplate,
} from '@yan-zhi/shared';
import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { getPlatformAdapter } from '../../platform/types';
import { getBuiltinOfficeTemplate, getBuiltinOfficeTemplates } from '../../office/office-template-catalog';
import { renderBuiltinOfficeTemplateFile, copyWorkspaceOfficeTemplateFile } from '../../office/office-template-render';
import {
  listWorkspaceOfficeTemplates,
  saveWorkspaceOfficeTemplate,
} from '../../office/workspace-office-templates';
import { basenamePath, joinPath, resolveToolPath } from './fs-walk';
import { toolError } from '../result';

function toolOk(data: unknown): McpCallResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false };
}

function safeOutputName(raw: unknown, fallback: string): string {
  return String(raw || fallback || '未命名')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120) || '未命名';
}

async function availablePath(dir: string, base: string, ext: string): Promise<string> {
  const fs = getPlatformAdapter().fs;
  let candidate = joinPath(dir, base + ext);
  let n = 2;
  while (await fs.exists(candidate).catch(() => false) && n < 1000) {
    candidate = joinPath(dir, `${base} (${n})${ext}`);
    n += 1;
  }
  return candidate;
}

async function ensureDirectory(dir: string): Promise<void> {
  const fs = getPlatformAdapter().fs;
  await fs.mkdir(dir);
  if (fs.stat && !(await fs.stat(dir)).isDir) throw new Error(`目标不是目录：${dir}`);
}

interface TemplateListItem extends OfficeTemplatePublicItem {
  filePath?: string;
}

function scoreTemplate(item: TemplateListItem, query: string): number {
  if (!query) return 0;
  const name = item.name.toLowerCase();
  const category = item.category.toLowerCase();
  const summary = item.summary.toLowerCase();
  const tags = item.tags.map((tag) => tag.toLowerCase());
  let score = 0;
  if (name === query) score += 30;
  else if (name.includes(query)) score += 14;
  if (category.includes(query)) score += 8;
  if (summary.includes(query)) score += 5;
  for (const tag of tags) {
    if (tag === query) score += 12;
    else if (tag.includes(query) || query.includes(tag)) score += 6;
  }
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    for (const token of tokens) {
      if (name.includes(token)) score += 7;
      if (tags.some((tag) => tag.includes(token))) score += 4;
      if (summary.includes(token) || category.includes(token)) score += 2;
    }
  }
  return score;
}

async function allTemplates(workspaceDir?: string): Promise<{
  builtin: OfficeTemplate[];
  workspace: WorkspaceOfficeTemplate[];
  publicItems: TemplateListItem[];
}> {
  const fs = getPlatformAdapter().fs;
  const builtin = getBuiltinOfficeTemplates();
  const workspace = await listWorkspaceOfficeTemplates(fs, workspaceDir || '');
  const publicItems: TemplateListItem[] = [
    ...builtin.map((template) => toPublicOfficeTemplate(template)),
    ...workspace.map((template) => ({
      ...toPublicOfficeTemplate(template),
      filePath: template.filePath,
    })),
  ];
  return { builtin, workspace, publicItems };
}

export class OfficeTemplateListTool implements BuiltInTool {
  name = 'office_template_list';
  description =
    '查看可用办公模板（内置模板 + 工作区模板），用于 Word/Excel/PPT 生成前的模板发现和语义匹配。' +
    '推荐流程：用户明确要某类文档时，先调用本工具（可不传 q，按 kind 看候选；或传少量关键词过滤），' +
    '阅读 name/category/summary/tags 做语义判断：只有一个明显合适且用户意图清楚时，继续用 id 再查一次拿到 fields 并生成；' +
    '出现两个以上候选或风格取舍不明确时，用 ask_user 给用户 2-3 个模板选项，并附“不使用模板，直接生成”；' +
    '没有合适模板时直接自由生成，不要硬套。' +
    '确定模板后用 id 查询完整字段，再调用 office_template_render。' +
    '工作区模板是用户或 AI 之前沉淀的现成文件，source=workspace，可复制后继续用 office_read/office_write 改。';

  inputSchema = {
    type: 'object',
    properties: {
      id: { type: 'string', description: '模板 ID；传 id 时返回该模板完整字段定义' },
      kind: { type: 'string', enum: ['doc', 'sheet', 'slides'], description: '文件类型：doc=Word、sheet=Excel、slides=PPT' },
      category: { type: 'string', description: '分类过滤，如 公文、财务、项目、汇报' },
      q: { type: 'string', description: '关键词过滤，如 通知、会议纪要、报销；不确定时不要传，先看完整候选' },
      includeWorkspace: { type: 'boolean', description: '是否包含工作区模板，默认 true' },
      includeFields: { type: 'boolean', description: '是否直接返回 fields，默认 false；选定 id 时会自动返回完整字段' },
      limit: { type: 'number', description: '最多返回多少个候选，默认 20，上限 50' },
    },
    required: [],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      const includeWorkspace = args.includeWorkspace !== false;
      const { publicItems } = await allTemplates(ctx?.workspaceDir);
      const requestedId = String(args.id || '').trim();
      const sourceItems = includeWorkspace ? publicItems : publicItems.filter((item) => item.source === 'builtin');

      if (requestedId) {
        const item = sourceItems.find((candidate) => candidate.id === requestedId);
        if (!item) return toolError(`模板不存在：${requestedId}`);
        return toolOk({
          template: { ...item, fields: item.fields },
          guidance: '字段已给出。先根据用户材料和上下文填写；缺失的非关键信息可合理补全并说明，关键主体/金额/日期不明确时用一次 ask_user 集中问清。',
        });
      }

      const kind = typeof args.kind === 'string' ? args.kind : '';
      const category = String(args.category || '').trim().toLowerCase();
      const query = String(args.q || '').trim().toLowerCase();
      let list = sourceItems.filter((item) => !kind || item.kind === kind);
      if (category) list = list.filter((item) => item.category.toLowerCase().includes(category));
      if (query) {
        list = list
          .map((item) => ({ item, score: scoreTemplate(item, query) }))
          .filter((row) => row.score > 0)
          .sort((a, b) => b.score - a.score)
          .map((row) => row.item);
      } else {
        const order = { doc: 0, sheet: 1, slides: 2 } as const;
        list = [...list].sort((a, b) => {
          if (a.source !== b.source) return a.source === 'workspace' ? -1 : 1;
          return order[a.kind] - order[b.kind] || a.category.localeCompare(b.category, 'zh-CN');
        });
      }

      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const total = list.length;
      const includeFields = args.includeFields === true;
      const templates = list.slice(0, limit).map((item) => {
        const out: TemplateListItem = { ...item };
        if (!includeFields) delete (out as Partial<TemplateListItem>).fields;
        return out;
      });
      return toolOk({
        total,
        templates,
        guidance:
          total === 0
            ? '没有匹配模板。不要硬套模板：直接用 office_create + office_write 或按需写 Python 生成；如果产出的版式值得复用，生成后调用 office_template_save 保存成新模板。'
            : total === 1
              ? '只有一个候选。确认语义确实匹配后可传 id 查询字段；信息不足以确认时先问用户。'
              : '请根据 name/category/summary/tags 做语义匹配。若存在明显唯一最佳项，可传 id 查看字段；若有多个合理候选，用 ask_user 让用户选择，并加“不使用模板，直接生成”。',
      });
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

export class OfficeTemplateRenderTool implements BuiltInTool {
  name = 'office_template_render';
  description =
    '按指定办公模板生成新文件并落到工作区。内置模板会按 fields 渲染真实 DOCX/XLSX/PPTX；' +
    '工作区模板会复制一份，之后可继续用 office_read/office_write 或 Python 改写。' +
    '调用前先用 office_template_list({id}) 查看 fields；values 必须使用字段 key。' +
    '不要擅自覆盖已有文件，工具会自动在重名时追加序号。';

  inputSchema = {
    type: 'object',
    properties: {
      templateId: { type: 'string', description: '来自 office_template_list 的模板 ID' },
      dir: { type: 'string', description: '输出目录，省略为当前工作目录；可传相对目录' },
      name: { type: 'string', description: '输出文件名（不含扩展名）' },
      values: {
        type: 'object',
        description: '按模板 fields 填写的结构化值；table 字段传对象数组',
        additionalProperties: true,
      },
    },
    required: ['templateId', 'name'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      const templateId = String(args.templateId || '').trim();
      if (!templateId) return toolError('templateId 不能为空');
      const workspaceDir = ctx?.workspaceDir || '';
      const fs = getPlatformAdapter().fs;
      const dir = resolveToolPath(typeof args.dir === 'string' ? args.dir : '', workspaceDir);
      if (!dir || dir === '.') return toolError('未设置工作目录，请提供 dir');
      await ensureDirectory(dir);

      const builtin = getBuiltinOfficeTemplate(templateId);
      if (builtin) {
        const normalized = normalizeOfficeTemplateValues(builtin, args.values);
        if (normalized.errors.length) return toolError(normalized.errors.join('；'));
        const base = safeOutputName(args.name, builtin.name);
        const out = await availablePath(dir, base, OFFICE_TEMPLATE_KIND_EXT[builtin.kind]);
        const result = await renderBuiltinOfficeTemplateFile(builtin, normalized.values, out, workspaceDir);
        return toolOk({
          ok: true,
          path: result.path,
          template: { id: builtin.id, name: builtin.name, kind: builtin.kind, source: builtin.source },
          verification: result.verification,
          message: `已按「${builtin.name}」模板生成 ${basenamePath(result.path)}`,
        });
      }

      const workspaceTemplates = await listWorkspaceOfficeTemplates(fs, workspaceDir);
      const workspaceTemplate = workspaceTemplates.find((item) => item.id === templateId);
      if (!workspaceTemplate) return toolError(`模板不存在：${templateId}`);
      const base = safeOutputName(args.name, workspaceTemplate.name);
      const out = await availablePath(dir, base, OFFICE_TEMPLATE_KIND_EXT[workspaceTemplate.kind]);
      await copyWorkspaceOfficeTemplateFile(workspaceTemplate.filePath, out);
      return toolOk({
        ok: true,
        path: out,
        template: {
          id: workspaceTemplate.id,
          name: workspaceTemplate.name,
          kind: workspaceTemplate.kind,
          source: workspaceTemplate.source,
        },
        message: `已复制工作区模板「${workspaceTemplate.name}」为 ${basenamePath(out)}。如需填充内容，请继续 office_read 后改写。`,
      });
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

export class OfficeTemplateSaveTool implements BuiltInTool {
  name = 'office_template_save';
  description =
    '把一份已经生成好的 Word/Excel/PPT 文件沉淀为可复用工作区模板。' +
    '适用于用户说“以后就按这个格式/把这份做成模板”，或你自由生成了一份版式质量较高的代表性文件。' +
    '模板会保存到工作区 .office-templates，不改动原文件；之后 office_template_list 可以查到，工作台也能直接选择。';

  inputSchema = {
    type: 'object',
    properties: {
      path: { type: 'string', description: '已有 .docx/.xlsx/.pptx 文件路径（绝对路径或相对工作目录）' },
      name: { type: 'string', description: '模板名称；省略时沿用文件名' },
      description: { type: 'string', description: '模板用途与适用场景，供后续语义匹配' },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: '检索标签，如 公文、通知、红头、财务',
      },
    },
    required: ['path'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    try {
      const workspaceDir = ctx?.workspaceDir || '';
      if (!workspaceDir) return toolError('未设置工作目录，无法保存模板');
      const sourcePath = resolveToolPath(args.path, workspaceDir);
      const fs = getPlatformAdapter().fs;
      const saved = await saveWorkspaceOfficeTemplate(fs, workspaceDir, {
        sourcePath,
        name: typeof args.name === 'string' ? args.name : '',
        description: typeof args.description === 'string' ? args.description : '',
        tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
      });
      return toolOk({
        ok: true,
        templateId: saved.id,
        name: saved.name,
        kind: saved.kind,
        kindLabel: OFFICE_TEMPLATE_KIND_LABEL[saved.kind],
        path: saved.filePath,
        message: `已把「${saved.name}」保存为${OFFICE_TEMPLATE_KIND_LABEL[saved.kind]}模板，后续可用 office_template_list 发现并复用。`,
      });
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e));
    }
  }
}

