import type { GatewayClientKeyView, GatewayUsageToday, ModelPricing } from '@yan-zhi/shared';
import { api } from './client';

export interface GatewayAccountUsageView {
  requests: number;
  tokens: number;
  chargedCny: number;
  upstreamCostCny: number;
  todayChargedCny: number;
}

export interface GatewayAccount {
  id: string;
  name: string;
  accountType: 'personal' | 'customer';
  ownerUserId: string;
  linkedUserId: string | null;
  balanceCny: number;
  reservedCny: number;
  availableCny: number;
  totalSpentCny: number;
  enforceBalance: boolean;
  status: 'active' | 'disabled';
  notes: string | null;
  createdAt: number;
  updatedAt: number;
  usage?: GatewayAccountUsageView;
  keyCount?: number;
}

export interface GatewayAccountEntry {
  id: string;
  accountId: string;
  kind: string;
  amountCny: number;
  balanceAfterCny: number;
  refId: string | null;
  note: string | null;
  createdAt: number;
}

export interface GatewayAdminKey extends GatewayClientKeyView {
  accountName?: string;
  usageToday?: GatewayUsageToday;
}

export interface GatewayPriceModel {
  id: string;
  platformId: string;
  platformName: string;
  protocol: string;
  modelId: string;
  alias: string | null;
  type: string;
  isPublic: boolean;
  pricing: ModelPricing | null;
}

export interface GatewayModelPrice {
  id: string;
  platformId: string;
  modelId: string;
  salePricing: ModelPricing;
  costPricing: ModelPricing | null;
  updatedAt: number;
  createdAt: number;
}

export interface GatewayPriceSyncEntry {
  key: string;
  platformId: string;
  platformName: string;
  presetKey: string | null;
  modelId: string;
  alias: string | null;
  providerKey: string;
  providerName: string;
  sourcePricing: ModelPricing;
  suggestedSalePricing: ModelPricing;
  currentSalePricing: ModelPricing | null;
  currentCostPricing: ModelPricing | null;
  hasExistingPrice: boolean;
}

export interface GatewayPriceSyncPreview {
  source: 'models.dev';
  fetchedAt: number;
  markupPercent: number;
  entries: GatewayPriceSyncEntry[];
  unmatched: Array<{ platformId: string; modelId: string; reason: string }>;
}

export interface ContractorSavingsView {
  conversations: number;
  subAgentCalls: number;
  subAgentTokens: number;
  actualCny: number;
  hypotheticalCny: number;
  savedCny: number;
  savedRatio: number;
  mainModels: string[];
}

export const gatewayAdminApi = {
  // ★ api.get<T> 返回 { data: T } | ApiError，T 是后端 { data: T } 里的 payload 本身（见 api/client.ts）
  async contractorSavings(): Promise<ContractorSavingsView | null> {
    const res = await api.get<ContractorSavingsView | null>('/admin/gateway/contractor-savings');
    return 'error' in res ? null : (res.data ?? null);
  },
  async accounts(): Promise<GatewayAccount[]> {
    const res = await api.get<GatewayAccount[]>('/admin/gateway/accounts');
    return !('error' in res) && Array.isArray(res.data) ? res.data : [];
  },
  createAccount(body: { name: string; balanceCny?: number; enforceBalance?: boolean; notes?: string }) {
    return api.post<GatewayAccount>('/admin/gateway/accounts', body);
  },
  updateAccount(id: string, body: Partial<Pick<GatewayAccount, 'name' | 'status' | 'notes' | 'enforceBalance'>>) {
    return api.patch<GatewayAccount>(`/admin/gateway/accounts/${id}`, body);
  },
  deleteAccount(id: string) {
    return api.delete(`/admin/gateway/accounts/${id}`);
  },
  adjustAccount(id: string, amountCny: number, note: string) {
    return api.post<{ account: GatewayAccount; entry: GatewayAccountEntry }>(
      `/admin/gateway/accounts/${id}/adjustments`,
      { amountCny, note },
    );
  },
  async entries(id: string): Promise<GatewayAccountEntry[]> {
    const res = await api.get<GatewayAccountEntry[]>(`/admin/gateway/accounts/${id}/entries`);
    return !('error' in res) && Array.isArray(res.data) ? res.data : [];
  },
  async keys(accountId?: string): Promise<GatewayAdminKey[]> {
    const query = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
    const res = await api.get<GatewayAdminKey[]>(`/admin/gateway/keys${query}`);
    return !('error' in res) && Array.isArray(res.data) ? res.data : [];
  },
  createKey(body: Record<string, unknown>) {
    return api.post<GatewayAdminKey & { key: string }>('/admin/gateway/keys', body);
  },
  updateKey(id: string, body: Record<string, unknown>) {
    return api.patch<GatewayAdminKey>(`/admin/gateway/keys/${id}`, body);
  },
  deleteKey(id: string) {
    return api.delete(`/admin/gateway/keys/${id}`);
  },
  async models(): Promise<GatewayPriceModel[]> {
    const res = await api.get<GatewayPriceModel[]>('/admin/gateway/models');
    return !('error' in res) && Array.isArray(res.data) ? res.data : [];
  },
  async prices(): Promise<GatewayModelPrice[]> {
    const res = await api.get<GatewayModelPrice[]>('/admin/gateway/prices');
    return !('error' in res) && Array.isArray(res.data) ? res.data : [];
  },
  savePrice(body: Record<string, unknown>) {
    return api.put<GatewayModelPrice>('/admin/gateway/prices', body);
  },
  deletePrice(id: string) {
    return api.delete(`/admin/gateway/prices/${id}`);
  },
  previewPriceSync(body: { platformId?: string; providerKey?: string; markupPercent?: number }) {
    return api.post<GatewayPriceSyncPreview>('/admin/gateway/prices/sync/preview', body);
  },
  applyPriceSync(body: {
    platformId?: string;
    providerKey?: string;
    markupPercent?: number;
    overwriteSale?: boolean;
    selectedKeys?: string[];
  }) {
    return api.post<{ applied: number; preview: GatewayPriceSyncPreview }>(
      '/admin/gateway/prices/sync/apply',
      body,
    );
  },
};
