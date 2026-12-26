import { describe, expect, it } from 'vitest';
import {
  TOOL_EXECUTION_SIDE_LABELS,
  toolExecutionBaseName,
  toolExecutionSide,
  toolExecutionSideLabel,
} from './tool-taxonomy';

describe('工具执行端分类', () => {
  it('浏览器、桌面/手机壳与交互工具归前端壳', () => {
    for (const name of [
      'browser_navigate',
      'ask_user',
      'confirm_user',
      'data_query_view',
      'app_open_window',
      'screen_record',
      'phone_observe',
      'computer_control_start',
      'plugin_computer-use__computer_click_element',
    ]) {
      expect(toolExecutionSide(name), name).toBe('frontend_shell');
    }
  });

  it('API、文件、命令、MCP 与普通插件归后端', () => {
    for (const name of [
      'api_data_query',
      'file_read',
      'python_exec',
      'mcp_docs__search',
      'plugin_ops-shell__conn_list',
    ]) {
      expect(toolExecutionSide(name), name).toBe('backend');
    }
  });

  it('插件名前缀不改变执行端，中文标签唯一', () => {
    expect(toolExecutionBaseName('plugin_page__browser_click')).toBe('browser_click');
    expect(toolExecutionSide('plugin_page__browser_click')).toBe('frontend_shell');
    expect(toolExecutionSideLabel('backend')).toBe(TOOL_EXECUTION_SIDE_LABELS.backend);
    expect(toolExecutionSideLabel('frontend_shell')).toBe('前端壳工具');
  });
});
