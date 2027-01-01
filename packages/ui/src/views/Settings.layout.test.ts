import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SETTING_ROW = readFileSync(resolve(__dirname, '../components/common/SettingRow.vue'), 'utf8');
const SETTINGS = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const ENV_CONFIG = readFileSync(resolve(__dirname, 'EnvConfig.vue'), 'utf8');
const BROWSER_PANEL = readFileSync(resolve(__dirname, '../components/BrowserPanel.vue'), 'utf8');
const DS_MODEL = readFileSync(resolve(__dirname, '../components/design-studio/DesignStudioModelSettings.vue'), 'utf8');

const generalPane = (() => {
  const start = SETTINGS.indexOf('<el-tab-pane label="通用" name="general" lazy>');
  const end = SETTINGS.indexOf('</el-tab-pane>', start);
  return SETTINGS.slice(start, end);
})();

describe('设置行公共组件 · 对齐与断字守门', () => {
  it('★ 说明收进 label 末尾 hover 图标，不再作为独立段落占行高（2027-01-01 用户拍板）', () => {
    expect(SETTING_ROW).toMatch(/<div class="setting-row-content">\s*<slot \/>\s*<\/div>/);
    expect(SETTING_ROW).toMatch(/<el-tooltip v-if="tip" :content="tip"[\s\S]*?<\/el-tooltip>/);
    expect(SETTING_ROW).toContain('class="setting-row-tip-icon"');
    expect(SETTING_ROW).not.toMatch(/setting-row-tip-block/);
  });

  it('标签不逐字符切断英文/数字，且多行标签保持垂直居中', () => {
    expect(SETTING_ROW).not.toContain('word-break: break-all');
    expect(SETTING_ROW).toContain('overflow-wrap: break-word');
    expect(SETTING_ROW).toMatch(/\.setting-row-label\s*\{[\s\S]*?padding:\s*2px 0/);
    expect(SETTING_ROW).toMatch(/\.setting-row-label\s*\{[\s\S]*?line-height:\s*1\.35/);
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
    expect(SETTINGS).toMatch(/\.settings-actions\s*\{[\s\S]*?margin:\s*-2px 0 6px var\(--setting-row-label-width, 176px\)/);
  });

  it('费用与上下文按语义分组，无孤立的「高级」小标题', () => {
    expect(generalPane).toContain('>上下文与并发</span>');
    expect(generalPane).toContain('>费用预算</span>');
    expect(generalPane).not.toContain('任务预算');
    expect(generalPane).toContain('>独立审查</span>');
    expect(generalPane).not.toContain('<div class="settings-subhead">高级</div>');
    expect(SETTINGS).toMatch(/\.settings-subhead\s*\{[\s\S]*?border-bottom:\s*1px solid var\(--glass-border\)/);
  });

  it('单位与括号条件移入说明，长标签不再在固定列宽内断字', () => {
    for (const label of ['提醒档位', '美元汇率', '硬停上限']) {
      expect(generalPane).toContain(`label="${label}"`);
    }
    expect(generalPane).not.toContain('label="美元汇率（USD→CNY）"');
    expect(generalPane).not.toContain('label="硬停上限（元，0 = 永不停）"');
    expect(generalPane).toContain('USD→CNY；');
    expect(generalPane).toContain('单位：元，0 = 永不停');
    expect(generalPane).not.toContain('单位：元，0 = 不自动停');
    expect(SETTINGS).toMatch(/\.settings-form\s*\{[\s\S]*?--setting-row-label-width:\s*176px/);
  });

  it('数字输入宽度由表单统一控制，不再散落行内宽度', () => {
    expect(SETTINGS).toMatch(/\.settings-form :deep\(\.el-input-number\)\s*\{\s*width:\s*min\(120px,\s*100%\)/);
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

  it('★ 宽桌面按可用宽度自适应流式排布（一行能放 3 个就不写死 2 列）', () => {
    expect(SETTINGS).not.toContain('yz-quick-grid');
    expect(SETTINGS).toMatch(/\.settings-form\s*\{\s*max-width:\s*1040px/);
    expect(SETTINGS).toContain('.lan-section { max-width: 1040px; }');
    expect(SETTINGS).toContain('.sms-section { max-width: 1040px; }');
    const wide = SETTINGS.slice(SETTINGS.indexOf('@media (min-width: 1280px)'));
    expect(wide).toMatch(/display:\s*grid;\s*grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(280px,\s*1fr\)\)/);
    expect(wide).toMatch(/--setting-row-label-width:\s*160px/);
    expect(wide).toMatch(/:has\(\.setting-row-content > \.el-input\)/);
    // 不得写裸 :has(.el-input)：el-input-number 内部也含 .el-input，会误伤所有数字项
    expect(wide).not.toMatch(/:has\(\.server-base-row\), :has\(\.el-radio-group\), :has\(\.el-input\)\)/);
    expect(wide).toMatch(/grid-column:\s*span 2/);
    // span 2 必须显式排除宽块，否则 :has(.el-radio-group) 优先级更高压过 1 / -1（候选池被挤成单列实测）
    expect(wide).toMatch(/\.setting-row:not\(:has\(\.pool-global-grid\)\):not\(:has\(\.theme-grid\)\):not\(:has\(\.ds-model-config\)\):is\(/);
    expect(wide).toMatch(/grid-column:\s*1 \/ -1/);
    for (const wideRow of [
      '.settings-subhead', '.settings-actions', '.clip-section',
      ':has(.pool-global-grid)', ':has(.theme-grid)', ':has(.ds-model-config)',
    ]) {
      expect(SETTINGS, wideRow).toContain(wideRow);
    }
  });

  it('★ 关于页桌面端：品牌行 logo 与标题同行 + 两列卡片网格（不得「言」独占一行、大片空白）', () => {
    expect(SETTINGS).toContain('class="about-grid"');
    expect(SETTINGS).toMatch(/\.about-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(420px,\s*1fr\)\)/);
    expect(SETTINGS).toMatch(/\.about-brand\s*\{[^}]*display:\s*flex/);
    expect(SETTINGS).toMatch(/\.about-logo\s*\{[^}]*display:\s*inline-flex/);
    expect(SETTINGS).toMatch(/\.about-section\s*\{[^}]*background:\s*var\(--glass-bg\)/);
  });

  it('★ 分区主开关上移标题行 + 小分类并排 + 保存按钮全去掉改实时保存', () => {
    expect(SETTINGS).toContain('class="settings-subhead settings-subhead--switch"');
    expect(SETTINGS).toMatch(/\.settings-subhead--switch\s*\{[^}]*display:\s*flex/);
    // 开关紧贴标题，不得 margin-left:auto 甩到整行最右（用户截图实报）
    expect(SETTINGS).not.toMatch(/\.settings-subhead--switch \.el-switch\s*\{[^}]*margin-left:\s*auto/);
    expect(SETTINGS).toMatch(/\.settings-subhead--switch \.el-switch\s*\{[^}]*margin-left:\s*6px/);
    expect(SETTINGS).toContain('class="subhead-switch-trigger"');
    expect(SETTINGS).not.toMatch(/任务费用预算|taskBudgetStore/);
    expect(SETTINGS).not.toMatch(/保存费用预算|保存任务预算|保存审查设置|保存候选池/);
    expect(SETTINGS).toMatch(/function autoSave<T>/);
    for (const form of ['costForm', 'reviewerForm', 'globalPools']) {
      expect(SETTINGS, `${form} 未接实时保存`).toMatch(new RegExp(`autoSave\\(\\(\\) => ${form}\\.value`));
    }
    expect(DS_MODEL).not.toMatch(/保存设计模型<\/el-button>/);
    expect(DS_MODEL).toMatch(/watch\(form[\s\S]*?setTimeout\(\(\) => \{ void save\(\); \}, 300\)/);
  });

  it('★ 全分区紧凑行高 + 剪贴板/候选池/设计模型按宽度填满（不得只占左半边）', () => {
    for (const area of ['.settings-form', '.clip-section', '.lan-section', '.sms-section']) {
      expect(SETTINGS, `${area} 缺紧凑行距`).toContain(`${area} :deep(.setting-row)`);
    }
    expect(SETTINGS).toMatch(/:deep\(\.setting-row-content\)\s*\{ min-height: 28px/);
    expect(SETTINGS).toMatch(/\.settings-subhead\s*\{[\s\S]*?margin:\s*10px 0 5px/);
    expect(SETTINGS).toMatch(/class="clip-cols"/);
    expect(SETTINGS).toMatch(/\.clip-cols\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    expect(SETTINGS).toMatch(/\.clip-divider--col\s*\{\s*display:\s*none/);
    expect(SETTINGS).toMatch(/\.pool-global-slots\s*\{[^}]*repeat\(auto-fit/);
    expect(DS_MODEL).toMatch(/\.ds-model-config\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(300px,\s*1fr\)\)/);
    expect(DS_MODEL).toContain('<el-tooltip :content="field.hint"');
    expect(SETTINGS).toContain('<el-icon class="pool-global-tip-icon">');
  });
});

describe('移动端设置页 · 分组标题与控件适配', () => {
  it('分组标题与保存操作行有独立卡片外样式，不产生空白标题卡', () => {
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .settings-subhead');
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .settings-actions');
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .clip-subhead');
  });

  it('纯开关行 :has 选择器与新 DOM 结构匹配（说明已收进 hover 图标）', () => {
    expect(SETTINGS).toContain(
      '.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch):not(:has(.setting-row-content > :not(.el-switch)))',
    );
    expect(SETTINGS).toContain('.platform-mobile .mps .settings-form .setting-row-label');
    expect(SETTINGS).not.toContain('.setting-row-tip-block');
  });

  it('窄屏下数字控件铺满且长地址 / 长网卡名不挤出视口', () => {
    expect(SETTINGS).toContain(
      '.platform-mobile .mps .settings-form .setting-row-content > .el-input-number',
    );
    expect(SETTINGS).toContain('.platform-mobile .mps .shared-row');
    expect(SETTINGS).toContain('.platform-mobile .mps .lan-ip-preview-row');
  });

  it('★ UI 设计整改（Skill：瑞士极简网格 + 紧凑密度 + 44px 触控）：桌面 4 列 / 窄屏纵向卡片 / 移动触控', () => {
    // 桌面 ≥1280px：280px 最小列宽 ⇒ 1284px 下 4 列，4 个数字项一行排满不落单
    expect(SETTINGS).toMatch(/@media \(min-width: 1280px\)[\s\S]*?grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(280px,\s*1fr\)\)/);
    expect(SETTINGS).toMatch(/\.settings-form :deep\(\.el-input-number\)\s*\{\s*width:\s*min\(120px,\s*100%\)/);
    // 窄屏 <768px：与移动端壳统一的纵向卡片体系、全宽控件、≥44px 触控
    const narrow = SETTINGS.slice(SETTINGS.indexOf('/* ===== 窄屏响应式'));
    expect(narrow).toMatch(/@media \(max-width: 767px\)/);
    expect(narrow).toMatch(/\.settings-form \.setting-row\s*\{[\s\S]*?flex-direction:\s*column/);
    expect(narrow).toMatch(/\.settings-form \.setting-row-label\s*\{[\s\S]*?text-align:\s*left/);
    expect(narrow).toMatch(/\.settings-form \.el-input__wrapper,[\s\S]*?min-height:\s*44px/);
    expect(narrow).toMatch(/min-height:\s*48px/);
    expect(narrow).toMatch(/\.pool-global-strategy \.el-radio-group\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
    // 移动端壳：按钮/输入/主题色 ≥44px，开关伪元素扩热区，策略 2×2
    expect(SETTINGS).toMatch(/\.platform-mobile \.mps \.settings-form \.el-button\s*\{[^}]*min-height:\s*44px/);
    expect(SETTINGS).toMatch(/\.platform-mobile \.mps \.settings-form \.el-switch::before\s*\{[^}]*inset:\s*-8px -10px/);
    expect(SETTINGS).toMatch(/\.platform-mobile \.mps \.theme-chip\s*\{[\s\S]*?min-height:\s*44px/);
    expect(SETTINGS).toMatch(/\.platform-mobile \.mps \.pool-global-strategy \.el-radio-group\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
    // 深色模式已在顶栏月亮图标提供全局入口，设置页不再重复放开关
    expect(generalPane).not.toMatch(/label="深色模式"/);
    expect(SETTINGS).not.toMatch(/toggleDarkMode/);
    // 下载目录输入框随跨列宽度自适应，不留固定 340px 造成大片空白
    expect(generalPane).toMatch(/style="flex: 1; min-width: 180px"/);
  });
});
