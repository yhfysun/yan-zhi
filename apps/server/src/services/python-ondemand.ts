// Python 运行时的「按需网络装」—— 不随安装包时，首次用到 Python 能力才从公共国内镜像装。
//
// ★ 为什么不需要自建服务器：完全复用打包脚本 scripts/build-python-runtime.mjs 已在用的配方——
//   ① 解释器本体（python-build-standalone install_only，~35MB）从 **npmmirror 二进制镜像**下载，
//      gh-proxy / GitHub 兜底；② 钉死依赖（numpy/cv2/onnxruntime/pymupdf/matplotlib/pandas/…）
//      从 **清华/阿里 PyPI** 装，pypi 官方兜底。两条都是公网现成源，实测本机可达。
//   装出来的环境 = 内嵌版同一解释器 + 同一 DEPS 钉版本，自检查通过才算就绪，保证"装完即用"。
//
// ★ 落点：pythonRuntimeHomeBase()（%LOCALAPPDATA%\yan-zhi\python\<spec-stamp>），与内置归档
//   解压同布局（home/python/python.exe），因此 python-runtime.ts 的发现逻辑一份代码通吃。
//   写 ondemand.json 作发现凭据；装成后 resetPythonRuntimeHomeCache() 让长驻 server 立刻发现。
//
// ★ 双通道复用 installer-registry：本文件只实现"装/查/卸"，UI 下载按钮 + 进度 + 模型侧
//   install_resource(python) 的一次性确认卡，都由注册表那层自动接（见 installer-registry.ts）。
import { existsSync, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  cnFirst,
  fillUrl,
  PIP_SOURCES,
  PYTHON_STANDALONE_SOURCES,
  PYTHON_STANDALONE_VERSION,
  PYTHON_STANDALONE_PY_VER,
} from '@yan-zhi/shared';
import { runCmd } from './exec-cmd.js';
import { downloadMediaBinary } from './media-fetch.js';
import { pythonRuntimeHomeBase, pythonExeUnder, resetPythonRuntimeHomeCache } from '@yan-zhi/core';
import { createLogger } from './logger.js';

const logger = createLogger('python-ondemand');

/** 钉死依赖 —— 与 build-python-runtime.mjs 的 DEPS 对齐，并补构建机验证过的 opencv。 */
export const PYTHON_ONDEMAND_DEPS: readonly string[] = [
  'python-docx==1.1.2',
  'python-pptx==1.0.2',
  'openpyxl==3.1.5',
  'pyyaml==6.0.2',
  'matplotlib==3.9.2',
  'pandas==2.2.2',
  'requests==2.32.3',
  'beautifulsoup4==4.12.3',
  'dnspython==2.6.1',
  'PyMuPDF==1.24.10',
  'xlrd==2.0.1',
  'edge-tts==7.0.0',
  'rapidocr-onnxruntime==1.4.4',
  // 构建机 site-packages 实测有、但不在脚本 DEPS 里；按需装必须带上，否则 CV/图像类工具首次报缺 cv2
  'opencv-python==5.0.0.93',
];

// 自检覆盖按需装要撑起的真实能力（解释器 + 这些库都能 import 才算就绪）
const SELF_CHECK_IMPORT =
  'import numpy,cv2,pandas,fitz,onnxruntime,PIL,matplotlib,openpyxl,docx,pptx,rapidocr_onnxruntime';

/** 当前平台/架构 → python-build-standalone install_only 归档文件名（与打包脚本同表）。 */
function pickAsset(platform: NodeJS.Platform, arch: string): string | null {
  const py = PYTHON_STANDALONE_PY_VER;
  const tag = PYTHON_STANDALONE_VERSION;
  if (platform === 'win32' && arch === 'x64') return `cpython-${py}+${tag}-x86_64-pc-windows-msvc-shared-install_only.tar.gz`;
  if (platform === 'win32' && arch === 'arm64') return `cpython-${py}+${tag}-aarch64-pc-windows-msvc-shared-install_only.tar.gz`;
  if (platform === 'darwin' && arch === 'x64') return `cpython-${py}+${tag}-x86_64-apple-darwin-install_only.tar.gz`;
  if (platform === 'darwin' && arch === 'arm64') return `cpython-${py}+${tag}-aarch64-apple-darwin-install_only.tar.gz`;
  if (platform === 'linux' && arch === 'x64') return `cpython-${py}+${tag}-x86_64-unknown-linux-gnu-install_only.tar.gz`;
  if (platform === 'linux' && arch === 'arm64') return `cpython-${py}+${tag}-aarch64-unknown-linux-gnu-install_only.tar.gz`;
  return null;
}

