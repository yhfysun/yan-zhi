#!/usr/bin/env node
/**
 * 把「系统语音识别插件」幂等地铺进 Android 工程（2026-12-27）。
 *
 * ★ 真相源 native/android-asr/（与 apply-native-tts.cjs 同套路，避免与
 *   整目录复制的 native/android/ 混包）。
 * ★ Manifest <queries>：Android 11+ 包可见性限制下，不声明 RecognitionService
 *   service intent 时 SpeechRecognizer.isRecognitionAvailable() 恒 false ——
 *   这是"原生识别接上了却永远不可用"的头号成因，必须一并补齐。
 * ★ MainActivity 的本地插件注册统一走 safeRegisterPlugin：任一插件类加载失败
 *   只禁用该插件并写 crash.log，不让应用启动闪退。
 *
 * 用法：node scripts/apply-native-asr.cjs（幂等）
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const NATIVE_DIR = path.join(ROOT, 'native', 'android-asr');
const JAVA_DIR = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'asr');
const MAIN_ACTIVITY = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'yanzhi', 'mobile', 'MainActivity.java');
const MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const REGISTER_LINE = 'safeRegisterPlugin("com.yanzhi.mobile.asr.AsrPlugin", "AsrPlugin");';
const QUERIES_BLOCK = [
    '    <!-- Android 11+ 包可见性：允许查询系统语音识别服务与系统语音输入面板 -->',
    '    <queries>',
    '        <intent>',
    '            <action android:name="android.speech.RecognitionService" />',
    '        </intent>',
    '        <intent>',
    '            <action android:name="android.speech.action.RECOGNIZE_SPEECH" />',
    '        </intent>',
    '    </queries>',
].join('\n');
const QUERIES_BLOCK_RE = /[ \t]*<!-- Android 11\+[^>]*-->\s*<queries>[\s\S]*?<\/queries>[ \t]*/g;

function copyJavaSources() {
  fs.mkdirSync(JAVA_DIR, { recursive: true });
  const files = fs.readdirSync(NATIVE_DIR).filter((f) => f.endsWith('.java'));
  for (const f of files) fs.copyFileSync(path.join(NATIVE_DIR, f), path.join(JAVA_DIR, f));
  return files.length;
}

function patchMainActivity() {
  if (!fs.existsSync(MAIN_ACTIVITY)) return false;
  let src = fs.readFileSync(MAIN_ACTIVITY, 'utf8');
  if (src.includes(REGISTER_LINE)) return false;
  const anchor = '        super.onCreate(savedInstanceState);';
  if (!src.includes(anchor)) throw new Error(`MainActivity.java 缺少注册锚点: ${anchor}`);
  src = src.replace(anchor, `        ${REGISTER_LINE}\n${anchor}`);
  fs.writeFileSync(MAIN_ACTIVITY, src, 'utf8');
  return true;
}

function patchManifest() {
  if (!fs.existsSync(MANIFEST)) return false;
  let xml = fs.readFileSync(MANIFEST, 'utf8');
  const current = xml.match(QUERIES_BLOCK_RE)?.[0]?.trim();
  if (current === QUERIES_BLOCK.trim()) return false;
  if (!xml.includes('</manifest>')) throw new Error('AndroidManifest.xml 缺少 </manifest>');
  xml = xml.replace(QUERIES_BLOCK_RE, '').replace(/\n{3,}/g, '\n\n');
  xml = xml.replace('</manifest>', `${QUERIES_BLOCK}\n</manifest>`);
  fs.writeFileSync(MANIFEST, xml, 'utf8');
  return true;
}

function main() {
  if (!fs.existsSync(path.join(ROOT, 'android'))) {
    console.log('[apply-native-asr] 未找到 android/ 目录，跳过（先生成 Android 工程）');
    return;
  }
  const n = copyJavaSources();
  const activity = patchMainActivity();
  const manifest = patchManifest();
  console.log(
    `[apply-native-asr] java ${n} 个已铺 · MainActivity ${activity ? '已注册' : '已存在'} · Manifest <queries> ${manifest ? '已补齐' : '已存在'}`,
  );
}

main();
