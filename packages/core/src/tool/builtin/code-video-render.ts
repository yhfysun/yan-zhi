// code_video_render 内置工具 —— 代码渲染视频（motlab 场景契约 + WebCodecs）。
//
// 与 api_video_generate（大模型直出）并列的第二种视频生成方式：
//   A 模式：api_video_generate —— 实拍感 / 复杂运动 / 不可代码化画面
//   B 模式：code_video_render  —— 动态排版 / 数据讲解 / 字幕图形精确可控
//
// 本工具负责：校验 project.json → 落盘场景页与项目文件 → 生成渲染计划 → executionReceipt。
// 真实渲染（Chrome + WebCodecs + ffmpeg）由 server 侧 code-video-renderer.ts 执行；
// 工具本身不引 Playwright / ffmpeg（core 保持零重依赖）。
import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { createExecutionReceipt, validateCodeVideoProject, codeVideoDuration, applySceneParts } from '@yan-zhi/shared';
import { resolveToolPath, isAbsolutePath } from './fs-walk';
import { toolError } from '../result';

export interface CodeVideoRenderPlan {
  schemaVersion: 1;
  projectFile: string;
  projectDir: string;
  outFile: string;
  durationSec: number;
  parts: string[];
  instruction: string;
}

/** 纯函数：生成渲染计划（可单测） */
export function buildCodeVideoRenderPlan(input: {
  projectDir: string;
  projectFile: string;
  outFile: string;
  durationSec: number;
  sceneIds: string[];
}): CodeVideoRenderPlan {
  return {
    schemaVersion: 1,
    projectFile: input.projectFile,
    projectDir: input.projectDir,
    outFile: input.outFile,
    durationSec: input.durationSec,
    parts: input.sceneIds.map((id, i) => `part-${String(i).padStart(3, '0')}-${id}.mp4`),
    instruction: '把此计划交给 code-video-renderer 执行：Chrome 渲染场景页 → WebCodecs 编码 → ffmpeg 拼接',
  };
}

export class CodeVideoRenderTool implements BuiltInTool {
  name = 'code_video_render';
  description =
    '代码渲染视频：按「场景即代码」的方式生成 MP4（每个场景是一个 HTML 页，暴露 renderAt(t)，'
    + '所有画面元素都是时间 t 的函数）。与 api_video_generate（大模型直出）互补：'
    + '★ 本工具适合动态排版、数据讲解、字幕/图形精确可控、产品演示；'
    + 'api_video_generate 适合实拍感、复杂运动、不可代码化的画面。小说推文请用 novel_tuiwen。'
    + '入参 projectJson 是 project.json 内容字符串（schemaVersion=1 / name / resolution 720p|1080p|1440p|4K / '
    + 'fps / scenes[{id,file,durationSec,transition}] / 可选 audio[{file,gain}]）；'
    + 'scenes[].file 是相对场景目录的 HTML 路径，页面需含 <canvas id="c"> 与 window.renderAt(t)/TOTAL/ready。'
    + '工具会校验项目、落盘项目文件与渲染计划；真实渲染由服务端引擎（本机 Chrome + WebCodecs + ffmpeg）执行。'
    + '★ 零件级改稿：可选 parts 入参 = {场景id:{占位符:新值}}，场景页把可改文字/数字写成 @@NAME@@ 占位符，'
    + '本工具只替换对应场景的占位值再渲染，改一个字不重写整段代码。'
    + '不升级 Node、不安装外部 CLI。';

