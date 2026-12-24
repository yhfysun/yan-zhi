// cicd-pipeline 插件：本地一键发布（打包 → 备份 → 上传 → 重启）
// 复用 ops-shell 的 SSH/SFTP 连接池与文件传输能力。
// 对外提供：
//   - 后端路由（/api/plugin/cicd-pipeline 下的子路径）：流水线 CRUD、执行（SSE 进度推送）、模板、项目检测
//   - 插件工具（plugin_cicd-pipeline__*）：供 CICD 智能体在对话中创建/执行/查看流水线
import type { BuiltInTool, McpCallResult, PluginManifest, PluginModule, PluginStorage } from '@yan-zhi/core';
import type {
  CicdPipeline,
  CicdRun,
  PipelineStep,
  StepResult,
  DeployTarget,
  BuildStepConfig,
  BackupStepConfig,
  UploadStepConfig,
  ExecRemoteStepConfig,
  ExecLocalStepConfig,
  DockerBuildStepConfig,
  DockerPushStepConfig,
  NotifyStepConfig,
  CustomStepConfig,
  PipelineTemplate,
  ProgressEvent,
  StepStatus,
  RunStatus,
  BuildType,
  CicdPreflightCheck,
  CicdPreflightResult,
  CicdReleaseSnapshot,
} from '@yan-zhi/shared';
// ★ 宿主能力走宿主桥（mode-pluginization P3）。ops-shell 的连接池助手保持直 import ——
//   随包内复制一份（cicd 的发布流水线用自己的连接实例，与 ops-shell 运行页的池独立，
//   凭据同源自 plugin_storage，功能不受影响；见 tasks.md P3 记录）。
import { runCmd } from '../host-bridge.js';
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join, resolve, basename, dirname, relative } from 'node:path';
import {
  loadConnections,
  getSsh,
  execOnConnection,
  getSftp,
  sftpFastPut,
  ensureRemoteDir,
  backupRemoteName,
  collectLocalFiles,
  isProductionTag,
  requestManualApproval,
  consumeManualApproval,
  auditOpsEvent,
  type StoredConnection,
} from './ops-shell.js';
import type { SFTPWrapper } from 'ssh2';
import { releaseApprovalSubject, rollbackApprovalSubject, shellQuote } from './cicd-release-policy.js';
import { detectProject } from './cicd-project-detect.js';
import {
  detectedBuildToolCommand,
  extractActualVersion,
  fingerprintArtifacts,
  snapshotPipeline,
  snapshotTarget,
  summarizeGitStatus,
} from './cicd-release-metadata.js';

export { detectProject } from './cicd-project-detect.js';

export const CICD_PLUGIN_ID = 'cicd-pipeline';

// ============================================================
// 插件清单
// ============================================================
export const cicdManifest: PluginManifest = {
  id: CICD_PLUGIN_ID,
  name: 'CI/CD 流水线',
  version: '1.0.0',
  category: '功能',
  description:
    '本地一键发布：打包 → 备份 → 上传 → 重启。支持 JAR 包/散包/Docker/直接运行四种部署模式，复用运维插件的 SSH 连接。对话中可让发布助手自动创建和执行发布流程。',
  permissions: ['fs', 'shell', 'remote-shell', 'network'],
  kind: 'code',
  contributes: {
    tools: [
      'cicd_list_pipelines',
      'cicd_create_pipeline',
      'cicd_update_pipeline',
      'cicd_delete_pipeline',
      'cicd_run_pipeline',
      'cicd_list_runs',
      'cicd_get_run',
      'cicd_detect_project',
      'cicd_list_templates',
    ],

    // 7b.14：插件默认启用却没有 UI 入口 —— 在「更多 → 运维」下补一个侧栏项。
    sidebar: [
      {
        id: 'cicd', icon: 'Upload', route: '/cicd', label: 'CI/CD 发布',
        order: 62, when: 'desktop', moreGroup: 'ops', moreGroupLabel: '运维',
        desc: '打包 → 备份 → 上传 → 重启',
      },
    ],

    routes: [
      { path: '/cicd', name: 'cicd', component: 'views/plugin/CicdConsole.vue', meta: { desktopOnly: true } },
    ],
  },
  config: {
    type: 'object',
    properties: {
      defaultTimeoutMs: { type: 'number', description: '构建/上传默认超时（ms）', default: 300000 },
      maxLogLength: { type: 'number', description: '单步骤日志最大长度', default: 50000 },
    },
  },
};

// ============================================================
// 插件存储引用（activate 时注入）
// ============================================================
let storage: PluginStorage | null = null;
const PIPELINES_KEY = 'pipelines';
const RUNS_KEY = 'runs';

// ============================================================
// 流水线持久化（plugin_storage JSON）
// ============================================================
async function loadPipelines(): Promise<CicdPipeline[]> {
  if (!storage) return [];
  const list = await storage.get<CicdPipeline[]>(PIPELINES_KEY);
  return Array.isArray(list) ? list : [];
}

async function savePipelines(list: CicdPipeline[]): Promise<void> {
  if (!storage) throw new Error('CICD 插件存储未初始化');
  await storage.set(PIPELINES_KEY, list);
}

async function loadRuns(): Promise<CicdRun[]> {
  if (!storage) return [];
  const list = await storage.get<CicdRun[]>(RUNS_KEY);
  return Array.isArray(list) ? list : [];
}

async function saveRuns(list: CicdRun[]): Promise<void> {
  if (!storage) throw new Error('CICD 插件存储未初始化');
  // 只保留最近 100 条运行记录
  const trimmed = list.slice(-100);
  await storage.set(RUNS_KEY, trimmed);
}

// ============================================================
// 预设模板
// ============================================================
function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function step(
  type: PipelineStep['type'],
  name: string,
  config: PipelineStep['config'],
): PipelineStep {
  return { id: makeId('step'), type, name, config, enabled: true, continueOnError: false };
}

