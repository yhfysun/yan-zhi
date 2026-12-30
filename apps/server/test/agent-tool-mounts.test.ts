import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CONSOLIDATED_DISCOVERY_TOOLS,
  L0_RESIDENT_TOOLS,
  ROLE_PRIMARY_TOOLS,
  SHARED_BOILERPLATE_TOOLS,
  convergeAgentToolMounts,
  deriveConvergedToolAccess,
  isBuiltinConvergedAgent,
} from '../src/services/agent-tool-mounts.js';
import { MAX_RESIDENT_TOOL_MOUNTS, expandToolAccess } from '../src/services/agent-tool-access.js';

const root = resolve(__dirname, '../../..');
function read(rel: string): string {
  return readFileSync(resolve(root, rel), 'utf8');
}

/** 从实际生产库导出的旧清单（2026-12-30 收敛前快照），用于对比瘦挂载与授权覆盖 */
const BEFORE: Record<string, string[]> = {
  a_default_assistant: ['tool_catalog', 'fact_register', 'fact_resolve', 'file_read', 'file_list', 'file_write', 'file_edit', 'cmd_exec', 'python_exec', 'call_agent', 'ask_user', 'confirm_user', 'office_create', 'office_read', 'office_write', 'office_search', 'office_template_list', 'office_template_render', 'office_template_save', 'api_memory_search', 'api_memory_create', 'api_kb_list', 'api_skill_list', 'api_skill_get', 'api_space_memory_append', 'task_plan', 'task_step', 'list_sub_agents', 'prompt_prune_sections', 'prompt_restore_sections', 'api_artifact_save', 'plugin_computer-use__computer_screenshot', 'plugin_computer-use__computer_get_ui_tree', 'plugin_computer-use__computer_click_element', 'plugin_computer-use__computer_set_value', 'plugin_computer-use__computer_wait_for_element', 'plugin_computer-use__computer_list_windows', 'plugin_computer-use__computer_activate_window', 'plugin_computer-use__computer_mouse_move', 'plugin_computer-use__computer_mouse_click', 'plugin_computer-use__computer_mouse_drag', 'plugin_computer-use__computer_scroll', 'plugin_computer-use__computer_type', 'plugin_computer-use__computer_press_key', 'plugin_computer-use__computer_open_app', 'tool_list', 'api_builtin_tool_list', 'api_custom_tool_list', 'api_custom_tool_get', 'api_custom_tool_create', 'api_custom_tool_update', 'api_custom_tool_execute', 'api_skill_create', 'api_skill_update', 'api_marketplace_sources', 'api_marketplace_browse', 'api_tool_install', 'api_skill_install', 'api_agent_mount', 'api_agent_list', 'api_agent_create', 'api_conversation_setup', 'api_space_list', 'api_space_set_task_type', 'api_space_memory_read', 'api_verification_code_latest', 'api_verification_code_list', 'api_media_fetch', 'api_media_normalize', 'media_edit', 'media_install_ytdlp'],
  a_builtin_clip_agent: ['file_list', 'file_read', 'file_write', 'file_grep', 'api_artifact_save', 'tool_list', 'tool_search', 'tool_detail', 'install_resource', 'api_codex_web_search', 'clip_project', 'drama_project', 'model_eval', 'model_inspect', 'model_tx', 'model_spec', 'clip_jianying', 'computer_open_app', 'computer_list_windows', 'computer_activate_window', 'computer_screenshot', 'computer_mouse_move', 'computer_mouse_click', 'computer_press_key', 'computer_type', 'computer_scroll', 'publish_enqueue', 'publish_mark_published', 'media_edit', 'api_media_audio_sync', 'media_compose', 'api_srt_generate', 'media_asr_transcribe', 'whisper_install', 'api_tts_speak', 'api_tts_voices', 'api_image_generate', 'api_video_generate', 'api_video_status', 'api_codex_image_generate', 'music_compose', 'media_install_singing', 'music_generate', 'api_media_fetch', 'api_media_normalize', 'media_install_ytdlp', 'image_analyze', 'media_install_ffmpeg', 'call_agent', 'list_sub_agents', 'spawn_subagent', 'list_models', 'api_space_list', 'api_space_set_task_type', 'api_conversation_setup', 'api_space_memory_read', 'api_space_memory_append', 'task_plan', 'task_step', 'ask_user', 'confirm_user'],
  a_builtin_game_designer: ['file_list', 'file_read', 'file_write', 'file_grep', 'api_artifact_save', 'tool_list', 'tool_search', 'tool_detail', 'install_resource', 'api_codex_web_search', 'task_plan', 'task_step', 'ask_user', 'confirm_user', 'api_space_list', 'api_space_set_task_type', 'api_conversation_setup', 'api_space_memory_read', 'api_space_memory_append', 'model_eval', 'model_inspect', 'model_tx', 'model_spec', 'call_agent', 'list_sub_agents', 'spawn_subagent', 'list_models', 'plugin_game-studio__game_project_list', 'plugin_game-studio__game_project_get', 'plugin_game-studio__game_project_read_file', 'plugin_game-studio__game_project_create', 'plugin_game-studio__game_project_import', 'plugin_game-studio__game_project_write_files', 'plugin_game-studio__game_template_list', 'plugin_game-studio__game_template_remix', 'plugin_game-studio__game_project_validate', 'plugin_game-studio__game_project_ground_truth', 'plugin_game-studio__game_project_verify', 'plugin_game-studio__game_project_arena', 'plugin_game-studio__game_project_playtest', 'plugin_game-studio__game_project_simulate', 'plugin_game-studio__game_project_capture_cover', 'plugin_game-studio__game_project_record_trailer', 'plugin_game-studio__game_project_export', 'plugin_game-studio__game_asset_register', 'plugin_game-studio__game_asset_audit', 'plugin_game-studio__game_project_build', 'plugin_game-studio__external_engines_detect', 'plugin_game-studio__game_toolchain_detect', 'plugin_game-studio__game_target_list', 'plugin_game-studio__game_target_configure', 'plugin_game-studio__game_target_upload', 'plugin_game-studio__game_steam_build_check', 'plugin_game-studio__game_platform_connection_list', 'plugin_game-studio__game_platform_resource_sync', 'plugin_game-studio__game_target_auto_configure', 'plugin_game-studio__game_ad_mock_test', 'plugin_game-studio__game_project_delete'],
  a_builtin_shop_agent: ['file_read', 'file_write', 'file_list', 'python_exec', 'image_analyze', 'compare_products', 'call_agent', 'list_sub_agents', 'spawn_subagent', 'brand_kit_get', 'brand_kit_save', 'brand_content_task_create', 'brand_content_asset_add', 'brand_performance_record', 'brand_performance_import_csv', 'brand_experiment_review_record', 'conn_list', 'conn_create', 'conn_update', 'conn_check', 'shop_dashboard', 'shop_product_list', 'shop_order_list', 'shop_product_create', 'shop_product_update', 'shop_price_update', 'shop_stock_update', 'shop_listing_publish', 'shop_listing_create', 'shop_campaign_apply', 'shop_reply_send', 'shop_order_place', 'shop_order_ship', 'shop_shipment_track', 'shop_platform_open', 'shop_sp_api_check', 'shop_api_check', 'shop_platform_api', 'shop_platform_sync', 'shop_purchase_list', 'shop_purchase_create', 'shop_purchase_update', 'shop_purchase_jump', 'shop_track_query', 'shop_write_log', 'task_plan', 'task_step', 'ask_user', 'confirm_user'],
  a_builtin_dubbing_agent: ['file_list', 'file_read', 'file_write', 'file_grep', 'api_artifact_save', 'tool_list', 'tool_search', 'tool_detail', 'install_resource', 'api_codex_web_search', 'python_exec', 'api_tts_speak', 'api_tts_voices', 'api_srt_generate', 'media_compose', 'media_edit', 'media_install_ffmpeg', 'media_install_ytdlp', 'api_media_fetch', 'api_media_normalize', 'media_install_ytdlp', 'call_agent', 'list_sub_agents', 'spawn_subagent', 'list_models', 'api_space_list', 'api_space_set_task_type', 'api_conversation_setup', 'api_space_memory_read', 'api_space_memory_append', 'task_plan', 'task_step', 'ask_user', 'confirm_user'],
  a_builtin_yanzhi_agent: ['app_create_task', 'app_get_task_status', 'app_open_window', 'screen_record', 'demo_compose', 'anim_compose', 'publish_enqueue', 'publish_mark_published', 'publish_record_stats', 'api_datasource_list', 'api_ontology_list', 'api_ontology_search', 'api_ontology_overview', 'api_ontology_brief', 'api_ontology_detail', 'api_ontology_values', 'api_data_preview', 'api_data_query', 'api_data_paginate', 'data_query_view', 'py_save_exec', 'data_save', 'build_chart_dsl', 'build_dashboard_dsl', 'design_asset_sites', 'file_read', 'file_write', 'file_list', 'call_agent', 'list_sub_agents', 'list_models', 'task_plan', 'task_step', 'ask_user', 'confirm_user'],
};

