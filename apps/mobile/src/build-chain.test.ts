/**
 * Android 打包链接线契约 —— 把本轮三次真实踩坑钉死，防止以后改回去又炸。
 *
 * ① 正式链必须走 gradlew assembleRelease（固定签名、非 debuggable）；
 *    assembleDebug 仅保留给模拟器和显式开发调试。
 * ② cap sync 每次重写 capacitor.settings.gradle，把 nodejs 原生库指回 pnpm 长路径
 *    → 短路径补丁必须排在 cap sync 之后、Gradle 之前，否则 Windows MAX_PATH 又炸。
 * ③ M1 NFC 原生插件由幂等脚本铺进被 gitignore 的 android/ → 必须排在 cap sync 之前。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const REPO_ROOT = resolve(ROOT, '..', '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const pkgScripts = (): Record<string, string> => JSON.parse(read('package.json')).scripts;
const chain = (): string => read('scripts/build-android-slim.cjs');
const devChain = (): string => JSON.parse(read('package.json')).scripts['build:android:dev'];

describe('Android 打包链接线', () => {
  it('★ 正式链使用 assembleRelease，调试链显式保留 assembleDebug', () => {
    const c = chain();
    expect(pkgScripts()['build:android']).toBe('node scripts/build-android-slim.cjs');
    expect(c).not.toContain('cap build android');
    expect(c).toContain('scripts/assemble-release.cjs');
    expect(c).toContain('scripts/apply-native-release.cjs');
    expect(devChain()).toContain('scripts/assemble-debug.cjs');
    expect(devChain()).toContain('copy-apk.cjs --debug');
    const assemble = read('scripts/assemble-debug.cjs');
    expect(assemble).toContain("'assembleRelease'");
    expect(assemble).toContain("'assembleDebug'");
    expect(assemble).toContain('resolveJavaHome');
    expect(assemble).toContain('jdk-21');
    expect(assemble).toContain('resolveAndroidSdk');
    expect(assemble).toContain('local.properties');
    expect(assemble).toContain('assertCapacitorNodeAssets');
    expect(assemble).toContain("'nodejs', 'index.js'");
    expect(assemble).toContain("'dist', 'apps', 'server', 'src', 'index.js'");
    expect(assemble).toContain('拒绝构建空后端 APK');
    expect(assemble).toContain('assertCapacitorFrontendAssets');
    expect(assemble).toContain('Android Web 入口与移动端 dist 不一致');
    expect(assemble).toContain('Android Web 入口引用了不存在的构建资源');
    expect(assemble).toContain('assertApkNativeLibraries');
    expect(assemble).toContain("'clean', gradleTask");
    expect(assemble).toContain('libnode.so');
    expect(assemble).toContain('libcapacitor-nodejs.so');
  });

  it('★ 短路径补丁排在 cap sync 之后、Gradle 之前，且不批量删缓存', () => {
    const c = chain();
    expect(c).toContain('apply-native-nodejs-shortpath.cjs');
    expect(c.indexOf('cap sync android')).toBeLessThan(c.indexOf('apply-native-nodejs-shortpath.cjs'));
    expect(c.indexOf('apply-native-nodejs-shortpath.cjs')).toBeLessThan(c.indexOf('assemble-release.cjs'));

    const patch = read('scripts/apply-native-nodejs-shortpath.cjs');
    expect(patch).toContain('capacitor.settings.gradle');
    expect(patch).toContain('capawesome-capacitor-nodejs');
    // 短路径工程必须自己配置 CMake；只复制源码会把 libnode.so 留在深路径缓存里，
    // Gradle 仍能成功，但 APK 缺原生库后会 UnsatisfiedLinkError 闪退。
    expect(patch).toContain('externalNativeBuild');
    expect(patch).toContain('path "CMakeLists.txt"');
    expect(patch).toContain('-DLIBNODE_DIR=');
    expect(patch).toContain('legacyJniLine');
    // externalNativeBuild 会随 CMake 产物打包 STL；再手铺一份会触发 duplicate native lib。
    expect(patch).toContain('externalNativeBuild');
    expect(patch).not.toContain('libc++_shared.so');
    expect(patch).toContain("jniLibs.srcDirs += ['src/main/jniLibs']");
    // CMake 的 include_directories 指向 ../ios/PluginNative；漏掉 bridge.h 会直接断编。
    expect(patch).toContain("'PluginNative'");
    // 同步原生源码时只复制不删除，避免触发批量删除保护
    expect(patch).not.toMatch(/\brmSync\s*\(/);
  });

  it('★ 固定签名紧跟在原生工程同步后，并在复制 APK 前校验证书', () => {
    const c = chain();
    expect(c).toContain('node scripts/apply-native-signing.cjs');
    expect(c.indexOf('apply-native-nodejs-shortpath.cjs'))
      .toBeLessThan(c.indexOf('apply-native-signing.cjs'));
    expect(c.indexOf('apply-native-signing.cjs')).toBeLessThan(c.indexOf('apply-native-release.cjs'));
    expect(c.indexOf('apply-native-release.cjs')).toBeLessThan(c.indexOf('assemble-release.cjs'));

    const copyApk = read('scripts/copy-apk.cjs');
    expect(copyApk).toContain('verifyApkSignature');
    expect(copyApk).toContain('APK 签名校验失败');
    expect(copyApk).toContain('application-debuggable');
  });

  it('M1 NFC 插件脚本排在 cap sync 之前，copy-apk 是链路终点', () => {
    const c = chain();
    expect(c.indexOf('apply-native-m1nfc.cjs')).toBeLessThan(c.indexOf('cap sync android'));
    expect(c.indexOf("'node scripts/copy-apk.cjs'"))
      .toBeGreaterThan(c.indexOf("'node scripts/assemble-release.cjs'"));
    const copyApk = read('scripts/copy-apk.cjs');
    expect(copyApk).toContain("['arm64-v8a', 'armeabi-v7a', 'x86_64']");
    expect(copyApk).toContain('`lib/${abi}/libnode.so`');
    expect(copyApk).toContain('`lib/${abi}/libcapacitor-nodejs.so`');
    expect(copyApk).toContain('`lib/${abi}/libc++_shared.so`');
    expect(copyApk).toContain('assets/public/nodejs/dist/apps/server/src/index.js');
    expect(copyApk).toContain("profile === 'slim' ? 140 : 300");
  });

  it('★ package:android 默认走精简发行链，完整全 ABI 包必须显式选择', () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['package:android']).toBe('node scripts/package-android.cjs');
    expect(pkg.scripts['package:android:full']).toBe('node scripts/package-android.cjs --android-full');

    const packageSource = readFileSync(resolve(REPO_ROOT, 'scripts/package.cjs'), 'utf8');
    expect(packageSource).toContain('const ANDROID_FULL = flags.has');
    expect(packageSource).toContain("'build-android-slim.cjs'");
    expect(packageSource).toContain("info('① 构建安卓完整调试包");

    const slim = read('scripts/build-android-slim.cjs');
    expect(slim).toContain('loadMobileProfile');
    expect(slim).toContain('MOBILE_PROFILE.abis');
    expect(slim).toContain("YZ_ANDROID_PACKAGE_PROFILE: 'slim'");
    expect(slim).toContain('YZ_EXPECTED_ABIS: abi');
    expect(slim).toContain('(?:\\.\\/)?scripts\\/copy-apk\\.cjs');
    expect(slim).toContain('process.exitCode = 1');
    expect(slim).toContain('build-mobile-web.cjs');
  });

  it('★ 旧产物清理是链路第一步，直接删除且不再生成时间戳备份目录', () => {
    const c = chain();
    const cleanAt = c.indexOf("'node scripts/prepare-clean-build.cjs'");
    const iconAt = c.indexOf("'node scripts/gen-android-icons.cjs'");
    expect(cleanAt).toBeGreaterThan(-1);
    expect(cleanAt).toBeLessThan(iconAt);
    const cleaner = read('scripts/prepare-clean-build.cjs');
    expect(cleaner).toContain('rmSync');
    expect(cleaner).toContain('maxRetries: 10');
    expect(cleaner).toContain('retryDelay: 250');
    expect(cleaner).toContain('capacitor-cordova-android-plugins');
    expect(cleaner).not.toContain('renameSync');
    expect(cleaner).not.toContain('yz-build-bak');
    expect(cleaner, '清理失败时不能静默留下一份新备份').not.toContain('bakDir');
    expect(cleaner).not.toMatch(/\bunlinkSync\s*\(/);
  });

  it('★ 移动端白名单与发行配置同源：只开放七个移动模式，桌面专属能力被排除', () => {
    const modeSource = readFileSync(resolve(REPO_ROOT, 'packages/ui/src/stores/mode.ts'), 'utf8');
    const slim = read('scripts/build-android-slim.cjs');
    const catalog = JSON.parse(readFileSync(resolve(REPO_ROOT, 'build/mobile.catalog.json'), 'utf8'));
    const profile = catalog.profiles.default;

    expect(modeSource).toContain("import mobileProfile from '../../../../build/mobile.catalog.json'");
    expect(modeSource).toContain('const MOBILE_ALLOWED_MODES: readonly string[] = mobileProfile.profiles.default.modes');
    expect(slim).toContain('loadMobileProfile');
    expect(profile.modes).toEqual(['office', 'qa', 'design-studio', 'novel', 'learning', 'visual-learning', 'career']);
    for (const excluded of ['shop-ops', 'ops-shell', 'sec-lab', 'computer-use', 'android-mirror', 'git-explorer', 'cicd-pipeline', 'java-suite']) {
      expect(profile.plugins).not.toContain(excluded);
    }
    for (const plugin of profile.plugins) {
      expect(slim, `发行配置缺少 ${plugin}`).not.toContain(`'${plugin}'`);
    }
    const web = read('scripts/build-mobile-web.cjs');
    expect(web).toContain('resolveMobileFrontendPlan');
    expect(web).toContain('VERIFY_MODE_PRUNE');
    expect(web).toContain("'--dirs=apps/mobile/dist'");
    expect(web).toContain('verifyDesktopCapabilityPrune');
  });

  it('★ 前端通过 Vite 内存模块裁剪，不修改工作区生成表', () => {
    const web = read('scripts/build-mobile-web.cjs');
    const mobileVite = read('vite.config.ts');
    expect(web).toContain('resolveMobileFrontendPlan');
    expect(web).not.toContain('SELECT_MODES');
    expect(web).toContain('writeManifest(manifest');
    expect(mobileVite).toContain('yz-mobile-profile-prune');
    expect(mobileVite).toContain('resolveMobileFrontendPlan().source');
    expect(mobileVite).toContain('yz-mobile-desktop-capability-stub');
  });

  it('★ 精简包必须物理删除未选模式的后端入口与专属实现', () => {
    const slim = read('scripts/build-android-slim.cjs');
    const serverBuild = read('scripts/build-mobile-server.cjs');
    const copyApk = read('scripts/copy-apk.cjs');
    const serverIndex = readFileSync(resolve(REPO_ROOT, 'apps/server/src/index.ts'), 'utf8');

    expect(slim).toContain('verifySlimBackend');
    expect(slim).toContain('Object.keys(MODES_CATALOG.modes || {})');
    expect(slim).toContain('MOBILE_PROFILE.modes.includes(mode)');
    expect(serverBuild).toContain('pruneExcludedModeSources');
    expect(serverBuild).toContain('pruneServerDist');
    expect(serverBuild).toContain('stubDesktopOnlyBrowserTools');
    expect(serverBuild).toContain('YZ_BUILD_PLUGIN_KEEP');
    expect(slim).toContain('coreBrowserDir');
    expect(copyApk).toContain('forbiddenSlimEntries');
    expect(serverBuild).not.toContain("plugin.kind !== 'mode'");
    const coreBuiltin = readFileSync(resolve(REPO_ROOT, 'packages/core/src/tool/builtin/index.ts'), 'utf8');
    expect(coreBuiltin).toContain('process.env.MOBILE_MODE');
    expect(coreBuiltin).toContain("process.env.DISABLE_PLAYWRIGHT !== '1'");
    for (const mode of ['dev-mode', 'wf-mode', 'rpa-mode', 'clip-mode']) {
      expect(copyApk).toContain(`plugins/${mode}.js`);
      expect(serverIndex).toContain(`await import('./plugins/${mode}.js')`);
    }
    for (const feature of ['git-explorer', 'cicd-pipeline', 'java-suite', 'computer-use', 'android-mirror']) {
      expect(serverIndex).toContain(`await import('./plugins/${feature}.js')`);
      expect(serverIndex).not.toContain(`from './plugins/${feature}.js';`);
    }
    for (const route of ['git', 'env', 'debug']) {
      expect(serverIndex).toContain(`import('./routes/${route}.js')`);
      expect(serverIndex).not.toContain(`from './routes/${route}.js';`);
    }
    expect(serverBuild).toContain('plugins/builtin');
    expect(serverIndex).not.toMatch(
      /^import\s*\{[^}]+\}\s*from\s*'\.\/plugins\/(?:dev|wf|rpa|clip)-mode\.js';/m,
    );
  });

  it('★ GitHub 移动打包先构建 Web 入口，再生成 Android 工程', () => {
    const workflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-mobile.yml'), 'utf8');
    const vite = workflow.indexOf('node apps/mobile/scripts/build-mobile-web.cjs');
    const capAdd = workflow.indexOf('capacitor add android');

    expect(vite).toBeGreaterThan(-1);
    expect(capAdd).toBeGreaterThan(-1);
    expect(vite).toBeLessThan(capAdd);
    expect(workflow).not.toContain('pnpm --filter @yan-zhi/mobile exec vite build');
    expect(workflow).not.toMatch(/mkdir -p\s+dist(?:\s|$)/);
    expect(workflow).not.toMatch(/pnpm[^\n]*\btest\b/);
  });

  it('★ Android 构建必须先拉取 Sherpa TTS 资源，再应用原生接线', () => {
    const c = chain();
    const fetchIndex = c.indexOf('node scripts/fetch-sherpa.cjs');
    const applyIndex = c.indexOf('node scripts/apply-native-sherpa.cjs');

    expect(fetchIndex).toBeGreaterThan(-1);
    expect(applyIndex).toBeGreaterThan(-1);
    expect(fetchIndex).toBeLessThan(applyIndex);
  });

  it('★ 移动发行配置是唯一真相源：七模式、保留 TTS/皮肤/远控控制端，排除桌面能力', () => {
    const catalog = JSON.parse(readFileSync(resolve(REPO_ROOT, 'build/mobile.catalog.json'), 'utf8'));
    const profile = { ...(catalog.defaults || {}), abis: catalog.abis, ...catalog.profiles.default };

    expect(profile.modes).toEqual(['office', 'qa', 'design-studio', 'novel', 'learning', 'visual-learning', 'career']);
    expect(profile.plugins).toEqual(expect.arrayContaining([
      'office-core',
      'qa-mode',
      'design-studio',
      'novel-studio',
      'learning-mode',
      'visual-learning-mode',
      'career-mode',
      'remote-control',
      'skins',
    ]));
    for (const excluded of [
      'git-explorer',
      'cicd-pipeline',
      'java-suite',
      'dev-mode',
      'wf-mode',
      'rpa-mode',
      'clip-mode',
      'computer-use',
      'android-mirror',
      'ops-shell',
      'sec-lab',
      'shop-ops',
    ]) {
      expect(profile.plugins, `手机发行包不能包含 ${excluded}`).not.toContain(excluded);
    }
    expect(profile.abis).toEqual(['arm64-v8a', 'armeabi-v7a']);
    expect(profile.keepOfflineTts).toBe(true);
    expect(profile.keepSkins).toBe(true);
    expect(profile.stripBuiltinFrontends).toBe(true);
    expect(profile.stripDesktopPetAssets).toBe(true);
    expect(profile.stripSourceMaps).toBe(true);
  });

  it('★ 移动发行链按配置逐 ABI 出包，并只复制当前构建的 APK', () => {
    const slim = read('scripts/build-android-slim.cjs');
    const copyApk = read('scripts/copy-apk.cjs');

    expect(slim).toContain("require('../../../scripts/lib/mobile-build-profile.cjs')");
    expect(slim).toContain('for (const abi of MOBILE_PROFILE.abis)');
    expect(slim).toContain('YZ_EXPECTED_ABIS: abi');
    expect(slim).toContain('YZ_ANDROID_ARTIFACT_NAME');
    expect(slim).toContain('build-mobile-web.cjs');
    expect(slim).toContain('build-mobile-server.cjs');
    expect(slim).not.toContain("process.env.YZ_SLIM_ABIS ||");

    expect(copyApk).not.toContain('walk(apkRoot)');
    expect(copyApk).toContain("`app-${buildType}.apk`");
    expect(copyApk).toContain('expectedVersionCode');
    expect(copyApk).toContain('YZ_ANDROID_ARTIFACT_NAME');
    expect(copyApk).toContain('YZ_CLEAN_ANDROID_OUT');
  });

  it('★ 手机包不携带重复插件前端、桌宠素材和 sourcemap', () => {
    const serverBuild = read('scripts/build-mobile-server.cjs');
    const mobileVite = readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8');

    expect(serverBuild).not.toContain("'--with-frontend'");
    expect(serverBuild).toContain('pruneMobileArtifacts');
    expect(serverBuild).toContain('frontend');
    expect(serverBuild).toContain(".map");
    expect(mobileVite).toContain('pet-assets.mobile.ts');
    expect(mobileVite).toContain('yz-mobile-pet-asset-stub');
  });

  it('★ ops-shell 不再为了项目探测拖入未选的 CICD 插件', () => {
    const opsShell = readFileSync(resolve(REPO_ROOT, 'apps/server/src/plugins/ops-shell.ts'), 'utf8');
    const detector = readFileSync(resolve(REPO_ROOT, 'apps/server/src/plugins/cicd-project-detect.ts'), 'utf8');
    expect(opsShell).not.toContain("import('./cicd-pipeline.js')");
    expect(opsShell).toContain("import('./cicd-project-detect.js')");
    expect(detector).toContain('export function detectProject');
    expect(detector).not.toContain("from './ops-shell.js'");
  });

  it('★ Node 20 邮件依赖不进入 Node 18 移动包，动态加载失败按可选能力降级', () => {
    const serverBuild = read('scripts/build-mobile-server.cjs');
    expect(serverBuild).toMatch(
      /const OPTIONAL = new Set\(\[[\s\S]*?'imapflow'[\s\S]*?'mailparser'[\s\S]*?'nodemailer'/,
    );
    expect(serverBuild).toContain('内嵌 Node 18 不随包');
  });

  it('★ 手机端统一拦截桌面专属路由、插件安装和动态路由', () => {
    const routerSource = readFileSync(resolve(REPO_ROOT, 'packages/ui/src/router/index.ts'), 'utf8');
    const pluginManager = readFileSync(
      resolve(REPO_ROOT, 'packages/ui/src/components/plugin/PluginManager.vue'),
      'utf8',
    );
    const pluginRoutes = readFileSync(resolve(REPO_ROOT, 'apps/server/src/routes/plugins.ts'), 'utf8');
    const serverIndex = readFileSync(resolve(REPO_ROOT, 'apps/server/src/index.ts'), 'utf8');

    for (const path of ['/pet-settings', '/pet-window', '/pet-popup', '/live', '/git-explorer']) {
      expect(routerSource).toContain(`'${path}'`);
    }
    expect(routerSource).toContain('meta?.desktopOnly');
    expect(routerSource).toContain('isMobileBlockedPath');
    expect(pluginManager).toContain('v-if="pluginStore.canInstall"');
    expect(pluginRoutes).toContain('MOBILE_PLUGIN_INSTALL_DISABLED');
    expect(serverIndex).toMatch(/if \(!process\.env\.MOBILE_MODE\) \{\s+const \{ default: gitRoutes \} = await import\('\.\/routes\/git\.js'\);\s+app\.use\('\/api\/git'/);
  });

  it('★ 打包说明与正式脚本同源，禁止后续再写回旧产物口径', () => {
    const docs = readFileSync(resolve(REPO_ROOT, 'docs/android-packaging.md'), 'utf8');
    const mobileReadme = readFileSync(resolve(ROOT, 'README.md'), 'utf8');
    const rootReadme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');

    for (const text of [docs, mobileReadme, rootReadme]) {
      expect(text).toContain('build/mobile.catalog.json');
    }
    expect(docs).toContain('yan-zhi-<版本>-arm64-v8a.apk');
    expect(docs).toContain('yan-zhi-<版本>-armeabi-v7a.apk');
    expect(docs).not.toContain('双 ABI arm64-v8a + armeabi-v7a）≈ **279 MB**');
    expect(rootReadme).not.toContain('dist-release/android/<version>/app-debug.apk');
  });

  it('★ GitHub Android 工作流同步双 ABI 命名、配置触发和旧产物拦截', () => {
    const workflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-mobile.yml'), 'utf8');

    expect(workflow).toContain('build/mobile.catalog.json');
    expect(workflow).toContain('node apps/mobile/scripts/build-mobile-web.cjs');
    expect(workflow).toContain('yan-zhi-${VERSION}-arm64-v8a.apk');
    expect(workflow).toContain('yan-zhi-${VERSION}-armeabi-v7a.apk');
    expect(workflow).toContain('Android-Release-APK-7Mode-Split-ABI');
    expect(workflow).toContain('node scripts/package-android.cjs --yes');
    expect(workflow).toContain('正式发行目录出现了调试包 app-debug.apk');
    expect(workflow).toContain('正式发行目录出现了 x86/x86_64 调试包');
  });

  it('★ 移动端内嵌后端是个人版（免登录/免激活），并保留旧 data.db 数据', () => {
    const serverBuild = read('scripts/build-mobile-server.cjs');
    expect(serverBuild).toContain("process.env.YZ_PRODUCT_MODE = 'personal'");
    expect(serverBuild).toContain("const legacyDb = path.join(dataDir, 'data.db')");
    expect(serverBuild).toContain("const personalDb = path.join(dataDir, 'personal.db')");
    expect(serverBuild).toContain('fs.renameSync(from, personalDb + suffix)');
  });

  it('★ 原生语音识别插件铺进所有 Android 构建链且排在 cap sync 之前（含 Android 11+ queries）', () => {
    const c = chain();
    const dev = devChain();
    expect(c).toContain('apply-native-asr.cjs');
    expect(dev).toContain('apply-native-asr.cjs');
    expect(c.indexOf('apply-native-asr.cjs')).toBeLessThan(c.indexOf('cap sync android'));
    expect(dev.indexOf('apply-native-asr.cjs')).toBeLessThan(dev.indexOf('cap sync android'));
    const patch = read('scripts/apply-native-asr.cjs');
    expect(patch).toContain('com.yanzhi.mobile.asr.AsrPlugin');
    expect(patch).toContain('android.speech.RecognitionService');
    expect(patch).toContain('android.speech.action.RECOGNIZE_SPEECH');
    expect(patch).toContain('<queries>');
    const java = read('native/android-asr/AsrPlugin.java');
    expect(java).toContain('name = "YzAsr"');
    expect(java).toContain('@Permission(alias = "microphone"');
    expect(java).toContain('@PermissionCallback');
    expect(java).toContain('SpeechRecognizer.createSpeechRecognizer');
    // 真机坑①：插件方法在后台线程，SpeechRecognizer 必须切主线程
    expect(java).toContain('main.post');
    // 真机坑②：系统未设默认识别服务时显式解析组件，避免 ERROR_CLIENT
    expect(java).toContain('createSpeechRecognizer(ctx, service)');
    expect(java).toContain('voice_recognition_service');
    expect(java).toContain('Manifest.permission.RECORD_AUDIO');
    // 松手停止/上滑取消、服务诊断、系统语音面板回退与离线偏好
    expect(java).toContain('public void stop(final PluginCall call)');
    expect(java).toContain('public void cancel(final PluginCall call)');
    expect(java).toContain('public void status(final PluginCall call)');
    expect(java).toContain('startFallbackActivity');
    expect(java).toContain('EXTRA_PREFER_OFFLINE');
    const stopBody = java.slice(
      java.indexOf('public void stop(final PluginCall call)'),
      java.indexOf('public void cancel(final PluginCall call)'),
    );
    expect(stopBody).toContain('call.getBoolean("cancel"');
    expect(stopBody).toContain('finish(false, "", "CANCELLED")');
    const adapter = read('src/platform.ts');
    expect(adapter).toContain('nativeAsr:');
    expect(adapter).toContain('nativeTranscribeSpeech');
    expect(adapter).toContain('nativeStopSpeech');
  });

  it('★ 远控被控端双通道免弹窗采集：adb 优先 → 无障碍截图 → MediaProjection 兜底', () => {
    const apply = read('scripts/apply-native-screen-host.cjs');
    // 前台类型必须同时声明 mediaProjection 与 specialUse，否则非投屏通道 startForeground 抛异常
    expect(apply).toContain('mediaProjection|specialUse');
    expect(apply).toContain('PROPERTY_SPECIAL_USE_FGS_SUBTYPE');
    // 自闭合 <service ... /> 与规范 XML 不一致都要被替换（幂等）
    expect(apply).toContain('xml.match(SERVICE_BLOCK_RE)[0] !== SERVICE_XML');

    const plugin = read('native/android-screen-host/ScreenHostPlugin.java');
    expect(plugin).toContain('launchCaptureService(call, "adb"');
    expect(plugin).toContain('launchCaptureService(call, "a11y"');
    expect(plugin).toContain('prepareWakeUnlock(');
    // 通道顺序：已在采集只调档 → adb → a11y → 投屏兜底
    expect(plugin.indexOf('if (canUseAdb())')).toBeLessThan(plugin.indexOf('if (canUseA11y())'));
    expect(plugin.indexOf('if (canUseA11y())')).toBeLessThan(plugin.indexOf('if (pendingResult == null)'));

    const service = read('native/android-screen-host/ScreenHostService.java');
    expect(service).toContain('startAccessibility(');
    expect(service).toContain('startAdb(');
    expect(service).toContain('FOREGROUND_SERVICE_TYPE_SPECIAL_USE');
    expect(service).toContain('grabA11yFrame(');
    expect(service).toContain('grabAdbFrame(');
    // 帧回传缩放前整屏尺寸，供控制端旋转后同步坐标；通知点按回到言智
    expect(service).toContain('int screenW, int screenH');
    expect(service).toContain('setContentIntent(openAppPendingIntent())');
    // 非投屏通道系统限频约 3fps，间隔下限 380ms
    expect(service).toContain('Math.max(380L, 1000L / Math.max(1, fps))');
    expect(plugin).toContain('ev.put("screenW", screenW);');

    const a11y = read('native/android-phone-use/YzAccessibilityService.java');
    expect(a11y).toContain('takeScreenshot(Display.DEFAULT_DISPLAY');
    // 系统限频 333ms，留 10ms 余量避免 ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT
    expect(a11y).toContain('SHOT_MIN_INTERVAL_MS = 345L');
    // 连续输入先粘贴到光标处，兜底追加而不是覆盖；回车/退格映射到编辑动作
    expect(a11y).toContain('ACTION_PASTE');
    expect(a11y).toContain('ACTION_IME_ENTER');
    expect(a11y).toContain('remoteBackspace()');

    const adbBridge = read('native/android-phone-use/AdbShellBridge.java');
    expect(adbBridge).toContain('"screencap -p"');
    expect(adbBridge).toContain('yz_phone_use');
    expect(adbBridge).toContain('wireless_connect_port');
    // 固定命令：不接受外部传入 command
    expect(adbBridge).not.toContain('String command');
    const client = read('native/android-phone-use/AdbWirelessClient.java');
    expect(client).toContain('runShellBytes(');
    expect(client).toContain('output.toByteArray()');

    const hostBridge = read('src/rc-host-native.ts');
    expect(hostBridge).toContain("addListener('stopped'");
    expect(hostBridge).toContain("addListener('consent-pending'");
    expect(hostBridge).toContain('onScreenChange(cb)');
    expect(hostBridge).toContain('saveFile: saveUserFile');
    expect(hostBridge).toContain('keepAliveStatus:');
    expect(hostBridge).toContain('clipboardSet:');
    // 常驻保活必须同时持 CPU 与 Wi-Fi 锁：息屏后 Wi-Fi 休眠会让 host WS 断连显示离线
    const keepAlive = read('native/android-screen-host/RcKeepAliveService.java');
    expect(keepAlive).toContain('PARTIAL_WAKE_LOCK');
    expect(keepAlive).toContain('WIFI_MODE_FULL_LOW_LATENCY');
    expect(keepAlive).toContain('yz:rc-keepalive-wifi');
    expect(keepAlive).toContain('wifiLock.release()');
    expect(keepAlive).toContain('TRANSPORT_CELLULAR');
    expect(keepAlive).toContain('requestNetwork(');
    expect(keepAlive).toContain('unregisterNetworkCallback(');
  });
});
