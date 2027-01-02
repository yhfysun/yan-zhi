/**
 * workforce-view.ts — 记住「3D 办公」里上次选择的是大厦还是星系（2027-01-02）
 * 入口（Rail 的 3D 办公）每次进入回到上次视图，不再默认重置为大厦。
 */
export type WorkforceView = 'tower' | 'nebula';

const STORAGE_KEY = 'yz:workforce_view';

export function readWorkforceView(): WorkforceView {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'nebula' ? 'nebula' : 'tower';
  } catch {
    return 'tower';
  }
}

export function saveWorkforceView(view: WorkforceView): void {
  try {
    localStorage.setItem(STORAGE_KEY, view === 'nebula' ? 'nebula' : 'tower');
  } catch {
    /* 隐私模式忽略 */
  }
}

export function workforceRouteOf(view: WorkforceView): string {
  return view === 'nebula' ? '/nebula' : '/tower';
}

/** Rail 的「3D 办公」入口点击时使用：恢复上次视图 */
export function lastWorkforceRoute(): string {
  return workforceRouteOf(readWorkforceView());
}
