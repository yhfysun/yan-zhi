import { describe, expect, it } from 'vitest';
import {
  extractActualVersion,
  redactCicdText,
  redactCicdValue,
  snapshotSteps,
  summarizeGitStatus,
} from '../src/plugins/cicd-release-metadata.js';

describe('CI/CD 发布快照脱敏与解析', () => {
  it('敏感字段和常见命令文本不会进入快照', () => {
    expect(redactCicdValue({
      username: 'deploy',
      password: 's3cr3t',
      env: { API_TOKEN: 'abc123', NORMAL: 'visible' },
    })).toEqual({
      username: 'deploy',
      password: '***',
      env: { API_TOKEN: '***', NORMAL: 'visible' },
    });
    expect(redactCicdText('deploy --password=s3cr3t Authorization: Bearer abc123')).not.toContain('s3cr3t');
    expect(redactCicdText('deploy --password=s3cr3t Authorization: Bearer abc123')).not.toContain('abc123');
  });

  it('Git 状态汇总保留脏工作区证据并限制长度', () => {
    const summary = summarizeGitStatus(' M a.ts\n?? b.ts\n');
    expect(summary.dirty).toBe(true);
    expect(summary.statusSummary).toContain('M a.ts');
    expect(summary.statusSummary).toContain('?? b.ts');
  });

  it('发布步骤快照只保留环境变量键名，不保存值', () => {
    const steps = snapshotSteps([{
      id: 's1', type: 'build', name: '构建', enabled: true, continueOnError: false,
      config: { buildType: 'custom-command', artifact: 'app.jar', env: { NORMAL: 'visible-value', API_TOKEN: 'secret' } },
    }]);
    expect(steps[0].config).toMatchObject({ env: { NORMAL: '***', API_TOKEN: '***' } });
    expect(JSON.stringify(steps)).not.toContain('visible-value');
  });

  it('版本探测取最后一行非空输出', () => {
    expect(extractActualVersion('starting probe\n1.2.3\n\n')).toBe('1.2.3');
  });
});
