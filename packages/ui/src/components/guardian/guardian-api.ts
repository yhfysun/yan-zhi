// 成长守护前端 API 收口（统一走 apiFetch，自动带授权门禁 x-license）。
import { apiFetch } from '../../api/client';

export type QuestionKind = 'single' | 'multi' | 'judge' | 'fill' | 'subjective';
export type SessionStatus = 'study' | 'free' | 'paused' | 'locked';
export type UnlockAction =
  | 'add' | 'reduce' | 'pause' | 'resume' | 'temporary' | 'until_shutdown' | 'cancel_temporary';

export interface GuardianChild {
  id: string;
  ownerUserId: string;
  name: string;
  grade: string;
  createdAt: number;
}
export interface GuardianRule {
  childId: string;
  template: 'study_first' | 'limited' | 'review_first';
  dailyQuotaMin: number;
  allowedWindows: Array<{ start: string; end: string }>;
  unlockRequirement: { questions: number; minCorrect: number };
  rewardMin: number;
  calendar: Record<string, unknown>;
  updatedAt: number;
}
export interface EntitlementView {
  status: SessionStatus;
  canLearn: boolean;
  canPlay: boolean;
  remainingPlayMin: number;
  earnedMin: number;
  usedMin: number;
  dailyQuotaMin: number;
  freeUntil: number | null;
  reason: string;
}
export interface GuardianSession {
  childId: string;
  status: SessionStatus;
  earnedMin: number;
  usedMin: number;
  studyMin: number;
  freeUntil: number | null;
  overrideMin: number;
  unlockScope: string;
  cycleAnswered: number;
  cycleCorrect: number;
}
export interface GuardianPackage {
  id: string;
  childId: string;
  name: string;
  source: string;
  grade: string;
  subject: string;
  status: 'draft' | 'published';
  questionCount?: number;
  createdAt: number;
}
export interface PublicQuestion {
  id: string;
  packageId: string;
  childId: string;
  ord: number;
  kind: QuestionKind;
  stem: string;
  options: string[];
  knowledgeTags: string[];
  difficulty: string;
}
export interface PackIssue {
  index: number;
  kind: string;
  message: string;
}
export interface DraftQuestion {
  id?: string;
  kind: QuestionKind | string;
  stem: string;
  options?: string[];
  answer?: unknown;
  explanation?: string;
  rubric?: string;
  knowledgeTags?: string[];
  difficulty?: string;
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await apiFetch<T>(`/api/learning/guardian${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if ('error' in res && res.error) throw new Error((res as any).error || '请求失败');
  return (res as { data: T }).data;
}

const child = (id: string) => `/children/${encodeURIComponent(id)}`;

export const guardianApi = {
  pinStatus: () => request<{ enabled: boolean }>('/pin/status'),
  setPin: (pin: string) => request<{ enabled: boolean }>('/pin', 'POST', { pin }),
  listChildren: () => request<GuardianChild[]>('/children'),
  createChild: (name: string, grade: string) => request<GuardianChild>('/children', 'POST', { name, grade }),
  getRule: (id: string) => request<GuardianRule>(`${child(id)}/rule`),
  saveRule: (id: string, rule: Partial<GuardianRule>, pin: string) =>
    request<GuardianRule>(`${child(id)}/rule`, 'PUT', { ...rule, pin }),
  getState: (id: string) => request<{ entitlement: EntitlementView; session: GuardianSession; rule: GuardianRule }>(`${child(id)}/state`),
  action: (id: string, action: UnlockAction, minutes: number, pin: string, note = '') =>
    request<EntitlementView>(`${child(id)}/action`, 'POST', { action, minutes, pin, note }),
  audit: (id: string) => request<any[]>(`${child(id)}/audit`),
  usage: (id: string, studyMin: number, playMin: number) =>
    request<GuardianSession>(`${child(id)}/usage`, 'POST', { studyMin, playMin }),
  listPackages: (id: string) => request<GuardianPackage[]>(`${child(id)}/packages`),
  createPackage: (id: string, payload: { name: string; grade?: string; subject?: string; source?: string; questions: DraftQuestion[]; publish?: boolean }) =>
    request<{ pack: GuardianPackage; issues: PackIssue[] }>(`${child(id)}/packages`, 'POST', payload),
  publishPackage: (id: string, packageId: string, pin: string) =>
    request<GuardianPackage>(`${child(id)}/packages/${encodeURIComponent(packageId)}/publish`, 'POST', { pin }),
  previewText: (id: string, text: string) =>
    request<{ questions: DraftQuestion[]; issues: PackIssue[] }>(`${child(id)}/questions/preview`, 'POST', { text }),
  aiGenerate: (id: string, payload: { prompt: string; grade?: string; subject?: string; count?: number }) =>
    request<{ questions: DraftQuestion[]; issues: PackIssue[] }>(`${child(id)}/questions/ai-generate`, 'POST', payload),
  study: (id: string) => request<{ entitlement: EntitlementView; questions: PublicQuestion[]; reviewCount: number }>(`${child(id)}/study`),
  submitAnswer: (id: string, questionId: string, answer: unknown, ocrText = '') =>
    request<{ grade: { correct: boolean | null; score: number; needsReview: boolean; needsParentReview: boolean }; question: any; entitlement: EntitlementView }>(
      `${child(id)}/answer`, 'POST', { questionId, answer, ocrText },
    ),
  pendingSubjective: (id: string) => request<any[]>(`${child(id)}/pending-subjective`),
  aiDraft: (id: string, answerId: string) =>
    request<{ score: number | null; reason: string; needsParentReview: true }>(
      `${child(id)}/pending-subjective/${encodeURIComponent(answerId)}/ai-draft`, 'POST', {},
    ),
  confirmGrade: (id: string, answerId: string, score: number, pin: string) =>
    request<EntitlementView>(`${child(id)}/pending-subjective/${encodeURIComponent(answerId)}/confirm`, 'POST', { score, pin }),
  dailyReport: (id: string) => request<any>(`${child(id)}/report/daily`),
  weeklyReport: (id: string) => request<any>(`${child(id)}/report/weekly`),
  devices: (id: string) => request<any[]>(`${child(id)}/devices`),
  heartbeat: (id: string, payload: { deviceId: string; name?: string; platform?: string; status?: string; capabilityLevel?: number }) =>
    request<any>(`${child(id)}/devices/heartbeat`, 'POST', payload),
  pairCode: (id: string) => request<{ code: string; uri: string; expiresAt: number }>(`${child(id)}/pair-code`, 'POST', {}),
  redeemPair: (payload: { code: string; deviceId: string; name?: string; platform?: string; capabilityLevel?: number }) =>
    request<{ childId: string; device: any; entitlement: EntitlementView }>('/pair/redeem', 'POST', payload),
  parseFile: (id: string, fileName: string, base64: string) =>
    request<{ text: string; questions: DraftQuestion[]; issues: PackIssue[] }>(
      `${child(id)}/questions/parse-file`, 'POST', { fileName, base64 },
    ),
  wrongQuestions: (id: string) => request<Array<{ id: string; stem: string; kind: string; knowledgeTags: string[]; box: number }>>(
    `${child(id)}/wrong-questions`,
  ),
  variants: (id: string, questionId: string, count = 3) =>
    request<{ questions: DraftQuestion[]; issues: PackIssue[] }>(
      `${child(id)}/questions/variants`, 'POST', { questionId, count },
    ),
  v2Course: (tag: string) => request<{ subjectKey: string; subjectName: string; courseName: string } | null>(
    `/knowledge/${encodeURIComponent(tag)}/v2-course`,
  ),
};