describe('内置智能体瘦挂载 ≤16 + 分类授权 · 纯函数不变式', () => {
  it('常驻上限与 L0 底座同源，角色核心表不超过 4 个', () => {
    expect(MAX_RESIDENT_TOOL_MOUNTS).toBe(16);
    expect(L0_RESIDENT_TOOLS.length).toBe(12);
    for (const [id, primary] of Object.entries(ROLE_PRIMARY_TOOLS)) {
      expect(primary.length, `${id} 角色核心超过 4 个`).toBeLessThanOrEqual(4);
      expect(isBuiltinConvergedAgent(id), `${id} 不在内置收敛范围`).toBe(true);
    }
  });

  it('收敛清单互斥：无重复，已收口的 4 个元工具由 tool_catalog 单一入口替代', () => {
    expect(new Set(SHARED_BOILERPLATE_TOOLS).size).toBe(SHARED_BOILERPLATE_TOOLS.length);
    expect([...CONSOLIDATED_DISCOVERY_TOOLS]).toEqual(['tool_list', 'tool_search', 'tool_detail', 'tool_activate']);
    for (const name of CONSOLIDATED_DISCOVERY_TOOLS) {
      expect(SHARED_BOILERPLATE_TOOLS).toContain(name);
    }
  });

  it('★ 幂等 + 只减不增 + 去重 + 常驻不超过 16 个', () => {
    for (const [id, before] of Object.entries(BEFORE)) {
      const once = convergeAgentToolMounts(id, before);
      expect(convergeAgentToolMounts(id, once), `${id} 不幂等`).toEqual(once);
      expect(once.length, `${id} 常驻超过 16`).toBeLessThanOrEqual(MAX_RESIDENT_TOOL_MOUNTS);
      expect(once.length).toBeLessThanOrEqual(new Set(before).size);
      expect(new Set(once).size).toBe(once.length);
      expect(new Set(once)).toEqual(new Set(before.filter((n) => once.includes(n))));
      for (const boiler of SHARED_BOILERPLATE_TOOLS) {
        expect(once, `${id} 仍残留样板 ${boiler}`).not.toContain(boiler);
      }
    }
  });

  it('★ 角色常驻核心工具优先保留', () => {
    for (const [id, before] of Object.entries(BEFORE)) {
      const after = convergeAgentToolMounts(id, before);
      for (const core of ROLE_PRIMARY_TOOLS[id] || []) {
        if (before.includes(core)) expect(after, `${id} 丢常驻核心 ${core}`).toContain(core);
      }
    }
    expect(convergeAgentToolMounts('a_builtin_clip_agent', BEFORE.a_builtin_clip_agent))
      .toEqual(expect.arrayContaining(['clip_project', 'clip_jianying', 'drama_project', 'media_compose']));
  });

  it('★ 分类授权零能力丢失：移除的工具全部可从授权分类/命名空间找回', () => {
    for (const [id, before] of Object.entries(BEFORE)) {
      const resident = new Set(convergeAgentToolMounts(id, before));
      const grant = deriveConvergedToolAccess(id, before);
      expect(grant, `${id} 无授权`).not.toBeNull();
      const authorized = expandToolAccess(grant!, before);
      const lost = before.filter((n) => !resident.has(n) && !authorized.has(n));
      expect(lost, `${id} 能力丢失: ${lost.join(', ')}`).toEqual([]);
    }
  });

  it('★ 授权推导幂等：瘦挂载后再推导与初次授权合并不丢失', () => {
    for (const [id, before] of Object.entries(BEFORE)) {
      const first = deriveConvergedToolAccess(id, before);
      const resident = convergeAgentToolMounts(id, before);
      const second = deriveConvergedToolAccess(id, resident, first);
      expect(second).toEqual(first);
    }
  });

  it('用户自定义智能体不受收敛与授权影响', () => {
    const custom = ['tool_list', 'api_conversation_setup', 'file_read', ...Array.from({ length: 20 }, (_, i) => `custom_tool_${i}`)];
    expect(convergeAgentToolMounts('a_custom_my_agent', custom)).toEqual(custom);
    expect(deriveConvergedToolAccess('a_custom_my_agent', custom)).toBeNull();
  });

  it('★ db.ts 在写库归一化链上真正调用了瘦挂载与授权推导', () => {
    const db = read('apps/server/src/db.ts');
    expect(db).toContain("import { convergeAgentToolMounts, deriveConvergedToolAccess } from './services/agent-tool-mounts.js'");
    expect(db).toMatch(/convergeAgentToolMounts\(id, effectiveTools\)/);
    expect(db).toMatch(/deriveConvergedToolAccess\(id, effectiveTools, existingAccess\)/);
    expect(db).toMatch(/TOOL_ACCESS_CONFIG_KEY/);
  });
});
