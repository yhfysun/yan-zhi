/**
 * 外部编码 Agent CLI 的 provider 描述与启动参数。
 *
 * 这里只放可测试的纯逻辑：命令探测、能力声明、参数构造、JSONL 用量/文本提取。
 * 真正的子进程生命周期与任务事件由 agent-cli-runtime.mjs 负责。
 */
import { spawn } from 'node:child_process';

export const CLI_PROVIDERS = ['codex', 'claude', 'opencode'];

const PROVIDER_SPECS = {
  codex: {
    id: 'codex',
    label: 'Codex CLI',
    command: 'codex',
    capabilities: {
      structuredOutput: true,
      liveInput: false,
      resume: false,
      usage: 'provider-reported',
      prompts: 'brief-file',
      sandbox: ['read-only', 'workspace-write'],
    },
  },
  claude: {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    capabilities: {
      structuredOutput: true,
      liveInput: false,
      resume: false,
      usage: 'provider-reported',
      prompts: 'positional',
      sandbox: ['read-only', 'workspace-write'],
    },
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    command: 'opencode',
    capabilities: {
      structuredOutput: true,
      liveInput: false,
      resume: false,
      usage: 'best-effort',
      prompts: 'positional',
      sandbox: ['workspace-write'],
    },
  },
};

export function normalizeProvider(value) {
  const id = String(value || '').trim().toLowerCase();
  return CLI_PROVIDERS.includes(id) ? id : '';
}

export function getProviderSpec(provider, commandName) {
  const id = normalizeProvider(provider);
  if (!id) return null;
  const spec = PROVIDER_SPECS[id];
  return {
    ...spec,
    command: String(commandName || spec.command || id).trim() || spec.command,
    capabilities: { ...spec.capabilities },
  };
}

export function buildCliProbeArgs() {
  return ['--version'];
}

export function buildProviderLaunch(provider, input) {
  const spec = getProviderSpec(provider, input?.commandName);
  if (!spec) throw new Error(`不支持的 Agent CLI provider：${provider}`);
  const prompt = String(input?.prompt || '').trim();
  if (!prompt) throw new Error('Agent 任务提示词不能为空');
  const model = String(input?.model || '').trim();
  const permissionMode = input?.permissionMode === 'read-only' ? 'read-only' : 'workspace-write';
  const fixedArgs = Array.isArray(input?.fixedArgs)
    ? input.fixedArgs.map((item) => String(item)).filter(Boolean)
    : [];

  if (spec.id === 'codex') {
    // codex exec 是非交互的：所有需要人工批准的请求都会被自动拒绝。工作区可写模式
    // 使用 provider 自带沙箱，因此显式关闭 approval prompt，让沙箱内命令可稳定执行。
    const args = [
      'exec',
      ...(input?.cwd ? ['-C', String(input.cwd)] : []),
      '-c', 'approval_policy="never"',
      '-s', permissionMode,
      '--ephemeral',
      '--json',
    ];
    if (model) args.push('-m', model);
    args.push(prompt);
    return { command: spec.command, args: [...fixedArgs, ...args], permissionMode };
  }

  if (spec.id === 'claude') {
    const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose'];
    if (model) args.push('--model', model);
    args.push('--permission-mode', permissionMode === 'read-only' ? 'plan' : 'acceptEdits');
    return { command: spec.command, args: [...fixedArgs, ...args], permissionMode };
  }

  const args = ['run', '--format', 'json'];
  if (model) args.push('--model', model);
  args.push(prompt);
  return { command: spec.command, args: [...fixedArgs, ...args], permissionMode };
}

export function probeCliProvider(provider, options = {}) {
  const spec = getProviderSpec(provider, options.commandName);
  if (!spec) {
    return Promise.resolve({
      provider,
      available: false,
      command: '',
      version: '',
      error: `不支持的 provider：${provider}`,
    });
  }
  const timeoutMs = Math.max(500, Math.min(Number(options.timeoutMs) || 4000, 15000));
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child?.kill(); } catch { /* ignore */ }
      finish({
        provider: spec.id,
        available: false,
        command: spec.command,
        version: '',
        error: '版本探测超时',
      });
    }, timeoutMs);
    try {
      child = spawn(spec.command, buildCliProbeArgs(), {
        cwd: options.cwd || process.cwd(),
        env: options.env || process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish({
        provider: spec.id,
        available: false,
        command: spec.command,
        version: '',
        error: String(error?.message || error),
      });
      return;
    }
    child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', (error) => {
      finish({
        provider: spec.id,
        available: false,
        command: spec.command,
        version: '',
        error: String(error?.message || error),
      });
    });
    child.on('close', (code) => {
      const text = `${stdout}\n${stderr}`.trim();
      const version = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
      finish({
        provider: spec.id,
        available: code === 0,
        command: spec.command,
        version: version.slice(0, 200),
        ...(code === 0 ? {} : { error: `退出码 ${code}` }),
      });
    });
  });
}

export async function probeCliProviders(options = {}) {
  const providers = Array.isArray(options.providers) && options.providers.length
    ? options.providers
    : CLI_PROVIDERS;
  const results = await Promise.all(providers.map((provider) => probeCliProvider(provider, options)));
  const byProvider = new Map();
  for (const result of results) {
    const spec = getProviderSpec(result.provider);
    byProvider.set(result.provider, {
      ...result,
      label: spec?.label || result.provider,
      capabilities: spec?.capabilities || {},
    });
  }
  return [...byProvider.values()];
}

function normalizedUsageToken(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** 从常见的 CLI JSON 事件中提取用量；找不到就返回 null，不能伪造 0。 */
export function extractUsageFromEvent(value) {
  if (!value || typeof value !== 'object') return null;
  const candidates = [
    value.usage,
    value.data?.usage,
    value.result?.usage,
    value.message?.usage,
    value.response?.usage,
  ].filter(Boolean);
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'object') continue;
    const inputTokens = normalizedUsageToken(
      raw.input_tokens ?? raw.prompt_tokens ?? raw.inputTokens ?? raw.promptTokens,
    );
    const outputTokens = normalizedUsageToken(
      raw.output_tokens ?? raw.completion_tokens ?? raw.outputTokens ?? raw.completionTokens,
    );
    const cacheReadTokens = normalizedUsageToken(
      raw.cache_read_input_tokens
      ?? raw.cache_read_tokens
      ?? raw.cached_input_tokens
      ?? raw.cached_tokens
      ?? raw.cacheReadTokens,
    );
    const cacheWriteTokens = normalizedUsageToken(
      raw.cache_creation_input_tokens
      ?? raw.cache_write_tokens
      ?? raw.cacheWriteTokens,
    );
    if (inputTokens || outputTokens || cacheReadTokens || cacheWriteTokens) {
      return {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        estimated: false,
      };
    }
  }
  return null;
}

/** 尽量从 Claude/Codex/OpenCode 的 JSON 事件里找到可展示的最终文本。 */
export function extractAssistantTextFromEvent(value) {
  if (!value || typeof value !== 'object') return '';
  const candidates = [
    value.result,
    value.data?.result,
    value.message?.content,
    value.item?.text,
    value.properties?.text,
    value.part?.text,
    value.content,
    value.data?.content,
    value.response?.content,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    if (Array.isArray(candidate)) {
      const text = candidate
        .map((item) => {
          if (typeof item === 'string') return item;
          if (item && typeof item === 'object' && typeof item.text === 'string') return item.text;
          return '';
        })
        .filter(Boolean)
        .join('');
      if (text.trim()) return text.trim();
    }
  }
  return '';
}
