#!/usr/bin/env node
/**
 * 幂等铺设 Android 手机被控端投屏插件（ScreenHost）。
 * android/ 是生成目录；native/android-screen-host/ 是唯一可重建源码。
 * 模式对齐 apply-native-phone-use.cjs：copySources → patchManifest → patchMainActivity。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-screen-host');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'screenhost');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const IMPORT_LINE = 'import com.yanzhi.mobile.screenhost.ScreenHostPlugin;';
const SERVICE_BLOCK_RE = /<service\s+android:name="\.screenhost\.ScreenHostService"[\s\S]*?<\/service>\s*/g;
const PERMISSIONS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
];
const SERVICE_XML = `<service
            android:name=".screenhost.ScreenHostService"
            android:exported="false"
            android:foregroundServiceType="mediaProjection" />
        `;
const RECEIVER_BLOCK_RE = /<receiver\s+android:name="\.screenhost\.BootReceiver"[\s\S]*?<\/receiver>\s*/g;
const RECEIVER_XML = `<receiver
            android:name=".screenhost.BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
            </intent-filter>
        </receiver>
        `;

function copySources() {
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  const java = fs.readdirSync(NATIVE_DIR).filter((name) => name.endsWith('.java'));
  for (const file of java) fs.copyFileSync(path.join(NATIVE_DIR, file), path.join(JAVA_DIR, file));
  return java.length;
}

function patchManifest() {
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  let changed = false;
  const serviceCount = (xml.match(SERVICE_BLOCK_RE) || []).length;
  if (serviceCount === 1) {
    // 已存在且唯一：不重复插
  } else {
    if (serviceCount > 1) xml = xml.replace(SERVICE_BLOCK_RE, '');
    if (!xml.includes('</application>')) throw new Error('AndroidManifest.xml 未找到 </application>');
    xml = xml.replace('</application>', `${SERVICE_XML}    </application>`);
    changed = true;
  }
  const receiverCount = (xml.match(RECEIVER_BLOCK_RE) || []).length;
  if (receiverCount === 0) {
    if (!xml.includes('</application>')) throw new Error('AndroidManifest.xml 未找到 </application>');
    xml = xml.replace('</application>', `${RECEIVER_XML}    </application>`);
    changed = true;
  } else if (receiverCount > 1) {
    xml = xml.replace(RECEIVER_BLOCK_RE, '');
    xml = xml.replace('</application>', `${RECEIVER_XML}    </application>`);
    changed = true;
  }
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
  let changed = false;
  if (!src.includes(IMPORT_LINE)) {
    if (!/^import com\.getcapacitor\.BridgeActivity;$/m.test(src)) throw new Error('MainActivity 未找到 BridgeActivity import');
    src = src.replace(
      /^import com\.getcapacitor\.BridgeActivity;$/m,
      `import com.getcapacitor.BridgeActivity;\n${IMPORT_LINE}`,
    );
    changed = true;
  }
  if (!src.includes('ScreenHostPlugin.class')) {
    if (!/super\.onCreate\(/.test(src)) throw new Error('MainActivity 未找到 super.onCreate');
    src = src.replace(
      /(\n\s*)super\.onCreate\(/,
      '$1registerPlugin(ScreenHostPlugin.class);$1super.onCreate(',
    );
    changed = true;
  }
  if (changed) fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return changed;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-screen-host] 跳过：android/ 工程还没生成');
    return;
  }
  const java = copySources();
  const manifest = patchManifest();
  const activity = patchMainActivity();
  console.log(`[apply-native-screen-host] java ${java} 个 · 服务/权限 ${manifest ? '已补齐' : '已存在'} · MainActivity ${activity ? '已补齐' : '已存在'}`);
}

main();
