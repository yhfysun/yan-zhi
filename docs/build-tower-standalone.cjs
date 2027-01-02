/* 生成完全自包含「言智双子大厦」单文件原型（英文文件名，离线可开）：
 * - esbuild 把 three + three-vrm + addons + 场景引擎打成单一 IIFE（共享一份 three，零重复）
 * - 内联压缩后的两个真实二次元 VRM 模型（256px 贴图，约 10MB）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const esbuild = require(path.join(ROOT, 'node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild'));

const entry = path.join(ROOT, 'packages/ui/src/utils/__tower_entry.ts');
fs.writeFileSync(entry, `
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createWorkforceTowerScene } from './workforce-tower-scene';
(window as any).__YZ3D = { THREE, GLTFLoader, SkeletonUtils, VRMLoaderPlugin, VRMUtils, RoomEnvironment, createWorkforceTowerScene };
`);

const bundle = esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  write: false,
  absWorkingDir: ROOT,
  logLevel: 'silent',
}).outputFiles[0].text;
fs.unlinkSync(entry);

const vrmA = fs.readFileSync(path.join(ROOT, 'tmp-fix/sakurada_fumiriya.small.vrm')).toString('base64');
const vrmB = fs.readFileSync(path.join(ROOT, 'tmp-fix/sendagaya_shino.small.vrm')).toString('base64');
const VRM_TAGS = `<script type="application/octet-stream" id="vrm-0">${vrmA}</script>\n<script type="application/octet-stream" id="vrm-1">${vrmB}</script>`;

const tpl = fs.readFileSync(path.join(DOCS, '言智双子大厦-原型-模板.html'), 'utf8');
const out = tpl
  .replace('<script type="importmap">/*__IMPORTMAP__*/</script>', () => VRM_TAGS)
  .replace('<script>/*__SCENE__*/</script>', () => `<script>${bundle}</script>`)
  .replace('/*__BOOT__*/\nwindow.startTower();', () => 'window.startTower();')
  .replace(`    vrmBase: '../apps/web/public/vrm/',`, () => `    vrmBuffers: [decodeB64('vrm-0'), decodeB64('vrm-1')],`)
  .replace('window.startTower = function startTower(){', () => `function decodeB64(id){const s=document.getElementById(id).textContent.trim();const b=atob(s);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u.buffer}\nwindow.startTower = function startTower(){`)
  .replace('  tower = window.YZTower.create(THREE, {', () => '  tower = window.__YZ3D.createWorkforceTowerScene({')
  .replace('    floors: FLOORS, GLTFLoader, SkeletonUtils, VRMLoaderPlugin, VRMUtils, RoomEnvironment,', () => '    floors: FLOORS,');

const target = path.join(DOCS, 'yanzhi-tower-3d-prototype.html');
fs.writeFileSync(target, out, 'utf8');
console.log(`built ${path.basename(target)} (${(Buffer.byteLength(out) / 1024 / 1024).toFixed(2)}MB, bundle ${(bundle.length / 1024).toFixed(0)}KB)`);
