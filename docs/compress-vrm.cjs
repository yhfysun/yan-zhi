/* 压缩项目自带 VRM 人物贴图（仅用于单文件原型内联，不改动原始模型）。
 * 保留 GLB/VRM 扩展、骨骼与材质，只把 2048/4096 PNG 缩到 512，体积从 34MB 降到 ~3MB。
 */
const fs = require('fs');
const path = require('path');
const sharp = require(path.resolve(__dirname, '../node_modules/.pnpm/sharp@0.35.6_@types+node@26.6.12/node_modules/sharp'));

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'apps/web/public/vrm');
const OUT = path.join(ROOT, 'tmp-fix');

async function compress(file) {
  const buf = fs.readFileSync(path.join(SRC, file));
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not GLB: ' + file);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;
  const bin = Buffer.from(buf.subarray(binStart));

  const replacements = new Map();
  for (const img of json.images || []) {
    if (img.bufferView === undefined) continue;
    const bv = json.bufferViews[img.bufferView];
    const start = bv.byteOffset || 0;
    const raw = bin.subarray(start, start + bv.byteLength);
    try {
      const small = await sharp(raw).resize(256, 256, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
      if (small.length < raw.length) replacements.set(img.bufferView, small);
    } catch { /* 保留原图 */ }
  }

  // 重建 BIN，4 字节对齐
  const parts = [];
  let offset = 0;
  const viewOrder = Object.keys(json.bufferViews).map(Number).sort((a, b) => a - b);
  const newViews = [];
  for (const idx of viewOrder) {
    const bv = json.bufferViews[idx];
    const data = replacements.has(idx) ? replacements.get(idx) : bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; }
    parts.push(data);
    newViews.push({ ...bv, byteOffset: offset, byteLength: data.length });
    offset += data.length;
  }
  const newBin = Buffer.concat(parts);
  json.bufferViews = newViews;
  json.buffers[0].byteLength = newBin.length;

  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const binPad = (4 - (newBin.length % 4)) % 4;
  const total = 12 + 8 + jsonBuf.length + jsonPad + 8 + newBin.length + binPad;
  const out = Buffer.alloc(total);
  out.write('glTF', 0, 'ascii');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBuf.length + jsonPad, 12);
  out.write('JSON', 16, 'ascii');
  jsonBuf.copy(out, 20);
  out.fill(0x20, 20 + jsonBuf.length, 20 + jsonBuf.length + jsonPad); // GLB JSON chunk 必须用空格填充
  const binChunkStart = 20 + jsonBuf.length + jsonPad;
  out.writeUInt32LE(newBin.length + binPad, binChunkStart);
  out.write('BIN\0', binChunkStart + 4, 'ascii');
  newBin.copy(out, binChunkStart + 8);
  const target = path.join(OUT, file.replace('.vrm', '.small.vrm'));
  fs.writeFileSync(target, out);
  console.log(`${file}: ${(buf.length / 1024 / 1024).toFixed(2)}MB -> ${(out.length / 1024 / 1024).toFixed(2)}MB (${replacements.size} textures)`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['sakurada_fumiriya.vrm', 'sendagaya_shino.vrm']) await compress(f);
})().catch((e) => { console.error(e); process.exit(1); });
