// python_exec 内置工具 —— 执行 Python 代码。
// 解释器：prod 用打包的 python-build-standalone，dev/缺失回退系统 python。
// 依赖已在构建期预烤进 site-packages（离线可用），运行期不再 pip。
import type { BuiltInTool, ToolContext } from '../types';
import type { McpCallResult } from '../../mcp/client';
import { findPython, runPythonCode, runPythonCodeBackground } from './python-runtime';
import { resolveToolPath } from './fs-walk';
import { toolError } from '../result';
import { registerBackgroundJob } from './background-job-client';
import { getPlatformAdapter } from '../../platform/types';

export class PythonExecTool implements BuiltInTool {
  name = 'python_exec';
  description = '直接执行 Python 代码。解释器优先用应用内置打包 Python（离线可用），缺失时回退系统 Python。常用于数据处理、文档生成（PPT/Word/Excel/PDF）、科学计算、爬虫、授权范围内的网络安全侦察等。入参通过环境变量 YZ_PY_ARGS（base64 JSON）传入，结果打印到 stdout。默认在会话工作目录下执行。★ 跑得久的活（ffmpeg 出片/渲染、大文件下载、批量转码、长循环）必须传 background=true：前台默认 30s 就被超时掐断，且会连坐杀掉子进程（ffmpeg 半路死掉 = 产出损坏文件）；后台模式立刻返回 jobId，再用 job_status 轮询进度与日志。background=true 只给分钟级长任务，30 秒内能出结果的快查一律前台跑；长扫描优先交子智能体。后台脚本 print 要 flush=True（否则日志一直空）。';

  inputSchema = {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'Python code to execute。从 os.environ["YZ_PY_ARGS"] 读取 base64(JSON) 入参，结果 print 到 stdout' },
      cwd: { type: 'string', description: 'Working directory. Defaults to the session workspace. Relative paths are resolved against the workspace.' },
      timeout: { type: 'number', description: 'Timeout in ms (default 30000, max 300000)。background=true 时忽略（后台作业不受工具超时约束）' },
      background: { type: 'boolean', description: 'true=后台作业：脚本落盘后脱离进程运行，立刻返回 jobId/日志路径；完成会自动唤醒。只给分钟级长任务，快查禁止；print 要 flush=True' },
      wakePolicy: { type: 'string', enum: ['resume', 'notify', 'silent'], description: '后台任务结束后的唤醒策略：resume=自动续跑原会话（默认）、notify=只通知、silent=只更新任务卡' },
    },
    required: ['code'],
  };

  async execute(args: Record<string, unknown>, ctx?: ToolContext): Promise<McpCallResult> {
    const code = args.code as string;
    const timeout = Math.min((args.timeout as number) || 30000, 300000);
    if (!code) return toolError('Error: code is required');

    // ★ cwd 默认取工作目录（2026-10-19，与 cmd_exec 同口径）：此前省略时 Python
    //   继承桌面主进程目录，`open("out.json","w")` 会落到启动目录/安装目录。
    const workspaceDir = (ctx?.workspaceDir || '').trim();
    const rawCwd = typeof args.cwd === 'string' ? args.cwd.trim() : '';
    const cwd = rawCwd ? resolveToolPath(rawCwd, workspaceDir) : (workspaceDir || undefined);

    // 探测解释器（打包优先 / 系统回退），给出友好提示
    try {
      await findPython();
    } catch (e) {
      return toolError(`Error: ${(e as Error).message}`);
    }

    if (args.background === true) {
      if (ctx?.executionProfile === 'hosted_network') {
        return toolError('Error: Web 沙箱中的 python_exec 暂不支持 background=true；请改为前台执行并合理设置 timeout。');
      }
      let remoteShell = false;
      try {
        const shell = getPlatformAdapter().shell;
        remoteShell = typeof shell?.isRemote === 'function' && shell.isRemote();
      } catch {
        // 单测或无平台适配器的嵌入场景按本地执行处理。
      }
      if (remoteShell) {
        return toolError('Error: 远程壳模式暂不支持后台 Python 作业；请改用前台执行，或在本机完整桌面端运行后台任务。');
      }
      const bg = await runPythonCodeBackground(code, args, {
        cwd,
        workspaceDir,
        ...(ctx?.env ? { env: ctx.env } : {}),
      });
      if (!bg.ok) return toolError(`Error: ${bg.error}`);
      const j = bg.job;
      const unified = ctx?.conversationId
        ? await registerBackgroundJob({
            kind: 'python_process',
            conversationId: ctx.conversationId,
            wakePolicy: (args.wakePolicy === 'notify' || args.wakePolicy === 'silent') ? args.wakePolicy : 'resume',
            title: `Python 后台任务 ${j.jobId}`,
            status: 'running',
            idempotencyKey: `python:${j.jobId}`,
            adapterRef: `python:${j.jobId}`,
            spec: {
              nativeJobId: j.jobId,
              workspaceDir,
              jobDir: j.jobDir,
              statusPath: j.statusPath,
              logPath: j.logPath,
              cwd: cwd || '',
            },
            controlCapabilities: { pause: false, resume: false, cancel: true },
          }, ctx)
        : null;
      const displayJobId = unified?.jobId || j.jobId;
      return {
        content: [{
          type: 'text',
          text: [
            `已在后台启动：${displayJobId}`,
            `作业目录：${j.jobDir}`,
            `日志：${j.logPath}`,
            '',
            unified
              ? `完成时自动唤醒原会话（wakePolicy=${unified.wakePolicy}）；不要持续轮询。`
              : `查询：job_status { "jobId": "${j.jobId}" }（可带 waitSeconds 等待，或 tailLines 看更长的日志）`,
            '后台作业不受工具超时约束，不要再用前台方式重跑；需要最新进度或控制时才查 job_status/job_control。',
          ].join('\n'),
        }],
      };
    }

    return runPythonCode(code, args || {}, {
      timeout,
      cwd,
      signal: ctx?.signal,
      executionProfile: ctx?.executionProfile,
      ...(workspaceDir ? { sandboxWorkspace: workspaceDir } : {}),
    });
  }
}
