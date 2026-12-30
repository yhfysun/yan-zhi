// OCR 统一入口（2026-10-27）：本地 RapidOCR（PP-OCRv4 mobile + ONNX）优先，tesseract.js 兜底。
//
// ★ 只服务**兜底层**：`/api/tools/ocr` 与 `api_tool_ocr`。image_analyze 的 vision 主链路
//   （packages/ui/src/stores/chat.ts 的 runImageAnalyze）不经过这里，也不受影响。
// ★ 为什么换掉「只有 tesseract」：tesseract 的 chi_sim 是 fast 包（2.4MB），中文界面/截图
//   乱码率极高（旧返回文案自己都写着"仅供参考"）。RapidOCR 用 16MB ONNX 模型离线实测
//   平均置信度 0.98、中文几乎无错字，安装包只增加约 60MB。
// ★ fail-open：RapidOCR 任何失败（没装/缺模型/坏图/python 缺失）一律**静默降级**到
//   tesseract 并在 fallbackReason 里记原因 —— 不能把"环境问题"升级成"OCR 不可用"。
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findPython, getPythonScript, runPythonScript } from '@yan-zhi/core';
import { createLogger } from './logger.js';

const logger = createLogger('ocr');
const execFileAsync = promisify(execFile);

export type OcrProvider = 'rapidocr' | 'tesseract';

export interface OcrLine {
  text: string;
  score: number;
  // 限边图像素坐标下的外接框（左上角 + 宽高）。供「图片翻译」把译文覆盖回原位。
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

/** 二维码命中（对标 PixPin「识别二维码」）：text 为解码内容，可选检测框（限边图像素坐标） */
export interface OcrQr {
  text: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface OcrResult {
  text: string;
  /** 0~100（与历史 tesseract 口径一致；RapidOCR 的 0~1 均值已乘 100） */
  confidence?: number;
  provider: OcrProvider;
  lines?: OcrLine[];
  /** lines 坐标所处的（限边后）图像尺寸，供上层归一化到 0~1，消除缩放/DPI 映射歧义 */
  imgW?: number;
  imgH?: number;
  /** 视觉行（每行若干单元格）；表格截图靠它保住列关系，纯文字截图每行只有一格 */
  rows?: { text: string; score: number }[][];
  /** 图中解出的二维码（RapidOCR 路径用 cv2 内置检测器；无则为空/未定义） */
  qr?: OcrQr[];
  /** 走了 tesseract 时，说明 RapidOCR 为什么没用上（排查用，不回显给模型） */
  fallbackReason?: string;
}

const OCR_TIMEOUT_MS = 60_000;
const DEFAULT_LANG = 'chi_sim+eng';
const SCORE_TO_PERCENT = 100;
/** auto= RapidOCR 优先（桌面）；tesseract= 跳过 RapidOCR，直接用低内存原生 tesseract（小内存服务器）。 */
const OCR_ENGINE = String(process.env.YZ_OCR_ENGINE || 'auto').trim().toLowerCase();
const SKIP_RAPIDOCR = OCR_ENGINE === 'tesseract' || OCR_ENGINE === 'native' || OCR_ENGINE === 'tesseract-cli';

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}

/** 单图大小上限（默认 25MB）：避免超大上传图把 OCR 的 Python/ONNX 进程内存打爆。 */
export const OCR_MAX_INPUT_BYTES = envInt('YZ_OCR_MAX_INPUT_MB', 25, 1, 100) * 1024 * 1024;
/** OCR 同时执行上限与排队上限：Web 多用户下保护服务器 CPU/内存。 */
export const OCR_MAX_CONCURRENCY = envInt('YZ_OCR_MAX_CONCURRENCY', 2, 1, 16);
export const OCR_MAX_QUEUE = envInt('YZ_OCR_MAX_QUEUE', 8, 0, 128);

export class OcrInputTooLargeError extends Error {
  readonly code = 'OCR_IMAGE_TOO_LARGE';
  constructor(bytes: number) {
    super(`图片超过 OCR 大小限制（${(bytes / 1048576).toFixed(1)}MB > ${(OCR_MAX_INPUT_BYTES / 1048576).toFixed(0)}MB）`);
    this.name = 'OcrInputTooLargeError';
  }
}

export class OcrBusyError extends Error {
  readonly code = 'OCR_BUSY';
  constructor() {
    super(`OCR 当前繁忙（并发上限 ${OCR_MAX_CONCURRENCY}，排队上限 ${OCR_MAX_QUEUE}），请稍后重试`);
    this.name = 'OcrBusyError';
  }
}

let ocrActive = 0;
const ocrWaiters: Array<() => void> = [];

function acquireOcrSlot(): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const grant = () => {
      ocrActive += 1;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        ocrActive -= 1;
        const next = ocrWaiters.shift();
        if (next) next();
      });
    };
    if (ocrActive < OCR_MAX_CONCURRENCY) {
      grant();
    } else if (ocrWaiters.length < OCR_MAX_QUEUE) {
      ocrWaiters.push(grant);
    } else {
      reject(new OcrBusyError());
    }
  });
}

