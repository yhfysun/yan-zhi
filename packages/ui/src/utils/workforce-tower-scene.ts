import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { towerWalkState } from './workforce-tower-walk';

/* 言智科技园区 3D 场景引擎（2027-01-02 v12 · 透明玻璃幕墙）
 * 视觉参考：抖音成都总部 / 腾讯腾云中心——对称退台垂直玻璃体量、银白竖向遮阳格栅、
 * 通透中庭大堂、悬挑金属雨棚、台阶绿毯与镜面水景。
 * 关键口径：全楼不使用暗窗/亮窗假贴图，玻璃幕墙半透明，直接看到楼板、工位、屏幕与员工。
 */
export interface TowerAgent { name: string; status: 'green' | 'amber' | 'blue' | 'gray'; task: string }
export interface TowerTaskBrief {
  id: string;
  title: string;
  status: 'green' | 'amber' | 'blue';
  agent: string;
  modeKey?: string;
}
export interface TowerFloor {
  no: string; name: string; short: string; route: string; desc: string; wait: number; agents: TowerAgent[];
  /** 楼层是否有真实活动任务（false = 全员摸鱼喝茶待命） */
  active?: boolean;
  /** 真实运行中任务数 / 待确认任务数（可超过 2 名可视化员工） */
  running?: number;
  waiting?: number;
  /** 该层全部活动任务摘要，供 hover/弹窗展示「谁在做什么」 */
  tasks?: TowerTaskBrief[];
}
export interface TowerSceneOptions {
  host: HTMLElement;
  labelHost: HTMLElement;
  floors: TowerFloor[];
  vrmBase?: string;
  vrmBuffers?: ArrayBuffer[] | null;
  onSelectFloor?: (no: string) => void;
  onHoverFloor?: (floor: TowerFloor | null, e?: MouseEvent) => void;
}
export interface TowerSceneController {
  readonly vrmLoaded: number;
  readonly workerCount: number;
  setDay: (v: boolean) => void;
  setCutaway: (v: boolean) => void;
  /** 任务状态实时变化时只更新状态/灯光/员工姿态，不重建场景、不重置视角 */
  setFloors: (floors: TowerFloor[]) => void;
  /** 悬停左侧楼层列表 / 3D 标签时高亮对应楼层（null = 取消） */
  setHoverFloor: (no: string | null) => void;
  focusFloor: (no: string) => void;
  /** 相机缩放（factor < 1 拉近，> 1 拉远） */
  zoomBy: (factor: number) => void;
  resetView: () => void;
  resize: () => void;
  dispose: () => void;
}

const FLOOR_H = 2.9;
const LOBBY_H = 4.0;
const TOWER_W = 5.8;
const TOWER_D = 4.4;
const MAIN_X = -4.3;
const EAST_X = 5.5;
const STATUS_COLOR = { green: 0x5ce6aa, amber: 0xf6b75c, blue: 0x6cc8ff, gray: 0x93a9bf };

