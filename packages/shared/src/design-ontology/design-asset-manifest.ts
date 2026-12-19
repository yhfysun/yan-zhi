export type DesignManifestAssetKind = 'model' | 'material' | 'hdri';

export interface DesignAssetFile {
  path: string;
  variant: string;
  bytes: number;
  sha256: string;
}

export interface DesignAssetManifestEntry {
  id: string;
  kind: DesignManifestAssetKind;
  pack: string;
  name: string;
  category: string[];
  tags: string[];
  description: string;
  source: {
    site: string;
    url: string;
    author: string;
    license: string;
  };
  dimensionsMm?: number[];
  polycount?: number;
  files: DesignAssetFile[];
  thumbnail?: {
    path: string;
    bytes: number;
    sha256: string;
  };
}

export interface DesignAssetManifest {
  schema: 'yanzhi.design.asset-manifest.v1';
  generatedAt: string;
  resolution: string;
  packs: Array<{ id: string; name: string; required: boolean }>;
  totals: {
    models: number;
    materials: number;
    hdris: number;
    files: number;
    bytes: number;
  };
  assets: DesignAssetManifestEntry[];
}

export function parseDesignAssetManifest(value: unknown): DesignAssetManifest | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<DesignAssetManifest>;
  if (candidate.schema !== 'yanzhi.design.asset-manifest.v1' || !Array.isArray(candidate.assets)) return null;
  const assets = candidate.assets.filter((asset): asset is DesignAssetManifestEntry => (
    !!asset
    && typeof asset === 'object'
    && typeof asset.id === 'string'
    && ['model', 'material', 'hdri'].includes(String(asset.kind))
    && typeof asset.name === 'string'
    && !!asset.source
    && typeof asset.source.license === 'string'
    && Array.isArray(asset.files)
  ));
  return {
    schema: 'yanzhi.design.asset-manifest.v1',
    generatedAt: typeof candidate.generatedAt === 'string' ? candidate.generatedAt : '',
    resolution: typeof candidate.resolution === 'string' ? candidate.resolution : '1k',
    packs: Array.isArray(candidate.packs) ? candidate.packs : [],
    totals: {
      models: assets.filter((asset) => asset.kind === 'model').length,
      materials: assets.filter((asset) => asset.kind === 'material').length,
      hdris: assets.filter((asset) => asset.kind === 'hdri').length,
      files: assets.reduce((sum, asset) => sum + asset.files.length, 0),
      bytes: assets.reduce((sum, asset) => sum + asset.files.reduce((fileSum, file) => fileSum + (Number(file.bytes) || 0), 0), 0),
    },
    assets,
  };
}

export function filterDesignAssets(
  assets: readonly DesignAssetManifestEntry[],
  input: { kind?: DesignManifestAssetKind | 'all'; query?: string },
): DesignAssetManifestEntry[] {
  const query = (input.query || '').trim().toLowerCase();
  return assets.filter((asset) => {
    if (input.kind && input.kind !== 'all' && asset.kind !== input.kind) return false;
    if (!query) return true;
    return [
      asset.name,
      asset.id,
      asset.description,
      ...asset.category,
      ...asset.tags,
      asset.source.site,
      asset.source.author,
    ].join(' ').toLowerCase().includes(query);
  });
}

export function formatDesignAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function designAssetUrl(base: string, relativePath: string): string {
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}design-studio/${relativePath.replace(/^\/+/, '')}`;
}
