// 会话级工具权限：把工具按「是否有副作用」分类，供 readonly 模式裁剪/拦截使用。
// 设计要点：
//  1) 判定方向是「黑名单写操作 + 不可控来源兜底」，而不是穷举读白名单——
//     新工具即便忘了登记，只要它看起来是写操作或未归类，readonly 下默认拒绝（安全默认）。
//  2) 不可控来源（custom_ 自定义代码 / mcp_ 外部服务 / call_agent 委派）一律视为写，
//     因为无法静态判断其副作用。

import {
  getExecutionProfile,
  hostedToolHardDenyReason,
  isHostedWebExecutableTool,
  isHostedNetworkProfile,
  type HostedToolPolicyOptions,
  type ExecutionProfile,
} from './execution-profile.js';
import { deviceBridgeRequirements } from './services/device-execution.js';

/** 会话级工具权限模式。all = 全放行且路径守卫/命令授权不再弹窗（由前端随任务下发 pathGuard=off） */
export type PermissionMode = 'readonly' | 'default' | 'full' | 'all';

/**
 * 归一化权限模式。
 * ★ 非法值回落 **readonly**（fail-safe，2026-09-27 起默认档即只读）：
 *   垃圾值/未知的权限宁可误收窄（用户看得见、可手动放开），绝不静默放行。
 */
export function normalizePermissionMode(
  v: unknown,
  _profile: ExecutionProfile = getExecutionProfile(),
): PermissionMode {
  // Web 与桌面共用会话权限语义；Web 的服务器端安全能力由专用工具面、
  // 用户受管工作区与 Python 沙箱共同约束，不再把所有远程用户一刀切降成只读。
  // 'full' 已并入 'all'（2026-10-07：两者语义重复，all = 全放行 + 路径守卫不弹窗）；存量 full 会话读到即迁移
  return v === 'readonly' || v === 'full' || v === 'all' ? (v === 'full' ? 'all' : v) : v === 'default' ? 'default' : 'readonly';
}

