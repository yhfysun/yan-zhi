import * as THREE from 'three';

export type DramaSurfaceTextureKind =
  | 'wood'
  | 'fabric'
  | 'concrete'
  | 'metal'
  | 'paper'
  | 'screen'
  | 'asphalt'
  | 'ceramic'
  | 'book-cover'
  | 'tile'
  | 'plaster'
  | 'neon'
  | 'art'
  | 'leather'
  | 'brick'
  | 'leaves';

/** 画布物理分辨率；绘制函数统一在 256 坐标空间内作画，再放大输出以保持清晰度。 */
const TEXTURE_SIZE = 512;
const DRAW_SPACE = 256;

function colorOf(value: number): string {
  return `#${Math.max(0, Math.min(0xFFFFFF, value)).toString(16).padStart(6, '0')}`;
}

function seeded(seedText: string): () => number {
  let seed = 2166136261;
  for (let index = 0; index < seedText.length; index += 1) {
    seed ^= seedText.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  return () => {
    seed += 0x6D2B79F5;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function addNoise(
  context: CanvasRenderingContext2D,
  random: () => number,
  count: number,
  alpha: number,
  size = 2,
): void {
  for (let index = 0; index < count; index += 1) {
    const tone = Math.round(80 + random() * 150);
    context.fillStyle = `rgb(${tone} ${tone} ${tone} / ${alpha})`;
    context.fillRect(
      random() * 256,
      random() * 256,
      Math.max(1, random() * size),
      Math.max(1, random() * size),
    );
  }
}

function drawWood(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  for (let line = 0; line < 70; line += 1) {
    const y = random() * 256;
    const width = 0.4 + random() * 1.6;
    context.beginPath();
    for (let x = 0; x <= 256; x += 5) {
      const wave = Math.sin(x * 0.05 + line) * (2 + random() * 3);
      if (x === 0) context.moveTo(x, y + wave);
      else context.lineTo(x, y + wave);
    }
    context.strokeStyle = random() > 0.45
      ? `rgb(255 229 190 / ${0.06 + random() * 0.13})`
      : `rgb(31 16 8 / ${0.09 + random() * 0.18})`;
    context.lineWidth = width + 0.35;
    context.stroke();
  }
  for (let knot = 0; knot < 7; knot += 1) {
    const x = 20 + random() * 216;
    const y = 20 + random() * 216;
    context.beginPath();
    context.ellipse(x, y, 4 + random() * 9, 1.5 + random() * 3, random() * Math.PI, 0, Math.PI * 2);
    context.strokeStyle = 'rgb(35 18 9 / 0.14)';
    context.lineWidth = 1;
    context.stroke();
  }
}

function drawFabric(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  for (let index = 0; index < 1800; index += 1) {
    const x = random() * 256;
    const y = random() * 256;
    context.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 0.045)' : 'rgb(0 0 0 / 0.05)';
    context.fillRect(x, y, 1, random() > 0.5 ? 3 : 1);
  }
  for (let line = 0; line < 256; line += 4) {
    context.fillStyle = 'rgb(255 255 255 / 0.025)';
    context.fillRect(0, line, 256, 1);
    context.fillRect(line, 0, 1, 256);
  }
}

function drawConcrete(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  addNoise(context, random, 1800, 0.045, 3);
  for (let blotch = 0; blotch < 24; blotch += 1) {
    const gradient = context.createRadialGradient(
      random() * 256,
      random() * 256,
      0,
      random() * 256,
      random() * 256,
      15 + random() * 40,
    );
    gradient.addColorStop(0, 'rgb(0 0 0 / 0.07)');
    gradient.addColorStop(1, 'rgb(255 255 255 / 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
}

function drawMetal(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  const gradient = context.createLinearGradient(0, 0, 256, 256);
  gradient.addColorStop(0, colorOf(color + 0x080808));
  gradient.addColorStop(0.45, colorOf(color));
  gradient.addColorStop(0.55, colorOf(color + 0x101010));
  gradient.addColorStop(1, colorOf(color - 0x080808));
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  for (let line = 0; line < 200; line += 1) {
    context.fillStyle = random() > 0.5 ? 'rgb(255 255 255 / 0.035)' : 'rgb(0 0 0 / 0.035)';
    context.fillRect(0, random() * 256, 256, 0.5 + random());
  }
}

function drawPaper(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  addNoise(context, random, 1400, 0.018, 1.5);
  for (let fiber = 0; fiber < 160; fiber += 1) {
    const x = random() * 256;
    const y = random() * 256;
    context.fillStyle = 'rgb(92 76 54 / 0.05)';
    context.fillRect(x, y, 2 + random() * 7, 0.5);
  }
}

function drawScreen(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  const gradient = context.createLinearGradient(0, 0, 256, 256);
  gradient.addColorStop(0, colorOf(color));
  gradient.addColorStop(1, '#071119');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  context.fillStyle = 'rgb(96 164 204 / 0.18)';
  context.fillRect(18, 20, 220, 18);
  context.fillStyle = 'rgb(230 240 248 / 0.11)';
  for (let row = 0; row < 6; row += 1) {
    context.fillRect(20, 58 + row * 22, 70 + random() * 130, 6);
  }
  context.fillStyle = 'rgb(255 255 255 / 0.035)';
  for (let line = 0; line < 256; line += 3) context.fillRect(0, line, 256, 1);
}

function drawAsphalt(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  for (let stone = 0; stone < 2600; stone += 1) {
    const tone = Math.round(30 + random() * 65);
    context.fillStyle = `rgb(${tone} ${tone + 2} ${tone + 4} / ${0.18 + random() * 0.28})`;
    const size = 0.5 + random() * 2.5;
    context.fillRect(random() * 256, random() * 256, size, size);
  }
  for (let line = 0; line < 30; line += 1) {
    context.strokeStyle = 'rgb(7 9 11 / 0.12)';
    context.beginPath();
    context.moveTo(random() * 256, random() * 256);
    context.lineTo(random() * 256, random() * 256);
    context.stroke();
  }
}

function drawCeramic(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  addNoise(context, random, 520, 0.014, 1.2);
  context.fillStyle = 'rgb(35 88 122 / 0.78)';
  context.fillRect(0, 28, 256, 5);
  context.fillRect(0, 40, 256, 2);
  context.fillRect(0, 214, 256, 5);
  context.fillRect(0, 207, 256, 2);
  context.strokeStyle = 'rgb(42 103 139 / 0.76)';
  context.lineWidth = 2.2;
  context.beginPath();
  context.moveTo(100, 185);
  context.bezierCurveTo(112, 158, 126, 140, 148, 118);
  context.stroke();
  context.lineWidth = 1.8;
  for (const [x, y, rotation] of [
    [112, 154, -0.72],
    [132, 137, 0.62],
    [145, 121, -0.58],
  ]) {
    context.save();
    context.translate(Number(x), Number(y));
    context.rotate(Number(rotation));
    context.beginPath();
    context.ellipse(0, 0, 11, 4.5, 0, 0, Math.PI * 2);
    context.stroke();
    context.restore();
  }
  context.beginPath();
  context.arc(150, 116, 4.5, 0, Math.PI * 2);
  context.stroke();
  context.strokeStyle = 'rgb(255 255 255 / 0.18)';
  context.lineWidth = 1;
  for (let line = 0; line < 80; line += 1) {
    context.beginPath();
    context.moveTo(0, random() * 256);
    context.lineTo(256, random() * 256);
    context.stroke();
  }
}

function drawBookCover(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  context.strokeStyle = 'rgb(236 218 176 / 0.76)';
  context.lineWidth = 3;
  context.strokeRect(14, 14, 228, 228);
  context.fillStyle = 'rgb(237 221 183 / 0.86)';
  context.fillRect(35, 54, 110 + random() * 45, 10);
  context.fillRect(35, 78, 150 + random() * 35, 6);
  context.fillRect(35, 94, 120 + random() * 60, 6);
  context.globalAlpha = 0.18;
  context.strokeStyle = '#E8D6A4';
  context.lineWidth = 1;
  for (let line = 0; line < 28; line += 1) {
    context.beginPath();
    context.arc(128, 168, 18 + line * 1.2, 0.2, Math.PI * 1.2);
    context.stroke();
  }
  context.globalAlpha = 1;
}

function drawTile(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  context.strokeStyle = 'rgb(20 24 27 / 0.35)';
  context.lineWidth = 3;
  for (let index = 0; index <= 256; index += 64) {
    context.beginPath();
    context.moveTo(index, 0);
    context.lineTo(index, 256);
    context.stroke();
    context.beginPath();
    context.moveTo(0, index);
    context.lineTo(256, index);
    context.stroke();
  }
  addNoise(context, random, 1100, 0.035, 2.2);
  context.fillStyle = 'rgb(255 255 255 / 0.035)';
  for (let line = 0; line < 16; line += 1) {
    context.fillRect(0, line * 16, 256, 1);
  }
}

function drawPlaster(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  // 大块柔和污渍，模拟风雨侵蚀的建筑立面。
  for (let stain = 0; stain < 14; stain += 1) {
    const gradient = context.createRadialGradient(
      random() * 256,
      random() * 256,
      0,
      random() * 256,
      random() * 256,
      25 + random() * 70,
    );
    gradient.addColorStop(0, random() > 0.6 ? 'rgb(70 60 48 / 0.1)' : 'rgb(255 252 244 / 0.08)');
    gradient.addColorStop(1, 'rgb(0 0 0 / 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
  addNoise(context, random, 2200, 0.04, 2.4);
  // 楼层分缝与窗台线，让立面在远处有节奏感。
  for (const y of [8, 128, 248]) {
    context.fillStyle = 'rgb(0 0 0 / 0.12)';
    context.fillRect(0, y, 256, 2);
    context.fillStyle = 'rgb(255 255 255 / 0.09)';
    context.fillRect(0, y + 2, 256, 1);
  }
  for (let crack = 0; crack < 5; crack += 1) {
    context.strokeStyle = 'rgb(40 34 28 / 0.13)';
    context.lineWidth = 0.8;
    context.beginPath();
    const startX = random() * 256;
    let x = startX;
    let y = random() * 60;
    context.moveTo(x, y);
    for (let step = 0; step < 4; step += 1) {
      x += (random() - 0.5) * 18;
      y += 20 + random() * 26;
      context.lineTo(x, y);
    }
    context.stroke();
  }
}

function drawNeon(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  // 深色底板 + 霓虹灯管笔画：粗亮线 + 光晕，供 emissiveMap 让 bloom 拾取发光。
  context.fillStyle = '#07080c';
  context.fillRect(0, 0, 256, 256);
  const tube = colorOf(color);
  context.save();
  context.shadowColor = tube;
  context.shadowBlur = 14;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  // 外框灯管
  context.strokeStyle = tube;
  context.lineWidth = 4;
  context.beginPath();
  context.roundRect(12, 12, 232, 232, 18);
  context.stroke();
  // 抽象文字笔画灯管（纵向招牌感）
  context.lineWidth = 6;
  const glyphs = 3 + Math.floor(random() * 2);
  for (let glyph = 0; glyph < glyphs; glyph += 1) {
    const cx = 70 + glyph * 36 + random() * 8;
    const baseY = 52 + random() * 12;
    context.beginPath();
    context.moveTo(cx, baseY);
    context.lineTo(cx + (random() - 0.5) * 16, baseY + 40);
    context.lineTo(cx - (random() - 0.5) * 14, baseY + 80);
    context.lineTo(cx + (random() - 0.5) * 12, baseY + 118);
    context.stroke();
    if (random() > 0.5) {
      context.beginPath();
      context.arc(cx, baseY + 140, 10, 0, Math.PI * 1.4);
      context.stroke();
    }
  }
  context.restore();
  // 灯管高光芯线
  context.strokeStyle = 'rgb(255 255 255 / 0.55)';
  context.lineWidth = 1.6;
  context.beginPath();
  context.roundRect(14, 14, 228, 228, 17);
  context.stroke();
}

function drawArt(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  // 风景油画：天空色带、远山剪影与前景笔触，供画架道具使用。
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  const sky = context.createLinearGradient(0, 0, 0, 130);
  sky.addColorStop(0, 'rgb(126 168 198 / 0.9)');
  sky.addColorStop(1, 'rgb(236 214 176 / 0.85)');
  context.fillStyle = sky;
  context.fillRect(0, 0, 256, 130);
  context.fillStyle = 'rgb(74 92 74 / 0.85)';
  context.beginPath();
  context.moveTo(0, 128);
  context.lineTo(52, 74 + random() * 18);
  context.lineTo(112, 118);
  context.lineTo(170, 66 + random() * 20);
  context.lineTo(230, 116);
  context.lineTo(256, 92);
  context.lineTo(256, 132);
  context.lineTo(0, 132);
  context.fill();
  context.fillStyle = 'rgb(58 78 56 / 0.9)';
  context.fillRect(0, 126, 256, 130);
  const palette = ['rgb(212 176 122 / 0.75)', 'rgb(150 168 116 / 0.7)', 'rgb(190 122 96 / 0.6)'];
  for (let stroke = 0; stroke < 60; stroke += 1) {
    context.strokeStyle = palette[stroke % palette.length];
    context.lineWidth = 2 + random() * 4;
    context.lineCap = 'round';
    context.beginPath();
    const x = random() * 256;
    const y = 130 + random() * 118;
    context.moveTo(x, y);
    context.lineTo(x + (random() - 0.5) * 34, y + (random() - 0.5) * 10);
    context.stroke();
  }
}

function drawLeather(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  // 皮革：细腻底色 + 不规则荔枝纹颗粒 + 折痕高光，供行李箱/座椅/沙发面使用。
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  for (let cell = 0; cell < 900; cell += 1) {
    const x = random() * 256;
    const y = random() * 256;
    const radius = 1.6 + random() * 3.4;
    context.beginPath();
    context.ellipse(x, y, radius, radius * (0.55 + random() * 0.4), random() * Math.PI, 0, Math.PI * 2);
    context.strokeStyle = random() > 0.5 ? 'rgb(255 240 224 / 0.05)' : 'rgb(24 12 6 / 0.09)';
    context.lineWidth = 0.7 + random() * 0.6;
    context.stroke();
  }
  // 天然皮革的褶皱：几条蜿蜒折痕，暗谷 + 亮脊。
  for (let crease = 0; crease < 7; crease += 1) {
    let x = random() * 256;
    let y = random() * 256;
    let angle = random() * Math.PI * 2;
    for (let step = 0; step < 8; step += 1) {
      context.strokeStyle = 'rgb(20 10 5 / 0.08)';
      context.lineWidth = 1 + random() * 1.4;
      context.beginPath();
      context.moveTo(x, y);
      angle += (random() - 0.5) * 1.1;
      const nextX = x + Math.cos(angle) * (12 + random() * 16);
      const nextY = y + Math.sin(angle) * (12 + random() * 16);
      context.lineTo(nextX, nextY);
      context.stroke();
      context.strokeStyle = 'rgb(255 236 210 / 0.05)';
      context.lineWidth = 0.8;
      context.beginPath();
      context.moveTo(x + 1.2, y + 1.2);
      context.lineTo(nextX + 1.2, nextY + 1.2);
      context.stroke();
      x = nextX;
      y = nextY;
    }
  }
  addNoise(context, random, 500, 0.03, 1.4);
}

function drawBrick(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  // 砖墙：错缝砌筑 + 每块砖随机明暗 + 砂浆缝，供民居/建筑立面使用。
  context.fillStyle = '#6E655C';
  context.fillRect(0, 0, 256, 256);
  const brickHeight = 20;
  const brickWidth = 46;
  const mortar = 3.4;
  for (let row = 0; row < Math.ceil(256 / (brickHeight + mortar)) + 1; row += 1) {
    const y = row * (brickHeight + mortar);
    // 隔行错缝半块砖。
    const offset = row % 2 === 0 ? 0 : -brickWidth / 2;
    for (let column = -1; column < Math.ceil(256 / (brickWidth + mortar)) + 1; column += 1) {
      const x = column * (brickWidth + mortar) + offset;
      const shade = 0.72 + random() * 0.5;
      const base = new THREE.Color(color);
      base.multiplyScalar(shade);
      // 随机偏色让砖块之间有窑变差异。
      base.offsetHSL((random() - 0.5) * 0.02, (random() - 0.5) * 0.1, (random() - 0.5) * 0.05);
      context.fillStyle = colorOf(base.getHex());
      context.fillRect(x, y, brickWidth, brickHeight);
      // 砖面颗粒与轻微磨损。
      context.fillStyle = 'rgb(0 0 0 / 0.06)';
      for (let grain = 0; grain < 14; grain += 1) {
        context.fillRect(x + random() * brickWidth, y + random() * brickHeight, 1.4, 1);
      }
      if (random() > 0.82) {
        // 少量缺角砖。
        context.fillStyle = colorOf(0x6E655C);
        const corner = random() * 5;
        context.fillRect(x, y, corner, corner);
      }
    }
  }
  // 砂浆缝的脏污渐变。
  for (let stain = 0; stain < 10; stain += 1) {
    const gradient = context.createRadialGradient(
      random() * 256,
      random() * 256,
      0,
      random() * 256,
      random() * 256,
      20 + random() * 46,
    );
    gradient.addColorStop(0, 'rgb(28 22 18 / 0.12)');
    gradient.addColorStop(1, 'rgb(0 0 0 / 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
}

function drawLeaves(
  context: CanvasRenderingContext2D,
  random: () => number,
  color: number,
): void {
  // 树叶冠层：叶影斑块 + 叶脉细枝 + 高光斑点，供树冠/灌木/草丛使用。
  context.fillStyle = colorOf(color);
  context.fillRect(0, 0, 256, 256);
  for (let blob = 0; blob < 140; blob += 1) {
    const x = random() * 256;
    const y = random() * 256;
    const radius = 3 + random() * 10;
    context.beginPath();
    context.ellipse(x, y, radius, radius * 0.62, random() * Math.PI, 0, Math.PI * 2);
    context.fillStyle = random() > 0.5
      ? `rgb(12 32 14 / ${0.08 + random() * 0.14})`
      : `rgb(140 196 96 / ${0.05 + random() * 0.1})`;
    context.fill();
  }
  // 单片叶子笔触。
  for (let leaf = 0; leaf < 260; leaf += 1) {
    const x = random() * 256;
    const y = random() * 256;
    const angle = random() * Math.PI * 2;
    const length = 4 + random() * 7;
    context.strokeStyle = random() > 0.4
      ? 'rgb(20 46 20 / 0.16)'
      : 'rgb(178 216 122 / 0.14)';
    context.lineWidth = 1.2;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    context.stroke();
  }
  for (let glint = 0; glint < 60; glint += 1) {
    context.fillStyle = `rgb(226 244 168 / ${0.05 + random() * 0.08})`;
    context.fillRect(random() * 256, random() * 256, 1.4, 1.4);
  }
}

export function createDramaSurfaceTexture(
  kind: DramaSurfaceTextureKind,
  color: number,
  repeatX = 2,
  repeatY = 2,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('程序贴图画布创建失败');
  const random = seeded(`${kind}:${color}:${repeatX}:${repeatY}`);
  // 统一在 256 坐标空间作画，画布按 512 输出，无需改各 draw 函数的坐标。
  context.scale(TEXTURE_SIZE / DRAW_SPACE, TEXTURE_SIZE / DRAW_SPACE);
  if (kind === 'wood') drawWood(context, random, color);
  else if (kind === 'fabric') drawFabric(context, random, color);
  else if (kind === 'concrete') drawConcrete(context, random, color);
  else if (kind === 'metal') drawMetal(context, random, color);
  else if (kind === 'paper') drawPaper(context, random, color);
  else if (kind === 'screen') drawScreen(context, random, color);
  else if (kind === 'asphalt') drawAsphalt(context, random, color);
  else if (kind === 'ceramic') drawCeramic(context, random, color);
  else if (kind === 'book-cover') drawBookCover(context, random, color);
  else if (kind === 'plaster') drawPlaster(context, random, color);
  else if (kind === 'neon') drawNeon(context, random, color);
  else if (kind === 'art') drawArt(context, random, color);
  else if (kind === 'leather') drawLeather(context, random, color);
  else if (kind === 'brick') drawBrick(context, random, color);
  else if (kind === 'leaves') drawLeaves(context, random, color);
  else drawTile(context, random, color);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
