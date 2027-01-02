/* 生成「太阳系干活指挥台」单文件原型：
 * - 内联 three@0.185.1
 * - 复用 apps/web/public/textures/*.jpg 原始贴图（sharp 压缩至 1024x512 后内联为 data URI）
 */
const fs = require('fs');
const path = require('path');
const sharp = require(path.resolve(__dirname, '../node_modules/.pnpm/sharp@0.35.6_@types+node@26.6.12/node_modules/sharp'));

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const BUILD = path.join(ROOT, 'node_modules/.pnpm/three@0.185.1/node_modules/three/build');
const TEXDIR = path.join(ROOT, 'apps/web/public/textures');

(async () => {
  const core = fs.readFileSync(path.join(BUILD, 'three.core.min.js'), 'utf8');
  const mod = fs.readFileSync(path.join(BUILD, 'three.module.min.js'), 'utf8');
  const textures = {};
  for (const f of fs.readdirSync(TEXDIR).filter(x => x.endsWith('.jpg')).sort()) {
    const buf = await sharp(path.join(TEXDIR, f)).resize(1024, 512, { fit: 'fill' }).jpeg({ quality: 76 }).toBuffer();
    textures[path.basename(f, '.jpg')] = 'data:image/jpeg;base64,' + buf.toString('base64');
  }
  const tpl = fs.readFileSync(path.join(DOCS, '太阳系干活指挥台-模板.html'), 'utf8');
  for (const [name, src] of [['three.core', core], ['three.module', mod], ['textures', JSON.stringify(textures)]]) {
    if (src.toLowerCase().includes('</script')) throw new Error('script tag in ' + name);
  }
  // 必须用函数式替换：three 压缩源码含 "$&"，字符串替换会被当成占位符展开破坏代码
  const out = tpl
    .replace('/*__THREE_CORE__*/', () => core)
    .replace('/*__THREE_MODULE__*/', () => mod)
    .replace('/*__TEXTURES__*/', () => JSON.stringify(textures));
  const target = path.join(DOCS, '太阳系干活指挥台-原型-2027-01-01.html');
  fs.writeFileSync(target, out, 'utf8');
  console.log(`built ${path.basename(target)} (${Buffer.byteLength(out)} bytes, ${Object.keys(textures).length} textures)`);
})().catch(e => { console.error(e); process.exit(1); });
