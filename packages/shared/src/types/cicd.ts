// CI/CD 流水线类型定义（前后端共享）

/** 步骤类型 */
export type StepType =
  | 'build'
  | 'backup'
  | 'upload'
  | 'exec-remote'
  | 'exec-local'
  | 'docker-build'
  | 'docker-push'
  | 'notify'
  | 'custom';

/** 打包子类型 */
export type BuildType =
  | 'maven-jar'
  | 'maven-war'
  | 'maven-scattered'
  | 'gradle-jar'
  | 'npm-build'
  | 'docker-image'
  | 'custom-command';

/** 备份策略 */
export type BackupStrategy = 'copy' | 'mv' | 'tar';

/** 上传模式 */
export type UploadMode = 'overwrite' | 'incremental' | 'skip-if-exists';

/** 流水线触发方式 */
export type TriggerType = 'manual' | 'on-commit' | 'scheduled';

/** 步骤状态 */
export type StepStatus = 'pending' | 'running' | 'success' | 'failed' | 'skipped';

/** 运行状态 */
export type RunStatus = 'running' | 'success' | 'failed' | 'cancelled';
export type CicdRunAction = 'release' | 'rollback';

/** 打包步骤配置 */
export interface BuildStepConfig {
  buildType: BuildType;
  workDir?: string;
  command?: string;
  args?: string[];
  artifact: string;
  preCommand?: string;
  env?: Record<string, string>;
}

/** 备份步骤配置 */
export interface BackupStepConfig {
  connectionId: string;
  remotePath: string;
  backupDir: string;
  strategy: BackupStrategy;
  keepCount: number;
  nameTemplate?: string;
}

/** 上传步骤配置 */
export interface UploadStepConfig {
  connectionId: string;
  localPath: string;
  remotePath: string;
  mode: UploadMode;
  incrementalBase?: string;
  chmod?: string;
}

/** 远程执行步骤配置 */
export interface ExecRemoteStepConfig {
  connectionId: string;
  command: string;
  timeout?: number;
  workDir?: string;
}

/** 本地执行步骤配置 */
export interface ExecLocalStepConfig {
  command: string;
  workDir?: string;
  timeout?: number;
  env?: Record<string, string>;
}

/** Docker 构建步骤配置 */
export interface DockerBuildStepConfig {
  dockerfile?: string;
  context: string;
  tag: string;
  buildArgs?: Record<string, string>;
}

/** Docker 推送步骤配置 */
export interface DockerPushStepConfig {
  image: string;
  registry?: string;
  username?: string;
  password?: string;
}

/** 通知步骤配置 */
export interface NotifyStepConfig {
  type: 'webhook' | 'dingtalk' | 'feishu' | 'email';
  url: string;
  template?: string;
  onlyOnFailure?: boolean;
}

/** 自定义步骤配置 */
export interface CustomStepConfig {
  command: string;
  workDir?: string;
  env?: Record<string, string>;
}

/** 步骤配置联合类型 */
export type StepConfig =
  | BuildStepConfig
  | BackupStepConfig
  | UploadStepConfig
  | ExecRemoteStepConfig
  | ExecLocalStepConfig
  | DockerBuildStepConfig
  | DockerPushStepConfig
  | NotifyStepConfig
  | CustomStepConfig;

/** 单个步骤定义 */
export interface PipelineStep {
  id: string;
  type: StepType;
  name: string;
  config: StepConfig;
  enabled: boolean;
  continueOnError: boolean;
  condition?: string;
}

/** 部署目标环境 */
export interface DeployTarget {
  id: string;
  name: string;
  connectionId: string;
  remotePath: string;
  restartScript: string;
  /** 发布后健康检查命令；失败时本次发布判为失败。 */
  healthCheckCommand?: string;
  /** 发布后读取线上实际版本的单行命令。 */
  versionCheckCommand?: string;
  /** 期望版本，支持 ${version}/${gitCommit}/${gitShort} 变量；缺省使用本次 Git 提交。 */
  expectedVersion?: string;
  /** 健康检查失败时使用的回滚命令。 */
  rollbackCommand?: string;
  /** true = 健康检查失败后自动执行 rollbackCommand。 */
  autoRollback?: boolean;
  env?: Record<string, string>;
}

/** 发布项目：构建命令与产物提示（可由 detectProject 推荐、用户可改） */
export interface ReleaseProjectBuildHint {
  command?: string;
  artifact?: string;
}