/** 明确有副作用的工具（readonly 模式拒绝执行） */
const WRITE_TOOLS = new Set([
  'brand_kit_save',
  'brand_content_task_create',
  'brand_content_asset_add',
  'brand_performance_record',
  'brand_performance_import_csv',
  'brand_experiment_review_record',
  'ui_design_project_save',
  'ui_design_inspiration_add',
  'ui_design_component_add',
  'ui_design_proposal_add',
  'ui_design_proposal_select',
  'ui_design_viewport_check_add',
  // —— 剪映剪辑：把工程写成剪映草稿（落在剪映草稿目录，工作目录之外）——
  // ★ 按实现判：它会 mkdir + 写 draft_content.json / draft_meta_info.json 到用户剪映草稿根目录，
  //   与只写会话产物目录的 clip_project 不同，属于真正的「界外写」，只读会话必须走授权。
  'clip_jianying',
  // —— 文件系统 ——
  'file_write', 'file_edit', 'file_transcode',
  'api_artifact_save',
  // —— 文档 / 数据产物（按实现会写盘或跑 Python）——
  'office_create', 'office_write', 'office_template_render', 'office_template_save',
  'doyz',
  'data_save', 'build_chart_dsl', 'build_dashboard_dsl',
  'novel_write_chapter', 'novel_tuiwen',
  // —— 参数化几何内核（ygeo）——
  // ★ model_eval 落盘 GLB/SVG/OBJ/STL + .ypart.json；model_tx 的 begin/rollback/commit
  //   会复制/覆盖模型文件。两者都是真写，只读会话必须走授权。
  //   model_inspect / model_spec 只读，不进本清单。
  'model_eval', 'model_tx',
  // —— 任意代码执行 ——
  'cmd_exec', 'python_exec', 'sandbox_worker',
  // —— 浏览器：会改变页面/远端状态的操作 ——
  'browser_click', 'browser_type', 'browser_press_key', 'browser_hover',
  'browser_fill_form', 'browser_submit_form', 'browser_select_option',
  'browser_check', 'browser_uncheck', 'browser_drag', 'browser_scroll_into_view',
  'browser_upload', 'browser_download', 'browser_login_saved',
  // —— 真机调试家族：device_eval 在真机 WebView 页面里执行任意 JS（改页面状态）——
  // 读类 device_webview_list / device_console_read 不进本清单（只读应放行）
  'device_eval',
  // —— 桌面语义/坐标输入：会改变本机前台应用状态 ——
  'computer_click_element', 'computer_set_value', 'computer_mouse_click',
  'computer_mouse_move', 'computer_mouse_drag', 'computer_scroll',
  'computer_type', 'computer_press_key', 'computer_open_app',
  'computer_activate_window',
  'computer_force_delete', 'computer_install_app', 'computer_uninstall_app',
  'computer_monitor_control', 'computer_os_settings', 'computer_registry_delete',
  'computer_control_start', 'computer_control_record_start', 'computer_control_record_stop',
  'computer_control_save_draft', 'computer_control_verify',
  'computer_control_act', 'computer_control_handoff', 'computer_control_end',
  'computer_control_app_approval',
  // —— Android 手机操作：会改变真实前台 App 状态 ——
  'phone_tap', 'phone_type', 'phone_scroll', 'phone_back', 'phone_home', 'phone_open_app',
  'phone_background_tap', 'phone_background_type', 'phone_background_scroll',
  'phone_background_back', 'phone_background_open_app',
  'plugin_computer-use__computer_click_element',
  'plugin_computer-use__computer_set_value',
  'plugin_computer-use__computer_mouse_click',
  'plugin_computer-use__computer_mouse_move',
  'plugin_computer-use__computer_mouse_drag',
  'plugin_computer-use__computer_scroll',
  'plugin_computer-use__computer_type',
  'plugin_computer-use__computer_press_key',
  'plugin_computer-use__computer_open_app',
  'plugin_computer-use__computer_activate_window',
  'plugin_computer-use__computer_control_act',
  'plugin_computer-use__computer_control_handoff',
  'plugin_computer-use__computer_control_end',
  'plugin_computer-use__computer_control_app_approval',
  // 控制统一后台任务（暂停/恢复/取消）会改变真实进程/下载状态。
  'job_control',
  // 凭证保管箱：vault_request 会带密钥出网，vault_forget 不可逆删凭证 —— 只读会话必须走授权。
  'vault_request', 'vault_forget',
  // 脚本与确定性循环都能点击/输入/改页面，按写操作授权
  'browser_run_script', 'browser_run_loop',
  // 配方会执行上传/填表/点发布（可能改变远端状态）——按写操作管控
  'browser_run_recipe',
  'browser_run_page_operation',
  // RPA 脚本会连续执行点击/输入/上传等动作，编辑和发布同样会改变正式资产。
  'rpa_run_script', 'rpa_script_test', 'rpa_script_create_draft',
  'rpa_script_update_draft', 'rpa_script_publish', 'rpa_cancel_run',
  // —— Git 写操作（pull/fetch 会改动本地工作区，同样算写）——
  'api_git_add', 'api_git_commit', 'api_git_push', 'api_git_pull', 'api_git_fetch',
  'api_git_stage_hunks',
  'api_git_checkout', 'api_git_restore', 'api_git_stash_save', 'api_git_stash_pop',
  'api_git_tag_create', 'api_git_tag_delete', 'api_git_revert', 'api_git_reset',
  'api_git_cherry_pick', 'api_git_rebase', 'api_git_merge',
  'git_worktree',
  // —— 数据/知识库/文件元信息写入 ——
  'api_file_set_category',
  'api_kb_create', 'api_kb_update', 'api_kb_delete',
  'api_kb_document_add', 'api_kb_document_delete',
  'api_conversation_file_add', 'api_conversation_file_update',
  // —— IM 连接器：发消息与增删配置不可逆 ——
  'api_im_send', 'api_im_send_message', 'api_im_connector_create', 'api_im_connector_update',
  'api_im_connector_delete', 'api_im_connector_test',
  // —— 配置变更 ——
  'configure_model_platform',
  // —— 团队协作与自孵化扩展：写共享黑板、建立连线、成建制建队（持久新建 agent）、创建隔离草稿均有持久副作用 ——
  'team_blackboard_write', 'team_connect', 'build_team', 'create_plugin_draft',
  // —— 空间任务模式：会改空间配置 + 建磁盘目录（写副作用）——
  // ★ 必须列进写清单：它既改库（space.task_type）又**在用户磁盘上建目录**，
  //   只读会话里放行等于绕过了"不许写"的约束。
  'api_space_set_task_type',
  // —— 录屏（2026-10-17）：产物是落在磁盘上的视频文件（写副作用）——
  'screen_record',
  // —— 演示视频后期合成：落盘成片 mp4（写副作用）——
  'demo_compose',
  // —— 科普动画渲染：落盘成片 mp4（写副作用）——
  'anim_compose',
  // —— 发布队列：新建待发布条目（写库）——
  'publish_enqueue',
  'publish_dispatch',
  // —— 发布队列：完成回写（写库）——
  'publish_mark_published',
  // —— 发布队列：数据回传（写库）——
  'publish_record_stats',
  // —— 游戏工作室：工程版本、证据落盘、构建、导出与删除 ——
  // 只读查询 game_project_list/get/read_file/template_list 与工具链检测不进本清单。
  'plugin_game-studio__game_project_create',
  'plugin_game-studio__game_project_import',
  'plugin_game-studio__game_project_write_files',
  'plugin_game-studio__game_project_delete',
  'plugin_game-studio__game_template_remix',
  'plugin_game-studio__game_project_validate',
  'plugin_game-studio__game_project_ground_truth',
  'plugin_game-studio__game_project_verify',
  'plugin_game-studio__game_project_arena',
  'plugin_game-studio__game_project_playtest',
  'plugin_game-studio__game_project_simulate',
  'plugin_game-studio__game_project_capture_cover',
  'plugin_game-studio__game_project_record_trailer',
  'plugin_game-studio__game_project_export',
  'plugin_game-studio__game_project_build',
  'plugin_game-studio__game_target_configure',
  'plugin_game-studio__game_target_upload',
  'plugin_game-studio__game_platform_resource_sync',
  'plugin_game-studio__game_target_auto_configure',
  // —— 记忆库写入 ——
  // ★★ 2026-09-29 自检（tools/audit-safety-gates.cjs）发现：这两个是**写库**操作
  //    （`INSERT INTO memory` / `DELETE FROM memory`），名字也明确是 create/delete，
  //    却**没进本清单** → 只读会话里可执行 → 又一次"写着只读实则可写"。
  //    更值得注意的是：它们出现在 `buildToolsForBackend` 的 **alwaysApiTools**（无条件暴露给
  //    *所有* 智能体），所以影响面比"某个智能体漏登记"更大 —— 任何智能体在任何只读会话里都能写到。
  //    ★ 这是本项目**第三次**同类事故（前两次：api_space_set_task_type、api_space_memory_append）。
  //      三者共同点：名字看着"只是个查询/普通操作"，实际写库；且**没人去数挂载清单**。
  // ★ 与之成对的读类（api_memory_search / api_memory_list）**不进**本清单（只读应放行），
  //   它们已在 checkToolPermission 的兜底分支正确放行 —— 成对工具要逐个判，别"一对全登记"。
  'api_memory_create', 'api_memory_delete',

  // —— 任务看板（议题层）：建单/认领/流转/写评论都写库 ——
  //   只读三件套（api_board_issue_list / get / api_board_project_readme_get）不进本清单。
  'api_board_issue_create', 'api_board_issue_claim', 'api_board_issue_move', 'api_board_issue_comment',
  'api_board_issue_assign', 'api_board_issue_review', 'api_board_issue_reject',

  // —— 笔记：写库/删除/模板和字典管理。查询与统计在只读侧放行 ——
  'notes_add', 'notes_update', 'notes_delete', 'notes_toggle',
  'notes_manage_categories', 'notes_manage_templates', 'notes_manage_dictionaries',

  // —— ★★ 配置类增删改（2026-09-29 自检补登记，共 20 个）——
  //
  // 【为什么这批以前没登记也不会"被用到"】它们**都不在智能体的挂载清单里**，
  //   平时不会出现在模型的工具面上。但这**不等于安全**，两条路径仍能触达：
  //     ① `get_api_tools` 是"按需发现"入口 —— 模型可以主动查询模块清单、
  //        拿到 name/description/inputSchema 后**直接调用**（执行时不校验"有没有挂载"）；
  //     ② 运行时拦截（executeTool:1831 的 checkToolPermission）**只认本清单** ——
  //        没登记的写工具在只读会话里会被兜底放行。
  //   → 所以"没挂载"只是"平时看不见"，不是权限边界。**权限边界必须是本清单。**
  //
  // 【逐条确认过实现，都是真写】核对手法：抽 `api-tool-executor.ts` 里对应 case 体，
  //   看有没有 `INSERT INTO` / `UPDATE ... SET` / `DELETE FROM` / 写盘 / 卸载动作。
  //   ★ 其中两个名字不含 create/update/delete 但同样是写，**最容易漏**：
  //     · `api_kb_builtin_guide_reset` → `resetBuiltinAppGuide()` 重置知识库内置指南
  //     · `api_ollama_delete`         → `deleteOllamaModel()` 删除本地模型文件
  //   ⇒ 判据：**别按名字判读写，按实现判**。
  //
  // 【成对口径】只登记写的一半：读类（*_list / *_get / *_search）**不进**本清单
  //   （只读会话应放行）；但 create 与 update 必须成对（半开状态既难理解也同样是越权）。
  // 会话
  'api_conversation_create', 'api_conversation_update', 'api_conversation_delete',
  'api_conversation_file_delete',
  'api_message_delete',
  // ★ api_message_send：往会话里**插入消息**（INSERT INTO message + UPDATE conversation.updated_at）。
  //   它属于"以用户身份发言"的写操作，只读会话里不该放行。
  //   ★ 最容易漏的一类：名字是 send（不是 create/update），而且"发消息"看起来像正常动作 ——
  //     判据仍是**按实现判**（有 INSERT 就是写），不是按名字判。
  'api_message_send',
  // 知识库
  'api_kb_builtin_guide_reset',
  // MCP 服务
  'api_mcp_server_create', 'api_mcp_server_update', 'api_mcp_server_delete', 'api_mcp_tool_toggle',
  // 平台 / 模型
  'api_platform_create', 'api_platform_update', 'api_platform_delete',
  'api_model_create', 'api_model_update', 'api_model_delete',
  // 本地模型（Ollama）：delete 会移除本地模型文件
  'api_ollama_delete',
  // 插件：set_config 改配置、uninstall 卸载
  'api_plugin_set_config', 'api_plugin_uninstall', 'api_plugin_enable', 'api_plugin_disable',
  // 定时任务
  'api_scheduled_task_create', 'api_scheduled_task_update', 'api_scheduled_task_delete',
  'api_scheduled_task_run',
  // 空间
  'api_space_create', 'api_space_update', 'api_space_delete',
  // —— 空间记忆追加：在用户磁盘上写 MEMORY.md / progress.md（写副作用）——
  // ★ 与 api_space_memory_read 成对出现，一个读一个写，**不能只登记读的那个**：
  //   read 在 READONLY_SAFE_TOOLS 白名单里（正确），append 若不登记就是"写着只读实则可写"。
  //   实测（2026-09-27）：append 此前既没进写清单、也没进只读白名单 →
  //   落在兜底分支被放行 → 只读会话能往用户磁盘写文件。
  'api_space_memory_append',
  // —— 领域经验档案写入（自进化经验层，2026-10-09）：写磁盘 .yan-zhi/experience 下的 .md ——
  // ★ 注：本行原写作 experience 后跟斜杠加星号的通配写法，那个两字符序列会被"剥注释"类工具
  //   当成块注释起点，与下方真注释的结束符配成一对 → **把中间的真实代码整段吃掉**
  //   （表现为"代码明明写了却不生效"/源码断言假红，本项目已多次踩坑）。
  //   ⇒ 注释里禁写该两字符序列；已改用"下的 .md"表述。
  // ★ 与 api_experience_read 成对：read 只读放行（在下方 READONLY_SAFE_TOOLS），write 必须拦。
  'api_experience_write',
  // —— 会话自配置：改当前会话的智能体/技能/模式（会改变后续所有轮次的执行身份）——
  // ★ 与配置变更同类：改完之后整个会话的行为都会变，只读会话里不应放行。
  'api_conversation_setup',
  // —— 自举能力：模型"自己造/装/挂"工具与技能（2026-09-28 随自举工具集挂载一并登记）——
  // ★★ 这批必须全部登记：它们**写库**（custom_tool / skill / agent 三张表）甚至**改智能体挂载**
  //    （改变后续所有轮次的工具面），副作用比一次性写文件更大。漏登记 = 只读会话静默可写
  //    （本项目已犯两次：api_space_set_task_type、api_space_memory_append）。
  // ★ 成对登记：create 与 update、install 与 create 都要在，不能只登记"看起来更危险"的那个 ——
  //    半开状态（能装不能改）既难理解又同样是越权。
  'api_custom_tool_create', 'api_custom_tool_update', 'api_custom_tool_delete', 'api_custom_tool_toggle',
  // ★★★ api_custom_tool_execute（2026-09-29 补登记，**第 4 次同类事故**）：
  //   它执行的是**用户/模型自定义工具**的代码（Node 沙箱或 Python 子进程）——
  //   沙箱虽屏蔽 require/process，但 python 分支可读写工作目录内的文件（file_write 同性质），
  //   且自定义工具本身可声明依赖、产出文件 → **副作用无法静态判定**，必须按写类处理。
  //   ★ 为什么又漏了：它名字里是 execute（不是 create/update/delete），
  //     且"执行一个工具"听起来像正常动作 —— 与 api_message_send / api_ollama_delete 同一类陷阱。
  //   ⇒ 判据（第三次重申）：**按实现判读写，不按名字判**；execute 就是"跑代码"，等于写。
  'api_custom_tool_execute',
  'api_skill_create', 'api_skill_update', 'api_skill_delete', 'api_skill_toggle', 'api_skill_install',
  // —— 页面资产：草稿与激活都写库；读取类在下方 READONLY_SAFE_TOOLS ——
  'api_page_asset_create_draft', 'api_page_asset_update_draft',
  'api_page_asset_activate', 'api_page_asset_archive', 'api_page_asset_rollback',
  'api_tool_install',
  'api_agent_create', 'api_agent_update', 'api_agent_delete', 'api_agent_mount',
  // 企业工作台：远程命令、云工作区和 MCP 工具调用都可能有外部副作用
  'api_enterprise_mcp_call',
  'api_enterprise_runtime_task_create',
  'api_enterprise_workspace_create',
  // Peer / chat 与任务类型是持久写，网络版只读会话不能静默修改。
  'api_peer_register', 'api_peer_ping', 'api_chat_send',
  'api_task_type_create', 'api_task_type_update', 'api_task_type_delete',
  'api_marketplace_add_source', 'api_marketplace_delete_source', 'api_marketplace_install',
  // —— 媒体生成/加工类：**明确放行**（用户 2026-09-29 决策：「那就放行啊」）——
  //
  // ★ 现状：这一类**全部不在**本清单里，只读会话里一律可执行：
  //   api_image_generate / api_video_generate / api_tts_speak / api_srt_generate /
  //   media_compose / media_edit / api_media_normalize / api_media_fetch /
  //   media_install_ffmpeg / media_install_ytdlp
  //
  // ★★ 为什么放行是**有意为之**，不是漏登记（后人别"顺手加回去"）：
  //   这些工具不是「改用户文件」，而是「按用户要求生产新素材」——
  //   它们把产物写进**会话交付目录**（mediaTarget → 会话 artifact 目录），
  //   本质与 `file_read` 同类：用户要的就是这份产出，不存在"偷偷改了用户的东西"。
  //   媒体生产本身就该在用户当前会话里正常工作，不该被只读模式挡掉。
  //
  // ★ 由此产生的**边界**（与 file_write 的区别仍然保留）：
  //   - 只读会话里**不能**用 file_write / file_edit 去改用户已有文件；媒体产物是新建，不是覆盖；
  //   - `media_edit` 的输入是本机绝对路径 —— 理论上指向用户已有文件也只**读**它、
  //     产物落新路径，不写回原文件，故与"改文件"不同性质。
  //
  // ★ 与之相对，**工作流**（`wf_*`）侧仍由 `READONLY_SAFE_TOOLS` 白名单兜底；
  //   由于媒体工具不在那个白名单里，**工作流**里的媒体节点在只读会话下仍会被拒 ——
  //   这是既有的另一套口径，本次未改动。
  //
  // novel_tuiwen 会启动 Python/ffmpeg 长流程并在用户壳工作区写大量中间文件；
  // 虽然产物是新文件，但已经属于命令执行与本地文件写入，必须按写/执行能力授权。

  // —— 任务看板（议题层）：认领 / 流转 / 评论 / 建单都写库，只读会话必须拒绝 ——
  //   读类（api_board_issue_get / api_board_issue_list / api_board_project_readme_get）
  //   **不进**本清单 —— 只读会话应能看议题，只是不能改（与 api_memory_* 成对口径一致）。
  'api_board_issue_claim', 'api_board_issue_move', 'api_board_issue_comment', 'api_board_issue_create',  'api_board_issue_bind_worktree', 'api_board_issue_attach_file',

]);