  inputSchema = {
    type: 'object',
    properties: {
      projectJson: { type: 'string', description: 'project.json 的完整 JSON 内容（字符串）' },
      projectDir: { type: 'string', description: '场景页所在目录（相对工作目录或绝对）。场景 HTML 已由 Agent 写入此目录。' },
      name: { type: 'string', description: '可选，输出文件名（不含扩展名），默认取 project.name。' },
      outDir: { type: 'string', description: '可选，成片输出目录，默认会话的 deliverables 目录。' },
      parts: {
        type: 'object',
        description: '可选，零件级改稿：{ 场景id: { 占位符名: 新值 } }。把场景页里要改的文字/数字写成 @@占位符@@，本参数只替换对应场景的占位值、不重写整段代码，替换后照常渲染。',
        additionalProperties: { type: 'object' },
      },
    },
    required: ['projectJson', 'projectDir'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    // ★ adapter 延迟到校验通过后再取：入参错误不该依赖平台初始化（单测/纯校验路径无需 adapter）
    const root = ctx?.workspaceDir || '';
    if (!root) return toolError('code_video_render 需要工作目录');

    const raw = String(args.projectJson || '').trim();
    if (!raw) return toolError('projectJson 不能为空');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error: any) {
      return toolError(`projectJson 解析失败：${error?.message || error}`);
    }
    const checked = validateCodeVideoProject(parsed);
    if (!checked.ok || !checked.project) {
      return toolError(`project.json 校验失败：${checked.errors.join('；')}`);
    }
    const project = checked.project;

    const projectDirRaw = String(args.projectDir || '').trim();
    if (!projectDirRaw) return toolError('projectDir 不能为空');
    const projectDir = isAbsolutePath(projectDirRaw)
      ? projectDirRaw
      : resolveToolPath(projectDirRaw, root);

    // 校验场景文件确实存在（避免渲染时才发现缺文件）
    const fs = await import(/* @vite-ignore */ 'node:fs');
    const path = await import(/* @vite-ignore */ 'node:path');
    const missing: string[] = [];
    for (const scene of project.scenes) {
      const full = path.isAbsolute(scene.file) ? scene.file : path.join(projectDir, scene.file);
      if (!fs.existsSync(full)) missing.push(scene.file);
    }
    if (project.audio?.length) {
      for (const a of project.audio) {
        const full = path.isAbsolute(a.file) ? a.file : path.join(projectDir, a.file);
        if (!fs.existsSync(full)) missing.push(a.file);
      }
    }
    if (missing.length) return toolError(`以下场景/音频文件不存在：${missing.join(', ')}`);

    // 零件级改稿：把 parts 里对应场景的 @@占位符@@ 替换为新值后写回场景文件（改一字不重写整段代码）。
    const patchedScenes: string[] = [];
    const partsArg = args.parts && typeof args.parts === 'object'
      ? (args.parts as Record<string, Record<string, unknown>>)
      : null;
    if (partsArg) {
      for (const [sceneId, edits] of Object.entries(partsArg)) {
        const scene = project.scenes.find((s) => s.id === sceneId);
        if (!scene) return toolError(`parts 引用了不存在的场景 id：${sceneId}`);
        if (!edits || typeof edits !== 'object') return toolError(`parts.${sceneId} 必须是 {占位符:新值} 对象`);
        const full = path.isAbsolute(scene.file) ? scene.file : path.join(projectDir, scene.file);
        try {
          const src = fs.readFileSync(full, 'utf8');
          const next = applySceneParts(src, edits);
          if (next !== src) { fs.writeFileSync(full, next, 'utf8'); patchedScenes.push(sceneId); }
        } catch (error: any) {
          return toolError(`场景 ${sceneId} 零件替换失败：${error?.message || error}`);
        }
      }
    }

    const outDir = args.outDir
      ? resolveToolPath(String(args.outDir), ctx?.artifactDirs?.deliverable || root)
      : (ctx?.artifactDirs?.deliverable || root);
    const name = String(args.name || project.name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'code-video';
    const outFile = path.join(outDir, `${name}.mp4`);
    const projectFile = path.join(projectDir, 'project.json');

    const startedAt = Date.now();
    try {
      fs.mkdirSync(projectDir, { recursive: true });
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(projectFile, JSON.stringify(project, null, 2), 'utf8');
      const plan = buildCodeVideoRenderPlan({
        projectDir,
        projectFile,
        outFile,
        durationSec: codeVideoDuration(project),
        sceneIds: project.scenes.map((s) => s.id),
      });
      const planFile = path.join(projectDir, 'render-plan.json');
      fs.writeFileSync(planFile, JSON.stringify(plan, null, 2), 'utf8');

      const receipt = createExecutionReceipt({
        target: 'code',
        action: 'code_video_render',
        ok: true,
        startedAt,
        evidence: [
          { kind: 'file', summary: '项目文件已落盘', ref: projectFile },
          { kind: 'file', summary: '渲染计划已落盘', ref: planFile },
          { kind: 'note', summary: `${project.scenes.length} 个场景 / ${plan.durationSec}s / ${project.resolution}${patchedScenes.length ? ` · 零件改稿 ${patchedScenes.length} 镜（${patchedScenes.join('、')}）` : ''}` },
        ],
      });
      return {
        content: [{
          type: 'text',
          text: [
            `✅ 代码视频项目就绪：${project.scenes.length} 个场景 / ${plan.durationSec}s / ${project.resolution}${patchedScenes.length ? `（零件改稿 ${patchedScenes.length} 镜：${patchedScenes.join('、')}）` : ''}`,
            `- 项目文件：${projectFile}`,
            `- 渲染计划：${planFile}`,
            `- 预期成片：${outFile}`,
            '渲染引擎将用本机 Chrome + WebCodecs 编码，ffmpeg 只做拼接；不升级 Node、不装外部 CLI。',
          ].join('\n'),
        }],
        _meta: { executionReceipt: receipt, codeVideoPlan: plan },
      } as McpCallResult;
    } catch (error: any) {
      const receipt = createExecutionReceipt({
        target: 'code', action: 'code_video_render', ok: false, startedAt,
        error: String(error?.message || error),
      });
      return {
        content: [{ type: 'text', text: `❌ 代码视频项目落盘失败：${error?.message || error}` }],
        _meta: { executionReceipt: receipt },
        isError: true,
      } as McpCallResult;
    }
  }
}
