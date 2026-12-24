export interface VisionFailure {
  /** 可读的候选标识，例如「本机模型（llm）/qwen3.5-4b-vlm」。 */
  model: string;
  /** 上游返回的真实错误信息。 */
  message: string;
  /** 是否来自家庭电脑/本机接入（/local-llm、ollama 等）。 */
  homeLocal?: boolean;
}

const HOME_TUNNEL_OUTAGE_RE = /502|503|504|bad gateway|gateway time-?out|fetch failed|failed to fetch|ECONNREFUSED|ECONNRESET|socket hang up|network|代理或网络不通/i;

/** 家庭电脑本机模型的地址是经由反向隧道暴露到服务器上的，502/断连说明隧道或本机服务没起来。 */
export function isHomeTunnelOutage(failure: Pick<VisionFailure, 'message' | 'homeLocal'>): boolean {
  return !!failure.homeLocal && HOME_TUNNEL_OUTAGE_RE.test(failure.message || '');
}

function compactMessage(message: string, max = 180): string {
  const text = String(message || '').replace(/\s+/g, ' ').trim();
  if (!text) return '未知错误';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 汇总视觉候选的真实失败原因，供 image_analyze 返回给用户/模型。
 *
 * 视觉模型失败后 Web/桌面仍可尝试 OCR 兜底；若 OCR 也失败，此函数保证真实根因
 * （比如本机模型隧道 502）不会被后面的 OCR 错误盖掉。
 */
export function summarizeVisionFailure(
  failures: VisionFailure[],
  opts?: { skipped?: number },
): string {
  const parts: string[] = [];
  if (failures.length > 0) {
    const shown = failures.slice(0, 3).map((f) => `${f.model} → ${compactMessage(f.message)}`);
    const more = failures.length > 3 ? ` 等共 ${failures.length} 个候选` : '';
    parts.push(`已尝试的视觉模型都失败了：${shown.join('；')}${more}。`);
  } else if ((opts?.skipped || 0) > 0) {
    parts.push(`可用视觉模型都在冷却期或已被标记为不支持视觉（本次跳过 ${opts!.skipped} 个），暂时没有可尝试的候选。`);
  } else {
    parts.push('当前没有可用的视觉模型。');
  }

  if (failures.some(isHomeTunnelOutage)) {
    parts.push('家庭电脑本机模型隧道（/local-llm → 服务器 127.0.0.1:18099）当前没连上，请确认家里电脑的模型服务和反向隧道都在运行。');
  }

  return parts.join(' ');
}
