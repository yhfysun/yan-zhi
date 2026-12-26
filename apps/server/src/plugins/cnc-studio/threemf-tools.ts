import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  resolveToolPath,
  type BuiltInTool,
  type McpCallResult,
  type ToolContext,
} from '@yan-zhi/core';
import {
  THREEMF_MAX_ARCHIVE_BYTES,
  inspectThreeMf,
  inspectThreeMfHoles,
  parseThreeMf,
  repairThreeMfMesh,
  resizeThreeMfHoles,
  writeThreeMf,
  type HoleInspectOptions,
  type ThreeMfAxis,
} from './threemf.js';

function ok(payload: Record<string, unknown>): McpCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    isError: false,
  };
}

function fail(message: string): McpCallResult {
  return {
    content: [{ type: 'text', text: `3MF 操作失败：${message}` }],
    isError: true,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertLocalDesktop(ctx?: ToolContext): void {
  if (ctx?.executionProfile === 'hosted_network') {
    throw new Error('3MF 网格处理只在桌面端或本机后端可用，托管网络版不读取用户本地模型');
  }
}

function resolveInputPath(args: Record<string, unknown>, ctx?: ToolContext): string {
  const raw = typeof args.path === 'string' ? args.path.trim() : '';
  if (!raw) throw new Error('path 必填');
  const resolved = path.resolve(resolveToolPath(raw, ctx?.workspaceDir));
  if (path.extname(resolved).toLowerCase() !== '.3mf') {
    throw new Error('path 必须指向 .3mf 文件');
  }
  return resolved;
}

async function readInputBuffer(inputPath: string): Promise<Buffer> {
  let stat;
  try {
    stat = await fsp.stat(inputPath);
  } catch {
    throw new Error(`找不到输入文件：${inputPath}`);
  }
  if (!stat.isFile()) throw new Error(`输入路径不是文件：${inputPath}`);
  if (stat.size > THREEMF_MAX_ARCHIVE_BYTES) {
    throw new Error(`3MF 文件超过 ${Math.round(THREEMF_MAX_ARCHIVE_BYTES / 1024 / 1024)}MB 上限`);
  }
  return fsp.readFile(inputPath);
}

function resolveOutputPath(
  args: Record<string, unknown>,
  inputPath: string,
  ctx: ToolContext | undefined,
  suffix: string,
): string {
  const raw = typeof args.outputPath === 'string' ? args.outputPath.trim() : '';
  if (raw) {
    const resolved = path.resolve(resolveToolPath(raw, ctx?.workspaceDir));
    if (path.extname(resolved).toLowerCase() !== '.3mf') {
      throw new Error('outputPath 必须指向 .3mf 文件');
    }
    return resolved;
  }
  const directory = ctx?.artifactDirs?.intermediate || path.dirname(inputPath);
  const stem = path.basename(inputPath, path.extname(inputPath));
  return path.join(directory, `${stem}${suffix}.3mf`);
}

async function writeDerivedFile(inputPath: string, outputPath: string, buffer: Buffer): Promise<void> {
  if (path.resolve(inputPath) === path.resolve(outputPath)) {
    throw new Error('输出路径不能覆盖输入 3MF；该能力只生成派生副本');
  }
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  const temporary = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.${process.pid}.${Date.now()}.tmp`,
  );
  try {
    await fsp.writeFile(temporary, buffer);
    await fsp.rename(temporary, outputPath);
  } catch (error) {
    await fsp.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function readHoleOptions(args: Record<string, unknown>): HoleInspectOptions {
  const axis = args.axis === undefined ? undefined : Number(args.axis) as ThreeMfAxis;
  const planes = args.planes === undefined ? undefined : Number(args.planes);
  const minDiameterMm = args.minDiameterMm === undefined ? undefined : Number(args.minDiameterMm);
  const minConfidence = args.minConfidence === undefined ? undefined : Number(args.minConfidence);
  return {
    meshIndex: args.meshIndex === undefined ? undefined : Number(args.meshIndex),
    axis,
    planes,
    minDiameterMm,
    minConfidence,
  };
}

function meshIndexFromArgs(args: Record<string, unknown>): number {
  const value = args.meshIndex === undefined ? 0 : Number(args.meshIndex);
  if (!Number.isInteger(value) || value < 0) throw new Error('meshIndex 必须是非负整数');
  return value;
}

export const threemfInspectTool: BuiltInTool = {
  name: 'threemf_inspect',
  description:
    '检查一个 .3mf 文件的网格对象：顶点/三角面、毫米包围盒、表面积、体积、闭合/流形/绕序诊断，并可检测沿 X/Y/Z 轴的圆柱孔。'
    + '只读取工作目录或用户显式给出的本地 .3mf，不修改文件，不进行真实切片；对象统计按网格本地坐标计算，不叠加 3MF component/build 变换。托管网络版禁用。',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '输入 .3mf 路径；相对路径基于当前会话工作目录' },
      meshIndex: { type: 'integer', minimum: 0, description: '要检测孔的对象索引，默认 0' },
      axis: { type: 'integer', enum: [0, 1, 2], description: '孔轴向：0=X，1=Y，2=Z；默认 0' },
      planes: { type: 'integer', minimum: 3, maximum: 80, description: '截面数量，默认 20' },
      minDiameterMm: { type: 'number', minimum: 0, description: '最小候选孔径（毫米），默认 0.5' },
      minConfidence: { type: 'number', minimum: 0, maximum: 1, description: '最小检测置信度，默认 0.7' },
    },
    required: ['path'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    try {
      assertLocalDesktop(ctx);
      const inputPath = resolveInputPath(args, ctx);
      const document = parseThreeMf(await readInputBuffer(inputPath));
      const inspection = inspectThreeMf(document);
      const meshIndex = meshIndexFromArgs(args);
      const holeInspection = document.meshes[meshIndex]
        ? inspectThreeMfHoles(document, { ...readHoleOptions(args), meshIndex })
        : null;
      return ok({ path: inputPath, inspection, holeInspection });
    } catch (error) {
      return fail(errorMessage(error));
    }
  },
};

export const threemfRepairTool: BuiltInTool = {
  name: 'threemf_repair',
  description:
    '清理一个 .3mf 对象中的重复顶点、零面积/退化三角面和未引用顶点，并写入新的派生 .3mf 副本。'
    + '保留未编辑对象、组件变换、切片器元数据和存活三角面的材质属性；不声称修复法线、壁厚、悬垂或可打印性。不会覆盖输入文件。',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '输入 .3mf 路径' },
      meshIndex: { type: 'integer', minimum: 0, description: '要修复的对象索引，默认 0' },
      outputPath: { type: 'string', description: '可选输出 .3mf 路径；省略时写到会话中间产物目录' },
    },
    required: ['path'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    try {
      assertLocalDesktop(ctx);
      const inputPath = resolveInputPath(args, ctx);
      const document = parseThreeMf(await readInputBuffer(inputPath));
      const meshIndex = meshIndexFromArgs(args);
      const repaired = repairThreeMfMesh(document, meshIndex);
      const meshes = document.meshes.map((mesh, index) => index === meshIndex ? repaired.mesh : mesh);
      const outputPath = resolveOutputPath(args, inputPath, ctx, '.repaired');
      await writeDerivedFile(inputPath, outputPath, writeThreeMf(document, meshes));
      return ok({ inputPath, outputPath, meshIndex, report: repaired.report });
    } catch (error) {
      return fail(errorMessage(error));
    }
  },
};

export const threemfResizeHolesTool: BuiltInTool = {
  name: 'threemf_resize_holes',
  description:
    '按 threemf_inspect 找到的 holeId 调整一个 .3mf 对象中的圆柱孔直径，并写入新的派生 .3mf 副本。'
    + '必须沿用同一 meshIndex/axis/planes/minDiameterMm/minConfidence，holeId 才会对应当前检测结果。'
    + '该操作只径向移动孔壁顶点，不代替切片器验证，也不保证扩大后不会穿壁或与邻近结构碰撞；不会覆盖输入文件。',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '输入 .3mf 路径' },
      holeIds: {
        type: 'array',
        minItems: 1,
        items: { type: 'integer', minimum: 0 },
        description: '要调整的 holeId 列表',
      },
      targetDiameterMm: { type: 'number', exclusiveMinimum: 0, description: '目标孔径（毫米）' },
      meshIndex: { type: 'integer', minimum: 0, description: '对象索引，默认 0' },
      axis: { type: 'integer', enum: [0, 1, 2], description: '与检查时相同的孔轴向' },
      planes: { type: 'integer', minimum: 3, maximum: 80, description: '与检查时相同的截面数量' },
      minDiameterMm: { type: 'number', minimum: 0, description: '与检查时相同的最小候选孔径' },
      minConfidence: { type: 'number', minimum: 0, maximum: 1, description: '与检查时相同的最小置信度' },
      outputPath: { type: 'string', description: '可选输出 .3mf 路径；省略时写到会话中间产物目录' },
    },
    required: ['path', 'holeIds', 'targetDiameterMm'],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    try {
      assertLocalDesktop(ctx);
      const inputPath = resolveInputPath(args, ctx);
      const document = parseThreeMf(await readInputBuffer(inputPath));
      const meshIndex = meshIndexFromArgs(args);
      const holeIds = Array.isArray(args.holeIds) ? args.holeIds.map(Number) : [];
      const targetDiameterMm = Number(args.targetDiameterMm);
      const resized = resizeThreeMfHoles(
        document,
        meshIndex,
        holeIds,
        targetDiameterMm,
        readHoleOptions(args),
      );
      const outputPath = resolveOutputPath(args, inputPath, ctx, `.holes-${targetDiameterMm}mm`);
      await writeDerivedFile(inputPath, outputPath, writeThreeMf(document, resized.meshes));
      return ok({
        inputPath,
        outputPath,
        meshIndex,
        inspection: resized.result.inspection,
        changes: resized.result.changes,
        repairs: resized.result.repairs,
      });
    } catch (error) {
      return fail(errorMessage(error));
    }
  },
};

export const THREEMF_TOOLS: readonly BuiltInTool[] = [
  threemfInspectTool,
  threemfRepairTool,
  threemfResizeHolesTool,
];
