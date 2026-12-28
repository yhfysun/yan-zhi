import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';

export interface VaultCredentialMeta {
  id: string;
  name: string;
  kind: string;
  meta: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

/** 统一凭证保管箱（2026-12-27）：列表只有句柄/元数据，明文提交后不回显。 */
export const useVaultStore = defineStore('vault', () => {
  const credentials = ref<VaultCredentialMeta[]>([]);
  const loading = ref(false);

  async function loadCredentials(): Promise<VaultCredentialMeta[]> {
    loading.value = true;
    try {
      const r = await api.get<any>('/vault/credentials');
      if ('data' in r) credentials.value = (r.data as VaultCredentialMeta[]) || [];
      return credentials.value;
    } finally {
      loading.value = false;
    }
  }

  async function createCredential(input: {
    name: string; kind?: string; secret: string; meta?: Record<string, unknown>;
  }): Promise<VaultCredentialMeta> {
    const r = await api.post<any>('/vault/credentials', input);
    if ('data' in r) {
      const created = r.data as VaultCredentialMeta;
      credentials.value = [created, ...credentials.value.filter((c) => c.id !== created.id)];
      return created;
    }
    throw new Error((r as any).error || '创建凭证失败');
  }

  async function deleteCredential(id: string): Promise<void> {
    const r = await api.delete<any>(`/vault/credentials/${id}`);
    if ((r as any)?.error) throw new Error((r as any).error);
    credentials.value = credentials.value.filter((c) => c.id !== id);
  }

  return { credentials, loading, loadCredentials, createCredential, deleteCredential };
});
