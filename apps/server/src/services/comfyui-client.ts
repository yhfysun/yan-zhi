// ComfyUI 本地对接层（唯一 REST 封装，2026-12-20）。
//
// ★ 边界：言智只是「对接层」——不打包 ComfyUI、不下载模型、不代安装。
//   本模块只做：连上用户本机已启动的 ComfyUI，提交工作流、取回产物。
//   安装走 installer-registry 的 comfyui installer；硬件体检走 hardware-probe。
//
// ★ 安全：
//   · 地址默认 http://127.0.0.1:8188，仅放行 loopback 或用户显式配置（YZ_COMFYUI_URL），防 SSRF；
//   · 所有请求超时可控；产物 500MB 上限，避免拉爆内存；
//   · 前端绝不直连 8188（绕授权门禁 + CORS）——产物由调用方走 finalizeImageResult 落盘。

import type { Workload } from './hardware-probe.js';

export const COMFYUI_DEFAULT_URL = 'http://127.0.0.1:8188';
const MAX_OUTPUT_BYTES = 500 * 1024 * 1024;

export type ComfyuiStatus =
  | 'not_installed'
  | 'not_connected'
  | 'ready'
  | 'error';

export interface ComfyuiProbe {
  status: ComfyuiStatus;
  detail: string;
  guidance: string[];
  version?: string;
  baseUrl: string;
  models?: ComfyuiModels;
}

export interface ComfyuiModels {
  checkpoints: string[];
  vaes: string[];
  clipVision: string[];
  /** 原始 object_info 里可用的节点类型（用于工作流兼容性判定） */
  nodeTypes: string[];
}

export interface ComfyuiOutputRef {
  filename: string;
  subfolder?: string;
  type?: 'output' | 'input' | 'temp';
}

export interface ComfyuiPollResult {
  ok: boolean;
  status: 'running' | 'completed' | 'failed' | 'timeout';
  outputs?: ComfyuiOutputRef[];
  error?: string;
  promptId: string;
}

export interface ComfyuiClientDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
}

/** 解析并校验 ComfyUI 地址：仅 loopback 或显式配置值，防 SSRF。 */
export function resolveComfyuiBaseUrl(override?: string): string {
  const raw = String(override || process.env.YZ_COMFYUI_URL || COMFYUI_DEFAULT_URL).replace(/\/+$/, '').trim();
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return COMFYUI_DEFAULT_URL;
    const host = u.hostname.toLowerCase();
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    // ★ SSRF 闸：只有用户显式配的环境变量 YZ_COMFYUI_URL 才允许非 loopback 远端；
    //   函数 override 参数可能来自模型/工具入参，绝不能借此打内网任意地址。
    const userConfiguredRemote = Boolean(process.env.YZ_COMFYUI_URL);
    if (!loopback && !userConfiguredRemote) return COMFYUI_DEFAULT_URL;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return COMFYUI_DEFAULT_URL;
  }
}

