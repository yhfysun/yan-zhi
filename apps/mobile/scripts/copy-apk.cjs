const fs = require('fs');
const path = require('path');

const mobileDir = path.join(__dirname, '..');
const apkRoot = path.join(mobileDir, 'android', 'app', 'build', 'outputs', 'apk');
const buildType = process.argv.includes('--debug')
  ? 'debug'
  : String(process.env.YZ_ANDROID_BUILD_TYPE || 'release').trim().toLowerCase();
if (!['debug', 'release'].includes(buildType)) {
  console.error(`[copy-apk] YZ_ANDROID_BUILD_TYPE 必须是 debug 或 release，实际为 ${buildType}`);
  process.exit(2);
}
const apkPath = path.join(apkRoot, buildType, `app-${buildType}.apk`);

// ★ 产物路径单一真相源在 apps/desktop/scripts/lib/pack-helpers.cjs（跨包相对引用，
//   仅用路径函数、不引入构建依赖）：安卓统一落到 dist-release/android/<版本>/app-debug.apk。
//   YZ_ALL_OUT_DIR 可换产物根目录，与 package.cjs / build-all-editions.cjs 保持一致。
const { DEFAULT_RELEASE_ROOT, androidOutDir, resolvePkgVersion } = require(
  path.join(mobileDir, '..', '..', 'apps', 'desktop', 'scripts', 'lib', 'pack-helpers.cjs'),
);
const { verifyApkSignature, inspectApkBadging } = require('./lib/android-signing.cjs');
const { versionCodeFor } = require('./apply-native-release.cjs');
const version = resolvePkgVersion({ pkgPath: path.join(mobileDir, 'package.json') });
const expectedVersionCode = versionCodeFor(version);
const outDir = androidOutDir({
  repoRoot: path.join(mobileDir, '..', '..'),
  version,
  outRoot: process.env.YZ_ALL_OUT_DIR || DEFAULT_RELEASE_ROOT,
});

if (!fs.existsSync(apkRoot)) {
  console.error('[copy-apk] 未找到 APK 输出目录:', apkRoot);
  console.error('[copy-apk] 请先运行 cap build android');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// ★ 发行目录只保留本次产物：拷贝前清空 dist-release/android/<版本>/ 里的旧 APK，
//   避免同版本多次打包后新旧文件混在一起分发错（2026-11-20 用户要求：前一次产物必须清理）。
//   只清 android/<版本> 这一层，桌面等其他发行目录不受影响。
if (process.env.YZ_CLEAN_ANDROID_OUT !== '0') {
  for (const name of fs.readdirSync(outDir)) {
    fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  }
}

/**
 * ★★ 闪退包硬闸（2026-11-16 真机实锤复盘）：曾有人把旧目录构建的 155.3MB APK
 *   （缺 nodejs-mobile 原生库）传进手机，启动即 `UnsatisfiedLinkError: libnode.so
 *   not found` 闪退。这里在拷贝前检查 APK 内必须含目标 ABI 的 Node.js 原生库与
 *   内嵌后端入口，并按发行档检查体积下限 —— 任一不满足都直接失败。
 *   检查原理：APK 是 zip，所有文件名以明文存在文件尾的 central directory 里，
 *   扫尾部 2MB 即可。
 */
const profile = process.env.YZ_ANDROID_PACKAGE_PROFILE === 'slim' ? 'slim' : 'full';
const defaultAbis = profile === 'slim'
  ? ['arm64-v8a', 'armeabi-v7a']
  : ['arm64-v8a', 'armeabi-v7a', 'x86_64'];
const expectedAbis = String(process.env.YZ_EXPECTED_ABIS || defaultAbis.join(','))
  .split(/[,\s]+/)
  .map((s) => s.trim())
  .filter(Boolean);
if (buildType === 'release' && expectedAbis.length !== 1) {
  console.error(`[copy-apk] 正式 release 包必须声明单 ABI，当前为 ${expectedAbis.join(',') || '(空)'}`);
  process.exit(2);
}
const minSizeMb = profile === 'slim' ? 140 : 300;
const forbiddenSlimEntries = [
  'assets/public/nodejs/dist/apps/server/src/plugins/dev-mode.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/wf-mode.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/rpa-mode.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/clip-mode.js',
  'assets/public/nodejs/dist/apps/server/src/routes/clip.js',
  'assets/public/nodejs/dist/apps/server/src/routes/browser.js',
  'assets/public/nodejs/dist/plugins/builtin/dev-mode/',
  'assets/public/nodejs/dist/plugins/builtin/wf-mode/',
  'assets/public/nodejs/dist/plugins/builtin/rpa-mode/',
  'assets/public/nodejs/dist/plugins/builtin/clip-mode/',
  'assets/public/nodejs/dist/plugins/builtin/git-explorer/',
  'assets/public/nodejs/dist/plugins/builtin/cicd-pipeline/',
  'assets/public/nodejs/dist/plugins/builtin/java-suite/',
  'assets/public/nodejs/dist/plugins/builtin/computer-use/',
  'assets/public/nodejs/dist/plugins/builtin/android-mirror/',
  'assets/public/nodejs/dist/apps/server/src/plugins/git-explorer.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/cicd-pipeline.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/java-suite.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/computer-use.js',
  'assets/public/nodejs/dist/apps/server/src/plugins/android-mirror.js',
  'assets/public/nodejs/dist/apps/server/src/routes/git.js',
  'assets/public/nodejs/dist/apps/server/src/routes/env.js',
  'assets/public/nodejs/dist/apps/server/src/routes/debug.js',
  'assets/public/nodejs/dist/plugins/builtin/learning-mode/frontend/',
  'assets/public/nodejs/dist/plugins/builtin/visual-learning-mode/frontend/',
  'assets/public/nodejs/dist/plugins/builtin/shop-ops/frontend/',
  'assets/public/nodejs/dist/plugins/builtin/ops-shell/frontend/',
  'assets/public/nodejs/dist/plugins/builtin/sec-lab/frontend/',
  'assets/public/nodejs/dist/plugins/builtin/remote-control/frontend/',
];
const allAbis = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];

