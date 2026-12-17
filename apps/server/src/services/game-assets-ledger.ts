// 素材台账契约（design/assets.csv）——融入 gamedev create-game-assets 纪律（2026-12-17）。
//
// 背景：游戏工作室里 Agent 只能通过写 design/assets.csv 登记素材来源/许可
// （DB 的 registerGameAsset 只被 captureCover 自动调用），所以「素材 manifest +
// 来源/许可记录 + Steam AI 披露 + 假透明 QA」这套纪律必须落在这张 CSV 上才真生效。
//
// CSV 列（表头驱动，缺列按未标注处理，向后兼容旧工程）：
//   path,kind,source,license,author,ai_generated,disclosed,transparent
// - ai_generated 为真且 disclosed 为空 → ASSET_AI_UNDISCLOSED（Steam/itch 上架硬合规）。
// - transparent 为真但对应 PNG 实际没有 alpha 通道 → ASSET_FAKE_TRANSPARENCY
//   （生成图常把棋盘格背景烤进像素，"看着透明其实不透明"）。
// - 素材文件（按扩展名）出现在 assets/ 却没在台账登记 → ASSET_UNREGISTERED。
import { inflateSync } from 'node:zlib';

/** 与 game-validator 的 LedgerDiagnostic 同形（避免反向 import 造成循环依赖）。 */
export interface LedgerDiagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  file?: string;
  line?: number;
  fix?: string;
}

const TRUTHY = new Set(['1', 'true', 'yes', 'y', '是', 'ai', 'generated', '透明', 'transparent']);

export interface AssetsLedgerRow {
  path: string;
  kind: string;
  source: string;
  license: string;
  author: string;
  aiGenerated: boolean;
  disclosed: boolean;
  transparent: boolean;
}

/** 出现在 assets/ 下、应当登记进台账的素材扩展名（README/脚本等非素材文件不算）。 */
const ASSET_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg',
  '.mp3', '.wav', '.ogg', '.m4a', '.flac',
  '.ttf', '.otf', '.woff', '.woff2',
  '.glb', '.gltf', '.mp4', '.webm',
]);

function isTruthy(v: string | undefined): boolean {
  return !!v && TRUTHY.has(v.trim().toLowerCase());
}

/** 极简 CSV 解析：够覆盖无引号/逗号转义的登记行；带引号字段做去引号处理。 */
export function parseAssetsCsv(text: string): AssetsLedgerRow[] {
  const lines = text.replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length);
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (name: string) => header.indexOf(name);
  const col = {
    path: idx('path'), kind: idx('kind'), source: idx('source'),
    license: idx('license'), author: idx('author'),
    ai: idx('ai_generated'), disclosed: idx('disclosed'), transparent: idx('transparent'),
  };
  const out: AssetsLedgerRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const get = (n: number) => (n >= 0 ? (cells[n] || '').trim() : '');
    const path = get(col.path).replace(/\\/g, '/');
    if (!path) continue;
    out.push({
      path,
      kind: get(col.kind),
      source: get(col.source),
      license: get(col.license),
      author: get(col.author),
      aiGenerated: isTruthy(get(col.ai)),
      disclosed: !!get(col.disclosed) || isTruthy(get(col.disclosed)),
      transparent: isTruthy(get(col.transparent)),
    });
  }
  return out;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuote = !inQuote;
    } else if (c === ',' && !inQuote) {
      out.push(cur); cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * 读 PNG 头判断是否带 alpha 通道。
 * 返回：true=有 alpha；false=无 alpha；null=非 PNG 或字节不足以判定（不误报）。
 * PNG 布局：8 字节签名 + IHDR（长度4 / "IHDR"4 / 宽4 / 高4 / 位深1 / 色彩类型1）。
 * 色彩类型 4=灰+alpha、6=RGBA 直接带 alpha；3=调色板需存在 tRNS 才算透明。
 */
export function pngHasAlpha(buf: Buffer): boolean | null {
  if (buf.length < 26) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) return null;
  // IHDR 必须紧跟签名
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const colorType = buf[25];
  if (colorType === 4 || colorType === 6) return true;
  if (colorType === 3) {
    // 调色板：扫描是否有 tRNS 块（透明索引）
    let off = 25;
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      if (type === 'tRNS') return true;
      if (type === 'IDAT') break; // 过了调色板数据段还没 tRNS 就判定无透明
      off += 12 + len; // length(4) + type(4) + data(len) + crc(4)
      if (len < 0 || off <= off - 12) break;
    }
    return false;
  }
  return false; // 0=灰度、2=RGB 无 alpha
}

