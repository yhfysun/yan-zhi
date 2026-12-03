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
  viewerSides: {}, joined: { a: 0, b: 0 },
};

// ===== 渲染器 / 场景 / 相机 =====
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
// ★ 阴影在软件渲染（无 GPU 的回放环境）下极其昂贵，且夜景里几乎看不出投影层次。
//   关掉阴影换帧率，视觉损失远小于收益。
renderer.shadowMap.enabled = false;
renderer.shadowMap.type = THREE.PCFShadowMap;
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

/**
 * 岩石/岸滩纹理：底色 + 多尺度噪点 + 裂纹。
 * 岸滩用它之后才有"土石地"的感觉，纯色打光只会是一片灰。
 */
function makeRockTexture(baseColor, darkColor) {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const c = cv.getContext('2d');
  c.fillStyle = baseColor;
  c.fillRect(0, 0, S, S);

  // 大块斑驳
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const r = 6 + Math.random() * 34;
    c.globalAlpha = 0.03 + Math.random() * 0.09;
    c.fillStyle = Math.random() > 0.5 ? darkColor : '#ffffff';
    c.beginPath();
    c.ellipse(x, y, r, r * (0.5 + Math.random()), Math.random() * 3, 0, 6.28);
    c.fill();
  }
  // 细颗粒
  for (let i = 0; i < 5000; i++) {
    c.globalAlpha = 0.04 + Math.random() * 0.10;
    c.fillStyle = Math.random() > 0.6 ? '#ffffff' : darkColor;
    c.fillRect(Math.random() * S, Math.random() * S, 1.4, 1.4);
  }
  // 裂纹
  c.globalAlpha = 0.22;
  c.strokeStyle = darkColor;
  for (let i = 0; i < 16; i++) {
    c.lineWidth = 0.6 + Math.random() * 1.6;
    c.beginPath();
    let x = Math.random() * S;
    let y = Math.random() * S;
    c.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (Math.random() - 0.5) * 90;
      y += (Math.random() - 0.5) * 90;
      c.lineTo(x, y);
    }
    c.stroke();
  }
  c.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(6, 6);
  return tex;
}

const rockTex = makeRockTexture('#8a7a68', '#3a2f26');

// ===== 光照 =====
// ★ 战场是夜景，但相机正面必须有主光：只靠环境光 + 侧逆光，任何材质都会拍成黑块。
const ambient = new THREE.AmbientLight(0x6a6488, 2.6);
scene.add(ambient);

