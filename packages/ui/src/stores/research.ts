import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { api } from '../api/client';
import {
  extractResearchCitationIds,
  mergeResearchReadPayload,
  type ResearchSource,
} from '../utils/research-sources';

interface ResearchReadPayload {
  ok?: boolean;
  url?: string;
  sourceId?: string;
  items?: Array<Record<string, unknown>>;
  budget?: Record<string, unknown>;
}

interface ResearchReadEntry {
  key: string;
  payload: ResearchReadPayload;
}

export const useResearchStore = defineStore('research', () => {
  const manualReads = ref<Record<string, ResearchReadEntry[]>>({});
  const loading = ref<Record<string, boolean>>({});
  const errors = ref<Record<string, string>>({});

  function mergeConversationSources(conversationId: string, base: ResearchSource[]): ResearchSource[] {
    let sources = base;
    for (const entry of manualReads.value[conversationId] || []) {
      sources = mergeResearchReadPayload(sources, entry.payload);
    }
    return sources;
  }

  function sourceError(conversationId: string, sourceId: string): string {
    return errors.value[`${conversationId}:${sourceId}`] || '';
  }

  function sourceLoading(conversationId: string, sourceId: string): boolean {
    return !!loading.value[`${conversationId}:${sourceId}`];
  }

  async function readSource(
    conversationId: string,
    source: ResearchSource,
    options: { transcriptOnly?: boolean; maxChars?: number } = {},
  ): Promise<{ ok: boolean; error?: string }> {
    const key = `${conversationId}:${source.sourceId}`;
    if (!conversationId || loading.value[key]) return { ok: false };
    loading.value[key] = true;
    delete errors.value[key];
    try {
      const response = await api.post<ResearchReadPayload>('/research/read', {
        url: source.url,
        sourceId: source.sourceId,
        maxChars: options.maxChars || 12_000,
        transcriptOnly: options.transcriptOnly === true,
      });
      if ('error' in response) {
        throw new Error(String(response.error || '来源正文读取失败。'));
      }
      const payload = response.data;
      if (!payload || payload.ok === false) {
        throw new Error('来源正文读取失败。');
      }
      const entryKey = `${source.sourceId}|${source.url}|${options.transcriptOnly ? 'transcript' : 'read'}`;
      const entries = manualReads.value[conversationId] || [];
      if (!entries.some((entry) => entry.key === entryKey)) {
        manualReads.value[conversationId] = [...entries, { key: entryKey, payload }];
      }
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error || '来源正文读取失败。');
      errors.value[key] = message;
      return { ok: false, error: message };
    } finally {
      loading.value[key] = false;
    }
  }

  function citations(content: string, sourceIds: Iterable<string>): string[] {
    const available = new Set(sourceIds);
    return extractResearchCitationIds(content).filter((id) => available.has(id));
  }

  return {
    manualReads,
    loading,
    errors,
    mergeConversationSources,
    sourceError,
    sourceLoading,
    readSource,
    citations,
  };
});