export const PIPELINE_TEMPLATES: Record<string, PipelineTemplate> = {
  'jar-deploy': {
    name: 'JAR 包发布',
    description: 'Maven 打包 → 备份旧包 → 上传新包 → 重启服务',
    buildType: 'maven-jar',
    steps: [
      step('build', 'Maven 打包', {
        buildType: 'maven-jar',
        command: 'mvn clean package -DskipTests',
        artifact: 'target/*.jar',
      } as BuildStepConfig),
      step('backup', '备份当前版本', {
        connectionId: '',
        remotePath: '',
        backupDir: '',
        strategy: 'copy',
        keepCount: 5,
      } as BackupStepConfig),
      step('upload', '上传 JAR 包', {
        connectionId: '',
        localPath: '',
        remotePath: '',
        mode: 'overwrite',
      } as UploadStepConfig),
      step('exec-remote', '重启服务', {
        connectionId: '',
        command: 'sh restart.sh',
      } as ExecRemoteStepConfig),
    ],
  },
  'scattered-deploy': {
    name: '散包增量发布',
    description: 'Maven 打包 → 备份 → 增量上传变化的 JAR 包 → 重启服务',
    buildType: 'maven-scattered',
    steps: [
      step('build', 'Maven 打包（散包）', {
        buildType: 'maven-scattered',
        command: 'mvn clean package -DskipTests',
        artifact: 'target/lib/*.jar',
      } as BuildStepConfig),
      step('backup', '备份当前版本', {
        connectionId: '',
        remotePath: '',
        backupDir: '',
        strategy: 'tar',
        keepCount: 3,
      } as BackupStepConfig),
      step('upload', '增量上传 JAR 包', {
        connectionId: '',
        localPath: '',
        remotePath: '',
        mode: 'incremental',
      } as UploadStepConfig),
      step('exec-remote', '重启服务', {
        connectionId: '',
        command: 'sh restart.sh',
      } as ExecRemoteStepConfig),
    ],
  },
  'docker-deploy': {
    name: 'Docker 镜像发布',
    description: '构建镜像 → 推送 → 远程拉取并重启容器',
    buildType: 'docker-image',
    steps: [
      step('docker-build', '构建 Docker 镜像', {
        context: '.',
        tag: '${projectName}:${version}',
      } as DockerBuildStepConfig),
      step('docker-push', '推送镜像', {
        image: '',
      } as DockerPushStepConfig),
      step('exec-remote', '拉取并重启', {
        connectionId: '',
        command: 'docker pull ${tag} && docker-compose up -d --force-recreate',
      } as ExecRemoteStepConfig),
    ],
  },
  'direct-run': {
    name: '直接运行',
    description: '打包 → 备份 → 上传 → 停旧进程 → 启新进程',
    buildType: 'custom-command',
    steps: [
      step('build', '打包', {
        buildType: 'custom-command',
        command: '',
        artifact: '',
      } as BuildStepConfig),
      step('backup', '备份', {
        connectionId: '',
        remotePath: '',
        backupDir: '',
        strategy: 'copy',
        keepCount: 3,
      } as BackupStepConfig),
      step('upload', '上传', {
        connectionId: '',
        localPath: '',
        remotePath: '',
        mode: 'overwrite',
      } as UploadStepConfig),
      step('exec-remote', '停止旧进程', {
        connectionId: '',
        command: 'kill $(cat app.pid) 2>/dev/null || true',
      } as ExecRemoteStepConfig),
      step('exec-remote', '启动新进程', {
        connectionId: '',
        command: 'nohup java -jar app.jar > app.log 2>&1 & echo $! > app.pid',
      } as ExecRemoteStepConfig),
    ],
  },
  'fullstack-deploy': {
    name: '前后端全量发布',
    description: '前端构建 → 上传前端 → 后端打包 → 备份 → 上传后端 → 重启',
    buildType: 'maven-jar',
    steps: [
      step('build', '前端构建', {
        buildType: 'npm-build',
        command: 'npm run build',
        artifact: 'dist/',
      } as BuildStepConfig),
      step('upload', '上传前端资源', {
        connectionId: '',
        localPath: 'dist/',
        remotePath: '/data/nginx/html/',
        mode: 'overwrite',
      } as UploadStepConfig),
      step('build', '后端打包', {
        buildType: 'maven-jar',
        command: 'mvn clean package -DskipTests',
        artifact: 'target/*.jar',
      } as BuildStepConfig),
      step('backup', '备份后端', {
        connectionId: '',
        remotePath: '',
        backupDir: '',
        strategy: 'copy',
        keepCount: 5,
      } as BackupStepConfig),
      step('upload', '上传后端', {
        connectionId: '',
        localPath: '',
        remotePath: '',
        mode: 'overwrite',
      } as UploadStepConfig),
      step('exec-remote', '重启后端', {
        connectionId: '',
        command: 'sh restart.sh',
      } as ExecRemoteStepConfig),
    ],
  },
};

// ============================================================
// 连接查找（从 ops-shell 连接列表中按 ID 查找）
// ============================================================
async function findConnection(connectionId: string): Promise<StoredConnection> {
  const conns = await loadConnections();
  const conn = conns.find((c) => c.id === connectionId);
  if (!conn) throw new Error(`SSH 连接不存在: ${connectionId}（请在运维控制台创建连接）`);
  return conn;
}

// ============================================================
// 变量插值
// ============================================================
function interpolate(template: string, vars: Record<string, string>): string {
  return template.replace(/\$\{(\w+)\}/g, (_, key) => vars[key] ?? '');
}

async function releaseApprovalContext(
  pipeline: CicdPipeline,
  target: DeployTarget,
): Promise<{ conn: StoredConnection; subject: string }> {
  const conn = (await loadConnections()).find((item) => item.id === target.connectionId);
  if (!conn) throw new Error(`部署目标连接不存在: ${target.connectionId}`);
  if (isProductionTag(conn.tag) && !target.healthCheckCommand?.trim()) {
    throw new Error('生产发布必须配置健康检查命令，未配置时不允许发起审批');
  }
  if (target.autoRollback && !target.rollbackCommand?.trim()) {
    throw new Error('已开启自动回滚，但未配置回滚命令');
  }
  return { conn, subject: releaseApprovalSubject(pipeline, target, conn) };
}

async function rollbackApprovalContext(
  pipeline: CicdPipeline,
  target: DeployTarget,
): Promise<{ conn: StoredConnection; subject: string }> {
  const conn = (await loadConnections()).find((item) => item.id === target.connectionId);
  if (!conn) throw new Error('部署目标连接不存在');
  if (!target.rollbackCommand?.trim()) throw new Error('该部署目标未配置回滚命令');
  return { conn, subject: rollbackApprovalSubject(pipeline, target, conn) };
}

interface BuildToolProbe {
  tool: string | null;
  available: boolean;
  version: string;
  detail: string;
}

async function probeBuildTool(pipeline: CicdPipeline): Promise<BuildToolProbe> {
  const tool = detectedBuildToolCommand(pipeline.buildType);
  if (!tool) {
    return {
      tool: null,
      available: true,
      version: '',
      detail: `构建类型 ${pipeline.buildType} 使用项目自定义命令，跳过工具链探测`,
    };
  }
  const result = await runCmd(tool, ['--version'], {
    cwd: existsSync(pipeline.projectDir) ? pipeline.projectDir : undefined,
    timeoutMs: 5000,
    maxBuffer: 64 * 1024,
    shell: true,
  });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || '';
  const available = result.ok && result.code === 0;
  return {
    tool,
    available,
    version: available ? (output || '已找到') : '',
    detail: available
      ? `${tool} 可用${output ? `：${output}` : ''}`
      : `${tool} 不可用${result.error ? `：${result.error}` : result.stderr ? `：${result.stderr.trim()}` : ''}`,
  };
}

async function preflightForRelease(
  pipeline: CicdPipeline,
  target: DeployTarget,
  probe?: BuildToolProbe,
): Promise<CicdPreflightResult> {
  const checks: CicdPreflightCheck[] = [];
  const dirOk = existsSync(pipeline.projectDir) && statSync(pipeline.projectDir).isDirectory();
  checks.push({
    id: 'project-dir',
    label: '项目目录',
    status: dirOk ? 'pass' : 'fail',
    detail: dirOk ? pipeline.projectDir : `目录不存在或不是文件夹：${pipeline.projectDir}`,
  });

  const toolProbe = probe || await probeBuildTool(pipeline);
  checks.push({
    id: 'build-tool',
    label: '构建工具',
    status: toolProbe.available ? 'pass' : 'fail',
    detail: toolProbe.detail,
  });

  let connection: StoredConnection | undefined;
  try {
    connection = (await loadConnections()).find((item) => item.id === target.connectionId);
  } catch {
    connection = undefined;
  }
  checks.push({
    id: 'target-connection',
    label: '部署目标',
    status: connection ? 'pass' : 'fail',
    detail: connection
      ? `${connection.name} (${connection.host}) → ${target.remotePath}`
      : `部署连接不存在：${target.connectionId}`,
  });

  if (target.autoRollback) {
    const ok = !!target.rollbackCommand?.trim();
    checks.push({
      id: 'rollback',
      label: '自动回滚',
      status: ok ? 'pass' : 'fail',
      detail: ok ? '已配置回滚命令' : '已开启自动回滚，但未配置回滚命令',
    });
  }

  if (target.versionCheckCommand?.trim()) {
    checks.push({
      id: 'version-check',
      label: '版本核验',
      status: 'pass',
      detail: target.expectedVersion?.trim()
        ? `部署后执行版本探测并与 ${target.expectedVersion.trim()} 比较`
        : '部署后执行版本探测；未填期望版本时与本次 Git 提交比较',
    });
  } else if (target.expectedVersion?.trim()) {
    checks.push({
      id: 'version-check',
      label: '版本核验',
      status: 'fail',
      detail: '配置了期望版本，但未配置实际版本探测命令',
    });
  }

  if (connection && isProductionTag(connection.tag) && !target.healthCheckCommand?.trim()) {
    checks.push({
      id: 'production-health',
      label: '生产健康检查',
      status: 'warn',
      detail: '生产目标尚未配置健康检查命令；审批入口会继续拒绝发起发布',
    });
  }

  return {
    ok: checks.every((check) => check.status !== 'fail'),
    checkedAt: Date.now(),
    checks,
  };
}

