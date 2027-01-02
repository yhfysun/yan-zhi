/* 生成「模式星云干活指挥台」单文件原型：
 * - 内联 three@0.185.1
 * - 22 张真实天体贴图（Solar System Scope CC BY 4.0 + NASA/USGS 卫星图），一一对应 22 个模式
 */
const fs = require('fs');
const path = require('path');
const sharp = require(path.resolve(__dirname, '../node_modules/.pnpm/sharp@0.35.6_@types+node@26.6.12/node_modules/sharp'));

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const BUILD = path.join(ROOT, 'node_modules/.pnpm/three@0.185.1/node_modules/three/build');
const TEXDIR = path.join(ROOT, 'apps/web/public/textures/extra');

(async () => {
  const core = fs.readFileSync(path.join(BUILD, 'three.core.min.js'), 'utf8');
  const mod = fs.readFileSync(path.join(BUILD, 'three.module.min.js'), 'utf8');
  const files = fs.readdirSync(TEXDIR).filter(x => x.endsWith('.jpg')).sort();
  if (files.length !== 22) throw new Error(`expected 22 textures, got ${files.length}`);
  const textures = {};
  for (const f of files) {
    const buf = await sharp(path.join(TEXDIR, f)).resize(512, 256, { fit: 'fill' }).jpeg({ quality: 78 }).toBuffer();
    textures[path.basename(f, '.jpg')] = 'data:image/jpeg;base64,' + buf.toString('base64');
  }
  const tpl = fs.readFileSync(path.join(DOCS, '模式星云干活指挥台-模板.html'), 'utf8');
  // 必须用函数式替换：three 压缩源码含 "$&"，字符串替换会被当成占位符展开破坏代码
  const out = tpl
    .replace('/*__THREE_CORE__*/', () => core)
    .replace('/*__THREE_MODULE__*/', () => mod)
    .replace('/*__TEXTURES__*/', () => JSON.stringify(textures));
  const target = path.join(DOCS, '模式星云干活指挥台-原型-2027-01-01.html');
  fs.writeFileSync(target, out, 'utf8');
  console.log(`built ${path.basename(target)} (${Buffer.byteLength(out)} bytes, ${files.length} unique textures)`);
})().catch(e => { console.error(e); process.exit(1); });
