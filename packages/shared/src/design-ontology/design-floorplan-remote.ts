// 智造设计 · 外部在线图纸目录协议。
// 只登记目录和预览图；是否导入为可编辑几何必须由用户显式触发，并保留来源与授权边界。

export interface DesignRemoteFloorplan {
  id: string;
  sourceKey: string;
  name: string;
  widthMm: number;
  depthMm: number;
  floors: number;
  bedrooms: number;
  hasTerrace: boolean;
  style: string;
  planImageUrls: string[];
  exteriorImageUrls: string[];
  sourceUrl: string;
  attribution: string;
  license: string;
}

export interface DesignRemoteCatalogPayload {
  baseUrl: string;
  /** 远端私有分隔串的第 1~4 段：服务器目录 / Web 目录 / 尺寸目录 / 精确尺寸目录 */
  baseDir: string;
  webBaseDir: string;
  smallDir: string;
  exactDir: string;
  /** [INV] 分隔的原始记录 */
  records: string[];
}

const REMOTE_BASE = 'https://xiao.zhu-ai.cn/';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function absoluteUrl(baseUrl: string, path: string): string {
  return new URL(path.replace(/^\/+/, ''), baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
}

function segment(raw: string, separator: string): string[] {
  return raw.split(separator).map((item) => item.trim()).filter(Boolean);
}

function fileDimension(fileName: string): { widthMm: number; depthMm: number } | null {
  const match = /(?:^|-)(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)-/.exec(fileName);
  if (!match) return null;
  const widthMm = Math.round(Number(match[1]) * 1000);
  const depthMm = Math.round(Number(match[2]) * 1000);
  return widthMm > 0 && depthMm > 0 ? { widthMm, depthMm } : null;
}

function inferFloors(paths: string[]): number {
  for (const path of paths) {
    const match = /plane\d+-(\d+)-(\d+)-(\d+)-(\d+)-(\d+)(?:_\d+)?\.(?:zhu|jpg)$/i.exec(path);
    const floors = Number(match?.[2]);
    if (Number.isInteger(floors) && floors > 0) return floors;
  }
  return 1;
}

function inferMeta(fileName: string): {
  bedrooms: number;
  floors: number;
  hasTerrace: boolean;
  style: string;
} {
  const withoutQuery = fileName.split('?')[0];
  const name = withoutQuery.split('/').at(-1) ?? '';
  const stem = name.replace(/\.[a-z]+$/i, '');
  const parts = stem.split('-');
  const style = parts[2] ?? '未标注';
  const bedrooms = Math.max(0, Number(parts[3]) || 0);
  const floors = Math.max(1, Number(parts[4]) || 1);
  const hasTerrace = parts[7]?.startsWith('1') === true;
  return { bedrooms, floors, hasTerrace, style };
}

export function parseDesignRemoteCatalog(payload: unknown): {
  records: DesignRemoteFloorplan[];
  issues: string[];
} {
  const issues: string[] = [];
  if (!payload || typeof payload !== 'object') {
    return { records: [], issues: ['外部目录数据必须是对象'] };
  }
  const raw = payload as Partial<DesignRemoteCatalogPayload> & Record<string, unknown>;
  const baseUrl = text(raw.baseUrl) || REMOTE_BASE;
  const baseDir = text(raw.baseDir);
  const webBaseDir = text(raw.webBaseDir);
  const smallDir = text(raw.smallDir);
  const exactDir = text(raw.exactDir);
  const records = Array.isArray(raw.records) ? raw.records.map(text).filter(Boolean) : [];
  if (!baseDir) issues.push('baseDir 不能为空');
  if (!webBaseDir) issues.push('webBaseDir 不能为空');
  if (!smallDir) issues.push('smallDir 不能为空');
  if (!exactDir) issues.push('exactDir 不能为空');
  if (!records.length) issues.push('外部目录没有图纸记录');

  const parsed: DesignRemoteFloorplan[] = [];
  for (const record of records) {
    const fields = record.split('[Inv]');
    const sourceKey = text(fields[0]);
    const planPaths = segment(fields[2] ?? '', '[inv]');
    const exteriorPaths = segment(fields[3] ?? '', '[inv]');
    if (!sourceKey || !planPaths.length) {
      issues.push(`图纸记录缺少 id 或平面图：${record.slice(0, 80)}`);
      continue;
    }
    const dimension = fileDimension(planPaths[0]);
    if (!dimension) {
      issues.push(`无法从平面图文件解析尺寸：${planPaths[0]}`);
      continue;
    }
    const firstExterior = exteriorPaths[0] ?? planPaths[0];
    const meta = inferMeta(firstExterior);
    parsed.push({
      id: `xiao_${sourceKey}`,
      sourceKey,
      name: `${dimension.widthMm / 1000}m × ${dimension.depthMm / 1000}m ${meta.style} ${meta.floors}层`,
      widthMm: dimension.widthMm,
      depthMm: dimension.depthMm,
      floors: inferFloors(planPaths) || meta.floors,
      bedrooms: meta.bedrooms,
      hasTerrace: meta.hasTerrace,
      style: meta.style,
      planImageUrls: planPaths.map((path) => absoluteUrl(baseUrl, path)),
      exteriorImageUrls: exteriorPaths.map((path) => /^https?:\/\//i.test(path) ? path : absoluteUrl(baseUrl, path)),
      sourceUrl: new URL('/Deginer.aspx?username=gcg&projectName=test&floor=1', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString(),
      attribution: '目录与预览图来自 xiao.zhu-ai.cn',
      license: '仅预览与需求核对，未自动授予商用授权',
    });
  }
  return { records: parsed, issues };
}
