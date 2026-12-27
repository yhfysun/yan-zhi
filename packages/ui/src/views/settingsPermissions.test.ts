import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8');
const routerSource = readFileSync(resolve(__dirname, '../router/index.ts'), 'utf8');
const topbarSource = readFileSync(resolve(__dirname, '../components/WebTopBar.vue'), 'utf8');
const remoteSource = readFileSync(resolve(__dirname, 'RemoteControl.vue'), 'utf8');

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

  it('快捷入口按当前账号菜单权限过滤，移动端分组同步过滤系统页签', () => {
    expect(source).toContain('v-for="q in visibleQuickLinks"');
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

  it('独立电脑资源监控页同样只对超管/单用户开放', () => {
    expect(routerSource).toContain("path: '/system-monitor'");
    expect(routerSource).toContain('requiresSystemSettings: true');
    expect(routerSource).toContain('to.meta.requiresSystemSettings && authStore.authRequired && !authStore.isSuperAdmin');
    expect(topbarSource).not.toContain('router.push(\'/system-monitor\')');
  });
});
