#!/usr/bin/env node
/**
 * 幂等铺设 Android 系统分享收件箱。
 *
 * android/ 是 Capacitor 生成目录，重建后会丢；canonical 源码在 native/android-share/。
 * 本脚本同时恢复 Manifest 分享/选中文字入口与插件注册。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-share');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'share');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const IMPORT_LINE = 'import com.yanzhi.mobile.share.ShareInboxPlugin;';
const SHARE_MARKER = 'android.intent.action.SEND_MULTIPLE';
const PROCESS_TEXT_MARKER = 'android.intent.action.PROCESS_TEXT';
const LEGACY_ON_NEW_INTENT = /\n{1,3}\s*@Override\s*\n\s*public void onNewIntent\(android\.content\.Intent intent\) \{\s*super\.onNewIntent\(intent\);\s*setIntent\(intent\);\s*\}\n?/g;

const SHARE_INTENT_FILTERS = `            <intent-filter android:label="分享到言智">
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/*" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter android:label="分享到言智">
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/*" />
                <data android:mimeType="image/*" />
            </intent-filter>
`;

const PROCESS_TEXT_INTENT_FILTER = `            <intent-filter android:label="交给言智">
                <action android:name="android.intent.action.PROCESS_TEXT" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
`;

function patchManifest() {
  if (!fs.existsSync(MANIFEST)) throw new Error(`未找到 AndroidManifest.xml: ${MANIFEST}`);
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  let changed = false;
  const anchor = /<\/activity>/;
  if (!anchor.test(xml)) throw new Error('AndroidManifest.xml 未找到 </activity> 锚点');
  if (!xml.includes(SHARE_MARKER)) {
    xml = xml.replace(anchor, `${SHARE_INTENT_FILTERS}        </activity>`);
    changed = true;
  }
  if (!xml.includes(PROCESS_TEXT_MARKER)) {
    xml = xml.replace(anchor, `${PROCESS_TEXT_INTENT_FILTER}        </activity>`);
    changed = true;
  }
  if (changed) fs.writeFileSync(MANIFEST, xml, 'utf8');
  return changed;
}

function patchMainActivity() {
  if (!fs.existsSync(MAIN_ACTIVITY)) throw new Error(`未找到 MainActivity.java: ${MAIN_ACTIVITY}`);
  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  let changed = false;

  if (!src.includes(IMPORT_LINE)) {
    src = src.replace(
      /^import com\.getcapacitor\.BridgeActivity;$/m,
      `import com.getcapacitor.BridgeActivity;\n${IMPORT_LINE}`,
    );
    changed = true;
  }

  if (!src.includes('ShareInboxPlugin.class')) {
    if (!/super\.onCreate\(/.test(src)) {
      throw new Error('MainActivity 未找到 super.onCreate，无法注册 ShareInboxPlugin');
    }
    src = src.replace(
      /(\n\s*)super\.onCreate\(/,
      '$1registerPlugin(ShareInboxPlugin.class);$1super.onCreate(',
    );
    changed = true;
  }

  // Capacitor BridgeActivity 已把 onNewIntent 转交给 Plugin.handleOnNewIntent；
  // 这里仅清理早期版本误加的空覆写，避免重复方法导致 Java 编译失败。
  LEGACY_ON_NEW_INTENT.lastIndex = 0;
  if (LEGACY_ON_NEW_INTENT.test(src)) {
    LEGACY_ON_NEW_INTENT.lastIndex = 0;
    src = src.replace(LEGACY_ON_NEW_INTENT, '\n');
    changed = true;
  }

  if (changed) fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return changed;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-share] 跳过：android/ 工程还没生成');
    return;
  }
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  const files = fs.readdirSync(NATIVE_DIR).filter((file) => file.endsWith('.java'));
  for (const file of files) {
    fs.copyFileSync(path.join(NATIVE_DIR, file), path.join(JAVA_DIR, file));
  }
  const manifestChanged = patchManifest();
  const activityChanged = patchMainActivity();
  console.log(`[apply-native-share] java ${files.length} 个 · Manifest ${manifestChanged ? '已补齐' : '已存在'} · MainActivity ${activityChanged ? '已补齐' : '已存在'}`);
}

main();
