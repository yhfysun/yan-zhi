import path from 'node:path';
import {
  resolveToolPath,
  type BuiltInTool,
  type McpCallResult,
  type ToolContext,
} from '@yan-zhi/core';
import {
  desktopAppAdapterService,
  type BlenderRenderEngine,
  type DesktopAppAdapterService,
  type InkscapeExportFormat,
} from './service.js';

function ok(payload: Record<string, unknown>): McpCallResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    isError: false,
  };
}

function fail(prefix: string, error: unknown): McpCallResult {
  return {
    content: [{ type: 'text', text: `${prefix}失败：${error instanceof Error ? error.message : String(error)}` }],
    isError: true,
  };
}

function assertLocal(ctx?: ToolContext): void {
  if (ctx?.executionProfile === 'hosted_network') {
    throw new Error('桌面专业软件适配器只在桌面端或本机后端可用，托管网络版不执行');
  }
}

function resolveInput(args: Record<string, unknown>, ctx?: ToolContext): string {
  const raw = typeof args.path === 'string' ? args.path.trim() : '';
  if (!raw) throw new Error('path 必填');
  return path.resolve(resolveToolPath(raw, ctx?.workspaceDir));
}

function resolveOutput(
  args: Record<string, unknown>,
  ctx: ToolContext | undefined,
  fallback: (inputPath: string) => string,
  inputPath: string,
): string {
  const raw = typeof args.outputPath === 'string' ? args.outputPath.trim() : '';
  return raw
    ? path.resolve(resolveToolPath(raw, ctx?.workspaceDir))
    : fallback(inputPath);
}

function stemOf(filePath: string): string {
  return path.basename(filePath, path.extname(filePath));
}

