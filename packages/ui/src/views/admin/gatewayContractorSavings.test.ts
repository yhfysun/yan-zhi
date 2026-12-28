// 静态接线断言（2026-12-27）：网关账单「分包节省估算」展示与接口。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('网关账单分包节省估算', () => {
  it('管理页展示估算行并调用 contractor-savings 接口', () => {
    const vue = read('packages/ui/src/views/admin/Gateway.vue');
    expect(vue).toContain('data-contractor-savings');
    expect(vue).toContain('分包节省估算');
    expect(vue).toContain('contractorSavings');
    expect(vue).toContain('subAgentCalls');
    const api = read('packages/ui/src/api/gateway-admin.ts');
    expect(api).toContain('/admin/gateway/contractor-savings');
    expect(api).toContain('ContractorSavingsView');
  });
});
