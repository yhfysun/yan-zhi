import {
  setFurnitureProduct,
  type DesignProductAssetStatus,
  type FurnitureBudgetSummary,
  type FurnitureItem,
  type FurnitureProductMeta,
} from './designStudioFurnitureStore';

const STATUS_VALUES: readonly DesignProductAssetStatus[] = [
  'parametric',
  'photo-only',
  'proxy-ready',
  'reconstructed',
  'dimension-verified',
  'baked',
];

export interface ProductCatalogRow extends FurnitureProductMeta {
  id: string;
}

function splitCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === ',' && !quoted) {
      values.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  values.push(current.trim());
  return values;
}

function normalizeStatus(value: unknown): DesignProductAssetStatus | undefined {
  const status = String(value || '').trim().toLowerCase();
  return STATUS_VALUES.includes(status as DesignProductAssetStatus)
    ? status as DesignProductAssetStatus
    : undefined;
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  const text = String(value || '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', '是'].includes(text)) return true;
  if (['0', 'false', 'no', 'n', '否'].includes(text)) return false;
  return undefined;
}

function rowFromRecord(record: Record<string, unknown>): ProductCatalogRow | null {
  const id = String(record.id ?? record.furnitureId ?? '').trim();
  if (!id) return null;
  const priceRaw = record.price ?? record.amount;
  const price = priceRaw === '' || priceRaw == null ? undefined : Number(priceRaw);
  const row: ProductCatalogRow = {
    id,
    title: String(record.title ?? record.name ?? '').trim() || undefined,
    sourceUrl: String(record.sourceUrl ?? record.url ?? '').trim() || undefined,
    imageUrl: String(record.imageUrl ?? record.image ?? '').trim() || undefined,
    modelUrl: String(record.modelUrl ?? record.model ?? '').trim() || undefined,
    currency: String(record.currency ?? 'CNY').trim() || undefined,
    capturedAt: String(record.capturedAt ?? record.fetchedAt ?? '').trim() || undefined,
    status: normalizeStatus(record.status),
    note: String(record.note ?? record.notes ?? '').trim() || undefined,
    dimensionsSource: String(record.dimensionsSource ?? '').trim() || undefined,
    commentsRead: parseBoolean(record.commentsRead),
  };
  if (typeof price === 'number' && Number.isFinite(price) && price >= 0) row.price = price;
  return row;
}

export function parseProductCatalog(text: string, filename = ''): ProductCatalogRow[] {
  const source = text.replace(/^\uFEFF/, '').trim();
  if (!source) return [];
  const looksJson = /\.json$/i.test(filename) || source.startsWith('[') || source.startsWith('{');
  if (looksJson) {
    const parsed = JSON.parse(source) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { products?: unknown[] }).products)
        ? (parsed as { products: unknown[] }).products
        : [parsed]);
    return list
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .map(rowFromRecord)
      .filter((item): item is ProductCatalogRow => item !== null);
  }

  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((item) => item.trim());
  const rows: ProductCatalogRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const record: Record<string, unknown> = {};
    headers.forEach((header, index) => { record[header] = cells[index] ?? ''; });
    const row = rowFromRecord(record);
    if (row) rows.push(row);
  }
  return rows;
}

export function applyProductCatalog(rows: readonly ProductCatalogRow[]): {
  matched: number;
  unmatched: string[];
} {
  let matched = 0;
  const unmatched: string[] = [];
  for (const row of rows) {
    const { id, ...patch } = row;
    const item = setFurnitureProduct(id, patch);
    if (item) matched += 1;
    else unmatched.push(id);
  }
  return { matched, unmatched };
}

export function formatBudgetSummary(summary: FurnitureBudgetSummary): string[] {
  const lines = Object.entries(summary.currencyTotals)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, total]) => `${currency} ${total.toFixed(2)}`);
  if (!lines.length) lines.push('暂无已记录价格');
  return lines;
}

export function productCatalogTemplate(items: readonly FurnitureItem[]): string {
  const headers = [
    'id',
    'title',
    'price',
    'currency',
    'sourceUrl',
    'imageUrl',
    'modelUrl',
    'status',
    'capturedAt',
    'dimensionsSource',
    'commentsRead',
    'note',
  ];
  const escape = (value: unknown): string => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = items.map((item) => [
    item.id,
    item.product?.title || item.name,
    item.product?.price ?? '',
    item.product?.currency || 'CNY',
    item.product?.sourceUrl || '',
    item.product?.imageUrl || '',
    item.product?.modelUrl || '',
    item.product?.status || 'parametric',
    item.product?.capturedAt || '',
    item.product?.dimensionsSource || `${item.w}×${item.h}×${item.height} mm`,
    item.product?.commentsRead ?? '',
    item.product?.note || '',
  ].map(escape).join(','));
  return [headers.join(','), ...rows].join('\n');
}
