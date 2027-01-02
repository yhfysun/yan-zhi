// QA 面板之间的一次性目标交接（切换 discipline 时目标面板尚未挂载，用模块级单槽而非事件）
let pendingAppScanTarget = '';

export function handoffToAppScan(url: string): void {
  pendingAppScanTarget = url.trim();
}

export function takePendingAppScanTarget(): string {
  const value = pendingAppScanTarget;
  pendingAppScanTarget = '';
  return value;
}