async function captureGitState(projectDir: string): Promise<CicdReleaseSnapshot['git']> {
  if (!existsSync(projectDir)) return {};
  const opts = { cwd: projectDir, timeoutMs: 5000, maxBuffer: 256 * 1024, shell: false };
  const [branchResult, commitResult, statusResult] = await Promise.all([
    runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], opts),
    runCmd('git', ['rev-parse', 'HEAD'], opts),
    runCmd('git', ['status', '--porcelain'], opts),
  ]);
  const branch = branchResult.ok ? branchResult.stdout.trim() : '';
  const commit = commitResult.ok ? commitResult.stdout.trim() : '';
  const statusSummary = statusResult.ok ? summarizeGitStatus(statusResult.stdout) : { dirty: false };
  return {
    ...(branch ? { branch } : {}),
    ...(commit ? { commit } : {}),
    dirty: statusSummary.dirty,
    ...(statusSummary.statusSummary ? { statusSummary: statusSummary.statusSummary } : {}),
  };
}

function collectPipelineArtifacts(pipeline: CicdPipeline): string[] {
  const out: string[] = [];
  for (const step of pipeline.steps) {
    if (!step.enabled || step.type !== 'build') continue;
    const config = step.config as BuildStepConfig;
    if (!config.artifact) continue;
    out.push(...expandArtifact(config.artifact, config.workDir || pipeline.projectDir));
  }
  return Array.from(new Set(out));
}

// ============================================================
// 本地命令执行
// ============================================================
async function runLocal(
  command: string,
  workDir: string,
  env: Record<string, string> | undefined,
  timeoutMs: number,
  onLog: (line: string) => void,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const parts = command.split(/\s+/);
  const cmd = parts[0];
  const args = parts.slice(1);
  const r = await runCmd(cmd, args, {
    cwd: workDir,
    env: { ...process.env, ...env },
    maxBuffer: 10 * 1024 * 1024,
    shell: true,
    timeoutMs,
  });
  // 超时：与原实现一致（code:-1 + stderr 尾部标注「[超时]」，且不回调 onLog）
  if (r.timedOut) {
    return { stdout: r.stdout, stderr: r.stderr + '\n[超时]', code: -1 };
  }
  if (r.stdout) onLog(r.stdout);
  if (r.stderr) onLog(r.stderr);
  return { stdout: r.stdout, stderr: r.stderr, code: r.code ?? (r.ok ? 0 : 1) };
}