function assertCompleteApk(apkPath) {
  try {
    const fingerprint = verifyApkSignature(apkPath);
    console.log(`[copy-apk] 签名校验通过: ${fingerprint}`);
  } catch (error) {
    console.error(`[copy-apk] ✗ APK 签名校验失败: ${error.message}`);
    process.exit(4);
  }
  try {
    const badging = inspectApkBadging(apkPath);
    if (badging.packageName !== 'com.yanzhi.mobile') {
      throw new Error(`包名必须是 com.yanzhi.mobile，实际 ${badging.packageName}`);
    }
    if (badging.versionName !== version || badging.versionCode !== expectedVersionCode) {
      throw new Error(
        `版本与 package.json 不一致，期望 ${version}/${expectedVersionCode}，`
        + `实际 ${badging.versionName}/${badging.versionCode}`,
      );
    }
    if (buildType === 'release' && badging.debuggable) {
      throw new Error('release APK 仍标记为 application-debuggable');
    }
    console.log(
      `[copy-apk] 包信息校验通过: ${badging.packageName} `
      + `${badging.versionName}/${badging.versionCode} (${buildType})`,
    );
  } catch (error) {
    console.error(`[copy-apk] ✗ APK 包信息校验失败: ${error.message}`);
    process.exit(4);
  }
  const fd = fs.openSync(apkPath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 2 * 1024 * 1024);
    const buf = Buffer.alloc(tailLen);
    fs.readSync(fd, buf, 0, tailLen, size - tailLen);
    const required = expectedAbis.flatMap((abi) => [
      `lib/${abi}/libnode.so`,
      `lib/${abi}/libcapacitor-nodejs.so`,
      `lib/${abi}/libc++_shared.so`,
      `lib/${abi}/libonnxruntime.so`,
      `lib/${abi}/libsherpa-onnx-jni.so`,
      `lib/${abi}/libsqlcipher.so`,
    ]).concat('assets/public/nodejs/dist/apps/server/src/index.js');
    const missing = required.filter((name) => !buf.includes(name));
    const leaked = profile === 'slim'
      ? forbiddenSlimEntries
        .filter((name) => buf.includes(name))
        .concat(allAbis
          .filter((abi) => !expectedAbis.includes(abi) && buf.includes(`lib/${abi}/`))
          .map((abi) => `lib/${abi}/（包内禁止混入其他 ABI）`))
        .concat(['boba-spritesheet-', 'mochi-spritesheet-', 'wangcai-spritesheet-']
          .filter((name) => buf.includes(name))
          .map((name) => `assets/public/assets/${name}*（手机桌宠已裁）`))
      : [];
    const minSize = minSizeMb * 1024 * 1024;
    if (missing.length || leaked.length || size < minSize) {
      const sizeMb = (size / 1024 / 1024).toFixed(2);
      console.error(`[copy-apk] ✗ 闪退包拦截：${path.basename(apkPath)}（${sizeMb} MB）`);
      for (const name of missing) console.error(`[copy-apk]   缺少 ${name}`);
      for (const name of leaked) console.error(`[copy-apk]   精简包误带未选模式 ${name}`);
      if (size < minSize) console.error(`[copy-apk]   ${profile} 包小于 ${minSizeMb}MB，疑似退回了缺原生库/内嵌资源的残缺产物`);
      if (missing.length) {
        console.error('[copy-apk]   这份 APK 启动必崩（UnsatisfiedLinkError），禁止分发/安装。');
        console.error('[copy-apk]   请检查 capacitor.settings.gradle 的 nodejs 短路径补丁与 nodejs-mobile 构建是否成功。');
      }
      if (leaked.length) {
        console.error('[copy-apk]   请检查 build-mobile-server.cjs 的后端模式物理裁剪。');
      }
      process.exit(3);
    }
  } finally {
    fs.closeSync(fd);
  }
}

if (!fs.existsSync(apkPath)) {
  console.error('[copy-apk] 未找到本次 Gradle APK:', apkPath);
  process.exit(2);
}
assertCompleteApk(apkPath);
const artifactName = String(
  process.env.YZ_ANDROID_ARTIFACT_NAME || `app-${buildType}.apk`,
).replace(/[\\/]/g, '');
if (!/\.apk$/i.test(artifactName)) {
  console.error('[copy-apk] YZ_ANDROID_ARTIFACT_NAME 必须以 .apk 结尾:', artifactName);
  process.exit(2);
}
const dest = path.join(outDir, artifactName);
fs.copyFileSync(apkPath, dest);
console.log(`[copy-apk] ${path.relative(mobileDir, apkPath)} -> ${path.relative(mobileDir, dest)}`);
console.log(
  `[copy-apk] 完成（v${version}，${buildType}，${profile}，ABI=${expectedAbis.join(',')}），`
  + `拷贝 1 个 APK 到 ${path.relative(mobileDir, outDir)}`,
);
