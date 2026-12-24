import { afterEach, describe, expect, it } from 'vitest';
import { getToolRegistry } from '@yan-zhi/core';
import { hostedToolHardDenyReason } from '../src/execution-profile.js';
import { scanUnifiedDiff } from '../src/services/security-diff-audit.js';
import {
  registerSecurityDiffTool,
  SECURITY_DIFF_TOOL_NAME,
} from '../src/services/security-diff-tool.js';

afterEach(() => {
  getToolRegistry().unregister(SECURITY_DIFF_TOOL_NAME);
});

const DIFF = [
  'diff --git a/src/server.ts b/src/server.ts',
  '--- a/src/server.ts',
  '+++ b/src/server.ts',
  '@@ -1,2 +1,7 @@',
  " const apiKey = process.env.API_KEY;",
  "+const child = spawn('sh', command, { shell: true });",
  "+const sql = `SELECT * FROM users WHERE id = ${userId}`;",
  "+const token = 'sk-live-1234567890abcdef';",
  "+process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';",
  ' export { child, sql, token };',
].join('\n');

describe('安全 Diff 审查', () => {
  it('只扫描新增行并给文件、行号、证据和修复建议', () => {
    const result = scanUnifiedDiff(DIFF);
    expect(result.changedFiles).toBe(1);
    expect(result.addedLines).toBe(4);
    expect(result.findings.map((item) => item.ruleId)).toEqual(expect.arrayContaining([
      'command-shell-true',
      'hardcoded-secret',
      'tls-verification-disabled',
      'sql-template-interpolation',
    ]));
    const command = result.findings.find((item) => item.ruleId === 'command-shell-true');
    expect(command).toMatchObject({ file: 'src/server.ts', line: 2, severity: 'high' });
    expect(command?.evidence).toContain("shell: true");
  });

  it('注册为只读工具，托管网络版硬拒绝', () => {
    registerSecurityDiffTool();
    expect(getToolRegistry().has(SECURITY_DIFF_TOOL_NAME)).toBe(true);
    expect(hostedToolHardDenyReason(SECURITY_DIFF_TOOL_NAME, 'hosted_network')).toContain(SECURITY_DIFF_TOOL_NAME);
  });
});
