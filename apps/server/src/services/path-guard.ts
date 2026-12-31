// 文件工具「工作目录边界」守卫 —— 越界访问的判定与授权状态（2026-10-01）
//
// ★★★ 为什么需要（用户报「检查下所有操作文件的工具是不是都是用当前工作目录当根目录的，
//     访问其他目录需要用户授权」，决策「弹窗授权」）：
//
//   此前**全仓没有任何一处校验目标路径是否在工作目录内**：
//     · `resolveToolPath`（core/fs-walk.ts:57）注释写明「越界由上层决定」—— 但上层从未实现；
//     · 唯一的 before 钩子扩展点（tool-hooks.ts 的 registerBeforeToolHook）**当时调用点为 0**
//       （2026-10-18 已接线：executeTool 漏斗在参数归一化后、循环防护前跑 runBeforeToolHooks）；
//     · 已有的 4 处 `startsWith(root+sep)` 校验**只覆盖 UI 通道**
//       （routes/workspace.ts:61,300 / services/git.ts:66 / plugins/computer-use.ts:542），
//       模型走工具链根本不经过它们。
//   ⇒ 模型可静默读写/枚举磁盘任意位置，用户既看不到也没机会拒绝。
//
// ★ 本模块的定位：**纯判定**（无 IO、无 db、无 SSE）。
//   三种执行入口各自决定拿到 `need-auth` 后怎么办：
//     · llm-task-manager（有前端在线）→ 弹窗授权
//     · routes/tools.ts（UI 试跑，用户主动点）→ 直接放行 + 审计
//     · workflow-runner（后台/无人值守）→ fail-safe 拒绝 + 审计
//   —— 判定逻辑只有一份，避免「同一语义在两处判定」必然漂移（本项目既有教训）。

import path from 'node:path';
import { resolveToolPath, isAbsolutePath, parseApplyPatch } from '@yan-zhi/core';
import { permissionDecision, COMMAND_TOOL_NAMES, type PermissionMode } from '../tool-permission.js';
import { resolveArtifactDirFor } from './artifact-dir.js';
import { serverState } from '../state.js';
import { getExecutionProfile, isHostedNetworkProfile, type ExecutionProfile } from '../execution-profile.js';

/** 访问性质：读 / 写（弹窗文案与默认记忆粒度都依赖它） */
export type PathAction = 'read' | 'write';

interface PathArgSpec {
  /** 参数名 */
  field: string;
  /** 读还是写 */
  action: PathAction;
  /** 字段本身是字符串数组（如 file_transcode.paths）。 */
  array?: boolean;
  /** 字段是对象数组时，取每个元素中的路径子字段（如 build_dashboard_dsl.charts[].chart_file）。 */
  itemField?: string;
  /** 允许 URL / dataURL / 裸 base64 作为非路径引用，只校验本机路径形态的值。 */
  skipImageRef?: boolean;
}

/**
 * 工具 → 路径参数**声明表**。
 *
 * ★★ 判据：**按实现抽，不按名字猜**（本项目既有教训：`api_message_send` / `api_ollama_delete` /
 *    `api_custom_tool_execute` 都是"名字看着正常、实际是写"）。
 *    这里逐条对着各工具的 `execute()` 实现核过：
 *      - `file_write`：`args.path` 语义已收敛为「用户明确点名落点时才传」（file-write.ts:57-61），
 *        常规写入走 `file_name` + ctx 目录 —— 所以**只有显式给了 path 才判**；
 *      - `doyz`：`file/csv/json/md` 是**输入**（read），`out` 是**输出**（write）
 *        —— 漏掉 `out` 就是"写越界静默放行"（doyz.ts:74-90）。
 *
 * ★ 未在此表里的工具（cmd_exec / python_exec 除外）一律**不判路径** —— 它们要么不碰文件系统
 *   （js_exec 沙箱已屏蔽 require/process，js-exec.ts:25），要么路径抽不到（见下方 COMMAND_TOOLS）。
 */
