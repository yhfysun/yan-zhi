import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SOURCE = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const ROUTER = readFileSync(resolve(__dirname, '../router/index.ts'), 'utf8');
const APP = readFileSync(resolve(__dirname, '../App.vue'), 'utf8');
const SIDE_NAV = readFileSync(resolve(__dirname, '../components/SideNav.vue'), 'utf8');
const MODELS = readFileSync(resolve(__dirname, 'Models.vue'), 'utf8');
const MOBILE_MAIN = readFileSync(resolve(__dirname, '../../../../apps/mobile/src/main.ts'), 'utf8');
const AGENTS = readFileSync(resolve(__dirname, 'Agents.vue'), 'utf8');
const SKILL_MARKET = readFileSync(resolve(__dirname, 'skill-market/LocalSkillMarket.vue'), 'utf8');
const PLATFORM_DETAIL = readFileSync(resolve(__dirname, 'PlatformDetail.vue'), 'utf8');
const MENU_CSS = readFileSync(resolve(__dirname, '../styles/menu.css'), 'utf8');

describe('移动设置 · 模型与智能管理入口', () => {
  it('首层提供模型服务、智能体、Skill 技能子分页', () => {
    expect(SOURCE).toContain("key: 'intelligence'");
    expect(SOURCE).toContain("label: '模型与智能'");
    expect(SOURCE).toContain("{ name: 'models', label: '模型服务' }");
    expect(SOURCE).toContain("{ name: 'agents', label: '智能体' }");
    expect(SOURCE).toContain("{ name: 'skills', label: '技能' }");
  });

  it('移动首层提供已启用插件工作台入口，并可从功能页返回该分组', () => {
    expect(SOURCE).toContain("key: 'features'");
    expect(SOURCE).toContain("label: '功能与扩展'");
    expect(SOURCE).toContain("{ name: 'features', label: '功能入口' }");
    expect(SOURCE).toContain('mobileFeatureEntries');
    expect(SOURCE).toContain('pluginStore.enabledPlugins');
    expect(SOURCE).toContain('openMobileFeature(entry.route)');
    expect(SOURCE).toContain("query: { group: 'features' }");
    expect(SOURCE).toContain("g.key === 'features'");
    expect(SOURCE).toContain("tab.value = group.tabs[0]?.name || 'general'");
    expect(SOURCE).toContain("<strong>插件管理</strong>");
  });

  it('入口在设置壳内切换子分页，不离开设置路由', () => {
    expect(SOURCE).toContain('class="mobile-sub-tabs"');
    expect(SOURCE).toContain('@click="tab = t.name"');
    expect(SOURCE).not.toContain('openMobileSettingLink');
    expect(SOURCE).not.toContain('mobileGroup?.links');
  });

  it('移动二级分组渲染真实管理面板，不再因 isPaneMode 误判成空白', () => {
    expect(SOURCE).toMatch(/v-if="isPaneMode \|\| \(pageShell && !!mobileGroup\)"/);
    for (const panel of ['ModelsPanel', 'AgentsPanel', 'LocalSkillMarketPanel', 'ToolMarketPanel']) {
      expect(SOURCE).toContain(`<${panel} />`);
    }
    expect(SOURCE).toContain('is-mobile-group');
    expect(SOURCE).not.toContain('settings-link-pane');
  });

  it('桌面与移动二级分组都不再渲染首层快捷宫格，所有设置 tab 保持一致且省出两行高度', () => {
    expect(SOURCE).not.toContain('yz-quick-grid');
    expect(SOURCE).not.toContain('visibleQuickLinks');
  });

  it('三个管理页面未被 Capacitor 重功能路由名单拦截', () => {
    const blockedStart = ROUTER.indexOf('const MOBILE_BLOCKED_PATHS');
    const blocked = ROUTER.slice(blockedStart, ROUTER.indexOf(']);', blockedStart));
    expect(blocked).not.toContain("'/models'");
    expect(blocked).not.toContain("'/agents'");
    expect(blocked).not.toContain("'/skills'");
  });

  it('管理页声明为移动设置子页，使用返回顶栏且底栏归属“我的”', () => {
    expect(ROUTER).toMatch(/path: '\/models'[\s\S]{0,140}mobileSettingsChild: true/);
    expect(ROUTER).toMatch(/path: '\/agents'[\s\S]{0,140}mobileSettingsChild: true/);
    expect(ROUTER).toMatch(/path: '\/skills\/:id'[\s\S]{0,140}mobileSettingsChild: true/);
    expect(APP).toContain('isMobileSettingsChild');
    expect(APP).toContain('aria-label="返回设置"');
    expect(APP).toContain('.platform-mobile.is-mobile-settings-child .page-frame > .pf-header .pf-heading');
    expect(APP, '设置子页不能连 PageFrame 操作按钮一起隐藏')
      .toContain('.page-frame > .pf-header:not(.has-actions):not(.has-back)');
    expect(SIDE_NAV).toMatch(/isActive\('\/settings'\) \|\| settingsChildActive/);
  });

  it('设置子页返回恢复“模型与智能”，并接入 Android 系统返回', () => {
    expect(SOURCE).toContain('const mobileBackHandler = computed');
    expect(SOURCE).toContain('function exitMobileGroup()');
    expect(SOURCE).toContain('mobileGroup.value = null');
    expect(SOURCE).toContain("document.addEventListener('yz:mobile-back'");
    expect(APP).toMatch(/appRouter\.replace\(\{[\s\S]{0,160}query:\s*group\s*\?/);
    expect(MOBILE_MAIN).toContain('current.meta?.mobileSettingsChild');
    expect(MOBILE_MAIN).toContain("new CustomEvent('yz:mobile-back', { cancelable: true })");
    expect(MOBILE_MAIN).toContain('ElMessageBox.confirm');
    // 首页直接后台运行（minimizeApp，保持被控与同步在线）：不弹窗、不提供主动退出，
    // 避免误杀被控端保活与通讯连接
    expect(MOBILE_MAIN).toMatch(/已在首页[\s\S]{0,200}直接后台运行/);
    expect(MOBILE_MAIN).toContain('void CapApp.minimizeApp();');
    expect(MOBILE_MAIN).not.toContain('CapApp.exitApp()');
    expect(MOBILE_MAIN).not.toContain('继续使用');
  });

  it('模型卡片操作在移动端收为主操作 + 更多菜单，不再铺满彩色按钮', () => {
    expect(MODELS).toMatch(
      /@media \(max-width: 767px\)[\s\S]*?\.card-actions\s*\{[\s\S]*?display:\s*flex[\s\S]*?\.platform-manage-btn\s*\{[\s\S]*?flex:\s*1/,
    );
    expect(MODELS).toContain('aria-label="更多平台操作"');
  });

  it('移动端下拉浮层必须高于 Dialog 遮罩', () => {
    expect(APP).toMatch(
      /\.platform-mobile\s+\.el-select__popper\s*\{[\s\S]*?z-index:\s*10050\s*!important/,
    );
    expect(MENU_CSS).toMatch(
      /@media \(max-width: 767px\)[\s\S]*?\.el-dropdown__popper\.el-popper[\s\S]*?z-index:\s*10050\s*!important/,
    );
  });

  it('移动端模型类型不用悬浮下拉，改为可见按钮组', () => {
    expect(PLATFORM_DETAIL).toContain('class="model-type-grid"');
    expect(PLATFORM_DETAIL).toContain('@click="form.type = option.value"');
    expect(PLATFORM_DETAIL).toMatch(/grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  });

  it('设置子页不重复返回区，新增按钮在移动端只显示图标', () => {
    expect(APP).toContain(
      '.platform-mobile.is-mobile-settings-child .page-frame > .pf-header .pf-heading',
    );
    expect(APP).toMatch(/\.platform-mobile\s+\.el-button\.fab-add\s*\{[\s\S]*?justify-content:\s*center[\s\S]*?font-size:\s*0/);
    expect(APP).toMatch(/\.platform-mobile\s+\.el-button\.fab-add\s+\.fab-add-label\s*\{\s*display:\s*none/);
    for (const source of [AGENTS, SKILL_MARKET]) {
      expect(source).toContain('class="fab-add"');
      expect(source).toMatch(/v-if="isMobileShell"[\s\S]{0,220}circle/);
      expect(source).toContain('class="fab-add-label"');
      expect(source).toMatch(/aria-label="(?:新建智能体|新增 Skill)"/);
    }
  });
});
