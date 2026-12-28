#!/usr/bin/env node
/**
 * 把「应用内网页查看」原生插件幂等地铺进 Android 工程（2026-12-27）。
 *
 * 与 apply-native-immersive.cjs 同一套路：apps/mobile/android/ 是 cap 生成目录（gitignore），
 * 重建就丢，所以真相源在 apps/mobile/native/android-webviewer/，每次构建前重新铺。
 *
 * 用法：node scripts/apply-native-webviewer.cjs（幂等）
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-webviewer');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'webviewer');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const ACTIVITY_NAME = 'com.yanzhi.mobile.webviewer.YzWebActivity';
const PLUGIN_REGISTER = 'safeRegisterPlugin("com.yanzhi.mobile.webviewer.YzWebViewerPlugin", "YzWebViewerPlugin");';

function main() {
  if (!fs.existsSync(MAIN_ACTIVITY)) {
    console.log('[apply-native-webviewer] 跳过：android/ 工程还没生成');
    return;
  }
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  const files = fs.readdirSync(NATIVE_DIR).filter((f) => f.endsWith('.java'));
  for (const f of files) {
    fs.copyFileSync(path.join(NATIVE_DIR, f), path.join(JAVA_DIR, f));
  }

  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  if (!src.includes('YzWebViewerPlugin')) {
    src = src.replace(/(\n\s*)super\.onCreate\(/, `$1${PLUGIN_REGISTER}$1super.onCreate(`);
    fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  }

  if (fs.existsSync(MANIFEST)) {
    let xml = fs.readFileSync(MANIFEST, 'utf8');
    if (!xml.includes(ACTIVITY_NAME)) {
      const activity = [
        '        <activity',
        `            android:name="${ACTIVITY_NAME}"`,
        '            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode|navigation|density"',
        '            android:exported="false"',
        '            android:theme="@android:style/Theme.Material.Light.NoActionBar" />',
        '    </application>',
      ].join('\n');
      xml = xml.replace(/<\/application>/, activity);
      fs.writeFileSync(MANIFEST, xml, 'utf8');
    }
  }
  console.log(`[apply-native-webviewer] 已复制 ${files.length} 个 java 源文件并注册 YzWebViewerPlugin`);
}

main();