const TOOL_PATH_ARGS: Record<string, PathArgSpec[]> = {
  // ── 文件族（读）──
  file_read: [{ field: 'path', action: 'read' }],
  file_list: [{ field: 'path', action: 'read' }],
  file_grep: [{ field: 'path', action: 'read' }],
  file_to_markdown: [
    { field: 'path', action: 'read' },
    { field: 'output', action: 'write' },
  ],
  image_analyze: [{ field: 'path', action: 'read' }],
  // ── 文件族（写）──
  file_write: [{ field: 'path', action: 'write' }],
  file_edit: [{ field: 'path', action: 'write' }],
  file_transcode: [
    { field: 'path', action: 'write' },
    { field: 'file_path', action: 'write' },
    { field: 'paths', action: 'write', array: true },
  ],
  // Office 文档读写：Web 普通成员可用，但只能落在当前用户受管工作区。
  office_create: [{ field: 'dir', action: 'write' }],
  office_read: [{ field: 'path', action: 'read' }],
  office_write: [{ field: 'path', action: 'write' }],
  office_search: [{ field: 'path', action: 'read' }],
  office_template_render: [{ field: 'dir', action: 'write' }],
  office_template_save: [{ field: 'path', action: 'read' }],
  // 数据产物 → 图表 → 看板：上游路径由模型传入，必须经过同一边界表。
  build_chart_dsl: [{ field: 'data_path', action: 'read' }],
  build_dashboard_dsl: [{ field: 'charts', itemField: 'chart_file', action: 'read' }],
  api_image_generate: [{ field: 'images', action: 'read', array: true, skipImageRef: true }],
  api_codex_image_generate: [{ field: 'images', action: 'read', array: true, skipImageRef: true }],
  // ── 源码族（读）──
  code_search: [{ field: 'path', action: 'read' }],
  code_outline: [{ field: 'path', action: 'read' }],
  code_refs: [{ field: 'path', action: 'read' }],
  code_graph: [{ field: 'path', action: 'read' }],
  // ── 静态诊断（读项目跑 tsc/eslint，无写副作用）──
  code_diagnostics: [{ field: 'path', action: 'read' }],
  // ── 文档交付（输出，写）──
  doyz: [
    { field: 'file', action: 'read' },
    { field: 'csv', action: 'read' },
    { field: 'json', action: 'read' },
    { field: 'md', action: 'read' },
    { field: 'out', action: 'write' },
  ],
  // ── API 工具：目录列举 / 文件搜索（读）──
  api_workspace_list_dir: [{ field: 'path', action: 'read' }],
  // 语义代码检索：path 指定工作区根（读）
  api_code_semantic_search: [{ field: 'path', action: 'read' }],
  // 精确跳转定义（tsserver）：file 为目标源文件（读）
  api_code_definition: [{ field: 'file', action: 'read' }],
  // IM 统一发送：filePath 是要读出来上传的本地文件（读）
  api_im_send_message: [{ field: 'filePath', action: 'read' }],
  // ── OCR：传 path 读本地图片（读）；传 image(base64) 时不碰磁盘，抽不到自然不判 ──
  api_tool_ocr: [{ field: 'path', action: 'read' }],
  // ── 剪映剪辑：draftRoot 是**落盘目录**（写）。不传 = 用自动检测到的剪映草稿根（可信）；
  //    显式传了工作目录外的路径 → 走授权流，不能成为"任意目录静默建目录写文件"的通道。
  clip_jianying: [{ field: 'draftRoot', action: 'write' }],
  // Git worktree 会在 repo 外创建/删除真实目录；repo 与 path 都必须过同一张边界矩阵。
  git_worktree: [
    { field: 'repo', action: 'write' },
    { field: 'path', action: 'write' },
  ],
  // ── 媒体加工（ffmpeg）：**输入一律本机绝对路径**（前序工具回传的 file 字段）──
  //   ★ 这里全是**读用户本机文件**，且绝对路径是官方用法（工具描述明写"输入一律为本机绝对路径"）
  //     → 若不登记，`media_edit` 会成为一个"读任意文件"的静默通道。
  //   ★ 6 个字段逐个列（video/video2/media/image/overlay/audio）—— 按实现抽，不按名字猜；
  //     漏一个就是"那条 op 静默越界"（例如只登记 video 而漏 audio → bgsound 可读任意音频）。
  media_edit: [
    { field: 'video', action: 'read' },
    { field: 'video2', action: 'read' },
    { field: 'media', action: 'read' },
    { field: 'image', action: 'read' },
    { field: 'overlay', action: 'read' },
    { field: 'audio', action: 'read' },
  ],
  // 多机位音频对齐：输入两段本机素材，只读
  api_media_audio_sync: [
    { field: 'a', action: 'read' },
    { field: 'b', action: 'read' },
  ],
  // 代码渲染视频：场景目录与输出目录都按工作区边界判定（Web/桌面一致，禁止越界写）。
  code_video_render: [
    { field: 'projectDir', action: 'write' },
    { field: 'outDir', action: 'write' },
  ],
  code_video_preview: [
    { field: 'projectDir', action: 'read' },
    { field: 'outDir', action: 'write' },
  ],
  // media_compose：输入 segments（数组，元素含 file）；输出落会话产物目录（走 mediaTarget）
  // ★ 数组内元素暂不在本表覆盖范围（见文件末尾"已知不覆盖"，留作后续）。
};