export function buildDesktopAppAdapterTools(
  service: DesktopAppAdapterService = desktopAppAdapterService,
): BuiltInTool[] {
  return [
    {
      name: 'desktop_app_adapter_status',
      description:
        '探测本机是否安装可用的 Inkscape 与 Blender，并返回真实可执行路径、来源、版本或安装提示。'
        + '仅检查本机，不自动安装任何软件；托管网络版禁用。',
      inputSchema: {
        type: 'object',
        properties: {
          refresh: { type: 'boolean', description: 'true=忽略成功缓存重新探测，默认 false' },
        },
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          return ok(await service.status(args.refresh === true) as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('桌面软件探测', error);
        }
      },
    },
    {
      name: 'inkscape_inspect',
      description:
        '调用真实 Inkscape 的 --query-all 查询 SVG/SVGZ 对象及其页面坐标、宽高（px）。'
        + '只读，不修改输入；Inkscape 未安装时明确返回安装提示。托管网络版禁用。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输入 .svg/.svgz；相对路径基于会话工作目录' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          const inputPath = resolveInput(args, ctx);
          return ok(await service.inspectInkscape(inputPath, ctx?.signal) as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('Inkscape 查询', error);
        }
      },
    },
    {
      name: 'inkscape_export',
      description:
        '调用真实 Inkscape 把 SVG/SVGZ 无头导出为 PNG、PDF、EPS、PS 或 SVG，并验证非空结果后原子落盘。'
        + 'PNG 可指定页面/绘图区、DPI、宽高和背景透明度；默认不覆盖已有输出或输入文件。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输入 .svg/.svgz' },
          outputPath: { type: 'string', description: '可选输出路径；省略时写到会话中间产物目录' },
          format: { type: 'string', enum: ['png', 'pdf', 'eps', 'ps', 'svg'] },
          overwrite: { type: 'boolean', description: '是否允许覆盖已有输出文件，默认 false' },
          area: { type: 'string', enum: ['page', 'drawing'], description: 'PNG 导出页面范围，默认 page' },
          dpi: { type: 'number', minimum: 12, maximum: 2400, description: 'PNG 导出 DPI' },
          width: { type: 'integer', minimum: 1, maximum: 32768, description: 'PNG 目标宽度（px）' },
          height: { type: 'integer', minimum: 1, maximum: 32768, description: 'PNG 目标高度（px）' },
          backgroundOpacity: { type: 'number', minimum: 0, maximum: 1, description: 'PNG 背景透明度 0–1' },
        },
        required: ['path', 'format'],
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          const inputPath = resolveInput(args, ctx);
          const format = String(args.format || '').toLowerCase() as InkscapeExportFormat;
          const outputPath = resolveOutput(
            args,
            ctx,
            (input) => path.join(ctx?.artifactDirs?.intermediate || path.dirname(input), `${stemOf(input)}.${format}`),
            inputPath,
          );
          const result = await service.exportInkscape(inputPath, outputPath, {
            format,
            overwrite: args.overwrite === true,
            area: args.area === 'drawing' ? 'drawing' : 'page',
            dpi: args.dpi as number | undefined,
            width: args.width as number | undefined,
            height: args.height as number | undefined,
            backgroundOpacity: args.backgroundOpacity as number | undefined,
            signal: ctx?.signal,
          });
          return ok(result as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('Inkscape 导出', error);
        }
      },
    },
    {
      name: 'blender_inspect',
      description:
        '调用真实 Blender 无头打开 .blend，返回真实场景、对象、网格顶点/面、材质、修改器、相机、帧范围、外部文件引用等只读摘要。'
        + '不会把文件是否存在说成场景可用；Blender 未安装时返回真实原因。托管网络版禁用。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输入 .blend；相对路径基于会话工作目录' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          const inputPath = resolveInput(args, ctx);
          return ok(await service.inspectBlender(inputPath, ctx?.signal) as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('Blender 场景检查', error);
        }
      },
    },
    {
      name: 'blender_render',
      description:
        '调用真实 Blender 无头渲染 .blend 的一个静帧 PNG，可指定 auto/eevee/workbench/cycles、分辨率、采样、帧、相机和透明背景。'
        + '只在真实渲染文件生成且非空后返回成功；默认不覆盖已有输出。大场景应设置合理超时。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输入 .blend' },
          outputPath: { type: 'string', description: '可选输出 .png；省略时写到会话中间产物目录' },
          overwrite: { type: 'boolean', description: '是否允许覆盖已有输出文件，默认 false' },
          engine: { type: 'string', enum: ['auto', 'eevee', 'workbench', 'cycles'], description: '渲染引擎，默认 auto 保留工程设置' },
          width: { type: 'integer', minimum: 16, maximum: 16384 },
          height: { type: 'integer', minimum: 16, maximum: 16384 },
          samples: { type: 'integer', minimum: 1, maximum: 4096 },
          frame: { type: 'integer', minimum: -100000, maximum: 100000 },
          camera: { type: 'string', description: '可选相机对象名称' },
          transparent: { type: 'boolean', description: '是否启用透明胶片背景' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          const inputPath = resolveInput(args, ctx);
          const outputPath = resolveOutput(
            args,
            ctx,
            (input) => path.join(ctx?.artifactDirs?.intermediate || path.dirname(input), `${stemOf(input)}.render.png`),
            inputPath,
          );
          const result = await service.renderBlender(inputPath, outputPath, {
            overwrite: args.overwrite === true,
            engine: args.engine as BlenderRenderEngine | undefined,
            width: args.width as number | undefined,
            height: args.height as number | undefined,
            samples: args.samples as number | undefined,
            frame: args.frame as number | undefined,
            camera: args.camera === undefined ? undefined : String(args.camera),
            transparent: args.transparent === true,
            signal: ctx?.signal,
          });
          return ok(result as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('Blender 渲染', error);
        }
      },
    },
    {
      name: 'blender_export_glb',
      description:
        '调用真实 Blender 的 glTF/GLB 导出器把 .blend 导出为二进制 .glb，可选择只导出文件内当前选中对象。'
        + '只有导出文件真实生成且非空才返回成功；默认不覆盖已有输出。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输入 .blend' },
          outputPath: { type: 'string', description: '可选输出 .glb；省略时写到会话中间产物目录' },
          overwrite: { type: 'boolean', description: '是否允许覆盖已有输出文件，默认 false' },
          selectionOnly: { type: 'boolean', description: '是否只导出工程中当前选中的对象' },
        },
        required: ['path'],
        additionalProperties: false,
      },
      async execute(args, ctx) {
        try {
          assertLocal(ctx);
          const inputPath = resolveInput(args, ctx);
          const outputPath = resolveOutput(
            args,
            ctx,
            (input) => path.join(ctx?.artifactDirs?.intermediate || path.dirname(input), `${stemOf(input)}.glb`),
            inputPath,
          );
          const result = await service.exportBlenderGlb(inputPath, outputPath, {
            overwrite: args.overwrite === true,
            selectionOnly: args.selectionOnly === true,
            signal: ctx?.signal,
          });
          return ok(result as unknown as Record<string, unknown>);
        } catch (error) {
          return fail('Blender GLB 导出', error);
        }
      },
    },
  ];
}

export const DESKTOP_APP_ADAPTER_TOOL_NAMES = [
  'desktop_app_adapter_status',
  'inkscape_inspect',
  'inkscape_export',
  'blender_inspect',
  'blender_render',
  'blender_export_glb',
] as const;