let cachedPython: string | null = null;
/** 环境级失败（没装 rapidocr / 缺脚本 / 没有 python）后本次进程内不再重试，避免每次 OCR 白等启动 */
let rapidocrDisabled: string | null = null;

/**
 * 定位能 import rapidocr 的解释器。
 * ★ 随包解释器的解析已收敛到 core 的 `findPython()`（2026-10-27）：那边补了
 *   「从安装目录/dev 仓库推导 resources/python」两条路，这里不再重复实现，
 *   否则预览、python_exec 等别的调用点仍会各自踩同一个坑。
 * ★ YZ_OCR_PYTHON 仅作本模块的临时覆盖（排查用）。
 */
async function resolveOcrPython(): Promise<string> {
  if (cachedPython) return cachedPython;
  const explicit = (process.env.YZ_OCR_PYTHON || '').trim();
  cachedPython = explicit && fs.existsSync(explicit) ? explicit : await findPython();
  logger.info(`OCR 解释器: ${cachedPython}`);
  return cachedPython;
}

interface RapidOcrOutput {
  text: string;
  lines: OcrLine[];
  imgW?: number;
  imgH?: number;
  confidence: number;
  /** 视觉行（每行若干单元格），用于还原表格列关系 */
  rows: { text: string; score: number }[][];
  /** 图中解出的二维码（cv2 QRCodeDetector） */
  qr: OcrQr[];
}

/**
 * 把「视觉行」渲染成 `列1 | 列2 | …` 文本；不像表格时返回 null。
 *
 * ★ 为什么要交给上层模型整理（2026-10-27 用户实测）：PP-OCR 只给行级文字，表格会被读成
 *   一串顺序文字（「项目 / 结果」上下两行，列关系丢失）。这里带上位置分组后的行/列，
 *   调用方模型就能据此排成 Markdown 表格 —— 不用再回头给模型塞图（省 token、省一次视觉调用）。
 */
function tableSection(rows: { text: string }[][]): string | null {
  if (rows.length < 2) return null;
  const multiCell = rows.filter((r) => r.length >= 2).length;
  if (multiCell < 2 || multiCell / rows.length < 0.4) return null;
  const body = rows.map((r) => r.map((c) => c.text.trim()).join(' | ')).join('\n');
  return `\n\n[表格结构：按文字位置还原，每行用 | 分列 —— 需要标准表格时据此整理成 Markdown]\n${body}`;
}

async function ocrWithRapidOcr(buffer: Buffer): Promise<RapidOcrOutput> {
  const script = getPythonScript('ocr_rapid.py');
  if (!script) throw new Error('缺少 ocr_rapid.py 脚本');
  const py = await resolveOcrPython();
  const tmp = path.join(os.tmpdir(), `yz_ocr_${Date.now()}_${Math.random().toString(36).slice(2)}.png`);
  fs.writeFileSync(tmp, buffer);
  try {
    const r = await runPythonScript(script, [tmp], { timeout: OCR_TIMEOUT_MS, cwd: os.tmpdir(), pythonPath: py });
    // ★ 只取最后一行：rapidocr 自身会往 stdout 打日志，JSON 固定是最后一行
    const last = (r.stdout || '').trim().split('\n').pop() || '{}';
    let parsed: {
      ok?: boolean;
      error?: string;
      text?: string;
      avg_score?: number;
      lines?: OcrLine[];
      img_w?: number;
      img_h?: number;
      rows?: { text: string; score: number }[][];
      qr?: OcrQr[];
    };
    try {
      parsed = JSON.parse(last);
    } catch {
      throw new Error(`输出无法解析（exit ${r.exitCode}）: ${last.slice(0, 200)}`);
    }
    if (!parsed.ok) throw new Error(parsed.error || 'rapidocr 返回失败');
    // ★ 识别成功但一个字都没有 = 正常结果（纯图/纯噪声/无文字截图），**不能当失败**：
    //   一旦在这里抛错就会去降级 tesseract，而 tesseract 处理千万像素图能跑好几分钟
    //   （2026-10-27 实测：4000x3000 的图整整卡了 5 分钟没返回）。
    const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
    const table = tableSection(rows);
    const qr = (Array.isArray(parsed.qr) ? parsed.qr : []).filter((q) => q && String(q.text || '').trim());
    return {
      text: String(parsed.text || '') + (table || ''),
      lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      imgW: Number(parsed.img_w || 0) || undefined,
      imgH: Number(parsed.img_h || 0) || undefined,
      rows,
      qr,
      confidence: Math.round(Number(parsed.avg_score || 0) * SCORE_TO_PERCENT * 100) / 100,
    };
  } finally {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* 临时文件清理失败不影响结果 */
    }
  }
}

