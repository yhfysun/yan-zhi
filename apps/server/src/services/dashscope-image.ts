import { fetchOutbound } from './outbound-url.js';
import {
  dashscopeNativeRoot,
  extractDashscopeImageUrl,
  toDashscopeSize,
} from '../mcp/api-tool-executor.js';

export interface DashscopeImageResult {
  ok: boolean;
  url?: string;
  error?: string;
  status?: number;
}

/**
 * 百炼原生文生图：兼容模式没有统一的 OpenAI 生图端点，万相异步、Qwen-Image/Z-Image 同步。
 * 这里只返回图片 URL，不落盘；统一网关和原 llm-proxy 共用这一份实现。
 */
export async function generateDashscopeImageUrl(
  baseUrlStr: string,
  apiKey: string,
  payload: any,
): Promise<DashscopeImageResult> {
  const model = String(payload?.model || '');
  const prompt = String(payload?.prompt || '');
  if (!model || !prompt) return { ok: false, status: 400, error: 'model 与 prompt 必填' };
  const root = dashscopeNativeRoot(baseUrlStr);
  let size = toDashscopeSize(String(payload?.size || ''));
  const mArea = /^(\d+)\*(\d+)$/.exec(size);
  if (!size || (mArea && Number(mArea[1]) * Number(mArea[2]) < 512 * 512)) size = '512*512';
  const useAsync = /^wan/i.test(model);
  const endpoint = useAsync
    ? `${root}/api/v1/services/aigc/image-generation/generation`
    : `${root}/api/v1/services/aigc/multimodal-generation/generation`;
  const body: Record<string, unknown> = {
    model,
    input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
    parameters: { ...(size ? { size } : {}), n: Number(payload?.n) > 0 ? Number(payload.n) : 1 },
  };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    ...(useAsync ? { 'X-DashScope-Async': 'enable' } : {}),
  };
  let res: Response;
  try {
    res = await fetchOutbound(endpoint, { method: 'POST', headers, body: JSON.stringify(body) }, {
      label: '模型平台地址',
    });
  } catch (error: any) {
    return { ok: false, status: 502, error: `百炼生图请求失败: ${error?.message || error}` };
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) return { ok: false, status: res.status, error: `百炼生图 HTTP ${res.status}: ${text.slice(0, 300)}` };
  let json: any;
  try { json = JSON.parse(text); } catch { return { ok: false, status: 502, error: '百炼生图响应不是合法 JSON' }; }
  if (!useAsync) {
    const url = extractDashscopeImageUrl(json);
    return url ? { ok: true, url } : { ok: false, status: 502, error: `百炼生图响应里没有图片地址: ${text.slice(0, 300)}` };
  }
  const taskId = String(json?.output?.task_id || '');
  if (!taskId) return { ok: false, status: 502, error: `百炼生图任务未返回 task_id: ${text.slice(0, 300)}` };
  const DONE = ['succeeded', 'success', 'finished', 'completed', 'done'];
  const FAILED = ['failed', 'error', 'cancelled', 'canceled'];
  const deadline = Date.now() + 3 * 60 * 1000;
  let last: any = json;
  let status = String(json?.output?.task_status || 'PENDING');
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      const polled = await fetchOutbound(
        `${root}/api/v1/tasks/${taskId}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
        { label: '模型平台地址' },
      );
      const polledText = await polled.text();
      if (polled.ok) {
        last = JSON.parse(polledText);
        status = String(last?.output?.task_status || status);
      }
    } catch { /* 网络抖动下轮再试 */ }
    const lower = status.toLowerCase();
    if (DONE.includes(lower)) break;
    if (FAILED.includes(lower)) {
      return { ok: false, status: 502, error: `百炼生图任务失败（taskId=${taskId}）: ${JSON.stringify(last).slice(0, 300)}` };
    }
  }
  if (!DONE.includes(status.toLowerCase())) {
    return {
      ok: false,
      status: 504,
      error: `百炼生图任务仍在处理（taskId=${taskId}，status=${status}）。可稍后重试或改用同步模型。`,
    };
  }
  const url = extractDashscopeImageUrl(last);
  return url ? { ok: true, url } : { ok: false, status: 502, error: '百炼生图任务完成但未返回图片地址' };
}