/**
 * 发布项目（four-mode-workspace 7b）：把「本地目录 + 部署目标 + 流水线」绑成一个可复用对象。
 * 存 ops-shell 插件的 plugin_storage（key=`release-projects`），与 pipelines/runs 同思路。
 * ★ 部署目标复用 `DeployTarget`，不建第二套服务器模型；connectionId 指向 ops-shell 连接。
 */
export interface ReleaseProject {
  id: string;
  name: string;
  description?: string;
  /** 本地项目根目录（绝对路径） */
  localDir: string;
  /** detectProject() 的结果快照（创建/重新检测时写入） */
  techStack?: ProjectDetectResult;
  buildHint?: ReleaseProjectBuildHint;
  targets: DeployTarget[];
  /** 关联的 CicdPipeline id（复用现有流水线） */
  pipelineIds: string[];
  /** 归属空间（复用现有空间隔离） */
  spaceId?: string;
  createdAt: number;
  updatedAt: number;
}

/** 流水线定义 */
export interface CicdPipeline {
  id: string;
  name: string;
  projectDir: string;
  buildType: BuildType;
  steps: PipelineStep[];
  targets: DeployTarget[];
  trigger: TriggerType;
  preBuild?: string;
  postDeploy?: string;
  createdAt: number;
  updatedAt: number;
}

/** 步骤执行结果 */
export interface StepResult {
  stepId: string;
  stepName: string;
  status: StepStatus;
  startedAt?: number;
  finishedAt?: number;
  duration?: number;
  output?: string;
  error?: string;
}

/** 流水线执行记录 */
export interface CicdRun {
  id: string;
  /** 本次运行动作；旧记录缺省按 release 处理。 */
  action?: CicdRunAction;
  pipelineId: string;
  pipelineName: string;
  targetId: string;
  targetName: string;
  /** 生产发布使用的人工审批记录 id（非生产为空）。 */
  approvalId?: string;
  /** 健康检查失败后是否已成功执行回滚。 */
  rolledBack?: boolean;
  /** 本次发布冻结的不可变快照。 */
  snapshot?: CicdReleaseSnapshot;
  /** 版本核验的期望值与实际值。 */
  expectedVersion?: string;
  actualVersion?: string;
  versionVerified?: boolean;
  status: RunStatus;
  startedAt: number;
  finishedAt?: number;
  currentStep?: string;
  stepResults: StepResult[];
  triggeredBy: string;
  logs: RunLogEntry[];
}

export interface CicdArtifactFingerprint {
  path: string;
  size: number;
  sha256: string;
}

export interface CicdReleaseSnapshot {
  schemaVersion: 1;
  capturedAt: number;
  pipeline: {
    id: string;
    name: string;
    projectDir: string;
    buildType: BuildType;
    trigger: TriggerType;
    preBuild?: string;
    postDeploy?: string;
    steps: PipelineStep[];
  };
  target: Omit<DeployTarget, 'env'> & { envKeys: string[] };
  git: {
    branch?: string;
    commit?: string;
    dirty?: boolean;
    statusSummary?: string;
  };
  toolVersions: Record<string, string>;
  envKeys: string[];
  artifacts: CicdArtifactFingerprint[];
  expectedVersion?: string;
}

export interface CicdPreflightCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface CicdPreflightResult {
  ok: boolean;
  checkedAt: number;
  checks: CicdPreflightCheck[];
}

/** 运行日志条目 */
export interface RunLogEntry {
  stepId: string;
  stepName: string;
  log: string;
  status: StepStatus;
  duration: number;
}

/** SSE 进度事件 */
export interface ProgressEvent {
  runId: string;
  type: 'step-start' | 'step-log' | 'step-finish' | 'run-finish';
  stepId?: string;
  stepName?: string;
  status?: StepStatus | RunStatus;
  log?: string;
  error?: string;
  duration?: number;
  timestamp: number;
}

/** 预设模板 */
export interface PipelineTemplate {
  name: string;
  description: string;
  buildType: BuildType;
  steps: PipelineStep[];
}

/** 项目类型检测结果 */
export interface ProjectDetectResult {
  buildType: BuildType;
  buildTool: 'maven' | 'gradle' | 'npm' | 'docker' | 'unknown';
  hasDockerfile: boolean;
  hasPomXml: boolean;
  hasGradle: boolean;
  hasPackageJson: boolean;
  isSpringBoot: boolean;
  recommendedTemplate: string;
}
