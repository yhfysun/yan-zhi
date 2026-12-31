/**
 * 内置智能体「瘦挂载 + 分类授权」收敛（2026-12-30 · 第三轮）。
 *
 * 前两轮把每角色挂载从 99/66 收到 20~71，但仍有几十个工具常驻在 agent.builtin_tool_ids，
 * 目录和提示词里还是一份长清单。本轮按「最小常驻 + 分类按需」重构：
 *   · 每个内置智能体常驻挂载 ≤16 个（L0 12 + 角色核心 ≤4，见 MAX_RESIDENT_TOOL_MOUNTS）；
 *   · 其余原挂载工具按功能分类 / 命名空间写入 agent.config_json.toolAccess 授权，
 *     运行时由 tool_catalog({ action:'activate', category }) 整批按需激活，能力零丢失；
 *   · 提示词或 skill 正文里的 `【可用工具分类】...` 声明同样并入授权（单一事实来源）。
 *
 * 纯函数、零 IO，可穷举单测。
 */

import {
  MAX_RESIDENT_TOOL_MOUNTS,
  deriveToolAccessFromMounts,
  mergeToolAccess,
  type ToolAccessGrant,
} from './agent-tool-access.js';
import { RESIDENT_TOOL_NAMES } from './tool-presentation.js';
import { PAGE_AGENT_L0_BROWSER_TOOLS, PAGE_AGENT_SUPPORT_TOOLS } from '@yan-zhi/shared';

export const CONSOLIDATED_DISCOVERY_TOOLS = [
  'tool_list', 'tool_search', 'tool_detail', 'tool_activate',
] as const;

/** 所有高挂载角色共有的非角色样板（已由 tool_catalog 单一入口收口或委派替代） */
export const SHARED_BOILERPLATE_TOOLS = [
  ...CONSOLIDATED_DISCOVERY_TOOLS,
  'install_resource',
  'api_codex_web_search',
  'api_space_list',
  'api_space_set_task_type',
  'api_conversation_setup',
] as const;

/** L0 常驻底座（与 tool-presentation.RESIDENT_TOOL_NAMES 同源） */
export const L0_RESIDENT_TOOLS = [...RESIDENT_TOOL_NAMES] as const;

/**
 * 角色常驻核心（≤4，按优先级）：只留「开了对话就能立刻用」的主能力入口，
 * 同族批量工具交给 config_json.toolAccess 的分类/命名空间按需激活。
 */
export const ROLE_PRIMARY_TOOLS: Readonly<Record<string, readonly string[]>> = {
  a_default_assistant: ['office_create', 'api_memory_search', 'api_artifact_save'],
  a_builtin_page_agent: ['browser_get_tabs', 'browser_get_page_content', 'browser_click', 'browser_screenshot'],
  a_builtin_data_agent: ['api_data_query', 'api_datasource_list', 'api_document_type_list', 'list_sub_agents'],
  a_builtin_ops_agent: ['plugin_ops-shell__ssh_exec', 'plugin_ops-shell__docker_ps', 'plugin_ops-shell__runbook_list'],
  a_builtin_code_agent: ['code_search', 'code_graph', 'code_verify'],
  a_builtin_design_agent: ['image_analyze', 'model_eval', 'ui_design_project_get'],
  a_builtin_sec_agent: ['plugin_sec-lab__scope_list', 'plugin_sec-lab__recon'],
  a_builtin_sec_officer: ['plugin_sec-lab__scan_self', 'plugin_sec-lab__sec_report'],
  a_builtin_java_agent: ['plugin_java-suite__java_detect_project', 'plugin_java-suite__maven_exec', 'code_search'],
  a_builtin_cicd_agent: ['plugin_cicd-pipeline__cicd_list_pipelines', 'plugin_cicd-pipeline__cicd_run_pipeline'],
  a_builtin_storyboard_agent: ['drama_project', 'api_image_generate', 'api_video_generate', 'code_video_render'],
  a_builtin_backend_dev: ['code_search', 'code_diagnostics', 'code_verify'],
  a_builtin_frontend_dev: ['code_search', 'ui_design_project_get', 'code_verify'],
  a_builtin_translate_agent: ['file_to_markdown', 'api_tool_ocr', 'office_read'],
  a_builtin_business_agent: ['file_to_markdown', 'office_create'],
  a_builtin_script_agent: ['image_analyze'],
  a_builtin_audiobook_agent: ['api_tts_speak', 'media_compose'],
  a_builtin_dubbing_agent: ['api_tts_speak', 'media_compose'],
  a_builtin_novel_tuiwen_agent: ['novel_tuiwen', 'api_image_generate'],
  a_builtin_clip_agent: ['clip_project', 'clip_jianying', 'drama_project', 'media_compose'],
  a_builtin_douyin_agent: ['novel_tuiwen', 'brand_kit_get'],
  a_builtin_shop_agent: ['shop_dashboard', 'shop_product_list', 'brand_kit_get'],
  a_builtin_yanzhi_agent: ['app_create_task', 'api_ontology_list', 'api_data_query'],
  a_builtin_game_designer: ['plugin_game-studio__game_project_list', 'model_eval'],
  a_builtin_game_design_expert: ['plugin_game-studio__game_project_list'],
  a_builtin_game_engineer: ['plugin_game-studio__game_project_list', 'plugin_game-studio__game_project_build'],
  a_builtin_game_art_ui: ['plugin_game-studio__game_project_list', 'model_eval'],
  a_builtin_game_qa: ['plugin_game-studio__game_project_validate'],
  a_builtin_game_release: ['plugin_game-studio__game_project_export', 'plugin_game-studio__game_target_upload'],
  a_builtin_yanzhi_sales_agent: ['office_create'],
  a_builtin_motion_agent: ['code_video_render', 'api_video_generate', 'media_compose', 'api_tts_speak'],
  a_builtin_media_producer: ['drama_project', 'api_video_generate', 'media_compose'],
  a_builtin_ai_director: ['drama_project', 'api_image_generate'],
  a_builtin_knowledge_awards_agent: ['code_video_render'],
  a_builtin_commerce_video_agent: ['clip_project', 'api_video_generate', 'brand_kit_get'],
  a_builtin_mg_explainer_agent: ['code_video_render', 'api_video_generate'],
  a_builtin_animation_agent: ['code_video_render', 'drama_project'],
};