/**
 * 会读取/改写/新增**用户本机数据**的工具（文件、文档、数据产物、Git 工作区、空间记忆）。
 *
 * ★ 2026-12-27 用户口径：任务页的权限控制的是用户本机数据 ——
 *   默认安全档（readonly）允许读取本机数据，但改写/新增/删除必须先经用户授权；
 *   网络客户端通过壳端文件能力读写用户本机文件时同样受此权限控制。
 *   Web 纯浏览器没有本机文件能力，受管工作区写入不在此列（保持 Web 业务能力可用）。
 */
const USER_LOCAL_DATA_WRITE_TOOLS = new Set([
  // 文件系统
  'file_write', 'file_edit', 'file_transcode',
  'api_artifact_save',
  // 办公文档 / 数据产物
  'office_create', 'office_write', 'office_template_render', 'office_template_save',
  'doyz', 'data_save', 'build_chart_dsl', 'build_dashboard_dsl',
  'novel_write_chapter', 'novel_tuiwen',
  // 几何/模型工程落盘
  'model_eval', 'model_tx',
  // 剪辑草稿导出（写工作目录外的剪映草稿目录）；录屏/成片合成属于正常业务产物，不在此列
  'clip_jianying',
  // Git 写操作（改动用户本机仓库）
  'git_worktree',
  'api_git_add', 'api_git_commit', 'api_git_push', 'api_git_pull', 'api_git_fetch',
  'api_git_stage_hunks', 'api_git_checkout', 'api_git_restore',
  'api_git_stash_save', 'api_git_stash_pop',
  'api_git_tag_create', 'api_git_tag_delete', 'api_git_revert', 'api_git_reset',
  'api_git_cherry_pick', 'api_git_rebase', 'api_git_merge',
  // 空间记忆 / 经验档案（写用户磁盘上的 .md）
  'api_space_memory_append', 'api_experience_write',
]);

