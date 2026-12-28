// 办公模板契约：内置模板、工作区模板、AI 工具和工作台 UI 共用同一套类型与校验。

export type OfficeTemplateKind = 'doc' | 'sheet' | 'slides';
export type OfficeTemplateFieldType = 'text' | 'textarea' | 'date' | 'number' | 'select' | 'table';
export type OfficeTemplateColumnType = 'text' | 'number' | 'date';

export const OFFICE_TEMPLATE_KIND_EXT: Record<OfficeTemplateKind, string> = {
  doc: '.docx',
  sheet: '.xlsx',
  slides: '.pptx',
};

export const OFFICE_TEMPLATE_KIND_LABEL: Record<OfficeTemplateKind, string> = {
  doc: 'Word',
  sheet: 'Excel',
  slides: 'PPT',
};

export interface OfficeTemplateOption {
  value: string;
  label: string;
}

export interface OfficeTemplateTableColumn {
  key: string;
  label: string;
  type?: OfficeTemplateColumnType;
  placeholder?: string;
  width?: number;
}

export interface OfficeTemplateField {
  key: string;
  label: string;
  type: OfficeTemplateFieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  defaultValue?: string | number;
  options?: OfficeTemplateOption[];
  columns?: OfficeTemplateTableColumn[];
  defaultRows?: number;
  maxRows?: number;
}

export interface DocMetaBlock {
  type: 'meta';
  text: string;
  align?: 'left' | 'center' | 'right';
  color?: string;
  sizePt?: number;
  bold?: boolean;
}

export interface DocTitleBlock {
  type: 'title';
  text: string;
}

export interface DocHeadingBlock {
  type: 'heading';
  text: string;
  level?: 1 | 2;
}

export interface DocParagraphBlock {
  type: 'paragraph';
  text: string;
  align?: 'left' | 'center' | 'right' | 'justify';
  indent?: boolean;
  bold?: boolean;
  color?: string;
  sizePt?: number;
}

export interface DocBulletsBlock {
  type: 'bullets';
  text: string;
}

export interface DocTableBlock {
  type: 'table';
  field: string;
  columns: Array<{ key: string; label: string; width?: number }>;
  emptyRows?: number;
  headerFill?: string;
  optional?: boolean;
}

export interface DocDividerBlock {
  type: 'divider';
  color?: string;
}

export interface DocSpacerBlock {
  type: 'spacer';
  pt?: number;
}

export interface DocSignatureBlock {
  type: 'signature';
  left?: string;
  right?: string;
}

export type DocBlockSpec =
  | DocMetaBlock
  | DocTitleBlock
  | DocHeadingBlock
  | DocParagraphBlock
  | DocBulletsBlock
  | DocTableBlock
  | DocDividerBlock
  | DocSpacerBlock
  | DocSignatureBlock;

export interface DocRenderSpec {
  engine: 'doc';
  layout: 'gov' | 'modern' | 'contract';
  accent: string;
  blocks: DocBlockSpec[];
}

export interface SheetColumnSpec {
  key: string;
  label: string;
  width: number;
  type?: 'text' | 'number' | 'currency' | 'percent' | 'date' | 'status';
  formula?: string;
}

export interface SheetSummaryCellSpec {
  kind: 'text' | 'sum' | 'average' | 'formula';
  text?: string;
  formula?: string;
  format?: string;
}

export interface SheetSummaryRowSpec {
  label: string;
  cells: Record<string, SheetSummaryCellSpec>;
}

export interface SheetMetaItem {
  label: string;
  text: string;
}

export interface SheetRenderSpec {
  engine: 'sheet';
  sheetName: string;
  accent: string;
  title: string;
  subtitle?: string;
  meta: SheetMetaItem[];
  table: {
    field: string;
    columns: SheetColumnSpec[];
    defaultRows?: number;
  };
  summary?: SheetSummaryRowSpec[];
  notes?: string[];
}

export type SlideSpec =
  | {
      layout: 'cover';
      kicker?: string;
      title: string;
      subtitle?: string;
      presenter?: string;
      date?: string;
    }
  | {
      layout: 'section';
      number?: string;
      title: string;
      subtitle?: string;
    }
  | {
      layout: 'bullets';
      title: string;
      items: string;
      footnote?: string;
    }
  | {
      layout: 'twoCol';
      title: string;
      leftTitle: string;
      left: string;
      rightTitle: string;
      right: string;
    }
  | {
      layout: 'metrics';
      title: string;
      field: string;
      fallback?: Array<{ value: string; label: string; note?: string }>;
    }
  | {
      layout: 'table';
      title: string;
      field: string;
      columns: Array<{ key: string; label: string }>;
    }
  | {
      layout: 'closing';
      title: string;
      subtitle?: string;
    };

export interface SlidesRenderSpec {
  engine: 'slides';
  accent: string;
  accent2: string;
  slides: SlideSpec[];
}

