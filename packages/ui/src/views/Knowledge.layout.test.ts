import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(path.resolve(here, 'Knowledge.vue'), 'utf8');
const PAGES = readFileSync(path.resolve(here, '../components/knowledge/workbench/KbPagesPanel.vue'), 'utf8');
const HEALTH = readFileSync(path.resolve(here, '../components/knowledge/workbench/KbHealthPanel.vue'), 'utf8');

describe('Knowledge layout', () => {
  it('uses independent scrolling regions instead of scrolling the whole page', () => {
    expect(SRC).toContain(':scroll="false"');
    expect(SRC).toContain('class="kb-list-body"');
    expect(SRC).toMatch(/\.knowledge-layout\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden/s);
    expect(SRC).toMatch(/\.kb-list-body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(SRC).toMatch(/\.kb-tabs :deep\(\.el-tabs__content\)\s*\{[^}]*overflow:\s*hidden/s);
    expect(SRC).toMatch(/\.doc-tree-body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(SRC).toMatch(/\.doc-preview-body\s*\{[^}]*overflow-y:\s*auto/s);
  });
});

describe('知识工作台四工作区（2026-12-05 · 三栏改造）', () => {
  it('tabs 为四工作区：原始资料 / 知识页 / 关系 / 健康（既有图谱能力保留）', () => {
    expect(SRC).toContain('label="原始资料"');
    expect(SRC).toContain('label="知识页"');
    expect(SRC).toContain('label="关系"');
    expect(SRC).toContain('label="健康"');
  });

  it('工作区组件接入：收录收件箱 / 知识页提案 / 健康审计', () => {
    expect(SRC).toContain('KbCaptureInbox');
    expect(SRC).toContain('KbPagesPanel');
    expect(SRC).toContain('KbHealthPanel');
    expect(SRC).toContain(':can-manage="canManageSelected"');
    expect(PAGES).toContain('if (!props.baseId || readOnly.value)');
    expect(HEALTH).toContain('if (!props.baseId || props.canManage === false)');
    // 工作区切换时刷新对应面板（切 tab 数据不更新 = 「功能不存在」的典型表象）
    expect(SRC).toMatch(/kbInboxRef\.value\?\.reload/);
    expect(SRC).toMatch(/kbPagesRef\.value\?\.reload/);
    expect(SRC).toMatch(/kbHealthRef\.value\?\.reload/);
  });

  it('原文只读口径：原文区文案标明只读，收录入口替代「添加文档」直写', () => {
    expect(SRC).toContain('原文');
    expect(SRC).toContain('KbCaptureInbox');
    // 收录入口是编译闭环的起点（不是绕过提案直写知识页）
    expect(SRC).toContain('openCompileDialog');
  });

  it('编译弹窗：AI 整理与手动 JSON 双模式，写入仍走提案审核', () => {
    expect(SRC).toContain('doCompile(true)');
    expect(SRC).toContain('doCompile(false)');
    expect(SRC).toContain('提案 JSON');
  });
});

describe('紧凑页头（2026-12-05 用户反馈：页头过高挤占工作区）', () => {
  it('知识库页用 compact 页头（单行小标题、无副标题）', () => {
    expect(SRC).toContain('compact');
    // 副标题不再占一行（信息价值低、垂直成本高）
    expect(SRC).not.toContain('subtitle=');
  });
  it('PageFrame 支持 compact 模式且向后兼容（默认 false）', () => {
    const pf = readFileSync(path.resolve(here, '../components/common/PageFrame.vue'), 'utf8');
    expect(pf).toContain('compact?: boolean');
    expect(pf).toMatch(/compact: false/);
    expect(pf).toContain('pf-header.compact');
  });
});