async function ocrWithNativeTesseract(buffer: Buffer, lang: string): Promise<{ text: string; confidence?: number }> {
  const safeLang = /^[a-zA-Z0-9_+]+$/.test(lang) ? lang : DEFAULT_LANG;
  const tmp = path.join(os.tmpdir(), `yz_ocr_t_${Date.now()}_${Math.random().toString(36).slice(2)}.png`);
  fs.writeFileSync(tmp, buffer);
  try {
    const { stdout } = await execFileAsync('tesseract', [tmp, 'stdout', '-l', safeLang, '--psm', '3'], {
      timeout: OCR_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    return { text: String(stdout || ''), confidence: undefined };
  } finally {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* 临时文件清理失败不影响结果 */
    }
  }
}

async function ocrWithTesseract(buffer: Buffer, lang: string): Promise<{ text: string; confidence?: number }> {
  try {
    return await ocrWithNativeTesseract(buffer, lang);
  } catch (e: any) {
    if (e?.code !== 'ENOENT') throw e;
    logger.warn(`系统 tesseract 不可用，降级 tesseract.js: ${e?.message || e}`);
  }
  const { createWorker } = await import('tesseract.js');
  // ★ errorHandler 必传：tesseract.js v5 在 recognize 收到 reject 状态时，若没有
  //   errorHandler 会执行 `throw Error(data)`（createWorker.js:247）——这个 throw 落在
  //   worker 的 message 事件回调里，无人捕获 → 未捕获异常直接打崩后端进程。
  //   坏图 / 无法解码的图片正是这条路径（/notes/scan、视频帧识别都会遇到）。
  //   传一个空 handler 即可：reject 仍会让 recognize() 的 Promise 抛出，被下面 try/finally
  //   与调用方 catch 正常接住，进程不再崩。
  const worker = await createWorker(lang, 1, { logger: () => {}, errorHandler: () => {} });
  try {
    const { data } = await worker.recognize(buffer);
    return { text: data.text || '', confidence: data.confidence };
  } finally {
    try { await worker.terminate(); } catch { /* worker 可能已因错误终止 */ }
  }
}

/**
 * 识别图片文字：RapidOCR 优先，失败降级 tesseract。
 * @param buffer 图片字节
 * @param opts.lang tesseract 语言包（RapidOCR 用内置中英模型，不需要此参数）
 */
/** 这些错误是「环境没准备好」而非「这张图有问题」：记下后本次进程不再重试 RapidOCR，
 *  否则每次 OCR 都要先白等一次 python 启动（~1.5s）再降级。 */
const ENV_LEVEL_ERRORS = [/rapidocr 不可用/, /缺少 ocr_rapid\.py/, /未找到 Python/, /ENOENT/];

async function runOcrInner(buffer: Buffer, opts: { lang?: string } = {}): Promise<OcrResult> {
  const lang = opts.lang || DEFAULT_LANG;
  let fallbackReason = rapidocrDisabled || (SKIP_RAPIDOCR ? `YZ_OCR_ENGINE=${OCR_ENGINE}` : undefined);
  if (!rapidocrDisabled && !SKIP_RAPIDOCR) {
    try {
      const r = await ocrWithRapidOcr(buffer);
      return { text: r.text, confidence: r.confidence, provider: 'rapidocr', lines: r.lines, rows: r.rows, qr: r.qr };
    } catch (e: unknown) {
      fallbackReason = e instanceof Error ? e.message : String(e);
      if (ENV_LEVEL_ERRORS.some((re) => re.test(fallbackReason as string))) {
        rapidocrDisabled = fallbackReason;
        logger.warn(`RapidOCR 不可用，本进程内不再重试: ${fallbackReason}`);
      } else {
        logger.warn(`RapidOCR 本次失败，降级 tesseract: ${fallbackReason}`);
      }
    }
  }
  const t = await ocrWithTesseract(buffer, lang);
  return { text: t.text, confidence: t.confidence, provider: 'tesseract', fallbackReason };
}

export async function runOcr(buffer: Buffer, opts: { lang?: string } = {}): Promise<OcrResult> {
  if (!buffer || buffer.length === 0) throw new Error('OCR 输入为空');
  if (buffer.length > OCR_MAX_INPUT_BYTES) throw new OcrInputTooLargeError(buffer.length);
  const release = await acquireOcrSlot();
  try {
    return await runOcrInner(buffer, opts);
  } finally {
    release();
  }
}