// ============================================================
// 通配符展开（target 目录下的 .jar）
// ============================================================
function expandArtifact(pattern: string, workDir: string): string[] {
  const abs = resolve(workDir, pattern);
  if (existsSync(abs) && statSync(abs).isFile()) return [abs];
  // 通配符
  const dir = dirname(abs);
  const base = basename(abs);
  if (!existsSync(dir)) return [];
  if (base.includes('*')) {
    const regex = new RegExp('^' + base.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$');
    return readdirSync(dir)
      .filter((f) => regex.test(f))
      .map((f) => join(dir, f))
      .filter((f) => statSync(f).isFile());
  }
  return [];
}

// ============================================================
// PipelineExecutor：流水线执行引擎
// ============================================================
export class PipelineExecutor {
  private activeRuns = new Map<string, boolean>(); // runId → cancelled?

  async execute(
    pipeline: CicdPipeline,
    target: DeployTarget,
    triggeredBy: string,
    onProgress: (event: ProgressEvent) => void,
    options: { approvalId?: string } = {},
  ): Promise<CicdRun> {
    const runId = makeId('run');
    const run: CicdRun = {
      id: runId,
      pipelineId: pipeline.id,
      pipelineName: pipeline.name,
      targetId: target.id,
      targetName: target.name,
      approvalId: options.approvalId,
      status: 'running',
      startedAt: Date.now(),
      stepResults: [],
      triggeredBy,
      logs: [],
    };
    this.activeRuns.set(runId, false);

    const gitState = await captureGitState(pipeline.projectDir);
    const toolProbe = await probeBuildTool(pipeline);
    const vars: Record<string, string> = {
      projectName: pipeline.name,
      version: Date.now().toString(),
      ...target.env,
      gitCommit: gitState.commit || '',
      gitShort: (gitState.commit || '').slice(0, 12),
      gitBranch: gitState.branch || '',
    };
    const expectedTemplate = target.expectedVersion?.trim()
      || (target.versionCheckCommand?.trim() ? '${gitCommit}' : '');
    const expectedVersion = expectedTemplate ? interpolate(expectedTemplate, vars).trim() : '';
    const snapshot: CicdReleaseSnapshot = {
      schemaVersion: 1,
      capturedAt: Date.now(),
      pipeline: snapshotPipeline(pipeline),
      target: snapshotTarget(target, expectedVersion || undefined),
      git: gitState,
      toolVersions: toolProbe.tool && toolProbe.version ? { [toolProbe.tool]: toolProbe.version } : {},
      envKeys: Object.keys(target.env || {}).sort(),
      artifacts: [],
      ...(expectedVersion ? { expectedVersion } : {}),
    };
    run.snapshot = snapshot;
    if (expectedVersion) run.expectedVersion = expectedVersion;

    const preflight = await preflightForRelease(pipeline, target, toolProbe);
    if (!preflight.ok) {
      const failed = preflight.checks.filter((item) => item.status === 'fail');
      const detail = failed.map((item) => `${item.label}：${item.detail}`).join('；');
      run.status = 'failed';
      run.stepResults.push({
        stepId: 'preflight',
        stepName: '发布前预检',
        status: 'failed',
        startedAt: run.startedAt,
        finishedAt: Date.now(),
        duration: Date.now() - run.startedAt,
        error: detail,
      });
      run.logs.push({
        stepId: 'preflight',
        stepName: '发布前预检',
        log: detail,
        status: 'failed',
        duration: Date.now() - run.startedAt,
      });
      onProgress({ runId, type: 'step-log', stepId: 'preflight', log: detail, timestamp: Date.now() });
    }

    const appendRemoteStep = async (
      stepId: string,
      stepName: string,
      command: string,
      config: Omit<ExecRemoteStepConfig, 'command' | 'connectionId'> = {},
    ): Promise<StepResult> => {
      const stepStart = Date.now();
      onProgress({ runId, type: 'step-start', stepId, stepName, timestamp: stepStart });
      const logChunks: string[] = [];
      const onLog = (line: string) => {
        logChunks.push(line);
        onProgress({ runId, type: 'step-log', stepId, log: line, timestamp: Date.now() });
      };
      let status: StepStatus = 'success';
      let output = '';
      let error = '';
      try {
        const result = await this.execRemote(
          { connectionId: target.connectionId, command, ...config },
          target,
          vars,
          onLog,
        );
        output = result.output;
        status = result.status;
      } catch (e) {
        error = (e as Error).message;
        status = 'failed';
        onLog(`[错误] ${error}`);
      }
      const result: StepResult = {
        stepId,
        stepName,
        status,
        startedAt: stepStart,
        finishedAt: Date.now(),
        duration: Date.now() - stepStart,
        output,
        error,
      };
      run.stepResults.push(result);
      run.logs.push({
        stepId, stepName, log: logChunks.join('\n'), status, duration: result.duration || 0,
      });
      onProgress({
        runId, type: 'step-finish', stepId, stepName, status, duration: result.duration, timestamp: Date.now(),
      });
      return result;
    };

    // preBuild 钩子
    if (run.status === 'running' && pipeline.preBuild) {
      onProgress({ runId, type: 'step-log', log: `[preBuild] ${pipeline.preBuild}`, timestamp: Date.now() });
      const pre = await runLocal(pipeline.preBuild, pipeline.projectDir, undefined, 60000, () => {});
      if (pre.code !== 0) {
        run.status = 'failed';
        run.stepResults.push({
          stepId: 'pre-build',
          stepName: '发布前置脚本',
          status: 'failed',
          output: pre.stdout,
          error: pre.stderr || `exit ${pre.code}`,
        });
      }
    }

    for (const step of run.status === 'running' ? pipeline.steps : []) {
      if (!step.enabled) {
        run.stepResults.push({ stepId: step.id, stepName: step.name, status: 'skipped' });
        continue;
      }
      if (this.activeRuns.get(runId)) {
        run.status = 'cancelled';
        break;
      }

      const stepStart = Date.now();
      onProgress({ runId, type: 'step-start', stepId: step.id, stepName: step.name, timestamp: stepStart });

      let stepStatus: StepStatus = 'success';
      let stepOutput = '';
      let stepError = '';
      const logChunks: string[] = [];
      const onLog = (line: string) => {
        logChunks.push(line);
        onProgress({ runId, type: 'step-log', stepId: step.id, log: line, timestamp: Date.now() });
      };

      try {
        const result = await this.executeStep(step, target, pipeline.projectDir, vars, onLog);
        stepOutput = result.output || '';
        stepStatus = result.status;
      } catch (e) {
        stepError = (e as Error).message;
        stepStatus = 'failed';
        onLog(`[错误] ${stepError}`);
      }

      const duration = Date.now() - stepStart;
      const stepResult: StepResult = {
        stepId: step.id,
        stepName: step.name,
        status: stepStatus,
        startedAt: stepStart,
        finishedAt: Date.now(),
        duration,
        output: stepOutput,
        error: stepError,
      };
      run.stepResults.push(stepResult);
      run.logs.push({
        stepId: step.id,
        stepName: step.name,
        log: logChunks.join('\n'),
        status: stepStatus,
        duration,
      });

      onProgress({
        runId,
        type: 'step-finish',
        stepId: step.id,
        stepName: step.name,
        status: stepStatus,
        duration,
        timestamp: Date.now(),
      });

      if (stepStatus === 'failed' && !step.continueOnError) {
        run.status = 'failed';
        break;
      }
    }

    const artifactPaths = collectPipelineArtifacts(pipeline);
    if (artifactPaths.length) {
      snapshot.artifacts = await fingerprintArtifacts(artifactPaths);
    }

    if (run.status === 'running') {
      // postDeploy 钩子
      if (pipeline.postDeploy) {
        const stepStart = Date.now();
        const logChunks: string[] = [];
        onProgress({
          runId, type: 'step-start', stepId: 'post-deploy', stepName: '发布后置脚本', timestamp: stepStart,
        });
        const post = await runLocal(pipeline.postDeploy, pipeline.projectDir, undefined, 60000, (line) => {
          logChunks.push(line);
          onProgress({ runId, type: 'step-log', stepId: 'post-deploy', log: line, timestamp: Date.now() });
        });
        const status: StepStatus = post.code === 0 ? 'success' : 'failed';
        const duration = Date.now() - stepStart;
        run.stepResults.push({
          stepId: 'post-deploy',
          stepName: '发布后置脚本',
          status,
          startedAt: stepStart,
          finishedAt: Date.now(),
          duration,
          output: post.stdout,
          error: status === 'failed' ? post.stderr || `exit ${post.code}` : undefined,
        });
        run.logs.push({
          stepId: 'post-deploy',
          stepName: '发布后置脚本',
          log: logChunks.join('\n'),
          status,
          duration,
        });
        onProgress({
          runId, type: 'step-finish', stepId: 'post-deploy', stepName: '发布后置脚本',
          status, duration, timestamp: Date.now(),
        });
        if (status === 'failed') run.status = 'failed';
      }
    }

    if (run.status === 'running') {
      const failedStep = run.stepResults.find((result) => result.status === 'failed');
      if (failedStep) {
        run.status = 'failed';
      } else {
        let gateFailed = false;
        if (target.healthCheckCommand) {
          const health = await appendRemoteStep(
            'health-check',
            '健康检查',
            target.healthCheckCommand,
            { timeout: 30000 },
          );
          if (health.status !== 'success') gateFailed = true;
        }

        if (!gateFailed && target.versionCheckCommand) {
          const expected = run.expectedVersion || '';
          if (!expected) {
            const now = Date.now();
            const message = '无法解析期望版本：请填写 expectedVersion，或确保项目具备可读取的 Git 提交';
            run.versionVerified = false;
            onProgress({ runId, type: 'step-start', stepId: 'version-verify', stepName: '版本一致性', timestamp: now });
            run.stepResults.push({
              stepId: 'version-verify',
              stepName: '版本一致性',
              status: 'failed',
              startedAt: now,
              finishedAt: now,
              duration: 0,
              error: message,
            });
            run.logs.push({
              stepId: 'version-verify',
              stepName: '版本一致性',
              log: message,
              status: 'failed',
              duration: 0,
            });
            onProgress({ runId, type: 'step-finish', stepId: 'version-verify', stepName: '版本一致性', status: 'failed', duration: 0, timestamp: now });
            gateFailed = true;
          } else {
            const probe = await appendRemoteStep(
              'version-check',
              '实际版本探测',
              target.versionCheckCommand,
              { timeout: 30000 },
            );
            const actual = extractActualVersion(probe.output || '');
            const verified = probe.status === 'success' && !!actual && actual === expected;
            run.actualVersion = actual;
            run.versionVerified = verified;
            const now = Date.now();
            const message = verified
              ? `版本一致：期望 ${expected}，实际 ${actual}`
              : probe.status !== 'success'
                ? `版本探测命令失败：${probe.error || probe.output || '无输出'}`
                : `版本不一致：期望 ${expected}，实际 ${actual || '未识别'}`;
            onProgress({ runId, type: 'step-start', stepId: 'version-verify', stepName: '版本一致性', timestamp: now });
            run.stepResults.push({
              stepId: 'version-verify',
              stepName: '版本一致性',
              status: verified ? 'success' : 'failed',
              startedAt: now,
              finishedAt: now,
              duration: 0,
              output: verified ? message : undefined,
              error: verified ? undefined : message,
            });
            run.logs.push({
              stepId: 'version-verify',
              stepName: '版本一致性',
              log: message,
              status: verified ? 'success' : 'failed',
              duration: 0,
            });
            onProgress({
              runId,
              type: 'step-finish',
              stepId: 'version-verify',
              stepName: '版本一致性',
              status: verified ? 'success' : 'failed',
              duration: 0,
              timestamp: now,
            });
            if (!verified) gateFailed = true;
          }
        }

        if (gateFailed) {
          run.status = 'failed';
          if (target.autoRollback && target.rollbackCommand) {
            const rollback = await appendRemoteStep(
              'auto-rollback',
              '自动回滚',
              target.rollbackCommand,
              { timeout: 120000 },
            );
            run.rolledBack = rollback.status === 'success';
          }
        }
      }
    }

    if (run.status === 'running') {
      run.status = 'success';
    }

    run.finishedAt = Date.now();
    run.currentStep = undefined;
    this.activeRuns.delete(runId);

    onProgress({
      runId,
      type: 'run-finish',
      status: run.status,
      timestamp: Date.now(),
    });

    // 持久化运行记录
    const runs = await loadRuns();
    runs.push(run);
    await saveRuns(runs);

    return run;
  }

  /** 手工回滚：只执行目标配置的回滚命令，不重跑构建/上传步骤。 */
  async executeRollback(
    pipeline: CicdPipeline,
    target: DeployTarget,
    triggeredBy: string,
    onProgress: (event: ProgressEvent) => void,
    options: { approvalId?: string } = {},
  ): Promise<CicdRun> {
    const runId = makeId('run');
    const startedAt = Date.now();
    const gitState = await captureGitState(pipeline.projectDir);
    const snapshot: CicdReleaseSnapshot = {
      schemaVersion: 1,
      capturedAt: startedAt,
      pipeline: snapshotPipeline(pipeline),
      target: snapshotTarget(target),
      git: gitState,
      toolVersions: {},
      envKeys: Object.keys(target.env || {}).sort(),
      artifacts: [],
    };
    const run: CicdRun = {
      id: runId,
      action: 'rollback',
      pipelineId: pipeline.id,
      pipelineName: pipeline.name,
      targetId: target.id,
      targetName: target.name,
      approvalId: options.approvalId,
      snapshot,
      status: 'running',
      startedAt,
      stepResults: [],
      triggeredBy,
      logs: [],
    };
    this.activeRuns.set(runId, false);
    const vars: Record<string, string> = {
      projectName: pipeline.name,
      version: String(startedAt),
      ...target.env,
      gitCommit: gitState.commit || '',
      gitShort: (gitState.commit || '').slice(0, 12),
      gitBranch: gitState.branch || '',
    };
    const logChunks: string[] = [];
    const onLog = (line: string) => {
      logChunks.push(line);
      onProgress({ runId, type: 'step-log', stepId: 'rollback', log: line, timestamp: Date.now() });
    };
    onProgress({ runId, type: 'step-start', stepId: 'rollback', stepName: '手工回滚', timestamp: startedAt });
    let status: StepStatus = 'success';
    let output = '';
    let error = '';
    try {
      const result = await this.execRemote(
        { connectionId: target.connectionId, command: target.rollbackCommand || '', timeout: 120000 },
        target,
        vars,
        onLog,
      );
      output = result.output;
      status = result.status;
    } catch (e) {
      error = (e as Error).message;
      status = 'failed';
      onLog(`[错误] ${error}`);
    }
    const finishedAt = Date.now();
    const duration = finishedAt - startedAt;
    run.stepResults.push({
      stepId: 'rollback',
      stepName: '手工回滚',
      status,
      startedAt,
      finishedAt,
      duration,
      output,
      error,
    });
    run.logs.push({ stepId: 'rollback', stepName: '手工回滚', log: logChunks.join('\n'), status, duration });
    onProgress({ runId, type: 'step-finish', stepId: 'rollback', stepName: '手工回滚', status, duration, timestamp: finishedAt });
    run.status = status === 'success' ? 'success' : 'failed';
    run.rolledBack = status === 'success';
    run.finishedAt = finishedAt;
    this.activeRuns.delete(runId);
    onProgress({ runId, type: 'run-finish', status: run.status, timestamp: finishedAt });
    const runs = await loadRuns();
    runs.push(run);
    await saveRuns(runs);
    return run;
  }

  cancel(runId: string): void {
    this.activeRuns.set(runId, true);
  }

  private async executeStep(
    step: PipelineStep,
    target: DeployTarget,
    projectDir: string,
    vars: Record<string, string>,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    switch (step.type) {
      case 'build':
        return await this.execBuild(step.config as BuildStepConfig, projectDir, vars, onLog);
      case 'backup':
        return await this.execBackup(step.config as BackupStepConfig, target, onLog);
      case 'upload':
        return await this.execUpload(step.config as UploadStepConfig, target, projectDir, vars, onLog);
      case 'exec-remote':
        return await this.execRemote(step.config as ExecRemoteStepConfig, target, vars, onLog);
      case 'exec-local':
        return await this.execLocal(step.config as ExecLocalStepConfig, projectDir, onLog);
      case 'docker-build':
        return await this.execDockerBuild(step.config as DockerBuildStepConfig, projectDir, vars, onLog);
      case 'docker-push':
        return await this.execDockerPush(step.config as DockerPushStepConfig, onLog);
      case 'notify':
        return await this.execNotify(step.config as NotifyStepConfig, onLog);
      case 'custom':
        return await this.execCustom(step.config as CustomStepConfig, projectDir, onLog);
      default:
        return { output: '未知步骤类型', status: 'failed' };
    }
  }

  /** 打包：本地执行构建命令 */
  private async execBuild(
    config: BuildStepConfig,
    projectDir: string,
    vars: Record<string, string>,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const workDir = config.workDir ? resolve(projectDir, config.workDir) : projectDir;
    const cmd = config.command || this.defaultBuildCommand(config.buildType);
    const fullCmd = config.preCommand ? `${config.preCommand} && ${cmd}` : cmd;
    onLog(`[build] ${fullCmd} (cwd: ${workDir})`);
    const r = await runLocal(fullCmd, workDir, config.env, 600000, onLog);
    if (r.code !== 0) return { output: r.stdout + r.stderr, status: 'failed' };
    // 验证产物
    const artifacts = expandArtifact(config.artifact, workDir);
    if (artifacts.length === 0 && config.artifact) {
      onLog(`[warn] 未找到构建产物: ${config.artifact}`);
    } else {
      onLog(`[build] 产物: ${artifacts.join(', ')}`);
      vars.__artifacts = artifacts.join(',');
    }
    return { output: r.stdout, status: 'success' };
  }

  private defaultBuildCommand(buildType: BuildType): string {
    switch (buildType) {
      case 'maven-jar':
      case 'maven-war':
      case 'maven-scattered':
        return 'mvn clean package -DskipTests';
      case 'gradle-jar':
        return 'gradle clean build -x test';
      case 'npm-build':
        return 'npm run build';
      case 'docker-image':
        return 'docker build -t app:latest .';
      default:
        return 'echo "no build command"';
    }
  }

  /** 备份：远程 SSH cp/tar */
  private async execBackup(
    config: BackupStepConfig,
    target: DeployTarget,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const connId = config.connectionId || target.connectionId;
    const conn = await findConnection(connId);
    const remotePath = config.remotePath || target.remotePath;
    const backupDir = config.backupDir || `${dirname(remotePath)}/backups`;
    if (!remotePath) return { output: '备份源路径不能为空', status: 'failed' };
    if (!backupDir) return { output: '备份目录不能为空', status: 'failed' };
    const ts = new Date();
    const backupName = config.nameTemplate
      ? interpolate(config.nameTemplate, { name: basename(remotePath), timestamp: ts.toISOString() })
      : backupRemoteName(basename(remotePath), ts);
    const backupPath = config.strategy === 'tar'
      ? `${backupDir}/${backupName}.tar.gz`
      : `${backupDir}/${backupName}`;

    // 确保备份目录存在
    const mkdir = await execOnConnection(conn, `mkdir -p ${shellQuote(backupDir)}`, 10000);
    if (mkdir.code !== 0) {
      return { output: mkdir.stderr || '创建备份目录失败', status: 'failed' };
    }

    let cmd: string;
    if (config.strategy === 'tar') {
      cmd = `tar -czf ${shellQuote(backupPath)} -C ${shellQuote(dirname(remotePath))} ${shellQuote(basename(remotePath))}`;
    } else if (config.strategy === 'mv') {
      cmd = `mv ${shellQuote(remotePath)} ${shellQuote(backupPath)}`;
    } else {
      cmd = `cp -r ${shellQuote(remotePath)} ${shellQuote(backupPath)}`;
    }
    onLog(`[backup] ${cmd}`);
    const r = await execOnConnection(conn, cmd, 60000);
    onLog(r.stdout || r.stderr || '[backup] done');
    if (r.code !== 0) {
      return { output: r.stderr || `备份命令失败（exit ${r.code}）`, status: 'failed' };
    }

    const verify = await execOnConnection(conn, `test -e ${shellQuote(backupPath)}`, 10000);
    if (verify.code !== 0) {
      return { output: verify.stderr || `备份文件未生成: ${backupPath}`, status: 'failed' };
    }

    // 滚动清理旧备份
    const cleanCmd = `ls -t ${shellQuote(backupDir)}/*.bak-* ${shellQuote(backupDir)}/*.tar.gz 2>/dev/null | tail -n +${config.keepCount + 1} | xargs rm -f 2>/dev/null || true`;
    await execOnConnection(conn, cleanCmd, 10000);

    return { output: r.stdout, status: 'success' };
  }

  /** 上传：SFTP put（支持增量） */
  private async execUpload(
    config: UploadStepConfig,
    target: DeployTarget,
    projectDir: string,
    vars: Record<string, string>,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const connId = config.connectionId || target.connectionId;
    const conn = await findConnection(connId);
    const localPath = resolve(projectDir, interpolate(config.localPath, vars));
    const remotePath = interpolate(config.remotePath || target.remotePath, vars);

    if (!existsSync(localPath)) {
      return { output: `本地文件不存在: ${localPath}`, status: 'failed' };
    }

    const sftp = await getSftp(conn);
    await ensureRemoteDir(sftp, remotePath);

    if (statSync(localPath).isDirectory()) {
      // 目录上传
      const files = collectLocalFiles(localPath);
      onLog(`[upload] ${files.length} 个文件 → ${remotePath}`);
      let uploaded = 0;
      for (const f of files) {
        const dest = `${remotePath.replace(/\/+$/, '')}/${f.rel.replace(/\\/g, '/')}`;
        await ensureRemoteDir(sftp, dirname(dest));
        if (config.mode === 'incremental') {
          // 增量：对比 mtime，跳过未变化的
          try {
            const remoteStat = await sftpStat(sftp, dest);
            if (remoteStat && remoteStat.mtime >= Math.floor(statSync(f.abs).mtimeMs / 1000)) {
              continue;
            }
          } catch {}
        }
        await new Promise<void>((resolveP, reject) => {
          sftp.fastPut(f.abs, dest, (err) => (err ? reject(err) : resolveP()));
        });
        uploaded++;
        if (uploaded % 10 === 0) onLog(`[upload] 已上传 ${uploaded}/${files.length}`);
      }
      onLog(`[upload] 完成: ${uploaded}/${files.length} 个文件`);
    } else {
      // 单文件上传
      onLog(`[upload] ${localPath} → ${remotePath}`);
      const dest = remotePath.endsWith('/') ? `${remotePath}${basename(localPath)}` : remotePath;
      await new Promise<void>((resolveP, reject) => {
        sftp.fastPut(localPath, dest, (err) => (err ? reject(err) : resolveP()));
      });
      onLog('[upload] done');
    }

    if (config.chmod) {
      const conn2 = await getSsh(conn);
      const { sshExec } = await import('./ops-shell.js');
      await sshExec(conn2, `chmod ${config.chmod} ${remotePath}`, 10000);
    }

    return { output: 'upload done', status: 'success' };
  }

  /** 远程执行：SSH exec */
  private async execRemote(
    config: ExecRemoteStepConfig,
    target: DeployTarget,
    vars: Record<string, string>,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const connId = config.connectionId || target.connectionId;
    const conn = await findConnection(connId);
    const cmd = interpolate(config.command, { ...vars, restartScript: target.restartScript });
    const workDir = config.workDir || target.remotePath;
    const fullCmd = workDir ? `cd ${workDir} && ${cmd}` : cmd;
    onLog(`[remote] ${fullCmd}`);
    const r = await execOnConnection(conn, fullCmd, config.timeout || 120000);
    if (r.stdout) onLog(r.stdout);
    if (r.stderr) onLog(r.stderr);
    return { output: r.stdout, status: r.code === 0 ? 'success' : 'failed' };
  }

  /** 本地执行 */
  private async execLocal(
    config: ExecLocalStepConfig,
    projectDir: string,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const workDir = config.workDir ? resolve(projectDir, config.workDir) : projectDir;
    onLog(`[local] ${config.command} (cwd: ${workDir})`);
    const r = await runLocal(config.command, workDir, config.env, config.timeout || 60000, onLog);
    return { output: r.stdout, status: r.code === 0 ? 'success' : 'failed' };
  }

  /** Docker 构建 */
  private async execDockerBuild(
    config: DockerBuildStepConfig,
    projectDir: string,
    vars: Record<string, string>,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const tag = interpolate(config.tag, vars);
    const dockerfile = config.dockerfile || 'Dockerfile';
    const context = config.context || '.';
    const buildArgs = config.buildArgs
      ? Object.entries(config.buildArgs).map(([k, v]) => `--build-arg ${k}=${v}`).join(' ')
      : '';
    const cmd = `docker build -t ${tag} -f ${dockerfile} ${buildArgs} ${context}`;
    onLog(`[docker-build] ${cmd}`);
    const r = await runLocal(cmd, projectDir, undefined, 600000, onLog);
    return { output: r.stdout, status: r.code === 0 ? 'success' : 'failed' };
  }

  /** Docker 推送 */
  private async execDockerPush(
    config: DockerPushStepConfig,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const image = config.registry ? `${config.registry}/${config.image}` : config.image;
    const cmd = `docker push ${image}`;
    onLog(`[docker-push] ${cmd}`);
    const r = await runLocal(cmd, process.cwd(), undefined, 600000, onLog);
    return { output: r.stdout, status: r.code === 0 ? 'success' : 'failed' };
  }

  /** 通知 */
  private async execNotify(
    config: NotifyStepConfig,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    onLog(`[notify] ${config.type} → ${config.url}`);
    try {
      const resp = await fetch(config.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: config.template || '部署完成' }),
      });
      return { output: `notify ${resp.status}`, status: resp.ok ? 'success' : 'failed' };
    } catch (e) {
      return { output: (e as Error).message, status: 'failed' };
    }
  }

  /** 自定义步骤 */
  private async execCustom(
    config: CustomStepConfig,
    projectDir: string,
    onLog: (line: string) => void,
  ): Promise<{ output: string; status: StepStatus }> {
    const workDir = config.workDir ? resolve(projectDir, config.workDir) : projectDir;
    onLog(`[custom] ${config.command}`);
    const r = await runLocal(config.command, workDir, config.env, 300000, onLog);
    return { output: r.stdout, status: r.code === 0 ? 'success' : 'failed' };
  }
}

