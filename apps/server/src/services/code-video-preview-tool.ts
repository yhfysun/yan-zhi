import fs from 'node:fs';
import path from 'node:path';
import { getToolRegistry, type BuiltInTool, type ToolContext } from '@yan-zhi/core';
import { codeVideoDuration, validateCodeVideoProject } from '@yan-zhi/shared';
import { renderCodeVideoPreview, resolveCodeVideoPreviewMoment } from './code-video-renderer.js';

export const CODE_VIDEO_PREVIEW_TOOL_NAME = 'code_video_preview';

function result(data: unknown, isError = false) {
  return {
    content: [{
      type: 'text' as const,
      text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
    }],
    ...(isError ? { isError: true as const } : {}),
  };
}

export function registerCodeVideoPreviewTool(): string[] {
  const registry = getToolRegistry();
  if (registry.has(CODE_VIDEO_PREVIEW_TOOL_NAME)) registry.unregister(CODE_VIDEO_PREVIEW_TOOL_NAME);
  const tool: BuiltInTool = {
    name: CODE_VIDEO_PREVIEW_TOOL_NAME,
    description:
      '代码动画单帧预览：按 projectJson、projectDir 和全局时间 at 秒，只渲染该时刻的一张 PNG。'
      + '改主题色、文字或镜头后可先看一帧，无需整片重渲；与 code_video_render 共用场景契约。',
    inputSchema: {
      type: 'object',
      properties: {
        projectJson: { type: 'string', description: '完整 project.json 内容' },
        projectDir: { type: 'string', description: '场景文件所在目录' },
        at: { type: 'number', description: '全片时间点，单位秒，例如 2.5' },
        outDir: { type: 'string', description: '可选 PNG 输出目录' },
      },
      required: ['projectJson', 'projectDir', 'at'],
    },
    execute: async (args, ctx?: ToolContext) => {
      const root = String(ctx?.workspaceDir || process.cwd());
      const raw = String(args.projectJson || '').trim();
      if (!raw) return result('projectJson 不能为空', true);
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch (e: any) {
        return result(`projectJson 解析失败：${e?.message || e}`, true);
      }
      const checked = validateCodeVideoProject(parsed);
      if (!checked.ok || !checked.project) return result(`project.json 校验失败：${checked.errors.join('；')}`, true);
      const project = checked.project;
      const projectDirRaw = String(args.projectDir || '').trim();
      if (!projectDirRaw) return result('projectDir 不能为空', true);
      const projectDir = path.isAbsolute(projectDirRaw) ? projectDirRaw : path.resolve(root, projectDirRaw);
      const at = Number(args.at);
      let moment;
      try {
        moment = resolveCodeVideoPreviewMoment(project, at);
      } catch (e: any) {
        return result(String(e?.message || e), true);
      }
      const targetFile = path.resolve(projectDir, moment.scene.file);
      if (!fs.existsSync(targetFile)) return result(`目标场景文件不存在：${targetFile}`, true);
      const outDirRaw = String(args.outDir || '').trim();
      const outDir = outDirRaw
        ? (path.isAbsolute(outDirRaw) ? outDirRaw : path.resolve(ctx?.artifactDirs?.intermediate || root, outDirRaw))
        : (ctx?.artifactDirs?.intermediate || projectDir);
      const outFile = path.join(outDir, `code-video-preview-${Date.now()}.png`);
      const rendered = await renderCodeVideoPreview({ project, projectDir, atSec: at, outFile });
      if (!rendered.ok) return result({ error: rendered.errors.join('；'), chrome: rendered.chrome }, true);
      return result({
        outFile: rendered.outFile,
        globalTimeSec: rendered.moment?.globalTimeSec,
        sceneId: rendered.moment?.scene.id,
        sceneTimeSec: rendered.moment?.sceneTimeSec,
        durationSec: codeVideoDuration(project),
        message: '单帧预览已生成；确认构图、配色和文字后再决定是否整片渲染。',
      });
    },
  };
  registry.register(tool);
  return [CODE_VIDEO_PREVIEW_TOOL_NAME];
}