/** 规格指纹（解释器版本 + 平台 + 依赖清单）—— 依赖升级则戳变、触发重装；不变则命中跳过。 */
export function pythonOnDemandStamp(): string {
  const sig = [
    `${PYTHON_STANDALONE_PY_VER}+${PYTHON_STANDALONE_VERSION}`,
    process.platform,
    process.arch,
    [...PYTHON_ONDEMAND_DEPS].sort().join(','),
  ].join('|');
  return createHash('sha256').update(sig).digest('hex').slice(0, 16);
}

function markerPath(): string {
  return path.join(pythonRuntimeHomeBase(), 'ondemand.json');
}
function installedHome(): string {
  return path.join(pythonRuntimeHomeBase(), pythonOnDemandStamp());
}

/** 按需那份是否已就绪（快速：戳目录里有解释器即可，重活只在装时做过自检）。 */
export async function isPythonInstalledOnDemand(): Promise<boolean> {
  try {
    return existsSync(pythonExeUnder(installedHome()));
  } catch {
    return false;
  }
}

async function writeMarker(home: string): Promise<void> {
  await fsp.mkdir(path.dirname(markerPath()), { recursive: true });
  await fsp.writeFile(
    markerPath(),
    JSON.stringify({ home, stamp: pythonOnDemandStamp(), platform: process.platform, arch: process.arch, at: new Date().toISOString() }, null, 2),
    'utf8',
  );
}

/** 按镜像顺序下载解释器归档（带重试），返回 Buffer。全失败抛错（列出每源原因）。 */
async function downloadInterpreter(urls: string[], onProgress?: (m: string) => void): Promise<Buffer> {
  const tried: string[] = [];
  for (const u of urls) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const buf = await downloadMediaBinary(u, 900000);
        if (buf && buf.length > 1024 * 256) return buf; // <256KB 不可能是解释器 tar.gz，视为失败
        tried.push(`${u} → 内容过小(${buf?.length ?? 0}B)`);
        break;
      } catch (e) {
        tried.push(`${u} → ${(e as Error)?.message || '超时'}`);
        if (attempt < 3) onProgress?.(`下载中断，重试 ${attempt}/2…`);
      }
    }
  }
  throw new Error(`所有解释器下载源均失败：\n  ${tried.join('\n  ')}`);
}

/** pip 安装依赖：按 清华→阿里→官方 顺序，任一镜像整批成功即停。 */
async function pipInstallDeps(exe: string, onProgress?: (m: string) => void): Promise<{ ok: boolean; tail: string }> {
  const indexes = cnFirst(PIP_SOURCES).map((s) => s.url).filter(Boolean);
  let lastTail = '';
  for (const index of indexes) {
    onProgress?.(`pip 安装依赖（${index.replace(/^https:\/\//, '').replace(/\/simple\/?$/, '')}）…`);
    // 先升级 pip 自身（老 pip 对新 wheel/元数据处理差）
    await runCmd(exe, ['-m', 'pip', 'install', '--upgrade', 'pip', '-i', index], { timeoutMs: 300000, maxBuffer: 16 * 1024 * 1024 });
    const r = await runCmd(exe, ['-m', 'pip', 'install', '-i', index, ...PYTHON_ONDEMAND_DEPS], {
      timeoutMs: 15 * 60 * 1000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PIP_DISABLE_PIP_VERSION_CHECK: '1' },
    });
    if (r.ok) return { ok: true, tail: '' };
    lastTail = String(r.stderr || r.stdout || r.error || '').slice(-400);
    onProgress?.(`镜像失败，换下一个源重试…`);
  }
  return { ok: false, tail: lastTail };
}

