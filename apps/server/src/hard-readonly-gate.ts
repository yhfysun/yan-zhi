/**
 * 运行时「硬只读」闸门（2026-12-05 · Selune-Agent工程机制接入方案 §5.3 / §7.3，
 * 同时是多 Agent 可追溯知识库沉淀方案 §6.3 的共用底座）
 *
 * ★ 为什么需要它，和现有 readonly 有什么区别：
 *   现有 readonly（`tool-permission.ts`）是**询问制** —— 写类工具首次调用会弹授权卡，
 *   用户批准就放行。这对人机协作的只读会话是对的（用户本来就在场）。
 *   但审查 Agent（Selûne §5.3）与知识审计员（知识库 §6.3）的语义完全不同：
 *   **它们是无人值守的自动审查者**，而且它们的职责就是「只读地看」——
 *   如果弹出授权卡，要么没人应答（任务卡死），要么用户随手批准（审查者就能改代码，
 *   变成自写自审，正是方案要消灭的盲区）。
 *
 * ★ 所以这里必须是**程序性硬拒绝**：即使模型要求写入，权限层也必须拒绝。
 *   方案原文：「仅使用提示词声明"只读"不算满足验收。」
 *   —— 提示词会被模型忽略、会被越狱，只有工具网关拦得住。
 *
 * ★ 设计原则：这是**独立的一层**，不改 `PERMISSION_MATRIX`、不改 readonly 语义。
 *   理由：既有 readonly 的"询问制"是用户明确拍板的产品语义（2026-10-18），
 *   把它改成硬拒绝会让所有只读会话失去授权能力 ⇒ 既有行为回归。
 *   审查 Agent 是**新增的一类执行者**，用新增的闸门覆盖它，语义不互相污染。
 *
 * ★ 另一条硬边界：**委派工具必须一并拒绝**。
 *   call_agent / spawn_subagent / plan_tasks 自身不写文件，但它们派发的子体可调用任意写工具。
 *   审查者若能委派，就等于间接获得写权限 —— 绕过闸门。方案 §7.3 明确要求审查 Agent
 *   只授予「只读代码、Git、测试查询工具」。
 */

/** 硬只读闸门覆盖的"角色"标识 —— 由调用方（审查 Agent / 审计员）传入 */
export type HardReadonlyRole = 'code_reviewer' | 'knowledge_auditor';

/** 会被硬拒绝的工具分类 —— 与只读审查/审计的职责直接冲突 */
export type HardDenyCategory =
  | 'write'            // 直接写文件/改状态
  | 'command'         // 执行命令（可间接改文件、装包、跑 git 写操作）
  | 'delegation'      // 委派子智能体（子体可写 ⇒ 等于间接获得写权限）
  | 'uncontrollable'  // 外部来源工具（custom_/mcp_/wf_），副作用不可判定
  | 'browser_write'   // 浏览器写类动作（改远端状态）
  | 'knowledge_write' // 知识库/笔记写入
  | 'device_write';   // 真机 / 桌面语义写入

export interface HardDenyVerdict {
  allowed: boolean;
  /** 拒绝原因（回给模型，让它改策略而不是重试） */
  reason?: string;
  category?: HardDenyCategory;
  /** 命中的工具名（诊断用） */
  toolName?: string;
}

/**
 * 写类工具清单（按**副作用实现**判，不按名字猜 —— 与 tool-permission.ts 的登记原则一致）。
 * ★ 只列"审查/审计职责下绝对不能有"的；像 code_verify 这种"只跑检查命令"的工具
 *   单独走 command 白名单（见 ALLOWED_COMMAND_TOOLS），不与写工具混为一谈。
 */
