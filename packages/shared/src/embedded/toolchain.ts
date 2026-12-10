/**
 * 工具链适配器（纯逻辑）：探测 / 编译 / 烧录 / 监视 的命令规划与结果解读。
 *
 * 安全硬约束（方案 §九）：
 *   · 只执行**白名单**内的可执行文件，绝不把项目配置里的任意 shell 片段交给系统；
 *   · 占位符（{port}/{baud}/{buildDir}/{project}/{buildLog}）必须被注入参数满足，
 *     残留未替换的 {x} 一律拒绝；端口/波特率做形态校验，挡注入。
 *   · 实际进程执行由调用方注入的 ProcessRunner 完成（服务端用 child_process，测试用假 runner），
 *     本模块不依赖任何运行时/文件系统/网络。
 */
import type { EmbeddedBoardProfile, EmbeddedToolchainKind } from './contracts.js';

export type EmbeddedToolAction = 'detect' | 'build' | 'flash' | 'monitor';

export interface ProcessResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type ProcessRunner = (
  argv: readonly string[],
  opts?: { readonly timeoutMs?: number },
) => Promise<ProcessResult>;

/** 每种工具链允许的可执行文件（小写比较）。命令规划据此拒绝越权。 */
export const EMBEDDED_TOOL_WHITELIST: Record<EmbeddedToolchainKind, readonly string[]> = {
  'arduino-cli': ['arduino-cli'],
  'esp-idf': ['idf.py'],
  'keil-c51': ['uv4', 'uv4.exe'],
  none: [],
};

export interface CommandPlan {
  readonly argv: readonly string[];
  readonly error?: string;
}

/** 把命令模板切成 argv，尊重双/单引号包裹的整体参数（不交给 shell）。 */
export function tokenizeCommand(input: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const ch of input) {
    if (quote) {
      if (ch === quote) { quote = null; }
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (current || started) { out.push(current); current = ''; started = false; }
    } else {
      current += ch;
    }
  }
  if (current || started) out.push(current);
  return out;
}

function pickTemplate(profile: EmbeddedBoardProfile, action: EmbeddedToolAction): string {
  switch (action) {
    case 'detect': return profile.detectCommandTemplate ?? '';
    case 'build': return profile.buildCommandTemplate ?? '';
    case 'flash': return profile.uploadCommandTemplate ?? '';
    case 'monitor': return profile.monitorCommandTemplate ?? '';
    default: return '';
  }
}