/**
 * 命令执行类工具 —— **路径静态抽取不可能**，单独处理。
 *
 * 实测（见 issues/文件工具路径基准与越界授权-20261001.md）：
 *   · `cmd_exec`：路径藏在 **`args` 数组元素**里（`["python", "C:/outside/x.py"]`）——
 *     参数名不固定，无法从 schema 抽；
 *   · `python_exec`：路径**只存在于代码字符串**里（`open("C:/outside/x")`）——
 *     静态抽取在原理上就不可能（等价于要静态分析任意程序）。
 * 而这两个恰恰是**最强的越界通道**（一条命令就出去了）。
 *
 * ⇒ 用户决策（2026-10-01）：「首次授权 + 全量审计」
 *   本会话首次调用弹窗过目「命令 + 参数」，之后本会话放行；**每次调用都落审计**。
 *   —— 这样既拦住静默越界，又不骚扰 `npm install` / 跑测试这类高频正当用途。
 */
export const COMMAND_TOOLS = COMMAND_TOOL_NAMES;

// ───────────────────────── 危险命令护栏（2026-10-03，P1）─────────────────────────
//
// ★ 与「首次授权」的关系：COMMAND_TOOLS 的常规命令是**会话首次授权后放行**（防骚扰高频
//   正当用途）。但破坏性命令（递归删除/格式化/强推/关机…）一旦放行就是不可逆动作，
//   "首次授权终身放行"的粒度对它太粗 —— 本会话批准过 `npm test` ≠ 批准 `rm -rf`。
//
// ★ 口径：命中下面任一模式的命令**每次调用都单独弹窗**（带危险原因），且**永不**写入
//   会话授权集合 —— 单独点头，不复用、不记忆。无人值守（无订阅者）天然被
//   requestPathAuthorization 的 fail-safe 拒绝。
// ★ 本模块仍保持"纯判定"：这里只返回命中，弹窗/拒绝由执行入口决定。

/** 破坏性命令模式（按匹配顺序报首个命中原因）。覆盖 cmd / PowerShell / bash / git / python。 */
const DANGEROUS_COMMAND_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /\brm\s+(?:-{1,2}[\w-]+\s+)*-{1,2}\w*r\w*(?:\s|$)/i, why: '递归删除（rm -r）' },
  // ★ 开关顺序不限：`del /f /s /q` 以 /f 开头，旧写法 `(?:\/[sq]\s+)+` 会漏（2026-10-19 修）
  { re: /\bdel\s+(?:\/[a-z]+\s+)*\/[a-z]*[sq][a-z]*\b/i, why: '批量删除（del /s /q）' },
  { re: /\bdel\s+[^\n|;&]*\*\.\*/i, why: '通配删除（del *.*）' },
  { re: /\b(?:rd|rmdir)\s+\/s/i, why: '递归删除目录（rd /s）' },
  { re: /\bRemove-Item\b[^&|;>]*-Recurse/i, why: 'PowerShell 递归删除（Remove-Item -Recurse）' },
  { re: /\brm\s+-\w*f\w*r\w*\s+\/(?:\s|$)/, why: '删除文件系统根（rm -rf /）' },
  // ★ 旧写法 `\bformat\b\s` 会误伤 `npm run format`（2026-10-19 修）：必须跟盘符才像磁盘格式化
  { re: /\bformat\s+[a-z]:(?:\s|$)|\bFormat-Volume\b|\bmkfs(?:\.\w+)?\b|\bdd\b[^|;&]*(?:if=|of=)/i, why: '格式化/磁盘级写入' },
  { re: /\bshutdown\b|\breboot\b|\bpoweroff\b|\bhalt\b/i, why: '关机/重启' },
  { re: /\bgit\s+push\b[^&|;]*(?:--force(?!-with-lease)|\s-f\b)/, why: '强制推送（覆盖远端历史）' },
  { re: /\bgit\s+reset\s+--hard\b/, why: '丢弃全部未提交改动（git reset --hard）' },
  // ★ checkout/restore 加 "." 或 "-- ." 与 reset --hard 同性质（丢弃工作区改动）
  { re: /\bgit\s+(?:checkout|restore)\s+(?:[^\n|;&]*\s)?(?:--\s+)?\.(?:\s|$)/, why: '丢弃工作区改动（git checkout/restore .）' },
  { re: /\bgit\s+stash\s+(?:drop|clear)\b/, why: '丢弃暂存的改动（git stash drop/clear）' },
  { re: /\bgit\s+clean\b[^\n|;&]*-f/, why: '删除未跟踪文件（git clean -f）' },
  { re: /\bchmod\s+-R\b|\bchown\s+-R\b/i, why: '递归修改文件权限/属主' },
  { re: /\btaskkill\s+\/f\b/i, why: '强制结束进程（taskkill /f）' },
  { re: /\breg(?:edit|\.exe)?\s+(?:add|delete|import)\b/i, why: '写/删 Windows 注册表' },
  { re: /\bdiskpart\b|\bbcdedit\b|\bvssadmin\b[^\n|;&]*\bdelete\b|\bsc(?:\.exe)?\s+delete\b/i, why: '磁盘/引导/服务级破坏' },
  { re: /\btruncate\s+-s\s*0\b/, why: '清空文件内容（truncate -s 0）' },
  // 远端脚本直接交给 shell：内容不可预知，等于远程代码执行
  { re: /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z|k)?sh\b/i, why: '远程脚本直接执行（curl/wget | sh）' },
  { re: /\b(?:npm|pnpm|yarn)\s+(?:publish|unpublish)\b/, why: '发布/撤包（影响公共仓库）' },
  { re: /shutil\.rmtree|os\.system\s*\(\s*['"]rm\s|subprocess\.(?:call|run|Popen)\s*\(\s*['"][^'"]*\brm\s+-\w*r/i, why: 'Python 内递归删除/系统删除' },
  { re: /\bDROP\s+(?:TABLE|DATABASE)\b/i, why: '删库（DROP TABLE/DATABASE）' },
];

