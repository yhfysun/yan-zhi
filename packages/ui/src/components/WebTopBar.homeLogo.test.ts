import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('WebTopBar home logo', () => {
  it('keeps the brand logo clickable and sends it to the planet home page', () => {
    const source = readFileSync(resolve(__dirname, 'WebTopBar.vue'), 'utf8');
    expect(source).toContain('class="brand brand-home"');
    expect(source).toContain('aria-label="返回首页"');
    expect(source).toContain("@click=\"router.push('/home')\"");
    expect(source).toMatch(/\.brand-home\s*\{[^}]*pointer-events:\s*auto/s);
    expect(source).toMatch(/\.brand-home\s*\{[^}]*-webkit-app-region:\s*no-drag/s);
  });
});
