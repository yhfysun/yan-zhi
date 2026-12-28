/**
 * 打开外部链接（2026-12-27）：Android 原生壳优先走应用内网页页（YzWebViewer），
 * 自带返回键，先回网页上一页、再回到原页面（原页面状态不丢）；其它端回退新标签页。
 * 返回 true 表示已处理。
 */
export function openUrlInApp(url: string, title = ''): boolean {
  const raw = String(url || '').trim();
  if (!/^https?:\/\//i.test(raw)) return false;
  const cap = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: Record<string, { open?: (opts: { url: string; title?: string }) => Promise<unknown> }>;
    };
  }).Capacitor;
  if (cap?.isNativePlatform?.() && cap.Plugins?.YzWebViewer?.open) {
    void cap.Plugins.YzWebViewer.open({ url: raw, title: title || '' });
    return true;
  }
  window.open(raw, '_blank', 'noopener,noreferrer');
  return true;
}