const HARD_DENY_WRITE_TOOLS = new Set([
  'file_write', 'file_edit', 'file_delete', 'file_move', 'file_copy',
  'clip_jianying',
  'note_write', 'note_edit', 'note_delete',
  'knowledge_write', 'knowledge_edit', 'knowledge_delete',
  'knowledge_compile_apply', 'kb_write',
  'api_space_memory_append',
  'api_message_send',
  'api_custom_tool_execute',
  'device_eval',
  'computer_click_element', 'computer_set_value', 'computer_mouse_click',
  'computer_mouse_drag', 'computer_scroll', 'computer_type', 'computer_press_key',
  'computer_open_app', 'computer_activate_window',
  'computer_control_act', 'computer_control_handoff', 'computer_control_end',
]);

/** 命令执行类 —— 审查 Agent 允许「跑只读检查命令」，但要显式白名单 */
const HARD_DENY_COMMAND_TOOLS = new Set([
  'cmd_exec', 'python_exec', 'code_verify', 'sandbox_exec', 'codex_exec', 'git_push',
]);

/**
 * 允许的命令类工具（只读检查用途）。
 * ★ code_verify 是"跑类型检查/测试/Lint/构建"—— 它会产生产物文件（dist/、coverage/），
 *   严格说不是纯只读。但方案 §5.3 明确说审查 Agent 应能读验证证据，
 *   且 §11 建议口径是"审查 Agent 只读，可要求补跑测试"。
 *   ⇒ 允许 code_verify，但**不允许** cmd_exec / python_exec（那两条什么都能干）。
 */
const ALLOWED_COMMAND_TOOLS = new Set([
  'code_verify',
]);

/** 委派类 —— 全部硬拒（子体可写 ⇒ 间接写权限） */
const HARD_DENY_DELEGATION_TOOLS = new Set([
  'call_agent', 'route_agent', 'spawn_subagent',
  'plan_tasks', 'reassign_task',
  'app_create_task',
]);

/** 外部来源前缀 —— 副作用不可判定 */
const HARD_DENY_UNCONTROLLABLE_PREFIXES = ['custom_', 'mcp_', 'wf_'];

/** 浏览器写类动作 */
const HARD_DENY_BROWSER_WRITE = new Set([
  'browser_click', 'browser_type', 'browser_press_key', 'browser_hover',
  'browser_fill_form', 'browser_submit_form', 'browser_select_option',
  'browser_check', 'browser_uncheck', 'browser_drag', 'browser_scroll_into_view',
  'browser_upload', 'browser_download', 'browser_login_saved',
]);

/** 角色说明（回给模型，让它知道自己被限制成什么样） */
const ROLE_SUMMARY: Record<HardReadonlyRole, string> = {
  code_reviewer: '独立代码审查员（只读）',
  knowledge_auditor: '知识库审计员（只读）',
};

/**
 * 硬只读闸门的**唯一判定入口**。
 *
 * ★ 语义分层（与既有 readonly 严格区分）：
 *   - 本函数返回 allowed=false ⇒ **硬拒绝**，不弹授权卡，模型无法绕过。
 *   - 既有 readonly 返回 needsAuthorization=true ⇒ 弹授权卡，用户可批准。
 *   两层都在时，**硬拒绝优先**。
 */