// SFTP stat 辅助
async function sftpStat(sftp: SFTPWrapper, path: string): Promise<{ mtime: number } | null> {
  return new Promise((resolveP) => {
    sftp.stat(path, (err, stats) => {
      if (err) resolveP(null);
      else resolveP({ mtime: stats.mtime });
    });
  });
}

// ============================================================
// 工具定义（供 CICD 智能体使用）
// ============================================================
function textResult(text: string): McpCallResult {
  return { content: [{ type: 'text' as const, text }] } as McpCallResult;
}

export function makeCicdTools(): BuiltInTool[] {
  return [
    {
      name: 'cicd_list_pipelines',
      description: '列出所有 CI/CD 流水线（可选按项目目录过滤）',
      inputSchema: {
        type: 'object',
        properties: {
          projectDir: { type: 'string', description: '项目目录（可选过滤）' },
        },
      },
      execute: async (args) => {
        const list = await loadPipelines();
        const filtered = args.projectDir
          ? list.filter((p) => p.projectDir === String(args.projectDir))
          : list;
        return textResult(JSON.stringify(filtered.map((p) => ({
          id: p.id, name: p.name, projectDir: p.projectDir,
          buildType: p.buildType, steps: p.steps.length, targets: p.targets.length,
        })), null, 2));
      },
    },
    {
      name: 'cicd_create_pipeline',
      description: '创建 CI/CD 流水线。需要指定名称、项目目录、构建类型、步骤和部署目标。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '流水线名称' },
          projectDir: { type: 'string', description: '项目目录（绝对路径）' },
          buildType: { type: 'string', description: '构建类型: maven-jar/maven-scattered/gradle-jar/npm-build/docker-image/custom-command' },
          template: { type: 'string', description: '预设模板 ID（可选，使用模板则 steps 可省略）: jar-deploy/scattered-deploy/docker-deploy/direct-run/fullstack-deploy' },
          steps: { type: 'array', description: '步骤列表（JSON 数组，不传则用模板）' },
          targets: { type: 'array', description: '部署目标列表（JSON 数组）' },
        },
        required: ['name', 'projectDir'],
      },
      execute: async (args) => {
        const now = Date.now();
        let steps = args.steps as PipelineStep[] | undefined;
        let buildType = args.buildType as BuildType | undefined;

        if (args.template && PIPELINE_TEMPLATES[args.template as string]) {
          const tpl = PIPELINE_TEMPLATES[args.template as string];
          if (!steps) steps = tpl.steps;
          if (!buildType) buildType = tpl.buildType;
        }
        if (!steps) steps = [];
        if (!buildType) buildType = 'custom-command';

        const pipeline: CicdPipeline = {
          id: makeId('pipeline'),
          name: String(args.name),
          projectDir: String(args.projectDir),
          buildType,
          steps,
          targets: (args.targets as DeployTarget[]) || [],
          trigger: 'manual',
          createdAt: now,
          updatedAt: now,
        };
        const list = await loadPipelines();
        list.push(pipeline);
        await savePipelines(list);
        return textResult(`流水线已创建: ${pipeline.id} (${pipeline.name})`);
      },
    },
    {
      name: 'cicd_update_pipeline',
      description: '更新 CI/CD 流水线（步骤、目标、名称等）',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '流水线 ID' },
          name: { type: 'string' },
          steps: { type: 'array' },
          targets: { type: 'array' },
        },
        required: ['id'],
      },
      execute: async (args) => {
        const list = await loadPipelines();
        const p = list.find((x) => x.id === args.id);
        if (!p) return textResult('流水线不存在');
        if (args.name) p.name = String(args.name);
        if (args.steps) p.steps = args.steps as PipelineStep[];
        if (args.targets) p.targets = args.targets as DeployTarget[];
        p.updatedAt = Date.now();
        await savePipelines(list);
        return textResult(`流水线已更新: ${p.id}`);
      },
    },
    {
      name: 'cicd_delete_pipeline',
      description: '删除 CI/CD 流水线',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      execute: async (args) => {
        const list = await loadPipelines();
        const filtered = list.filter((p) => p.id !== args.id);
        await savePipelines(filtered);
        return textResult(`已删除: ${args.id}`);
      },
    },
    {
      name: 'cicd_run_pipeline',
      description: '执行 CI/CD 流水线（打包→备份→上传→重启→健康检查）。生产连接的发布必须先由人工在审批队列中批准；模型不能自行确认。',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '流水线 ID' },
          targetId: { type: 'string', description: '部署目标 ID（不传则用第一个目标）' },
        },
        required: ['id'],
      },
      execute: async (args) => {
        const list = await loadPipelines();
        const pipeline = list.find((p) => p.id === args.id);
        if (!pipeline) return textResult('流水线不存在');
        const target = args.targetId
          ? pipeline.targets.find((t) => t.id === args.targetId)
          : pipeline.targets[0];
        if (!target) return textResult('未配置部署目标');
        let context: Awaited<ReturnType<typeof releaseApprovalContext>>;
        try {
          context = await releaseApprovalContext(pipeline, target);
        } catch (e) {
          return textResult(`发布配置无效：${(e as Error).message}`);
        }
        const { conn, subject } = context;
        let approvalId: string | undefined;
        if (isProductionTag(conn.tag)) {
          const gate = await consumeManualApproval(conn, subject, '生产发布');
          if (gate.blocked) return textResult(gate.blocked);
          approvalId = gate.approvalId;
        }

        await auditOpsEvent('cicd.release.start', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}${approvalId ? `（审批 ${approvalId}）` : ''}`,
          ok: true,
        });
        const executor = new PipelineExecutor();
        const logs: string[] = [];
        const run = await executor.execute(pipeline, target, 'ai-assistant', (event) => {
          if (event.type === 'step-start') logs.push(`▶ ${event.stepName}`);
          else if (event.type === 'step-finish') logs.push(`  → ${event.status} (${event.duration}ms)`);
          else if (event.type === 'run-finish') logs.push(`\n结果: ${event.status}`);
        }, { approvalId });
        await auditOpsEvent('cicd.release.finish', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}: ${run.status}${run.rolledBack ? '（已回滚）' : ''}`,
          ok: run.status === 'success',
        });

        return textResult([
          `流水线: ${pipeline.name}`,
          `目标: ${target.name}`,
          `状态: ${run.status}`,
          ...(run.rolledBack ? ['回滚: 已执行成功'] : []),
          `耗时: ${((run.finishedAt || 0) - run.startedAt) / 1000}s`,
          ...logs,
        ].join('\n'));
      },
    },
    {
      name: 'cicd_list_runs',
      description: '列出流水线执行历史',
      inputSchema: {
        type: 'object',
        properties: {
          pipelineId: { type: 'string', description: '流水线 ID（可选过滤）' },
          limit: { type: 'number', description: '返回条数，默认 20' },
        },
      },
      execute: async (args) => {
        const runs = await loadRuns();
        const filtered = args.pipelineId
          ? runs.filter((r) => r.pipelineId === args.pipelineId)
          : runs;
        const limit = (args.limit as number) || 20;
        return textResult(JSON.stringify(filtered.slice(-limit).map((r) => ({
          id: r.id, pipelineName: r.pipelineName, targetName: r.targetName,
          status: r.status, rolledBack: r.rolledBack === true, startedAt: r.startedAt, finishedAt: r.finishedAt,
        })), null, 2));
      },
    },
    {
      name: 'cicd_get_run',
      description: '获取执行详情（含步骤结果和日志）',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
      execute: async (args) => {
        const runs = await loadRuns();
        const run = runs.find((r) => r.id === args.id);
        if (!run) return textResult('执行记录不存在');
        return textResult(JSON.stringify(run, null, 2));
      },
    },
    {
      name: 'cicd_detect_project',
      description: '检测项目类型，推荐构建类型和流水线模板',
      inputSchema: {
        type: 'object',
        properties: { projectDir: { type: 'string' } },
        required: ['projectDir'],
      },
      execute: async (args) => {
        const result = detectProject(String(args.projectDir));
        return textResult(JSON.stringify(result, null, 2));
      },
    },
    {
      name: 'cicd_list_templates',
      description: '列出可用的流水线预设模板',
      inputSchema: { type: 'object' },
      execute: async () => {
        const templates = Object.entries(PIPELINE_TEMPLATES).map(([id, tpl]) => ({
          id, name: tpl.name, description: tpl.description, buildType: tpl.buildType,
          steps: tpl.steps.length,
        }));
        return textResult(JSON.stringify(templates, null, 2));
      },
    },
  ];
}

