/**
 * 输入区高度精简布局契约测试（2026-12-15）。
 *
 * 用户实报：输入框太高，智能体选择器独占顶部一整行；权限胶囊文字太长；
 * 智能体下拉不该常显文字。改动涉及三文件，用源码契约钉住关键不变量——
 * 挂载 ChatInputArea 依赖 useChat/stores/大量子组件，极脆且慢（见 compact.test.ts 说明）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CHAT = readFileSync(resolve(__dirname, 'ChatInputArea.vue'), 'utf8');
const PICKER = readFileSync(resolve(__dirname, 'AgentPicker.vue'), 'utf8');
const CSS = readFileSync(resolve(__dirname, '../../views/chat.css'), 'utf8');

describe('输入区布局 · 智能体下移 / 权限精简', () => {
  it('★ 智能体与模式团队入口都在工具条内，textarea 上方不再有整行 agent-bar', () => {
    const toolbarIdx = CHAT.indexOf('<div class="input-toolbar">');
    const agentBarIdx = CHAT.indexOf('<div v-if="!props.hideAgentBar" class="input-agent-bar">');
    expect(toolbarIdx).toBeGreaterThan(-1);
    expect(agentBarIdx).toBeGreaterThan(toolbarIdx);
    expect(CHAT).toContain('<ModeTeamPicker');
    // input-box 开头到 input-toolbar 之间不应再有 .input-agent-bar
    const boxIdx = CHAT.indexOf('<div class="input-box"');
    expect(CHAT.slice(boxIdx, toolbarIdx)).not.toContain('input-agent-bar');
  });

  it('★ 编辑齿轮已移除：模板无 agent-edit-btn、无 Tools 图标、无 openEditAgent 解构', () => {
    expect(CHAT).not.toContain('agent-edit-btn');
    expect(CHAT).not.toMatch(/<Tools\s*\/?>/);
    expect(CHAT).not.toContain('openEditAgent');
  });

  it('★ 权限胶囊只显图标 + 三档颜色 class，title 带完整说明，无常显文字', () => {
    expect(CHAT).toContain('perm-icon-only');
    expect(CHAT).toMatch(/'perm-readonly':\s*store\.permissionMode === 'readonly'/);
    expect(CHAT).toMatch(/'perm-default':\s*store\.permissionMode === 'default'/);
    expect(CHAT).toMatch(/'perm-all':\s*store\.permissionMode === 'all'/);
    expect(CHAT).toMatch(/:title="`工具权限：\$\{permissionLabel\}/);
    // 权限按钮内部不再渲染 model-select-name（去掉常显长文字）
    const permBtn = CHAT.slice(CHAT.indexOf('class="model-select-btn perm-select-btn'));
    const permFrag = permBtn.slice(0, permBtn.indexOf('</button>'));
    expect(permFrag).not.toContain('model-select-name');
  });

  it('★ 权限三档颜色样式齐全（橙/蓝/红）', () => {
    expect(CSS).toMatch(/\.perm-select-btn\.perm-readonly/);
    expect(CSS).toMatch(/\.perm-select-btn\.perm-default/);
    expect(CSS).toMatch(/\.perm-select-btn\.perm-all/);
  });

  it('★ 智能体默认只显图标：名字 absolute 浮层 + hover 才显 + title 兜底', () => {
    expect(PICKER).toMatch(/:title="[^"]*selectedAgent\?\.name/);
    expect(PICKER).toMatch(/\.agent-trigger-name\s*\{[^}]*position:\s*absolute/);
    expect(PICKER).toMatch(/\.agent-trigger:hover\s+\.agent-trigger-name\s*\{[^}]*opacity:\s*1/);
    expect(PICKER).toMatch(/opacity:\s*0/);
  });

  it('★ agent-bar 不再贴顶占高：无顶部 padding，改 inline-flex', () => {
    expect(CSS).toMatch(/\.input-agent-bar\s*\{[^}]*display:\s*inline-flex/);
    expect(CSS).not.toMatch(/\.input-agent-bar\s*\{[^}]*padding:\s*\d+px[^}]*\d+px\s+0/);
  });

  it('★ 移动工具条保持单行：次级按钮缩小，发送键维持 44px，不再把按钮压叠或换行撑高', () => {
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.input-toolbar\s*\{[^}]*flex-wrap:\s*nowrap/);
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.toolbar-left\s*\{[^}]*flex:\s*0 0 auto/);
    expect(CSS).not.toMatch(/@media \(max-width: 767px\)[\s\S]*?\.toolbar-right\s*\{[^}]*margin-left:\s*auto/);
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.input-toolbar \.input-agent-bar \.agent-trigger,[\s\S]{0,180}width:\s*36px/);
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.input-toolbar \.el-button\.is-circle\.send-btn\s*\{[^}]*width:\s*44px/);
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.input-toolbar \.el-button\.is-circle\s*\{[^}]*width:\s*36px/);
  });

  it('★ 语音与新建入口不在移动工具条重复占位，但入口仍可达', () => {
    expect(CSS).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.input-toolbar \.voice-input-btn\s*\{[^}]*display:\s*none/);
    expect(CHAT).toMatch(/v-if="isMobileShell"[\s\S]{0,220}closePlus\(toggleVoiceInput\)/);
    expect(CHAT).toMatch(/v-if="isMobileShell"[\s\S]{0,260}ilmPaste\(\)/);
    expect(CHAT).not.toContain('class="mobile-new-task-btn"');
    expect(CHAT).toContain('@pointerdown="onInputHoldStart"');
    expect(CHAT).toContain('class="voice-hold-overlay"');
    expect(CHAT).toContain('正在听，松开结束');
    expect(CHAT).toContain('松手取消');
    expect(CHAT).toMatch(/!String\(input\.value \|\| ''\)\.trim\(\)/);
  });

  it('★ 窄工具条只收起模型名称/箭头，不能把单图标的权限锁一起隐藏', () => {
    expect(CSS).toMatch(/\.model-select-btn:not\(\.perm-select-btn\) > \.model-select-name/);
    expect(CSS).toMatch(/\.model-select-btn:not\(\.perm-select-btn\) > \.el-icon:last-child/);
    expect(CHAT).toContain('class="model-select-btn perm-select-btn perm-icon-only"');
  });
});