// 正面主光（相机后方打向场景）：这是让船体、楼阁、士兵有明暗层次的关键光
const key = new THREE.DirectionalLight(0xcfd8f0, 2.4);
key.position.set(10, 34, 60);
key.shadow.mapSize.set(512, 512);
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
  // 两岸陆地：用 Box 做有厚度的岸体（Plane 是零厚度平面片，
  // 从斜侧看就是一块悬空板——上一版的紫红色板子就是它）。
  const BANK_NEAR = 26;   // 江道半宽
  const BANK_FAR = 120;   // 岸体向外延伸
  const BANK_H = 14;      // 岸体厚度（足够深，看不到底边）
  for (const sign of [-1, 1]) {
    const depth = BANK_FAR - BANK_NEAR;
    const bankGeo = new THREE.BoxGeometry(260, BANK_H, depth, 32, 4, 8);
    const posAttr = bankGeo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      // 只在顶面做起伏（y 接近 +BANK_H/2 的顶点）
      if (v.y > BANK_H / 2 - 0.01) {
        const d = Math.abs(v.z) / depth;          // 0=靠江 1=靠外
        const h = Math.min(5, d * 8) + Math.sin(v.x * 0.08) * 0.6 + Math.cos(v.z * 0.12) * 0.5;
        posAttr.setY(i, BANK_H / 2 + h);
      }
    }
    bankGeo.computeVertexNormals();
    const bank = new THREE.Mesh(bankGeo, new THREE.MeshStandardMaterial({
      map: rockTex,
      color: 0x7a6a58,
      roughness: 0.95,
      metalness: 0.02,
    }));
    bank.receiveShadow = true;
    bank.castShadow = true;
    // 顶面对齐到 y=0，岸体向下沉，江面（y=-1）与岸顶形成自然落差
    bank.position.set(0, -BANK_H / 2, sign * (BANK_NEAR + depth / 2));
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
      // 加强波浪：原来总幅 ±0.87，远景下几乎看不出起伏
      float w = sin(p.x * 0.16 + uTime * 1.1) * 0.75
              + sin(p.z * 0.22 - uTime * 0.8) * 0.42
              + sin((p.x + p.z) * 0.09 + uTime * 0.6) * 0.55;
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
      // ★ 波浪幅度之前只有 ±0.35，crest 几乎恒为 0 → 整片水面是一片死蓝。
      //   这里用三组不同频率/方向的波叠加，crest 才有真实的明暗起伏。
      float c1 = sin(vPos.x * 0.35 + uTime * 1.6) * 0.5 + 0.5;
      float c2 = sin(vPos.z * 0.55 - uTime * 1.1 + vPos.x * 0.15) * 0.5 + 0.5;
      float c3 = sin((vPos.x + vPos.z) * 0.22 + uTime * 2.2) * 0.5 + 0.5;
      float crest = c1 * 0.45 + c2 * 0.35 + c3 * 0.20;

      vec3 col = mix(uDeep, uCrest, smoothstep(0.35, 0.85, crest));

      // 月光/天光的水面反光带：之前系数 0.35 + pow 6 太强，
      // 在画面里是一道横贯的亮带（像一块霓虹灯牌）。降到 0.12 并提高幂次，只留细碎高光。
      float sheen = pow(max(0.0, sin(vPos.x * 0.12 + uTime * 0.7)), 10.0) * 0.12;
      col += vec3(0.55, 0.72, 0.95) * sheen;

      // 火光倒影（近岸更亮）
      float distC = abs(vPos.z) / 30.0;
      float glow = (1.0 - clamp(distC, 0.0, 1.0)) * uFire;
      col += uFireCol * glow * (0.7 + crest * 0.8);

      // 波峰高光（收敛到细碎亮点，别铺成一整片）
      col += vec3(0.62, 0.80, 1.0) * pow(max(0.0, crest - 0.72) * 3.5, 2.0) * 0.30;

      // 远处雾化（跟场景雾一致，避免一条硬边）
      float depth = smoothstep(0.0, 1.0, vUv.y);
      col = mix(col * 0.55, col, depth);

      gl_FragColor = vec4(col, 0.97);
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
  const LEN = 9.5;       // 船长（收到 9.5：14:2.6 的比例太扁，像一片木板）
  const MAX_HALF = 1.55; // 最大半宽（船中）
  const FREEBOARD = 3.6; // 舷高（水面到甲板）—— 抬高才有楼船的体量
  const DRAFT = 1.5;     // 吃水（水面到船底）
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
    // 木纹 + 更强法线质感：粗糙度略降、加一点镜面，船体才有"上了漆的木头"的反光
    map: woodTex, color: 0xb89060, roughness: 0.72, metalness: 0.12,
    emissive: new THREE.Color(0x2a1a08), emissiveIntensity: 0.18,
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
    const railGeo = new THREE.BoxGeometry(LEN - 2.2, 0.14, 0.09);
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(0, FREEBOARD + 0.18, side * (MAX_HALF - 0.12));
    rail.castShadow = true;
    g.add(rail);
    for (let k = -3; k <= 3; k++) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.44, 0.075), railMat);
      post.position.set(k * 1.1, FREEBOARD - 0.22, side * (MAX_HALF - 0.12));
      g.add(post);
    }
  }
  // 船尾的阵营旗（颜色区分两军）
  const flagMat = new THREE.MeshStandardMaterial({
    color, roughness: 0.8, side: THREE.DoubleSide,
    emissive: new THREE.Color(color), emissiveIntensity: 0.22,
  });
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.7), flagMat);
  flag.position.set(-LEN / 2 + 1.4, FREEBOARD + 5.4, 0);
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
  deckHouse(4.0, 2.2, 1.4, FREEBOARD, 1);
  deckHouse(2.7, 1.5, 1.1, FREEBOARD + 1.4, 1);

  // ── 桅杆 + 帆 ──
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.13, 8.4, 10),
    new THREE.MeshStandardMaterial({ color: 0x6a5238, roughness: 0.9 }),
  );
  mast.position.set(0.6, FREEBOARD + 3.6, 0);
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
  sail.position.set(0.6, FREEBOARD + 4.2, 0);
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
  const S = 1.8;
  const bodyGeo = new THREE.CapsuleGeometry(0.34 * S, 0.95 * S, 3, 6);
  // 甲胄：metalness 提到 0.45 + 弱自发光，夜景里才不会糊成一根暗柱子
  const bodyMat = new THREE.MeshStandardMaterial({
    color, roughness: 0.52, metalness: 0.45,
    emissive: new THREE.Color(color), emissiveIntensity: 0.12,
  });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, COUNT);
  bodies.castShadow = true;

  // 头
  const headGeo = new THREE.SphereGeometry(0.26 * S, 8, 6);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xb08a6a, roughness: 0.82 });
  const heads = new THREE.InstancedMesh(headGeo, headMat, COUNT);
  heads.castShadow = true;

  // 头盔：圆锥顶（斗笠盔），比光球体更像古代士兵
  const helmGeo = new THREE.ConeGeometry(0.27 * S, 0.28 * S, 6);
  const helmMat = new THREE.MeshStandardMaterial({
    color: 0x8a8078, roughness: 0.62, metalness: 0.55,
  });
  const helms = new THREE.InstancedMesh(helmGeo, helmMat, COUNT);
  helms.castShadow = true;
  // 盔缨：顶上一小段红缨
  const plumeGeo = new THREE.ConeGeometry(0.055 * S, 0.16 * S, 6);
  const plumeMat = new THREE.MeshStandardMaterial({
    color: 0x9a4a3a, roughness: 0.85,
    emissive: new THREE.Color(0x2a0a08), emissiveIntensity: 0.15,
  });
  const plumes = new THREE.InstancedMesh(plumeGeo, plumeMat, COUNT);

  // 盾牌：前排持的圆盾
  const shieldGeo = new THREE.CylinderGeometry(0.33 * S, 0.33 * S, 0.07 * S, 8);
  const shieldMat = new THREE.MeshStandardMaterial({
    color: 0x8a6a3a, roughness: 0.72, metalness: 0.2,
  });
  const shields = new THREE.InstancedMesh(shieldGeo, shieldMat, COLS);
  shields.castShadow = true;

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
      const groundY = 0;
      v.set(px, groundY + 0.9, pz);
      m.compose(v, q, one);
      bodies.setMatrixAt(i, m);

      v.set(px, groundY + 2.3, pz);
      m.compose(v, q, one);
      heads.setMatrixAt(i, m);

      // 头盔戴在头顶（比头略高）
      v.set(px, groundY + 2.48, pz);
      m.compose(v, q, one);
      helms.setMatrixAt(i, m);
      // 盔缨再往上
      v.set(px, groundY + 2.72, pz);
      m.compose(v, q, one);
      plumes.setMatrixAt(i, m);

      if (r === 0) {
        // 长矛
        const tq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), dir * 0.1);
        v.set(px + dir * 0.65, groundY + 2.8, pz);
        m.compose(v, tq, one);
        spears.setMatrixAt(spearIdx, m);
        // 盾牌：挡在身前（圆盾立起来）
        // ★ 盾牌是圆柱（轴默认沿 Y），要立起来当盾面必须绕 **Z** 轴转 90°。
        //   绕 X 转 90° 会让它躺平成一块地上的圆饼（上一版画面里那些圆盘就是它）。
        const sq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
        v.set(px - dir * 0.5, groundY + 1.5, pz + dir * 0.35);
        m.compose(v, sq, one);
        shields.setMatrixAt(spearIdx, m);
        spearIdx++;
      }
      i++;
    }
  }
  bodies.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  helms.instanceMatrix.needsUpdate = true;
  plumes.instanceMatrix.needsUpdate = true;
  spears.instanceMatrix.needsUpdate = true;
  shields.instanceMatrix.needsUpdate = true;
  soldiers.add(bodies, heads, helms, plumes, spears, shields);

  // 阵营底光：照亮该军士兵（几何体受光照影响，能被真正打亮）
  const sideLight = new THREE.PointLight(new THREE.Color(color), 9, 26, 2);
  sideLight.position.set(baseX, 5, 4);
  soldiers.add(sideLight);

  soldiers.userData.side = side;
  soldiers.userData.bodies = bodies;
  soldiers.userData.heads = heads;
  soldiers.userData.spears = spears;
  soldiers.userData.helms = helms;
  soldiers.userData.plumes = plumes;
  soldiers.userData.shields = shields;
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

