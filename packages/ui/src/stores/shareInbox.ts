import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface SharedDraftAttachment {
  name: string;
  size: number;
  type: string;
  dataUrl: string;
}

export interface SharedDraft {
  id: string;
  text: string;
  attachments: SharedDraftAttachment[];
  ignoredCount: number;
  truncatedText: boolean;
}

export const useShareInboxStore = defineStore('shareInbox', () => {
  const pending = ref<SharedDraft | null>(null);

  function enqueue(draft: SharedDraft) {
    pending.value = {
      ...draft,
      attachments: draft.attachments.map((item) => ({ ...item })),
    };
  }

  function take(): SharedDraft | null {
    const current = pending.value;
    pending.value = null;
    return current;
  }

  function clear() {
    pending.value = null;
  }

  return { pending, enqueue, take, clear };
});
