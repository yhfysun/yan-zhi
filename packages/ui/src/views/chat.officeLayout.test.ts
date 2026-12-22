import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const chat = readFileSync(resolve(__dirname, 'Chat.vue'), 'utf8');
const css = readFileSync(resolve(__dirname, 'chat.css'), 'utf8');
const skin = readFileSync(resolve(__dirname, '../styles/skin.css'), 'utf8');

describe('chat reading column layout', () => {
  it('uses one shared, user-adjustable reading rail in every desktop mode', () => {
    expect(chat).toContain("'is-office-shell': isOfficeShell");
    expect(chat).toContain("'--chat-reading-w': readingWidth + 'px'");
    expect(chat).toContain('class="chat-width-handle is-left"');
    expect(chat).toContain('class="chat-width-handle is-right"');
    expect(css).toContain('var(--chat-reading-w, var(--chat-column-max, 760px))');
    expect(css).not.toContain('.chat-page.is-office-shell .messages');
    expect(css).toContain('.messages { flex: 1; overflow-y: auto; padding: 24px max(32px, calc((100% - 820px) / 2)) 60px;');
  });

  it('keeps assistant cards and the composer on the same left and right edges', () => {
    expect(css).toMatch(/\.messages\s*\{[\s\S]*?overflow-y:\s*scroll;[\s\S]*?scrollbar-gutter:\s*stable;/);
    expect(css).toContain('max(16px, calc((100% - var(--chat-reading-w, var(--chat-column-max, 760px))) / 2 - 8px))');
    expect(css).toMatch(/\.msg-assistant \.msg-body\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?align-items:\s*stretch;/);
    expect(css).toContain('.msg-assistant .agent-response-card { width: 100%; }');
  });

  it('keeps the outer shell padding and removes only the nested result frame and padding', () => {
    expect(css).toMatch(/\.agent-response-card\s*\{[\s\S]*?background:\s*var\(--surface-panel\);[\s\S]*?border:\s*1px solid var\(--color-border\);[\s\S]*?padding:\s*18px 20px;/);
    expect(css).toMatch(/\.agent-response-card\.msg-collapsed\s*\{[\s\S]*?border:\s*1px solid var\(--color-border\);/);
    expect(css).toMatch(/\.main-agent-result\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
    expect(css).toMatch(/\.main-agent-result-head\s*\{[^}]*border-bottom:\s*0;/);
    expect(css).toContain('.main-agent-result-content { padding: 0; }');
    expect(skin).not.toContain('[data-skin="on"] .main-agent-result,');
    expect(skin).not.toContain('[data-skin="on"] .main-agent-result::before');
  });
});