function stableSide(user) {
  const text = String(user || '观众');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2 === 0 ? 'a' : 'b';
}

function assignSide(user, side) {
  const previous = state.viewerSides[user];
  if (previous === side) return;
  if (previous) state.joined[previous] = Math.max(0, state.joined[previous] - 1);
  state.viewerSides[user] = side;
  state.joined[side] += 1;
}

function sideForUser(user) {
  const side = state.viewerSides[user] || stableSide(user);
  assignSide(user, side);
  return side;
}

function applyDanmaku(ev) {
  if (!ev || typeof ev !== 'object') return;
  const kind = ev.kind === 'gift' ? 'gift' : ev.kind === 'follow' ? 'follow' : 'comment';
  const user = String(ev.user || '观众').slice(0, 16);

  if (kind === 'gift') {
    const push = Math.min(30, 2 + (Number(ev.value) || 2) * 0.05);
    const side = sideForUser(user);
    if (!state.resolved) {
      state.rewrite = clamp(state.rewrite + push * (side === 'a' ? 1 : -1), 0, 100);
      state.votes[side] += 1;
    }
    // 礼物 → 火雨爆发
    for (let k = 0; k < 40; k++) emitSpark((Math.random() * MAX_SPARKS) | 0);
    float(user + ' 送出 ' + (ev.giftName || '礼物') + ' → ' + SIDES[side].name, SIDES[side].color);
    return;
  }
  if (kind === 'follow') {
    const side = sideForUser(user);
    if (!state.resolved) state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.6 : -0.6), 0, 100);
    float(user + ' 关注了', '#9aa8bb');
    return;
  }

  const text = String(ev.text || '').trim();
  if (text === '1' || text === '2') {
    const chosen = text === '1' ? 'a' : 'b';
    assignSide(user, chosen);
    float(user + ' 加入 ' + SIDES[chosen].name, SIDES[chosen].color);
    return;
  }
  const isA = WORDS_A.some((w) => text.includes(w));
  const isB = WORDS_B.some((w) => text.includes(w));
  if (!isA && !isB) return;
  const side = isA ? 'a' : 'b';
  assignSide(user, side);
  if (!state.resolved) {
    state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.9 : -0.9), 0, 100);
    state.votes[side] += 1;
  }
  float(user + ' → ' + SIDES[side].name, SIDES[side].color);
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
    joined: { a: state.joined.a, b: state.joined.b },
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
  state.viewerSides = {};
  state.joined = { a: 0, b: 0 };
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
      // ★ 真正的战斗动作，不是一个固定相位的轻微浮动：
      //   - 每个兵各自相位（idx * 2.1）避免整排同步，看起来才像一群人在动；
      //   - 前后冲杀（沿 Z 位移）+ 上下起伏 + 身体前倾，三段叠加；
      //   - 第一排（接敌）动作幅度更大，后排小一些。
      const phase = idx * 2.1;
      const front = row === 0 ? 1 : 0.55;      // 前排更激烈
      const charge = Math.sin(now * 0.0045 + phase) * 1.1 * front;  // 前后冲杀
      const hop = Math.abs(Math.sin(now * 0.006 + phase)) * 0.28 * front; // 踏步起伏
      const lean = Math.sin(now * 0.0045 + phase) * 0.22 * front;   // 前倾角

      // 弱方：后排逐渐压低（模拟溃退），而不是整块消失
      const rowAlive = row < 1 + Math.round(strength * 2);
      const squash = rowAlive ? 0.75 + 0.25 * Math.abs(Math.sin(now * 0.005 + phase)) : 0.4;

      // ★ 用绝对高度重算（不能对当前值累加，否则每帧叠加会一直往上飘）
      const pz0 = -46 + row * 6.5;
      const groundY = 0; // 岸体顶面已对齐 y=0，士兵直接站在上面
      const pz = pz0 + charge;
      const qLean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), lean);

      bodies.getMatrixAt(idx, mm);
      mm.decompose(vv, qq, ss);
      vv.set(vv.x, groundY + 0.9 + hop + (rowAlive ? 0 : -0.30), pz);
      ss.set(1, squash, 1);
      mm.compose(vv, qLean, ss);
      bodies.setMatrixAt(idx, mm);
      if (heads) {
        heads.getMatrixAt(idx, mm);
        mm.decompose(vv, qq, ss);
        // 头跟着身体一起前后动、一起倾
        const headBase = (vv.x !== 0 || vv.y !== 0) ? groundY + 2.3 : groundY + 2.3;
        vv.set(vv.x, headBase + hop + (rowAlive ? 0 : -0.55), pz);
        ss.set(1, 1, 1);
        mm.compose(vv, qLean, ss);
        heads.setMatrixAt(idx, mm);
      }
      // 头盔 / 盔缨跟随头部（同样的位移与倾角）
      // ★ 注意：这里是生成到工程里的纯 JS，不能出现 TS 语法（as const / 类型标注）
      for (const entry of [[army.userData.helms, 0.18], [army.userData.plumes, 0.42]]) {
        const parts = entry[0];
        const offset = entry[1];
        if (!parts) continue;
        parts.getMatrixAt(idx, mm);
        mm.decompose(vv, qq, ss);
        vv.set(vv.x, groundY + 2.3 + offset + hop + (rowAlive ? 0 : -0.55), pz);
        ss.set(1, 1, 1);
        mm.compose(vv, qLean, ss);
        parts.setMatrixAt(idx, mm);
      }
    }
    bodies.instanceMatrix.needsUpdate = true;
    if (heads) heads.instanceMatrix.needsUpdate = true;
    if (army.userData.helms) army.userData.helms.instanceMatrix.needsUpdate = true;
    if (army.userData.plumes) army.userData.plumes.instanceMatrix.needsUpdate = true;

    // 长矛刺击：前排每根矛按各自相位向前捅出再收回。
    // 之前长矛是建好就不动的静态柱子，整排兵看起来像站着发呆。
    const spears = army.userData.spears;
    const shields = army.userData.shields;
    if (spears) {
      const dirSign = isA ? 1 : -1;
      for (let sidx = 0; sidx < spears.count; sidx++) {
        spears.getMatrixAt(sidx, mm);
        mm.decompose(vv, qq, ss);
        const pPhase = sidx * 2.7;
        // 刺击：快速捅出（前半程）再收回（后半程）
        const thrustT = (Math.sin(now * 0.0055 + pPhase) + 1) * 0.5;
        const thrust = thrustT * thrustT * 2.4 * dirSign;
        vv.z += thrust;
        // 矛尖随刺击前倾
        const qThrust = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          -thrustT * 0.45 * dirSign,
        );
        mm.compose(vv, qThrust, ss);
        spears.setMatrixAt(sidx, mm);

        // 盾牌跟着前排一起随刺击起伏（盾随人动，不是钉在地上的贴片）
        if (shields) {
          shields.getMatrixAt(sidx, mm);
          mm.decompose(vv, qq, ss);
          vv.z += thrust * 0.35;
          mm.compose(vv, qq, ss);
          shields.setMatrixAt(sidx, mm);
        }
      }
      spears.instanceMatrix.needsUpdate = true;
      if (shields) shields.instanceMatrix.needsUpdate = true;
    }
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
  elMeta.textContent = SIDES.a.name + ' ' + state.votes.a + ' · ' + SIDES.b.name + ' ' +
    state.votes.b + ' · ' + (state.joined.a + state.joined.b) + ' 人参战';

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

// 键盘兜底（1/2 选边，3/4 触发双方关键词）
addEventListener('keydown', function (e) {
  if (e.key === '1') applyDanmaku({ kind: 'comment', user: '你', text: '1' });
  if (e.key === '2') applyDanmaku({ kind: 'comment', user: '你', text: '2' });
  if (e.key === '3') applyDanmaku({ kind: 'comment', user: '你', text: '东风' });
  if (e.key === '4') applyDanmaku({ kind: 'comment', user: '你', text: '守' });
});
`;
}