export interface DangerousCommandHit {
  /** 命中原因（弹窗展示） */
  why: string;
  /** 命中的模式文本（审计用） */
  matched: string;
}

/**
 * 判定一条命令/代码是否命中破坏性模式。
 * @param text 整条命令文本（cmd_exec 为 command+args 拼接；python_exec 为代码字符串）
 */
export function checkDangerousCommand(text: string): DangerousCommandHit | null {
  if (!text) return null;
  for (const p of DANGEROUS_COMMAND_PATTERNS) {
    if (p.re.test(text)) return { why: p.why, matched: p.re.source };
  }
  return null;
}

/** 一次越界访问项 */
export interface PathAccessItem {
  toolName: string;
  action: PathAction;
  /** 解析后的绝对路径（已按工作目录解析相对路径） */
  absPath: string;
  /** 模型原始给的路径（弹窗里要让用户看到"它想访问什么"） */
  rawPath: string;
  /**
   * 命令类工具的执行目录（2026-10-19，授权卡展示用）。
   * - 显式绝对路径 → 解析后的路径，并给出 `cwdInside`
   * - 显式相对路径 → 有工作目录时解析为绝对；无工作目录时原样、`cwdInside` 为 undefined
   * - 未给 → 会话工作目录（无工作目录时为空串）
   */
  cwd?: string;
  /** 执行目录是否在允许根内；undefined = 无法判定（未指定 / 相对路径） */
  cwdInside?: boolean;
  /** 是否显式给了 cwd（区分"未指定"的文案） */
  cwdExplicit?: boolean;
}

/**
 * 比较用归一化：绝对化 + 去尾分隔符 + win32 转小写。
 * ★ Windows 路径大小写不敏感（`C:/Proj` 与 `c:/proj` 是同一处），不转小写会**误判越界**
 *   → 用户明明在授权目录里却被弹窗。反之在 POSIX 上必须保留大小写。
 */
export function normalizeForCompare(p: string): string {
  let n = path.resolve(p).replace(/[\\/]+$/, '');
  if (process.platform === 'win32') n = n.toLowerCase();
  return n;
}

/**
 * 目标是否在根内。
 * ★ 判据与项目既有 4 处校验**完全一致**（routes/workspace.ts:61 等）：
 *   `t !== r && !t.startsWith(r + sep)` → 越界。即「等于根自身算在内」。
 *   （写成 `startsWith(r+sep)` 会漏掉"根目录自己"，`file_list { path: "." }` 会被误判。）
 */
export function isWithinRoot(target: string, root: string): boolean {
  if (!target || !root) return false;
  const t = normalizeForCompare(target);
  const r = normalizeForCompare(root);
  if (!r) return false;
  return t === r || t.startsWith(r + path.sep);
}

/**
 * 从工具入参里抽出**已显式给出**的路径。
 *
 * ★ 只抽显式给出的：未给路径时 `resolveToolPath('')` 会返回工作目录根 ——
 *   若把它也当"路径"参与判定，等于每次调用都要判一次，且**语义错了**
 *   （没给路径本来就是"用工作目录"，天然在内，不需要授权）。
 * ★ 相对路径一律先按 `workspaceDir` 解析（复用 core 的唯一出口，不各写一遍）。
 */