export type OfficeTemplateRenderSpec = DocRenderSpec | SheetRenderSpec | SlidesRenderSpec;

export interface BuiltinOfficeTemplate {
  id: string;
  kind: OfficeTemplateKind;
  name: string;
  category: string;
  summary: string;
  tags: string[];
  accent: string;
  source: 'builtin';
  fields: OfficeTemplateField[];
  renderSpec: OfficeTemplateRenderSpec;
}

export interface WorkspaceOfficeTemplate {
  id: string;
  kind: OfficeTemplateKind;
  name: string;
  category: '工作区模板';
  summary: string;
  tags: string[];
  accent: string;
  source: 'workspace';
  fields: [];
  filePath: string;
}

export type OfficeTemplate = BuiltinOfficeTemplate | WorkspaceOfficeTemplate;

export interface OfficeTemplatePublicItem {
  id: string;
  kind: OfficeTemplateKind;
  name: string;
  category: string;
  summary: string;
  tags: string[];
  accent: string;
  source: 'builtin' | 'workspace';
  fields: OfficeTemplateField[];
}

export type OfficeTemplateValues = Record<string, unknown>;

export interface NormalizedOfficeTemplateValues {
  values: OfficeTemplateValues;
  errors: string[];
}

export function isOfficeTemplateKind(value: unknown): value is OfficeTemplateKind {
  return value === 'doc' || value === 'sheet' || value === 'slides';
}

export function officeTemplateKindFromPath(filePath: string): OfficeTemplateKind | null {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.docx')) return 'doc';
  if (lower.endsWith('.xlsx')) return 'sheet';
  if (lower.endsWith('.pptx')) return 'slides';
  return null;
}

export function toPublicOfficeTemplate(template: OfficeTemplate): OfficeTemplatePublicItem {
  return {
    id: template.id,
    kind: template.kind,
    name: template.name,
    category: template.category,
    summary: template.summary,
    tags: template.tags,
    accent: template.accent,
    source: template.source,
    fields: template.fields,
  };
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeNumber(value: unknown): number | null {
  if (value === '' || value == null) return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

export function normalizeOfficeTemplateValues(
  template: Pick<OfficeTemplate, 'fields'>,
  raw: unknown,
): NormalizedOfficeTemplateValues {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const values: OfficeTemplateValues = {};
  const errors: string[] = [];

  for (const field of template.fields) {
    const source = input[field.key];
    if (field.type === 'table') {
      const rawRows = Array.isArray(source) ? source : [];
      const columns = field.columns || [];
      const rows = rawRows
        .slice(0, Math.max(1, Math.min(field.maxRows || 500, 500)))
        .map((row) => {
          const item = row && typeof row === 'object' && !Array.isArray(row)
            ? row as Record<string, unknown>
            : {};
          const out: Record<string, string | number> = {};
          for (const column of columns) {
            if (column.type === 'number') {
              const n = normalizeNumber(item[column.key]);
              out[column.key] = n == null ? '' : n;
            } else {
              out[column.key] = normalizeText(item[column.key]);
            }
          }
          return out;
        })
        .filter((row) => Object.values(row).some((cell) => cell !== ''));

      values[field.key] = rows;
      if (field.required && rows.length === 0) errors.push(`${field.label}至少填写一行`);
      continue;
    }

    if (field.type === 'number') {
      const n = normalizeNumber(source);
      if (n == null && field.required) errors.push(`${field.label}需要填写数字`);
      values[field.key] = n == null ? '' : n;
      continue;
    }

    const text = normalizeText(source);
    if (field.type === 'select' && text && field.options?.length) {
      const valid = field.options.some((option) => option.value === text);
      if (!valid) {
        errors.push(`${field.label}选项无效`);
        values[field.key] = '';
        continue;
      }
    }
    if (field.required && !text) errors.push(`请填写${field.label}`);
    values[field.key] = text;
  }

  return { values, errors };
}

export function fillOfficeTemplateDefaults(
  template: Pick<OfficeTemplate, 'fields'>,
  today = new Date(),
): OfficeTemplateValues {
  const iso = today.toISOString().slice(0, 10);
  const values: OfficeTemplateValues = {};
  for (const field of template.fields) {
    if (field.type === 'table') {
      const count = field.defaultRows ?? 0;
      values[field.key] = Array.from({ length: count }, () => {
        const row: Record<string, string | number> = {};
        for (const column of field.columns || []) row[column.key] = '';
        return row;
      });
      continue;
    }
    if (field.type === 'select') {
      values[field.key] = String(field.defaultValue ?? field.options?.[0]?.value ?? '');
      continue;
    }
    if (field.defaultValue === 'today' || (field.type === 'date' && field.defaultValue == null && field.required)) {
      values[field.key] = iso;
      continue;
    }
    values[field.key] = field.defaultValue ?? '';
  }
  return values;
}