/** 端口名形态校验：仅 COM 口 / tty 路径等安全字符，挡 shell 注入。 */
export function isSafeSerialPort(value: string): boolean {
  if (!value) return false;
  return /^(COM\d{1,3}|\/dev\/[A-Za-z0-9._/-]+|[A-Za-z0-9._/-]+)$/.test(value)
    && !/[;&|`$<>\n\r]/.test(value);
}

/** 把模板里的 {x} 用 vars 替换；返回替换后的串与残留占位符列表。 */
function substitute(template: string, vars: Record<string, string | number>): { text: string; leftovers: string[] } {
  const used = new Set<string>();
  const text = template.replace(/\{(\w+)\}/g, (_, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      used.add(key);
      return String(vars[key]);
    }
    return `{${key}}`;
  });
  const leftovers = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  return { text, leftovers };
}

/** 规划一条命令：填模板 → 校验占位符 → 校验可执行文件在白名单内。 */
export function planToolchainCommand(
  profile: EmbeddedBoardProfile,
  action: EmbeddedToolAction,
  vars: Record<string, string | number> = {},
): CommandPlan {
  const template = pickTemplate(profile, action);
  if (!template) return { argv: [], error: `${profile.id} 未配置 ${action} 命令模板` };
  if (vars.port !== undefined && typeof vars.port === 'string' && !isSafeSerialPort(vars.port)) {
    return { argv: [], error: `非法串口名：${vars.port}` };
  }
  const { text, leftovers } = substitute(template, vars);
  if (leftovers.length) return { argv: [], error: `命令参数未满足：${leftovers.join(', ')}` };
  const argv = tokenizeCommand(text);
  if (!argv.length) return { argv: [], error: '命令为空' };
  const exe = argv[0].split(/[\\/]/).pop()!.toLowerCase();
  const allowed = (EMBEDDED_TOOL_WHITELIST[profile.toolchain ?? 'none'] ?? []).map((s) => s.toLowerCase());
  if (!allowed.includes(exe)) {
    return { argv, error: `命令被白名单拒绝：${argv[0]} 不在「${profile.toolchain ?? 'none'}」允许列表内` };
  }
  return { argv };
}

/** STC-ISP 等图形下载工具无法自动执行：烧录需人工确认。 */
export function needsManualFlash(profile: EmbeddedBoardProfile): boolean {
  return profile.toolchain === 'keil-c51';
}

/**
 * 全片擦除命令规划（§6.2：烧录/擦除均走白名单且需显式确认+审计）。
 * esp-idf → `idf.py -p {port} erase`；arduino-cli 无稳定通用擦除（返回错误引导用专用工具）；
 * keil-c51 → 人工（STC-ISP 内有擦除）。返回的 argv 仍由调用方 execFile 执行。
 */
export function planErase(profile: EmbeddedBoardProfile, vars: { readonly port?: string } = {}): CommandPlan {
  if (profile.toolchain === 'esp-idf') {
    if (vars.port !== undefined && !isSafeSerialPort(vars.port)) return { argv: [], error: `非法串口名：${vars.port}` };
    return { argv: ['idf.py', '-p', vars.port ?? '', 'erase'].filter((a, i) => !(i === 2 && !vars.port)) };
  }
  if (profile.toolchain === 'keil-c51') {
    return { argv: [], error: `${profile.chip} 的擦除/下载由图形工具（STC-ISP）完成，无安全 CLI` };
  }
  if (profile.toolchain === 'arduino-cli') {
    return { argv: [], error: `${profile.chip} 的 arduino-cli 无通用全片擦除；如需擦除请用厂商工具（STM32CubeProgrammer / pico-examples UF2）` };
  }
  return { argv: [], error: '该板卡未配置擦除能力' };
}

// ───────────────────────────── 2.1 ESP-IDF 真实适配器 ─────────────────────────────

/**
 * ESP-IDF 工程在执行 build/flash/monitor 前需选定目标芯片。适配器把它拆成一条
 * 前置命令 `idf.py set-target <target>`，与 profile 的 build/flash 模板同走白名单。
 * target 形态严格校验（挡注入），仅小写字母数字与下划线。
 */
export function espIdfSetTargetPlan(target: string): CommandPlan {
  const t = String(target ?? '').trim();
  if (!/^[a-z0-9_]{2,24}$/.test(t)) return { argv: [], error: `非法 IDF_TARGET：${t || '(空)'}` };
  const argv = ['idf.py', 'set-target', t];
  if (!EMBEDDED_TOOL_WHITELIST['esp-idf'].map((s) => s.toLowerCase()).includes('idf.py')) {
    return { argv, error: 'idf.py 不在 esp-idf 白名单内（内部错误）' };
  }
  return { argv };
}

/** ESP-IDF 环境探测：先决环境变量 + `idf.py --version` 命令计划。 */
export interface EspIdfEnvProbe {
  readonly requiredEnv: readonly string[];
  readonly detect: CommandPlan;
  readonly missingHint?: string;
}

export function espIdfEnvProbe(env: Record<string, string | undefined> = {}): EspIdfEnvProbe {
  const required = ['IDF_PATH', 'IDF_TOOLS_PATH'];
  const missing = required.filter((k) => !env[k]);
  return {
    requiredEnv: required,
    detect: planToolchainCommand(
      { id: 'esp-idf', toolchain: 'esp-idf', detectCommandTemplate: 'idf.py --version' } as EmbeddedBoardProfile,
      'detect',
    ),
    missingHint: missing.length
      ? `未检测到环境变量 ${missing.join(', ')}；请先 source $IDF_PATH/export.sh 进入 ESP-IDF 环境`
      : undefined,
  };
}

// ───────────────────────────── 2.3 arduino-cli core 安装引导 ─────────────────────────────

/** core 包名（FQBN 前缀或全 FQBN）：vendor:arch[:board]，各段限安全字符。 */
function isSafeCoreRef(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}(:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}){0,2}$/.test(value);
}

/** 板卡 profile 的 FQBN 前缀（vendor:arch），从 buildCommandTemplate 里正则抽出。 */
export function arduinoFqbnPrefix(profile: EmbeddedBoardProfile): string | undefined {
  const m = /--fqbn\s+([A-Za-z0-9][A-Za-z0-9_.-]*:[A-Za-z0-9][A-Za-z0-9_.-]*)/.exec(profile.buildCommandTemplate ?? '');
  return m ? m[1] : undefined;
}

export interface CoreInstallOptions {
  /** 离线/第三方 core 索引 URL（package index JSON）。 */
  readonly additionalUrls?: readonly string[];
}

/**
 * 规划 arduino-cli core 安装命令（白名单内、无 shell）：
 *  update-index（可带 --additional-urls）→ core install <ref>。
 * 返回按序执行的多条 argv；调用方逐条 execFile。非法 ref/URL 一律拒绝并说明原因。
 */
export function planCoreInstall(ref: string, opts: CoreInstallOptions = {}): { steps: CommandPlan[]; error?: string } {
  const coreRef = ref.trim();
  if (!isSafeCoreRef(coreRef)) return { steps: [], error: `非法 core 标识：${coreRef || '(空)'}` };
  const urls = (opts.additionalUrls ?? []).map((u) => u.trim()).filter(Boolean);
  for (const u of urls) {
    if (!/^https?:\/\/[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]{1,512}$/.test(u)) {
      return { steps: [], error: `非法索引 URL：${u.slice(0, 80)}` };
    }
  }
  const steps: CommandPlan[] = [];
  const update = urls.length ? ['arduino-cli', 'core', 'update-index', '--additional-urls', urls.join(',')] : ['arduino-cli', 'core', 'update-index'];
  steps.push({ argv: update });
  const install = urls.length
    ? ['arduino-cli', 'core', 'install', coreRef, '--additional-urls', urls.join(',')]
    : ['arduino-cli', 'core', 'install', coreRef];
  steps.push({ argv: install });
  for (const s of steps) {
    const exe = s.argv[0].toLowerCase();
    if (!EMBEDDED_TOOL_WHITELIST['arduino-cli'].map((x) => x.toLowerCase()).includes(exe)) {
      return { steps: [], error: `命令被白名单拒绝：${s.argv[0]}` };
    }
  }
  return { steps };
}

// ───────────────────────────── 排障上下文（脱敏，隐私红线只送摘要） ─────────────────────────────

/**
 * 把一次工具链/串口结果压成**可安全交给 AI** 的结构化上下文：
 * 只有板卡/工具链/动作/分类 + ≤400 字摘要 + 下一步建议，绝不含完整日志、源码或原始串口字节。
 * 供 §2.4「编译烧录证据 × AI 排障联动」调用。
 */
export interface TroubleshootingContext {
  readonly boardId: string;
  readonly chip: string;
  readonly toolchain: string;
  readonly action: string;
  readonly kind: string;
  readonly ok: boolean;
  readonly digest: string;
  readonly suggestions: readonly string[];
}

export function buildTroubleshootingContext(
  profile: EmbeddedBoardProfile,
  input: { action: string; ok: boolean; kind: string; message?: string },
): TroubleshootingContext {
  const suggestions: string[] = [];
  const k = input.kind;
  if (k === 'toolchain-missing') suggestions.push('安装工具链并加入 PATH（arduino-cli / idf.py / Keil UV4）');
  if (k === 'driver-missing') suggestions.push('安装 USB 串口驱动（CH340/CP210x），设备管理器确认 COM 口');
  if (k === 'port-occupied') suggestions.push('关闭占用串口的其它程序（串口助手/监视器/IDE）后重试');
  if (k === 'flash-failed') suggestions.push('确认进入下载模式（ESP32 拉低 GPIO0；蓝 pill BOOT0=1；STC 冷启动）后重烧');
  if (k === 'build-error') suggestions.push('核对 FQBN/芯片型号与工程目录，确认依赖 core 已安装（可用 core 安装引导）');
  if (k === 'manual-required') suggestions.push('该板下载需图形工具（STC-ISP），手动下载后用真机串口监视验证');
  if (input.ok && !suggestions.length) suggestions.push('命令成功，继续下一步或采集证据');
  return {
    boardId: profile.id,
    chip: profile.chip,
    toolchain: profile.toolchain ?? 'none',
    action: input.action,
    kind: k,
    ok: input.ok,
    digest: String(input.message ?? '').slice(0, 400),
    suggestions,
  };
}

export type EmbeddedFailureKind =
  | 'toolchain-missing'
  | 'driver-missing'
  | 'port-occupied'
  | 'build-error'
  | 'flash-failed'
  | 'plan-error'
  | 'manual-required'
  | 'unknown';

export interface ToolchainOutcome {
  readonly action: EmbeddedToolAction;
  readonly ok: boolean;
  readonly kind: EmbeddedFailureKind | 'success';
  readonly message: string;
  readonly hint?: string;
  /** 探测成功时的版本/摘要。 */
  readonly detail?: string;
}

const RE = {
  missing: /not recognized|command not found|ENOENT|no such file or directory|不是内部或外部|找不到/i,
  occupied: /busy|being used|access is denied|permission denied|EBUSY|占用|拒绝访问/i,
  driver: /could not open|cannot open|doesn't exist|does not exist|no such|cp210|ch340|ch34|driver|驱动|端口/i,
  flash: /sync|isp|stp|programmer|download.*fail|烧录|下载失败|verify.*fail/i,
};

/** 依据动作与进程输出分类失败，给出可执行修复建议。 */
export function classifyToolchainFailure(
  action: EmbeddedToolAction,
  result: ProcessResult,
): { kind: EmbeddedFailureKind; hint: string } {
  const text = `${result.stderr}\n${result.stdout}`;
  if (RE.missing.test(text)) {
    return { kind: 'toolchain-missing', hint: '安装对应工具链并加入 PATH（arduino-cli / Keil UV4 / idf.py），或在「设置 → 工具链」指定路径' };
  }
  if (RE.occupied.test(text)) {
    return { kind: 'port-occupied', hint: '关闭占用该串口的其它程序（串口助手、监视器、IDE 串口），再重试' };
  }
  if (RE.driver.test(text) && (action === 'flash' || action === 'monitor')) {
    return { kind: 'driver-missing', hint: '安装 USB 串口驱动（CH340/CP210x），并在设备管理器确认 COM 口存在' };
  }
  if (action === 'flash' && RE.flash.test(text)) {
    return { kind: 'flash-failed', hint: '确认板卡进入下载模式（按住 BOOT/冷启动），接线与共地正常后重试' };
  }
  if (action === 'build') {
    return { kind: 'build-error', hint: '查看编译日志前若干行；先确认目标 FQBN/芯片型号、依赖与工程根目录' };
  }
  return { kind: 'unknown', hint: '查看原始输出定位问题，或改用应用内模拟实验先理解流程' };
}

/** 执行一条工具链动作（detect/build/flash），返回结构化结果；不抛错（错误进 outcome）。 */
export async function runToolchain(
  profile: EmbeddedBoardProfile,
  action: Extract<EmbeddedToolAction, 'detect' | 'build' | 'flash'>,
  vars: Record<string, string | number>,
  runner: ProcessRunner,
  opts: { readonly timeoutMs?: number } = {},
): Promise<ToolchainOutcome> {
  if (action === 'flash' && needsManualFlash(profile)) {
    return {
      action,
      ok: false,
      kind: 'manual-required',
      message: `${profile.chip} 的下载由图形工具完成（如 STC-ISP），无法自动烧录`,
      hint: '在 STC-ISP 中选择 .hex、选 COM 口与波特率，点下载并按提示冷启动；完成后可在面板用真实串口监视验证',
    };
  }
  const plan = planToolchainCommand(profile, action, vars);
  if (plan.error) return { action, ok: false, kind: 'plan-error', message: plan.error };
  let result: ProcessResult;
  try {
    result = await runner(plan.argv, { timeoutMs: opts.timeoutMs });
  } catch (err) {
    return { action, ok: false, kind: 'toolchain-missing', message: `执行失败：${String((err as Error)?.message ?? err)}`, hint: '确认可执行文件存在且可被调用' };
  }
  if (result.code === 0) {
    const detail = (action === 'detect' ? result.stdout : result.stdout || result.stderr).trim().slice(0, 400);
    return { action, ok: true, kind: 'success', message: action === 'detect' ? '工具链可用' : '命令成功', detail };
  }
  const classified = classifyToolchainFailure(action, result);
  return {
    action,
    ok: false,
    kind: classified.kind,
    message: (result.stderr || result.stdout || `退出码 ${result.code}`).trim().slice(0, 400),
    hint: classified.hint,
  };
}