export function collectPathArgs(
  toolName: string,
  args: Record<string, unknown> | null | undefined,
  workspaceDir?: string | null,
): PathAccessItem[] {
  const specs = TOOL_PATH_ARGS[toolName];
  if (!specs || !args) return [];
  const ws = typeof workspaceDir === 'string' ? workspaceDir.trim() : '';
  const out: PathAccessItem[] = [];
  for (const spec of specs) {
    const raw = (args as Record<string, unknown>)[spec.field];
    if (raw === undefined || raw === null || raw === '') continue; // 未给 / 空串 → 不触发授权
    const pushPath = (value: unknown): void => {
      if (value === undefined || value === null || value === '') return;
      // ★ 声明为路径字段却给了非字符串：不能跳过 —— String([...]) 强转可绕过边界。
      if (typeof value !== 'string') {
        out.push({
          toolName,
          action: spec.action,
          rawPath: `[${typeof value} 非字符串路径参数]`,
          absPath: '',
        });
        return;
      }
      const rawPath = value.trim();
      if (!rawPath) return;
      if (
        spec.skipImageRef
        && (
          /^(?:https?:\/\/|data:image\/)/i.test(rawPath)
          || (rawPath.length > 512 && /^[A-Za-z0-9+/=\r\n]+$/.test(rawPath.slice(0, 512)))
        )
      ) {
        return;
      }
      // ★★★ 无工作目录 + 相对路径 → 不参与判定（与既有口径一致）。
      if (!ws && !isAbsolutePath(rawPath)) return;
      out.push({
        toolName,
        action: spec.action,
        rawPath,
        absPath: resolveToolPath(rawPath, workspaceDir),
      });
    };
    if (Array.isArray(raw)) {
      if (spec.itemField) {
        for (const item of raw) {
          pushPath(item && typeof item === 'object'
            ? (item as Record<string, unknown>)[spec.itemField]
            : undefined);
        }
      } else if (spec.array) {
        for (const value of raw) pushPath(value);
      } else {
        // 未声明为数组的字段收到数组：保持 fail-closed，交给上层拒绝。
        pushPath(raw);
      }
      continue;
    }
    pushPath(raw);
  }

  // ★ file_edit 的 patch 模式（2026-10-19）：目标路径写在补丁段头里，args.path 为空。
  //   不在这里抽 → 一条 *** Update File: C:/Windows/... 的补丁会**绕过越界判定**静默写入。
  //   解析器复用 core 的唯一实现（不在这里另写一份）。
  //   语法不合法时补丁根本不会执行（工具会返回错误），故无需在此拦截。
  if (toolName === 'file_edit' && typeof args.patch === 'string' && args.patch.trim()) {
    const parsed = parseApplyPatch(args.patch);
    if (parsed.ok) {
      for (const op of parsed.ops) {
        const p = op.path.trim();
        if (!p) continue;
        if (!ws && !isAbsolutePath(p)) continue; // 与上方同一口径：无工作目录的相对路径不判
        out.push({
          toolName,
          action: 'write',
          rawPath: p,
          absPath: resolveToolPath(p, workspaceDir),
        });
      }
    }
  }

  return out;
}

export interface PathGuardInput {
  toolName: string;
  args: Record<string, unknown> | null | undefined;
  /** 当前会话工作目录（相对路径的解析基准） */
  workspaceDir?: string | null;
  /**
   * 会话权限模式（审批矩阵的输入）。
   * ★ 可选，缺省 `'default'` —— 与改动前行为完全一致（越界才问）。
   *   传 `'readonly'` 时界内写也会判为需授权（与 checkToolPermission 的口径统一，纵深防御）；
   *   传 `'all'` 时直接放行（调用方通常已整体跳过本守卫）。
   */
  mode?: PermissionMode;
  /** 任务绑定的服务端执行域；缺省使用进程部署形态。 */
  executionProfile?: ExecutionProfile;
  /**
   * ★★★ 允许访问的根集合。**必须包含产物目录** ——
   *   产物根 = 空间目录 > 工作目录 > 数据根（services/artifact-dir.ts:100-104），
   *   **不等于**工作目录：用户绑了空间目录、或未设工作目录时，产物落在别处。
   *   漏掉它 → `file_write` 写自己的产物被拦 → 生成全挂（最坏的误伤）。
   *   ★ 用 `allowedRootsFor()` 算，不要在调用方各写一遍（本项目既有教训：入口各写一遍必漂移）。
   */
  allowedRoots: string[];
  /** 本会话用户已授权的目录（弹窗授权结果，父目录粒度） */
  authorizedDirs?: string[];
}

/**
 * 算出一次调用允许访问的全部根 —— **允许根的唯一定义处**（三入口共用）。
 *
 * ★★★ 为什么必须包含产物目录，且用**真实实现**算而不是调用方各写一遍：
 *   产物根 = 空间目录 > 工作目录 > 数据根（`resolveArtifactRoot`，三者**择一**）。
 *   早期我在验证脚本里手工复刻这段逻辑，**复刻错了**（把三者当"同时成立"），
 *   结果"无空间时数据根产物"被判越界 → 差点得出"实现有 bug"的错误结论。
 *   ⇒ 教训：**允许根不能在任何地方被复刻**，只能有一个定义（这里）。
 *
 * @param workspaceDir 会话工作目录
 * @param conversationId 会话 id（产物目录按它归档）
 */
