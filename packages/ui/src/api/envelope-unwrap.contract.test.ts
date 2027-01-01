/**
 * 后端 `{ data: ... }` 信封解包口径契约（2027-01-01）。
 *
 * 主出口 apiFetch 与 4 处绕过 apiFetch 的裸 fetch 封装必须同口径：
 * 只有响应**不含 data 键**时才回落整个 json；绝不能用 `data ?? json`，
 * 否则 `{ data: null }` 会被错包成非空伪对象 `{ data: { data: null } }`。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../../..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
/** 排除解释性注释里的反例文本，只对真实代码做否定断言 */
const codeOnly = (src: string) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split(/\r?\n/)
  .filter((line) => !/^\s*\/\//.test(line))
  .join('\n');

const BARE_ENVELOPE_FILES = [
  'packages/ui/src/components/BrowserPanel.vue',
  'packages/core/src/tool/builtin/browser/index.ts',
  'packages/core/src/tool/builtin/device-debug.ts',
  'packages/core/src/tool/builtin/background-job-client.ts',
];

describe('信封解包契约 · 禁止 payload ?? json 空值回落', () => {
  it('apiFetch 主出口按是否有 data 键判定，不再用 payload ?? json', () => {
    const src = read('packages/ui/src/api/client.ts');
    expect(src).toContain("Object.prototype.hasOwnProperty.call(json, 'data')");
    expect(codeOnly(src)).not.toMatch(/payload\s*\?\?\s*json/);
  });

  for (const file of BARE_ENVELOPE_FILES) {
    it(`${file} 裸 fetch 封装与 apiFetch 同口径`, () => {
      const src = read(file);
      expect(src).toContain("'data' in json");
      expect(codeOnly(src)).not.toMatch(/json\??\.data\s*\?\?\s*json/);
    });
  }

  it('网关管理页不二次解包 res.data.data', () => {
    expect(codeOnly(read('packages/ui/src/views/admin/Gateway.vue'))).not.toContain('res.data.data');
    expect(codeOnly(read('packages/ui/src/api/gateway-admin.ts'))).not.toContain('res.data.data');
  });

  it('apiFetch 调用方不再用 `x?.data ?? x` 回落整个信封外壳', () => {
    const callers = [
      'packages/ui/src/components/knowledge/workbench/kb-workbench-api.ts',
      'packages/ui/src/components/learning/VocabWorkbench.vue',
      'packages/ui/src/components/game/GameReleaseCenter.vue',
      'packages/ui/src/components/cnc-studio/CncDevicePanel.vue',
      'packages/ui/src/stores/goalSchedule.ts',
      'packages/ui/src/stores/background-jobs.ts',
      'packages/ui/src/stores/chat.ts',
      'packages/ui/src/views/Knowledge.vue',
    ];
    for (const file of callers) {
      expect(codeOnly(read(file)), file).not.toMatch(/\.data\s*(\?\?|\|\|)\s*(result|res|response)\b/);
    }
  });
});
