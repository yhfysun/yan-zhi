import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('Android 手机操作原生接线', () => {
  it('无障碍服务声明 BIND 权限、控件读取和手势能力', () => {
    const script = read('scripts/apply-native-phone-use.cjs');
    const config = read('native/android-phone-use/res/xml/yz_accessibility_service.xml');
    expect(script).toContain('android.permission.BIND_ACCESSIBILITY_SERVICE');
    expect(script).toContain('android.accessibilityservice.AccessibilityService');
    expect(script).toContain("'.phoneuse.YzAccessibilityService'");
    expect(config).toContain('canRetrieveWindowContent="true"');
    expect(config).toContain('canPerformGestures="true"');
    expect(config).toContain('flagReportViewIds');
  });

  it('原生层拒绝系统敏感页面、密码框和支付/验证码目标', () => {
    const service = read('native/android-phone-use/YzAccessibilityService.java');
    expect(service).toContain('BLOCKED_PACKAGES');
    expect(service).toContain('SENSITIVE_TERMS');
    expect(service).toContain('isPassword()');
    expect(service).toContain('sensitive');
    expect(service).toContain('ACTION_SET_TEXT');
  });

  it('急停持久化，模型工具没有恢复入口', () => {
    const plugin = read('native/android-phone-use/PhoneUsePlugin.java');
    expect(plugin).toContain('PAUSED_KEY');
    expect(plugin).toContain('public void stop(PluginCall call)');
    expect(plugin).toContain('public void resume(PluginCall call)');
  });

  it('无线调试只报告真实系统状态，并允许用户直达设置页', () => {
    const plugin = read('native/android-phone-use/PhoneUsePlugin.java');
    expect(plugin).toContain('wirelessDebugStatus');
    expect(plugin).toContain('Settings.Global.ADB_ENABLED');
    expect(plugin).toContain('adb_wifi_enabled');
    expect(plugin).toContain('adb_wifi_port');
    expect(plugin).toContain('openWirelessDebugging');
    expect(plugin).toContain('helperConnected');
    expect(plugin).toContain('pairWirelessDebug');
    expect(plugin).toContain('connectWirelessDebug');
    expect(plugin).toContain('startWirelessDebugDiscovery');
  });

  it('无线配对自行实现 SPAKE2、TLS 通道绑定和 ADB shell 验证', () => {
    const plugin = read('native/android-phone-use/PhoneUsePlugin.java');
    const spake = read('native/android-phone-use/Spake2.java');
    const pairing = read('native/android-phone-use/AdbPairingClient.java');
    const wireless = read('native/android-phone-use/AdbWirelessClient.java');
    const discovery = read('native/android-phone-use/AdbNsdDiscovery.java');
    expect(spake).toContain('"adb pair client"');
    expect(spake).toContain('"adb pair server"');
    expect(pairing).toContain('exportKeyingMaterial("adb-label\\0"');
    expect(pairing).toContain('TYPE_PEER_INFO');
    expect(pairing).toContain('AES/GCM/NoPadding');
    expect(wireless).toContain('A_STLS');
    expect(wireless).toContain('"id -u"');
    expect(wireless).toContain('PinnedTrustManager');
    expect(discovery).toContain('_adb-tls-pairing._tcp');
    expect(discovery).toContain('_adb-tls-connect._tcp');
    expect(plugin).toContain('startBackgroundDisplay');
    expect(plugin).toContain('observeBackgroundDisplay');
    expect(plugin).toContain('scrollBackgroundDisplay');
    const background = read('native/android-phone-use/BackgroundDisplayManager.java');
    expect(background).toContain('yz-display-helper.dex');
    expect(background).toContain('am start --display');
    expect(background).toContain('input -d');
    expect(read('native/android-phone-use/helper/YzDisplayHelper.java')).toContain('VIRTUAL_DISPLAY_FLAG_PUBLIC');
    expect(read('scripts/build-display-helper.cjs')).toContain('classes.dex');
  });

  it('配对码只在调用内存中使用，不写入 SharedPreferences', () => {
    const plugin = read('native/android-phone-use/PhoneUsePlugin.java');
    expect(plugin).toContain('String code = call.getString("code", "").trim()');
    expect(plugin).toContain('AdbPairingClient.pair(host, pairPort, code, identity)');
    expect(plugin).not.toContain('putString("pairing_code"');
    expect(plugin).not.toContain('putString("code"');
  });

  it('普通和正式 Android 构建链都会铺设手机操作能力', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['build:android']).toBe('node scripts/build-android-slim.cjs');
    expect(read('scripts/build-android-slim.cjs')).toContain('apply-native-phone-use.cjs');
    expect(pkg.scripts['build:android:dev']).toContain('apply-native-phone-use.cjs');
    expect(pkg.scripts['build:android:release']).toContain('build-android-slim.cjs');
  });

  it('移动端启动时注册 Capacitor 驱动', () => {
    const main = read('src/main.ts');
    const wrapper = read('src/phone-use.ts');
    expect(wrapper).toContain("registerPlugin<PhoneUsePluginApi>('PhoneUse')");
    expect(main).toContain('registerAndroidPhoneUseDriver()');
  });
});