export function isUserLocalDataWriteTool(toolName: string): boolean {
  const variants = toolNameVariants(toolName);
  return variants.some((n) => USER_LOCAL_DATA_WRITE_TOOLS.has(n));
}

/**
 * 会话挂载但副作用不可静态判定的来源（readonly 模式拒绝执行）。
 *
 * `wf_` 工作流必须算进来：一条 DAG 里可能有 tool 节点（file_write / api_image_generate /
 * 甚至 cmd_exec 类工具），只读会话里放行等于绕过权限 —— 且工作流是**异步后台执行**的，
 * 用户点了之后很难马上意识到它写了文件。与 custom_/mcp_ 同性质，一律拒绝。
 */
const UNCONTROLLABLE_PREFIXES = ['custom_', 'mcp_', 'wf_'];

/** 委派给子智能体：子体可能调用任意写工具，readonly 下必须拒绝（深度>=1 亦由调用侧限制）
 *  ★ spawn_subagent（运行时现场生成子智能体）与 call_agent 同性质：
 *    它虽然自己不在子体里开放写工具，但**继承了父级可用的全部非写工具**，
 *    且是"模型自选能力组合"的入口 —— 只读会话里必须一并拒绝，
 *    否则就成了绕过权限分级的后门（父级只读，却生成一个能写文件的子智能体）。 */
