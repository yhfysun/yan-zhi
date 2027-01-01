import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const routerSource = readFileSync(resolve(__dirname, '../router/index.ts'), 'utf8');
const topbarSource = readFileSync(resolve(__dirname, '../components/WebTopBar.vue'), 'utf8');
const remoteSource = readFileSync(resolve(__dirname, 'RemoteControl.vue'), 'utf8');
const taskBoardSource = readFileSync(resolve(__dirname, 'TaskBoard.vue'), 'utf8');
const appSource = readFileSync(resolve(__dirname, '../App.vue'), 'utf8');

describe('普通用户设置页权限收敛', () => {
  it('系统级设置分区只对超管/本机管理员渲染', () => {
    expect(source).toContain('const canViewSystemSettings = computed');
    for (const label of ['本机 IP', '商城服务端', '局域网访问', '共享服务', '短信验证码', '扩展管理', '语音包', '本地模型', '本地网关', '日志']) {
      expect(source, label).toMatch(new RegExp(`v-if="canViewSystemSettings[^"]*"[^>]*label="${label}"`));
    }
    expect(source).toMatch(/v-if="canViewSystemSettings"[^>]*class="about-section"[^>]*>[\s\S]*?当前数据目录/);
    expect(source).toMatch(/v-if="canViewSystemSettings"[^>]*class="about-section pressure-status-card"/);
    expect(source).toContain("t === 'about' && canViewSystemSettings.value");
  });

  it('桌面不再渲染与顶栏重复的入口九宫格，移动端分组按当前账号权限过滤系统页签', () => {
    expect(source).not.toContain('yz-quick-grid');
    expect(source).not.toContain('visibleQuickLinks');
    expect(source).toContain('SYSTEM_SETTINGS_TABS.has(t.name)');
    expect(source).toContain("g.key !== 'remote' || canViewSystemSettings.value || authStore.isLoggedIn");
  });

  it('移动端「我的」首屏置顶手机控手机直达卡，并支持直达被控端页签', () => {
    expect(source).toContain('手机控手机 · 远程控制');
    expect(source).toContain('@click="openRemotePage()"');
    expect(source).toContain("@click=\"openRemotePage('host')\"");
    expect(source).toContain("function openRemotePage(tab?: 'host' | 'android')");
    expect(remoteSource).toContain("qt === 'host'");
    expect(remoteSource).toContain('openHostTab();');
  });

  it('被控端「被连 · 本机」提供九宫格图案锁设置，并随解锁指令下发本机图案', () => {
    expect(remoteSource).toContain('rc-pattern-grid');
    expect(remoteSource).toContain("RC_UNLOCK_PATTERN_KEY = 'rc_unlock_pattern'");
    expect(remoteSource).toContain('function saveUnlockPattern()');
    expect(remoteSource).toContain('function tapPatternDot(');
    const hostNative = readFileSync(resolve(__dirname, '../../../../apps/mobile/src/rc-host-native.ts'), 'utf8');
    expect(hostNative).toContain('storedUnlockPattern()');
    expect(hostNative).toContain('pattern: String(op.pattern || storedUnlockPattern())');
    expect(hostNative).toContain('pattern: storedUnlockPattern()');
  });

  it('移动端设置二级页采用卡片化视觉，SettingRow 支持无标签行', () => {
    expect(source).toContain('移动端设置页视觉优化');
    expect(source).toContain('.platform-mobile .mps .settings-form .setting-row');
    expect(source).toContain('.platform-mobile .mps .mobile-sub-tab.active');
    const settingRow = readFileSync(resolve(__dirname, '../components/common/SettingRow.vue'), 'utf8');
    expect(settingRow).toContain('is-label-less');
  });

  it('远控「同账号设备」独立快捷连接页：在线手机/电脑卡片 + 刷新 + 自动刷新', () => {
    expect(remoteSource).toContain('openDevicesTab');
    expect(remoteSource).toContain("setupTab === 'devices'");
    expect(remoteSource).toContain('class="rc-dev-card"');
    expect(remoteSource).toContain('deviceKindLabel(d)');
    expect(remoteSource).toContain('refreshCloudDevices');
    expect(remoteSource).toContain('cloudRefreshTimer = window.setInterval');
    expect(remoteSource).toContain('同账号设备');
    const hostSignal = readFileSync(resolve(__dirname, '../composables/useRcHostSignaling.ts'), 'utf8');
    expect(hostSignal).toContain('const useRelay = relayMode.value && (mobileBridge || !usingLocalCapability)');
    expect(hostSignal).toContain("? 'windows' :");
  });

  it('远控配置页移动端：4 个页签 + 会话 HUD 都按触控规范重排（不依赖 :has）', () => {
    for (const tab of ['同账号设备', '授权码连接', '被连 · 本机', '安卓镜像']) {
      expect(remoteSource).toContain(tab);
    }
    expect(remoteSource).toContain('.platform-mobile .rc-setup');
    expect(remoteSource).toContain('overflow-y: auto');
    expect(remoteSource).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(remoteSource).toContain('.platform-mobile .rc-tab');
    expect(remoteSource).toContain('min-height: 44px');
    expect(remoteSource).toContain('.platform-mobile .rc-group');
    expect(remoteSource).toContain('.platform-mobile .rc-assist-row');
    expect(remoteSource).toContain('.platform-mobile .rc-dev-card');
    expect(remoteSource).toContain('.platform-mobile .rc-host-line');
    expect(remoteSource).toContain('grid-template-columns: repeat(3, 44px)');
    expect(remoteSource).toContain('.platform-mobile .rc-pin-row');
    expect(remoteSource).toContain('.platform-mobile .rc-sheet,');
    expect(remoteSource).toContain('z-index: 28');
    expect(remoteSource).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(remoteSource).not.toContain(':has(.rc-pattern-box)');
    // 个人版不会出现「点去登录又被打回」的死入口；安卓镜像不可用时显示真实原因
    expect(remoteSource).toContain("authStore.authRequired ? '登录同一账号即可快捷连接' : '本机个人版无需登录'");
    expect(remoteSource).toContain("const androidError = ref('')");
    expect(remoteSource).toContain('当前版本未启用「安卓镜像」');
  });

  it('移动端手机操作/互传/通知/剪贴板配置页统一卡片化与 44px 触控目标', () => {
    const transfer = readFileSync(resolve(__dirname, 'TransferMobile.vue'), 'utf8');
    const notif = readFileSync(resolve(__dirname, 'NotifSyncMobile.vue'), 'utf8');
    const clip = readFileSync(resolve(__dirname, 'ClipSyncMobile.vue'), 'utf8');
    // 原生 file input 藏起来，改成整行大按钮；小号按钮全部去掉
    expect(transfer).toContain('class="tfm-file-input"');
    expect(transfer).toContain('class="tfm-pick-btn"');
    expect(transfer).toContain('min-height: 48px');
    expect(transfer).not.toContain('size="small"');
    expect(transfer).toContain('min-height: 44px');
    expect(transfer).toContain('border-radius: 16px');
    expect(notif).not.toContain('size="small"');
    expect(notif).toContain('min-height: 44px');
    expect(notif).toContain('border-radius: 16px');
    expect(clip).toContain('min-height: 44px');
    expect(clip).toContain('border-radius: 16px');
  });

  it('移动端登录页可切换/恢复本机内嵌后端，不会卡在云端登录页', () => {
    const loginSource = readFileSync(resolve(__dirname, 'Login.vue'), 'utf8');
    expect(loginSource).toContain('恢复本机内嵌后端');
    expect(loginSource).toContain('function restoreLocalBackend()');
    expect(loginSource).toContain('const showServerBase = isShellMode || isCapacitor');
    expect(loginSource).toContain('setMobileApiBase(serverBase.value)');
    expect(loginSource).toContain('getMobileApiBase()');
  });

  it('普通用户不触发管理型初始化请求和短信验证码轮询', () => {
    expect(source).toContain('if (canViewSystemSettings.value) {\n    void loadLanIps();');
    expect(source).toContain('if (!canViewSystemSettings.value) return;\n  await toolsStore.loadMarketplaceConfig();');
    expect(source).toContain('if (canViewSystemSettings.value && t === \'verification\') vcode.startPolling();');
  });

  it('激活码入口与授权管理仅在旧式需要激活码的单机包显示；个人版/移动端/企业登录版不显示', () => {
    expect(source).toMatch(/v-if="canViewSystemSettings && authStore\.activationRequired"[\s\S]*?label="激活码"[\s\S]*?进入授权管理/);
    expect(source).toContain("router.push('/license-manage')");
    expect(source).toContain("import { useLicenseStore, EDITION_LABELS } from '../stores/license'");
    expect(topbarSource).toContain('authStore.activationRequired');
    const sideNav = readFileSync(resolve(__dirname, '../components/SideNav.vue'), 'utf8');
    expect(sideNav).toContain('v-if="authStore.activationRequired" divided @click="$router.push(\'/license-manage\')"');
  });

  it('不需要激活码的形态跳过授权门槛与授权页，避免个人版/线上登录版被激活码或到期拦住', () => {
    expect(routerSource).toContain("if ((to.path === '/license' || to.path === '/license-manage') && !authStore.activationRequired)");
    expect(routerSource).toContain('if (authStore.activationRequired && !licenseStore.verified)');
    const authSource = readFileSync(resolve(__dirname, '../stores/auth.ts'), 'utf8');
    expect(authSource).toContain('const activationRequired = ref(true)');
    expect(authSource).toContain('const statusError = ref');
    expect(authSource).toContain('hasRemoteBackendConfigured()');
    const apiSource = readFileSync(resolve(__dirname, '../api/client.ts'), 'utf8');
    expect(apiSource).toContain('export function hasRemoteBackendConfigured()');
    const licenseVue = readFileSync(resolve(__dirname, 'License.vue'), 'utf8');
    expect(licenseVue).toContain('if (licenseStore.verified || !authStore.activationRequired)');
  });

  it('移动端内嵌后端固定个人版免登录，并迁移旧 data.db 到 personal.db', () => {
    const mobileBuild = readFileSync(resolve(__dirname, '../../../../apps/mobile/scripts/build-mobile-server.cjs'), 'utf8');
    expect(mobileBuild).toContain("process.env.YZ_PRODUCT_MODE = 'personal'");
    expect(mobileBuild).toContain("const legacyDb = path.join(dataDir, 'data.db')");
    expect(mobileBuild).toContain('fs.renameSync(from, personalDb + suffix)');
  });

  it('鉴权状态探测失败时远程/线上后端 fail-closed 进入登录，而不是误判免登录', () => {
    const authSource = readFileSync(resolve(__dirname, '../stores/auth.ts'), 'utf8');
    expect(authSource).toMatch(/if \(remote\) \{[\s\S]*?authRequired\.value = true/);
    expect(routerSource).toContain('if (!hasRemoteBackendConfigured()) await waitForBackend();');
  });

  it('旧版 WebView color-mix shorthand 兼容插件已接入移动端与 Web 构建', () => {
    const plugin = readFileSync(resolve(__dirname, '../../../../scripts/postcss-color-mix-shorthand.cjs'), 'utf8');
    expect(plugin).toContain("new Set(['border', 'box-shadow', 'text-shadow'])");
    expect(plugin).toContain('--yz-cm-');
    expect(plugin).toContain('decl.cloneBefore');
    const mobileConfig = readFileSync(resolve(__dirname, '../../../../apps/mobile/postcss.config.cjs'), 'utf8');
    const webConfig = readFileSync(resolve(__dirname, '../../../../apps/web/postcss.config.cjs'), 'utf8');
    expect(mobileConfig).toContain('postcss-color-mix-shorthand.cjs');
    expect(webConfig).toContain('postcss-color-mix-shorthand.cjs');
  });

  it('移动端设置首页重做：整卡分组列表、远控置顶卡去重、二级页才显示返回', () => {
    expect(source).toContain('const mobileListGroups = computed');
    expect(source).toContain('v-for="g in mobileListGroups"');
    expect(source).toContain('class="rc-quick-glow"');
    expect(source).toContain('class="settings-group-title"');
    expect(source).toContain('about-hero');
    expect(source).toContain(':back="pageShell && !!mobileGroup"');
    expect(source).toContain('.platform-mobile .mps .settings-form .setting-row:has(.setting-row-content > .el-switch)');
  });

  it('自带页头的设置子页不叠加全局顶栏（消除双层页头）', () => {
    expect(appSource).toContain('!route.meta?.mobileOwnHeader');
    expect(appSource).toContain('!isShellPage && !isMobileSettingsChild');
    for (const route of ['手机操作', '跨设备剪贴板', '文件互传', '手机通知同步']) {
      expect(routerSource).toMatch(new RegExp(`title: '${route}'[^}]*mobileOwnHeader: true`));
    }
  });

  it('移动端任务页：移除返回任务、新建议题可点、筛选与更多不再独占一行', () => {
    expect(taskBoardSource).toContain('<el-button v-if="!isMobileShell" size="small" text @click="goBack">返回任务</el-button>');
    expect(taskBoardSource).toContain('class="tb-new-issue" @click="openIssueDialog"');
    expect(taskBoardSource).toContain('function openIssueDialog()');
    expect(taskBoardSource).toContain('新建看板项目');
    expect(taskBoardSource).toContain('const activeFilterCount = computed');
    expect(taskBoardSource).toContain('tb-filter-badge');
    expect(taskBoardSource).toContain(':size="isMobileShell ? \'100%\' : \'580px\'"');
    expect(taskBoardSource).toContain('.platform-mobile .tb-toolbar-left {\n  display: contents;');
    expect(taskBoardSource).toContain('.platform-mobile .tb-mobile-filter-toggle {\n  grid-column: 2;');
  });

  it('独立电脑资源监控页同样只对超管/单用户开放', () => {
    expect(routerSource).toContain("path: '/system-monitor'");
    expect(routerSource).toContain('requiresSystemSettings: true');
    expect(routerSource).toContain('to.meta.requiresSystemSettings && authStore.authRequired && !authStore.isSuperAdmin');
    expect(topbarSource).not.toContain('router.push(\'/system-monitor\')');
  });
});
