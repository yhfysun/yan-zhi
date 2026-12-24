import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import type {
  CicdArtifactFingerprint,
  CicdPipeline,
  CicdReleaseSnapshot,
  DeployTarget,
  PipelineStep,
} from '@yan-zhi/shared';

const SECRET_KEY_RE = /(password|passwd|token|secret|api[_-]?key|private[_-]?key|authorization)/i;

export function redactCicdText(value: string): string {
  return String(value ?? '')
    .replace(/\b(password|passwd|token|secret|api[_-]?key)(\s*[:=]\s*)([^\s'"]+)/gi, '$1$2***')
    .replace(/(Authorization\s*:\s*Bearer\s+)\S+/gi, '$1***');
}

export function redactCicdValue(value: unknown, keyHint = ''): unknown {
  if (SECRET_KEY_RE.test(keyHint) && typeof value === 'string') return '***';
  if (typeof value === 'string') return redactCicdText(value);
  if (Array.isArray(value)) return value.map((item) => redactCicdValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      SECRET_KEY_RE.test(key) && typeof item === 'string' ? '***' : redactCicdValue(item, key),
    ]));
  }
  return value;
}

export function snapshotSteps(steps: PipelineStep[]): PipelineStep[] {
  const redacted = redactCicdValue(steps) as PipelineStep[];
  for (const step of redacted) {
    const config = step.config as unknown as Record<string, unknown>;
    if (config && typeof config.env === 'object' && config.env && !Array.isArray(config.env)) {
      config.env = Object.fromEntries(Object.keys(config.env as Record<string, unknown>).map((key) => [key, '***']));
    }
  }
  return redacted;
}

export function snapshotPipeline(pipeline: CicdPipeline): CicdReleaseSnapshot['pipeline'] {
  return {
    id: pipeline.id,
    name: pipeline.name,
    projectDir: pipeline.projectDir,
    buildType: pipeline.buildType,
    trigger: pipeline.trigger,
    preBuild: pipeline.preBuild ? redactCicdText(pipeline.preBuild) : undefined,
    postDeploy: pipeline.postDeploy ? redactCicdText(pipeline.postDeploy) : undefined,
    steps: snapshotSteps(pipeline.steps),
  };
}

export function snapshotTarget(
  target: DeployTarget,
  expectedVersion?: string,
): CicdReleaseSnapshot['target'] {
  const { env, ...rest } = target;
  const redacted = redactCicdValue(rest) as Omit<DeployTarget, 'env'>;
  return {
    ...redacted,
    expectedVersion,
    envKeys: Object.keys(env || {}).sort(),
  };
}

export function summarizeGitStatus(stdout: string): {
  dirty: boolean;
  statusSummary?: string;
} {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => redactCicdText(line.trimEnd()))
    .filter(Boolean);
  if (!lines.length) return { dirty: false };
  const summary = lines.slice(0, 20).join('; ');
  return {
    dirty: true,
    statusSummary: summary.length > 500 ? `${summary.slice(0, 497)}...` : summary,
  };
}

/** 版本探测命令通常可能先输出日志或分隔线，取最后一行非空输出作为实际版本。 */
export function extractActualVersion(stdout: string): string {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] || '').slice(0, 300);
}

export async function sha256File(filePath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(hash.digest('hex')));
  });
}

export async function fingerprintArtifacts(paths: string[]): Promise<CicdArtifactFingerprint[]> {
  const unique = Array.from(new Set(paths.map((item) => String(item || '').trim()).filter(Boolean)));
  const results: CicdArtifactFingerprint[] = [];
  for (const filePath of unique) {
    try {
      const stat = statSync(filePath);
      if (!stat.isFile()) continue;
      results.push({
        path: filePath,
        size: stat.size,
        sha256: await sha256File(filePath),
      });
    } catch {
      // 已被清理或不是文件的构建中间产物不写入指纹。
    }
  }
  return results;
}

export function detectedBuildToolCommand(buildType: CicdPipeline['buildType']): string | null {
  if (buildType.startsWith('maven')) return 'mvn';
  if (buildType.startsWith('gradle')) return 'gradle';
  if (buildType === 'npm-build') return 'npm';
  if (buildType === 'docker-image') return 'docker';
  return null;
}