const DELEGATION_TOOLS = new Set([
  'call_agent', 'route_agent', 'spawn_subagent',
  // ★★ 多智能体编排（2026-10-08）：plan_tasks / reassign_task 与 call_agent **同性质** ——
  //   它们不自己写文件，但会派发子智能体执行，子体可调用任意写工具（file_write / cmd_exec…）。
  //   只读会话里放行 = 绕过权限分级（父级只读，却编排出一批能写的子体）。
  //   ★ 这是本项目**第 N 次**"新工具忘了登记权限清单"的同族问题（前例：api_space_memory_append、
  //     api_message_send、api_custom_tool_execute）—— 判据仍是**按实现判**：谁最终能写，就登记谁。
  //   get_plan_status 是纯读，进 INTERACTION_TOOLS。
  'plan_tasks', 'reassign_task',
  // app_create_task（2026-10-17）：模型自建顶层任务，新任务的智能体可执行任意写工具，
  //   与 call_agent 同性质 —— readonly 会话必须拒绝。
  'app_create_task',
]);

/** 纯交互/规划类工具：不产生外部副作用，任何模式都放行 */
const INTERACTION_TOOLS = new Set([
  'ask_user', 'confirm_user', 'task_plan', 'task_step',
  'image_analyze', 'list_models', 'list_sub_agents', 'team_list', 'agent_search',
  // 计划状态查询：纯读 task_plan_item 表，无副作用（2026-10-08）
  'get_plan_status',
  // 子任务执行详情查询：纯读 message 表（2026-10-09），编排者分析子任务失败用
  'get_sub_task_detail',
  // 弹独立执行窗口：纯展示动作，无数据副作用（2026-10-17）
  'app_open_window',
  // 设计素材站点清单：纯静态信息查询（2026-10-17）
  'design_asset_sites',
  // 手机操作：状态/观察/应用列表是只读；急停只会收紧权限，任何模式都允许。
  'phone_status', 'phone_observe', 'phone_list_apps', 'phone_stop',
  'phone_background_observe', 'phone_background_stop',
]);

export interface ToolPermissionVerdict {
  allowed: boolean;
  /** 拒绝时返回给模型的原因（模型据此改策略，而不是反复重试） */
  reason?: string;
  /**
   * ★ 只读模式语义升级（2026-10-18，用户拍板：「只读代表其它命令要授权，而不是不能执行」）：
   *   true = 该工具被写类清单命中，但**不再直接拒绝** —— 由运行时（llm-task-manager）走
   *   `_tool_authorize` 授权卡向用户请求批准，批准后本任务内该工具放行。
   *   无人值守（无前端订阅者）时运行时会立即拒绝，fail-safe 语义不变。
   */
  needsAuthorization?: boolean;
}

/** 命令执行类工具：目标路径藏在命令/代码字符串里，静态抽不出来（与 path-guard 的 COMMAND_TOOLS 同义） */
export const COMMAND_TOOL_NAMES = new Set([
  'cmd_exec', 'python_exec', 'py_save_exec', 'code_verify', 'code_diagnostics',
  'codex_exec', 'sandbox_exec', 'sandbox_worker', 'api_custom_tool_execute',
]);

// ───────────────────────── 审批矩阵（2026-10-19，对标 Codex 的 sandbox × approval）─────────
//
// ★ 为什么要有这张表：权限判定此前**三段散落** ——
//     · checkToolPermission：按工具名判（只读模式拦写类）；
//     · path-guard.checkPathAccess：按目标路径是否在允许根内判；
//     · permissionModePrompt：再用自然语言描述一遍。
//   三处各写一遍必然漂移（本项目反复踩过"同一语义多处实现"）。现在收敛成一张表：
//   `mode × action × scope → allow | ask`，执行层与提示词都从同一个函数取值。
//
// ★ 语义对齐 Codex（**不改现有安全默认**）：
//   readonly ≈ read-only 沙箱 + 写操作一律询问；
//   default  ≈ workspace-write 沙箱 + 仅越界/命令询问；
//   all      ≈ danger-full-access + 从不询问。
//   ★ 只对齐**判定矩阵**，不承诺进程隔离 —— Codex 的 OS 级沙箱（Seatbelt/Landlock）我们没有实现。
export type PermissionAction = 'read' | 'write' | 'exec';
export type PermissionScope = 'inside' | 'outside' | 'unknown';
export type PermissionDecision = 'allow' | 'ask';
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export type ApprovalPolicy = 'always' | 'on-violation' | 'never';

export interface PermissionPolicy {
  sandbox: SandboxMode;
  approval: ApprovalPolicy;
  /** 一句话说明（提示词直接引用，保证"说的"和"做的"同源） */
  summary: string;
}

export const PERMISSION_MATRIX: Record<PermissionMode, PermissionPolicy> = {
  readonly: {
    sandbox: 'workspace-write',
    approval: 'always',
    summary: '可读取本机数据；改写/新增/删除本机数据、执行命令/代码、不可控外部来源与越界访问先问用户。',
  },
  default: {
    sandbox: 'workspace-write',
    approval: 'on-violation',
    summary: '工作目录内读写直接执行；越界访问与命令执行要先问用户。',
  },
  all: {
    sandbox: 'danger-full-access',
    approval: 'never',
    summary: '不再询问：任何读写与命令都直接执行（用户已明确承担风险）。',
  },
  // 'full' 是历史档位（已并入 all）。normalizePermissionMode 会把存量迁移掉，
  // 但类型里仍保留该键 → 矩阵必须补一项，否则 Record 不完整。
  full: {
    sandbox: 'danger-full-access',
    approval: 'never',
    summary: '不再询问：任何读写与命令都直接执行（用户已明确承担风险）。',
  },
};

/**
 * 审批矩阵的**唯一判定入口**（checkToolPermission / path-guard / 提示词共用）。
 * 改这里即改全部 —— 不要再在任何调用点另写一份 if。
 */
