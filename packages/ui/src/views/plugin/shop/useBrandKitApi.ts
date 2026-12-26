import { api } from '../../../api/client';

export type BrandAssetKind = 'product' | 'model' | 'logo' | 'reference' | 'other';
export type BrandContentGoal = 'traffic' | 'engagement' | 'conversion';
export type BrandContentFormat = 'image_text' | 'short_video' | 'live';
export type BrandAssetStatus = 'draft' | 'scheduled' | 'published' | 'failed' | 'archived';
export type BrandAttributionConfidence = 'explicit_id' | 'time_window' | 'manual_confirmed' | 'unlinked';
export type BrandExperimentVerdict = 'validated' | 'falsified' | 'inconclusive';

export interface BrandKitAsset {
  id: string;
  kitId: string;
  kind: BrandAssetKind;
  name: string;
  filePath?: string;
  sourceUrl?: string;
  license?: string;
  licenseScope?: string;
  expiresAt?: number | null;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BrandReferencePattern {
  id: string;
  kitId: string;
  platform: string;
  goal: BrandContentGoal;
  title: string;
  hook?: string;
  structure?: string;
  visualRules?: string;
  cta?: string;
  sourceUrl?: string;
  rightsNote?: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BrandContentTask {
  id: string;
  kitId: string;
  title: string;
  platform: string;
  goal: BrandContentGoal;
  format: BrandContentFormat;
  patternId?: string;
  brandRevision: number;
  audience?: string;
  experimentVariable?: string;
  brief?: string;
  status: 'draft' | 'planned' | 'ready' | 'published';
  createdAt: number;
  updatedAt: number;
}

export interface BrandPerformanceSnapshot {
  id: string;
  kitId: string;
  taskId?: string;
  assetId?: string;
  platform: string;
  capturedAt: number;
  views: number;
  completions: number;
  clicks: number;
  orders: number;
  gmvCents: number;
  adSpendCents: number;
  refundCents: number;
  source: 'manual' | 'csv' | 'screenshot' | 'api';
  attributionConfidence: BrandAttributionConfidence;
  attributionNote?: string;
  note?: string;
  createdAt: number;
}

export interface BrandContentAsset {
  id: string;
  kitId: string;
  taskId?: string;
  title: string;
  platform: string;
  format: BrandContentFormat;
  platformContentId?: string;
  contentUrl?: string;
  filePath?: string;
  status: BrandAssetStatus;
  publishedAt?: number | null;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BrandExperimentReview {
  id: string;
  kitId: string;
  taskId?: string;
  snapshotIds: string[];
  verdict: BrandExperimentVerdict;
  validatedRule?: string;
  falsifiedHypothesis?: string;
  nextExperiment?: string;
  brandRevision: number;
  createdAt: number;
}

export interface BrandKit {
  id: string;
  userId: string;
  projectId: string;
  workspaceDir?: string;
  name: string;
  brandName: string;
  positioning: string;
  voice: string;
  values: string[];
  forbiddenClaims: string[];
  colors: string[];
  typography: string[];
  audience: string[];
  revision: number;
  assets: BrandKitAsset[];
  patterns: BrandReferencePattern[];
  contentTasks: BrandContentTask[];
  contentAssets: BrandContentAsset[];
  performance: BrandPerformanceSnapshot[];
  experimentReviews: BrandExperimentReview[];
  createdAt: number;
  updatedAt: number;
}

export interface BrandPerformanceImportResult {
  imported: number;
  skipped: number;
  errors: string[];
  warnings: string[];
  snapshots: BrandPerformanceSnapshot[];
  kit: BrandKit;
}

export interface BrandKitPayload {
  workspaceDir?: string;
  name: string;
  brandName: string;
  positioning: string;
  voice: string;
  values: string[];
  forbiddenClaims: string[];
  colors: string[];
  typography: string[];
  audience: string[];
}

function errOf(result: unknown): string {
  return String((result as { error?: unknown })?.error || '请求失败');
}

export async function loadBrandKit(projectId: string): Promise<BrandKit | null> {
  const result = await api.get<BrandKit | null>(`/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}`);
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function saveBrandKit(projectId: string, payload: BrandKitPayload): Promise<BrandKit> {
  const result = await api.put<BrandKit>(`/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}`, payload);
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandKitAsset(projectId: string, payload: Record<string, unknown>): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/assets`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandKitAsset(projectId: string, assetId: string): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandKitPattern(projectId: string, payload: Record<string, unknown>): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/patterns`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandKitPattern(projectId: string, patternId: string): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/patterns/${encodeURIComponent(patternId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandContentTask(projectId: string, payload: Record<string, unknown>): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/tasks`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandContentTask(projectId: string, taskId: string): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandPerformanceSnapshot(projectId: string, payload: Record<string, unknown>): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/performance`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandPerformanceSnapshot(projectId: string, snapshotId: string): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/performance/${encodeURIComponent(snapshotId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandContentAsset(projectId: string, payload: Record<string, unknown>): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/content-assets`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandContentAsset(projectId: string, assetId: string): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/content-assets/${encodeURIComponent(assetId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function importBrandPerformanceCsv(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<BrandPerformanceImportResult> {
  const result = await api.post<BrandPerformanceImportResult>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/performance/import`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function addBrandExperimentReview(
  projectId: string,
  payload: Record<string, unknown>,
): Promise<BrandKit> {
  const result = await api.post<BrandKit>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/experiment-reviews`,
    payload,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}

export async function deleteBrandExperimentReview(
  projectId: string,
  reviewId: string,
): Promise<BrandKit | null> {
  const result = await api.delete<BrandKit | null>(
    `/plugin/shop-ops/brand-kits/${encodeURIComponent(projectId)}/experiment-reviews/${encodeURIComponent(reviewId)}`,
  );
  if ('data' in result) return result.data;
  throw new Error(errOf(result));
}
