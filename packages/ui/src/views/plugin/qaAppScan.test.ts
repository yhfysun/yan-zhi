import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../../..');
const read = (rel: string) => readFileSync(resolve(root, 'packages/ui/src', rel), 'utf8');
const qa = read('views/plugin/QaWorkbench.vue');
const panel = read('components/qa/QaAppScanPanel.vue');
const security = read('components/qa/QaSecurityPanel.vue');
const handoff = read('components/qa/qaHandoff.ts');

describe('AppScan 本机直连集成（不再展示空壳页）', () => {
  it('本机未检测到 AppScan 时隐藏独立 tab，由安全面板显式入口打开配置', () => {
    expect(qa).toContain('v-if="appscanAvailable || appscanRevealed"');
    expect(qa).toContain('loadAppScanStatus()');
    expect(qa).toContain('@open-appscan="openAppScanPanel"');
    expect(security).toContain('emit(\'open-appscan\', target.value.trim())');
    expect(security).toContain('本机 AppScan');
  });

  it('支持本机 AppScanCMD.exe 路径配置、浏览选择与直接打开桌面版', () => {
    expect(panel).toContain('/plugin/qa-mode/appscan/config');
    expect(panel).toContain('/plugin/qa-mode/appscan/open');
    expect(panel).toContain('dialog?.pickFile?.()');
    expect(panel).toContain('直接打开 AppScan 桌面版');
    expect(panel).toContain("emit('connected')");
    expect(handoff).toContain('handoffToAppScan');
  });
});
