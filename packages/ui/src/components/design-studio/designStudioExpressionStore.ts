import {
  sanitizeDesignExpressionJobs,
  type DesignExpressionJob,
} from '@yan-zhi/shared';

const STORAGE_PREFIX = 'yz.design-studio.expressions.v1.';
const LINE_ART_DRAFT_PREFIX = 'yz.design-studio.line-art-draft.v1.';
const MAX_JOBS = 30;

function storageKey(projectId: string): string {
  return STORAGE_PREFIX + projectId;
}

export function loadDesignExpressionJobs(projectId: string): DesignExpressionJob[] {
  if (typeof localStorage === 'undefined' || !projectId) return [];
  try {
    return sanitizeDesignExpressionJobs(JSON.parse(localStorage.getItem(storageKey(projectId)) || '[]'));
  } catch {
    return [];
  }
}

export function saveDesignExpressionJobs(projectId: string, jobs: DesignExpressionJob[]): DesignExpressionJob[] {
  const next = sanitizeDesignExpressionJobs(jobs).slice(0, MAX_JOBS);
  if (typeof localStorage !== 'undefined' && projectId) {
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(next));
    } catch {
      // 存储不可用时本次会话仍保留内存历史，不阻断表达任务。
    }
  }
  return next;
}

export function upsertDesignExpressionJob(
  projectId: string,
  current: DesignExpressionJob[],
  job: DesignExpressionJob,
): DesignExpressionJob[] {
  const next = [job, ...current.filter((item) => item.id !== job.id)].slice(0, MAX_JOBS);
  return saveDesignExpressionJobs(projectId, next);
}

export interface DesignLineArtDraftSignature {
  mode: string;
  floor: string;
  face: string;
  revision: number;
}

interface StoredLineArtDraft extends DesignLineArtDraftSignature {
  svg: string;
  updatedAt: number;
}

function lineArtDraftKey(projectId: string): string {
  return LINE_ART_DRAFT_PREFIX + projectId;
}

export function loadDesignLineArtDraft(
  projectId: string,
  signature: DesignLineArtDraftSignature,
): string {
  if (typeof localStorage === 'undefined' || !projectId) return '';
  try {
    const saved = JSON.parse(localStorage.getItem(lineArtDraftKey(projectId)) || 'null') as StoredLineArtDraft | null;
    if (
      !saved
      || typeof saved.svg !== 'string'
      || !saved.svg.includes('<svg')
      || saved.mode !== signature.mode
      || saved.floor !== signature.floor
      || saved.face !== signature.face
      || saved.revision !== signature.revision
    ) {
      return '';
    }
    return saved.svg;
  } catch {
    return '';
  }
}

export function saveDesignLineArtDraft(
  projectId: string,
  signature: DesignLineArtDraftSignature,
  svg: string,
): void {
  if (typeof localStorage === 'undefined' || !projectId || !svg.includes('<svg')) return;
  const draft: StoredLineArtDraft = {
    ...signature,
    svg,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(lineArtDraftKey(projectId), JSON.stringify(draft));
  } catch {
    // 本地存储满或不可用时，组件内撤销历史仍可用。
  }
}
