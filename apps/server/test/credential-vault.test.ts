import { describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  createVaultCredential, listVaultCredentials, decryptVaultCredential,
  useVaultCredential, rotateVaultCredential, deleteVaultCredential,
} from '../src/services/credential-vault.js';
import { listAuditTimeline } from '../src/services/audit-timeline.js';

const U = 'u_vault_test';

describe('credential-vault（统一凭证保管箱）', () => {
  it('创建后列表/元数据不含明文，密文落库', () => {
    const created = createVaultCredential(U, { name: 'GitHub Token', kind: 'api_key', secret: 'ghp_super_secret' });
    expect(created.id).toMatch(/^vc_/);
    expect(JSON.stringify(created)).not.toContain('ghp_super_secret');

    const list = listVaultCredentials(U);
    expect(list.some((c) => c.id === created.id)).toBe(true);
    expect(JSON.stringify(list)).not.toContain('ghp_super_secret');

    const row = db.prepare('SELECT secret_enc FROM vault_credential WHERE id = ?').get(created.id) as any;
    expect(String(row.secret_enc)).not.toContain('ghp_super_secret');
    expect(String(row.secret_enc).split(':')).toHaveLength(3);
  });

  it('内部解密可还原明文；useVaultCredential 注入句柄并写审计', () => {
    const created = createVaultCredential(U, { name: 'API Key', secret: 'sk-123456' });
    const found = decryptVaultCredential(U, created.id);
    expect(found?.secret).toBe('sk-123456');

    const seen: string[] = [];
    useVaultCredential(U, created.id, (secret) => { seen.push(secret); return 'ok'; }, { target: 'https://api.example.com' });
    expect(seen).toEqual(['sk-123456']);

    const events = listAuditTimeline(U, { category: 'credential' });
    expect(events.some((e) => e.action === 'vault.use' && e.target === 'https://api.example.com')).toBe(true);
    expect(events.some((e) => e.action === 'vault.create')).toBe(true);
  });

  it('轮换密钥后旧密钥失效、新密钥可解', () => {
    const created = createVaultCredential(U, { name: 'Rotate Me', secret: 'old-secret' });
    const rotated = rotateVaultCredential(U, created.id, 'new-secret');
    expect(rotated?.id).toBe(created.id);
    expect(decryptVaultCredential(U, created.id)?.secret).toBe('new-secret');
  });

  it('删除即「忘掉」：凭证消失并记录 vault.forget', () => {
    const created = createVaultCredential(U, { name: 'Forget Me', secret: 'bye' });
    expect(deleteVaultCredential(U, created.id)).toBe(true);
    expect(deleteVaultCredential(U, created.id)).toBe(false);
    expect(listVaultCredentials(U).some((c) => c.id === created.id)).toBe(false);
    expect(listAuditTimeline(U, { category: 'credential' }).some((e) => e.action === 'vault.forget')).toBe(true);
  });

  it('其他用户无法解密或删除', () => {
    const created = createVaultCredential(U, { name: 'Mine', secret: 'mine-secret' });
    expect(decryptVaultCredential('u_other', created.id)).toBeNull();
    expect(deleteVaultCredential('u_other', created.id)).toBe(false);
  });

  it('空名称/空密钥被拒绝', () => {
    expect(() => createVaultCredential(U, { name: '', secret: 'x' })).toThrow(/名称/);
    expect(() => createVaultCredential(U, { name: 'n', secret: '' })).toThrow(/密钥/);
  });
});
