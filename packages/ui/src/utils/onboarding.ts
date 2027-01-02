/**
 * onboarding.ts — 首次启动三步引导的状态工具（总方案 §六，批次 6，2027-01-02）
 *
 * 流程：首次启动弹引导（选模型 → 发第一个任务 → 建第一个智能体），可跳过；
 * 完成后写 localStorage['yz-onboarding-done']；
 * 「设置 → 帮助 → 重看引导」调用 resetOnboarding() 清标记，下次启动重新出现；
 * 空态教学交接：完成引导后（isOnboardingDone()=true）页面空态才显示教学短句（设计审查 §八-15）。
 */
const KEY = 'yz-onboarding-done';

export function isOnboardingDone(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true; // storage 不可用（隐私模式等）不阻塞使用
  }
}

export function doneOnboarding(): void {
  try {
    localStorage.setItem(KEY, '1');
    window.dispatchEvent(new CustomEvent('yz-onboarding-change', { detail: { done: true } }));
  } catch { /* ignore */ }
}

export function resetOnboarding(): void {
  try {
    localStorage.removeItem(KEY);
    window.dispatchEvent(new CustomEvent('yz-onboarding-change', { detail: { done: false } }));
  } catch { /* ignore */ }
}

/** 引导步骤定义（UI 与测试共用，避免三处硬编码漂移） */
export const ONBOARDING_STEPS: ReadonlyArray<{ title: string; desc: string; hint: string }> = [
  { title: '接入一个模型', desc: '设置 → 模型接入，选 OpenAI 兼容网关或本地模型', hint: '不配置也能用内置演示模型' },
  { title: '发第一个任务', desc: '首页输入框直接说需求，智能体会自动执行并汇报进度', hint: '试试「帮我写本周交付文档」' },
  { title: '建第一个智能体', desc: '设置 → 智能体与技能，按模板 1 分钟建一个专属智能体', hint: '也可以先直接用内置智能体' },
];
