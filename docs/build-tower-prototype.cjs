/* 生成「言智双子大厦」原型：通过 importmap 引用本地 three / three-vrm 源码，
 * VRM 模型从 apps/web/public/vrm/ 加载。需经本地 HTTP 服务预览（VRM 与 ES module 均需同源）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const scene = fs.readFileSync(path.join(DOCS, '言智双子大厦-场景.js'), 'utf8');
const tpl = fs.readFileSync(path.join(DOCS, '言智双子大厦-原型-模板.html'), 'utf8');

const BOOT = `
const THREE = await import('three');
const [{ GLTFLoader }, SkeletonUtils, { VRMLoaderPlugin, VRMUtils }, { RoomEnvironment }] = await Promise.all([
  import('three/addons/loaders/GLTFLoader.js'),
  import('three/addons/utils/SkeletonUtils.js'),
  import('@pixiv/three-vrm'),
  import('three/addons/environments/RoomEnvironment.js'),
]);
window.__YZ3D = { THREE, GLTFLoader, SkeletonUtils, VRMLoaderPlugin, VRMUtils, RoomEnvironment };
window.startTower();
`.trim();

const IMPORTMAP = JSON.stringify({
  imports: {
    three: '../node_modules/.pnpm/three@0.185.1/node_modules/three/build/three.module.js',
    'three/addons/': '../node_modules/.pnpm/three@0.185.1/node_modules/three/examples/jsm/',
    '@pixiv/three-vrm': '../node_modules/.pnpm/@pixiv+three-vrm@3.6.1_three@0.185.1/node_modules/@pixiv/three-vrm/lib/three-vrm.module.js',
  },
});

const out = tpl
  .replace('/*__IMPORTMAP__*/', () => IMPORTMAP)
  .replace('/*__SCENE__*/', () => scene)
  .replace('/*__BOOT__*/\nwindow.startTower();', () => BOOT);
const target = path.join(DOCS, '言智双子大厦-3D原型-2027-01-02.html');
fs.writeFileSync(target, out, 'utf8');
console.log(`built ${path.basename(target)} (${Buffer.byteLength(out)} bytes)`);
