// 3D 弹幕玩法模板（game-studio · 直播互动 · three.js）
//
// 与 2D 版并存：这一版用 vendored three.js 做真 3D 场景（水面着色器 / 岸体 / 粒子 / 光照），
// 楼船与士兵使用随工程打包的高质量题材素材做 3D 场景中的精灵层，保证隔离预览与导出后都清晰可看。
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
  louchuan: 'assets/chibi-louchuan-ship.webp',
  soldier: 'assets/chibi-soldier-infantry.webp',
} as const;

export interface TextureContents {
  gorgeBg: string;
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
  if (threeCoreSource) files.push({ path: 'vendor/three.core.min.js', content: threeCoreSource });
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
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
      background: #050912; color: #f4efe6;
      font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    #game { display: block; width: 100vw; height: 100vh; touch-action: none; }
    #vignette {
      position: fixed; inset: 0; z-index: 1; pointer-events: none;
      background:
        radial-gradient(ellipse at 50% 46%, transparent 44%, rgba(2, 5, 10, 0.54) 100%),
        linear-gradient(to bottom, rgba(3, 6, 11, 0.28) 0%, transparent 24%, transparent 68%, rgba(3, 6, 11, 0.5) 100%);
    }
    #top {
      position: fixed; left: 0; right: 0; top: 0; z-index: 3; max-width: 760px; margin: 0 auto;
      padding: 16px 18px 0; pointer-events: none;
      background: linear-gradient(to bottom, rgba(4, 8, 14, 0.84), rgba(4, 8, 14, 0.38) 64%, transparent);
    }
    .brand {
      display: flex; align-items: center; gap: 7px;
      font-family: "JetBrains Mono", Consolas, monospace; font-size: 9px;
      letter-spacing: 0.12em; color: rgba(222, 238, 236, 0.72);
    }
    .live {
      display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px;
      border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 999px;
      background: rgba(255, 255, 255, 0.06); color: #ffd9c9;
    }
    .live i {
      width: 5px; height: 5px; border-radius: 50%; background: #ff6b5e;
      box-shadow: 0 0 8px #ff6b5e; animation: pulse 1.6s ease-in-out infinite;
    }
    @keyframes pulse { 50% { opacity: 0.4; } }
    #joined {
      margin-left: auto; font-family: -apple-system, "PingFang SC", sans-serif;
      font-size: 10px; letter-spacing: 0;
    }
    h1 {
      margin: 10px 0 5px; color: #fff5e6;
      font-family: "STKaiti", "KaiTi", "Songti SC", serif;
      font-size: 27px; font-weight: 800; line-height: 1.12; letter-spacing: 0.02em;
      text-shadow: 0 2px 18px rgba(0, 0, 0, 0.65);
    }
    #top p {
      margin: 0; color: rgba(233, 241, 248, 0.74);
      font-size: 11px; line-height: 1.5; text-shadow: 0 1px 6px rgba(0, 0, 0, 0.72);
    }
    #event {
      display: inline-flex; align-items: center; gap: 6px; margin-top: 10px;
      padding: 5px 11px; border: 1px solid rgba(255, 210, 140, 0.24); border-radius: 999px;
      background: rgba(8, 11, 17, 0.68); backdrop-filter: blur(8px);
      color: rgba(255, 225, 174, 0.94); font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
    }
    #hud {
      position: fixed; left: 50%; bottom: 12px; z-index: 3; transform: translateX(-50%);
      width: min(calc(100vw - 24px), 720px); padding: 13px 16px 12px;
      border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 16px;
      background: rgba(6, 10, 16, 0.78); backdrop-filter: blur(16px);
      box-shadow: 0 10px 36px rgba(0, 0, 0, 0.42); pointer-events: none;
    }
    .hud-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
    .score-block, .time-block { display: flex; flex-direction: column; gap: 1px; }
    .time-block { align-items: flex-end; }
    #val {
      font-size: 36px; font-weight: 800; line-height: 1; color: #fff7eb;
      font-variant-numeric: tabular-nums; text-shadow: 0 2px 14px rgba(0, 0, 0, 0.42);
    }
    .time-block strong {
      font-size: 19px; font-weight: 800; line-height: 1.1; color: #fff7eb;
      font-variant-numeric: tabular-nums;
    }
    .score-block span, .time-block span {
      font-size: 9px; letter-spacing: 0.08em; color: rgba(214, 226, 234, 0.54);
    }
    #bar {
      position: relative; height: 9px; margin: 11px 0 9px; border-radius: 999px;
      background: rgba(255, 255, 255, 0.11);
    }
    #fill {
      position: absolute; left: 0; top: 0; bottom: 0; width: 0%; border-radius: 999px;
      background: linear-gradient(90deg, #e85a2b, #ffb04a);
      box-shadow: 0 0 14px rgba(255, 128, 50, 0.45); transition: width 0.18s ease;
    }
    #gate {
      position: absolute; top: -5px; bottom: -5px; left: ${spec.gate}%; width: 2px;
      border-radius: 2px; background: rgba(255, 255, 255, 0.82);
      box-shadow: 0 0 8px rgba(255, 255, 255, 0.35);
    }
    .gate-label {
      position: absolute; left: ${spec.gate}%; top: -25px; transform: translateX(-50%);
      color: rgba(255, 255, 255, 0.6); font-family: "JetBrains Mono", Consolas, monospace; font-size: 8px;
    }
    #meta {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: 10px; font-weight: 600;
    }
    #meta-a { color: #ff9a6b; }
    #meta-b { color: #76b9ff; }
    #meta-c { color: rgba(214, 226, 234, 0.48); font-weight: 500; }
    #banner {
      position: fixed; left: 50%; top: 39%; z-index: 4;
      transform: translate(-50%, -50%) scale(0.94);
      width: min(82vw, 390px); padding: 18px 20px; text-align: center;
      border: 1px solid rgba(255, 217, 160, 0.35); border-radius: 16px;
      background: rgba(6, 10, 16, 0.86); backdrop-filter: blur(14px);
      opacity: 0; transition: opacity 0.3s ease, transform 0.3s ease; pointer-events: none;
    }
    #banner.show { opacity: 1; transform: translate(-50%, -50%) scale(1); }
    #banner strong {
      display: block; color: #ffd893;
      font-family: "STKaiti", "KaiTi", "Songti SC", serif; font-size: 25px;
    }
    #banner span { display: block; margin-top: 6px; color: rgba(235, 241, 247, 0.74); font-size: 11px; }
    #floats { position: fixed; inset: 0; z-index: 2; overflow: hidden; pointer-events: none; }
    .fl {
      position: absolute; padding: 4px 9px; white-space: nowrap;
      border: 1px solid rgba(255, 255, 255, 0.10); border-radius: 999px;
      background: rgba(5, 9, 14, 0.62); font-size: 11px; font-weight: 600;
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9); animation: floatUp 2.2s ease-out forwards;
    }
    @keyframes floatUp {
      from { opacity: 0; transform: translateY(8px); }
      14% { opacity: 1; }
      to { opacity: 0; transform: translateY(-26px); }
    }
    @media (min-aspect-ratio: 1/1) {
      #top { padding: 14px 22px 0; }
      h1 { font-size: 25px; }
      #hud { bottom: 10px; padding: 10px 16px; }
      #val { font-size: 30px; }
    }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <div id="vignette"></div>
  <header id="top">
    <div class="brand">
      <span class="live"><i></i>LIVE</span>
      <span>3D · 实时战场</span>
      <span id="joined">等待弹幕</span>
    </div>
    <h1>${spec.title}</h1>
    <p>弹幕发「东风 / 火」助火攻 · 发「守 / 稳」压回 · 礼物触发火雨</p>
    <div id="event">【苦肉计 · 黄盖诈降】</div>
  </header>
  <div id="banner"><strong></strong><span></span></div>
  <div id="floats"></div>
  <footer id="hud">
    <div class="hud-head">
      <div class="score-block"><strong id="val">0%</strong><span>火攻改写度</span></div>
      <div class="time-block"><strong id="time">40s</strong><span id="time-label">距判定</span></div>
    </div>
    <div id="bar"><div id="fill"></div><div id="gate"></div><span class="gate-label">${spec.gate}%</span></div>
    <div id="meta"><span id="meta-a">东吴 0</span><span id="meta-c">票数实时累计</span><span id="meta-b">0 曹军</span></div>
  </footer>
  <script type="module" src="./src/main.js"></script>