/**
 * 零依赖 PNG 像素级分析（移植上游 create-game-assets/asset_report.py 的核心 alpha 判定）。
 * 用内置 zlib 解 IDAT + 反滤波，取 alpha 通道：
 *  - hasAlphaChannel：色彩类型/调色板 tRNS 是否支持透明；
 *  - hasTransparentPixel：是否真的存在不透明像素 <满值（RGBA 全 255 = 把背景烤进像素的「假透明」）。
 * 返回 null = 非 PNG / 无法安全解码（交回调用方，不误判）。
 * 交织（Adam7）与非常见位深不逐像素判定，只回通道存在性（保守：hasTransparentPixel=null 不触发假透明拦截）。
 */
export function analyzePng(buf: Buffer):
  | { width: number; height: number; colorType: number; bitDepth: number; hasAlphaChannel: boolean; hasTransparentPixel: boolean | null }
  | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 26) return null;
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  let interlace = 0;

  const channelsOf = (ct: number) => (ct === 0 ? 1 : ct === 2 ? 3 : ct === 3 ? 1 : ct === 4 ? 2 : ct === 6 ? 4 : 0);
  const channels = channelsOf(colorType);
  if (channels === 0) return null;

  // 收集 tRNS 与 IDAT 块
  let hasTrns = false;
  const idatParts: Buffer[] = [];
  let off = 8; // 从第一个块（IHDR 长度）开始遍历
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const dataStart = off + 8;
    if (dataStart + len > buf.length) break;
    if (type === 'IHDR') interlace = buf[dataStart + 12];
    else if (type === 'tRNS') hasTrns = true;
    else if (type === 'IDAT') idatParts.push(buf.subarray(dataStart, dataStart + len));
    else if (type === 'IEND') break;
    off = dataStart + len + 4; // + CRC
  }

  // 通道存在性
  let hasAlphaChannel = colorType === 4 || colorType === 6 || (colorType === 3 && hasTrns) || (colorType === 2 && hasTrns);

  if (!hasAlphaChannel || (colorType === 3) || (colorType === 2) || interlace !== 0 || (bitDepth !== 8 && bitDepth !== 16)) {
    // 调色板/单色 tRNS/交织/异常位深：只报通道，不逐像素判「有无透明像素」（保守不误拦）
    return { width, height, colorType, bitDepth, hasAlphaChannel, hasTransparentPixel: null };
  }

  // 真 RGBA(type6) / GA(type4) 且非交织、位深 8/16：解 IDAT 扫 alpha
  if (idatParts.length === 0) return { width, height, colorType, bitDepth, hasAlphaChannel, hasTransparentPixel: null };
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatParts));
  } catch {
    return { width, height, colorType, bitDepth, hasAlphaChannel, hasTransparentPixel: null };
  }

  const bytesPerChannel = bitDepth / 8;
  const bpp = channels * bytesPerChannel;                 // 每像素字节数（≥1 字节对齐）
  const stride = Math.ceil((width * channels * bitDepth) / 8); // 每扫描线像素字节数（不含滤波字节）
  const maxAlpha = bitDepth === 8 ? 255 : 65535;

  let prev = Buffer.alloc(stride);
  let pos = 0;
  let anyTransparent = false;
  const is8 = bitDepth === 8;
  const alphaOffset = colorType === 6 ? (is8 ? 3 : 6) : (is8 ? 1 : 2); // RGBA 第4字节 / GA 第2字节
  const row = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    if (pos >= raw.length) break;
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    if (line.length < stride) break;
    // 反滤波
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v: number;
      const cur = line[x];
      switch (filter) {
        case 0: v = cur; break;
        case 1: v = cur + a; break;
        case 2: v = cur + b; break;
        case 3: v = cur + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break;
        }
        default: v = cur;
      }
      row[x] = v & 0xff;
    }
    // 扫本行 alpha
    for (let px = 0; px < width; px++) {
      const ai = px * bpp + alphaOffset;
      if (ai >= stride) break;
      const alpha = is8 ? row[ai] : row.readUInt16BE(ai);
      if (alpha < maxAlpha) { anyTransparent = true; break; }
    }
    if (anyTransparent) break;
    prev = Buffer.from(row);
  }

  return { width, height, colorType, bitDepth, hasAlphaChannel, hasTransparentPixel: anyTransparent };
}

/**
 * 台账诊断主入口（同步，供静态校验器直接使用；readPng 用 readProjectFile 同步读字节）。
 * @param csvText design/assets.csv 全文（不存在时传 null）
 * @param assetFilePaths 工程内命中 ASSET_EXT 的素材文件相对路径（assets/ 下）
 * @param readPng 读取 PNG 字节（缺失/非图返回 null）——用于假透明判定
 */