function mat(color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2, ...o });
}
function glowMat(color: number, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide });
}
function makeText(text: string, opts: { size?: number; color?: string; glow?: string } = {}) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  if (g) {
    g.clearRect(0, 0, 512, 160);
    g.font = `900 ${opts.size || 96}px "Microsoft YaHei", system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = opts.glow || '#66d9ff'; g.shadowBlur = 18;
    g.fillStyle = opts.color || '#e8f8ff';
    g.fillText(text, 256, 80);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeSkyTexture(dayMode = false) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createLinearGradient(0, 0, 0, 512);
    if (dayMode) {
      grd.addColorStop(0, '#4a75a0');
      grd.addColorStop(0.40, '#8fb2ce');
      grd.addColorStop(0.72, '#c8d9e4');
      grd.addColorStop(0.92, '#e6e3dc');
      grd.addColorStop(1, '#d8d4cb');
      g.fillStyle = grd; g.fillRect(0, 0, 1024, 512);
      // 柔和体积云：径向渐变云团叠层，不用块状条纹
      for (let i = 0; i < 34; i++) {
        const cx = (i * 171 + 60) % 1024;
        const cy = 210 + ((i * 53) % 130);
        const r = 42 + ((i * 29) % 70);
        const cg = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        cg.addColorStop(0, `rgba(255,255,255,${0.18 + (i % 3) * 0.05})`);
        cg.addColorStop(0.55, 'rgba(248,250,252,0.09)');
        cg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = cg;
        g.beginPath(); g.ellipse(cx, cy, r * 1.6, r * 0.55, 0, 0, Math.PI * 2); g.fill();
      }
    } else {
      grd.addColorStop(0, '#050b17');
      grd.addColorStop(0.5, '#0d1a31');
      grd.addColorStop(0.78, '#243b5e');
      grd.addColorStop(0.92, '#4e5c7e');
      grd.addColorStop(1, '#a07d6a');
      g.fillStyle = grd; g.fillRect(0, 0, 1024, 512);
      for (let i = 0; i < 220; i++) {
        const y = (i * 97) % 290, x = (i * 613) % 1024;
        const a = 0.12 + ((i * 37) % 40) / 100;
        g.fillStyle = `rgba(${215 + (i % 4) * 10},${220 + (i % 5) * 7},255,${a})`;
        g.fillRect(x, y, 1, 1);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** 玻璃反射纹理：斜向天空/云带掠射反光，配合半透明玻璃形成真实幕墙质感（非假窗） */
function makeGlassReflectionTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grd = g.createLinearGradient(0, 0, 256, 256);
    grd.addColorStop(0, '#6c8ea8');
    grd.addColorStop(0.26, '#3d5f7b');
    grd.addColorStop(0.46, '#9ab6ca');
    grd.addColorStop(0.64, '#365872');
    grd.addColorStop(0.84, '#7799b2');
    grd.addColorStop(1, '#456884');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    // 低对比度柔和云影掠射（低辐射玻璃反射，避免卡通高亮条纹）
    for (let i = 0; i < 5; i++) {
      const y = i * 56 - 20;
      g.save();
      g.translate(128, y); g.rotate(-0.28);
      const cg = g.createLinearGradient(0, -16, 0, 16);
      cg.addColorStop(0, 'rgba(255,255,255,0)');
      cg.addColorStop(0.5, 'rgba(255,255,255,0.10)');
      cg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = cg; g.fillRect(-180, -16, 360, 32);
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function makeStoneTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#c8cbd0'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1600; i++) {
      g.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(70,80,95,.05)';
      g.fillRect((i * 73) % 256, (i * 137) % 256, 2, 2);
    }
    g.strokeStyle = 'rgba(90,100,115,.14)'; g.lineWidth = 1;
    for (let i = 0; i <= 256; i += 64) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(14, 14);
  return t;
}
function makeScreenTexture(kind: string, seed: number) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#102238'; g.fillRect(0, 0, 256, 128);
    const col = kind === 'code' ? '#5ce6aa' : kind === 'data' ? '#6cc8ff' : kind === 'design' ? '#f6b75c' : '#c4a6ff';
    g.fillStyle = col;
    for (let r = 0; r < 7; r++) {
      const w = 40 + ((seed * 37 + r * 53) % 170);
      g.globalAlpha = 0.35 + (r % 3) * 0.2;
      g.fillRect(14, 16 + r * 15, w, 5);
    }
    g.globalAlpha = 1;
    g.strokeStyle = col; g.lineWidth = 2;
    g.strokeRect(3, 3, 250, 122);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeDrone() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.26, 4, 8), mat(0xd8e6f2, { metalness: 0.7 }));
  body.rotation.x = Math.PI / 2; g.add(body);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.018, 0.12), mat(0x7cc8ff, { metalness: 0.6, emissive: 0x2d7cc0, emissiveIntensity: 0.25 }));
  g.add(wing);
  for (const sx of [-0.32, 0.32]) {
    const rotor = new THREE.Mesh(new THREE.RingGeometry(0.08, 0.12, 16), glowMat(0x7cc8ff, 0.65));
    rotor.rotation.x = Math.PI / 2; rotor.position.set(sx, 0.05, 0); g.add(rotor);
  }
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), glowMat(0x5ce6aa));
  beacon.position.set(0, -0.06, -0.14); g.add(beacon);
  return g;
}
/** 写实向 3D 动画职场角色（VRM 未加载时的占位）：正常人体比例、自然耳型、职业装，不用 Q 版大头 */
function makeChibi(seed: number) {
  const g = new THREE.Group();
  const hairCols = [0x26202b, 0x3a2a30, 0x1e293a, 0x4a3338, 0x2d2833, 0x22343f];
  const suits = [0x3c4c5c, 0x4a5360, 0x364654, 0x55606c, 0x3b4b58, 0x46515d];
  const shirts = [0xe6e9ed, 0xd7e4ec, 0xf0e8dd, 0xdde5e8];
  const skinMat = mat(0xf0d2bc, { roughness: 0.86 });
  const hairMat = mat(hairCols[seed % hairCols.length], { roughness: 0.78 });
  // 总高约 1.0，头身比 1:6.2
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.081, 20, 14), skinMat);
  head.scale.set(0.92, 1.06, 0.95);
  head.position.y = 0.915; g.add(head);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), skinMat);
    ear.scale.set(0.45, 1, 0.72);
    ear.position.set(sx * 0.076, 0.91, 0); g.add(ear);
  }
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.086, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
  hair.scale.set(0.94, 1.0, 0.98);
  hair.position.set(0, 0.928, -0.004); g.add(hair);
  const fringe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.03), hairMat);
  fringe.position.set(0, 0.955, 0.072); fringe.rotation.x = 0.2; g.add(fringe);
  for (const sx of [-0.03, 0.03]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), mat(0x28313c, { roughness: 0.2 }));
    eye.position.set(sx, 0.918, 0.073); g.add(eye);
  }
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.05, 8), skinMat);
  neck.position.y = 0.825; g.add(neck);
  const suitMat = mat(suits[seed % suits.length], { roughness: 0.82 });
  // 身体作为一个整体上下起伏（步态 bob），四肢挂在肩/髋枢轴上摆动，避免整人平移滑行
  const body = new THREE.Group(); g.add(body);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.19, 6, 12), suitMat);
  torso.scale.set(1, 1, 0.68);
  torso.position.y = 0.66; body.add(torso);
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.09, 0.012), mat(shirts[seed % shirts.length], { roughness: 0.9 }));
  collar.position.set(0, 0.72, 0.052); body.add(collar);
  const tie = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.09, 0.008), mat(0x5b6f86, { roughness: 0.7 }));
  tie.position.set(0, 0.68, 0.06); body.add(tie);
  const armPivots: THREE.Object3D[] = [];
  for (const sx of [-0.092, 0.092]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx, 0.73, 0.025); body.add(pivot);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.18, 5, 8), suitMat);
    arm.position.set(0, -0.09, 0); arm.rotation.x = -0.55; arm.rotation.z = sx * 0.12; pivot.add(arm);
    armPivots.push(pivot);
  }
  const legPivots: THREE.Object3D[] = [];
  for (const sx of [-0.038, 0.038]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx, 0.40, 0); body.add(pivot);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.36, 5, 8), mat(0x2d3846, { roughness: 0.88 }));
    leg.position.set(0, -0.18, 0); pivot.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.035, 0.09), mat(0x1c232c, { roughness: 0.7 }));
    shoe.position.set(0, -0.382, 0.02); pivot.add(shoe);
    legPivots.push(pivot);
  }
  g.userData.chibiParts = {
    body, lArm: armPivots[0], rArm: armPivots[1], lLeg: legPivots[0], rLeg: legPivots[1],
  };
  return g;
}

/** 每层不同办公设施：浅色室内，透玻璃可见 */
function buildFloorInterior(g: THREE.Group, y: number, floorIdx: number, w: number, d: number, ceilMat: THREE.MeshBasicMaterial) {
  const desk = mat(0xd6c4a8, { roughness: 0.65 });
  const metal = mat(0x8ea2b6, { metalness: 0.6, roughness: 0.32 });
  const screen = (kind: string, seed: number, sx: number, sy: number, sz: number, ww = 0.8, hh = 0.48) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), new THREE.MeshBasicMaterial({ map: makeScreenTexture(kind, seed) }));
    m.position.set(sx, sy, sz); g.add(m);
    return m;
  };
  const deskAt = (x: number, z: number, withScreen: boolean, kind: string, seed: number) => {
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.06, 0.55), desk);
    top.position.set(x, y + 0.54, z); g.add(top);
    for (const dx of [-0.52, 0.52]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.5, 0.05), metal);
      leg.position.set(x + dx, y + 0.27, z); g.add(leg);
    }
    if (withScreen) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.44, 0.04), mat(0x2b3c52));
      frame.position.set(x, y + 0.88, z - 0.16); g.add(frame);
      screen(kind, seed, x, y + 0.88, z - 0.135, 0.68, 0.38);
    }
  };
  const cabinet = (x: number, z: number, h = 1.35) => {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.55, h, 0.42), mat(0x6e839c, { roughness: 0.7 }));
    c.position.set(x, y + h / 2, z); g.add(c);
  };
  const bookshelf = (x: number, z: number) => {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.5, 0.32), mat(0x9a7c5e, { roughness: 0.8 }));
    s.position.set(x, y + 0.75, z); g.add(s);
    const colors = [0xe07a6f, 0x6fa8dc, 0xf0c47a, 0x74c69d, 0xb39ddb];
    for (let row = 0; row < 3; row++) {
      for (let b = 0; b < 6; b++) {
        const book = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.26 + (b % 3) * 0.04, 0.22), mat(colors[(row + b) % 5]));
        book.position.set(x - 0.33 + b * 0.13, y + 0.36 + row * 0.45, z + 0.18); g.add(book);
      }
    }
  };
  const serverRack = (x: number, z: number, seed: number) => {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.75, 0.62), mat(0x2c3d54, { metalness: 0.6, roughness: 0.35 }));
    r.position.set(x, y + 0.875, z); g.add(r);
    for (let k = 0; k < 8; k++) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.02), glowMat((seed + k) % 3 === 0 ? 0x5ce6aa : 0x6cc8ff, 0.75));
      led.position.set(x, y + 0.22 + k * 0.19, z + 0.32); g.add(led);
    }
  };
  // 浅色地毯 + 天花灯带（室内明亮，透玻璃才能看清）
  const carpet = new THREE.Mesh(new THREE.BoxGeometry(w - 0.3, 0.03, d - 0.3), mat(0xd5d8dc, { roughness: 0.95 }));
  carpet.position.set(0, y + 0.02, 0); g.add(carpet);
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(w - 0.6, 0.05, 0.14), ceilMat);
  ceil.position.set(0, y + FLOOR_H - 0.14, 0); g.add(ceil);
  const ceil2 = new THREE.Mesh(new THREE.BoxGeometry(w - 0.6, 0.05, 0.14), ceilMat);
  ceil2.position.set(0, y + FLOOR_H - 0.14, -d / 3); g.add(ceil2);

  switch (floorIdx) {
    case 0: // 7F 平台与连接
      serverRack(-1.7, -0.8, 1); serverRack(-0.9, -0.8, 2); serverRack(0.9, -0.8, 3); serverRack(1.7, -0.8, 4);
      screen('data', 7, 0, y + 1.65, -1.15, 2.4, 1.0);
      deskAt(0, 0.7, true, 'data', 11);
      break;
    case 1: // 6F 知识与学习
      bookshelf(-1.85, -1.0); bookshelf(-0.9, -1.0); bookshelf(1.6, -1.0);
      deskAt(-0.5, 0.65, true, 'normal', 21); deskAt(1.2, 0.65, true, 'normal', 22);
      screen('normal', 23, 0.3, y + 1.7, -1.25, 1.8, 0.8);
      break;
    case 2: // 5F 内容与资料
      cabinet(-1.9, -1.0); cabinet(-1.25, -1.0); cabinet(1.6, -1.0);
      deskAt(-0.6, 0.4, true, 'normal', 31); deskAt(1.0, 0.4, true, 'design', 32);
      screen('normal', 33, 0, y + 1.75, -1.3, 2.0, 0.85);
      break;
    case 3: // 4F 业务模式
      bookshelf(-1.9, -1.0);
      deskAt(-0.5, 0.5, true, 'design', 41); deskAt(1.2, 0.5, true, 'design', 42);
      screen('design', 43, 0.3, y + 1.75, -1.25, 2.2, 1.0);
      break;
    case 4: // 3F 工程与数据
      deskAt(-1.1, 0.55, true, 'code', 51); deskAt(1.1, 0.55, true, 'code', 52);
      screen('code', 53, 0, y + 1.75, -1.28, 2.6, 1.0);
      const whiteboard = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 0.04), mat(0xf2f5f8, { roughness: 0.85 }));
      whiteboard.position.set(1.8, y + 1.45, -0.2); whiteboard.rotation.y = -0.45; g.add(whiteboard);
      break;
    case 5: // 2F 协同与自动化
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.07, 16), desk);
      table.position.set(0, y + 0.65, 0.5); g.add(table);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.62, 8), metal);
      pillar.position.set(0, y + 0.32, 0.5); g.add(pillar);
      screen('data', 61, -0.9, y + 1.7, -1.25, 1.3, 0.8);
      screen('code', 62, 0.9, y + 1.7, -1.25, 1.3, 0.8);
      break;
    default: // 1F 办公总管
      const front = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.95, 0.5), mat(0x516a88, { metalness: 0.4 }));
      front.position.set(0, y + 0.48, -0.7); g.add(front);
      const frontLine = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.05, 0.05), glowMat(0x6cc8ff, 0.8));
      frontLine.position.set(0, y + 0.98, -0.44); g.add(frontLine);
      const sofa = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.35, 0.5), mat(0x7b8fa8, { roughness: 0.85 }));
      sofa.position.set(1.3, y + 0.2, 0.8); g.add(sofa);
      screen('data', 71, -1.3, y + 1.7, -1.3, 1.6, 0.9);
      break;
  }
}

export function createWorkforceTowerScene(opts: TowerSceneOptions): TowerSceneController {
  const { host, labelHost, vrmBase = '/vrm/', vrmBuffers = null, floors = [], onSelectFloor, onHoverFloor } = opts;
  let liveFloors: TowerFloor[] = floors.slice();
  const floorStatus = (f: TowerFloor | undefined): TowerAgent['status'] => {
    const list = f?.agents || [];
    if (list.some((a) => a.status === 'amber')) return 'amber';
    if (list.some((a) => a.status === 'green')) return 'green';
    if (list.some((a) => a.status === 'blue')) return 'blue';
    return 'gray';
  };
  const hasLiveActivity = (list: TowerFloor[]): boolean => list.some((f) => (
    (f.running || 0) + (f.waiting || 0) > 0
    || (f.tasks || []).length > 0
    || (f.agents || []).some((a) => a.status !== 'gray')
  ));
  /** 活动度：有任务 = 1（全速），全楼待命 = 0.55（园区仍保持低速巡航/散步，不冻结画面） */
  let activityTarget = hasLiveActivity(liveFloors) ? 1 : 0.55;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xcfe4f5);
  scene.fog = new THREE.FogExp2(0xd6e9f7, 0.0055);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
  host.appendChild(renderer.domElement);

  // 天空穹顶：白天晴空 / 夜景深空，同时作为 PMREM 环境反射源
  const skyTex = makeSkyTexture(false);
  const skyTexDay = makeSkyTexture(true);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(140, 32, 20), new THREE.MeshBasicMaterial({ map: skyTexDay, side: THREE.BackSide, fog: false }));
  scene.add(sky);
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 20), new THREE.MeshBasicMaterial({ map: skyTexDay, side: THREE.BackSide })));
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    pmrem.dispose();
  } catch { /* IBL 失败不阻断 */ }

  const hemi = new THREE.HemisphereLight(0xd4e8fa, 0x6e7d8c, 1.35); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d8, 1.7);
  sun.position.set(-16, 32, 20); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -22; sun.shadow.camera.right = 22;
  sun.shadow.camera.top = 34; sun.shadow.camera.bottom = -8;
  scene.add(sun);
  const atriumWarm = new THREE.PointLight(0xffd9a0, 10, 24, 1.3); atriumWarm.position.set(0, 4.5, 4); scene.add(atriumWarm);
  const plazaLight = new THREE.PointLight(0xffe1c0, 6, 22, 1.5); plazaLight.position.set(0, 3.2, 11); scene.add(plazaLight);

  const glassTex = makeGlassReflectionTexture();
  const stoneTex = makeStoneTexture();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), mat(0x8f9ca9, { map: stoneTex, roughness: 0.78, metalness: 0.05 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; ground.receiveShadow = true; scene.add(ground);

  const building = new THREE.Group(); scene.add(building);
  const silver = mat(0x9aa7b4, { metalness: 0.8, roughness: 0.34 });
  const finMat = mat(0x7d8c9b, { metalness: 0.85, roughness: 0.36 });
  const darkMetal = mat(0x2b3948, { metalness: 0.72, roughness: 0.4 });
  const slabMat = mat(0x9da8b3, { roughness: 0.82, metalness: 0.04 });
  const coreMat = mat(0x8c98a5, { roughness: 0.9, metalness: 0.02 });
  const ceilMat = glowMat(0xfff2d4, 0.85);

  /** 透明玻璃幕墙材质：半透明 + 掠射反光 + 清漆，不遮挡室内 */
  function makeGlassMat(opacity = 0.42) {
    return new THREE.MeshPhysicalMaterial({
      color: 0x436b88, map: glassTex, transparent: true, opacity, roughness: 0.08,
      metalness: 0.18, clearcoat: 0.85, clearcoatRoughness: 0.08,
      envMapIntensity: 0.95, side: THREE.DoubleSide, depthWrite: false,
    });
  }
  const glass = makeGlassMat(0.42);
  const glassLight = makeGlassMat(0.32);
  const glassMats = [glass, glassLight];

  const floorWindows: { mesh: THREE.Mesh; base: number; phase: number; floorIdx?: number }[] = [];
  const dataStreams: { mesh: THREE.Mesh; minY: number; maxY: number; phase: number; speed: number }[] = [];
  const beacons: { mesh: THREE.Mesh; phase: number }[] = [];
  const floorCount = Math.max(7, Math.ceil(floors.length / 2));

  /** 一段透明玻璃体量：玻璃皮 + 银白竖向遮阳格栅 + 金属角柱 + 分层楼板横梁 */
  function addGlassVolume(
    parent: THREE.Group, x: number, y: number, z: number,
    w: number, h: number, d: number, segFloors: number,
    opts: { lobby?: boolean; denseFins?: boolean; glassMat?: THREE.MeshPhysicalMaterial } = {},
  ) {
    const sg = new THREE.Group();
    sg.position.set(x, y, z);
    parent.add(sg);
    const gmat = opts.glassMat || glass;
    // 玻璃外壳（四面通透，无假窗贴图）
    const skin = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), gmat);
    skin.position.y = h / 2; sg.add(skin);
    // 四角金属立柱
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, h, 0.14), silver);
      col.position.set(sx * (w / 2 - 0.07), h / 2, sz * (d / 2 - 0.07)); sg.add(col);
    }
    // 银白竖向遮阳格栅（参考抖音成都总部 / 腾讯腾云中心外立面）
    const step = opts.denseFins === false ? 0.72 : 0.46;
    const nx = Math.floor((w - 0.3) / step);
    for (let i = 0; i <= nx; i++) {
      const fx = -w / 2 + 0.15 + i * ((w - 0.3) / Math.max(nx, 1));
      for (const s of [1, -1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.055, h, 0.16), finMat);
        fin.position.set(fx, h / 2, s * (d / 2 + 0.06)); sg.add(fin);
      }
    }
    const nz = Math.floor((d - 0.3) / step);
    for (let i = 0; i <= nz; i++) {
      const fz = -d / 2 + 0.15 + i * ((d - 0.3) / Math.max(nz, 1));
      for (const s of [1, -1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.16, h, 0.055), finMat);
        fin.position.set(s * (w / 2 + 0.06), h / 2, fz); sg.add(fin);
      }
    }
    // 楼板 + 外圈金属横梁（透玻璃可见真实楼板厚度）
    for (let f = 0; f < segFloors; f++) {
      const fy = (opts.lobby ? LOBBY_H : 0) + f * FLOOR_H;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, 0.14, d - 0.06), slabMat);
      slab.position.y = fy; slab.receiveShadow = true; sg.add(slab);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.12, d + 0.14), silver);
      trim.position.y = fy; sg.add(trim);
      // 深色层间金属压条：玻璃幕墙横向节奏，避免一整片发白
      const spandrel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.16, d + 0.04), darkMetal);
      spandrel.position.y = fy - 0.16; sg.add(spandrel);
    }
    // 顶檐 + 女儿墙压顶（建筑实景轮廓，避免无收边的裸玻璃盒）
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.34, 0.20, d + 0.34), silver);
    roof.position.y = h + 0.10; roof.castShadow = true; sg.add(roof);
    for (const s of [-1, 1]) {
      const parapetX = new THREE.Mesh(new THREE.BoxGeometry(w + 0.34, 0.28, 0.12), finMat);
      parapetX.position.set(0, h + 0.32, s * (d / 2 + 0.11)); sg.add(parapetX);
      const parapetZ = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, d + 0.34), finMat);
      parapetZ.position.set(s * (w / 2 + 0.11), h + 0.32, 0); sg.add(parapetZ);
    }
    return sg;
  }

  /** 主塔：三段对称退台的玻璃体量，中心严格垂直对齐（不偏心出挑，竖线平行不显歪） */
  interface TowerSegSpec { floors: number; width: number; depth: number; dx: number; dz: number }
  const MAIN_SEGS: TowerSegSpec[] = [
    { floors: 3, width: TOWER_W + 0.5, depth: TOWER_D + 0.2, dx: 0, dz: 0 },
    { floors: 2, width: TOWER_W - 0.2, depth: TOWER_D - 0.1, dx: 0, dz: 0 },
    { floors: 2, width: TOWER_W - 1.0, depth: TOWER_D - 0.5, dx: 0, dz: 0 },
  ];
  const mainG = new THREE.Group(); building.add(mainG);
  const metas: { y: number; segW: number; cx: number }[] = [];
  let floorCursor = 0;
  let segY = 0;
  MAIN_SEGS.forEach((seg, si) => {
    const segH = (si === 0 ? LOBBY_H : 0) + seg.floors * FLOOR_H;
    const cx = MAIN_X + seg.dx, cz = seg.dz;
    const sg = addGlassVolume(mainG, cx, segY, cz, seg.width, segH, seg.depth, seg.floors, { lobby: si === 0 });
    // 中央混凝土核心筒（给通透玻璃提供纵深，避免空盒子感）
    const coreH = (si === 0 ? LOBBY_H : 0) + seg.floors * FLOOR_H;
    const core = new THREE.Mesh(new THREE.BoxGeometry(1.15, coreH, 1.35), coreMat);
    core.position.set(0, coreH / 2, -0.3); sg.add(core);
    if (si === 0) {
      // 首层挑高大堂：暖木天花 + 接待台 + 雨棚
      const wood = mat(0xc9a578, { roughness: 0.75 });
      const lobbyCeil = new THREE.Mesh(new THREE.BoxGeometry(seg.width - 0.5, 0.14, seg.depth - 0.5), wood);
      lobbyCeil.position.set(0, LOBBY_H - 0.2, 0); sg.add(lobbyCeil);
      const lobbyLamp = new THREE.Mesh(new THREE.BoxGeometry(seg.width - 1.4, 0.05, 0.12), glowMat(0xffe6c0, 0.9));
      lobbyLamp.position.set(0, LOBBY_H - 0.3, 0.1); sg.add(lobbyLamp);
      const desk = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.95, 0.55), mat(0x7b8fa8, { metalness: 0.35 }));
      desk.position.set(0, 0.48, 0.9); sg.add(desk);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 1.5), silver);
      canopy.position.set(0, 3.2, seg.depth / 2 + 0.75); sg.add(canopy);
    }
    const bodyH = (si === 0 ? LOBBY_H : 0) === 0 ? segH : segH - LOBBY_H;
    const bandY0 = segH - bodyH;
    for (let f = 0; f < seg.floors; f++) {
      const y = bandY0 + f * FLOOR_H;
      const floorIdx = floors.length - 1 - floorCursor;
      floorCursor++;
      if (seg.width < TOWER_W - 0.5) {
        // 退台高区：高管稀疏布局
        const dsk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.06, 0.7), mat(0xd6c4a8, { roughness: 0.65 }));
        dsk.position.set(0, y + 0.54, 0.4); sg.add(dsk);
        for (const dx of [-0.6, 0.6]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.5, 0.05), mat(0x8ea2b6, { metalness: 0.6 }));
          leg.position.set(dx, y + 0.27, 0.4); sg.add(leg);
        }
        const bigScreen = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.9), new THREE.MeshBasicMaterial({ map: makeScreenTexture('data', floorIdx * 7 + si) }));
        bigScreen.position.set(0, y + 1.7, -seg.depth / 2 + 0.12); sg.add(bigScreen);
        const plant = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), mat(0x3b8a5c, { roughness: 0.9 }));
        plant.position.set(seg.width / 2 - 0.45, y + 0.42, -seg.depth / 2 + 0.5); sg.add(plant);
      } else {
        buildFloorInterior(sg, y, floorIdx, seg.width, seg.depth, ceilMat);
      }
      const floor = floors[floorIdx];
      const st = floor && (floor.agents || []).some((a) => a.status === 'amber') ? 'amber'
        : floor && (floor.agents || []).some((a) => a.status === 'green') ? 'green'
        : floor && (floor.agents || []).some((a) => a.status === 'blue') ? 'blue' : 'gray';
      // 楼层状态细条挂在楼板边梁上（不遮窗）
      const stBar = new THREE.Mesh(new THREE.BoxGeometry(seg.width - 0.7, 0.035, 0.03), glowMat(STATUS_COLOR[st], 0.85));
      stBar.position.set(0, y + FLOOR_H - 0.16, seg.depth / 2 + 0.11); sg.add(stBar);
      floorWindows.push({ mesh: stBar, base: STATUS_COLOR[st], phase: f * 0.8 + si, floorIdx });
      metas.unshift({ y: segY + y + FLOOR_H / 2, segW: seg.width, cx });
    }
    // 退台露台：浅石材女儿墙 + 局部绿化（不用整片绿板）
    const terrace = new THREE.Mesh(new THREE.BoxGeometry(seg.width + 0.4, 0.12, seg.depth + 0.4), silver);
    terrace.position.y = segH + 0.26; sg.add(terrace);
    const terraceLawn = new THREE.Mesh(new THREE.PlaneGeometry(seg.width - 1.2, 0.8), mat(0x3f8a56, { roughness: 0.92 }));
    terraceLawn.rotation.x = -Math.PI / 2;
    terraceLawn.position.set(0, segH + 0.33, seg.depth / 2 - 0.55); sg.add(terraceLawn);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), mat(0x2f7c4c, { roughness: 0.92 }));
      b.scale.y = 0.75;
      b.position.set(-seg.width / 2 + 0.8 + i * (seg.width - 1.6) / 2, segH + 0.48, seg.depth / 2 - 0.55);
      sg.add(b);
    }
    // 局部纵向数据流光（细线，不遮窗）
    for (let c = 1; c <= 3; c++) {
      const stream = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.65, 0.02), glowMat(0x6cc8ff, 0.45));
      stream.position.set(-seg.width / 2 + c * (seg.width / 4), bandY0 + 1.2, seg.depth / 2 + 0.14);
      sg.add(stream);
      dataStreams.push({ mesh: stream, minY: bandY0 + 0.5, maxY: bandY0 + bodyH - 0.5, phase: c * 1.1 + si, speed: 2.6 + c * 0.5 });
    }
    segY += segH;
  });
  const topSeg = MAIN_SEGS[MAIN_SEGS.length - 1];
  // 主塔屋顶花园 + 玻璃机房
  const roofLawn = new THREE.Mesh(new THREE.PlaneGeometry(topSeg.width - 0.7, topSeg.depth - 0.7), mat(0x4a9860, { roughness: 0.92 }));
  roofLawn.rotation.x = -Math.PI / 2; roofLawn.position.set(MAIN_X + topSeg.dx, segY + 0.24, topSeg.dz); mainG.add(roofLawn);
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(topSeg.width * 0.42, 0.9, topSeg.depth * 0.4), glassLight);
  penthouse.position.set(MAIN_X + topSeg.dx, segY + 0.7, topSeg.dz); mainG.add(penthouse);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), glowMat(0xf0c47a));
  beacon.position.set(MAIN_X + topSeg.dx + topSeg.width / 2 - 0.4, segY + 1.5, topSeg.dz + topSeg.depth / 2 - 0.4);
  mainG.add(beacon); beacons.push({ mesh: beacon, phase: 0 });

  /** 东翼：错动低层玻璃体量（4 层，与主塔高度不同，打破双子对称） */
  const eastG = new THREE.Group(); building.add(eastG);
  const eastBaseH = LOBBY_H + FLOOR_H * 2;
  const eastSeg0 = addGlassVolume(eastG, EAST_X, 0, -0.2, 5.0, eastBaseH, 4.0, 2, { lobby: true, glassMat: glassLight });
  const eastCore = new THREE.Mesh(new THREE.BoxGeometry(0.9, eastBaseH, 1.1), coreMat);
  eastCore.position.set(0, eastBaseH / 2, -0.2); eastSeg0.add(eastCore);
  for (let f = 0; f < 2; f++) {
    const y = LOBBY_H + f * FLOOR_H;
    buildFloorInterior(eastSeg0, y, Math.min(floors.length - 1, 4 + f), 5.0, 4.0, ceilMat);
    const stBar = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.035, 0.03), glowMat(STATUS_COLOR.blue, 0.8));
    stBar.position.set(0, y + FLOOR_H - 0.16, 2.08); eastSeg0.add(stBar);
    floorWindows.push({ mesh: stBar, base: STATUS_COLOR.blue, phase: f + 4, floorIdx: Math.min(floors.length - 1, 4 + f) });
  }
  const eastUpperH = FLOOR_H * 2;
  const eastSeg1 = addGlassVolume(eastG, EAST_X - 0.5, eastBaseH, -0.8, 4.3, eastUpperH, 3.6, 2, { glassMat: glassLight });
  for (let f = 0; f < 2; f++) {
    const y = f * FLOOR_H;
    buildFloorInterior(eastSeg1, y, Math.min(floors.length - 1, 2 + f), 4.3, 3.6, ceilMat);
    const stBar = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.035, 0.03), glowMat(STATUS_COLOR.green, 0.8));
    stBar.position.set(0, y + FLOOR_H - 0.16, 1.88); eastSeg1.add(stBar);
    floorWindows.push({ mesh: stBar, base: STATUS_COLOR.green, phase: f + 8, floorIdx: Math.min(floors.length - 1, 2 + f) });
  }
  const eastRoofLawn = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 2.8), mat(0x4a9860, { roughness: 0.92 }));
  eastRoofLawn.rotation.x = -Math.PI / 2; eastRoofLawn.position.set(EAST_X - 0.5, eastBaseH + eastUpperH + 0.24, -0.8); eastG.add(eastRoofLawn);
  const eastBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), glowMat(0x6cc8ff));
  eastBeacon.position.set(EAST_X - 0.5, eastBaseH + eastUpperH + 1.0, -0.8); eastG.add(eastBeacon);
  beacons.push({ mesh: eastBeacon, phase: 2 });

  /** 中央通透中庭 + 白色悬挑雨棚（参考抖音成都总部共享大堂） */
  const atriumX = 0.7, atriumW = 5.2, atriumD = 4.0, atriumH = LOBBY_H + FLOOR_H * 2;
  const atrium = new THREE.Group(); atrium.position.set(atriumX, 0, 0.6); building.add(atrium);
  const atriumGlass = new THREE.Mesh(new THREE.BoxGeometry(atriumW, atriumH, atriumD), glassLight);
  atriumGlass.position.y = atriumH / 2; atrium.add(atriumGlass);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.16, atriumH, 0.16), silver);
    col.position.set(sx * (atriumW / 2 - 0.08), atriumH / 2, sz * (atriumD / 2 - 0.08)); atrium.add(col);
  }
  for (let i = 0; i <= 10; i++) {
    const fx = -atriumW / 2 + 0.2 + i * ((atriumW - 0.4) / 10);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, atriumH, 0.16), finMat);
    fin.position.set(fx, atriumH / 2, atriumD / 2 + 0.06); atrium.add(fin);
  }
  // 中庭内夹层 + 青绿色飘带栏杆 + 暖木天花
  const mezz = new THREE.Mesh(new THREE.BoxGeometry(atriumW - 0.3, 0.14, atriumD - 0.3), slabMat);
  mezz.position.y = LOBBY_H; atrium.add(mezz);
  const ribbon = new THREE.Mesh(new THREE.BoxGeometry(atriumW - 0.6, 0.36, 0.06), mat(0x2ba9a6, { roughness: 0.45, metalness: 0.25 }));
  ribbon.position.set(0, LOBBY_H + 0.25, atriumD / 2 - 0.35); atrium.add(ribbon);
  const atriumCeil = new THREE.Mesh(new THREE.BoxGeometry(atriumW - 0.5, 0.12, atriumD - 0.5), mat(0xd6b68c, { roughness: 0.75 }));
  atriumCeil.position.y = atriumH - 0.2; atrium.add(atriumCeil);
  for (let i = -2; i <= 2; i++) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, atriumD - 1.2), glowMat(0xffe8c4, 0.85));
    lamp.position.set(i * 0.9, atriumH - 0.3, 0); atrium.add(lamp);
  }
  // 白色大悬挑雨棚 + 两座深色斜撑
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(atriumW + 1.4, 0.52, atriumD + 1.6), silver);
  canopy.position.set(atriumX, atriumH + 0.45, 0.9); canopy.castShadow = true; building.add(canopy);
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, atriumH, 8), darkMetal);
    leg.position.set(atriumX + sx * (atriumW / 2 - 0.1), atriumH / 2, atriumD / 2 + 0.9);
    building.add(leg);
  }

  // 园区入口广场、绿毯台阶、镜面水池与访客玻璃盒
  const plazaMat = mat(0xb7bec6, { roughness: 0.75, metalness: 0.04 });
  const plaza = new THREE.Mesh(new THREE.BoxGeometry(28, 0.12, 20), plazaMat);
  plaza.position.set(0, 0.02, 4); plaza.receiveShadow = true; scene.add(plaza);
  const lawnMat = mat(0x4f7d58, { roughness: 0.95, metalness: 0.01 });
  const walkMat = mat(0xe0e2e5, { roughness: 0.72, metalness: 0.05 });
  // 微微抬升的入口绿毯台阶（参考成都总部下沉绿植庭院）
  for (let st = 0; st < 4; st++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(8.2 - st * 0.5, 0.14, 0.62), walkMat);
    step.position.set(atriumX, 0.09 + st * 0.12, 8.2 - st * 0.62); scene.add(step);
    const led = new THREE.Mesh(new THREE.BoxGeometry(8.1 - st * 0.5, 0.03, 0.04), glowMat(0xffd9a0, 0.8));
    led.position.set(atriumX, 0.1 + st * 0.12, 8.52 - st * 0.62); scene.add(led);
    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.55), lawnMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(atriumX + sx * (4.5 - st * 0.25), 0.17 + st * 0.12, 8.2 - st * 0.62);
      scene.add(strip);
    }
  }
  for (const [lx, lz, lw, ld] of [[-9.5, 12.5, 7, 4.5], [9.5, 12.5, 7, 4.5], [0, 15.8, 20, 3.2]]) {
    const lawn = new THREE.Mesh(new THREE.PlaneGeometry(lw, ld), lawnMat);
    lawn.rotation.x = -Math.PI / 2; lawn.position.set(lx, 0.10, lz); lawn.receiveShadow = true; scene.add(lawn);
  }
  for (const [wx, wz, ww, wd] of [[0, 14.1, 22, 0.85], [-4.6, 10.5, 0.7, 8], [5.6, 10.5, 0.7, 8]]) {
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(ww, wd), walkMat);
    walk.rotation.x = -Math.PI / 2; walk.position.set(wx, 0.115, wz); walk.receiveShadow = true; scene.add(walk);
  }
  // 镜面浅水池
  const poolRim = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 2.2), walkMat);
  poolRim.position.set(0, 0.09, 12.3); scene.add(poolRim);
  const pool = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.06, 1.8), new THREE.MeshStandardMaterial({
    color: 0x6fa9c9, emissive: 0x1d5c9c, emissiveIntensity: 0.12, roughness: 0.05, metalness: 0.65,
  }));
  pool.position.set(0, 0.18, 12.3); scene.add(pool);
  // 玻璃访客中心 + 金属格栅
  const visitor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.0, 2.6), glass);
  visitor.position.set(-10.0, 1.1, 9.6); scene.add(visitor);
  const visitorRoof = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.14, 2.9), silver);
  visitorRoof.position.set(-10.0, 2.16, 9.6); scene.add(visitorRoof);
  for (let i = 0; i < 7; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.055, 2.0, 0.12), finMat);
    fin.position.set(-11.9 + i * 0.63, 1.1, 10.94); scene.add(fin);
  }
  // 景观树阵（树干 + 分层树冠，避免纯球塑料感）
  const trunkMat = mat(0x5c4b3c, { roughness: 0.95 });
  const canopyMat = mat(0x3a6746, { roughness: 0.96 });
  const canopyLight = mat(0x57855c, { roughness: 0.96 });
  /** 写实行道树：分叉树干 + 多层不规则多边形树冠（不用圆球糖葫芦） */
  function makeTree(scale = 1) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.045 * scale, 0.085 * scale, 1.25 * scale, 7), trunkMat);
    trunk.position.y = 0.62 * scale; g.add(trunk);
    for (let b = 0; b < 3; b++) {
      const a = b * 2.1 + 0.4;
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * scale, 0.036 * scale, 0.55 * scale, 5), trunkMat);
      branch.position.set(Math.cos(a) * 0.14 * scale, 1.12 * scale, Math.sin(a) * 0.14 * scale);
      branch.rotation.z = -Math.cos(a) * 0.45; branch.rotation.x = Math.sin(a) * 0.45;
      g.add(branch);
    }
    const clusters: Array<[number, number, number, number, boolean]> = [
      [0, 1.62, 0, 0.52, false], [-0.28, 1.42, 0.14, 0.38, true],
      [0.30, 1.48, -0.12, 0.36, false], [0.06, 1.84, 0.10, 0.32, true],
      [-0.18, 1.72, -0.24, 0.30, false],
    ];
    clusters.forEach(([x, y, z, r, light], i) => {
      const leaf = new THREE.Mesh(new THREE.DodecahedronGeometry(r * scale, 0), light ? canopyLight : canopyMat);
      leaf.position.set(x * scale, y * scale, z * scale);
      leaf.scale.set(1 + (i % 3) * 0.12, 0.72 + (i % 2) * 0.12, 0.95);
      leaf.rotation.set(i * 0.7, i * 1.3, i * 0.4);
      g.add(leaf);
    });
    return g;
  }
  for (const [tx, tz, sc] of [
    [-11.2, 13.6, 1], [-8.0, 14.2, 0.9], [8.0, 14.2, 0.95], [11.2, 13.6, 1],
    [-6.5, 16.2, 0.85], [6.5, 16.2, 0.85], [-11.8, 6.5, 0.85], [11.5, 6.2, 0.9],
  ] as Array<[number, number, number]>) {
    const t = makeTree(sc); t.position.set(tx, 0.1, tz); scene.add(t);
  }
  // 园区路灯（细杆 + 暖白灯头）
  for (const sx of [-7.2, 7.2]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 2.4, 6), silver);
    pole.position.set(sx, 1.2, 10.4); scene.add(pole);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), glowMat(0xffe8c4));
    bulb.position.set(sx, 2.44, 10.4); scene.add(bulb);
  }

  // =====================================================================
  // 园区街区：市政街道（主干道 + 次干道 + 斑马线 + 车流）+ 产业楼群 + 商业商城
  // =====================================================================
  const asphaltMat = mat(0x434e5b, { roughness: 0.92, metalness: 0.02 });
  const sidewalkMat = mat(0xd4d9df, { roughness: 0.8 });
  const curbMat = mat(0xb4bcc5, { roughness: 0.78 });
  const roadLineMat = glowMat(0xf2f5f8, 0.85);
  const streetBulbs: THREE.Mesh[] = [];

  function makeSignTexture(text: string, accent: string, fg = '#e8eef4') {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      // 深灰拉丝金属门头 + 细强调线，去掉高饱和卡通色块
      g.fillStyle = '#26323e'; g.fillRect(0, 0, 512, 128);
      g.fillStyle = accent; g.fillRect(0, 0, 512, 8);
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2;
      g.strokeRect(2, 10, 508, 116);
      g.font = '600 54px "Microsoft YaHei", system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = fg; g.fillText(text, 256, 70);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function addSign(text: string, bg: string, x: number, y: number, z: number, w: number, h: number, rotY = 0) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: makeSignTexture(text, bg), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.rotation.y = rotY; scene.add(m);
    return m;
  }
  function addRoad(x: number, z: number, w: number, d: number, axis: 'x' | 'z') {
    const road = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), asphaltMat);
    road.position.set(x, 0.015, z); road.receiveShadow = true; scene.add(road);
    const sw = 1.3;
    if (axis === 'x') {
      for (const s of [-1, 1]) {
        const walk = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, sw), sidewalkMat);
        walk.position.set(x, 0.04, z + s * (d / 2 + sw / 2)); scene.add(walk);
        const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.13, 0.1), curbMat);
        curb.position.set(x, 0.06, z + s * (d / 2 + 0.05)); scene.add(curb);
      }
      for (let px = x - w / 2 + 1.5; px < x + w / 2 - 1.5; px += 3.4) {
        const dash = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.11), roadLineMat);
        dash.rotation.x = -Math.PI / 2; dash.position.set(px, 0.052, z); scene.add(dash);
      }
    } else {
      for (const s of [-1, 1]) {
        const walk = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.1, d), sidewalkMat);
        walk.position.set(x + s * (w / 2 + sw / 2), 0.04, z); scene.add(walk);
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.13, d), curbMat);
        curb.position.set(x + s * (w / 2 + 0.05), 0.06, z); scene.add(curb);
      }
      for (let pz = z - d / 2 + 1.5; pz < z + d / 2 - 1.5; pz += 3.4) {
        const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 1.6), roadLineMat);
        dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.052, pz); scene.add(dash);
      }
    }
  }
  function addCrosswalk(cx: number, cz: number, axis: 'x' | 'z', width = 4.6) {
    for (let i = -3; i <= 3; i++) {
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(axis === 'x' ? 0.42 : width, axis === 'x' ? width : 0.42), roadLineMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(cx + (axis === 'x' ? i * 0.72 : 0), 0.056, cz + (axis === 'z' ? i * 0.72 : 0));
      scene.add(stripe);
    }
  }
  function addStreetLamp(x: number, z: number) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 3.3, 6), silver);
    pole.position.set(x, 1.65, z); scene.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 0.05), silver);
    arm.position.set(x + 0.3, 3.28, z); scene.add(arm);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), glowMat(0xffe8c4));
    bulb.position.set(x + 0.6, 3.22, z); scene.add(bulb);
    streetBulbs.push(bulb);
  }
  function addTree(x: number, z: number, scale = 1) {
    const t = makeTree(scale); t.position.set(x, 0.08, z); scene.add(t);
  }

  // 主干道（园区南侧）+ 两条次干道（东西侧）+ 北侧横向支路
  addRoad(0, 20.5, 86, 6.0, 'x');
  addRoad(-15.2, -2, 4.6, 45, 'z');
  addRoad(13.4, -2, 4.6, 45, 'z');
  addRoad(0, -8.6, 86, 4.2, 'x');
  addCrosswalk(0.7, 20.5, 'x');
  addCrosswalk(-15.2, 6.5, 'z');
  addCrosswalk(13.4, 6.5, 'z');
  for (const lx of [-28, -20, -8, 0, 8, 20, 28]) addStreetLamp(lx, 17.0);
  for (const lz of [-16, -6, 4, 13]) { addStreetLamp(-12.2, lz); addStreetLamp(16.4, lz); }
  // 南侧前景：中央绿化隔离带 + 非机动车道 + 路侧停车位，补齐近景城市街景
  const median = new THREE.Mesh(new THREE.BoxGeometry(86, 0.14, 1.6), lawnMat);
  median.position.set(0, 0.07, 25.0); scene.add(median);
  const medianCurb = new THREE.Mesh(new THREE.BoxGeometry(86, 0.17, 1.85), curbMat);
  medianCurb.position.set(0, 0.06, 25.0); scene.add(medianCurb);
  const bikeLane = new THREE.Mesh(new THREE.BoxGeometry(86, 0.05, 1.5), mat(0x3b6e79, { roughness: 0.85 }));
  bikeLane.position.set(0, 0.03, 26.6); scene.add(bikeLane);
  for (let px = -40; px <= 40; px += 8) addTree(px, 25.0, 0.72);
  for (let px = -34; px <= 34; px += 11) addStreetLamp(px, 25.0);
  const parking = new THREE.Mesh(new THREE.BoxGeometry(86, 0.05, 4.2), asphaltMat);
  parking.position.set(0, 0.02, 29.6); scene.add(parking);
  for (let px = -36; px <= 36; px += 3.2) {
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 3.8), roadLineMat);
    bay.rotation.x = -Math.PI / 2; bay.position.set(px, 0.052, 29.6); scene.add(bay);
  }

  // 街道车流（缓慢循环，车头灯/尾灯双编码）
  function makeCar(color: number) {
    const g = new THREE.Group();
    const paint = mat(color, { metalness: 0.65, roughness: 0.24 });
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.28, 0.82), paint);
    lower.position.y = 0.28; g.add(lower);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.8), paint);
    hood.position.set(0.58, 0.45, 0); g.add(hood);
    const trunk = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.8), paint);
    trunk.position.set(-0.72, 0.45, 0); g.add(trunk);
    // 倾斜风挡与车顶：低矮流线轮廓，避免方块玩具车
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.34, 0.72), mat(0x253544, { metalness: 0.35, roughness: 0.12 }));
    cabin.position.set(-0.08, 0.58, 0); cabin.scale.set(1, 1, 0.96); g.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.05, 0.7), paint);
    roof.position.set(-0.12, 0.76, 0); g.add(roof);
    for (const sx of [-0.58, 0.58]) for (const sz of [-0.41, 0.41]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 14), mat(0x1f272f, { roughness: 0.95 }));
      wheel.rotation.x = Math.PI / 2; wheel.position.set(sx, 0.15, sz); g.add(wheel);
    }
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 0.18), glowMat(0xfff1cc, 0.85));
    head.position.set(0.96, 0.33, 0.26); g.add(head);
    const head2 = head.clone(); head2.position.z = -0.26; g.add(head2);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 0.18), glowMat(0xd84444, 0.85));
    tail.position.set(-0.96, 0.33, 0.26); g.add(tail);
    const tail2 = tail.clone(); tail2.position.z = -0.26; g.add(tail2);
    return g;
  }
  const cars: { mesh: THREE.Group; axis: 'x' | 'z'; lane: number; dir: 1 | -1; speed: number; span: [number, number] }[] = [];
  for (const [color, lane, dir, speed] of [
    [0xe6eef5, 19.3, 1, 2.2], [0x5c7ea6, 21.7, -1, 1.9], [0xd8a87a, 19.3, 1, 1.5],
  ] as Array<[number, number, 1 | -1, number]>) {
    const c = makeCar(color); c.rotation.y = dir === 1 ? 0 : Math.PI; scene.add(c);
    cars.push({ mesh: c, axis: 'x', lane, dir, speed, span: [-42, 42] });
  }
  for (const [lane, dir] of [[-14.0, 1], [-16.4, -1]] as Array<[number, 1 | -1]>) {
    const c = makeCar(0xc8d2dc); c.rotation.y = dir === 1 ? -Math.PI / 2 : Math.PI / 2; scene.add(c);
    cars.push({ mesh: c, axis: 'z', lane, dir, speed: 1.6, span: [-24, 20] });
  }

  /** 产业楼：透明玻璃研发体量 + 金属格栅 + 屋顶设备/光伏 + 门头标识 */
  function addIndustryBuilding(
    x: number, z: number, w: number, d: number, floors: number,
    label: string, accent: string,
  ) {
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    const h = LOBBY_H + floors * FLOOR_H;
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.55, d + 0.3), mat(0x9aa7b4, { roughness: 0.8 }));
    plinth.position.y = 0.27; g.add(plinth);
    const body = addGlassVolume(g, 0, 0.55, 0, w, h - 0.55, d, floors, { lobby: true, glassMat: glass });
    const core = new THREE.Mesh(new THREE.BoxGeometry(1.0, h - 0.55, 1.2), coreMat);
    core.position.set(0, (h - 0.55) / 2, -0.2); body.add(core);
    for (let f = 0; f < floors; f++) {
      const y = LOBBY_H + f * FLOOR_H;
      const desk = new THREE.Mesh(new THREE.BoxGeometry(w - 1.8, 0.06, 0.55), mat(0xd6c4a8, { roughness: 0.65 }));
      desk.position.set(0, y + 0.54, 0.6); body.add(desk);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.8), new THREE.MeshBasicMaterial({ map: makeScreenTexture(f % 2 ? 'code' : 'data', f + Math.round(x)) }));
      scr.position.set(0, y + 1.6, -d / 2 + 0.14); body.add(scr);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w - 0.8, 0.04, 0.12), ceilMat);
      strip.position.set(0, y + FLOOR_H - 0.15, 0); body.add(strip);
    }
    // 屋顶光伏板 + 空调机组
    const pv = new THREE.Mesh(new THREE.BoxGeometry(w - 2, 0.08, d - 2.2), mat(0x284b6e, { metalness: 0.5, roughness: 0.25 }));
    pv.position.set(0, h + 0.34, -0.3); g.add(pv);
    for (const sx of [-1, 1]) {
      const hvac = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.8), silver);
      hvac.position.set(sx * (w / 2 - 0.9), h + 0.5, d / 2 - 0.8); g.add(hvac);
    }
    // 正面门头标识（面向街道）
    addSign(label, accent, x, 1.9, z + d / 2 + 0.2, Math.min(w - 1.0, 5.0), 1.05);
    return g;
  }
  addIndustryBuilding(-21.8, 6.5, 6.2, 6.6, 5, '研发产业楼 A', '#1b4b74');
  addIndustryBuilding(-21.5, -15, 7.0, 6.8, 4, '智造产业楼 B', '#245a6b');
  addIndustryBuilding(21.2, -14, 7.2, 6.4, 4, '数据产业楼 C', '#334c78');
  for (const [tx, tz] of [[-25, 13], [-18, 13], [-25, -5], [-18, -5], [17.5, -5], [25, -5], [17.5, -20], [25, -20]]) addTree(tx, tz, 0.9);

  /** 商业商城：两层通透玻璃商业裙楼 + 店铺门头 + 遮阳雨棚 + 外摆休闲区 */
  function addMall(x: number, z: number) {
    const w = 7.6, d = 6.4, h = 6.4;
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    const base = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 0.16, d + 1.6), sidewalkMat);
    base.position.set(0, 0.08, 0.6); g.add(base);
    const body = addGlassVolume(g, 0, 0.16, 0, w, h, d, 2, { glassMat: glassLight, denseFins: false });
    // 暖色室内楼板/天花灯带，透玻璃可见商业空间
    for (let f = 0; f < 2; f++) {
      const fy = 0.16 + f * 2.9;
      const ceil = new THREE.Mesh(new THREE.BoxGeometry(w - 1.0, 0.05, 0.18), glowMat(0xffe2b0, 0.9));
      ceil.position.set(0, fy + 2.4, 0); body.add(ceil);
      const counter = new THREE.Mesh(new THREE.BoxGeometry(w - 2.2, 0.75, 0.6), mat(0xd6b58c, { roughness: 0.7 }));
      counter.position.set(0, fy + 0.4, -0.8); body.add(counter);
    }
    // 店铺门头 + 雨棚（面向主干道）
    const shops = [
      ['言智里商城', '#c2410c'], ['餐饮', '#b45309'], ['咖啡', '#0f766e'], ['便利', '#4338ca'],
    ];
    shops.forEach(([name, bg], i) => {
      const sx = -w / 2 + 1.15 + i * ((w - 2.3) / 3);
      addSign(name, bg, x + sx, 2.95, z + d / 2 + 0.24, 1.9, 0.62);
      const awning = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.07, 0.75), mat(0xe6e2d8, { roughness: 0.8 }));
      awning.position.set(sx, 2.42, d / 2 + 0.45); awning.rotation.x = 0.18; body.add(awning);
      const shopLight = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.04, 0.1), glowMat(0xffd9a0, 0.9));
      shopLight.position.set(sx, 2.25, d / 2 + 0.12); body.add(shopLight);
    });
    const crown = addSign('言智里 · 商业中心', '#1e3a5f', x, h + 0.95, z + d / 2 + 0.2, 5.4, 1.05);
    crown.scale.setScalar(1);
    // 外摆休闲区：圆桌 + 遮阳伞 + 长椅
    for (let i = 0; i < 3; i++) {
      const bx = x - 2.6 + i * 2.6, bz = z + d / 2 + 2.0;
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.06, 12), mat(0xd9c6a8, { roughness: 0.7 }));
      table.position.set(bx, 0.62, bz); scene.add(table);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.6, 6), silver);
      leg.position.set(bx, 0.3, bz); scene.add(leg);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.7, 6), silver);
      pole.position.set(bx, 1.4, bz); scene.add(pole);
      const umbrella = new THREE.Mesh(new THREE.ConeGeometry(0.85, 0.35, 10), mat(i % 2 ? 0xd97b5a : 0x4a9a9a, { roughness: 0.85 }));
      umbrella.position.set(bx, 2.25, bz); scene.add(umbrella);
    }
    for (const [tx, tz] of [[x - 5.6, z + 5.8], [x + 5.6, z + 5.8]]) addTree(tx, tz, 0.85);
    return g;
  }
  addMall(21.2, 7.5);

  // 远景城市天际线：浅灰蓝玻璃体量（同样透明幕墙风格，不用假窗贴图）
  const cityGlass = makeGlassMat(0.38);
  glassMats.push(cityGlass);
  for (let i = 0; i < 20; i++) {
    const h = 6 + (i * 7 % 11) * 1.6;
    const b = new THREE.Mesh(new THREE.BoxGeometry(2.4 + (i % 3) * 0.7, h, 2.4), cityGlass);
    const side = i < 10;
    b.position.set(side ? -36 + (i % 10) * 6.6 : (i % 2 ? 28 : -28), h / 2 - 0.05, side ? -26 - (i % 3) * 4 : -12 - (i % 5) * 3);
    scene.add(b);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.5 + (i % 3) * 0.7, 0.1, 2.5), silver);
    cap.position.set(b.position.x, h, b.position.z); scene.add(cap);
  }
  const horizonGlow = new THREE.Mesh(new THREE.PlaneGeometry(150, 8), new THREE.MeshBasicMaterial({
    color: 0xffc58c, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  horizonGlow.position.set(0, 2.8, -54); scene.add(horizonGlow);

  const drones: { mesh: THREE.Group; radius: number; y: number; speed: number; phase: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const d = makeDrone(); scene.add(d);
    drones.push({ mesh: d, radius: 12 + i * 1.8, y: 8 + i * 3.2, speed: 0.16 + i * 0.035, phase: i * 1.6 });
  }

  // 楼层热点标签（数据动态更新：楼层状态/任务数实时反映到标签）
  const floorLabels: { el: HTMLButtonElement; floor: TowerFloor; idx: number }[] = [];
  if (labelHost) {
    floors.forEach((f, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'yz-tower-floor-label';
      el.addEventListener('click', () => onSelectFloor?.(liveFloors[i]?.no || f.no));
      el.addEventListener('mouseenter', (e) => onHoverFloor?.(liveFloors[i] || null, e));
      el.addEventListener('mouseleave', () => onHoverFloor?.(null));
      labelHost.appendChild(el);
      floorLabels.push({ el, floor: f, idx: i });
    });
  }

  // 悬停楼层高亮：左侧楼层列表 / 3D 楼层标签 hover 时，对应楼层在楼体上亮起描边
  const hoverGroup = new THREE.Group();
  hoverGroup.visible = false;
  const hoverShellMat = new THREE.MeshBasicMaterial({
    color: 0x8fd8ff, transparent: true, opacity: 0.14, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const hoverShell = new THREE.Mesh(new THREE.BoxGeometry(1, FLOOR_H * 0.92, 1), hoverShellMat);
  hoverGroup.add(hoverShell);
  const hoverEdgeMat = new THREE.LineBasicMaterial({ color: 0xc8efff, transparent: true, opacity: 0.9 });
  const hoverEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, FLOOR_H * 0.92, 1)), hoverEdgeMat);
  hoverGroup.add(hoverEdges);
  scene.add(hoverGroup);
  function setHoverFloor(no: string | null) {
    const idx = no ? liveFloors.findIndex((f) => f.no === no) : -1;
    if (idx < 0) {
      hoverGroup.visible = false;
      floorLabels.forEach((it) => it.el.classList.remove('is-hover'));
      return;
    }
    const meta = metas[idx];
    if (!meta) { hoverGroup.visible = false; return; }
    hoverGroup.position.set(meta.cx, meta.y, 0);
    const w = meta.segW + 0.6;
    const d = TOWER_D + 0.55;
    hoverShell.scale.set(w, 1, d);
    hoverEdges.scale.set(w, 1, d);
    hoverGroup.visible = true;
    floorLabels.forEach((it, i) => it.el.classList.toggle('is-hover', i === idx));
  }

  // 二次元 VRM 员工与 Q 版占位
  const workers: THREE.Object3D[] = [];
  let vrmLoaded = 0;
  function boneMapOf(root: THREE.Object3D): Record<string, THREE.Object3D> {
    const map: Record<string, THREE.Object3D> = {};
    root.traverse((o) => { if (o.name && o.name.startsWith('J_Bip_')) map[o.name] = o; });
    return map;
  }
  function addAccessory(copy: THREE.Object3D, idx: number) {
    const head = boneMapOf(copy).J_Bip_C_Head;
    if (!head) return;
    const colors = [0x5ce6aa, 0x6cc8ff, 0xf6b75c, 0xff9fbb, 0xc4a6ff];
    if (idx % 3 === 0) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 6, 20, Math.PI), mat(colors[idx % 5], { emissive: colors[idx % 5], emissiveIntensity: 0.25 }));
      band.rotation.x = Math.PI / 2; band.position.y = 0.04; head.add(band);
    } else if (idx % 3 === 1) {
      const pin = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), glowMat(colors[idx % 5]));
      pin.position.set(0.09, 0.06, 0.08); head.add(pin);
    }
  }
  function poseWorker(root: THREE.Object3D, status: string, t: number, phase: number, stride = 0, speed = 0) {
    const bones = root.userData.bones;
    const parts = root.userData.chibiParts;
    if (!bones && !parts) return;
    const hip = bones?.J_Bip_C_Hips, spine = bones?.J_Bip_C_Spine;
    const lArm = bones?.J_Bip_L_UpperArm, rArm = bones?.J_Bip_R_UpperArm;
    const lLeg = bones?.J_Bip_L_UpperLeg, rLeg = bones?.J_Bip_R_UpperLeg;
    const lKnee = bones?.J_Bip_L_LowerLeg, rKnee = bones?.J_Bip_R_LowerLeg;
    const head = bones?.J_Bip_C_Head;
    if (hip && hip.userData.baseY === undefined) hip.userData.baseY = hip.position.y;
    const walking = root.userData.mode === 'walk' && speed > 0.02;
    const amp = walking ? 0.72 + 0.28 * Math.min(1, speed / 0.45) : 0;
    const s = walking ? Math.sin(stride) * amp : 0;
    const c = walking ? Math.cos(stride) : 0;
    // 自然步行：只做小幅摆腿/摆臂 + 轻微起伏，不再大劈叉（旧版 ±0.85rad ≈ 左右各 49°）
    const bob = walking ? Math.abs(Math.sin(stride)) * 0.028 * amp : 0;
    const sway = walking ? Math.sin(stride) * 0.03 * amp : 0;
    if (root.userData.mode === 'sit') {
      const waitRaise = status === 'amber';
      if (hip) { hip.rotation.x = -1.25; hip.position.y = hip.userData.baseY; }
      if (lLeg) lLeg.rotation.x = -1.35;
      if (rLeg) rLeg.rotation.x = -1.35;
      if (lKnee) lKnee.rotation.x = 1.3;
      if (rKnee) rKnee.rotation.x = 1.3;
      if (lArm) lArm.rotation.x = waitRaise ? -0.35 : -0.75 + Math.sin(t * 9 + phase) * 0.12;
      if (rArm) rArm.rotation.x = waitRaise ? -1.75 + Math.sin(t * 3.2 + phase) * 0.12 : -0.75 + Math.cos(t * 9 + phase) * 0.12;
      if (spine) spine.rotation.x = 0.12 + Math.sin(t * 2 + phase) * 0.02;
      if (parts) {
        parts.body.position.y = 0;
        parts.body.rotation.x = 0.12;
        parts.body.rotation.z = 0;
        parts.lLeg.rotation.x = -1.35;
        parts.rLeg.rotation.x = -1.35;
        parts.lArm.rotation.x = waitRaise ? -0.35 : -0.85 + Math.sin(t * 9 + phase) * 0.12;
        parts.rArm.rotation.x = waitRaise ? -1.7 + Math.sin(t * 3.2 + phase) * 0.1 : -0.85 + Math.cos(t * 9 + phase) * 0.12;
      }
    } else if (walking) {
      if (hip) { hip.rotation.x = 0.035 * amp; hip.position.y = hip.userData.baseY + bob; }
      if (lLeg) lLeg.rotation.x = s * 0.34;
      if (rLeg) rLeg.rotation.x = -s * 0.34;
      if (lKnee) lKnee.rotation.x = Math.max(0, -s) * 0.55;
      if (rKnee) rKnee.rotation.x = Math.max(0, s) * 0.55;
      if (lArm) lArm.rotation.x = -s * 0.3 + 0.06 * c;
      if (rArm) rArm.rotation.x = s * 0.3 - 0.06 * c;
      if (spine) { spine.rotation.x = 0.035 * amp; spine.rotation.y = s * 0.06; }
      if (parts) {
        parts.body.position.y = bob * 0.9;
        parts.body.rotation.x = 0.035 * amp;
        parts.body.rotation.z = sway;
        parts.lLeg.rotation.x = s * 0.34;
        parts.rLeg.rotation.x = -s * 0.34;
        parts.lArm.rotation.x = -s * 0.26 + 0.05;
        parts.rArm.rotation.x = s * 0.26 + 0.05;
      }
    } else if (status === 'gray') {
      // 摸鱼喝茶：无任务时也不再僵站 —— 左右晃、端杯抿一口、伸懒腰、小步原地踱两下
      const sip = Math.max(0, Math.sin(t * 0.95 + phase));
      const lift = sip > 0.45 ? Math.pow((sip - 0.45) / 0.55, 2) : 0;
      const stretch = Math.max(0, Math.sin(t * 0.42 + phase * 1.7));
      const sway = Math.sin(t * 0.85 + phase) * 0.06;
      const shuffle = Math.sin(t * 1.5 + phase) * 0.09;
      if (hip) { hip.rotation.x = -0.06 + Math.sin(t * 0.7 + phase) * 0.04; hip.position.y = hip.userData.baseY; }
      if (lLeg) lLeg.rotation.x = 0.05 + Math.max(0, shuffle) * 0.6;
      if (rLeg) rLeg.rotation.x = -0.05 + Math.max(0, -shuffle) * 0.6;
      if (lKnee) lKnee.rotation.x = 0.06 + Math.max(0, shuffle) * 0.4;
      if (rKnee) rKnee.rotation.x = 0.06 + Math.max(0, -shuffle) * 0.4;
      if (lArm) lArm.rotation.x = -0.2 - lift * 1.55 + Math.sin(t * 0.8 + phase) * 0.08;
      if (rArm) rArm.rotation.x = -0.12 - lift * 1.9 - stretch * 0.28;
      if (spine) { spine.rotation.x = -0.06 + Math.sin(t * 0.6 + phase) * 0.045; spine.rotation.z = sway; }
      if (parts) {
        parts.body.position.y = Math.sin(t * 1.2 + phase) * 0.006;
        parts.body.rotation.x = -0.05 + Math.sin(t * 0.6 + phase) * 0.04;
        parts.body.rotation.z = sway;
        parts.lLeg.rotation.x = 0.05 + Math.max(0, shuffle) * 0.55;
        parts.rLeg.rotation.x = -0.05 + Math.max(0, -shuffle) * 0.55;
        parts.lArm.rotation.x = -0.2 - lift * 1.55 + Math.sin(t * 0.8 + phase) * 0.08;
        parts.rArm.rotation.x = -0.12 - lift * 1.9 - stretch * 0.28;
      }
    } else {
      if (hip) { hip.rotation.x = 0; hip.position.y = hip.userData.baseY; }
      if (lLeg) lLeg.rotation.x = 0;
      if (rLeg) rLeg.rotation.x = 0;
      if (lKnee) lKnee.rotation.x = 0;
      if (rKnee) rKnee.rotation.x = 0;
      if (lArm) lArm.rotation.x = Math.sin(t * 1.4 + phase) * 0.06;
      if (rArm) rArm.rotation.x = status === 'amber' ? -1.1 + Math.sin(t * 4) * 0.15 : Math.cos(t * 1.4 + phase) * 0.06;
      if (spine) spine.rotation.x = Math.sin(t * 1.8 + phase) * 0.025;
      if (parts) {
        parts.body.position.y = 0;
        parts.body.rotation.x = 0;
        parts.body.rotation.z = 0;
        parts.lLeg.rotation.x = 0;
        parts.rLeg.rotation.x = 0;
        parts.lArm.rotation.x = Math.sin(t * 1.4 + phase) * 0.06;
        parts.rArm.rotation.x = Math.cos(t * 1.4 + phase) * 0.06;
      }
    }
    if (head) head.rotation.y = Math.sin(t * 0.55 + phase) * 0.09;
  }

  function workerSpots() {
    const spots: {
      x: number; y: number; z: number; mode: string; status: string; idx: number;
      span?: number; floorIdx: number; slot: number; ambient?: string;
    }[] = [];
    const pushSpot = (
      x: number, y: number, z: number, mode: 'sit' | 'stand' | 'walk', status: string,
      floorIdx: number, slot: number, span?: number, ambient?: string,
    ) => {
      spots.push({
        x, y, z, mode, status, idx: spots.length, floorIdx, slot,
        ...(span !== undefined ? { span } : {}),
        ...(ambient ? { ambient } : {}),
      });
    };
    metas.forEach((meta, idx) => {
      const f = floors[idx];
      const agent0 = (f?.agents || [])[0] || { status: 'gray' };
      const agent1 = (f?.agents || [])[1] || { status: 'gray' };
      pushSpot(meta.cx - 0.9, meta.y - FLOOR_H / 2 + 0.04, 0.8, agent0.status === 'gray' ? 'stand' : 'sit', agent0.status, idx, 0);
      pushSpot(meta.cx + 0.9, meta.y - FLOOR_H / 2 + 0.04, 0.8, agent1.status === 'gray' ? 'stand' : 'sit', agent1.status, idx, 1);
    });
    for (let i = 0; i < 4; i++) {
      const fi = Math.min(floors.length - 1, 2 + i);
      const f = floors[fi];
      const y = LOBBY_H + (i % 2) * FLOOR_H;
      pushSpot(EAST_X + (i % 2 ? -0.7 : 0.7), y + 0.04, 0.5, f?.agents?.[0]?.status === 'gray' ? 'stand' : 'sit', f?.agents?.[0]?.status || 'gray', fi, 0);
    }
    // 公共区域/园区员工：全楼有任务时才上岗，全楼空闲时一起摸鱼喝茶
    pushSpot(atriumX - 1.2, 0.1, 1.4, 'stand', 'gray', -1, 0, undefined, 'green');
    pushSpot(atriumX + 1.2, LOBBY_H + 0.04, 1.2, 'stand', 'gray', -1, 1, undefined, 'amber');
    pushSpot(-3.2, 0.1, 8.8, 'walk', 'gray', -1, 2, 1.6, 'green');
    pushSpot(3.6, 0.1, 13.5, 'walk', 'gray', -1, 3, 1.4, 'blue');
    return spots;
  }

  const spots = workerSpots();
  spots.forEach((s) => {
    const c = makeChibi(s.idx);
    c.scale.setScalar(2.25);
    c.position.set(s.x, s.y, s.z);
    c.rotation.y = Math.PI;
    c.userData = { ...s, chibiParts: c.userData.chibiParts, phase: s.idx * 1.3, baseX: s.x, isPlaceholder: true };
    scene.add(c); workers.push(c);
  });

  /** 任务状态实时同步：员工姿态/mode、楼层灯条、标签、飞行器/车流活动度（不重建场景） */
  function applyFloors(next: TowerFloor[]) {
    liveFloors = Array.isArray(next) ? next.slice() : [];
    const anyActive = hasLiveActivity(liveFloors);
    activityTarget = anyActive ? 1 : 0.55;
    floorWindows.forEach((fw) => {
      if (fw.floorIdx == null) return;
      const st = floorStatus(liveFloors[fw.floorIdx]);
      fw.base = STATUS_COLOR[st];
      (fw.mesh.material as THREE.MeshBasicMaterial).color.setHex(STATUS_COLOR[st]);
    });
    floorLabels.forEach((item, i) => {
      const f = liveFloors[i];
      if (!f) return;
      item.floor = f;
      const st = floorStatus(f);
      item.el.dataset.status = st;
      item.el.setAttribute('aria-label', `${f.no} ${f.name} · ${st === 'gray' ? '待命中' : st === 'amber' ? `${f.wait || 1} 件待确认` : '工作中'}`);
      const activeCount = (f.running || 0) + (f.waiting || 0);
      item.el.innerHTML = `<i>${f.no}</i><span>${f.short || f.name}</span>${activeCount ? `<em>${activeCount}</em>` : ''}`;
    });
    workers.forEach((w) => {
      const fi = Number(w.userData.floorIdx ?? -1);
      if (fi >= 0) {
        const f = liveFloors[fi];
        const slot = Number(w.userData.slot ?? 0);
        const agent = f?.agents?.[slot];
        const st = agent?.status || floorStatus(f);
        w.userData.status = st;
        w.userData.task = agent?.task || '';
        if (!w.userData.span) w.userData.mode = st === 'gray' ? 'stand' : 'sit';
      } else {
        const st = anyActive ? (w.userData.ambient || 'green') : 'gray';
        w.userData.status = st;
        if (w.userData.mode !== 'walk') w.userData.mode = 'stand';
      }
    });
  }
  applyFloors(liveFloors);

  if (vrmBuffers || vrmBase) {
    Promise.all(['sakurada_fumiriya.vrm', 'sendagaya_shino.vrm'].map(async (file, vi) => {
      const buf = vrmBuffers ? vrmBuffers[vi] : await (await fetch(vrmBase + file)).arrayBuffer();
      const loader = new GLTFLoader();
      loader.register((p) => new VRMLoaderPlugin(p));
      const gltf = await loader.parseAsync(buf, '');
      const vrm = gltf.userData?.vrm;
      if (!vrm) throw new Error('不是 VRM 文件');
      try { VRMUtils?.rotateVRM0?.(vrm); } catch { /* ignore */ }
      const source = vrm.scene;
      const box = new THREE.Box3().setFromObject(source);
      const h = box.getSize(new THREE.Vector3()).y || 1;
      return { source, scale: 2.25 / h };
    })).then((templates) => {
      if (disposed) return;
      const replacements: THREE.Object3D[] = [];
      spots.forEach((s) => {
        const t = templates[s.idx % templates.length];
        let copy;
        try {
          copy = SkeletonUtils ? SkeletonUtils.clone(t.source) : t.source.clone(true);
          copy.scale.setScalar(t.scale * 1.55);
          const b = new THREE.Box3().setFromObject(copy);
          copy.position.y -= b.min.y - s.y;
          copy.userData = { ...s, bones: boneMapOf(copy), phase: s.idx * 1.3, baseX: s.x, baseY: copy.position.y };
          addAccessory(copy, s.idx);
        } catch {
          copy = makeChibi(s.idx);
          copy.scale.setScalar(1.45);
          copy.position.set(s.x, s.y, s.z);
          copy.userData = { ...s, chibiParts: copy.userData.chibiParts, phase: s.idx * 1.3, baseX: s.x };
        }
        replacements.push(copy);
      });
      for (let i = workers.length - 1; i >= 0; i--) {
        if (workers[i].userData.isPlaceholder) { scene.remove(workers[i]); workers.splice(i, 1); }
      }
      replacements.forEach((c) => { scene.add(c); workers.push(c); });
      vrmLoaded = templates.length;
      applyFloors(liveFloors);
    }).catch((err) => { console.warn('[YZTower] VRM 加载失败:', err && (err.message || err)); });
  }

  let theta = 0.22, phi = 0.02, radius = 64, day = true, cutaway = false, disposed = false;
  const target = new THREE.Vector3(2.4, 9.5, 4);
  function aspect() { return host.clientWidth / Math.max(host.clientHeight, 1); }
  function fitRadius() { return aspect() < 0.85 ? 84 : 64; }
  /** 建筑摄影口径：相机围绕目标旋转，但光轴始终水平（只朝目标的水平方向），
   *  竖向柱线在画面中严格平行，不再出现俯拍「楼都歪了」的透视收敛。 */
  function updateCamera() {
    camera.position.set(
      target.x + Math.sin(theta) * Math.cos(phi) * radius,
      target.y + Math.sin(phi) * radius,
      target.z + Math.cos(theta) * Math.cos(phi) * radius,
    );
    camera.lookAt(target.x, camera.position.y, target.z);
  }
  function placeLabels() {
    if (!labelHost) return;
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    floorLabels.forEach((item) => {
      const meta = metas[item.idx] || metas[metas.length - 1];
      const y = meta ? meta.y : LOBBY_H + FLOOR_H;
      const lx = (meta ? meta.cx : MAIN_X) - (meta ? meta.segW / 2 + 0.6 : TOWER_W / 2 + 0.6);
      const v = new THREE.Vector3(lx, y, TOWER_D / 2);
      v.project(camera);
      // 标签在建筑左侧、右缘贴锚点（CSS translateX(-100%)），不遮挡楼体
      item.el.style.left = `${Math.max(108, Math.min(w - 12, (v.x * 0.5 + 0.5) * w))}px`;
      item.el.style.top = `${Math.max(48, Math.min(h - 28, (-v.y * 0.5 + 0.5) * h))}px`;
      item.el.style.display = v.z <= 1 ? 'flex' : 'none';
    });
  }
  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    radius = fitRadius(); updateCamera(); placeLabels();
  }
  // 相机交互：鼠标拖动旋转 / 滚轮缩放；触屏单指旋转 / 双指捏合缩放
  renderer.domElement.style.touchAction = 'none';
  renderer.domElement.style.cursor = 'grab';
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragging = false, lastX = 0, lastY = 0, pinchDist = 0;
  const clampRadius = (v: number) => Math.max(16, Math.min(92, v));
  const onDown = (e: PointerEvent) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      renderer.domElement.style.cursor = 'grabbing';
    } else if (activePointers.size === 2) {
      dragging = false;
      const [a, b] = [...activePointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    try { renderer.domElement.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };
  const onMove = (e: PointerEvent) => {
    const p = activePointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (activePointers.size >= 2) {
      const [a, b] = [...activePointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0 && d > 0) {
        radius = clampRadius(radius * (pinchDist / d));
        updateCamera();
      }
      pinchDist = d;
      return;
    }
    if (!dragging) return;
    theta -= (e.clientX - lastX) * 0.005;
    phi = Math.max(-0.10, Math.min(0.22, phi + (e.clientY - lastY) * 0.004));
    lastX = e.clientX; lastY = e.clientY; updateCamera();
  };
  const onUp = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    pinchDist = 0;
    if (activePointers.size === 1) {
      const rest = [...activePointers.values()][0];
      dragging = true; lastX = rest.x; lastY = rest.y;
    } else if (activePointers.size === 0) {
      dragging = false;
      renderer.domElement.style.cursor = 'grab';
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    radius = clampRadius(radius + e.deltaY * 0.025);
    updateCamera();
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(host);
  resize();

  const clock = new THREE.Clock();
  let frameId = 0;
  /** 活动度：有任务时无人机/车流全速，全楼待命时低速巡航（车仍在路上，员工外出散步/喝茶） */
  let activityFactor = activityTarget;
  let motionT = 0;
  function animate() {
    if (disposed) return;
    frameId = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
    activityFactor += (activityTarget - activityFactor) * Math.min(1, dt * 2.2);
    motionT += dt * activityFactor;
    drones.forEach((d) => {
      const a = motionT * d.speed + d.phase;
      d.mesh.position.set(Math.cos(a) * d.radius, d.y + Math.sin(motionT * 0.7 + d.phase) * 0.3, Math.sin(a) * d.radius * 0.7);
      d.mesh.rotation.y = -a;
    });
    cars.forEach((c, idx) => {
      const [min, max] = c.span;
      const range = max - min;
      // 错开初始位置，避免挂在端点/镜头外导致「车不见了」
      const dist = ((motionT * c.speed + idx * 11.7 + 6) % range + range) % range;
      const pos = c.dir === 1 ? min + dist : max - dist;
      if (c.axis === 'x') c.mesh.position.set(pos, 0.05, c.lane);
      else c.mesh.position.set(c.lane, 0.05, pos);
    });
    dataStreams.forEach((s) => {
      s.mesh.position.y = s.minY + ((motionT * s.speed + s.phase * 3) % (s.maxY - s.minY));
    });
    workers.forEach((w) => {
      let stride = w.userData.stride || 0;
      let speed = 0;
      if (w.userData.span) {
        // 园区散步的人不随任务停止：无任务时也在楼外走动（摸鱼散步），有任务时照常巡走
        const ws = towerWalkState(t, w.userData.baseX, w.userData.span, w.userData.phase || 0, dt, {
          stride: w.userData.stride,
          yaw: w.rotation.y,
        });
        w.position.x = ws.x;
        w.rotation.y = ws.yaw;
        w.userData.stride = ws.stride;
        stride = ws.stride;
        speed = Math.abs(ws.vx);
      }
      poseWorker(w, w.userData.status, t, w.userData.phase || 0, stride, speed);
    });
    floorWindows.forEach((fw) => {
      const gray = fw.base === STATUS_COLOR.gray;
      const baseOp = cutaway ? 0.45 : gray ? 0.28 : 0.8;
      const pulse = gray ? 0 : Math.sin(t * 1.9 + fw.phase) * 0.14;
      (fw.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, baseOp + pulse);
    });
    beacons.forEach((b) => {
      const pulse = Math.max(0, Math.sin(t * 2.2 + b.phase));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = 0.35 + pulse * 0.65;
      b.mesh.scale.setScalar(0.85 + pulse * 0.5);
    });
    if (hoverGroup.visible) {
      hoverShellMat.opacity = 0.12 + (0.5 + Math.sin(t * 3.2) * 0.5) * 0.08;
      hoverEdgeMat.opacity = 0.75 + Math.sin(t * 3.2) * 0.18;
    }
    glass.opacity = cutaway ? 0.14 : (day ? 0.40 : 0.46);
    glassLight.opacity = cutaway ? 0.10 : (day ? 0.30 : 0.36);
    ceilMat.opacity = day ? 0.8 : 1;
    placeLabels();
    renderer.render(scene, camera);
  }
  animate();

  /** 风格切换：默认白昼透明玻璃园区；夜景加深天空、点亮室内灯带与中庭 */
  function applyDay(v: boolean) {
    day = v;
    const skyMat = sky.material as THREE.MeshBasicMaterial;
    skyMat.map = v ? skyTexDay : skyTex;
    skyMat.needsUpdate = true;
    scene.background = new THREE.Color(v ? 0xcfe4f5 : 0x0a1428);
    if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(v ? 0xd6e9f7 : 0x14243d);
    hemi.intensity = v ? 1.35 : 0.45;
    hemi.color.setHex(v ? 0xd4e8fa : 0x4a6894);
    hemi.groundColor.setHex(v ? 0x6e7d8c : 0x182436);
    sun.intensity = v ? 1.7 : 0.3;
    sun.color.setHex(v ? 0xfff1d8 : 0x9db8e8);
    atriumWarm.intensity = v ? 8 : 18;
    plazaLight.intensity = v ? 6 : 8;
    plazaMat.color.setHex(v ? 0xb7bec6 : 0x2f3c4e);
    walkMat.color.setHex(v ? 0xe0e2e5 : 0x4b5868);
    lawnMat.color.setHex(v ? 0x4c9962 : 0x255238);
    asphaltMat.color.setHex(v ? 0x434e5b : 0x1b2432);
    sidewalkMat.color.setHex(v ? 0xd4d9df : 0x465466);
    curbMat.color.setHex(v ? 0xb4bcc5 : 0x394657);
    streetBulbs.forEach((b) => (b.material as THREE.MeshBasicMaterial).opacity = v ? 0.8 : 1);
    renderer.toneMappingExposure = v ? 0.92 : 1.25;
    glass.color.setHex(v ? 0x436b88 : 0x243f58);
    glassLight.color.setHex(v ? 0x5a84a2 : 0x2e4e6b);
    cityGlass.color.setHex(v ? 0x6b8ea8 : 0x20384f);
    ceilMat.opacity = v ? 0.8 : 1;
    (ground.material as THREE.MeshStandardMaterial).color.setHex(v ? 0x8f9ca9 : 0x243144);
    (pool.material as THREE.MeshStandardMaterial).emissiveIntensity = v ? 0.12 : 0.5;
    horizonGlow.visible = !v;
  }
  applyDay(true);

  return {
    get vrmLoaded() { return vrmLoaded; },
    get workerCount() { return workers.length; },
    setDay(v) { applyDay(v); },
    setCutaway(v) { cutaway = v; },
    setFloors(next) { applyFloors(next); },
    setHoverFloor(no) { setHoverFloor(no); },
    zoomBy(factor) { radius = clampRadius(radius * factor); updateCamera(); },
    resetView() { theta = 0.22; phi = 0.02; radius = fitRadius(); target.set(2.4, 9.5, 4); updateCamera(); },
    /** 点楼层时近景聚焦到该层，玻璃更透，看清二次元员工与专属办公设施 */
    focusFloor(no) {
      const idx = floors.findIndex((f) => f.no === no);
      if (idx < 0) return;
      const meta = metas[idx];
      const y = meta ? meta.y : LOBBY_H + FLOOR_H;
      target.set(meta ? meta.cx : MAIN_X, y, 0);
      theta = 0.22; phi = 0.10; radius = 14;
      cutaway = true;
      updateCamera();
    },
    resize,
    dispose() {
      disposed = true; cancelAnimationFrame(frameId); ro?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line) {
          o.geometry.dispose();
          const materials = Array.isArray(o.material) ? o.material : [o.material];
          materials.forEach((m) => m.dispose());
        }
      });
      glassTex.dispose(); stoneTex.dispose(); skyTex.dispose(); skyTexDay.dispose();
      renderer.dispose(); renderer.domElement.remove();
      if (labelHost) labelHost.innerHTML = '';
    },
  };
}
