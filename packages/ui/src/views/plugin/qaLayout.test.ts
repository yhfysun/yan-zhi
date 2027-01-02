import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../../..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');
const qa = read('packages/ui/src/views/plugin/QaWorkbench.vue');
const perf = read('packages/ui/src/components/qa/QaPerformancePanel.vue');
const security = read('packages/ui/src/components/qa/QaSecurityPanel.vue');

describe('QA 工作台布局与上下文隔离守门', () => {
  it('提供 Postman/Burp 式集合搜索、多请求标签、响应三布局与 Send-to 流转', () => {
    expect(qa).toContain('qa-request-search');
    expect(qa).toContain('qa-request-tabs');
    expect(qa).toContain("evidenceLayout = ref<'horizontal' | 'vertical' | 'tabs'>('horizontal')");
    expect(qa).toContain('setEvidenceLayout');
    expect(qa).toContain('送到压测');
    expect(qa).toContain('送到安全扫描');
    expect(qa).toContain('yz:qa-send-to-performance');
    expect(qa).toContain('yz:qa-send-to-security');
  });

  it('压测与安全面板接收上下文但不自动豁免授权确认', () => {
    expect(perf).toContain("addEventListener('yz:qa-send-to-performance'");
    expect(perf).toContain('form.confirmed = false');
    expect(perf).toContain('qa-perf-empty-result');
    expect(security).toContain("addEventListener('yz:qa-send-to-security'");
  });

  it('草稿与执行上下文绑定当前会话，切会话即重置', () => {
    expect(qa).toContain("watch(() => chatStore.currentConvId");
    expect(qa).toContain('openRequestIds.value = []');
    expect(qa).toContain('qaConversationTitle');
    expect(qa).toContain('当前任务：');
  });
});