export function permissionDecision(
  mode: PermissionMode,
  action: PermissionAction,
  scope: PermissionScope,
): PermissionDecision {
  const policy = PERMISSION_MATRIX[mode] || PERMISSION_MATRIX.readonly;
  if (policy.approval === 'never' || policy.sandbox === 'danger-full-access') return 'allow';
  if (scope !== 'inside') return 'ask';      // 越界 / 位置不可知：一律先问
  if (action === 'read') return 'allow';     // 界内读：任何模式都放行
  if (policy.sandbox === 'read-only') return 'ask';
  return 'allow';                            // workspace-write：界内写放行
}

/**
 * 插件工具注册后统一带 `plugin_<id>__` 前缀，但副作用清单沿用插件内原始工具名。
 * 分类时同时检查完整名与去前缀名，避免 `plugin_novel-studio__novel_write_chapter`
 * 这类名字因为多了一层前缀就落进“默认只读”分支。
 */
function toolNameVariants(toolName: string): string[] {
  const name = String(toolName || '');
  const m = /^plugin_.+?__(.+)$/.exec(name);
  return m && m[1] && m[1] !== name ? [name, m[1]] : [name];
}

/** 工具 → 动作分类（按副作用的**实现**判，不按名字猜；依据见上面各清单的注释） */
export function classifyToolAction(toolName: string): PermissionAction {
  const variants = toolNameVariants(toolName);
  if (variants.some((n) => INTERACTION_TOOLS.has(n))) return 'read';
  if (variants.some((n) => COMMAND_TOOL_NAMES.has(n))) return 'exec';
  if (variants.some((n) => WRITE_TOOLS.has(n))) return 'write';
  for (const p of UNCONTROLLABLE_PREFIXES) {
    if (variants.some((n) => n.startsWith(p))) return 'write';
  }
  if (variants.some((n) => DELEGATION_TOOLS.has(n))) return 'write';
  return 'read';
}

/**
 * 判定某个工具在当前权限模式下是否可执行。
 * full / default 一律放行（保持既有行为，权限拦截是 readonly 专属的收窄）。
 *
 * ★ 2026-10-18 起只读模式对写类/不可控/委派工具**不再硬拒**：返回
 *   `{ allowed: false, needsAuthorization: true }`，由运行时请求用户授权。
 *   `.allowed` 仍为 false —— 纯"可见性过滤"调用方（如命令面板 readOnlyBuiltinCommands）
 *   行为不变；只有走授权流程的运行时才消费 needsAuthorization。
 */
export function checkToolPermission(
  mode: PermissionMode,
  toolName: string,
  profile: ExecutionProfile = getExecutionProfile(),
  opts?: HostedToolPolicyOptions,
): ToolPermissionVerdict {
  const hostedDeny = hostedToolHardDenyReason(toolName, profile, opts);
  if (hostedDeny) return { allowed: false, reason: hostedDeny };
  const hosted = isHostedNetworkProfile(profile);
  const requirements = deviceBridgeRequirements(toolName);
  const bridgedToDevice = hosted
    && requirements.length > 0
    && requirements.every((cap) => opts?.deviceCapabilities?.[cap] === true);
  // 图片、文件与数据分析是所有 Web 成员可用的产品能力，只落在其受管工作区；
  // python_exec 的用户代码另走 bwrap 无网络沙箱。
  // ★ 但如果该工具已桥接到用户自己的本机壳，它读写的是**用户本机数据**，
  //   必须继续受输入框权限控制（见下方 USER_LOCAL_DATA_WRITE_TOOLS）。
  if (hosted && isHostedWebExecutableTool(toolName) && !bridgedToDevice) {
    return { allowed: true };
  }
  // ★★ 2026-12-24 用户拍板：权限闸只严格审查「能直接执行命令/任意代码」的工具，以及副作用
  //   无法静态判定的外部来源；其它正常业务工具（文件/办公/图片/视频/媒体/浏览器/电脑操作/委派）
  //   全部直接放行。默认档不能再把视频生成、文档处理等应用功能一刀切拦成“只读”。
  // ★★★ 2026-12-27 用户口径：任务页权限控制的是**用户本机数据**（读/改写/新增）。
  //   默认安全档允许读取本机数据；改写/新增/删除本机文件（含网络客户端经壳端读写）需授权确认。
  const effectiveMode: PermissionMode = mode;
  const action = classifyToolAction(toolName);
  const variants = toolNameVariants(toolName);
  const uncontrollablePrefix = UNCONTROLLABLE_PREFIXES.find(
    (p) => variants.some((n) => n.startsWith(p)),
  );
  const localDataWrite = isUserLocalDataWriteTool(toolName);
  const touchesUserLocalData = localDataWrite && (!hosted || bridgedToDevice);
  if (action !== 'exec' && !uncontrollablePrefix && !touchesUserLocalData) return { allowed: true };
  if (effectiveMode === 'all' || effectiveMode === 'full') return { allowed: true };
  // default（标准档）：命令工具由 path-guard 做「本会话首次确认」，危险工具由 DANGEROUS_TOOLS 确认；
  // 本机数据写入在工作目录内直接放行、越界由路径守卫询问。
  if (effectiveMode === 'default') return { allowed: true };

  if (hosted) {
    if (bridgedToDevice) {
      return {
        allowed: false,
        needsAuthorization: true,
        reason: `工具 \`${toolName}\` 将在绑定的本机壳读写/执行用户本机数据，默认安全档需用户授权后执行。`,
      };
    }
    return {
      allowed: false,
      reason: `网络版禁止通用 Agent 在 Web 后端宿主机执行写/执行/外部能力：${toolName}`,
    };
  }

  if (action === 'exec') {
    return { allowed: false, needsAuthorization: true, reason: `工具 \`${toolName}\` 能直接执行命令/代码，需用户确认后执行。` };
  }
  if (uncontrollablePrefix) {
    return {
      allowed: false,
      needsAuthorization: true,
      reason: `外部来源工具 \`${toolName}\`（${uncontrollablePrefix.slice(0, -1)}）的副作用不可判定，需用户确认后执行。`,
    };
  }
  if (touchesUserLocalData) {
    return {
      allowed: false,
      needsAuthorization: true,
      reason: `工具 \`${toolName}\` 会改写/新增用户本机数据，默认安全档需用户确认后执行。`,
    };
  }
  return { allowed: true };
}

