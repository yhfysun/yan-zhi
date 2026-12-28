// 平台抽象层 - 三端差异通过 adapter 注入
import type { ChatChunk, Message, RuntimePlatform } from '@yan-zhi/shared';

/** 数据库适配器 */
export interface DatabaseAdapter {
  exec(sql: string, params?: unknown[]): Promise<void>;
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
}

/** 目录条目信息（结构化） */
export interface DirEntryInfo {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink?: boolean;
  size?: number;
}

/** 文件系统适配器 */
export interface FsAdapter {
  /** 读取文本文件内容（UTF-8）。二进制文件会返回乱码，请勿用于图片/PDF 预览 */
  readFile(path: string): Promise<string>;
  /** 以 base64 读取文件原始字节（用于图片/PDF 等二进制内容的预览） */
  readFileBase64(path: string): Promise<string>;
  /** 可选：按字节范围读取（视频/音频 Range 预览用） */
  readFileRangeBase64?(path: string, start: number, end: number): Promise<{ base64: string; size: number; mtimeMs: number }>;
  writeFile(path: string, content: string): Promise<void>;
  /** 以 base64 写入二进制文件（用于上传图片/PDF/Office 文档的原始字节落盘） */
  writeFileBase64(path: string, b64: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** 文件元信息（可选）：预览面板展示大小/修改时间；未实现端（如 Web OPFS）可省略 */
  stat?(path: string): Promise<{ size: number; mtimeMs: number; isDir: boolean }>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** 可选：受管文件系统内的移动/重命名；Web 平台可按实现情况省略。 */
  rename?(from: string, to: string): Promise<void>;
  /** 可选：受管文件系统内的文件/目录复制；Web 平台可按实现情况省略。 */
  copy?(from: string, to: string): Promise<void>;
  /** 可选：在系统文件管理器中显示；仅桌面/壳端有意义。 */
  reveal?(path: string): Promise<void>;
  readDir(path: string): Promise<string[]>;
  /** 可选：返回结构化目录条目（含 is_dir）。桌面端用 Rust 命令一次获取，避免 N+1 调用 */
  listDirEntries?(path: string): Promise<DirEntryInfo[]>;
  /**
   * 可选：当前是否已有可用的工作区根目录。
   *
   * Web 的 File System Access API 在用户授权前没有根目录，`exists()` 会返回 false，
   * 但 `mkdir()` 会抛 WebPlatformNotSupportedError。调用方应先看此能力，避免把
   * “尚未授权”误当成“目录不存在并需要创建”。未实现此方法的端视为根目录可用。
   */
  hasWorkspaceRoot?(): boolean;
}

/** 钥匙串适配器（安全存储 API Key） */
export interface KeyringAdapter {
  set(key: string, value: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}

/** LLM Token 池适配（仅 server 端注入）：供 LlmClient 直连时换 Key 重试与失败回写。
 *  浏览器端走后端代理（llmProxyBase），轮换逻辑在后端 llm-proxy 内实现，无需注入。 */
export interface LlmKeyPoolAdapter {
  /** 取一个可用 Key（排除已试过的）。返回 null 表示池为空/耗尽，调用方回退 keyring 主 Key */
  acquire(platformId: string, excludeIds: string[]): Promise<{ id: string; apiKey: string } | null>;
  /** 平台是否**建过** Token 池（不看可用性）。可选：未实现时视为"建过池"。
   *  ★ 用途（2026-10-18）：区分「从未建池 → 允许回退 keyring 主 Key（老平台/手工配置）」与
   *  「建过池但当前全停用 → **禁止**回退 keyring」—— 否则停用的过期 Key 会从 keyring 复活。 */
  hasAny?(platformId: string): Promise<boolean>;
  /** 请求成功回写（衰减失败计数） */
  reportSuccess(id: string): void;
  /** 请求失败回写（任何错误：网络异常或非 2xx），下次 acquire 自动避开 */
  reportFailure(id: string): void;
}

/**
 * 网页会话模型适配器（仅 server 端注入）。
 *
 * 浏览器端不具备 Playwright，因此通过 llmProxyBase 调后端 `/web-chat`；
 * server 端由 nodeAdapter 直接实现，避免为了内部调用再绕一次回环 HTTP。
 */
export interface WebChatAdapter {
  chat(input: {
    platform: {
      id: string;
      userId?: string;
      apiUrl?: string;
      headers?: Record<string, unknown>;
      presetKey?: string;
    };
    model: { modelId: string };
    messages: Message[];
    signal?: AbortSignal;
  }): AsyncIterable<ChatChunk>;
}

/**
 * 订阅账号模型适配器（仅 server 端注入）。
 *
 * OAuth token 和 provider 协议差异都留在服务端；LlmClient 只负责传入标准化消息与
 * 生成选项，并消费统一 ChatChunk。
 */
export interface SubscriptionChatAdapter {
  chat(input: {
    platform: { id: string };
    model: { modelId: string };
    messages: unknown[];
    options?: {
      tools?: unknown[];
      temperature?: number;
      maxTokens?: number;
      topP?: number;
      reasoningEffort?: string;
      toolChoice?: unknown;
      signal?: AbortSignal;
      sessionId?: string;
      fast?: boolean;
    };
  }): AsyncIterable<ChatChunk>;
}

/** MCP 子进程适配器（仅桌面端） */
export interface McpProcessAdapter {
  start(command: string, args: string[], env: Record<string, string>): Promise<string>; // 返回 childId
  call(childId: string, method: string, params: unknown): Promise<unknown>;
  kill(childId: string): Promise<void>;
  /** 是否真正实现 stdio JSON-RPC。Electron 主壳为 true；未实现的最小壳应设为 false，UI 据此禁用 stdio。 */
  supportsStdio?: boolean;
}

/** Shell 命令执行适配器（仅桌面端支持长时间运行的命令） */
export interface ShellAdapter {
  /** signal：任务中止时由执行层按进程树杀掉子进程（否则「停止」只是上层不再等，python/ffmpeg 照跑） */
  exec(command: string, args: string[], options?: {
    cwd?: string;
    timeout?: number;
    env?: Record<string, string>;
    signal?: AbortSignal;
    /** Web 托管端执行的用户 Python：必须进入仅挂载当前用户工作区的隔离沙箱。 */
    sandbox?: 'hosted-web';
    /** 沙箱唯一可写挂载根，由服务端从当前用户的托管工作区解析，不能采信模型输入。 */
    sandboxWorkspace?: string;
    /** 仅服务端内置可信脚本使用（OCR、Office 解析等），不是用户代码入口。 */
    trustedBundledScript?: boolean;
  }): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  /** 当前 shell 是否代理到用户设备（远程壳执行）；Python 运行时据此跳过服务器本机随包解释器探测。 */
  isRemote?(): boolean;
  /** 远程壳执行时返回当前已授权工作区根，供临时脚本/缓存落点计算。 */
  remoteWorkspaceRoot?(): string | undefined;
}

/** 平台适配器聚合 */
export interface PlatformAdapter {
  platform: RuntimePlatform;
  db: DatabaseAdapter;
  fs: FsAdapter;
  keyring: KeyringAdapter;
  /**
   * 服务器/桌面宿主注入的出站请求器。服务端用它统一做 SSRF、私网与重定向校验；
   * 浏览器端未注入时由调用方回落到全局 fetch。
   */
  outboundFetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  /**
   * 移动端真实文件系统授权（Android All files access / 旧版存储权限）。
   * 桌面端不需要；授权后 root 可直接作为工作目录并在目录树中浏览。
   */
  storageAccess?: {
    status(): Promise<{ granted: boolean; root: string }>;
    request(): Promise<{ granted: boolean; root: string }>;
  };
  mcp?: McpProcessAdapter; // 仅桌面端有
  shell?: ShellAdapter;    // 仅桌面端有
  /** LLM 代理基址（如 '/api/llm'）。设置后 LlmClient 走后端代理转发，避免浏览器 CORS 并隐藏 API Key。
   *  浏览器端（web/desktop 渲染进程）注入；server 端不注入（直连上游）。 */
  llmProxyBase?: string;
  /** LLM Token 池适配（仅 server 端注入）。设置后 LlmClient 直连失败会自动换 Key 重试并回写失败记录。 */
  llmKeyPool?: LlmKeyPoolAdapter;
  /** 网页会话适配器（仅 server 端注入）。浏览器端通过 llmProxyBase 走后端。 */
  webChat?: WebChatAdapter;
  /** 订阅账号适配器（仅 server 端注入）。浏览器端通过 llmProxyBase 走后端。 */
  subscriptionChat?: SubscriptionChatAdapter;
  /**
   * 授权码读取器（浏览器端注入）。走后端 LLM 代理时，请求必须带 `x-license` 头，
   * 否则开启授权门禁（YZ_LICENSE_GUARD=1）的部署会一律 403。
   *
   * 为什么必须由外部注入而不是 core 自己读：授权码的存放是**平台相关**的
   * （桌面端走 DPAPI 加密的 keyring、Web/移动端各有实现，且带内存缓存以支持同步取值），
   * 而 packages/core 是平台无关层，不该知道这些约定。
   * 与 llmProxyBase / llmKeyPool 同一套路：差异由边缘层注入，core 只管用。
   *
   * 返回 null 表示当前无授权码（未激活）——此时照常发请求，让后端决定是否放行
   * （dev 模式未开门禁时不带也能通）。这里不做前置拦截：把「有没有权限」的判断
   * 统一留给后端，避免前后端两套口径。
   */
  getLicenseCode?: () => string | null;
  /**
   * 短信验证码转发适配（仅 Android 移动端注入）。
   *
   * 为什么由外部注入而不是 core 自己实现：短信内容只能由原生 BroadcastReceiver 拿到
   * （WebView 无权限），属**平台相关能力**。packages/core 是平台无关层，
   * 与 getLicenseCode / llmProxyBase 同一套路：差异由边缘层注入，core 只管用。
   * UI（packages/ui）据此渲染「短信验证码转发」开关，而不必依赖 @capacitor/*（ui 未依赖该包）。
   */
  smsForward?: SmsForwardAdapter;
  /**
   * 系统语音合成适配（仅 Android 移动端注入，2026-11-15）。
   *
   * 为什么由外部注入：WebView 的 speechSynthesis 在国产 ROM 上不可靠（voices 空/
   * 只有中文 voice，英语朗读静默），系统级 TextToSpeech API 需原生插件（YzTts），
   * 属**平台相关能力**——与 smsForward 同套路：差异由边缘层注入，core 只管用。
   * speak resolve 于朗读完成（ok=false 表示引擎不可用/不带该语言，调用方回落）。
   */
  nativeTts?: {
    speak(text: string, lang: string): Promise<boolean>;
    stop(): Promise<void>;
  };
  /**
   * 移动端原生语音识别（Android SpeechRecognizer，见 apps/mobile/src/speech-recognizer.ts）。
   * ★ 为什么由外部注入：移动端内嵌 Node 无法运行 whisper.cpp，Web Speech API 在
   *   Android WebView 不可用；系统原生识别零下载，差异由边缘层注入，core 只定义契约。
   */
  nativeAsr?: {
    isSupported(): boolean;
    transcribe(lang?: string): Promise<{ ok: boolean; text?: string; reason?: string }>;
    /** 结束当前识别（cancel=true 丢弃结果，用于松手取消/点击停止） */
    stop?(cancel?: boolean): Promise<void>;
    /** 诊断当前设备的系统识别服务与回退能力 */
    status?(): Promise<{
      available: boolean;
      services?: string[];
      selected?: string;
      activityFallback?: boolean;
      permission?: string;
    }>;
  };
  /** 剪贴板跨设备同步适配（仅移动端注入，见 ClipSyncAdapter 注释） */
  clipboardSync?: ClipSyncAdapter;
  /** 手机通知镜像适配（仅移动端注入，见 NotificationSyncAdapter 注释） */
  notifications?: NotificationSyncAdapter;
  /** 跨设备文件互传适配（仅移动端注入，见 TransferAdapter 注释） */
  transfer?: TransferAdapter;
}

/** 短信转发适配器（Android 端实现，见 apps/mobile/src/sms-forward.ts） */
export interface SmsForwardAdapter {
  /** 当前平台是否支持（Android 原生壳才支持） */
  isSupported(): boolean;
  /** 读取配置 */
  getConfig(): { enabled: boolean; upstream: string; token: string };
  /** 写入配置 */
  setConfig(cfg: { enabled?: boolean; upstream?: string; token?: string }): void;
  /** 申请权限并开始监听，返回是否成功 */
  start(): Promise<{ ok: boolean; reason?: string }>;
  /** 停止监听 */
  stop(): Promise<void>;
}

/**
 * 剪贴板跨设备同步历史条目（移动端本地缓存形态，2026-12-10 P0）。
 * P0 移动端拉取只消费文本条目；图片/文件条目游标照样前移（桌面端消费）。
 */
export interface ClipSyncHistoryEntry {
  id: string;
  kind: 'text' | 'image' | 'other';
  /** 文本内容（image 条目为空） */
  text: string;
  deviceName: string;
  origin: 'local' | 'remote';
  createdAt: number;
}

/**
 * 手机通知镜像适配（仅移动端注入，2026-12-11 P1）。
 *
 * 为什么由外部注入：通知内容只有 Android NotificationListenerService 能拿到，
 * WebView 无任何 API —— 与 smsForward / clipboardSync 同套路：平台差异由边缘层注入，
 * core 与 UI 只管用（ui 不依赖 @capacitor/*）。
 *
 * 口径：采集与上报在 apps/mobile/src/notifications.ts；包名过滤在**服务端**
 * （默认白名单，隐私默认窄），客户端不做第二套判断，避免两端名单漂移。
 */
export interface NotificationSyncAdapter {
  /** 当前平台是否支持（仅 Android 原生壳） */
  isSupported(): boolean;
  /** 读取配置（endpoint / pairToken 与剪贴板同步共用同一份，配对只做一次） */
  getConfig(): { enabled: boolean; endpoint: string; pairToken: string };
  /** 写入配置 */
  setConfig(cfg: { enabled?: boolean; endpoint?: string; pairToken?: string }): void;
  /** 通知使用权状态 —— 未授权必须显性返回 reason，不静默失败 */
  permission(): Promise<{ granted: boolean; state: 'granted' | 'denied' | 'unavailable'; reason: string }>;
  /** 跳到系统「通知使用权」设置页（审批式引导，用户必须手动授权） */
  openSettings(): Promise<boolean>;
  /** 开始采集与上报；未授权时返回明确 reason */
  start(): Promise<{ ok: boolean; reason?: string }>;
  /** 停止采集 */
  stop(): Promise<void>;
  /** 最近采集到的通知（设置页展示「同步了什么」） */
  recent(): Promise<Array<{ key: string; packageName: string; appName: string; title: string; body: string; postedAt: number; replyable: boolean }>>;
  /** 清空本地待上报队列与原生缓存 */
  clear(): Promise<void>;
  /** 订阅变更（状态 / 队列变化时回调），返回退订函数 */
  onChanged(handler: () => void): () => void;
}

/**
 * 跨设备文件互传适配（仅移动端注入，2026-12-11 P1）。
 *
 * 为什么由外部注入：落盘只能走原生桥（@capacitor/filesystem 的 Directory.Data），
 * WebView 无任意写权限 —— 与 smsForward / clipboardSync 同套路。
 *
 * 口径：协议与桌面互传页同一套（offer → 分片 → accept 服务端流式校验）；
 * endpoint / pairToken 与剪贴板同步共用同一份（配对只做一次）。
 */
export interface TransferAdapter {
  /** 当前平台是否支持 */
  isSupported(): boolean;
  /** 读取配置（与剪贴板同步共用） */
  getConfig(): { endpoint: string; pairToken: string };
  /** 可接收的传输列表 */
  list(): Promise<Array<{ id: string; deviceId: string; deviceName: string; fileName: string; size: number; chunks: number; hash: string; status: string }>>;
  /** 发送一个文件到电脑 */
  send(fileName: string, bytes: Uint8Array): Promise<{ ok: boolean; reason?: string; sessionId?: string }>;
  /** 接收一次传输并落 Directory.Data（校验不通过不落盘） */
  receive(session: { id: string; fileName: string; size: number; chunks: number }): Promise<{ ok: boolean; reason?: string; path?: string; bytes?: number }>;
  /** 取消一次传输 */
  cancel(sessionId: string): Promise<boolean>;
}

/**
 * 剪贴板跨设备同步适配（仅移动端注入，2026-12-10 P0）。
 *
 * 为什么由外部注入：系统剪贴板读/写只能走原生桥（@capacitor/clipboard，
 * WebView 无剪贴板权限），属**平台相关能力**——与 smsForward 同套路：
 * 差异由边缘层注入，core 只管用。UI（packages/ui）据此渲染「跨设备剪贴板」
 * 开关与移动版历史列表，而不必依赖 @capacitor/*（ui 未依赖该包）。
 *
 * 口径（与桌面 main.cjs 同一份定稿）：同步池主机是桌面本机后端，
 * endpoint 指向桌面节点；pairToken 与「短信验证码中继」共用同一份。
 * 远端条目只进本地历史不自动写系统剪贴板，用户点条目 copyOut 才写回。
 */
export interface ClipSyncAdapter {
  /** 当前平台是否支持（移动端原生壳才支持） */
  isSupported(): boolean;
  /** 读取配置 */
  getConfig(): { enabled: boolean; endpoint: string; pairToken: string; skipSensitive: boolean };
  /** 写入配置 */
  setConfig(cfg: { enabled?: boolean; endpoint?: string; pairToken?: string; skipSensitive?: boolean }): void;
  /** 开始前台采集与拉取循环（游标定位失败/端点不可达时返回明确 reason） */
  start(): Promise<{ ok: boolean; reason?: string }>;
  /** 停止循环 */
  stop(): Promise<void>;
  /** 本地同步历史（远端收到的 + 本机推过的） */
  history(): Promise<ClipSyncHistoryEntry[]>;
  /** 把文本写回系统剪贴板（用户点条目 = 手动复制；写回后不会被视为新采集） */
  copyOut(text: string): Promise<void>;
  /** 清空本地历史（不动服务端同步池，池的清空走桌面端设置页） */
  clearHistory(): Promise<void>;
  /** 历史变化订阅（可选）：返回退订函数 */
  onChanged?(handler: () => void): () => void;
}

/** 当前平台适配器（由各端入口注入） */
let currentAdapter: PlatformAdapter | null = null;

export function setPlatformAdapter(adapter: PlatformAdapter): void {
  currentAdapter = adapter;
}

export function getPlatformAdapter(): PlatformAdapter {
  if (!currentAdapter) {
    throw new Error('PlatformAdapter 未初始化，请在应用入口调用 setPlatformAdapter()');
  }
  return currentAdapter;
}
