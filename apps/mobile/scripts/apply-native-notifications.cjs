#!/usr/bin/env node
/**
 * 把「通知镜像」原生代码幂等地应用到 Android 工程（2026-12-11，P1）。
 *
 * ★ 为什么需要这个脚本：apps/mobile/android/ 是 Capacitor 生成目录（被 gitignore），
 *   重建后手工改动全丢；原生改动的唯一真相源放在 apps/mobile/native/android-notifications/（tracked），
 *   每次 cap sync 前重新铺进 android/ —— 与 apply-native-sms.cjs 同一思路。
 *
 * 用法：node scripts/apply-native-notifications.cjs
 * 幂等：重复执行不会重复插入 service 声明 / 插件注册。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-notifications');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'notifications');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');

const PKG_IMPORT = 'import com.yanzhi.mobile.notifications.NotificationsPlugin;';
const SERVICE_NAME = 'com.yanzhi.mobile.notifications.YzNotificationListenerService';

const SERVICE_XML = `    <service
        android:name="${SERVICE_NAME}"
        android:label="言智通知同步"
        android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
        android:exported="true">
        <intent-filter>
            <action android:name="android.service.notification.NotificationListenerService" />
        </intent-filter>
    </service>`;

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function copyJavaSources() {
  ensureDir(JAVA_DIR);
  const files = fs.readdirSync(NATIVE_DIR).filter((f) => f.endsWith('.java'));
  for (const f of files) {
    fs.copyFileSync(path.join(NATIVE_DIR, f), path.join(JAVA_DIR, f));
  }
  return files.length;
}

function patchManifest() {
  if (!fs.existsSync(MANIFEST)) throw new Error(`未找到 AndroidManifest.xml: ${MANIFEST}`);
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  if (xml.includes(SERVICE_NAME)) return false;
  // 插在 </application> 之前（service 必须声明在 application 内）
  if (!xml.includes('</application>')) throw new Error('AndroidManifest.xml 缺少 </application>');
  xml = xml.replace('</application>', `${SERVICE_XML}\n  </application>`);
  fs.writeFileSync(MANIFEST, xml, 'utf8');
  return true;
}

function patchMainActivity() {
  if (!fs.existsSync(MAIN_ACTIVITY)) throw new Error(`未找到 MainActivity.java: ${MAIN_ACTIVITY}`);
  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  if (src.includes('NotificationsPlugin')) return false;

  // 1) 补 import（BridgeActivity 的 import 行可能已被其它 apply 脚本改过，用宽松匹配）
  if (!src.includes(PKG_IMPORT)) {
    const importRe = /^(import com\.getcapacitor\.BridgeActivity;)$/m;
    if (importRe.test(src)) {
      src = src.replace(importRe, `$1\n${PKG_IMPORT}`);
    } else {
      src = src.replace(/^(package [^\n]+;)/m, `$1\n\n${PKG_IMPORT}`);
    }
  }

  // 2) 补 onCreate + registerPlugin（必须在 super.onCreate 之前注册本地插件）
  if (!/void\s+onCreate/.test(src)) {
    src = src.replace(
      /public class MainActivity extends BridgeActivity \{\}/,
      `public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        // 本地插件（非 npm 包）：必须在 super.onCreate 之前注册，否则 Bridge 初始化时看不到它
        registerPlugin(NotificationsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}`,
    );
  } else if (!src.includes('registerPlugin(NotificationsPlugin.class)')) {
    // 已有 onCreate（其它 apply 脚本先跑过）：把注册行插到 super.onCreate 之前
    src = src.replace(
      /(\s*)super\.onCreate\(/,
      `$1registerPlugin(NotificationsPlugin.class);$1super.onCreate(`,
    );
  }

  fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return true;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-notifications] 未找到 android/ 目录，跳过（先生成 Android 工程：npx cap add android）');
    return;
  }
  const n = copyJavaSources();
  const manifestPatched = patchManifest();
  const activityPatched = patchMainActivity();
  console.log(`[apply-native-notifications] 已复制 ${n} 个 java 源文件到 android/`);
  console.log(`[apply-native-notifications] AndroidManifest 通知监听服务声明: ${manifestPatched ? '已添加' : '已存在'}`);
  console.log(`[apply-native-notifications] MainActivity 插件注册: ${activityPatched ? '已添加' : '已存在'}`);
}

main();