function withTimeout(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

/**
 * 探测 ComfyUI：GET /system_stats + GET /object_info。
 * 不可达返回 not_connected + 引导（不抛错），让调用方据此给「未安装 / 未启动」提示。
 */
export async function probeComfyui(baseUrlOverride?: string, deps: ComfyuiClientDeps = {}): Promise<ComfyuiProbe> {
  const baseUrl = resolveComfyuiBaseUrl(baseUrlOverride);
  const fetchFn = deps.fetchFn || fetch;
  const guidance: string[] = [];
  try {
    const statsRes = await fetchFn(`${baseUrl}/system_stats`, { signal: withTimeout(3000) });
    if (!statsRes.ok) {
      return {
        status: 'not_connected',
        detail: `ComfyUI 返回 HTTP ${statsRes.status}`,
        guidance: ['确认 ComfyUI 已启动并监听该端口', `或在设置里改用正确地址（当前 ${baseUrl}）`],
        baseUrl,
      };
    }
    const stats = await statsRes.json() as any;
    const version = String(stats?.system?.comfyui_version || stats?.version || '').trim() || undefined;
    const models = await discoverComfyuiModels(baseUrlOverride, deps);
    return {
      status: 'ready',
      detail: `ComfyUI 已就绪${version ? `（v${version}）` : ''}，本机可用 ${models.checkpoints.length} 个 checkpoint`,
      guidance: [],
      ...(version ? { version } : {}),
      baseUrl,
      models,
    };
  } catch (e) {
    return {
      status: 'not_connected',
      detail: `无法连接本机 ComfyUI（${baseUrl}）：${e instanceof Error ? e.message : String(e)}`,
      guidance: [
        '本机 ComfyUI 未启动 —— 请先启动它（默认 http://127.0.0.1:8188）',
        '若尚未安装，可在设置 → 本地模型里一键安装 ComfyUI',
        `或使用自定义端口时设置 YZ_COMFYUI_URL（当前 ${baseUrl}）`,
      ],
      baseUrl,
    };
  }
}

/** 从 object_info 解析本机可用模型（全部运行时发现，不硬编码）。 */
export async function discoverComfyuiModels(
  baseUrlOverride?: string,
  deps: ComfyuiClientDeps = {},
): Promise<ComfyuiModels> {
  const baseUrl = resolveComfyuiBaseUrl(baseUrlOverride);
  const fetchFn = deps.fetchFn || fetch;
  const empty: ComfyuiModels = { checkpoints: [], vaes: [], clipVision: [], nodeTypes: [] };
  try {
    const res = await fetchFn(`${baseUrl}/object_info`, { signal: withTimeout(5000) });
    if (!res.ok) return empty;
    const info = await res.json() as Record<string, any>;
    return {
      checkpoints: enumOf(info, 'CheckpointLoaderSimple', 'ckpt_name'),
      vaes: enumOf(info, 'VAELoader', 'vae_name'),
      clipVision: enumOf(info, 'CLIPVisionLoader', 'clip_vision_name'),
      nodeTypes: Object.keys(info || {}),
    };
  } catch {
    return empty;
  }
}

function enumOf(info: Record<string, any>, node: string, input: string): string[] {
  const values = info?.[node]?.input?.required?.[input];
  if (!Array.isArray(values)) return [];
  const first = values[0];
  return Array.isArray(first) ? first.map((v) => String(v)).filter(Boolean) : [];
}

/** 图生视频首帧上传：POST /upload/image（multipart）。返回 ComfyUI 里的文件名。 */
export async function uploadFirstFrame(
  bytes: Uint8Array,
  filename: string,
  baseUrlOverride?: string,
  deps: ComfyuiClientDeps = {},
): Promise<{ name: string; subfolder: string; type: string }> {
  const baseUrl = resolveComfyuiBaseUrl(baseUrlOverride);
  const fetchFn = deps.fetchFn || fetch;
  const form = new FormData();
  form.append('image', new Blob([bytes as BlobPart], { type: 'image/png' }), filename || 'first-frame.png');
  form.append('type', 'input');
  const res = await fetchFn(`${baseUrl}/upload/image`, { method: 'POST', body: form, signal: withTimeout(15000) });
  if (!res.ok) throw new Error(`ComfyUI 首帧上传失败：HTTP ${res.status}`);
  const json = await res.json() as any;
  const name = String(json?.name || '').trim();
  if (!name) throw new Error('ComfyUI 首帧上传未返回文件名');
  return { name, subfolder: String(json?.subfolder || ''), type: String(json?.type || 'input') };
}

/** 提交工作流：POST /prompt → prompt_id。 */
export async function submitWorkflow(
  graph: Record<string, unknown>,
  baseUrlOverride?: string,
  deps: ComfyuiClientDeps = {},
): Promise<{ promptId: string; number?: number }> {
  const baseUrl = resolveComfyuiBaseUrl(baseUrlOverride);
  const fetchFn = deps.fetchFn || fetch;
  const clientId = `yanzhi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetchFn(`${baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: clientId }),
    signal: withTimeout(15000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ComfyUI 提交工作流失败：HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  const json = await res.json() as any;
  const promptId = String(json?.prompt_id || '').trim();
  if (!promptId) throw new Error('ComfyUI 提交未返回 prompt_id');
  return { promptId, number: Number(json?.number) || undefined };
}

/** 轮询工作流：GET /history/{prompt_id}，直到完成/失败/超时。 */
export async function pollWorkflow(
  promptId: string,
  opts: { timeoutMs?: number; intervalMs?: number; baseUrl?: string } = {},
  deps: ComfyuiClientDeps = {},
): Promise<ComfyuiPollResult> {
  const baseUrl = resolveComfyuiBaseUrl(opts.baseUrl);
  const fetchFn = deps.fetchFn || fetch;
  const now = deps.now || (() => Date.now());
  const deadline = now() + (opts.timeoutMs || 10 * 60 * 1000);
  const interval = opts.intervalMs || 1500;

  while (now() < deadline) {
    try {
      const res = await fetchFn(`${baseUrl}/history/${encodeURIComponent(promptId)}`, { signal: withTimeout(5000) });
      if (res.ok) {
        const json = await res.json() as any;
        const entry = json?.[promptId];
        if (entry) {
          const status = String(entry?.status?.status_str || '').toLowerCase();
          const messages: any[] = Array.isArray(entry?.status?.messages) ? entry.status.messages : [];
          const hasError = messages.some((m) => m?.[0] === 'execution_error');
          if (hasError) {
            const errMsg = messages.find((m) => m?.[0] === 'execution_error')?.[1]?.exception_message;
            return { ok: false, status: 'failed', error: String(errMsg || 'ComfyUI 执行出错'), promptId };
          }
          const outputs: ComfyuiOutputRef[] = [];
          for (const nodeOut of Object.values(entry?.outputs || {}) as any[]) {
            const lists = [nodeOut?.images, nodeOut?.gifs, nodeOut?.videos].filter(Array.isArray);
            for (const list of lists) {
              for (const item of list as any[]) {
                if (item?.filename) outputs.push({
                  filename: String(item.filename),
                  subfolder: String(item.subfolder || ''),
                  type: (item.type || 'output') as ComfyuiOutputRef['type'],
                });
              }
            }
          }
          if (outputs.length > 0) return { ok: true, status: 'completed', outputs, promptId };
          if (status === 'error' || status === 'failed') {
            return { ok: false, status: 'failed', error: 'ComfyUI 任务失败（无产物）', promptId };
          }
        }
      }
    } catch {
      // 轮询中的瞬时错误继续重试，不当成失败
    }
    const wait = Math.min(interval, Math.max(0, deadline - now()));
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  return { ok: false, status: 'timeout', error: 'ComfyUI 任务超时（默认 10 分钟）', promptId };
}

/** 取回产物字节：GET /view?filename=&subfolder=&type=output，500MB 上限。 */
export async function fetchOutput(
  ref: ComfyuiOutputRef,
  baseUrlOverride?: string,
  deps: ComfyuiClientDeps = {},
): Promise<Buffer> {
  const baseUrl = resolveComfyuiBaseUrl(baseUrlOverride);
  const fetchFn = deps.fetchFn || fetch;
  const q = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder || '',
    type: ref.type || 'output',
  });
  const res = await fetchFn(`${baseUrl}/view?${q.toString()}`, { signal: withTimeout(60000) });
  if (!res.ok) throw new Error(`ComfyUI 取回产物失败：HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_OUTPUT_BYTES) throw new Error('ComfyUI 产物超过 500MB 安全上限');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_OUTPUT_BYTES) throw new Error('ComfyUI 产物超过 500MB 安全上限');
  return buf;
}

/** 工作流需要的节点在本机是否齐全（缺什么就说缺什么）。 */
export function missingNodes(models: ComfyuiModels, workload: Workload): string[] {
  const need = workload === 'image-i2v-wan13b'
    ? ['CheckpointLoaderSimple', 'CLIPTextEncode', 'CLIPVisionLoader', 'WanImageToVideo', 'KSampler', 'VAEDecode', 'SaveWEBM']
    : workload === 'image-i2v-ltx2b'
      ? ['CheckpointLoaderSimple', 'CLIPTextEncode', 'LTXVImgToVideo', 'KSampler', 'VAEDecode', 'SaveWEBM']
      : ['CheckpointLoaderSimple', 'CLIPTextEncode', 'EmptyLatentImage', 'KSampler', 'VAEDecode', 'SaveImage'];
  const have = new Set(models.nodeTypes);
  return need.filter((n) => !have.has(n));
}