export function checkAssetsLedger(input: {
  csvText: string | null;
  assetFilePaths: string[];
  readPng: (path: string) => Buffer | null;
  /**
   * 已通过其它登记面登记的素材路径（DB game_asset 表）。
   * ★ 关键：capture_cover 把 assets/cover.png 写进 DB 素材库、但从不写 design/assets.csv，
   *   若孤儿校验只看 CSV，则每个做过封面的正常工程都会被误报 ASSET_UNREGISTERED。
   *   两套登记面（CSV + DB）任一登记即算已登记。
   */
  dbRegisteredPaths?: Set<string>;
  ledgerFile?: string;
}): LedgerDiagnostic[] {
  const diag: LedgerDiagnostic[] = [];
  const ledgerFile = input.ledgerFile || 'design/assets.csv';

  const relevant = input.assetFilePaths
    .map((p) => p.replace(/\\/g, '/'))
    .filter((p) => p.startsWith('assets/') && ASSET_EXT.has(extOf(p)));

  const csvText = input.csvText;
  if (csvText === null) {
    // 有素材却没台账文件：只在确实存在「既没进 CSV 也没进 DB」的素材时提醒。
    const dbRegEmpty = input.dbRegisteredPaths || new Set<string>();
    const unmanaged = relevant.filter((p) => !dbRegEmpty.has(p));
    if (unmanaged.length) {
      diag.push({
        code: 'ASSET_LEDGER_MISSING', severity: 'warning',
        message: `存在 ${unmanaged.length} 个素材文件但未登记（无 ${ledgerFile}，也不在素材库）`, file: ledgerFile,
        fix: `创建 ${ledgerFile} 并逐条登记 path,kind,source,license,author,ai_generated,disclosed,transparent`,
      });
    }
    return diag;
  }

  const rows = parseAssetsCsv(csvText);
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const dbReg = input.dbRegisteredPaths || new Set<string>();

  // 1) 孤儿素材：文件在 assets/ 里却既没进 CSV、也没进 DB 素材库
  for (const p of relevant) {
    if (!byPath.has(p) && !dbReg.has(p)) {
      diag.push({
        code: 'ASSET_UNREGISTERED', severity: 'warning',
        message: `素材未登记进台账：${p}`, file: ledgerFile,
        fix: `在 ${ledgerFile} 增加一行：${p},<kind>,<source>,<license>,<author>`,
      });
    }
  }

  // 2) 逐行纪律：许可 + AI 披露 + 假透明
  for (const r of rows) {
    if (r.source && r.license && r.author && !r.aiGenerated && !r.transparent) continue;
    // 台账里的行——若素材实际不存在，不额外报（交给 MISSING_RESOURCE/构建侧）。
    if (r.aiGenerated && !r.disclosed) {
      diag.push({
        code: 'ASSET_AI_UNDISCLOSED', severity: 'error',
        message: `AI 生成素材未写披露说明：${r.path}`, file: ledgerFile,
        fix: '在 disclosed 列写清 AI 工具、预生成/实时生成、玩家可见性（Steam AI 披露要求）',
      });
    }
    if (r.transparent) {
      const buf = input.readPng(r.path);
      if (buf !== null) {
        const a = analyzePng(buf);
        // 保守：只有确定「无 alpha 通道」或「有通道但确证无任一透明像素」才判假透明，
        // 无法逐像素确认（hasTransparentPixel=null）时只提示不拦截。
        if (a && a.hasAlphaChannel === false) {
          diag.push({
            code: 'ASSET_FAKE_TRANSPARENCY', severity: 'error',
            message: `台账标注透明但 PNG 无 alpha 通道（疑似把棋盘格烤进像素）：${r.path}`, file: r.path,
            fix: '用生成工具的原生透明输出重导，或在图像工具中真正抠掉背景并保留 alpha 通道；prompt 措辞不保证透明',
          });
        } else if (a && a.hasTransparentPixel === false) {
          diag.push({
            code: 'ASSET_FAKE_TRANSPARENCY', severity: 'error',
            message: `台账标注透明但 PNG 虽有 alpha 通道却每像素全不透明（背景被烤进像素＝假透明）：${r.path}`, file: r.path,
            fix: 'RGBA 全 255 等同不透明图；用原生透明导出真正抠除背景，确认至少一个像素 alpha<255',
          });
        }
      }
    }
  }

  return diag;
}

function extOf(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}