export function allowedRootsFor(
  workspaceDir?: string | null,
  conversationId?: string | null,
  executionProfile: ExecutionProfile = getExecutionProfile(),
): string[] {
  const roots: string[] = [];
  const ws = (workspaceDir || '').trim();
  const hosted = isHostedNetworkProfile(executionProfile);
  if (ws) roots.push(ws);
  if (conversationId) {
    for (const category of ['intermediate', 'deliverable', 'upload'] as const) {
      try {
        const r = resolveArtifactDirFor({ conversationId, category });
        // ★ 用 **root**（产物根）而不是仅具体分类目录：同一根下的其它分类目录也该放行
        //   （否则 file_read 读自己上一轮的 intermediate 会被拦）。
        // 托管网络版只允许会话产物根落在当前用户受管工作区内，防止旧本地会话把宿主机目录带进 allowed roots。
        if (hosted) {
          if (r.root && ws && isWithinRoot(r.root, ws)) roots.push(r.root);
          if (r.dir && ws && isWithinRoot(r.dir, ws)) roots.push(r.dir);
        } else {
          if (r.root) roots.push(r.root);
          if (r.dir) roots.push(r.dir);
        }
      } catch { /* 解析失败不阻断：少一个根最多多弹一次窗，不会误放行 */ }
    }
  }
  // 兜底：连会话 id 都没有时，至少用全局工作目录/数据根（与 resolveArtifactRoot 同序）。
  // 不加兜底会让"没有任何根"→ checkPathAccess 保守报 need-auth → 所有调用都弹窗。
  if (!hosted && roots.length === 0 && ws) roots.push(ws);
  if (!hosted && roots.length === 0) {
    const globalWs = (serverState.workspaceDir || '').trim();
    if (globalWs) roots.push(globalWs);
  }
  return [...new Set(roots.map((r) => r.replace(/[\\/]+$/, '')))].filter(Boolean);
}

export type PathGuardVerdict =
  | { kind: 'allow' }
  | { kind: 'need-auth'; items: PathAccessItem[]; hostedHardDeny?: boolean }
  /**
   * 硬拒绝（2027-01-01）：与授权无关、任何权限档位都不放行。
   * 目前只用于「写 `.git` 目录」—— 仓库元数据被写坏/注入 hook 等价于任意代码执行，
   * 且不存在需要模型直接写 `.git` 的正当用法（应用自身写 `.git/info/exclude` 不走工具链）。
   */
  | { kind: 'deny'; items: PathAccessItem[]; reason: string };

/** 路径里是否含 `.git` 这一级目录（`.gitignore` 等不算） */
export function isGitInternalPath(p: string): boolean {
  if (!p) return false;
  const segs = String(p).replace(/\\/g, '/').split('/');
  return segs.some((s) => s.toLowerCase() === '.git');
}

/**
 * 判定一次工具调用是否需要用户授权。
 *
 * 返回 `allow` = 全部目标都在允许根内（或该工具不碰路径）；
 * 返回 `need-auth` = 存在越界目标，**需要用户点头**（调用方决定弹窗 / 拒绝）。
 *
 * ★ 一次列出**全部**越界项（同一次调用里 `doyz` 可能同时给 file + out）
 *   —— 逐个弹是体验灾难（本项目既有约定：一次问全，不要挤牙膏）。
 */