/** 参与瘦挂载的内置智能体；用户自定义智能体绝不触碰 */
export function isBuiltinConvergedAgent(agentId: string): boolean {
  return agentId === 'a_default_assistant'
    || agentId === 'a_builtin_page_agent'
    || agentId.startsWith('a_builtin_');
}

const SKIP_FILLER = new Set<string>([
  ...SHARED_BOILERPLATE_TOOLS,
  'file_grep',
  'spawn_subagent',
  'api_space_memory_read',
  'api_space_memory_append',
  'api_media_fetch',
  'api_media_normalize',
  'media_install_ytdlp',
  'conn_list', 'conn_create', 'conn_update', 'conn_check',
]);

/** 瘦挂载到 ≤16：L0 常驻 + 角色核心 + 少量裸名主能力兜底，保持原顺序且只减不增 */
export function convergeAgentToolMounts(agentId: string, tools: readonly unknown[]): string[] {
  const clean = [...new Set(
    tools.map((t) => String(t ?? '').trim()).filter(Boolean),
  )];
  if (!isBuiltinConvergedAgent(agentId) || clean.length <= MAX_RESIDENT_TOOL_MOUNTS) return clean;
  if (clean.length <= MAX_RESIDENT_TOOL_MOUNTS) return clean;

  // ★ pageAgent 豁免 16 上限（2026-12-31 工具面分级）：常驻挂载 = L0 闭环（11 个 browser）
  //   + support 底座（17 个），其余 browser_* 走 toolAccess 授权按需激活。
  //   子智能体工具面只认 builtin_tool_ids（不走 toolAccess 扩展），L0/support 不挂载
  //   会让委派路径直接失去 type/fill_form/task_step 等底座 —— 必须在挂载层保证。
  if (agentId === 'a_builtin_page_agent') {
    const resident = new Set<string>(clean.filter((name) => RESIDENT_TOOL_NAMES.has(name)));
    for (const name of clean) {
      if (PAGE_AGENT_L0_BROWSER_TOOLS.includes(name as never) || PAGE_AGENT_SUPPORT_TOOLS.includes(name as never)) {
        resident.add(name);
      }
    }
    return clean.filter((name) => resident.has(name));
  }

  const chosen = new Set<string>(clean.filter((name) => RESIDENT_TOOL_NAMES.has(name)));
  for (const name of ROLE_PRIMARY_TOOLS[agentId] || []) {
    if (chosen.size >= MAX_RESIDENT_TOOL_MOUNTS) break;
    if (clean.includes(name)) chosen.add(name);
  }
  if (chosen.size < MAX_RESIDENT_TOOL_MOUNTS) {
    for (const name of clean) {
      if (chosen.size >= MAX_RESIDENT_TOOL_MOUNTS) break;
      if (chosen.has(name) || SKIP_FILLER.has(name)) continue;
      // 插件族与 RPA 脚本族靠命名空间按需激活，不进常驻
      if (name.startsWith('plugin_') || name.startsWith('rpa_')) continue;
      chosen.add(name);
    }
  }
  return clean.filter((name) => chosen.has(name));
}

/**
 * 从收敛前挂载推导授权，并与已保存授权合并（幂等）。
 * 旧库首次升级时原挂载仍含全部工具 → 授权一次推导完整；
 * 此后常驻只剩 ≤16，但 existing 保留完整授权，不会丢失能力。
 */
export function deriveConvergedToolAccess(
  agentId: string,
  originalTools: readonly unknown[],
  existing?: ToolAccessGrant | null,
): ToolAccessGrant | null {
  if (!isBuiltinConvergedAgent(agentId)) return null;
  return mergeToolAccess(
    existing,
    deriveToolAccessFromMounts(originalTools),
  );
}
