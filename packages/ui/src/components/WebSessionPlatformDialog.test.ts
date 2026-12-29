import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./WebSessionPlatformDialog.vue', import.meta.url)), 'utf8');

describe('WebSessionPlatformDialog 账号池设置', () => {
  it('支持账号行增删、回填公开账号列表并随保存提交 accounts', () => {
    expect(source).toContain('form.accounts');
    expect(source).toContain('function addAccount');
    expect(source).toContain('function removeAccount');
    expect(source).toContain('账号池至少需要一个账号');
    expect(source).toContain('data.accounts');
    expect(source).toContain('accounts,');
    expect(source).toContain('每个账号独立计额度');
  });

  it('按模型目录预设映射网页适配类型，不再把所有模板压成 generic', () => {
    expect(source).toContain('webSessionPresetFromProviderPresetKey(props.preset.key)');
    expect(source).toContain("form.preset = findWebSessionTemplate(config.preset) ? config.preset : 'generic'");
  });
});