export function checkPathAccess(input: PathGuardInput): PathGuardVerdict {
  const {
    toolName,
    args,
    workspaceDir,
    allowedRoots,
    authorizedDirs = [],
    mode = 'default',
    executionProfile = getExecutionProfile(),
  } = input;
  const roots = [...allowedRoots, ...authorizedDirs].filter((r): r is string => !!r && !!r.trim());

  // 命令类：抽不到路径 → 整条命令授权（调用方按会话记「首次授权」）
  // ★ 是否询问由审批矩阵决定：exec + 位置不可知 → readonly/default 询问，all 放行。
  if (COMMAND_TOOLS.has(toolName)) {
    if (permissionDecision(mode, 'exec', 'unknown') === 'allow') return { kind: 'allow' };
    return {
      kind: 'need-auth',
      items: [{
        toolName,
        action: 'write',
        absPath: '',
        rawPath: summarizeCommandArgs(args),
        // 授权卡要能看到"这条命令在哪个目录跑"；命令类工具省略 cwd 时默认工作目录
        ...commandExecutionScope(args, roots, workspaceDir || ''),
      }],
      ...(isHostedNetworkProfile(executionProfile) ? { hostedHardDeny: true } : {}),
    };
  }

  const items = collectPathArgs(toolName, args, workspaceDir);
  if (items.length === 0) return { kind: 'allow' };

  // ★★ `.git` 写保护（2027-01-01）：写工具落进 `.git/` 直接硬拒绝，不给授权入口。
  //   写 `.git/hooks/*` / `.git/config` 等于往仓库里埋代码执行点，且与工作目录边界无关。
  const gitWrites = items.filter((it) => it.action === 'write' && (isGitInternalPath(it.absPath) || isGitInternalPath(it.rawPath)));
  if (gitWrites.length > 0) {
    return {
      kind: 'deny',
      items: gitWrites,
      reason: '禁止通过工具写入 .git 目录（仓库元数据/钩子/配置）',
    };
  }

  if (roots.length === 0) {
    // 没有任何允许根（未设工作目录且产物解析失败）→ 不能"默认全放行"，
    // 也不能"全部拦死"（会把整个应用卡住）。交由调用方按策略处理：
    // 这里保守报 need-auth，让调用方在"无人值守"时明确拒绝、有前端时问用户。
    return {
      kind: 'need-auth',
      items,
      ...(isHostedNetworkProfile(executionProfile) ? { hostedHardDeny: true } : {}),
    };
  }
  // ★ 这里只回答**位置**问题（界内/越界），动作级审批已由 checkToolPermission 处理过。
  //   所以固定用 action='read' 过矩阵：否则 readonly 下"界内写"会在这里**二次弹窗**
  //   （用户刚在工具授权卡上点过同意，紧接着又被问一遍同一个调用）。
  //   矩阵对"越界"和 all/readonly 的区分仍然生效，单一实现不破。
  const needAuth = items.filter((it) => {
    const scope = roots.some((r) => isWithinRoot(it.absPath, r)) ? 'inside' : 'outside';
    return permissionDecision(mode, 'read', scope) === 'ask';
  });
  if (needAuth.length === 0) return { kind: 'allow' };
  return {
    kind: 'need-auth',
    items: needAuth,
    ...(isHostedNetworkProfile(executionProfile) ? { hostedHardDeny: true } : {}),
  };
}

/** 把命令类工具的入参压成一行给用户过目（截断防超长）；危险命令判定也用它做扫描文本 */
export function summarizeCommandArgs(args: Record<string, unknown> | null | undefined): string {
  if (!args) return '';
  const cmd = typeof args.command === 'string' ? args.command : '';
  const cmdArgs = Array.isArray(args.args) ? (args.args as unknown[]).map(String) : [];
  if (cmd) return [cmd, ...cmdArgs].join(' ').slice(0, 500);
  if (typeof args.code === 'string') {
    return args.code.replace(/\s+/g, ' ').trim().slice(0, 500);
  }
  try { return JSON.stringify(args).slice(0, 500); } catch { return ''; }
}

/**
 * 命令类工具的执行目录（授权卡展示 + 越界提示，2026-10-19）。
 *
 * ★ 只对**绝对路径 cwd** 做越界判定：解析后仍非绝对（无工作目录的裸相对路径）时，
 *   execFile 的基准是**桌面主进程目录**，服务端算不准 —— 宁可标"无法判定"。
 * ★ `defaultCwd` 是"省略 cwd 时的默认目录"，由命令类工具传会话工作目录
 *   （执行侧 CmdExecTool / PythonExecTool 同口径）。
 */
export function commandExecutionScope(
  args: Record<string, unknown> | null | undefined,
  roots: string[],
  defaultCwd = '',
): { cwd: string; cwdInside?: boolean; cwdExplicit: boolean } {
  const raw = args && typeof args.cwd === 'string' ? args.cwd.trim() : '';
  const fallback = (defaultCwd || '').trim();
  if (!raw && !fallback) return { cwd: '', cwdExplicit: false };
  // 与 CmdExecTool 同一解析出口：显式相对 cwd 也基于工作目录
  const effective = raw ? resolveToolPath(raw, fallback) : fallback;
  if (!isAbsolutePath(effective)) return { cwd: effective, cwdExplicit: !!raw };
  const abs = path.resolve(effective);
  const inside = roots.filter((r) => !!r && !!r.trim()).some((r) => isWithinRoot(abs, r));
  return { cwd: abs, cwdInside: inside, cwdExplicit: !!raw };
}

// ───────────────────────── 会话级授权状态（内存） ─────────────────────────
//
// ★ 为什么第一版只做**会话级**（不做全局持久化）：
//   越界访问本身是低频动作，会话级已能消掉绝大多数重复弹窗；
//   而"全局长期授权"会**持续扩大攻击面**（用户半年后忘了自己授权过 `C:/`），
//   价值与风险不成正比。全局授权目录留作后续可选（见方案 2.5）。

