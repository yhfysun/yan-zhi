// 3D 弹幕玩法模板（game-studio · 直播互动 · three.js）
//
// 与 danmaku-templates.ts 的 2D 版并存：这一版用 **vendored three.js** 做真实 3D 渲染
// （地形 / 水面 / 战船 / 粒子火焰 / 动态光照），工程仍然自包含可导出。
//
// 为什么 vendored 而不是 CDN：游戏工程跑在隔离沙箱里，CSP 禁止外链，
// 也不能依赖宿主页面的 three（那是宿主的东西，游戏 iframe 拿不到）。
// 所以 three.module.min.js 作为工程文件随模板一起复制。
//
// 弹幕桥与仿真钩子的契约与 2D 版完全一致，互不影响。

export interface ThreePlaySpec {
  slug: string;
  key: string;
  title: string;
  description: string;
  sideA: string;
  sideB: string;
  colorA: string;
  colorB: string;
  gate: number;
  startAt: number;
}

/** 贴图资产：路径 → 工程内相对路径（内容由安装脚本读文件填入） */
export const TEXTURE_FILES = {
  gorgeBg: 'assets/chibi-gorge-night-bg.png',
  louchuan: 'assets/chibi-louchuan-ship.png',
  soldier: 'assets/chibi-soldier-infantry.png',
} as const;

export interface TextureContents {
  gorgeBg: string;   // base64 data URL
  louchuan: string;
  soldier: string;
}

export const THREE_PLAY_SPECS: ThreePlaySpec[] = [
  {
    slug: 'danmaku-chibi-3d',
    key: 'chibi3d',
    title: '赤壁 · 借东风（3D）',
    description: '真实 3D 长江战场：三峡山峦、江面反射、连环战船、两岸列阵与漫天火雨。弹幕发「东风」助火攻，改写度到 60% 逆转赤壁。',
    sideA: '东吴（改写方）',
    sideB: '曹军（守常方）',
    colorA: '#ff7a45',
    colorB: '#4a90d9',
    gate: 60,
    startAt: 0,
  },
];

/** 生成 3D 玩法工程文件（含 vendored three.js + 贴图） */
export function buildThreePlayFiles(
  spec: ThreePlaySpec,
  threeSource: string,
  threeCoreSource = '',
  textures: Array<{ path: string; content: Buffer }> = [],
): Array<{ path: string; content: string | Buffer }> {
  const files: Array<{ path: string; content: string | Buffer }> = [
    { path: 'index.html', content: html(spec) },
    { path: 'vendor/three.module.min.js', content: threeSource },
  ];
  // three 0.18x 把核心拆成 three.core.min.js，module 版内部会相对 import 它 —— 两个都要放进工程，
  // 少一个就是运行期 404（浏览器报「Failed to load resource」且 __yzDanmakuHandler 永不注册）。
  if (threeCoreSource) files.push({ path: 'vendor/three.core.min.js', content: threeCoreSource });
  // 真实贴图（背景板 / 楼船 / 士兵）：按工程内相对路径随模板复制，导出后仍可用
  for (const t of textures) files.push({ path: t.path, content: t.content });
  files.push({ path: 'src/main.js', content: mainJs(spec) });
  files.push({ path: 'README.md', content: readme(spec) });
  return files;
}

function html(spec: ThreePlaySpec): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
  <title>${spec.title}</title>
  <link rel="icon" href="data:," />
  <style>
    html, body { margin: 0; padding: 0; height: 100%; background: #05070c; overflow: hidden; }
    #game { display: block; width: 100vw; height: 100vh; touch-action: none; }
    #hud {
      position: fixed; left: 0; right: 0; bottom: 0; padding: 0 0 18px;
      font-family: -apple-system, "PingFang SC", sans-serif;
      color: #f4ece0; text-align: center; pointer-events: none;
      background: linear-gradient(to top, rgba(4,6,11,.92) 0%, rgba(4,6,11,.55) 45%, transparent 100%);
    }
    #val { font-size: 40px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
    #bar { position: relative; width: 76%; height: 7px; margin: 10px auto 8px; border-radius: 4px; background: rgba(255,255,255,.12); overflow: hidden; }
    #fill { position: absolute; inset: 0 auto 0 0; width: 0%; background: ${spec.colorA}; transition: width .18s ease; }
    #gate { position: absolute; top: -3px; bottom: -3px; width: 2px; background: rgba(255,255,255,.65); left: ${spec.gate}%; }
    #meta { font-size: 12px; opacity: .72; letter-spacing: .02em; }
    #event {
      position: fixed; left: 0; right: 0; top: 8%; text-align: center;
      font-family: -apple-system, "PingFang SC", sans-serif;
      color: rgba(255,214,150,.95); font-size: 15px; font-weight: 600; letter-spacing: .06em;
      text-shadow: 0 2px 12px rgba(0,0,0,.8); pointer-events: none;
    }
    #floats { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
    .fl { position: absolute; font-family: -apple-system, "PingFang SC", sans-serif; font-size: 13px; font-weight: 600;
      white-space: nowrap; text-shadow: 0 1px 4px rgba(0,0,0,.9); animation: rise 2.2s ease-out forwards; }
    @keyframes rise { from { opacity: 0; transform: translateY(6px); } 15% { opacity: 1; } to { opacity: 0; transform: translateY(-26px); } }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <div id="event"></div>
  <div id="floats"></div>
  <div id="hud">
    <div id="val">0%</div>
    <div id="bar"><div id="fill"></div><div id="gate"></div></div>
    <div id="meta">东吴 0 · 曹军 0</div>
  </div>
  <script type="module" src="./src/main.js"></script>
