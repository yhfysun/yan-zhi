import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  resolveMobileFrontendPlan,
} = require('../../scripts/lib/mobile-frontend-profile.cjs') as {
  resolveMobileFrontendPlan: () => { source: string; profile: { name: string; modes: string[] } };
};

/**
 * 把 apps/web/public/phonics-audio（44 个音标本音 mp3 + 第 1 课慢速拼读示范，
 * ~1MB，单一真相源在 web）同步进 mobile 的 publicDir —— vite 会随 dist 打进
 * APK assets。★ 没有它，移动端点音标/慢速拼读全部 404 静默：playLocalAudio
 * 失败回退 TTS 读例词（2026-11-16 真机实锤「点 /æ/ 发的是 tap」「慢速拼读没声音」）。
 * 产物不入库（.gitignore apps/mobile/public/），dev 与 build 的 buildStart 都会刷新。
 */
function phonicsAudioSync(): Plugin {
  const src = resolve(__dirname, '../web/public/phonics-audio');
  const dest = resolve(__dirname, 'public/phonics-audio');
  return {
    name: 'yz-sync-phonics-audio',
    buildStart() {
      if (existsSync(src)) cpSync(src, dest, { recursive: true });
    },
  };
}

/**
 * 同步「模式星云」移动端白名单 7 模式所需的 7 张真实天体贴图。
 * 唯一清单在 packages/ui/src/utils/workforce-modes.data.json，与组件共享，避免双源漂移；
 * 只拷 7 张而不是全部 22 张，避免 APK 体积膨胀。
 */
function nebulaTexturesSync(): Plugin {
  const src = resolve(__dirname, '../web/public/textures/extra');
  const dest = resolve(__dirname, 'public/textures/extra');
  const data = JSON.parse(
    require('fs').readFileSync(resolve(__dirname, '../../packages/ui/src/utils/workforce-modes.data.json'), 'utf8'),
  ) as { mobileModeKeys: string[]; modes: Record<string, { texture: string }> };
  return {
    name: 'yz-sync-nebula-textures',
    buildStart() {
      if (!existsSync(src)) return;
      mkdirSync(dest, { recursive: true });
      for (const key of data.mobileModeKeys) {
        const tex = data.modes[key]?.texture;
        if (!tex) continue;
        const from = resolve(src, `${tex}.jpg`);
        if (existsSync(from)) copyFileSync(from, resolve(dest, `${tex}.jpg`));
      }
    },
  };
}

/**
 * Android 正式包没有桌面桌宠能力。
 * 在模块解析层替换 pet-assets，让所有 spritesheet / VRM 的静态引用根本不进入 Rollup。
 */
function mobilePetAssetStub(): Plugin {
  const stub = resolve(__dirname, '../../packages/ui/src/components/pet/pet-assets.mobile.ts');
  return {
    name: 'yz-mobile-pet-asset-stub',
    enforce: 'pre',
    resolveId(source) {
      const cleanSource = String(source).split('?')[0].replace(/\\/g, '/');
      return /(?:^|\/)pet-assets(?:\.ts)?$/.test(cleanSource) ? stub : null;
    },
  };
}

/**
 * 所有移动端 Vite 入口统一走物理裁剪的 build-modes。
 *
 * 之前只有 build-android-slim 临时改写磁盘生成表；workflow 的预构建 / iOS
 * `vite build` 仍是全量模式，导致包体膨胀并在 CI OOM。这里在模块解析层直接
 * 返回按 profile 生成的虚拟模块，任何入口都不会绕过。
 */
function mobileProfilePrune(): Plugin {
  // 生成表带 TypeScript 类型标注；用带 .ts 后缀的虚拟绝对路径交给 Vite 转译。
  // \0 前缀模块不会被 Vite 的 esbuild 插件按扩展名处理，因此不要加 NUL。
  // 路径必须与真实生成表同目录，生成源码里的 ../views/* 相对 import 才能解析。
  const resolvedId = resolve(__dirname, '../../packages/ui/src/generated/.yz-mobile-build-modes.ts');
  const generatedBase = resolve(__dirname, '../../packages/ui/src/generated/build-modes')
    .replace(/\\/g, '/')
    .replace(/\.(?:ts|mjs|js)$/, '');

  return {
    name: 'yz-mobile-profile-prune',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      const cleanImporter = importer.split('?')[0];
      const cleanSource = source.split('?')[0];
      const target = resolve(dirname(cleanImporter), cleanSource)
        .replace(/\\/g, '/')
        .replace(/\.(?:ts|mjs|js)$/, '');
      return target === generatedBase ? resolvedId : null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      return resolveMobileFrontendPlan().source;
    },
  };
}

/**
 * 移动端物理移除桌面专属能力模块。
 *
 * 这些文件虽然被通用路由/设置页引用，但手机无桌面输入、webview/扩展和 scrcpy
 * 能力。解析层直接换成一个空组件/最小 store，Rollup 不会继续遍历原实现及其依赖。
 */
function mobileDesktopCapabilityStub(): Plugin {
  const componentStub = resolve(__dirname, '../../packages/ui/src/components/mobile/DesktopCapabilityStub.vue');
  const computerUseStoreStub = resolve(__dirname, '../../packages/ui/src/stores/computer-use.mobile.ts');
  const blockedComponents = [
    /\/components\/computer-use\/[^/]+\.vue$/,
    /\/components\/BrowserPanel\.vue$/,
    /\/views\/Browser\.vue$/,
    /\/components\/settings\/BrowserExtensionsPanel\.vue$/,
    /\/components\/AndroidMirrorStage\.vue$/,
  ];

  return {
    name: 'yz-mobile-desktop-capability-stub',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      const cleanImporter = importer.split('?')[0];
      const cleanSource = source.split('?')[0];
      const target = resolve(dirname(cleanImporter), cleanSource).replace(/\\/g, '/');
      const targetNoExt = target.replace(/\.(?:ts|mjs|js|vue)$/, '');
      if (targetNoExt.endsWith('/stores/computer-use')) return computerUseStoreStub;
      if (blockedComponents.some((pattern) => pattern.test(target))) return componentStub;
      return null;
    },
  };
}

export default defineConfig({
  plugins: [
    mobileProfilePrune(),
    mobileDesktopCapabilityStub(),
    vue(),
    phonicsAudioSync(),
    nebulaTexturesSync(),
    mobilePetAssetStub(),
  ],
  resolve: {
    extensions: ['.ts', '.mjs', '.js', '.vue', '.json'],
    alias: [
      {
        find: '@yan-zhi/core/tool/frontend',
        replacement: resolve(__dirname, '../../packages/core/src/tool/frontend.mobile.ts'),
      },
      // 根包走浏览器安全入口；深路径（@yan-zhi/core/llm/client 等）继续直达源码。
      { find: /^@yan-zhi\/core$/, replacement: resolve(__dirname, '../../packages/core/src/browser.ts') },
      { find: '@yan-zhi/core', replacement: resolve(__dirname, '../../packages/core/src') },
      { find: '@yan-zhi/ui', replacement: resolve(__dirname, '../../packages/ui/src') },
      { find: '@yan-zhi/shared', replacement: resolve(__dirname, '../../packages/shared/src') },
    ],
  },
  server: {
    port: 5174,
  },
  build: {
    // APK 直接吃 dist 原始体积，无需在 CI 再做一遍 gzip 统计（耗时且占内存）。
    reportCompressedSize: false,
    chunkSizeWarningLimit: 20000,
  },
});
