#!/usr/bin/env node
/**
 * 幂等铺设 Android 手机操作插件与无障碍服务。
 * android/ 是生成目录；native/android-phone-use/ 是唯一可重建源码。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-phone-use');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'phoneuse');
const TEST_JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'test', 'java', 'com', 'yanzhi', 'mobile', 'phoneuse');
const XML_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'xml');
const VALUES_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'values');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const APP_GRADLE = path.join(ROOT, 'android', 'app', 'build.gradle');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const IMPORT_LINE = 'import com.yanzhi.mobile.phoneuse.PhoneUsePlugin;';
const SERVICE_MARKER = '.phoneuse.YzAccessibilityService';
const SERVICE_BLOCK_RE = /<service\s+android:name="\.phoneuse\.YzAccessibilityService"[\s\S]*?<\/service>\s*/g;
const PERMISSIONS = [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
  // 被控端锁屏解锁：熄屏时用 ACQUIRE_CAUSES_WAKEUP 唤醒屏幕再执行上滑/密码解锁
  'android.permission.WAKE_LOCK',
];
const BC_DEPENDENCIES = [
  'implementation "org.bouncycastle:bcprov-jdk18on:1.78.1"',
  'implementation "org.bouncycastle:bcutil-jdk18on:1.78.1"',
  'implementation "org.bouncycastle:bctls-jdk18on:1.78.1"',
  'implementation "org.bouncycastle:bcpkix-jdk18on:1.78.1"',
];
const SERVICE_XML = `<service
            android:name=".phoneuse.YzAccessibilityService"
            android:label="@string/app_name"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/yz_accessibility_service" />
        </service>
`;

function copySources() {
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  fs.mkdirSync(XML_DIR, { recursive: true });
  fs.mkdirSync(VALUES_DIR, { recursive: true });
  const java = fs.readdirSync(NATIVE_DIR).filter((name) => name.endsWith('.java'));
  for (const file of java) fs.copyFileSync(path.join(NATIVE_DIR, file), path.join(JAVA_DIR, file));
  const nativeTestDir = path.join(NATIVE_DIR, 'test');
  if (fs.existsSync(nativeTestDir)) {
    fs.mkdirSync(TEST_JAVA_DIR, { recursive: true });
    const tests = fs.readdirSync(nativeTestDir).filter((name) => name.endsWith('.java'));
    for (const file of tests) fs.copyFileSync(path.join(nativeTestDir, file), path.join(TEST_JAVA_DIR, file));
  }
  fs.copyFileSync(
    path.join(NATIVE_DIR, 'res', 'xml', 'yz_accessibility_service.xml'),
    path.join(XML_DIR, 'yz_accessibility_service.xml'),
  );
  fs.copyFileSync(
    path.join(NATIVE_DIR, 'res', 'values', 'yz_phone_use_strings.xml'),
    path.join(VALUES_DIR, 'yz_phone_use_strings.xml'),
  );
  return java.length;
}

function patchManifest() {
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  let changed = false;
  const serviceCount = (xml.match(SERVICE_BLOCK_RE) || []).length;
  if (serviceCount > 1) {
    xml = xml.replace(SERVICE_BLOCK_RE, '');
    changed = true;
  }
  if (serviceCount !== 0 && serviceCount <= 1) return false;
  if (!xml.includes('</application>')) throw new Error('AndroidManifest.xml 未找到 </application>');
  xml = xml.replace('</application>', `${SERVICE_XML}    </application>`);
  fs.writeFileSync(MANIFEST, xml, 'utf8');
  return true;
}

function patchPermissions() {
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  let changed = false;
  for (const permission of PERMISSIONS) {
    const declaration = `<uses-permission android:name="${permission}" />`;
    if (xml.includes(declaration)) continue;
    if (!xml.includes('</manifest>')) throw new Error('AndroidManifest.xml 未找到 </manifest>');
    xml = xml.replace('</manifest>', `    ${declaration}\n</manifest>`);
    changed = true;
  }
  if (changed) fs.writeFileSync(MANIFEST, xml, 'utf8');
  return changed;
}

function patchGradle() {
  let gradle = fs.readFileSync(APP_GRADLE, 'utf8');
  let changed = false;
  if (!gradle.includes('YZ_PHONE_USE_ABI_EXCLUDE')) {
    if (!/android\s*\{/.test(gradle)) throw new Error('app/build.gradle 未找到 android 配置');
    gradle = gradle.replace(/android\s*\{/, (match) => `${match}\n    // YZ_PHONE_USE_ABI_EXCLUDE\n    packagingOptions {\n        jniLibs {\n            excludes += ['lib/x86/**']\n        }\n    }`);
    changed = true;
  }
  for (const dependency of BC_DEPENDENCIES) {
    if (gradle.includes(dependency)) continue;
    if (!/dependencies\s*\{/.test(gradle)) throw new Error('app/build.gradle 未找到 dependencies');
    gradle = gradle.replace(/dependencies\s*\{/, (match) => `${match}\n    ${dependency}`);
    changed = true;
  }
  if (changed) fs.writeFileSync(APP_GRADLE, gradle, 'utf8');
  return changed;
}

function patchMainActivity() {
  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  let changed = false;
  if (!src.includes(IMPORT_LINE)) {
    src = src.replace(
      /^import com\.getcapacitor\.BridgeActivity;$/m,
      `import com.getcapacitor.BridgeActivity;\n${IMPORT_LINE}`,
    );
    changed = true;
  }
  if (!src.includes('PhoneUsePlugin.class')) {
    if (!/super\.onCreate\(/.test(src)) throw new Error('MainActivity 未找到 super.onCreate');
    src = src.replace(
      /(\n\s*)super\.onCreate\(/,
      '$1registerPlugin(PhoneUsePlugin.class);$1super.onCreate(',
    );
    changed = true;
  }
  if (changed) fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return changed;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-phone-use] 跳过：android/ 工程还没生成');
    return;
  }
  const java = copySources();
  const helper = spawnSync(process.execPath, [path.join(__dirname, 'build-display-helper.cjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (helper.status !== 0) throw new Error('后台屏 Helper DEX 构建失败');
  const manifest = patchManifest();
  const permissions = patchPermissions();
  const gradle = patchGradle();
  const activity = patchMainActivity();
  console.log(`[apply-native-phone-use] java ${java} 个 · Helper DEX 已生成 · 无障碍服务 ${manifest ? '已补齐' : '已存在'} · 网络权限 ${permissions ? '已补齐' : '已存在'} · ADB 加密依赖 ${gradle ? '已补齐' : '已存在'} · MainActivity ${activity ? '已补齐' : '已存在'}`);
}

main();