export function checkHardReadonly(
  role: HardReadonlyRole,
  toolName: string,
): HardDenyVerdict {
  const name = String(toolName || '').trim();
  if (!name) return { allowed: true };

  // ① 委派类 —— 优先级最高：它绕过的是整个闸门
  if (HARD_DENY_DELEGATION_TOOLS.has(name)) {
    return deny(role, name, 'delegation',
      `\`${name}\` 会委派子智能体，而子体可调用写工具 —— 委派即间接获得写权限，`
      + `${ROLE_SUMMARY[role]}不得使用委派类工具。`);
  }

  // ② 外部来源工具 —— 副作用不可判定
  for (const prefix of HARD_DENY_UNCONTROLLABLE_PREFIXES) {
    if (name.startsWith(prefix)) {
      return deny(role, name, 'uncontrollable',
        `\`${name}\` 来自外部（${prefix.slice(0, -1)}），副作用不可判定 —— `
        + `${ROLE_SUMMARY[role]}不得调用外部来源工具。`);
    }
  }

  // ③ 写类工具
  if (HARD_DENY_WRITE_TOOLS.has(name)) {
    return deny(role, name, 'write',
      `\`${name}\` 具有写副作用 —— ${ROLE_SUMMARY[role]}只能读取与报告，不得修改任何内容。`);
  }

  // ④ 浏览器写类
  if (HARD_DENY_BROWSER_WRITE.has(name)) {
    return deny(role, name, 'browser_write',
      `\`${name}\` 会改变页面或远端状态 —— ${ROLE_SUMMARY[role]}只允许浏览器的读取类动作。`);
  }

  // ⑤ 命令类 —— 走白名单，不在白名单的一律拒绝
  if (HARD_DENY_COMMAND_TOOLS.has(name)) {
    if (ALLOWED_COMMAND_TOOLS.has(name)) return { allowed: true };
    return deny(role, name, 'command',
      `\`${name}\` 可执行任意命令 —— ${ROLE_SUMMARY[role]}只能使用白名单内的只读检查工具`
      + `（当前白名单：${[...ALLOWED_COMMAND_TOOLS].join('、')}）。`);
  }

  // ⑥ 其它工具 —— 默认放行（读类工具）
  // ★ 注意：这里**故意放行未知工具**。若默认拒绝，模型每用一个新读工具都会被拒，
  //   反而会诱发它去试写工具。真正的边界由上面五类硬守住。
  return { allowed: true };
}

function deny(
  role: HardReadonlyRole,
  toolName: string,
  category: HardDenyCategory,
  reason: string,
): HardDenyVerdict {
  return { allowed: false, reason, category, toolName };
}

/**
 * 从工具清单里**剔除**被硬拒的工具（供组装工具列表时调用）。
 * ★ 与 `filterToolsByPermission` 的区别：那个函数现在**不再摘除任何工具**
 *   （2026-10-18 语义升级：只读=要授权，不是不能执行）；
 *   而硬只读场景下**必须真的摘掉** —— 模型看不到就不会白试，也不会浪费一轮去撞墙。
 */
export function filterHardReadonlyTools<T extends { name?: string; function?: { name?: string } }>(
  role: HardReadonlyRole,
  tools: T[],
): T[] {
  return (tools || []).filter((tool) => {
    const name = tool?.name || tool?.function?.name || '';
    return checkHardReadonly(role, name).allowed;
  });
}

/**
 * 生成喂给模型的硬只读指令段。
 * ★ 与 `permissionModePrompt`（既有 readonly）并存且**不冲突**：
 *   那段说的是"要授权"，这段说的是"连授权都没有"。
 */
export function hardReadonlyPrompt(role: HardReadonlyRole): string {
  return [
    `- 运行时硬只读闸门已开启：你是${ROLE_SUMMARY[role]}，`
    + `即使请求使用写文件、执行任意命令或委派子智能体，权限层也会**直接拒绝**（不会弹授权、不会放行）。`,
    '- 你只能：读取代码/文件/测试结果、查询 Git 状态与 diff、运行只读检查、提交结构化审查报告。',
    '- 你**不能**修改任何文件、不能执行任意命令、不能委派子智能体。'
    + '发现问题时，正确做法是**在报告里写明阻断项与代码位置**，交由原执行者修复。',
    '- 不要重试被拒绝的工具调用，也不要尝试用其它工具变通实现写入。',
  ].join('\n');
}

/** 供诊断：某角色下被硬拒的工具清单（测试与排障用） */
export function listHardDeniedTools(role: HardReadonlyRole): string[] {
  const all = [
    ...HARD_DENY_WRITE_TOOLS,
    ...HARD_DENY_DELEGATION_TOOLS,
    ...HARD_DENY_UNCONTROLLABLE_PREFIXES.map((p) => `${p}*`),
    ...HARD_DENY_BROWSER_WRITE,
    ...[...HARD_DENY_COMMAND_TOOLS].filter((t) => !ALLOWED_COMMAND_TOOLS.has(t)),
  ];
  return all.filter((t) => !checkHardReadonly(role, t).allowed);
}
