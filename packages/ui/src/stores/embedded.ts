/**
 * 嵌入式实验的「跳转 + 证据」桥（工作层 ↔ 学习层的唯一通道）。
 *
 * - pendingLaunch：课程步骤点「在嵌入式模式打开实验」写入，工作台读取并打开对应实验，
 *   完成后可按 returnRoute 回到课程。跳转只带标识（EmbeddedLessonExperimentLaunch），不带设备数据。
 * - evidence：实验判分后写回的 EmbeddedLessonEvidence，只存摘要与逐条结论；
 *   课程侧用它判定该课是否真正完成（不允许「点击完成」代替证据）。
 *
 * 持久化在 localStorage（P0 无服务端）；完整串口日志不进这里（留在面板内存缓冲区）。
 * 与 stores/mode.ts 同风格：模块级单例 + ref，启动早期可读，不依赖 pinia 就绪。
 */
import { ref, computed, type Ref, type ComputedRef } from 'vue';
import type {
  EmbeddedLessonEvidence,
  EmbeddedLessonExperimentLaunch,
} from '@yan-zhi/shared';
import { isEmbeddedEvidencePassing } from '@yan-zhi/shared';

const LAUNCH_KEY = 'yz:embedded:pending-launch';
const EVIDENCE_KEY = 'yz:embedded:evidence';

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 非 DOM 环境（SSR / node 单测）下 localStorage 不存在，读取需降级而非抛错。 */
function storageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

/** 证据存储键：coursePackageId|lessonId|experimentId（lessonId 缺省用 coursePackageId 兜底）。 */
function evidenceKey(e: Pick<EmbeddedLessonEvidence, 'coursePackageId' | 'lessonId' | 'experimentId'>): string {
  return `${e.coursePackageId}|${e.lessonId || e.coursePackageId}|${e.experimentId}`;
}

const pendingLaunch: Ref<EmbeddedLessonExperimentLaunch | null> = ref(
  safeParse<EmbeddedLessonExperimentLaunch | null>(storageGet(LAUNCH_KEY), null),
);

const evidenceMap: Ref<Record<string, EmbeddedLessonEvidence>> = ref(
  safeParse<Record<string, EmbeddedLessonEvidence>>(storageGet(EVIDENCE_KEY), {}),
);

function persistLaunch(): void {
  try {
    if (pendingLaunch.value) localStorage.setItem(LAUNCH_KEY, JSON.stringify(pendingLaunch.value));
    else localStorage.removeItem(LAUNCH_KEY);
  } catch { /* 隐私模式忽略 */ }
}

function persistEvidence(): void {
  try {
    localStorage.setItem(EVIDENCE_KEY, JSON.stringify(evidenceMap.value));
  } catch { /* 隐私模式忽略 */ }
}

/** 课程侧发起跳转（写入 pendingLaunch；工作台 mount / 监听后打开）。 */
export function requestEmbeddedExperimentLaunch(launch: EmbeddedLessonExperimentLaunch): void {
  pendingLaunch.value = launch;
  persistLaunch();
}

/** 工作台读取并消费一次待打开实验（消费后清空，避免返回课程又自动重开）。 */
export function consumeEmbeddedExperimentLaunch(): EmbeddedLessonExperimentLaunch | null {
  const hit = pendingLaunch.value;
  if (hit) {
    pendingLaunch.value = null;
    persistLaunch();
  }
  return hit;
}

export const embeddedPendingLaunch: ComputedRef<EmbeddedLessonExperimentLaunch | null> =
  computed(() => pendingLaunch.value);

/** 写回一条实验证据（判分后调用）。 */
export function recordEmbeddedEvidence(evidence: EmbeddedLessonEvidence): void {
  evidenceMap.value = { ...evidenceMap.value, [evidenceKey(evidence)]: evidence };
  persistEvidence();
}

/** 读取某实验的证据（无则 null）。 */
export function getEmbeddedEvidence(
  coursePackageId: string,
  lessonId: string,
  experimentId: string,
): EmbeddedLessonEvidence | null {
  return evidenceMap.value[evidenceKey({ coursePackageId, lessonId, experimentId })] ?? null;
}

/** 某实验是否已通过（全检查项通过）。课程侧据此判定课时完成。 */
export function isEmbeddedExperimentPassed(
  coursePackageId: string,
  lessonId: string,
  experimentId: string,
): boolean {
  return isEmbeddedEvidencePassing(getEmbeddedEvidence(coursePackageId, lessonId, experimentId));
}

/** 全部证据（按 recordedAt 倒序，供工作台「最近实验证据」列表）。 */
export const embeddedEvidenceList: ComputedRef<EmbeddedLessonEvidence[]> = computed(() =>
  Object.values(evidenceMap.value).sort((a, b) => b.recordedAt - a.recordedAt),
);

/** 清空某实验证据（重做实验时调用）。 */
export function clearEmbeddedEvidence(
  coursePackageId: string,
  lessonId: string,
  experimentId: string,
): void {
  const key = evidenceKey({ coursePackageId, lessonId, experimentId });
  if (evidenceMap.value[key]) {
    const next = { ...evidenceMap.value };
    delete next[key];
    evidenceMap.value = next;
    persistEvidence();
  }
}

export const useEmbeddedStore = {
  pendingLaunch: embeddedPendingLaunch,
  evidenceList: embeddedEvidenceList,
  requestLaunch: requestEmbeddedExperimentLaunch,
  consumeLaunch: consumeEmbeddedExperimentLaunch,
  recordEvidence: recordEmbeddedEvidence,
  getEvidence: getEmbeddedEvidence,
  isPassed: isEmbeddedExperimentPassed,
  clearEvidence: clearEmbeddedEvidence,
};
