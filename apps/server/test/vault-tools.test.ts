import { describe, expect, it } from 'vitest';
import { ToolRegistry } from '@yan-zhi/core';
import { registerVaultTools, setVaultToolUser } from '../src/services/vault-tools.js';
import { createVaultCredential, listVaultCredentials } from '../src/services/credential-vault.js';

const U = 'u_vault_tools';

function makeRegistry() {
  const registry = new ToolRegistry();
  registerVaultTools(registry);
  return registry;
}

describe('vault 工具（用而不见）', () => {
  it('vault_list 只返回句柄与元数据，绝不返回明文', async () => {
    const c = createVaultCredential(U, { name: 'OpenAPI Key', kind: 'api_key', secret: 'sk-never-expose' });
    setVaultToolUser(U);
    const registry = makeRegistry();
    const res = await registry.execute('vault_list', {});
    const text = JSON.stringify(res);
    expect(text).toContain(c.id);
    expect(text).toContain('OpenAPI Key');
    expect(text).not.toContain('sk-never-expose');
  });

  it('vault_request 拒绝非法目标（不泄露密钥、不发起连接）', async () => {
    const c = createVaultCredential(U, { name: 'Net Key', secret: 'sk-secret-2' });
    setVaultToolUser(U);
    const registry = makeRegistry();
    const res = await registry.execute('vault_request', {
      credentialId: c.id, url: 'http://169.254.169.254/latest/meta-data/',
    });
    const text = JSON.stringify(res);
    expect(text).not.toContain('sk-secret-2');
    expect(text).toMatch(/禁止|拒绝|受限|http/);
  });

  it('vault_forget 必须 confirm=true 才删除', async () => {
    const c = createVaultCredential(U, { name: 'Forget Key', secret: 'sk-3' });
    setVaultToolUser(U);
    const registry = makeRegistry();
    const denied = await registry.execute('vault_forget', { credentialId: c.id });
    expect(JSON.stringify(denied)).toContain('confirm=true');
    expect(listVaultCredentials(U).some((x) => x.id === c.id)).toBe(true);

    const ok = await registry.execute('vault_forget', { credentialId: c.id, confirm: true });
    expect(JSON.stringify(ok)).toContain('forgotten');
    expect(listVaultCredentials(U).some((x) => x.id === c.id)).toBe(false);
  });
});
