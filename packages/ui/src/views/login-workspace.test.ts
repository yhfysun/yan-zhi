import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const LOGIN = readFileSync(fileURLToPath(new URL('./Login.vue', import.meta.url)), 'utf8');
const SHARED_APP = readFileSync(fileURLToPath(new URL('../App.vue', import.meta.url)), 'utf8');
const DESKTOP_APP = readFileSync(
  fileURLToPath(new URL('../../../../apps/desktop/src/App.vue', import.meta.url)),
  'utf8',
);
const TOP_BAR = readFileSync(
  fileURLToPath(new URL('../components/WebTopBar.vue', import.meta.url)),
  'utf8',
);

describe('登录页企业选择', () => {
  it('不再让用户手填企业编码，默认按账号自动识别', () => {
    expect(LOGIN).not.toContain('企业编码，例如');
    expect(LOGIN).not.toContain('applyEnterpriseCode');
    expect(LOGIN).not.toContain('企业空间');
    expect(LOGIN).toContain('选择企业，或按账号自动识别');
    expect(LOGIN).toContain('clearEnterpriseSelection()');
    expect(LOGIN).toContain('v-if="isLogin && showTenantBrandLine"');
    expect(LOGIN).toContain("showTenantBrandLine ? '登录企业' : '登录言智'");
  });

  it('切换企业使用公开目录下拉，并保留企业专属登录入口', () => {
    expect(LOGIN).toContain('<el-select');
    expect(LOGIN).toContain('demo-login-picker');
    expect(LOGIN).toContain('workspaceApi.publicList()');
    expect(LOGIN).toContain('按账号自动识别');
    expect(LOGIN).toContain('slugFromLocation()');
    expect(LOGIN).toContain('loadBranding(slug, true)');
  });
});

describe('桌面登录页裸页', () => {
  it('桌面标题栏只保留拖拽区与窗口控制，隐藏应用菜单', () => {
    expect(DESKTOP_APP).toContain(':auth-mode="isAuthRoute"');
    expect(DESKTOP_APP).toContain("route.name === 'login'");
    expect(TOP_BAR).toContain('authMode?: boolean');
    expect(TOP_BAR).toContain("'is-auth': authMode");
    expect(TOP_BAR).toContain('<nav v-if="!authMode && !modeLocked"');
    expect(TOP_BAR).toContain('<button v-if="!authMode" class="win-btn" title="最大化"');
    expect(TOP_BAR).toContain('class="window-controls"');
    expect(TOP_BAR).toContain('.title-bar.is-auth');
  });

  it('共享外壳在登录页隐藏状态栏、反馈、设置和设计器浮层', () => {
    expect(SHARED_APP).toContain("const isAuthRoute = computed(() => route.name === 'login' || route.name === 'setup')");
    expect(SHARED_APP).toContain('const isShelllessRoute = computed(() => isBareRoute.value || isAuthRoute.value)');
    expect(SHARED_APP).toContain('!isShelllessRoute.value && !mobileShellAsRoot.value');
    expect(SHARED_APP).toContain('<SettingsDrawer v-if="!isShelllessRoute" />');
    expect(SHARED_APP).toContain('<FeedbackDialog v-if="!isShelllessRoute && isNetworkEdition" />');
    expect(SHARED_APP).toContain('<DesignerEyeOverlay v-if="!isShelllessRoute" />');
  });

  it('桌面登录页不显示返回入口，内容区可滚动避免注册表单被裁切', () => {
    expect(LOGIN).toContain('v-if="!isElectron" class="auth-back"');
    expect(LOGIN).toContain('overflow-y: auto');
    expect(LOGIN).toContain('flex: none;');
    expect(LOGIN).toContain('margin: auto 0;');
    expect(LOGIN).toContain('html.yz-auth-window-compact .auth-page');
    expect(LOGIN).toContain('html.yz-auth-window-compact .auth-page .auth-card');
    expect(LOGIN).toContain('max-height: 100%');
    expect(LOGIN).toContain('overflow-y: auto');
  });
});
