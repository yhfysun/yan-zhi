#!/usr/bin/env node
/**
 * 幂等铺设 Android 设备信号/位置插件（YzDeviceSignal）。
 * 用于通讯录「共享我的位置」：上报本机 GPS/基站/信号强度/电量（不是号段库）。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-device-signal');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'devicesignal');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const PERMISSIONS = [
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
];
const REGISTER_LINE = '        safeRegisterPlugin("com.yanzhi.mobile.devicesignal.YzDeviceSignalPlugin", "YzDeviceSignalPlugin");';

function copySources() {
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  const java = fs.readdirSync(NATIVE_DIR).filter((name) => name.endsWith('.java'));
  for (const file of java) fs.copyFileSync(path.join(NATIVE_DIR, file), path.join(JAVA_DIR, file));
  return java.length;
}

function patchManifest() {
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

function patchMainActivity() {
  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  if (src.includes('YzDeviceSignalPlugin')) return false;
  if (!/super\.onCreate\(/.test(src)) throw new Error('MainActivity 未找到 super.onCreate');
  src = src.replace(/(\n\s*)super\.onCreate\(/, `$1${REGISTER_LINE}$1super.onCreate(`);
  fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return true;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-device-signal] 跳过：android/ 工程还没生成');
    return;
  }
  const java = copySources();
  const manifest = patchManifest();
  const activity = patchMainActivity();
  console.log(`[apply-native-device-signal] java ${java} 个 · 权限 ${manifest ? '已补齐' : '已存在'} · MainActivity ${activity ? '已补齐' : '已存在'}`);
}

main();
