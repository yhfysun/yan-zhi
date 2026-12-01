import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const chat = readFileSync(resolve(__dirname, 'Chat.vue'), 'utf8');
const css = readFileSync(resolve(__dirname, 'chat.css'), 'utf8');

describe('office chat wide layout', () => {
  it('only expands the office shell and keeps the standard reading width elsewhere', () => {
    expect(chat).toContain("'is-office-shell': isOfficeShell");
    expect(css).toContain('@media (min-width: 1400px)');
    expect(css).toContain('.chat-page.is-office-shell .messages');
    expect(css).toContain('calc((100% - 1280px) / 2)');
    expect(css).toContain('.messages { flex: 1; overflow-y: auto; padding: 24px max(32px, calc((100% - 820px) / 2)) 60px;');
  });
});
