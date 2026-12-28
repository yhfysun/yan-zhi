import type { FsAdapter } from '../platform/types';
import type {
  OfficeTemplateField,
  WorkspaceOfficeTemplate,
} from '@yan-zhi/shared';
import {
  OFFICE_TEMPLATE_KIND_LABEL,
  officeTemplateKindFromPath,
} from '@yan-zhi/shared';
import {
  basenamePath,
  joinPath,
  stripExtensionPath,
} from '../tool/builtin/fs-walk';

export const WORKSPACE_OFFICE_TEMPLATES_DIR = '.office-templates';
export const WORKSPACE_OFFICE_TEMPLATE_MAX_BYTES = 64 * 1024 * 1024;

const KIND_ACCENT = {
  doc: '#2563EB',
  sheet: '#15803D',
  slides: '#C2410C',
} as const;

interface WorkspaceTemplateMeta {
  name?: string;
  description?: string;
  tags?: string[];
  fields?: OfficeTemplateField[];
  createdAt?: number;
}

function safeTemplateStem(raw: string): string {
  return String(raw || '模板')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 96) || '模板';
}

export function workspaceOfficeTemplateDir(workspaceDir: string): string {
  return joinPath(String(workspaceDir || '').replace(/[\\/]+$/, ''), WORKSPACE_OFFICE_TEMPLATES_DIR);
}

export function encodeWorkspaceOfficeTemplateId(fileName: string): string {
  return `workspace:${encodeURIComponent(String(fileName || ''))}`;
}

export function decodeWorkspaceOfficeTemplateId(id: string): string | null {
  const raw = String(id || '');
  if (!raw.startsWith('workspace:')) return null;
  try {
    const name = decodeURIComponent(raw.slice('workspace:'.length));
    const base = basenamePath(name);
    if (!base || base !== name || /[\\/]/.test(base) || base.startsWith('.')) return null;
    return base;
  } catch {
    return null;
  }
}

function metaPathFor(filePath: string): string {
  return `${filePath}.meta.json`;
}

async function readMeta(fs: FsAdapter, filePath: string): Promise<WorkspaceTemplateMeta> {
  try {
    if (!(await fs.exists(metaPathFor(filePath)))) return {};
    const raw = await fs.readFile(metaPathFor(filePath));
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as WorkspaceTemplateMeta : {};
  } catch {
    return {};
  }
}