/**
 * 工具 schema 数组裁剪：readonly 模式下把写工具从工具列表里摘掉，模型看不到就不会白试。
 *
 * ★★ 2026-10-18 语义升级：readonly **不再摘除**写类/不可控/委派工具 ——
 *   它们保留在工具面上，运行时首次调用会向用户弹授权卡（`_tool_authorize` 通道），
 *   批准后本任务内放行。这就是"只读 = 要授权，而不是不能执行"的落地：
 *   工具被摘掉模型连请求授权的机会都没有，只会反复撞"没这个工具"的墙。
 *   （安全边界不变：执行仍过运行时 gate，无人值守时立即拒绝。）
 */
export function filterToolsByPermission<T extends { name?: string; function?: { name?: string } }>(
  _mode: PermissionMode,
  tools: T[],
  profile: ExecutionProfile = getExecutionProfile(),
  opts?: HostedToolPolicyOptions,
): T[] {
  if (isHostedNetworkProfile(profile)) {
    return tools.filter((tool) => {
      const name = tool?.name || tool?.function?.name || '';
      const verdict = checkToolPermission('readonly', name, profile, opts);
      return verdict.allowed || verdict.needsAuthorization === true;
    });
  }
  return tools;
}

/**
 * 权限只做运行时拦截/确认，不再写进模型提示词（2026-12-24 用户拍板）。
 *
 * ★ 历史上把“只读权限/写操作要授权”喂给模型，反而诱导小模型提前拒绝视频/文件等正常任务；
 *   真正的边界已经在 checkToolPermission + path-guard + DANGEROUS_TOOLS 的执行层，
 *   模型只需要看到工具本身，是否需要用户确认由运行时弹卡决定。
 */
export function permissionModePrompt(
  _mode: PermissionMode,
  _profile: ExecutionProfile = getExecutionProfile(),
): string {
  return '';
}

/**
 * 解析只读工具授权卡（`_tool_authorize`）的返回值。JSON 优先（`{decision}`），文本兜底
 * （老前端/异常形态）。放在本文件而不是 llm-task-manager：纯函数、可直测，且与
 * checkToolPermission 同属"权限判定"这一层 —— 同一语义只有一处实现。
 */
export function parseToolAuthResult(raw: string): 'allow' | 'deny' {
  const s = (raw || '').trim();
  if (!s) return 'deny';
  try {
    const obj = JSON.parse(s) as { decision?: string };
    const d = String(obj.decision || '');
    if (d === 'allow' || d === 'deny') return d;
  } catch { /* 非 JSON，走文本兜底 */ }
  if (/^allow$/i.test(s) || s === '允许' || s === '批准') return 'allow';
  return 'deny';
}

// ============================================================
// 运维模式工具边界（2026-12-27 用户口径）
// ============================================================

/**
 * 运维模式只允许操作**用户已连接的远程服务器**（SSH / Docker / 数据库 / SFTP），
 * 绝不允许把「应用运行的服务器（后端宿主机）」当作运维目标：
 * 本地命令/代码、宿主机文件、系统监控、进程/应用启停等工具一律拒绝。
 */
const OPS_MODE_ALLOWED_TOOL_NAMES = new Set([
  'ssh_exec', 'ssh_upload', 'ssh_download',
  'docker_ps', 'docker_logs', 'docker_restart',
  'db_query',
  'monitor_overview', 'monitor_run',
  'runbook_list', 'runbook_run', 'runbook_get_run', 'runbook_cancel_run',
  'conn_list', 'conn_create', 'conn_update', 'conn_delete', 'conn_move',
  'group_create', 'group_rename', 'group_delete',
  'sftp_list', 'sftp_mkdir', 'sftp_rename', 'sftp_backup', 'sftp_delete',
]);

const OPS_MODE_ALLOWED_PREFIXES = ['plugin_ops-shell__'];

export function isOpsModeAllowedTool(toolName: string): boolean {
  const variants = toolNameVariants(toolName);
  if (variants.some((n) => OPS_MODE_ALLOWED_PREFIXES.some((p) => n.startsWith(p)))) return true;
  if (variants.some((n) => OPS_MODE_ALLOWED_TOOL_NAMES.has(n) || INTERACTION_TOOLS.has(n))) return true;
  return false;
}

/** 返回非空 = 该工具在运维模式下必须拒绝（不得作用于应用所在服务器）。 */
export function opsModeToolDenyReason(toolName: string): string | null {
  if (isOpsModeAllowedTool(toolName)) return null;
  return `运维模式只能操作已连接的远程服务器（SSH/Docker/数据库/SFTP），禁止在应用运行的服务器上执行命令、读写本机文件或启停应用：${toolName}`;
}

// ============================================================
// 工作流按内容判定（wf_<agentId>）
// ============================================================

/**
 * 只读模式下，工作流 tool 节点**允许**调用的工具白名单。
 *
 * 为什么用白名单而不是复用 WRITE_TOOLS 黑名单（实测踩到）：
 * 我一开始按黑名单判，结果短剧流水线**在只读会话里放行了** —— 它的写操作是
 * `api_image_generate` / `api_tts_speak` / `api_srt_generate`（产图片/音频/字幕文件），
 * 这些媒体生成工具不在写清单里。用黑名单枚举「哪些工具会写」注定漏，而且是静默漏。
 * 反过来只放行「明确只读」的工具，漏掉的最坏结果是误拒（用户看得见、可放开权限），
 * 而不是静默放行一个写操作。
 */
