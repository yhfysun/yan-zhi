import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  findPython,
  getPythonScript,
  runPythonScript,
} from '@yan-zhi/core';
import type {
  DramaImageDerivation,
  DramaImageDerivedFile,
  DramaImageDerivedRole,
  DramaImageOperation,
  DramaImageProcessModel,
} from '@yan-zhi/shared';
import { resolveArtifactDirFor } from '../host-bridge.js';
import {
  MATTE_MODELS,
  matteModelDir,
  resolveMatteRuntime,
} from './clip-matte-runtime.js';
import { lookupOnPath, runCmd } from './exec-cmd.js';
import { extractLastJsonObject, isRecord } from './json-payload.js';

function safeSegment(value: string): string {
  return String(value || 'unknown').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'unknown';
}

export function listDramaImageModels(): DramaImageProcessModel[] {
  const dir = matteModelDir();
  return Object.values(MATTE_MODELS).map((spec) => ({
    id: spec.id,
    label: spec.label,
    installed: fs.existsSync(path.join(dir, spec.fileHint)),
    ...(spec.note ? { note: spec.note } : {}),
    license: spec.license,
  }));
}

export interface ProcessDramaImageInput {
  userId?: string | null;
  shotId?: string;
  sourceFile: string;
  sourceReferenceId?: string;
  operation: DramaImageOperation;
  modelId?: string;
  region?: { x: number; y: number; width: number; height: number };
  rightsConfirmed?: boolean;
}

async function resolveImagePython(): Promise<string> {
  const candidates: string[] = [];
  const push = (value: unknown) => {
    const text = String(value || '').trim();
    if (text && !candidates.includes(text)) candidates.push(text);
  };
  push(process.env.YZ_CLIP_PYTHON);
  push(process.env.YZ_PYTHON);
  try { push(await findPython()); } catch {}
  for (const cmd of ['python', 'python3', 'py']) push(await lookupOnPath(cmd));
  if (!candidates.length) {
    throw new Error('未找到 Python 解释器。请安装 Python 3，或设置 YZ_CLIP_PYTHON。');
  }
  let lastError = '';
  for (const python of candidates) {
    const probe = await runCmd(python, ['-c', 'import cv2, numpy; print(cv2.__version__)'], {
      timeoutMs: 20000,
      maxBuffer: 1024 * 1024,
    });
    if (probe.ok) return python;
    lastError = String(probe.stderr || probe.error || '').trim().slice(-300);
  }
  throw new Error(
    '找到 Python 解释器，但缺少图片处理依赖 opencv-python / numpy'
    + `${lastError ? `（${lastError}）` : ''}。请执行 pip install opencv-python numpy，`
    + '或用 YZ_CLIP_PYTHON 指定带依赖的解释器。',
  );
}

export async function processDramaImage(input: ProcessDramaImageInput): Promise<DramaImageDerivation> {
  const sourceFile = String(input.sourceFile || '').trim();
  if (!sourceFile || !path.isAbsolute(sourceFile) || !fs.existsSync(sourceFile) || !fs.statSync(sourceFile).isFile()) {
    throw new Error('源图片不存在，需传入本机绝对路径。');
  }
  if (input.operation === 'erase-region' && !input.rightsConfirmed) {
    throw new Error('局部修复需要先确认你拥有处理该素材的权利。');
  }
  const script = getPythonScript('drama_image_ops/image_ops.py');
  if (!script) throw new Error('缺少图片处理脚本 drama_image_ops/image_ops.py');

  const derivationId = `imgd-${randomBytes(6).toString('hex')}`;
  const root = resolveArtifactDirFor({ category: 'intermediate' }).dir;
  const outDir = path.join(
    root,
    'drama-image-derivations',
    safeSegment(String(input.userId || 'guest')),
    derivationId,
  );
  fs.mkdirSync(outDir, { recursive: true });

  let python = '';
  let modelKey: string | undefined;
  const args = [
    '--op', input.operation,
    '--input', sourceFile,
    '--out-dir', outDir,
  ];
  const parameters: Record<string, unknown> = {};

  if (input.operation === 'erase-region') {
    python = await resolveImagePython();
    const region = input.region || { x: 0.35, y: 0.35, width: 0.3, height: 0.3 };
    const clamped = {
      x: Math.max(0, Math.min(1, Number(region.x) || 0)),
      y: Math.max(0, Math.min(1, Number(region.y) || 0)),
      width: Math.max(0.01, Math.min(1, Number(region.width) || 0.3)),
      height: Math.max(0.01, Math.min(1, Number(region.height) || 0.3)),
    };
    args.push('--region', `${clamped.x},${clamped.y},${clamped.width},${clamped.height}`);
    parameters.region = clamped;
    modelKey = 'opencv-inpaint';
  } else {
    const runtime = await resolveMatteRuntime(input.modelId ? { model: input.modelId } : undefined);
    if (!runtime.ok || !runtime.modelPath || !runtime.preset) {
      throw new Error(runtime.error || runtime.guidance.join('\n') || '抠像模型尚未就绪');
    }
    python = runtime.python;
    modelKey = runtime.modelId;
    args.push(
      '--model', runtime.modelPath,
      '--input-size', String(runtime.preset.inputSize),
      '--mean', runtime.preset.mean.join(','),
      '--std', runtime.preset.std.join(','),
      '--channel-order', runtime.preset.channelOrder,
    );
    parameters.modelId = runtime.modelId;
  }

  const run = await runPythonScript(script, args, { pythonPath: python, timeout: 180000 });
  const payload = extractLastJsonObject(`${run.stdout}\n${run.stderr}`);
  if (run.exitCode !== 0 || !payload || payload.ok === false || !Array.isArray(payload.outputs)) {
    const error = isRecord(payload) ? String(payload.error || '') : '';
    throw new Error(error || run.stderr.trim() || `图片处理失败（退出码 ${run.exitCode}）`);
  }
  const roleLabel: Record<DramaImageDerivedRole, string> = {
    foreground: '透明前景',
    background: '背景层',
    mask: '蒙版',
    cleaned: '局部修复图',
  };
  const derivedFiles: DramaImageDerivedFile[] = payload.outputs
    .map((item) => {
      if (!isRecord(item)) return null;
      const role = String(item.role || '') as DramaImageDerivedRole;
      const file = String(item.file || '');
      if (!['foreground', 'background', 'mask', 'cleaned'].includes(role) || !file || !fs.existsSync(file)) return null;
      return {
        id: `${derivationId}-${role}`,
        role,
        label: String(item.label || roleLabel[role]),
        file,
        mimeType: 'image/png' as const,
      };
    })
    .filter((item): item is DramaImageDerivedFile => !!item);
  if (!derivedFiles.length) throw new Error('图片处理完成，但没有产出可读取的图片。');
  return {
    id: derivationId,
    ...(input.shotId ? { shotId: input.shotId } : {}),
    sourceFile,
    ...(input.sourceReferenceId ? { sourceReferenceId: input.sourceReferenceId } : {}),
    operation: input.operation,
    provider: 'local-model',
    ...(modelKey ? { modelKey } : {}),
    parameters,
    derivedFiles,
    ...(input.rightsConfirmed ? { rightsConfirmedAt: Date.now() } : {}),
    createdAt: Date.now(),
  };
}
