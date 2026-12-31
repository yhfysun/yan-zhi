import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const chat = readFileSync(resolve(__dirname, 'Chat.vue'), 'utf8');
const css = readFileSync(resolve(__dirname, 'chat.css'), 'utf8');
const skin = readFileSync(resolve(__dirname, '../styles/skin.css'), 'utf8');
const msgList = readFileSync(resolve(__dirname, '../components/chat/ChatMessageList.vue'), 'utf8');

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

  it('★ 后台任务面板与内嵌轨迹也收进同一条阅读列（2026-12-31 用户实报「宽度不跟内容和输入框」）', () => {
    // ① 两条对齐规则存在，且用的是与 .input-area 完全同一条 max() 公式（拖宽手柄同步生效）
    const rail = 'max(24px, calc((100% - var(--chat-reading-w, var(--chat-column-max, 760px))) / 2))';
    expect(css).toMatch(/\.chat-column section\.background-jobs\s*\{[^}]*\}/);
    expect(css.match(/\.chat-column section\.background-jobs\s*\{[^}]*\}/)![0]).toContain(rail);
    expect(css).toMatch(/\.chat-column div\.chat-traj-embed\s*\{[^}]*\}/);
    expect(css.match(/\.chat-column div\.chat-traj-embed\s*\{[^}]*\}/)![0]).toContain(rail);
    // ② 收在桌面 ≥768px 档内（不能压掉移动端窄屏留白：后台任务移动端仍是 0 10px 6px）
    const mediaStart = css.indexOf('@media (min-width: 768px)');
    expect(mediaStart).toBeGreaterThan(-1);
    expect(css.indexOf('.chat-column section.background-jobs')).toBeGreaterThan(mediaStart);
    const panel = readFileSync(resolve(__dirname, '../components/chat/BackgroundJobsPanel.vue'), 'utf8');
    expect(panel).toContain('.background-jobs { margin: 0 10px 6px; }');
  });

  it('★ ask_user 确认卡 / 费用条也收进阅读列（2026-12-31 用户实报布局乱），移动端窄屏维持 85% 居中', () => {
    expect(msgList).toMatch(/@media \(min-width: 768px\) \{[^]*?\.inline-ask-card,[^]*?\.cost-notice-bar \{[^]*?max-width: none;[^]*?var\(--chat-reading-w/);
    // 基础规则保留：窄屏仍是 85% 居中
    expect(msgList).toContain('max-width: 85%');
    // 内滚条收细
    expect(msgList).toContain('.inline-ask-body::-webkit-scrollbar { width: 6px; }');
  });
});