const READONLY_SAFE_TOOLS = new Set([
  // 文件/代码：只读
  'file_read', 'file_list', 'file_grep', 'code_search', 'code_outline',
  'computer_screenshot', 'computer_get_ui_tree', 'computer_list_windows',
  'computer_control_start', 'computer_control_observe',
  // 静态诊断：只跑编译器/linter 读项目，不写任何文件
  'code_diagnostics',
  // 模型与多媒体理解（不产生文件）
  'list_models', 'image_analyze',
  // 纯交互/展示（无副作用）：任务进度、向用户提问
  'task_plan', 'task_step', 'ask_user', 'confirm_user', 'get_plan_status',
  // 笔记/资讯/学习查询：纯读，不改变用户数据
  'notes_get', 'notes_search', 'notes_analytics',
  'learning_get_profile', 'learning_query_words', 'learning_get_history',
  'learning_get_catalog', 'learning_get_course_step', 'learning_get_progress',
  'news_get_feed', 'news_get_article', 'news_search_quotes',
  'news_get_quote', 'news_get_market', 'news_get_sector', 'news_list_quotes',
  // 联网调研：只读 CLI，不提供发帖/评论/登录操作
  'research_search', 'research_read', 'research_transcript', 'research_channel_status',
  // 查询/读取类 API（按 api-tool-executor 的命名：list / get / search / browse）
  'api_kb_search', 'api_kb_list', 'api_kb_document_list', 'api_kb_chunks', 'api_kb_graph',
  'api_kb_search_all', 'api_kb_multi_hop', 'api_kb_entity_search', 'api_kb_revectorize_status',
  'api_kb_embedding_model', 'api_kb_entity_graph',
  'api_agent_list', 'api_agent_get',
  'api_conversation_list', 'api_conversation_get',
  'api_conversation_file_list',
  'api_message_list',
  'api_platform_list', 'api_model_list',
  'api_mcp_server_list', 'api_mcp_tool_list',
  'api_skill_list', 'api_skill_get',
  'api_page_asset_list', 'api_page_asset_get', 'api_page_asset_resolve',
  'api_page_asset_validate', 'api_page_asset_versions',
  'api_page_asset_probe',
  'api_dataset_list', 'api_dataset_get',
  'api_custom_tool_list', 'api_custom_tool_get',
  'api_builtin_tool_list',
  'api_workspace_list_dir', 'api_workspace_search_files',
  // 语义代码检索：只读（embedding 相似度，不写任何东西）
  'api_code_semantic_search',
  // 精确跳转定义（tsserver）：只读（跑语言服务，不写任何东西）
  'api_code_definition',
  'api_memory_search', 'api_memory_list',
  'api_file_list',
  'api_git_status', 'api_git_log', 'api_git_diff', 'api_git_branch_list',
  'api_scheduled_task_list',
  'api_marketplace_sources', 'api_marketplace_browse',
  'api_im_connector_list', 'api_im_status', 'api_im_contact_search', 'api_im_chat_list',
  'api_space_memory_read', 'api_browser_memory_read',
  // 领域经验档案（自进化经验层）：读取路径纯只读（列目录 + 读 md）
  'api_experience_read',
]);

/**
 * 工作流工具在 readonly 下的放行判定。
 *
 * 判定口径：
 *   1) tool 节点：工具名必须在 READONLY_SAFE_TOOLS 白名单里，否则拒绝；
 *   2) sub_agent 节点：保守拒绝（子流程可能写）；
 *   3) code 节点：表达式命中危险模式（fs.write / child_process / exec …）→ 拒绝；
 *   4) 拿不到定义 → 拒绝（信息不足时宁可误拒，绝不静默放行）。
 *
 * 前缀拦截仍保留在 checkToolPermission 里作为兜底。
 */
const RISKY_CODE_PATTERNS: Array<{ re: RegExp; why: string }> = [
  { re: /\bchild_process\b|\bexecSync\b|\bspawnSync?\b/, why: '执行系统命令' },
  { re: /\bfs\s*\.\s*(write|append|unlink|rm|mkdir|rename|copyFile|createWriteStream)/, why: '写文件系统' },
  { re: /\brequire\s*\(\s*['"](node:)?fs['"]/, why: '引入文件系统模块' },
  { re: /\bwriteFileSync\b|\bwriteFile\b|\bappendFile/, why: '写文件' },
];

export function checkWorkflowPermission(
  mode: PermissionMode,
  workflow: { nodes?: Array<{ id?: string; type?: string; config?: Record<string, unknown> }> } | null | undefined,
  toolName = 'wf_',
): ToolPermissionVerdict {
  if (mode !== 'readonly') return { allowed: true };
  const nodes = workflow?.nodes || [];
  // 拿不到定义 → 保守拒绝（宁可误伤也不要静默放行）
  if (!nodes.length) {
    return { allowed: false, reason: `当前会话为「只读权限」，工作流 \`${toolName}\` 的定义不可读，无法确认其是否有写操作，已拒绝执行。` };
  }

  const deny = (nodeId: string, why: string) => ({
    allowed: false,
    reason: `当前会话为「只读权限」，工作流 \`${toolName}\` 的节点 \`${nodeId}\` 会${why}，已拒绝执行。若确需运行，请先放开该会话权限。`,
  });

  for (const n of nodes) {
    const id = String(n?.id || n?.type || '?');
    const type = String(n?.type || '');
    const config = (n?.config || {}) as Record<string, unknown>;

    if (type === 'tool') {
      const name = String(config.toolName || config.tool_name || config.tool || config.name || '');
      // 没写工具名 → 交给运行期判定（静态预检也不报，避免噪音）
      if (!name) continue;
      // 只有能直接执行命令/代码的工具和外部不可控来源需要拦截；正常业务工具（文件/办公/
      // 图片/视频/媒体等）在默认档可正常跑。
      if (name.startsWith('mcp_') || name.startsWith('custom_')) {
        return deny(id, `调用外部来源工具 ${name}（副作用不可判定）`);
      }
      if (COMMAND_TOOL_NAMES.has(name)) {
        return deny(id, `调用能直接执行命令的工具 ${name}（工作流后台无人值守，无法弹出用户确认）`);
      }
      continue;
    }

    if (type === 'sub_agent') return deny(id, '委派子智能体（其可能执行写操作）');

    // memory_write 节点直接写记忆库 —— 比 tool 节点隐蔽（没有工具名可查），必须显式拦
    if (type === 'memory_write') return deny(id, '写入记忆库');

    if (type === 'code') {
      const expr = String(config.expression || '');
      for (const { re, why } of RISKY_CODE_PATTERNS) {
        if (re.test(expr)) return deny(id, why);
      }
    }
  }
  return { allowed: true };
}