/** 会话 → 已授权目录集合（父目录粒度） */
const authorizedDirsByConv = new Map<string, Set<string>>();
/** 会话 → 是否已授权命令类工具（cmd_exec / python_exec） */
const commandAuthorizedConvs = new Set<string>();
/**
 * 会话 → 已「本会话内允许」的危险工具集合（2026-10-21）。
 *
 * ★ 为什么需要：危险工具默认确认（`isDangerousTool` 那条）此前**只给"仅此次"**，
 *   而 python_exec 这类工具一个任务里会被调几十次（抓一章跑一次），于是每次都要点一遍
 *   "我已确认" —— 用户实报「能不能一次授权就好了」。
 *   粒度刻意按**工具名 + 会话**：放行的是 `python_exec`、不是"所有命令"，换工具仍会问，
 *   换会话也重新问，不会把授权扩散成长期攻击面。
 */
const dangerAuthorizedByConv = new Map<string, Set<string>>();

/** 记录「允许该目录（本会话）」。dir 传目标路径，内部存其父目录。 */
export function authorizeDir(conversationId: string, targetAbsPath: string): string {
  const dir = path.dirname(path.resolve(targetAbsPath));
  let set = authorizedDirsByConv.get(conversationId);
  if (!set) { set = new Set(); authorizedDirsByConv.set(conversationId, set); }
  set.add(dir);
  return dir;
}

/** 取本会话已授权目录（判定时并入允许根） */
export function getAuthorizedDirs(conversationId: string): string[] {
  const set = authorizedDirsByConv.get(conversationId);
  return set ? [...set] : [];
}

/** 本会话是否已授权命令类工具 */
export function isCommandAuthorized(conversationId: string): boolean {
  return commandAuthorizedConvs.has(conversationId);
}

/** 记录「允许命令类工具（本会话）」 */
export function authorizeCommand(conversationId: string): void {
  commandAuthorizedConvs.add(conversationId);
}

/** 本会话是否已「允许该危险工具」（2026-10-21，按工具名粒度） */
export function isDangerToolAuthorized(conversationId: string, toolName: string): boolean {
  return dangerAuthorizedByConv.get(conversationId)?.has(toolName) === true;
}

/** 记录「本会话内允许该危险工具」（只放行这一个工具，不扩散到其它危险工具） */
export function authorizeDangerTool(conversationId: string, toolName: string): void {
  if (!conversationId || !toolName) return;
  let set = dangerAuthorizedByConv.get(conversationId);
  if (!set) { set = new Set(); dangerAuthorizedByConv.set(conversationId, set); }
  set.add(toolName);
}

/** 清理会话授权（会话删除/结束时调用；不调也只是内存泄漏一小块，不影响正确性） */
export function clearAuthorization(conversationId: string): void {
  authorizedDirsByConv.delete(conversationId);
  commandAuthorizedConvs.delete(conversationId);
  dangerAuthorizedByConv.delete(conversationId);
}

/** 供测试重置全部状态 */
export function resetAllAuthorizations(): void {
  authorizedDirsByConv.clear();
  commandAuthorizedConvs.clear();
  dangerAuthorizedByConv.clear();
}

// ───────────────────────── 已知不覆盖（必须随交付说明，不能装作没有）─────────────────────────
//
// 1. **`cmd_exec` 的 `args` 数组**：`["python", "C:/outside/x.py"]` —— 路径在数组元素里，
//    字段名不固定，静态抽取不可能。已按用户决策走「整条命令首次授权 + 全量审计」（COMMAND_TOOLS）。
// 2. **`python_exec` 的代码字符串**：`open("C:/outside/x")` —— 静态抽取在原理上不可能（等价于
//    静态分析任意程序）。同上，走整条命令授权。
// 3. **数组型路径参数**（如 `media_compose.segments[].file`）：本版只支持**顶层字符串字段**。
//    接入方式与 media_edit 同（在 TOOL_PATH_ARGS 加条目即可），但需要先把抽取函数扩展为
//    支持"数组元素里的字段" —— 留作后续，**当前不装作已覆盖**。
// 4. **MCP / 自定义工具**（`mcp_*` / `custom_*`）：外部来源，副作用不可静态判定 ——
//    只读会话已由 tool-permission 的 UNCONTROLLABLE_PREFIXES 拒绝；full 模式下仍可任意访问，
//    属"外部来源不可控"，本模块不覆盖。
// 5. **Web 端**：apps/web/src/platform.ts 的 WebFs 天然限制在用户授权的 rootHandle 内
//    → 本来就有边界（弹窗在 Web 端基本不会触发，保留作二道防线）。
