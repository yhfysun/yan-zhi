import { describe, expect, it } from 'vitest';
import {
  TOOL_ACCESS_CONFIG_KEY,
  TOOL_ACCESS_MARKER,
  deriveToolAccessFromMounts,
  expandToolAccess,
  formatToolCategoryGuidance,
  mergeToolAccess,
  normalizeToolAccess,
  parseDeclaredToolCategories,
} from '../src/services/agent-tool-access.js';
import { TOOL_CATEGORIES, classifyToolCategory } from '../src/services/tool-catalog.js';

describe('智能体分类授权 · 纯函数不变式', () => {
  it('分类表语义细化：媒体/创作/研发/模型/自动化独立成类，避免 other 串味', () => {
    expect(TOOL_CATEGORIES.length).toBeGreaterThanOrEqual(12);
    expect(classifyToolCategory('api_tts_speak').id).toBe('media');
    expect(classifyToolCategory('clip_project').id).toBe('creative');
    expect(classifyToolCategory('shop_dashboard').id).toBe('creative');
    expect(classifyToolCategory('code_search').id).toBe('engineering');
    expect(classifyToolCategory('model_eval').id).toBe('model');
    expect(classifyToolCategory('rpa_run_script').id).toBe('automation');
    // 既有分类不漂移
    expect(classifyToolCategory('file_read').id).toBe('files');
    expect(classifyToolCategory('api_memory_search').id).toBe('memory');
    expect(classifyToolCategory('plugin_computer-use__click').id).toBe('browser');
    expect(classifyToolCategory('call_agent').id).toBe('orchestration');
    expect(classifyToolCategory('mail_send').id).toBe('office');
    expect(classifyToolCategory('api_data_query').id).toBe('data');
  });

  it('解析提示词 / skill 正文里的三类分类声明', () => {
    const prompt = `你是剪辑师。\n${TOOL_ACCESS_MARKER}media, creative、plugin:computer-use\n`;
    expect(parseDeclaredToolCategories(prompt)).toEqual({
      categories: ['media', 'creative'],
      namespaces: ['plugin:computer-use'],
    });
    expect(parseDeclaredToolCategories('tool_categories: files, memory').categories).toEqual(['files', 'memory']);
    expect(parseDeclaredToolCategories('\n工具分类：data、office').categories).toEqual(['data', 'office']);
    expect(parseDeclaredToolCategories('随便一句话').categories).toEqual([]);
    expect(parseDeclaredToolCategories('【可用工具分类】not_a_category, other').categories).toEqual(['other']);
    expect(normalizeToolAccess({ categories: ['other'] }).categories).toEqual([]);
  });

  it('从旧挂载推导分类 + 精确命名空间授权，other 只落命名空间', () => {
    const grant = deriveToolAccessFromMounts([
      'file_read', 'api_tts_speak', 'plugin_game-studio__game_project_list',
      'clip_project', 'computer_open_app',
    ]);
    expect(grant.categories).toEqual(['files', 'media', 'creative', 'browser']);
    expect(grant.namespaces).toEqual(['plugin:game-studio']);
    expect(grant.categories).not.toContain('other');
  });

  it('★ 展开授权：other 不整体展开，杜绝跨角色裸名串味', () => {
    const all = ['api_tts_speak', 'clip_project', 'shop_dashboard', 'plugin_game-studio__game_project_list', 'plugin_java-suite__maven_exec'];
    const grant = normalizeToolAccess({
      categories: ['media', 'other'],
      namespaces: ['plugin:game-studio'],
    });
    const expanded = expandToolAccess(grant, all);
    expect([...expanded].sort()).toEqual(['api_tts_speak', 'plugin_game-studio__game_project_list']);
    expect(expanded.has('shop_dashboard')).toBe(false);
    expect(expanded.has('plugin_java-suite__maven_exec')).toBe(false);
  });

  it('授权合并幂等且去重，非法分类被过滤', () => {
    const a = { categories: ['media', 'other'], namespaces: ['browser'] };
    const b = { categories: ['media', 'creative'], namespaces: ['browser', 'plugin:game-studio'] };
    const merged = mergeToolAccess(a, b);
    expect(merged).toEqual({
      categories: ['media', 'creative'],
      namespaces: ['browser', 'plugin:game-studio'],
    });
    expect(mergeToolAccess(merged, a)).toEqual(merged);
    expect(TOOL_ACCESS_CONFIG_KEY).toBe('toolAccess');
  });

  it('系统提示词分类指引只列分类与用途，不列工具名', () => {
    const text = formatToolCategoryGuidance({ categories: ['media', 'creative'], namespaces: ['plugin:game-studio'] });
    expect(text).toContain('## 可用工具分类');
    expect(text).toContain('media（媒体·音视频·图像）');
    expect(text).toContain('creative（内容创作与业务）');
    expect(text).toContain('tool_catalog');
    expect(text).not.toContain('api_tts_speak');
    expect(formatToolCategoryGuidance({ categories: [], namespaces: [] })).toBe('');
  });
});
