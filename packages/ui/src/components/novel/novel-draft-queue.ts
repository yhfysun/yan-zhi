const DRAFTS_KEY = 'yz.novel.drafts.v1';

export interface NovelDraftServerState {
  revision: number;
  title: string;
  content: string;
}

export interface NovelLocalDraft {
  key: string;
  projectId: string;
  chapterId: string;
  title: string;
  content: string;
  baseRevision: number;
  updatedAt: number;
  conflict?: NovelDraftServerState;
}

export function novelDraftKey(projectId: string, chapterId: string): string {
  return `${projectId}:${chapterId}`;
}

function readAll(): Record<string, NovelLocalDraft> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}') as Record<string, NovelLocalDraft>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(drafts: Record<string, NovelLocalDraft>): void {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Storage quota / privacy mode: editing continues in memory for this session.
  }
}

export function readNovelDraft(projectId: string, chapterId: string): NovelLocalDraft | null {
  return readAll()[novelDraftKey(projectId, chapterId)] || null;
}

export function listNovelDrafts(): NovelLocalDraft[] {
  return Object.values(readAll()).sort((left, right) => right.updatedAt - left.updatedAt);
}

export function saveNovelDraft(input: {
  projectId: string;
  chapterId: string;
  title: string;
  content: string;
  baseRevision: number;
  conflict?: NovelDraftServerState;
}): NovelLocalDraft {
  const draft: NovelLocalDraft = {
    ...input,
    key: novelDraftKey(input.projectId, input.chapterId),
    updatedAt: Date.now(),
  };
  const all = readAll();
  all[draft.key] = draft;
  writeAll(all);
  return draft;
}

export function markNovelDraftConflict(
  projectId: string,
  chapterId: string,
  conflict: NovelDraftServerState,
): void {
  const draft = readNovelDraft(projectId, chapterId);
  if (draft) saveNovelDraft({ ...draft, conflict });
}

export function clearNovelDraftConflict(projectId: string, chapterId: string): void {
  const draft = readNovelDraft(projectId, chapterId);
  if (draft) {
    const { conflict: _conflict, ...rest } = draft;
    saveNovelDraft(rest);
  }
}

export function removeNovelDraft(projectId: string, chapterId: string): void {
  const all = readAll();
  delete all[novelDraftKey(projectId, chapterId)];
  writeAll(all);
}
