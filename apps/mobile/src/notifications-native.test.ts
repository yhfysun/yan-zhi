// 通知镜像原生接线（2026-12-11，P1）—— 方案 Test Plan · 移动端「未授权状态显性化」条目的静态守卫。
//
// 为什么用源码断言而不是行为测试：NotificationListenerService 只能跑在真机上，
// 但「采集字段是否齐全」「权限声明是否正确」「安装脚本是否幂等」「构建链是否铺设」
// 这几件事一旦漏了，真机上表现为「授权了却一条通知都没有」，排查成本极高。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

describe('NotificationListenerService · 采集字段', () => {
  it('采集包名 / 标题 / 正文 / 时间 / 是否可回复', () => {
    const java = read('native/android-notifications/YzNotificationListenerService.java');
    expect(java).toContain('extends NotificationListenerService');
    expect(java).toContain('onNotificationPosted');
    expect(java).toContain('sbn.getPackageName()');
    expect(java).toContain('sbn.getPostTime()');
    expect(java).toContain('Notification.EXTRA_TITLE');
    expect(java).toContain('Notification.EXTRA_TEXT');
    // 长消息通知的 EXTRA_TEXT 会被截断，必须优先用 EXTRA_BIG_TEXT
    expect(java).toContain('Notification.EXTRA_BIG_TEXT');
    // 可回复：任一 action 带 RemoteInput
    expect(java).toContain('getRemoteInputs()');
  });

  it('只缓存不外发：内容不落盘、不写日志（隐私）', () => {
    const java = read('native/android-notifications/YzNotificationListenerService.java');
    expect(java).toContain('MAX_CACHE');
    expect(java).toContain('drain()');
    expect(java).not.toContain('Log.');
  });
});

describe('插件 · 权限状态显性化', () => {
  it('checkPermission 返回结构化状态 + 明确 reason，不静默失败', () => {
    const java = read('native/android-notifications/NotificationsPlugin.java');
    expect(java).toContain('checkPermission');
    expect(java).toContain('getEnabledListenerPackages');
    expect(java).toContain('reason');
    expect(java).toContain('通知使用权');
  });

  it('openSettings 跳到系统通知使用权设置页（审批式引导）', () => {
    const java = read('native/android-notifications/NotificationsPlugin.java');
    expect(java).toContain('ACTION_NOTIFICATION_LISTENER_SETTINGS');
    expect(java).toContain('openSettings');
  });

  it('未授权时 start 直接 reject（UI 据此提示去设置）', () => {
    const java = read('native/android-notifications/NotificationsPlugin.java');
    expect(java).toContain('尚未获得通知使用权');
  });
});

describe('安装脚本 · 幂等接入', () => {
  it('声明 service（BIND_NOTIFICATION_LISTENER_SERVICE）并注册插件', () => {
    const script = read('scripts/apply-native-notifications.cjs');
    expect(script).toContain('android.permission.BIND_NOTIFICATION_LISTENER_SERVICE');
    expect(script).toContain('android.service.notification.NotificationListenerService');
    expect(script).toContain('registerPlugin(NotificationsPlugin.class)');
    // 幂等：已存在则跳过
    expect(script).toContain("xml.includes(SERVICE_NAME)");
  });

  it('普通与 dev 构建链都会铺设通知插件', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['build:android']).toBe('node scripts/build-android-slim.cjs');
    expect(read('scripts/build-android-slim.cjs')).toContain('apply-native-notifications.cjs');
    expect(pkg.scripts['build:android:dev']).toContain('apply-native-notifications.cjs');
    expect(pkg.scripts['native:notifications']).toContain('apply-native-notifications.cjs');
  });
});

describe('包名过滤 · 唯一真相源在服务端', () => {
  it('客户端不做第二套白名单（避免两端名单漂移）', () => {
    const ts = read('src/notifications.ts');
    expect(ts).toContain('包名过滤由服务端做');
    expect(ts).not.toContain('com.tencent.mm');
  });
});
