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
  async contractorSavings(): Promise<ContractorSavingsView | null> {
    const res = await api.get<{ data: ContractorSavingsView }>('/admin/gateway/contractor-savings');
    return 'data' in res ? res.data.data : null;
  },
  async accounts(): Promise<GatewayAccount[]> {
    const res = await api.get<{ data: GatewayAccount[] }>('/admin/gateway/accounts');
    return 'data' in res ? res.data.data : [];
  },
  createAccount(body: { name: string; balanceCny?: number; enforceBalance?: boolean; notes?: string }) {
    return api.post<{ data: GatewayAccount }>('/admin/gateway/accounts', body);
  },
  updateAccount(id: string, body: Partial<Pick<GatewayAccount, 'name' | 'status' | 'notes' | 'enforceBalance'>>) {
    return api.patch<{ data: GatewayAccount }>(`/admin/gateway/accounts/${id}`, body);
  },
  deleteAccount(id: string) {
    return api.delete(`/admin/gateway/accounts/${id}`);
  },
  adjustAccount(id: string, amountCny: number, note: string) {
    return api.post<{ data: { account: GatewayAccount; entry: GatewayAccountEntry } }>(
      `/admin/gateway/accounts/${id}/adjustments`,
      { amountCny, note },
    );
  },
  async entries(id: string): Promise<GatewayAccountEntry[]> {
    const res = await api.get<{ data: GatewayAccountEntry[] }>(`/admin/gateway/accounts/${id}/entries`);
    return 'data' in res ? res.data.data : [];
  },
  async keys(accountId?: string): Promise<GatewayAdminKey[]> {
    const query = accountId ? `?accountId=${encodeURIComponent(accountId)}` : '';
    const res = await api.get<{ data: GatewayAdminKey[] }>(`/admin/gateway/keys${query}`);
    return 'data' in res ? res.data.data : [];
  },
  createKey(body: Record<string, unknown>) {
    return api.post<{ data: GatewayAdminKey & { key: string } }>('/admin/gateway/keys', body);
  },
  updateKey(id: string, body: Record<string, unknown>) {
    return api.patch<{ data: GatewayAdminKey }>(`/admin/gateway/keys/${id}`, body);
  },
  deleteKey(id: string) {
    return api.delete(`/admin/gateway/keys/${id}`);
  },
  async models(): Promise<GatewayPriceModel[]> {
    const res = await api.get<{ data: GatewayPriceModel[] }>('/admin/gateway/models');
    return 'data' in res ? res.data.data : [];
  },
  async prices(): Promise<GatewayModelPrice[]> {
    const res = await api.get<{ data: GatewayModelPrice[] }>('/admin/gateway/prices');
    return 'data' in res ? res.data.data : [];
  },
  savePrice(body: Record<string, unknown>) {
    return api.put<{ data: GatewayModelPrice }>('/admin/gateway/prices', body);
  },
  deletePrice(id: string) {
    return api.delete(`/admin/gateway/prices/${id}`);
  },
  previewPriceSync(body: { platformId?: string; providerKey?: string; markupPercent?: number }) {
    return api.post<{ data: GatewayPriceSyncPreview }>('/admin/gateway/prices/sync/preview', body);
  },
  applyPriceSync(body: {
    platformId?: string;
    providerKey?: string;
    markupPercent?: number;
    overwriteSale?: boolean;
    selectedKeys?: string[];
  }) {
    return api.post<{ data: { applied: number; preview: GatewayPriceSyncPreview } }>(
      '/admin/gateway/prices/sync/apply',
      body,
    );
  },
};