// ============================================================
// 插件入口模块
// ============================================================
export const cicdModule: PluginModule = {
  activate(ctx) {
    storage = ctx.storage;
    // 注册工具
    for (const tool of makeCicdTools()) {
      ctx.registerTool(tool);
    }
    // 注册后端路由
    ctx.registerBackendRoute((app) => {
      const r = app as {
        get: (path: string, handler: (req: unknown, res: unknown) => void) => void;
        post: (path: string, handler: (req: unknown, res: unknown) => void) => void;
        put: (path: string, handler: (req: unknown, res: unknown) => void) => void;
        delete: (path: string, handler: (req: unknown, res: unknown) => void) => void;
      };

      // 列出流水线
      r.get('/pipelines', async (_req, res) => {
        const list = await loadPipelines();
        (res as { json: (d: unknown) => void }).json({ data: list });
      });

      // 创建流水线
      r.post('/pipelines', async (req, res) => {
        const body = (req as { body: Record<string, unknown> }).body;
        const now = Date.now();
        let steps = body.steps as PipelineStep[] | undefined;
        let buildType = body.buildType as BuildType | undefined;
        if (body.template && PIPELINE_TEMPLATES[body.template as string]) {
          const tpl = PIPELINE_TEMPLATES[body.template as string];
          if (!steps) steps = JSON.parse(JSON.stringify(tpl.steps));
          if (!buildType) buildType = tpl.buildType;
        }
        const pipeline: CicdPipeline = {
          id: makeId('pipeline'),
          name: String(body.name || '未命名'),
          projectDir: String(body.projectDir || ''),
          buildType: buildType || 'custom-command',
          steps: steps || [],
          targets: (body.targets as DeployTarget[]) || [],
          trigger: (body.trigger as CicdPipeline['trigger']) || 'manual',
          preBuild: body.preBuild as string | undefined,
          postDeploy: body.postDeploy as string | undefined,
          createdAt: now,
          updatedAt: now,
        };
        const list = await loadPipelines();
        list.push(pipeline);
        await savePipelines(list);
        (res as { json: (d: unknown) => void }).json({ data: pipeline });
      });

      // 更新流水线
      r.put('/pipelines/:id', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const body = (req as { body: Record<string, unknown> }).body;
        const list = await loadPipelines();
        const p = list.find((x) => x.id === id);
        if (!p) { (res as { status: (n: number) => { json: (d: unknown) => void } }).status(404).json({ error: '不存在' }); return; }
        Object.assign(p, body, { updatedAt: Date.now() });
        await savePipelines(list);
        (res as { json: (d: unknown) => void }).json({ data: p });
      });

      // 删除流水线
      r.delete('/pipelines/:id', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const list = await loadPipelines();
        await savePipelines(list.filter((p) => p.id !== id));
        (res as { json: (d: unknown) => void }).json({ ok: true });
      });

      // 发布前预检：无副作用，供界面在真正执行前查看阻断项。
      r.get('/pipelines/:id/preflight', async (req, res) => {
        const params = (req as { params: { id: string }; query?: { targetId?: string } }).params;
        const query = (req as { query?: { targetId?: string } }).query || {};
        const list = await loadPipelines();
        const pipeline = list.find((item) => item.id === params.id);
        const out = res as { status: (n: number) => { json: (d: unknown) => void }; json: (d: unknown) => void };
        if (!pipeline) {
          out.status(404).json({ error: '流水线不存在' });
          return;
        }
        const target = query.targetId
          ? pipeline.targets.find((item) => item.id === query.targetId)
          : pipeline.targets[0];
        if (!target) {
          out.status(404).json({ error: '部署目标不存在' });
          return;
        }
        const result = await preflightForRelease(pipeline, target);
        out.json({ data: result });
      });

      // 生产发布先领取一条与完整计划绑定的待审批记录。UI 在用户确认后显式批准，
      // 然后调用 /run；模型工具没有这个“直接批准”入口。
      r.post('/pipelines/:id/approval', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const body = (req as { body: { targetId?: string; action?: 'release' | 'rollback' } }).body || {};
        const list = await loadPipelines();
        const pipeline = list.find((p) => p.id === id);
        if (!pipeline) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(404).json({ error: '流水线不存在' });
          return;
        }
        const target = body.targetId
          ? pipeline.targets.find((t) => t.id === body.targetId)
          : pipeline.targets[0];
        if (!target) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(400).json({ error: '未配置部署目标' });
          return;
        }
        try {
          if (body.action === 'rollback') {
            const { conn, subject } = await rollbackApprovalContext(pipeline, target);
            if (!isProductionTag(conn.tag)) {
              (res as { json: (d: unknown) => void }).json({ data: { required: false } });
              return;
            }
            const approval = await requestManualApproval(conn, subject, '生产回滚');
            (res as { json: (d: unknown) => void }).json({ data: { required: true, approval } });
            return;
          }
          const { conn, subject } = await releaseApprovalContext(pipeline, target);
          if (!isProductionTag(conn.tag)) {
            (res as { json: (d: unknown) => void }).json({ data: { required: false } });
            return;
          }
          const approval = await requestManualApproval(conn, subject, '生产发布');
          (res as { json: (d: unknown) => void }).json({ data: { required: true, approval } });
        } catch (e) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(400).json({ error: (e as Error).message });
        }
      });

      // 执行流水线（SSE 进度推送）
      r.post('/pipelines/:id/run', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const body = (req as { body: { targetId?: string } }).body;

        const list = await loadPipelines();
        const pipeline = list.find((p) => p.id === id);
        if (!pipeline) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(404).json({ error: '流水线不存在' });
          return;
        }
        const target = body.targetId
          ? pipeline.targets.find((t) => t.id === body.targetId)
          : pipeline.targets[0];
        if (!target) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(400).json({ error: '未配置部署目标' });
          return;
        }

        let approvalId: string | undefined;
        let conn: StoredConnection;
        try {
          const context = await releaseApprovalContext(pipeline, target);
          conn = context.conn;
          if (isProductionTag(conn.tag)) {
            const gate = await consumeManualApproval(conn, context.subject, '生产发布');
            if (gate.blocked) {
              (res as { status: (n: number) => { json: (d: unknown) => void } }).status(428).json({
                error: gate.blocked,
                approvalId: gate.approvalId,
              });
              return;
            }
            approvalId = gate.approvalId;
          }
        } catch (e) {
          (res as { status: (n: number) => { json: (d: unknown) => void } }).status(400).json({ error: (e as Error).message });
          return;
        }

        const resSSE = res as {
          setHeader: (k: string, v: string) => void;
          write: (d: string) => void;
          end: () => void;
        };
        resSSE.setHeader('Content-Type', 'text/event-stream');
        resSSE.setHeader('Cache-Control', 'no-cache');
        resSSE.setHeader('Connection', 'keep-alive');

        await auditOpsEvent('cicd.release.start', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}${approvalId ? `（审批 ${approvalId}）` : ''}`,
          ok: true,
        });
        const executor = new PipelineExecutor();
        const run = await executor.execute(pipeline, target, 'user', (event) => {
          resSSE.write(`data: ${JSON.stringify(event)}\n\n`);
        }, { approvalId });
        await auditOpsEvent('cicd.release.finish', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}: ${run.status}${run.rolledBack ? '（已回滚）' : ''}`,
          ok: run.status === 'success',
        });
        resSSE.write(`data: ${JSON.stringify({ type: 'complete', run })}\n\n`);
        resSSE.end();
      });

      // 手工回滚：生产连接必须持有与本次回滚计划一致的人工审批。
      r.post('/pipelines/:id/rollback', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const body = (req as { body: { targetId?: string } }).body || {};
        const out = res as { status: (n: number) => { json: (d: unknown) => void }; json: (d: unknown) => void };
        const pipeline = (await loadPipelines()).find((item) => item.id === id);
        if (!pipeline) {
          out.status(404).json({ error: '流水线不存在' });
          return;
        }
        const target = body.targetId
          ? pipeline.targets.find((item) => item.id === body.targetId)
          : pipeline.targets[0];
        if (!target) {
          out.status(400).json({ error: '未配置部署目标' });
          return;
        }
        let conn: StoredConnection;
        let approvalId: string | undefined;
        try {
          const context = await rollbackApprovalContext(pipeline, target);
          conn = context.conn;
          if (isProductionTag(conn.tag)) {
            const gate = await consumeManualApproval(conn, context.subject, '生产回滚');
            if (gate.blocked) {
              out.status(428).json({ error: gate.blocked, approvalId: gate.approvalId });
              return;
            }
            approvalId = gate.approvalId;
          }
        } catch (error) {
          out.status(400).json({ error: (error as Error).message });
          return;
        }
        await auditOpsEvent('cicd.rollback.start', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}${approvalId ? `（审批 ${approvalId}）` : ''}`,
          ok: true,
        });
        const run = await new PipelineExecutor().executeRollback(
          pipeline,
          target,
          'user',
          () => {},
          { approvalId },
        );
        await auditOpsEvent('cicd.rollback.finish', {
          connection: conn.name,
          detail: `${pipeline.name} → ${target.name}: ${run.status}`,
          ok: run.status === 'success',
        });
        out.json({ data: run });
      });

      // 执行历史
      r.get('/runs', async (req, res) => {
        const query = (req as { query: { pipelineId?: string; limit?: string } }).query;
        const runs = await loadRuns();
        const filtered = query.pipelineId
          ? runs.filter((r) => r.pipelineId === query.pipelineId)
          : runs;
        const limit = parseInt(query.limit || '20', 10);
        (res as { json: (d: unknown) => void }).json({ data: filtered.slice(-limit) });
      });

      // 执行详情
      r.get('/runs/:id', async (req, res) => {
        const id = (req as { params: { id: string } }).params.id;
        const runs = await loadRuns();
        const run = runs.find((r) => r.id === id);
        if (!run) { (res as { status: (n: number) => { json: (d: unknown) => void } }).status(404).json({ error: '不存在' }); return; }
        (res as { json: (d: unknown) => void }).json({ data: run });
      });

      // 模板列表
      r.get('/templates', async (_req, res) => {
        (res as { json: (d: unknown) => void }).json({ data: PIPELINE_TEMPLATES });
      });

      // 项目检测
      r.get('/detect', async (req, res) => {
        const dir = (req as { query: { dir: string } }).query.dir;
        const result = detectProject(dir);
        (res as { json: (d: unknown) => void }).json({ data: result });
      });

      // 获取 ops-shell 连接列表（供前端选择部署目标连接）
      r.get('/connections', async (_req, res) => {
        const conns = await loadConnections();
        (res as { json: (d: unknown) => void }).json({
          data: conns.map((c) => ({ id: c.id, name: c.name, host: c.host, type: c.type, tag: c.tag })),
        });
      });
    });

    ctx.log('CICD 流水线插件已激活');
  },
};
