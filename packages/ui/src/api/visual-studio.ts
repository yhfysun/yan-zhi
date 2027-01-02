// 视觉创作 API 客户端（统一走 api 客户端，自动附带 JWT 与 x-license 授权头）。
import type { VisualAsset, VisualPlan, VisualProject, VisualTemplate } from '@yan-zhi/shared';
import { api, apiUrl, buildRequestHeaders } from './client';

export interface VisualCapabilities {
  hasImageModel: boolean;
  supportsImageToImage: boolean;
  sourceImagePath?: string;
  provider?: string;
  platformId?: string;
  model?: string;
  engine?: 'cloud' | 'comfyui';
}

export interface VisualProjectDetail {
  project: VisualProject;
  plan: VisualPlan | null;
  calls?: VisualPlanResult['calls'];
  planStatus: 'draft' | 'confirmed' | null;
  assets: VisualAsset[];
  brandKit: any | null;
}

export interface VisualPlanResult {
  plan: VisualPlan;
  calls: Array<{ moduleId: string; tool: string; prompt?: string; size?: string }>;
  warnings: VisualPlan['warnings'];
  capabilities: VisualCapabilities;
}

export interface VisualGenerateResult {
  plan: VisualPlan;
  assets: VisualAsset[];
  errors: Array<{ moduleId: string; message: string }>;
  pageFiles: Array<{ moduleId: string; filePath: string }>;
  longFile?: string;
}

function unwrap<T>(res: any): T {
  if (res && typeof res === 'object' && 'error' in res) {
    throw new Error(String(res.error || '视觉创作请求失败'));
  }
  return res?.data as T;
}

export interface MediaProjectItem {
  id: string;
  category: string;
  name: string;
  status: string;
  meta: string;
  updatedAt: number;
  conversationId: string;
}

/** 多媒体工作室统一分类项目台接口。 */
export const mediaProjectsApi = {
  async list(category: string, q = '') {
    return unwrap<MediaProjectItem[]>(
      await api.get(`/media-projects?category=${encodeURIComponent(category)}&q=${encodeURIComponent(q)}`),
    );
  },
  async create(payload: { category: string; name: string; goal?: string; brief?: Record<string, unknown> }) {
    return unwrap<MediaProjectItem>(await api.post('/media-projects', payload));
  },
  async detail(id: string) {
    return unwrap<MediaProjectItem & { goal: string; brief: Record<string, unknown> }>(
      await api.get(`/media-projects/${encodeURIComponent(id)}`),
    );
  },
  async update(id: string, patch: { goal?: string; brief?: Record<string, unknown>; status?: string }) {
    return unwrap<{ id: string; meta: Record<string, unknown> }>(
      await api.patch(`/media-projects/${encodeURIComponent(id)}`, patch),
    );
  },
};

export const visualStudioApi = {
  async capabilities() {
    return unwrap<{ capabilities: VisualCapabilities; comfyui: { status: string; detail: string } }>(
      await api.get('/visual/capabilities'),
    );
  },
  async templates() {
    return unwrap<VisualTemplate[]>(await api.get('/visual/templates'));
  },
  async brandKits() {
    return unwrap<Array<{ projectId: string; brandName: string; revision: number }>>(await api.get('/visual/brand-kits'));
  },
  async projects() {
    return unwrap<VisualProject[]>(await api.get('/visual/projects'));
  },
  async createProject(payload: {
    name: string;
    brief: VisualProject['brief'];
    templateId?: string;
    brandKitProjectId?: string;
    workspaceDir?: string;
  }) {
    return unwrap<VisualProject>(await api.post('/visual/projects', payload));
  },
  async getProject(id: string) {
    return unwrap<VisualProjectDetail>(await api.get(`/visual/projects/${encodeURIComponent(id)}`));
  },
  async updateProject(id: string, patch: Record<string, unknown>) {
    return unwrap<VisualProject>(await api.patch(`/visual/projects/${encodeURIComponent(id)}`, patch));
  },
  async deleteProject(id: string) {
    return unwrap<{ deleted: boolean }>(await api.delete(`/visual/projects/${encodeURIComponent(id)}`));
  },
  async compilePlan(id: string, payload: {
    templateId: string;
    modules?: VisualPlan['modules'];
    target?: VisualPlan['target'];
    delivery?: VisualPlan['delivery'];
    sourceImagePath?: string;
    brandKitProjectId?: string;
  }) {
    return unwrap<VisualPlanResult>(await api.post(`/visual/projects/${encodeURIComponent(id)}/plan`, payload));
  },
  async confirmPlan(id: string, planId: string) {
    return unwrap<{ plan: VisualPlan; confirmed: boolean }>(
      await api.post(`/visual/projects/${encodeURIComponent(id)}/plan/confirm`, { planId }),
    );
  },
  async generate(id: string, payload: { planId?: string; onlyModuleIds?: string[] } = {}) {
    return unwrap<VisualGenerateResult>(await api.post(`/visual/projects/${encodeURIComponent(id)}/generate`, payload));
  },
  async addAsset(id: string, payload: Record<string, unknown>) {
    return unwrap<VisualAsset>(await api.post(`/visual/projects/${encodeURIComponent(id)}/assets`, payload));
  },
  async setAssetStatus(id: string, assetId: string, action: 'select' | 'reject', reason?: string) {
    return unwrap<VisualAsset>(await api.post(`/visual/projects/${encodeURIComponent(id)}/assets`, { action, assetId, reason }));
  },
  async regionEdit(id: string, payload: Record<string, unknown>) {
    return unwrap<{ asset: VisualAsset; derivation: any }>(
      await api.post(`/visual/projects/${encodeURIComponent(id)}/region-edit`, payload),
    );
  },
  async exportPptx(id: string) {
    return unwrap<{ pptxPath: string; doyzPath: string }>(
      await api.post(`/visual/projects/${encodeURIComponent(id)}/export/pptx`, {}),
    );
  },
  async videoHandoff(id: string, comfyuiReady: boolean) {
    return unwrap<{ product: any; motionMode: 'static' | 'i2v'; reason?: string }>(
      await api.get(`/visual/projects/${encodeURIComponent(id)}/video-handoff?comfyuiReady=${comfyuiReady ? '1' : '0'}`),
    );
  },
  /** 带授权头读取资产缩略图并转 dataURL（img 标签无法附带 x-license 头）。 */
  async assetDataUrl(projectId: string, assetId: string): Promise<string> {
    const url = apiUrl(`/api/visual/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}/file`);
    const res = await fetch(url, { headers: buildRequestHeaders() });
    if (!res.ok) throw new Error(`资产预览失败（HTTP ${res.status}）`);
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('资产预览读取失败'));
      reader.readAsDataURL(blob);
    });
  },
};
