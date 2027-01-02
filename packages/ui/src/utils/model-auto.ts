/** 模型选择器「自动模式」：稳定优先 → 后端逐个快速探测 → 首个可用模型 */
export const AUTO_MODEL_ID = '__auto__';
const AUTO_MODEL_STORAGE_KEY = 'yz:auto_model_mode';

export function readAutoModelMode(): boolean {
  try {
    return localStorage.getItem(AUTO_MODEL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveAutoModelMode(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(AUTO_MODEL_STORAGE_KEY, '1');
    else localStorage.removeItem(AUTO_MODEL_STORAGE_KEY);
  } catch {
    /* 隐私模式忽略 */
  }
}