function sanitizeFields(value: unknown): OfficeTemplateField[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(['text', 'textarea', 'date', 'number', 'select', 'table']);
  return value
    .filter((item) => item && typeof item === 'object')
    .slice(0, 40)
    .map((item) => {
      const row = item as Record<string, unknown>;
      const key = String(row.key || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
      const type = String(row.type || 'text');
      if (!key || !allowed.has(type)) return null;
      return {
        key,
        label: String(row.label || key).slice(0, 80),
        type: type as OfficeTemplateField['type'],
        required: row.required === true,
        placeholder: typeof row.placeholder === 'string' ? row.placeholder.slice(0, 160) : '',
        help: typeof row.help === 'string' ? row.help.slice(0, 240) : '',
        options: Array.isArray(row.options)
          ? row.options.slice(0, 30).map((option) => {
            const o = option && typeof option === 'object' ? option as Record<string, unknown> : {};
            return { value: String(o.value ?? o.label ?? ''), label: String(o.label ?? o.value ?? '') };
          })
          : undefined,
        columns: Array.isArray(row.columns)
          ? row.columns.slice(0, 20).map((column) => {
            const c = column && typeof column === 'object' ? column as Record<string, unknown> : {};
            return {
              key: String(c.key || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40),
              label: String(c.label || c.key || '').slice(0, 80),
              type: c.type === 'number' || c.type === 'date' ? c.type : 'text',
              placeholder: typeof c.placeholder === 'string' ? c.placeholder.slice(0, 120) : '',
            };
          }).filter((column) => !!column.key)
          : undefined,
      };
    })
    .filter(Boolean) as OfficeTemplateField[];
}

export async function listWorkspaceOfficeTemplates(
  fs: FsAdapter,
  workspaceDir: string,
): Promise<WorkspaceOfficeTemplate[]> {
  const root = String(workspaceDir || '').trim();
  if (!root) return [];
  const dir = workspaceOfficeTemplateDir(root);
  if (!(await fs.exists(dir).catch(() => false))) return [];
  const names = await fs.readDir(dir).catch(() => []);
  const items: WorkspaceOfficeTemplate[] = [];
  for (const rawName of names) {
    if (!rawName || rawName.startsWith('.') || rawName.endsWith('.meta.json')) continue;
    const kind = officeTemplateKindFromPath(rawName);
    if (!kind) continue;
    const filePath = joinPath(dir, rawName);
    try {
      if (fs.stat) {
        const st = await fs.stat(filePath);
        if (st.isDir || st.size <= 0 || st.size > WORKSPACE_OFFICE_TEMPLATE_MAX_BYTES) continue;
      }
    } catch {
      continue;
    }
    const meta = await readMeta(fs, filePath);
    const stem = stripExtensionPath(rawName).split(/[\\/]/).pop() || rawName;
    const name = String(meta.name || stem).trim().slice(0, 80) || stem;
    const description = String(meta.description || '').trim();
    items.push({
      id: encodeWorkspaceOfficeTemplateId(rawName),
      kind,
      name,
      category: '工作区模板',
      summary: description || `工作区模板，可直接复制使用；也可让 AI 读取后改写内容。`,
      tags: ['工作区', OFFICE_TEMPLATE_KIND_LABEL[kind], ...(Array.isArray(meta.tags) ? meta.tags.slice(0, 8).map(String) : [])],
      accent: KIND_ACCENT[kind],
      source: 'workspace',
      fields: [] as [],
      filePath,
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export interface SaveWorkspaceOfficeTemplateInput {
  sourcePath: string;
  name?: string;
  description?: string;
  tags?: string[];
  fields?: OfficeTemplateField[];
}

export interface SavedWorkspaceOfficeTemplate {
  id: string;
  kind: NonNullable<ReturnType<typeof officeTemplateKindFromPath>>;
  name: string;
  filePath: string;
}

export async function saveWorkspaceOfficeTemplate(
  fs: FsAdapter,
  workspaceDir: string,
  input: SaveWorkspaceOfficeTemplateInput,
): Promise<SavedWorkspaceOfficeTemplate> {
  const root = String(workspaceDir || '').trim();
  if (!root) throw new Error('未设置工作目录，无法保存模板');
  const kind = officeTemplateKindFromPath(input.sourcePath);
  if (!kind) throw new Error('仅支持将 .docx / .xlsx / .pptx 保存为办公模板');
  if (!(await fs.exists(input.sourcePath).catch(() => false))) throw new Error('源文档不存在');
  if (fs.stat) {
    const st = await fs.stat(input.sourcePath);
    if (st.isDir) throw new Error('源路径不是文件');
    if (st.size <= 0) throw new Error('源文档为空');
    if (st.size > WORKSPACE_OFFICE_TEMPLATE_MAX_BYTES) throw new Error('源文档超过 64MB，不适合保存为模板');
  }

  const dir = workspaceOfficeTemplateDir(root);
  await fs.mkdir(dir);
  const sourceBase = basenamePath(input.sourcePath);
  const ext = sourceBase.match(/\.[^.]+$/)?.[0]?.toLowerCase() || ({ doc: '.docx', sheet: '.xlsx', slides: '.pptx' } as const)[kind];
  const stem = safeTemplateStem(input.name || stripExtensionPath(sourceBase).split(/[\\/]/).pop() || '');
  let target = joinPath(dir, `${stem}${ext}`);
  let n = 2;
  while (await fs.exists(target).catch(() => false) && n < 1000) {
    target = joinPath(dir, `${stem} (${n})${ext}`);
    n += 1;
  }
  if (fs.copy) {
    await fs.copy(input.sourcePath, target);
  } else {
    const b64 = await fs.readFileBase64(input.sourcePath);
    await fs.writeFileBase64(target, b64);
  }

  const meta: WorkspaceTemplateMeta = {
    name: stem,
    description: String(input.description || '').trim().slice(0, 600),
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 12).map((tag) => String(tag).slice(0, 30)) : [],
    fields: sanitizeFields(input.fields),
    createdAt: Date.now(),
  };
  try {
    await fs.writeFile(metaPathFor(target), JSON.stringify(meta, null, 2));
  } catch {
    // 元数据失败不阻断模板文件本身落盘。
  }

  const fileName = basenamePath(target);
  return {
    id: encodeWorkspaceOfficeTemplateId(fileName),
    kind,
    name: stem,
    filePath: target,
  };
}