/** 解释器 + 依赖 import 自检（全过才算就绪）。 */
async function selfCheck(exe: string): Promise<boolean> {
  const r = await runCmd(exe, ['-c', SELF_CHECK_IMPORT], {
    timeoutMs: 120000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
  return !!r.ok;
}

export interface PythonInstallOutcome {
  ok: boolean;
  error?: string;
  /** 解释器绝对路径 */
  path?: string;
  /** home 目录（含 python/） */
  home?: string;
}

/**
 * 执行按需装。幂等：已就绪直接返回。任何一步失败都清理半成品并返回错误（App 不受影响，
 * 只是 Python 能力继续"未就绪"→ 走系统 Python 回退，绝不崩）。
 */
export async function installPythonOnDemand(onProgress?: (msg: string) => void): Promise<PythonInstallOutcome> {
  const home = installedHome();
  const exe = pythonExeUnder(home);
  if (existsSync(exe)) {
    await writeMarker(home).catch(() => {});
    resetPythonRuntimeHomeCache();
    return { ok: true, path: exe, home };
  }

  const asset = pickAsset(process.platform, process.arch);
  if (!asset) return { ok: false, error: `当前平台（${process.platform}/${process.arch}）无 python-build-standalone 下载配方` };

  // 文件名里的 `+` 必须编码为 %2B：部分静态服务器（含 npmmirror）会把 + 当空格 → 404
  const urls = cnFirst(PYTHON_STANDALONE_SOURCES).map((s) =>
    fillUrl(s.url, { file: asset.replace(/\+/g, '%2B') }),
  );

  const work = path.join(os.tmpdir(), `yz-py-${pythonOnDemandStamp()}-${Date.now()}`);
  try {
    await fsp.mkdir(work, { recursive: true });
    onProgress?.('下载 Python 解释器（国内镜像优先）…');
    const buf = await downloadInterpreter(urls, onProgress);
    const archivePath = path.join(work, asset); // 落盘用原始名（带 +），tar 读本地文件不受 URL 编码影响
    await fsp.writeFile(archivePath, buf);

    onProgress?.('解压解释器…');
    const extractDir = path.join(work, 'x');
    await fsp.mkdir(extractDir, { recursive: true });
    // ★ 切 cwd + 只用归档基名（不用绝对路径 / -C 到带冒号路径）：GNU tar 会把 `C:\...` 误判为 host:path。
    const ex = await runCmd(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xzf', asset], {
      cwd: extractDir,
      timeoutMs: 600000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (!ex.ok) throw new Error(`解压失败：${String(ex.stderr || ex.stdout || ex.error || '').slice(-300)}`);

    // install_only 解出的是 <extractDir>/python/ —— 直接搬进 home/python
    const inner = existsSync(path.join(extractDir, 'python'))
      ? path.join(extractDir, 'python')
      : extractDir;
    await fsp.mkdir(home, { recursive: true });
    const dstPython = path.join(home, 'python');
    try {
      await fsp.rename(inner, dstPython);
    } catch {
      await fsp.cp(inner, dstPython, { recursive: true });
    }
    if (!existsSync(exe)) throw new Error('解压后未找到 python 解释器');

    onProgress?.('安装 Python 依赖（清华/阿里源，约数分钟）…');
    const pip = await pipInstallDeps(exe, onProgress);
    if (!pip.ok) throw new Error(`依赖安装失败：${pip.tail || 'pip 返回非零'}`);

    onProgress?.('自检 import（numpy/cv2/onnxruntime/…）…');
    if (!(await selfCheck(exe))) throw new Error('自检未通过：核心库 import 失败，判定为未就绪');

    await writeMarker(home);
    resetPythonRuntimeHomeCache();
    logger.info(`[python-ondemand] 按需装完成 home=${home}`);
    return { ok: true, path: exe, home };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn(`[python-ondemand] 按需装失败：${msg}`);
    // 清理半成品（可安全删除；失败无碍）
    try { await fsp.rm(home, { recursive: true, force: true }); } catch { /* ignore */ }
    return { ok: false, error: msg };
  } finally {
    try { await fsp.rm(work, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** 卸载按需装的那份（删除 home 目录 + marker，并清缓存）。 */
export async function uninstallPythonOnDemand(): Promise<{ ok: boolean; error?: string }> {
  try {
    await fsp.rm(installedHome(), { recursive: true, force: true });
    await fsp.rm(markerPath(), { force: true });
    resetPythonRuntimeHomeCache();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
