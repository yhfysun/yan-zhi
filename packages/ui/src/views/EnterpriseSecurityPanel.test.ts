import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('EnterpriseSecurityPanel API paths', () => {
  it('does not prepend /api twice to enterprise administration endpoints', () => {
    const source = readFileSync(resolve(__dirname, 'EnterpriseSecurityPanel.vue'), 'utf8');
    expect(source).not.toContain("'/api/admin/enterprise/");
    expect(source).not.toContain('`/api/admin/enterprise/');
    expect(source).toContain("api.get('/admin/enterprise/security')");
    expect(source).toContain("api.get('/admin/enterprise/quick-actions')");
  });
});
