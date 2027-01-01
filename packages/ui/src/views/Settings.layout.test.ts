import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SETTING_ROW = readFileSync(resolve(__dirname, '../components/common/SettingRow.vue'), 'utf8');
const SETTINGS = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const ENV_CONFIG = readFileSync(resolve(__dirname, 'EnvConfig.vue'), 'utf8');
const BROWSER_PANEL = readFileSync(resolve(__dirname, '../components/BrowserPanel.vue'), 'utf8');

const generalPane = (() => {
  const start = SETTINGS.indexOf('<el-tab-pane label="通用" name="general" lazy>');
  const end = SETTINGS.indexOf('</el-tab-pane>', start);
  return SETTINGS.slice(start, end);
})();

describe('设置行公共组件 · 对齐与断字守门', () => {
  it('tipAfter 的说明统一排在控件下方，不再与控件共享 flex 行', () => {
    expect(SETTING_ROW).toMatch(/<div class="setting-row-content">\s*<slot \/>\s*<\/div>/);
    expect(SETTING_ROW).toMatch(/<p v-if="tip" class="setting-row-tip setting-row-tip-block"/);
    // .setting-row-content 内不得再渲染 tip
    expect(SETTING_ROW).not.toMatch(/<div class="setting-row-content">[\s\S]*?<span v-if="tip/);
    expect(SETTING_ROW).toContain("'is-tip-after': tipAfter");
  });

  it('标签不逐字符切断英文/数字，且多行标签保持垂直居中', () => {
    expect(SETTING_ROW).not.toContain('word-break: break-all');
    expect(SETTING_ROW).toContain('overflow-wrap: break-word');
    expect(SETTING_ROW).toMatch(/\.setting-row-label\s*\{[\s\S]*?padding:\s*6px 12px 6px 0/);
    expect(SETTING_ROW).toMatch(/\.setting-row-label\s*\{[\s\S]*?line-height:\s*1\.45/);
  });

  it('tipAfter 只收紧说明与控件的间距，所有说明仍左对齐于控件列', () => {
    expect(SETTING_ROW).toMatch(/\.setting-row-tip-block\.is-tip-after\s*\{\s*margin-top:\s*2px/);
    expect(SETTING_ROW).toMatch(/\.setting-row-tip-block\s*\{\s*margin:\s*5px 0 0/);
  });

  it('使用方的局部覆盖仍然成立（EnvConfig 纵向形态 / BrowserPanel 两端对齐）', () => {
    expect(ENV_CONFIG).toContain('.env-body :deep(.setting-row)');
    expect(BROWSER_PANEL).toContain('.browser-setting :deep(.setting-row-label)');
  });
});

describe('通用设置页 · 分组、标签与控件对齐', () => {
  it('用空 label 行放保存按钮的写法已全部清掉', () => {
    expect(generalPane).not.toContain('<SettingRow label=" ">');
    expect(SETTINGS).toContain('.settings-actions');
    expect(SETTINGS).toMatch(/\.settings-actions\s*\{[\s\S]*?margin:\s*-2px 0 10px var\(--setting-row-label-width, 176px\)/);
  });

  it('费用与上下文按语义分组，无孤立的「高级」小标题', () => {
    expect(generalPane).toContain('<div class="settings-subhead">上下文与并发</div>');
    expect(generalPane).toContain('<div class="settings-subhead">会话费用预算</div>');
    expect(generalPane).toContain('<div class="settings-subhead">任务预算</div>');
    expect(generalPane).toContain('<div class="settings-subhead">独立审查</div>');
    expect(generalPane).not.toContain('<div class="settings-subhead">高级</div>');
    expect(SETTINGS).toMatch(/\.settings-subhead\s*\{[\s\S]*?border-bottom:\s*1px solid var\(--glass-border\)/);
  });

  it('单位与括号条件移入说明，长标签不再在固定列宽内断字', () => {
    for (const label of ['单会话提醒档位', '美元汇率', '硬停上限', '任务费用预算']) {
      expect(generalPane).toContain(`label="${label}"`);
    }
    expect(generalPane).not.toContain('label="美元汇率（USD→CNY）"');
    expect(generalPane).not.toContain('label="硬停上限（元，0 = 永不停）"');
    expect(generalPane).toContain('USD→CNY；');
    expect(generalPane).toContain('单位：元，0 = 永不停');
    expect(generalPane).toContain('单位：元，0 = 不自动停');
    expect(SETTINGS).toMatch(/\.settings-form\s*\{[\s\S]*?--setting-row-label-width:\s*176px/);
  });

  it('数字输入宽度由表单统一控制，不再散落行内宽度', () => {
    expect(SETTINGS).toMatch(/\.settings-form :deep\(\.el-input-number\)\s*\{\s*width:\s*140px/);
    expect(generalPane).not.toMatch(/<el-input-number[^>]*style="width:/);
  });

  it('桌面分组收纳全部内置 tab，无平铺遗漏', () => {
    const paneNames = [...SETTINGS.matchAll(/<el-tab-pane\b[\s\S]*?\bname="([a-z0-9_-]+)"/g)].map((m) => m[1]);
    const groupsBlock = SETTINGS.slice(SETTINGS.indexOf('const DESKTOP_GROUPS'), SETTINGS.indexOf('// 独立 /settings 路由才启用分组导航'));
    const groupedNames = [...groupsBlock.matchAll(/\bname: '([a-z0-9_-]+)'/g)].map((m) => m[1]);
    // pet 由顶栏「更多 → 宠物伴星 → 宠物设置」深链直达，不进设置分组导航
    const paneOnly = new Set(['models', 'agents', 'skills', 'tools', 'features', 'pet']);
    for (const name of paneNames) {
      if (paneOnly.has(name)) continue;
      expect(groupedNames, `tab ${name} 必须归属某个桌面分组`).toContain(name);
    }
    expect(groupedNames, '宠物不得出现在设置分组导航中').not.toContain('pet');
    expect(new Set(groupedNames).size, '分组内不得重复收纳同一 tab').toBe(groupedNames.length);
  });

  it('宽桌面设置表单铺满可用宽度、双列紧凑排布，不再右侧大面积留白', () => {
    expect(SETTINGS).not.toContain('yz-quick-grid');
    expect(SETTINGS).toMatch(/\.settings-form\s*\{\s*max-width:\s*1040px/);
    expect(SETTINGS).toContain('.lan-section { max-width: 1040px; }');
    expect(SETTINGS).toContain('.sms-section { max-width: 1040px; }');
    expect(SETTINGS).toContain('width: 100%; max-width: 100%;');
    expect(SETTINGS).toContain('.ds-model-config {\n    max-width: 100%;');
    expect(SETTINGS).toMatch(/@media \(min-width: 1280px\)[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    for (const wideRow of [
      '.settings-subhead', '.settings-actions', '.clip-section',
      ':has(.pool-global-grid)', ':has(.theme-grid)', ':has(.ds-model-config)',
      ':has(.clip-chipgroup)', ':has(.server-base-row .el-input)',
    ]) {
      expect(SETTINGS, wideRow).toContain(wideRow);
    }
  });
});

describe('移动端设置页 · 分组标题与控件适配', () => {
  it('分组标题与保存操作行有独立卡片外样式，不产生空白标题卡', () => {
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .settings-subhead');
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .settings-actions');
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .clip-subhead');
  });

  it('纯开关行 :has 选择器与新 DOM 结构匹配（tip 已移出 .setting-row-content）', () => {
    expect(SETTINGS).toContain(
      '.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch)))',
    );
    expect(SETTINGS).toContain(
      '.platform-mobile .mps .settings-form .setting-row-tip-block.is-tip-after',
    );
  });

  it('窄屏下数字控件铺满且长地址 / 长网卡名不挤出视口', () => {
    expect(SETTINGS).toContain(
      '.platform-mobile .mps .settings-form .setting-row-content > .el-input-number',
    );
    expect(SETTINGS).toContain('.platform-mobile .mps .shared-row');
    expect(SETTINGS).toContain('.platform-mobile .mps .lan-ip-preview-row');
  });
});