</body>
</html>
`;
}

function readme(spec: ThreePlaySpec): string {
  return `# ${spec.title}

言智游戏工作室 · **3D 弹幕玩法模板**（three.js 渲染）。

## 技术要点

- 真实 3D：vendored \`vendor/three.module.min.js\`（随工程复制，自包含，导出后可直接打开）
- 地形：长江两岸山峦（多层噪声高度场）
- 水面：自定义着色器，带菲涅尔反射与火光辉映
- 战船：程序化船体 + 桅杆 + 帆，曹军为连环船
- 粒子：火雨、火星、水面倒影

## 弹幕驱动

\`\`\`js
window.__yzDanmakuHandler = (ev) => { /* { kind, user, text, giftId?, value?, at } */ }
\`\`\`

发「东风」或「火」推进改写度；礼物点燃火雨。改写度 ≥ ${spec.gate}% 判定为改写成功。

## 改造成你自己的 3D 游戏

- 配色与阵营：\`src/main.js\` 的 \`SIDES\`
- 地形高度：\`buildTerrain()\` 里的噪声参数
- 船数/阵型：\`buildFleet()\`
- 粒子密度：\`MAX_SPARKS\`
`;
}

function mainJs(spec: ThreePlaySpec): string {
  return `// ${spec.title} — three.js 3D 弹幕战场
import * as THREE from '../vendor/three.module.min.js';

const SIDES = {
  a: { name: ${JSON.stringify(spec.sideA)}, color: ${JSON.stringify(spec.colorA)} },
  b: { name: ${JSON.stringify(spec.sideB)}, color: ${JSON.stringify(spec.colorB)} },
};
const GATE = ${spec.gate};
const START_AT = ${spec.startAt};
const JUDGE_AT = 40000;
const MAX_SPARKS = 320;

// ===== 状态 =====
const state = {
  startedAt: 0, rewrite: START_AT, votes: { a: 0, b: 0 },
  resolved: false, outcome: null, elapsed: 0, frames: 0,
  fireLevel: 0, eventIdx: 0,
};

// ===== 渲染器 / 场景 / 相机 =====
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// ★ ACES 会压暗中间调，1.15 的曝光让深色木船亮不起来 → 拍出来是黑剪影。提到 1.9。
renderer.toneMappingExposure = 1.9;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x120a14, 0.012);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);
// 机位：斜 3/4 视角。★ 关键教训——船的长轴沿 Z，相机若正对 Z 轴看，
// 看到的就是船首尖点（船会"消失"成一根竖条）。必须偏到侧面，才能看到船长。
camera.position.set(26, 13, 30);
camera.lookAt(-2, 3, -6);

// ===== 贴图（真实素材：AI 生成的赤壁题材资产） =====
const texLoader = new THREE.TextureLoader();
// 贴图 URL 从当前页面（/p/<projectId>/）解析，而不是从 src/main.js 解析 ——
// '../assets/x.png' 相对 src/ 会算成 /p/assets/x.png，丢掉 projectId 段直接 404
const ASSET_BASE = new URL('./assets/', document.baseURI).href;
const TEX = {
  gorge: texLoader.load(ASSET_BASE + 'chibi-gorge-night-bg.png'),
  // 带 alpha 的 webp（生成器原图是 RGB 无透明通道，已离线抠图）
  ship: texLoader.load(ASSET_BASE + 'chibi-louchuan-ship.webp'),
  soldier: texLoader.load(ASSET_BASE + 'chibi-soldier-infantry.webp'),
};
TEX.gorge.colorSpace = THREE.SRGBColorSpace;
TEX.ship.colorSpace = THREE.SRGBColorSpace;
TEX.soldier.colorSpace = THREE.SRGBColorSpace;

// 远景背景：用一块大平面竖在场景后方（不用球壳）。
// ★ 球壳的内表面 UV 会在赤道处横向拉伸、两极压缩，全景图贴上去就裂成横条 ——
//   平面背景板简单可控，配合雾效与岸滩就有纵深了。
{
  const W_BG = 420;
  const H_BG = 240;
  const bgGeo = new THREE.PlaneGeometry(W_BG, H_BG);
  const bgMat = new THREE.MeshBasicMaterial({ map: TEX.gorge, fog: false, depthWrite: false });
  const bg = new THREE.Mesh(bgGeo, bgMat);
  bg.position.set(0, H_BG * 0.32, -170);
  scene.add(bg);
  // 侧面两块（左右各一），避免转头看到空场
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(bgGeo, bgMat);
    side.position.set(sx * 170, H_BG * 0.32, -40);
    side.rotation.y = sx * Math.PI * 0.42;
    scene.add(side);
  }
}

// ===== 程序化木纹（canvas 生成，不占体积、可平铺） =====
/**
 * 木板纹理：底色 + 竖向板缝 + 横向木纹条 + 噪点。
 * 直接给几何体 UV 贴上去，船体就不是纯色塑料块了。
 */
function makeWoodTexture(baseColor, darkColor, plankCount) {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const c = cv.getContext('2d');
  c.fillStyle = baseColor;
  c.fillRect(0, 0, S, S);

  // 木纹条：水平方向的不规则深色线
  for (let i = 0; i < 90; i++) {
    const y = Math.random() * S;
    c.strokeStyle = darkColor;
    c.globalAlpha = 0.05 + Math.random() * 0.12;
    c.lineWidth = 0.6 + Math.random() * 1.6;
    c.beginPath();
    c.moveTo(0, y);
    for (let x = 0; x <= S; x += 24) {
      c.lineTo(x, y + Math.sin(x * 0.02 + i) * 3 + (Math.random() - 0.5) * 2);
    }
    c.stroke();
  }
  // 板缝：竖向分隔
  c.globalAlpha = 0.55;
  c.strokeStyle = darkColor;
  for (let i = 0; i <= plankCount; i++) {
    const x = (i / plankCount) * S;
    c.lineWidth = 2.2;
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x, S); c.stroke();
  }
  // 木节
  c.globalAlpha = 0.20;
  for (let i = 0; i < 10; i++) {
    const kx = Math.random() * S;
    const ky = Math.random() * S;
    for (let r = 2; r < 12; r += 3) {
      c.beginPath();
      c.ellipse(kx, ky, r * 1.8, r, Math.random() * 3, 0, 6.28);
      c.strokeStyle = darkColor;
      c.lineWidth = 1;
      c.stroke();
    }
  }
  c.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const woodTex = makeWoodTexture('#a07a52', '#4a3520', 8);
woodTex.repeat.set(3, 2);
const deckTex = makeWoodTexture('#8a6a48', '#3a2a18', 14);
deckTex.repeat.set(4, 4);

// ===== 光照 =====
// ★ 战场是夜景，但相机正面必须有主光：只靠环境光 + 侧逆光，任何材质都会拍成黑块。
const ambient = new THREE.AmbientLight(0x6a6488, 2.6);
scene.add(ambient);

// 正面主光（相机后方打向场景）：这是让船体、楼阁、士兵有明暗层次的关键光
const key = new THREE.DirectionalLight(0xcfd8f0, 2.4);
key.position.set(10, 34, 60);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = -60;
key.shadow.camera.right = 60;
key.shadow.camera.top = 60;
key.shadow.camera.bottom = -60;
scene.add(key);

// 侧逆光：勾出船与士兵的轮廓
const rim = new THREE.DirectionalLight(0xffb070, 1.6);
rim.position.set(30, 20, -40);
scene.add(rim);

// 火光（强度随改写度）
const fireLight = new THREE.PointLight(0xff6a20, 0, 90, 1.6);
fireLight.position.set(6, 10, -4);
scene.add(fireLight);

// ===== 地形：两岸山峦 =====
function noise(x, z) {
  return Math.sin(x * 0.09) * Math.cos(z * 0.11) * 0.5
    + Math.sin(x * 0.021 + 1.7) * Math.cos(z * 0.017 + 0.6) * 1.0
    + Math.sin(x * 0.005) * 0.8;
}

function buildTerrain() {
  const geo = new THREE.PlaneGeometry(260, 260, 96, 96);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // 中间是江道：|z| < 26 压平为河床，两侧隆起为山
    const bank = Math.max(0, Math.abs(z) - 26);
    const h = bank > 0 ? (bank * 0.16 + Math.max(0, noise(x, z)) * bank * 0.55) : -2.2;
    pos.setY(i, h);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x2a2028, roughness: 0.94, metalness: 0.02, flatShading: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}
// 地形：已用真实三峡背景板做远景，程序化山体反而会挡住背景板（拍出来是一堵黑墙）。
// 这里只保留贴水面的低矮岸滩，深度交给背景板与雾。
{
  // 只造两岸岸滩（宽度有限），中间江道完全空出来给水面 ——
  // 上一版用 260×260 整块地台，把整片江盖成黑布，水面根本看不到。
  const BANK_NEAR = 26;  // 江道半宽（放宽到 26，让江面成为主视觉，岸滩不再占掉半个屏幕）
  const BANK_FAR = 110;  // 岸滩向外延伸
  for (const sign of [-1, 1]) {
    const bankGeo = new THREE.PlaneGeometry(260, BANK_FAR - BANK_NEAR, 32, 8);
    bankGeo.rotateX(-Math.PI / 2);
    const pos = bankGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); // 局部坐标，靠江侧为负/正取决于翻转
      const rise = Math.min(2.6, Math.abs(z) * 0.12);
      pos.setY(i, rise);
    }
    bankGeo.computeVertexNormals();
    const bank = new THREE.Mesh(bankGeo, new THREE.MeshStandardMaterial({
      color: 0x2e2620, roughness: 0.96, metalness: 0.02,
    }));
    bank.receiveShadow = true;
    // 把岸滩推到江道两侧
    bank.position.set(0, 0, sign * (BANK_NEAR + (BANK_FAR - BANK_NEAR) / 2));
    scene.add(bank);
  }
}

// ===== 水面（自定义着色器：菲涅尔 + 火光映色 + 波纹） =====
const waterUniforms = {
  uTime: { value: 0 },
  uFire: { value: 0 },
  // ★ 之前 uDeep 太黑（0x061019），在 ACES 下渲染出来是纯黑，整个江面读成了泥地。
  //   提亮到可见的青蓝，再靠波峰高光拉出水面质感。
  uDeep: { value: new THREE.Color(0x16324a) },
  uCrest: { value: new THREE.Color(0x4a7fa8) },
  uFireCol: { value: new THREE.Color(0xff8a3a) },
};
// 江面：宽度盖住江道（±26）并略向外溢
const waterGeo = new THREE.PlaneGeometry(260, 60, 128, 32);
waterGeo.rotateX(-Math.PI / 2);
const waterMat = new THREE.ShaderMaterial({
  uniforms: waterUniforms,
  transparent: true,
  vertexShader: \`
    uniform float uTime;
    varying vec2 vUv;
    varying vec3 vPos;
    varying float vWave;
    void main() {
      vUv = uv;
      vec3 p = position;
      float w = sin(p.x * 0.16 + uTime * 1.1) * 0.35
              + sin(p.z * 0.22 - uTime * 0.8) * 0.22
              + sin((p.x + p.z) * 0.09 + uTime * 0.6) * 0.30;
      p.y += w;
      vWave = w;
      vPos = p;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  \`,
  fragmentShader: \`
    uniform float uTime;
    uniform float uFire;
    uniform vec3 uDeep;
    uniform vec3 uCrest;
    uniform vec3 uFireCol;
    varying vec2 vUv;
    varying vec3 vPos;
    varying float vWave;
    void main() {
      float crest = smoothstep(-0.1, 0.55, vWave);
      vec3 col = mix(uDeep, uCrest, crest * 0.65);
      // 火光在近岸与中轴的映照
      float distC = abs(vPos.z) / 30.0;
      float glow = (1.0 - clamp(distC, 0.0, 1.0)) * uFire;
      col += uFireCol * glow * 0.55;
      // 波峰高光
      col += vec3(0.35, 0.55, 0.8) * pow(crest, 3.0) * 0.24;
      // 远处压暗，增强纵深（原来压到 0.55 太狠，远处整片发黑）
      float depth = smoothstep(0.0, 1.0, vUv.y);
      col *= mix(0.78, 1.0, depth);
      gl_FragColor = vec4(col, 0.96);
    }
  \`,
});
const water = new THREE.Mesh(waterGeo, waterMat);
water.position.y = -1.0;
scene.add(water);

// ===== 战船（真几何体：Lathe 船体 + Extrude 楼阁 + 圆柱桅杆 + 曲面帆） =====
/**
 * 为什么不用 Sprite：Sprite 永远正对相机，本质是「贴在 3D 里的平面图」，
 * 视角一转就露馅。真正 3D 必须是有体积的 Mesh —— 随视角产生透视、明暗、投影。
 *
 * 造型思路（楼船）：
 *   - 船体：LatheGeometry 用一条从船首到船尾的剖面线旋转 → 得到两头翘起的弧面船身；
 *   - 甲板楼阁：两层 ExtrudeShape 的方形楼台，带飞檐；
 *   - 桅杆：CylinderGeometry；帆：PlaneGeometry 弯成微弧（手动位移顶点）。
 */
function buildShip(color, scale, linked) {
  const g = new THREE.Group();

  // ── 船体：手工构建顶点网格（不用 Extrude）──
  // Extrude 在这种「扁长轮廓 + 大挤出深度」下生成的 UV 与法线都不可控，
  // 反复出现「渲染成圆盘」的问题。这里直接按剖面线扫掠出船体：
  //   沿船长取若干站位，每个站位给出「半宽 + 船底高 + 舷高」，连成侧面 + 甲板面。
  const LEN = 14;        // 船长
  const MAX_HALF = 1.85; // 最大半宽（船中）
  const FREEBOARD = 2.6; // 舷高（水面到甲板）
  const DRAFT = 1.4;     // 吃水（水面到船底）
  const STATIONS = 24;   // 沿船长的分段数

  // 站位 t∈[-1,1] 上的船形包络：两头收窄、中段最宽
  function halfWidthAt(t) {
    const a = Math.abs(t);
    // 前后 12% 处急剧收尖（船首船尾）
    const taper = a > 0.86 ? Math.max(0.06, (1 - a) / 0.14) : 1;
    // 中段略胖
    return MAX_HALF * taper * (0.72 + 0.28 * Math.cos(t * Math.PI * 0.5));
  }
  // 船底高度（两头翘起）
  function keelAt(t) {
    const a = Math.abs(t);
    return -DRAFT + Math.pow(a, 3.2) * 0.9;
  }
  // 舷顶高度（船首船尾更高，形成楼船的翘头）
  function gunwaleAt(t) {
    const a = Math.abs(t);
    return FREEBOARD + Math.pow(a, 4) * 1.5;
  }

  function buildHullGeometry() {
    const pos = [];
    const uv = [];
    const idx = [];

    // 侧面 + 甲板：每个站位左右各一个「船底点 / 舷顶外侧 / 舷顶内侧」
    // 用 4 条纵向带：左舷外壁、左甲板、右甲板、右舷外壁
    const strips = [];
    for (let s = 0; s <= STATIONS; s++) {
      const t = -1 + (2 * s) / STATIONS;
      const hw = halfWidthAt(t);
      const keel = keelAt(t);
      const rail = gunwaleAt(t);
      strips.push({ z: t * LEN / 2, hw, keel, rail });
    }

    // 左舷外壁（x = -hw，从船底到舷顶）
    for (let s = 0; s < STATIONS; s++) {
      const A = strips[s], B = strips[s + 1];
      const base = pos.length / 3;
      pos.push(-A.hw * 0.15, A.keel, A.z, -A.hw, A.rail * 0.15, A.z, -A.hw, A.rail, A.z);
      uv.push(0, 0, 0.5, 0.5, 1, 1);
      pos.push(-B.hw * 0.15, B.keel, B.z, -B.hw, B.rail * 0.15, B.z, -B.hw, B.rail, B.z);
      uv.push(0, 0, 0.5, 0.5, 1, 1);
      idx.push(base, base + 3, base + 1, base + 1, base + 3, base + 4);
      idx.push(base + 1, base + 4, base + 2, base + 2, base + 4, base + 5);
    }
    // 右舷外壁（镜像）
    for (let s = 0; s < STATIONS; s++) {
      const A = strips[s], B = strips[s + 1];
      const base = pos.length / 3;
      pos.push(A.hw * 0.15, A.keel, A.z, A.hw, A.rail * 0.15, A.z, A.hw, A.rail, A.z);
      uv.push(0, 0, 0.5, 0.5, 1, 1);
      pos.push(B.hw * 0.15, B.keel, B.z, B.hw, B.rail * 0.15, B.z, B.hw, B.rail, B.z);
      uv.push(0, 0, 0.5, 0.5, 1, 1);
      idx.push(base, base + 1, base + 3, base + 1, base + 4, base + 3);
      idx.push(base + 1, base + 2, base + 4, base + 2, base + 5, base + 4);
    }
    // 甲板面（左右舷顶之间）
    for (let s = 0; s < STATIONS; s++) {
      const A = strips[s], B = strips[s + 1];
      const base = pos.length / 3;
      pos.push(-A.hw, A.rail, A.z, A.hw, A.rail, A.z, -B.hw, B.rail, B.z, B.hw, B.rail, B.z);
      uv.push(0, A.z / LEN + 0.5, 1, A.z / LEN + 0.5, 0, B.z / LEN + 0.5, 1, B.z / LEN + 0.5);
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    // 船底封板
    for (let s = 0; s < STATIONS; s++) {
      const A = strips[s], B = strips[s + 1];
      const base = pos.length / 3;
      pos.push(-A.hw * 0.15, A.keel, A.z, A.hw * 0.15, A.keel, A.z, -B.hw * 0.15, B.keel, B.z, B.hw * 0.15, B.keel, B.z);
      uv.push(0, 0, 1, 0, 0, 1, 1, 1);
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  const hullGeo = buildHullGeometry();
  const hullMat = new THREE.MeshStandardMaterial({
    map: woodTex, color: 0xa8845c, roughness: 0.82, metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // ── 船舷护栏：沿船长方向两侧的细长条 ──
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xb99a70, roughness: 0.65, metalness: 0.18,
  });
  for (const side of [-1, 1]) {
    // ★ 护栏沿 X（船长）方向延伸，细长条的 length 参数是 Z 维，所以用 Box(LEN, h, thin) 再转
    const railGeo = new THREE.BoxGeometry(LEN - 3.2, 0.14, 0.09);
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(0, FREEBOARD + 0.18, side * (MAX_HALF - 0.12));
    rail.castShadow = true;
    g.add(rail);
    for (let k = -3; k <= 3; k++) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.44, 0.075), railMat);
      post.position.set(k * 1.6, FREEBOARD - 0.02, side * (MAX_HALF - 0.12));
      g.add(post);
    }
  }
  // 船尾的阵营旗（颜色区分两军）
  const flagMat = new THREE.MeshStandardMaterial({
    color, roughness: 0.8, side: THREE.DoubleSide,
    emissive: new THREE.Color(color), emissiveIntensity: 0.22,
  });
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.7), flagMat);
  flag.position.set(-LEN / 2 + 1.8, 7.8, 0);
  flag.rotation.y = Math.PI / 2;
  g.add(flag);

  // ── 甲板楼阁：两层方形楼台（ExtrudeShape 带飞檐）──
  function deckHouse(w, d, h, y, inset) {
    const shape = new THREE.Shape();
    const hw = w / 2;
    const hd = d / 2;
    shape.moveTo(-hw, -hd); shape.lineTo(hw, -hd);
    shape.lineTo(hw, hd); shape.lineTo(-hw, hd); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1,
    });
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      map: deckTex, color: 0xb89870, roughness: 0.8,
    }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    mesh.scale.setScalar(inset);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    // 飞檐：一层薄薄的挑檐板
    const eave = new THREE.Mesh(
      new THREE.BoxGeometry(w * inset * 1.22, 0.08, d * inset * 1.22),
      new THREE.MeshStandardMaterial({ color: 0x6a4c32, roughness: 0.88 }),
    );
    eave.position.y = y + h;
    eave.castShadow = true;
    g.add(eave);
    return mesh;
  }
  // 楼阁：从甲板（y≈FREEBOARD）往上叠两层，长轴沿船身（X）
  deckHouse(5.6, 1.9, 1.1, FREEBOARD, 1);
  deckHouse(3.8, 1.3, 0.95, FREEBOARD + 1.1, 1);

  // ── 桅杆 + 帆 ──
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.13, 8.4, 10),
    new THREE.MeshStandardMaterial({ color: 0x6a5238, roughness: 0.9 }),
  );
  mast.position.set(0.9, 6.0, 0);
  mast.castShadow = true;
  g.add(mast);

  // 帆：细分平面 + 顶点位移做出被风吹起的弧度（不是一块硬纸板）
  const sailGeo = new THREE.PlaneGeometry(4.6, 4.4, 12, 12);
  const sp = sailGeo.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const y = sp.getY(i);
    // 鼓风：中间凸起，边缘回落
    const bulge = Math.cos((x / 4.6) * Math.PI) * Math.cos((y / 4.4) * Math.PI) * 0.55;
    sp.setZ(i, bulge);
  }
  sailGeo.computeVertexNormals();
  const sail = new THREE.Mesh(sailGeo, new THREE.MeshStandardMaterial({
    color: 0xd8cdb8, roughness: 0.95, side: THREE.DoubleSide,
    emissive: new THREE.Color(0x2a1a10), emissiveIntensity: 0.12,
  }));
  // 帆挂在桅杆上：帆面法线朝向船舷方向（沿 X 轴张帆）
  sail.position.set(0.9, 6.6, 0);
  sail.rotation.y = Math.PI / 2;
  sail.castShadow = true;
  g.add(sail);

  // ── 船灯（连环船点火后更亮）──
  const lamp = new THREE.PointLight(0xffa040, linked ? 2.4 : 1.0, 16, 2);
  lamp.position.set(0, 2.4, 0);
  g.add(lamp);
  g.userData.lamp = lamp;
  g.userData.sail = sail;
  g.scale.setScalar(scale);
  return g;
}

const fleet = [];
// 东吴舰队（左）：沿河道斜列，船头指向对岸
for (let i = 0; i < 3; i++) {
  const s = buildShip(SIDES.a.color, 0.5, false);
  s.position.set(-16 - i * 3, 0, 8 - i * 11);
  s.rotation.y = 0.28 + i * 0.05;
  scene.add(s);
  fleet.push(s);
}
// 曹军连环船（右）：三艘横向并排、铁索相连
const chainShips = [];
for (let i = 0; i < 3; i++) {
  const s = buildShip(SIDES.b.color, 0.52, true);
  s.position.set(6 + i * 9, 0, -4 - i * 3);
  s.rotation.y = 0.1;
  scene.add(s);
  chainShips.push(s);
  fleet.push(s);
}
// 铁索
{
  const pts = chainShips.map((s) => new THREE.Vector3(s.position.x, 1.2, s.position.z));
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 64, 0.09, 6, false),
    new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.7, metalness: 0.5 }),
  );
  scene.add(tube);
}

// ===== 两岸列阵（3D 小兵：实例化盒子 + 长矛） =====
/**
 * 一军列阵：真几何体士兵（胶囊躯干 + 球头 + 圆柱长矛），随视角有透视与投影。
 * 用 InstancedMesh 一次性合批，150 个士兵只有 3 次 draw call。
 */
function buildArmy(side, baseX, dir, color) {
  const soldiers = new THREE.Group();
  const ROWS = 3;
  const COLS = 8;
  const COUNT = ROWS * COLS;

  // 躯干：胶囊。S 是整体人形尺度——之前 3.0 太大人墙挡住了船，降到 1.5
  const S = 1.5;
  const bodyGeo = new THREE.CapsuleGeometry(0.34 * S, 0.95 * S, 4, 8);
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.18 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, COUNT);
  bodies.castShadow = true;

  // 头
  const headGeo = new THREE.SphereGeometry(0.26 * S, 10, 8);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xb08a6a, roughness: 0.82 });
  const heads = new THREE.InstancedMesh(headGeo, headMat, COUNT);
  heads.castShadow = true;

  // 长矛（只有第一排持矛）
  const spearGeo = new THREE.CylinderGeometry(0.035 * S, 0.035 * S, 3.4 * S, 6);
  const spearMat = new THREE.MeshStandardMaterial({ color: 0x9c8c74, roughness: 0.7, metalness: 0.3 });
  const spears = new THREE.InstancedMesh(spearGeo, spearMat, COLS);
  spears.castShadow = true;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);

  let i = 0;
  let spearIdx = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      // 列阵摆在江对岸更远处（z=-40），既不挡船，又有纵深层次
      // ★ 方阵要有纵深：列间距 2.6（横向）、行间距 6.5（纵深）。
      //   原来行距只有 3.4，从侧面看 3 排糊成一条横带。
      // ★ 站到岸滩上（岸滩高度 ≈ |z| * 0.12，上限 2.6）。
      //   之前固定 y=1.35，兵悬在半空，从侧面看就是一条横带。
      const px = baseX + dir * c * 2.6;
      const pz = -46 + r * 6.5;
      const groundY = Math.min(2.6, Math.abs(pz) * 0.12);
      v.set(px, groundY + 0.9, pz);
      m.compose(v, q, one);
      bodies.setMatrixAt(i, m);

      v.set(px, groundY + 2.3, pz);
      m.compose(v, q, one);
      heads.setMatrixAt(i, m);

      if (r === 0) {
        const tq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), dir * 0.1);
        v.set(px + dir * 0.65, groundY + 2.8, pz);
        m.compose(v, tq, one);
        spears.setMatrixAt(spearIdx++, m);
      }
      i++;
    }
  }
  bodies.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  spears.instanceMatrix.needsUpdate = true;
  soldiers.add(bodies, heads, spears);

  // 阵营底光：照亮该军士兵（几何体受光照影响，能被真正打亮）
  const sideLight = new THREE.PointLight(new THREE.Color(color), 9, 26, 2);
  sideLight.position.set(baseX, 5, 4);
  soldiers.add(sideLight);

  soldiers.userData.side = side;
  soldiers.userData.bodies = bodies;
  soldiers.userData.heads = heads;
  soldiers.userData.spears = spears;
  soldiers.userData.count = COUNT;
  soldiers.userData.rows = ROWS;
  soldiers.userData.cols = COLS;
  return soldiers;
}
const armyA = buildArmy('a', -18, 1, 0xb8543a);
const armyB = buildArmy('b', 18, -1, 0x3a6a9a);
scene.add(armyA, armyB);

// ===== 火雨粒子 =====
const sparkGeo = new THREE.BufferGeometry();
const sparkPos = new Float32Array(MAX_SPARKS * 3);
const sparkVel = new Float32Array(MAX_SPARKS * 3);
const sparkLife = new Float32Array(MAX_SPARKS);
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparkMat = new THREE.PointsMaterial({
  color: 0xffa040, size: 0.55, transparent: true, opacity: 0.9,
  blending: THREE.AdditiveBlending, depthWrite: false,
});
const sparks = new THREE.Points(sparkGeo, sparkMat);
scene.add(sparks);

function emitSpark(i) {
  const ang = Math.random() * Math.PI * 2;
  const r = Math.random() * 26;
  sparkPos[i * 3] = Math.cos(ang) * r;
  sparkPos[i * 3 + 1] = 6 + Math.random() * 22;
  sparkPos[i * 3 + 2] = Math.sin(ang) * r * 0.5;
  sparkVel[i * 3] = (Math.random() - 0.5) * 2.4;
  sparkVel[i * 3 + 1] = -2 - Math.random() * 6;
  sparkVel[i * 3 + 2] = (Math.random() - 0.5) * 2.4;
  sparkLife[i] = 0.6 + Math.random() * 0.7;
}
for (let i = 0; i < MAX_SPARKS; i++) {
  emitSpark(i);
  sparkLife[i] = Math.random();
}

// ===== 弹幕桥 =====
const WORDS_A = ['东风', '火', '风', '火烧'];
const WORDS_B = ['守', '稳', '退'];

function applyDanmaku(ev) {
  if (!ev || typeof ev !== 'object') return;
  const kind = ev.kind === 'gift' ? 'gift' : ev.kind === 'follow' ? 'follow' : 'comment';
  const user = String(ev.user || '观众').slice(0, 16);

  if (kind === 'gift') {
    const push = Math.min(30, 2 + (Number(ev.value) || 2) * 0.05);
    if (!state.resolved) state.rewrite = clamp(state.rewrite + push, 0, 100);
    // 礼物 → 火雨爆发
    for (let k = 0; k < 40; k++) emitSpark((Math.random() * MAX_SPARKS) | 0);
    float(user + ' 送出 ' + (ev.giftName || '礼物'), SIDES.a.color);
    return;
  }
  if (kind === 'follow') {
    if (!state.resolved) state.rewrite = clamp(state.rewrite + 0.6, 0, 100);
    float(user + ' 关注了', '#9aa8bb');
    return;
  }

  const text = String(ev.text || '').trim();
  const isA = WORDS_A.some((w) => text.includes(w));
  const isB = WORDS_B.some((w) => text.includes(w));
  if (!isA && !isB) return;
  if (!state.resolved) {
    state.rewrite = clamp(state.rewrite + (isA ? 0.9 : -0.9), 0, 100);
    state.votes[isA ? 'a' : 'b'] += 1;
  }
  float(user + ' → ' + (isA ? SIDES.a.name : SIDES.b.name), isA ? SIDES.a.color : SIDES.b.color);
}

window.__yzDanmaku = window.__yzDanmaku || { on: function () { return function () {}; }, paused: false };
window.__yzDanmakuHandler = applyDanmaku;

// ===== 仿真钩子（确定性重放） =====
window.__yzGameTestHooks = {
  reset: function (seed) { resetState(seed); return true; },
  step: function (input) {
    if (state.resolved) return;
    if (input === 1) applyDanmaku({ kind: 'comment', user: 'sim', text: '东风' });
  },
  replay: function (events, seed) {
    resetState(seed);
    for (var i = 0; i < events.length; i++) applyDanmaku(events[i]);
    return getState();
  },
  getState: getState,
};

function getState() {
  return {
    score: Math.round(state.rewrite),
    rewrite: Math.round(state.rewrite * 10) / 10,
    votes: { a: state.votes.a, b: state.votes.b },
    resolved: state.resolved,
    outcome: state.outcome,
    share: Math.round(state.rewrite),
    frames: state.frames,
  };
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function resetState(seed) {
  state.startedAt = performance.now();
  state.rewrite = START_AT;
  state.votes = { a: 0, b: 0 };
  state.resolved = false;
  state.outcome = null;
  state.elapsed = 0;
  state.eventIdx = 0;
  void seed;
}

// ===== HUD & 飘字 =====
const elVal = document.getElementById('val');
const elFill = document.getElementById('fill');
const elMeta = document.getElementById('meta');
const elEvent = document.getElementById('event');
const elFloats = document.getElementById('floats');

function float(text, color) {
  const d = document.createElement('div');
  d.className = 'fl';
  d.textContent = text;
  d.style.color = color;
  d.style.left = (8 + Math.random() * 72) + '%';
  d.style.top = (12 + Math.random() * 22) + '%';
  elFloats.appendChild(d);
  setTimeout(function () { d.remove(); }, 2300);
}

const EVENTS = [
  { at: 0, name: '苦肉计 · 黄盖诈降' },
  { at: 12, name: '连环船 · 曹军锁舰' },
  { at: 25, name: '东风起 · 火攻待发' },
  { at: 40, name: '火烧连环 · 决战' },
];

function judge() {
  if (state.resolved) return;
  state.resolved = true;
  state.outcome = state.rewrite >= GATE ? 'altered' : 'base';
  elEvent.textContent = state.outcome === 'altered'
    ? '东风已至 · 曹军大败'
    : '北风未改 · 曹军得势';
}

// ===== 主循环 =====
let last = 0;
function loop(now) {
  const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
  last = now;
  const t = now - state.startedAt;
  state.elapsed = t;
  state.frames += 1;

  if (!state.resolved && t >= JUDGE_AT) judge();

  const fireLevel = state.rewrite / 100;
  state.fireLevel = fireLevel;

  // 光照随改写度增强
  fireLight.intensity = fireLevel * 90;
  ambient.intensity = 0.9 + fireLevel * 0.9;
  waterUniforms.uTime.value = now * 0.001;
  waterUniforms.uFire.value = fireLevel;

  // 船随水面起伏 + 帆被风吹动
  for (let i = 0; i < fleet.length; i++) {
    const s = fleet[i];
    s.position.y = Math.sin(now * 0.0016 + i * 1.3) * 0.35;
    s.rotation.z = Math.sin(now * 0.0013 + i) * 0.045;
    // 船首随浪轻摇（沿 Z 轴微摆，比单纯上下更真实）
    s.rotation.x = Math.sin(now * 0.0011 + i * 0.8) * 0.02;
    if (s.userData.lamp) s.userData.lamp.intensity = 0.6 + fireLevel * 3.0;
    // 帆：整体轻微鼓动（几何体本身已有弧度，这里再加呼吸）
    if (s.userData.sail) {
      s.userData.sail.rotation.z = Math.sin(now * 0.0014 + i) * 0.035;
    }
  }

  // 列阵待机与战损：用 InstancedMesh 的实例矩阵做起伏，弱方后排逐渐被压矮（阵线后撤）
  for (const army of [armyA, armyB]) {
    const isA = army.userData.side === 'a';
    const strength = isA ? fireLevel : 1 - fireLevel * 0.7;
    const bodies = army.userData.bodies;
    const heads = army.userData.heads;
    const COLS = army.userData.cols;
    if (!bodies) continue;
    const mm = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    const vv = new THREE.Vector3();
    const ss = new THREE.Vector3(1, 1, 1);
    for (let idx = 0; idx < bodies.count; idx++) {
      const row = Math.floor(idx / COLS);
      const bob = Math.sin(now * 0.003 + idx * 1.7) * 0.05;
      // 弱方：后排逐渐压低（模拟溃退），而不是整块消失
      const rowAlive = row < 1 + Math.round(strength * 2);
      const squash = rowAlive ? 1 : 0.45;
      // ★ 用绝对高度重算（不能对当前值累加，否则每帧叠加会一直往上飘）
      const pz = -46 + row * 6.5;
      const groundY = Math.min(2.6, Math.abs(pz) * 0.12);
      bodies.getMatrixAt(idx, mm);
      mm.decompose(vv, qq, ss);
      vv.y = groundY + 0.9 + bob + (rowAlive ? 0 : -0.30);
      ss.set(1, squash, 1);
      mm.compose(vv, qq, ss);
      bodies.setMatrixAt(idx, mm);
      if (heads) {
        heads.getMatrixAt(idx, mm);
        mm.decompose(vv, qq, ss);
        vv.y = groundY + 2.3 + bob + (rowAlive ? 0 : -0.55);
        ss.set(1, 1, 1);
        mm.compose(vv, qq, ss);
        heads.setMatrixAt(idx, mm);
      }
    }
    bodies.instanceMatrix.needsUpdate = true;
    if (heads) heads.instanceMatrix.needsUpdate = true;
  }

  // 粒子
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkLife[i] -= dt;
    if (sparkLife[i] <= 0) { emitSpark(i); continue; }
    sparkPos[i * 3] += sparkVel[i * 3] * dt;
    sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
    sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
  }
  sparkGeo.attributes.position.needsUpdate = true;
  sparkMat.opacity = 0.25 + fireLevel * 0.75;
  sparkMat.size = 0.35 + fireLevel * 0.6;

  // 事件条
  let idx = 0;
  for (let i = 0; i < EVENTS.length; i++) if (t / 1000 >= EVENTS[i].at) idx = i;
  if (idx !== state.eventIdx) {
    state.eventIdx = idx;
    if (!state.resolved) elEvent.textContent = '【' + EVENTS[idx].name + '】';
  }

  // HUD
  const v = Math.round(state.rewrite);
  elVal.textContent = v + '%';
  elFill.style.width = v + '%';
  elMeta.textContent = SIDES.a.name + ' ' + state.votes.a + ' · ' + SIDES.b.name + ' ' + state.votes.b;

  // 相机轻微呼吸（增强临场感）
  camera.position.set(26, 13 + Math.sin(now * 0.0006) * 0.4, 30);
  camera.lookAt(-2, 3, -6);

  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
resetState(42);
requestAnimationFrame(loop);

// 键盘兜底（无弹幕时试玩）
addEventListener('keydown', function (e) {
  if (e.key === '1') applyDanmaku({ kind: 'comment', user: '你', text: '东风' });
  if (e.key === '2') applyDanmaku({ kind: 'comment', user: '你', text: '守' });
});
`;
}
