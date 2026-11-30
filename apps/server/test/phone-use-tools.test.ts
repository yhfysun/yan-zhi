import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('手机操作服务端工具面', () => {
  it('移动端在线会话广播手机工具，无人值守时排除', () => {
    const manager = read('src/llm-task-manager.ts');
    expect(manager).toContain('PHONE_USE_MODEL_TOOL_NAMES');
    expect(manager).toContain('process.env.MOBILE_MODE && includeUiTools');
    expect(manager).toContain('UI_TOOL_NAMES');
  });

  it('动作类需授权，状态/观察/应用列表和急停只读放行', () => {
    const permission = read('src/tool-permission.ts');
    expect(permission).toContain("'phone_tap', 'phone_type', 'phone_scroll', 'phone_back', 'phone_home', 'phone_open_app'");
    expect(permission).toContain("'phone_status', 'phone_observe', 'phone_list_apps', 'phone_stop'");
  });
});