</body>
</html>
`;
}

function readme(spec: ThreePlaySpec): string {
  return `# ${spec.title}

言智游戏工作室 · **3D 弹幕玩法模板**（three.js 实时战场）。

## 技术要点

- 真实 3D 水面：自定义着色器带波浪、月光高光与随火攻增强的火光倒影
- 立体岸体与雾气：远岸、近岸岬角与漂移江雾构成纵深
- 题材精灵层：随工程打包的楼船与甲士贴图在 3D 场景中随浪起伏、冲锋和列阵
- 粒子与氛围：圆润火星、火光体积光、船灯与火雨爆发
- UI：标题 / 玩法提示 / 战役事件 / 改写度进度条与 60% 门槛

## 弹幕驱动

\`\`\`js
window.__yzDanmakuHandler = (ev) => { /* { kind, user, text, giftId?, value?, at } */ }
\`\`\`

发「东风」「火」推进改写度，发「守」「稳」压回；礼物触发火雨。改写度 ≥ ${spec.gate}% 判定为改写成功。

## 改造成你自己的 3D 游戏

- 配色与阵营：\`src/main.js\` 的 \`SIDES\`
- 战船 / 士兵布局：\`makeShip\` 与 \`makeSoldier\` 调用处
- 火光与粒子：\`MAX_SPARKS\`、\`fireGlowWide\`
- 镜头：\`updateLayout\` 与 \`updateCamera\`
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
const MAX_SPARKS = 260;
const GIFT_PUSH = { fairy: 2, pill: 3, mirror: 4, donut: 8, battery: 12, bomb: 16, airdrop: 10, super: 24, jet: 36 };

// ===== 状态 =====
const state = {
  startedAt: 0,
  rewrite: START_AT,
  votes: { a: 0, b: 0 },
  resolved: false,
  outcome: null,
  elapsed: 0,
  frames: 0,
  fireLevel: 0,
  eventIdx: -1,
  viewerSides: {},
  joined: { a: 0, b: 0 },
  flash: { a: 0, b: 0 },
  shake: 0,
};

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// ===== 渲染器 / 场景 / 相机 =====
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.28;
renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050912);
scene.fog = new THREE.FogExp2(0x0a1524, 0.0062);

const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 700);
const layout = { y: 22, z: 58, fov: 46, ty: 3.2, tz: -7 };

// ===== 贴图（随模板打包的真实题材素材） =====
const texLoader = new THREE.TextureLoader();
const ASSET_BASE = new URL('./assets/', document.baseURI).href;
const TEX = {
  gorge: texLoader.load(ASSET_BASE + 'chibi-gorge-night-bg.png'),
  ship: texLoader.load(ASSET_BASE + 'chibi-louchuan-ship.webp'),
  soldier: texLoader.load(ASSET_BASE + 'chibi-soldier-infantry.webp'),
};
TEX.gorge.colorSpace = THREE.SRGBColorSpace;
TEX.ship.colorSpace = THREE.SRGBColorSpace;
TEX.soldier.colorSpace = THREE.SRGBColorSpace;
// 裁掉素材右下角水印并让背景板略放大，避免竖屏看到板边
TEX.gorge.repeat.set(0.92, 0.92);
TEX.gorge.offset.set(0, 0.08);

function makeGlowTexture(stops) {
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const s of stops) gr.addColorStop(s[0], s[1]);
  c.fillStyle = gr;
  c.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const glowTex = makeGlowTexture([
  [0, 'rgba(255,255,255,1)'], [0.28, 'rgba(255,255,255,.68)'],
  [0.62, 'rgba(255,255,255,.2)'], [1, 'rgba(255,255,255,0)'],
]);
const mistTex = makeGlowTexture([
  [0, 'rgba(190,218,245,.42)'], [0.55, 'rgba(130,170,210,.14)'], [1, 'rgba(100,140,190,0)'],
]);

function makeRockTexture() {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const c = cv.getContext('2d');
  const bg = c.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, '#263547');
  bg.addColorStop(1, '#151f2d');
  c.fillStyle = bg;
  c.fillRect(0, 0, size, size);
  for (let i = 0; i < 460; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 2 + Math.random() * 14;
    c.globalAlpha = 0.04 + Math.random() * 0.08;
    c.fillStyle = i % 3 === 0 ? '#9bb3c9' : '#0c121b';
    c.beginPath();
    c.ellipse(x, y, r, r * (0.5 + Math.random() * 0.6), Math.random() * 3, 0, 6.28);
    c.fill();
  }
  c.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}
const rockTex = makeRockTexture();

// ===== 远景背景板 =====
{
  const bgGeo = new THREE.PlaneGeometry(570, 380);
  const bgMat = new THREE.MeshBasicMaterial({
    map: TEX.gorge, fog: false, depthWrite: false, toneMapped: false,
  });
  const bg = new THREE.Mesh(bgGeo, bgMat);
  bg.position.set(0, -35, -205);
  bg.renderOrder = -20;
  scene.add(bg);
}

// ===== 灯光（岸体与旗帜） =====
scene.add(new THREE.HemisphereLight(0x8fa7cb, 0x1a1410, 1.7));
const keyLight = new THREE.DirectionalLight(0xccd8ff, 1.7);
keyLight.position.set(-24, 42, 42);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0xffad70, 1.4);
rimLight.position.set(32, 18, -30);
scene.add(rimLight);

// ===== 礁岛：近岸礁台（东吴）与远岸礁台（曹军） =====
function makeIslet(x, y, z, rTop, rBottom, h, rotY) {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, 12, 3);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y > h / 2 - 0.01) {
      pos.setY(i, h / 2 + Math.sin(v.x * 0.55 + z) * 0.24 + Math.cos(v.z * 0.48 + x) * 0.22);
    } else if (v.y < -h / 2 + 0.01) {
      pos.setX(i, v.x * 1.08);
      pos.setZ(i, v.z * 1.08);
    }
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map: rockTex, color: 0x4f5f73, roughness: 0.95, metalness: 0.02, flatShading: true,
  }));
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY || 0;
  scene.add(mesh);
  return mesh;
}
makeIslet(-6.6, -3.0, 23.5, 8.6, 10.4, 6.2, 0.2);   // 左前礁台（东吴）
makeIslet(4.8, -2.9, -34.0, 9.4, 11.4, 6.0, -0.15); // 远岸礁台（曹军）

// ===== 水面：自定义着色器 =====
const waterUniforms = {
  uTime: { value: 0 },
  uFire: { value: 0 },
  uDeep: { value: new THREE.Color(0x0a1e33) },
  uCrest: { value: new THREE.Color(0x3b6d94) },
  uFireCol: { value: new THREE.Color(0xff7b2e) },
};
const waterGeo = new THREE.PlaneGeometry(230, 116, 96, 44);
waterGeo.rotateX(-Math.PI / 2);
const waterMat = new THREE.ShaderMaterial({
  uniforms: waterUniforms,
  vertexShader: \`
    uniform float uTime;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = uv;
      vec3 p = position;
      p.y += sin(p.x * 0.22 + uTime * 1.1) * 0.34
           + sin(p.z * 0.28 - uTime * 0.85) * 0.24
           + sin((p.x + p.z) * 0.11 + uTime * 0.6) * 0.18;
      vec4 world = modelMatrix * vec4(p, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  \`,
  fragmentShader: \`
    uniform float uTime;
    uniform float uFire;
    uniform vec3 uDeep;
    uniform vec3 uCrest;
    uniform vec3 uFireCol;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      float c1 = sin(vWorld.x * 0.46 + uTime * 1.3) * 0.5 + 0.5;
      float c2 = sin(vWorld.z * 0.62 - uTime * 0.9 + vWorld.x * 0.18) * 0.5 + 0.5;
      float c3 = sin((vWorld.x + vWorld.z) * 0.27 + uTime * 1.9) * 0.5 + 0.5;
      float crest = c1 * 0.45 + c2 * 0.35 + c3 * 0.20;
      vec3 col = mix(uDeep, uCrest, smoothstep(0.34, 0.90, crest) * 0.74);
      float sheen = pow(max(0.0, sin(vWorld.x * 0.15 + uTime * 0.6)), 12.0) * 0.10;
      col += vec3(0.50, 0.68, 0.95) * sheen;
      vec2 d = vWorld.xz - vec2(4.5, -5.0);
      float fireMask = uFire * (0.26 + 0.74 * smoothstep(34.0, 3.0, length(d)));
      float ripple = 0.55 + 0.45 * sin(vWorld.z * 1.7 + uTime * 3.0);
      col += uFireCol * fireMask * ripple * (0.32 + crest * 0.58);
      col += vec3(0.58, 0.78, 1.0) * pow(max(0.0, crest - 0.76) * 4.0, 2.0) * 0.28;
      float farFade = smoothstep(-44.0, -18.0, vWorld.z);
      col = mix(vec3(0.035, 0.065, 0.105), col, farFade);
      gl_FragColor = vec4(col, 1.0);
    }
  \`,
});
const water = new THREE.Mesh(waterGeo, waterMat);
water.position.set(0, -1.05, 15);
scene.add(water);

// ===== 战船（题材楼船精灵 + 水面倒影/尾迹） =====
const fleet = [];
const lanterns = [];
function makeShip(side, x, y, z, scale, tint) {
  const mat = new THREE.SpriteMaterial({
    map: TEX.ship, color: tint, transparent: true, alphaTest: 0.04, depthWrite: false, fog: true,
  });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(scale, scale, 1);
  scene.add(sp);

  const wakeMat = new THREE.MeshBasicMaterial({
    color: side === 'a' ? 0x153954 : 0x3c2418, transparent: true, opacity: 0.34, depthWrite: false,
  });
  const wake = new THREE.Mesh(new THREE.CircleGeometry(1, 30), wakeMat);
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(x, -0.86, z);
  wake.scale.set(scale * 0.42, scale * 0.12, 1);
  scene.add(wake);

  const item = {
    sprite: sp, wake, side, baseX: x, baseY: y, baseZ: z, baseScale: scale,
    phase: fleet.length * 1.37, lanterns: [],
  };
  for (let k = 0; k < 2; k++) {
    const lm = new THREE.SpriteMaterial({
      map: glowTex, color: 0xffc366, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const ls = new THREE.Sprite(lm);
    ls.scale.set(scale * 0.22, scale * 0.22, 1);
    scene.add(ls);
    const lan = { sprite: ls, offsetX: (k === 0 ? -0.24 : 0.24) * scale, offsetY: 0.15 * scale, flicker: k * 1.7 + item.phase };
    item.lanterns.push(lan);
    lanterns.push(lan);
  }
  fleet.push(item);
  return item;
}
makeShip('a', -7.6, 2.15, 5.6, 7.6, 0xffd9b8);
makeShip('a', -3.4, 1.75, 11.0, 6.0, 0xffd9b8);
makeShip('b', 3.4, 2.25, -4.2, 8.6, 0xe0ebff);
makeShip('b', 8.9, 1.65, -8.6, 6.2, 0xe0ebff);
makeShip('b', -1.7, 1.3, -11.0, 5.6, 0xe0ebff);

// 船灯随船走，用位置与透明度表现
function updateLanterns(now, t) {
  let idx = 0;
  for (const item of fleet) {
    const bob = Math.sin(now * 0.0013 + item.phase) * 0.2;
    for (const lan of item.lanterns) {
      lan.sprite.position.set(
        item.baseX + lan.offsetX,
        item.baseY + bob + lan.offsetY,
        item.baseZ - 0.2,
      );
      lan.sprite.material.opacity = 0.46 + 0.3 * Math.abs(Math.sin(t * 3.2 + lan.flicker)) + state.fireLevel * 0.16;
      idx++;
    }
  }
  void idx;
}

// ===== 两岸将士 =====
const soldiers = [];
function makeSoldier(side, x, y, z, scale, tint) {
  const mat = new THREE.SpriteMaterial({
    map: TEX.soldier, color: tint, transparent: true, alphaTest: 0.04, depthWrite: false, fog: true,
  });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(scale * 0.74, scale, 1);
  scene.add(sp);
  soldiers.push({ sprite: sp, side, baseX: x, baseY: y, baseZ: z, baseScale: scale, phase: soldiers.length * 0.83 });
}
// 东吴：左侧礁台（近景）
makeSoldier('a', -9.0, 1.45, 15.6, 2.7, 0xffd8b6);
makeSoldier('a', -7.4, 1.45, 16.0, 2.7, 0xffd8b6);
makeSoldier('a', -5.8, 1.4, 16.4, 2.6, 0xffd8b6);
makeSoldier('a', -4.2, 1.4, 16.9, 2.6, 0xffd8b6);
makeSoldier('a', -8.0, 1.25, 19.6, 2.8, 0xffd8b6);
makeSoldier('a', -6.2, 1.25, 20.0, 2.7, 0xffd8b6);
makeSoldier('a', -4.4, 1.2, 20.5, 2.6, 0xffd8b6);
// 曹军：远岸列阵
makeSoldier('b', 0.8, 1.9, -31.6, 3.8, 0xcfe2ff);
makeSoldier('b', 2.5, 1.9, -31.6, 3.8, 0xcfe2ff);
makeSoldier('b', 4.2, 1.9, -31.6, 3.8, 0xcfe2ff);
makeSoldier('b', 5.9, 1.9, -31.6, 3.8, 0xcfe2ff);
makeSoldier('b', 7.6, 1.9, -31.6, 3.8, 0xcfe2ff);
makeSoldier('b', 1.7, 2.0, -35.0, 3.6, 0xcfe2ff);
makeSoldier('b', 3.5, 2.0, -35.0, 3.6, 0xcfe2ff);
makeSoldier('b', 5.3, 2.0, -35.0, 3.6, 0xcfe2ff);
makeSoldier('b', 7.1, 2.0, -35.0, 3.6, 0xcfe2ff);

// 帅旗
const banners = [];
function makeBanner(x, y, z, color, side, scale) {
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x7a6347, roughness: 0.9 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 7 * scale, 6), poleMat);
  pole.position.set(x, y + 3.5 * scale, z);
  scene.add(pole);
  const flagMat = new THREE.MeshStandardMaterial({
    color, roughness: 0.84, side: THREE.DoubleSide,
    emissive: new THREE.Color(color), emissiveIntensity: 0.12,
  });
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(1.7, 0.42);
  shape.lineTo(1.3, 0.64);
  shape.lineTo(1.7, 0.86);
  shape.lineTo(0, 1.28);
  shape.closePath();
  const flag = new THREE.Mesh(new THREE.ShapeGeometry(shape), flagMat);
  flag.position.set(x + (side === 'a' ? 0.04 : -0.04), y + 6.1 * scale, z);
  flag.scale.setScalar(scale);
  if (side === 'b') flag.rotation.y = Math.PI;
  scene.add(flag);
  banners.push({
    flag, baseX: flag.position.x, side, phase: banners.length * 1.21,
    baseScaleX: scale, baseRotY: flag.rotation.y,
  });
}
makeBanner(-6.4, 0.15, 18.8, 0xc95534, 'a', 0.68);
makeBanner(8.2, 0.15, -33.0, 0x3a6da6, 'b', 0.78);

// ===== 火光 / 雾 / 火星 =====
function makeFireGlow(x, y, z, color, w, h) {
  const mat = new THREE.SpriteMaterial({
    map: glowTex, color, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.position.set(x, y, z);
  sp.scale.set(w, h, 1);
  scene.add(sp);
  return sp;
}
const fireGlowWide = makeFireGlow(4.4, 3.4, -5.5, 0xff6b22, 26, 18);
const fireGlowCore = makeFireGlow(4.4, 4.0, -5.4, 0xffd27a, 12, 9);

const mists = [];
for (let i = 0; i < 7; i++) {
  const mat = new THREE.SpriteMaterial({
    map: mistTex, color: 0xa8c6e6, transparent: true, opacity: 0.1 + (i % 3) * 0.025, depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  const sc = 18 + (i % 3) * 8;
  sp.scale.set(sc, sc * 0.32, 1);
  sp.position.set(-26 + i * 9, 1.3 + (i % 2) * 1.2, 8 - i * 5);
  scene.add(sp);
  mists.push({ sprite: sp, baseX: sp.position.x, baseY: sp.position.y, speed: 0.34 + (i % 3) * 0.14, phase: i * 1.7 });
}

const sparkGeo = new THREE.BufferGeometry();
const sparkPos = new Float32Array(MAX_SPARKS * 3);
const sparkVel = new Float32Array(MAX_SPARKS * 3);
const sparkLife = new Float32Array(MAX_SPARKS);
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparkMat = new THREE.PointsMaterial({
  map: glowTex, color: 0xffb15a, size: 0.18, transparent: true, opacity: 0.55,
  blending: THREE.AdditiveBlending, depthWrite: false, alphaTest: 0.01,
});
const sparks = new THREE.Points(sparkGeo, sparkMat);
scene.add(sparks);

function emitSpark(i, burst) {
  const aroundCao = Math.random() < 0.68;
  sparkPos[i * 3] = (aroundCao ? 4.4 : -9 + Math.random() * 18) + (Math.random() - 0.5) * (aroundCao ? 8 : 4);
  sparkPos[i * 3 + 1] = (aroundCao ? 0.5 : 0.1) + Math.random() * (aroundCao ? 6.5 : 4);
  sparkPos[i * 3 + 2] = aroundCao ? -5.5 + (Math.random() - 0.5) * 15 : 9 - Math.random() * 22;
  sparkVel[i * 3] = -0.45 - Math.random() * 0.9;
  sparkVel[i * 3 + 1] = 0.38 + Math.random() * 1.35 + (burst ? 0.85 : 0);
  sparkVel[i * 3 + 2] = (Math.random() - 0.5) * 0.7;
  sparkLife[i] = 0.7 + Math.random() * 1.6;
}
for (let i = 0; i < MAX_SPARKS; i++) {
  emitSpark(i, false);
  sparkLife[i] = Math.random() * 1.6;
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

function feedback(side, power) {
  state.flash[side] = Math.min(1.5, state.flash[side] + power);
}

function applyDanmaku(ev) {
  if (!ev || typeof ev !== 'object') return;
  const kind = ev.kind === 'gift' ? 'gift' : ev.kind === 'follow' ? 'follow' : 'comment';
  const user = String(ev.user || '观众').slice(0, 16);

  if (kind === 'gift') {
    const push = GIFT_PUSH[ev.giftId] || Math.min(24, Math.max(2, Number(ev.value) || 2));
    const side = sideForUser(user);
    if (!state.resolved) {
      state.rewrite = clamp(state.rewrite + push * (side === 'a' ? 1 : -1), 0, 100);
      state.votes[side] += 1;
    }
    for (let k = 0; k < 64; k++) emitSpark((Math.random() * MAX_SPARKS) | 0, true);
    state.shake = Math.min(0.7, state.shake + 0.45);
    feedback(side, 1.1);
    float(user + ' 送出 ' + (ev.giftName || '礼物') + ' → ' + SIDES[side].name, SIDES[side].color);
    return;
  }
  if (kind === 'follow') {
    const side = sideForUser(user);
    if (!state.resolved) state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.6 : -0.6), 0, 100);
    feedback(side, 0.45);
    float(user + ' 关注了', '#9aa8bb');
    return;
  }

  const text = String(ev.text || '').trim();
  if (text === '1' || text === '2') {
    const chosen = text === '1' ? 'a' : 'b';
    assignSide(user, chosen);
    feedback(chosen, 0.45);
    float(user + ' 加入 ' + SIDES[chosen].name, SIDES[chosen].color);
    return;
  }
  const isA = WORDS_A.some(function (w) { return text.includes(w); });
  const isB = WORDS_B.some(function (w) { return text.includes(w); });
  if (!isA && !isB) return;
  const side = isA ? 'a' : 'b';
  assignSide(user, side);
  if (!state.resolved) {
    state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.9 : -0.9), 0, 100);
    state.votes[side] += 1;
  }
  feedback(side, 0.75);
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

function resetState(seed) {
  state.startedAt = performance.now();
  state.rewrite = START_AT;
  state.votes = { a: 0, b: 0 };
  state.viewerSides = {};
  state.joined = { a: 0, b: 0 };
  state.resolved = false;
  state.outcome = null;
  state.elapsed = 0;
  state.eventIdx = -1;
  state.flash = { a: 0, b: 0 };
  state.shake = 0;
  void seed;
  elBanner.classList.remove('show');
  elEvent.textContent = '【苦肉计 · 黄盖诈降】';
}

// ===== HUD & 飘字 =====
const elVal = document.getElementById('val');
const elFill = document.getElementById('fill');
const elMetaA = document.getElementById('meta-a');
const elMetaB = document.getElementById('meta-b');
const elTime = document.getElementById('time');
const elTimeLabel = document.getElementById('time-label');
const elJoined = document.getElementById('joined');
const elEvent = document.getElementById('event');
const elBanner = document.getElementById('banner');
const elBannerTitle = elBanner.querySelector('strong');
const elBannerSub = elBanner.querySelector('span');
const elFloats = document.getElementById('floats');

function float(text, color) {
  if (elFloats.children.length >= 7) return;
  const d = document.createElement('div');
  d.className = 'fl';
  d.textContent = text;
  d.style.color = color;
  d.style.left = (8 + Math.random() * 60) + '%';
  d.style.top = (58 + Math.random() * 14) + '%';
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
  const chao = state.outcome === 'altered';
  elEvent.textContent = chao ? '东风已至 · 曹军大败' : '北风未改 · 曹军得势';
  elBannerTitle.textContent = chao ? '东风已至 · 改写赤壁' : '北风未改 · 天命如常';
  elBannerSub.textContent = '火攻改写度 ' + Math.round(state.rewrite) + '% / 门槛 ' + GATE + '% · 按 R 重开';
  elBanner.classList.add('show');
  state.shake = 0.55;
}

// ===== 自适应镜头 =====
function updateLayout() {
  const aspect = Math.max(0.4, innerWidth / innerHeight);
  const t = clamp((aspect - 0.56) / (1.78 - 0.56), 0, 1);
  layout.y = 21.5 + (13.5 - 21.5) * t;
  layout.z = 55 + (30 - 55) * t;
  layout.fov = 46 + (47 - 46) * t;
  layout.ty = 3.2 + (1.9 - 3.2) * t;
  layout.tz = -7;
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = aspect;
  camera.fov = layout.fov;
  camera.updateProjectionMatrix();
}
addEventListener('resize', updateLayout);
updateLayout();

function updateCamera(now) {
  const swayX = Math.sin(now * 0.00022) * 1.05;
  const swayY = Math.sin(now * 0.00065) * 0.32;
  const shakeX = Math.sin(now * 0.085) * state.shake * 0.28;
  const shakeY = Math.cos(now * 0.11) * state.shake * 0.18;
  camera.position.set(swayX + shakeX, layout.y + swayY + shakeY, layout.z);
  camera.lookAt(0, layout.ty, layout.tz);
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

  const fireLevel = clamp(state.rewrite / 100, 0, 1);
  state.fireLevel = fireLevel;
  state.flash.a = Math.max(0, state.flash.a - dt * 1.9);
  state.flash.b = Math.max(0, state.flash.b - dt * 1.9);
  state.shake = Math.max(0, state.shake - dt * 1.7);

  waterUniforms.uTime.value = now * 0.001;
  waterUniforms.uFire.value = fireLevel;

  // 船随浪起伏，船灯跟随
  for (let i = 0; i < fleet.length; i++) {
    const s = fleet[i];
    const bob = Math.sin(now * 0.0013 + s.phase) * 0.22;
    const sway = Math.sin(now * 0.0017 + s.phase * 1.3) * 0.12;
    s.sprite.position.set(s.baseX + sway, s.baseY + bob, s.baseZ);
    const flare = s.side === 'a' ? state.flash.a : state.flash.b;
    const pulse = 1 + Math.sin(now * 0.0015 + s.phase) * 0.012 + flare * 0.025;
    s.sprite.scale.set(s.baseScale * pulse, s.baseScale * pulse, 1);
    s.sprite.material.rotation = Math.sin(now * 0.0011 + s.phase) * 0.018;
    s.wake.position.set(s.baseX + sway * 0.5, -0.86, s.baseZ);
  }
  updateLanterns(now, t);

  // 将士轻微踏步/冲杀；火攻越高，东吴越猛、曹军越退
  for (const s of soldiers) {
    const isA = s.side === 'a';
    const strength = isA ? 0.35 + fireLevel * 0.65 : 1 - fireLevel * 0.55;
    const hop = Math.abs(Math.sin(now * 3.2 + s.phase)) * 0.16 * (0.5 + strength * 0.5);
    const charge = Math.sin(now * 3.0 + s.phase) * 0.35 * strength;
    s.sprite.position.set(
      s.baseX + (isA ? charge : -charge),
      s.baseY + hop,
      s.baseZ,
    );
    s.sprite.material.rotation = Math.sin(now * 3.1 + s.phase) * 0.03;
    const flare = isA ? state.flash.a : state.flash.b;
    s.sprite.material.opacity = clamp(0.56 + strength * 0.44 + flare * 0.08, 0.35, 1);
  }
  for (const b of banners) {
    b.flag.scale.x = b.baseScaleX * (0.92 + Math.sin(now * 4.6 + b.phase) * 0.1);
    b.flag.rotation.y = b.baseRotY + Math.sin(now * 2.2 + b.phase) * 0.16;
  }
  for (const m of mists) {
    m.sprite.position.x = m.baseX + Math.sin(t * 0.00016 * m.speed + m.phase) * 5.5;
    m.sprite.material.opacity = 0.08 + 0.035 * Math.abs(Math.sin(t * 0.0004 + m.phase));
  }

  // 火星
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkLife[i] -= dt;
    if (sparkLife[i] <= 0) { emitSpark(i, false); continue; }
    sparkPos[i * 3] += sparkVel[i * 3] * dt;
    sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
    sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
  }
  sparkGeo.attributes.position.needsUpdate = true;
  sparkMat.opacity = 0.14 + fireLevel * 0.68 + state.flash.b * 0.12;
  sparkMat.size = 0.11 + fireLevel * 0.12 + state.flash.b * 0.04;

  // 火光体积光
  const flicker = 0.84 + 0.16 * Math.sin(now * 0.009);
  const fireOpacity = clamp(0.06 + fireLevel * 0.58 + state.flash.b * 0.12, 0, 0.88) * flicker;
  fireGlowWide.material.opacity = fireOpacity;
  const wide = 20 + fireLevel * 11 + Math.sin(now * 0.004) * 1.2;
  fireGlowWide.scale.set(wide, wide * 0.68, 1);
  fireGlowCore.material.opacity = clamp(0.03 + fireLevel * 0.56 + state.flash.b * 0.16, 0, 0.9);
  const coreScale = 9 + fireLevel * 8 + Math.sin(now * 0.007) * 0.9;
  fireGlowCore.scale.set(coreScale, coreScale * 0.74, 1);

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
  elMetaA.textContent = SIDES.a.name + ' ' + state.votes.a;
  elMetaB.textContent = state.votes.b + ' ' + SIDES.b.name;
  const totalJoined = state.joined.a + state.joined.b;
  elJoined.textContent = totalJoined ? totalJoined + ' 人参与' : '等待弹幕';
  const left = Math.max(0, Math.ceil((JUDGE_AT - t) / 1000));
  elTime.textContent = state.resolved ? '已判定' : left + 's';
  elTimeLabel.textContent = state.resolved ? '按 R 重开' : '距判定';

  updateCamera(now);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

resetState(42);
requestAnimationFrame(loop);

// 键盘兜底（1/2 选边，3/4 触发双方关键词，R 重开）
addEventListener('keydown', function (e) {
  if (e.key === '1') applyDanmaku({ kind: 'comment', user: '你', text: '1' });
  if (e.key === '2') applyDanmaku({ kind: 'comment', user: '你', text: '2' });
  if (e.key === '3') applyDanmaku({ kind: 'comment', user: '你', text: '东风' });
  if (e.key === '4') applyDanmaku({ kind: 'comment', user: '你', text: '守' });
  if (e.key === 'r' || e.key === 'R') resetState(42);
});
`;
}
