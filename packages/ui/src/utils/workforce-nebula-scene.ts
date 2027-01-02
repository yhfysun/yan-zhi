/**
 * workforce-nebula-scene.ts — 办公模式「星系」3D 场景引擎
 *
 * 与首页 SolarSystem.vue 并列，不改首页。22 张真实天体贴图一一对应 22 个模式，
 * 移动端按白名单只渲染 7 个模式；物理由 workforce-nebula-physics.ts 驱动。
 */
import * as THREE from 'three';
import { modeAccentColor, textureUrl, type WorkforceModeMeta } from './workforce-modes';
import {
  createNebulaBodies,
  createNebulaPhysicsState,
  injectNebulaEnergy,
  stepNebulaPhysics,
  type NebulaBody,
  type NebulaPhysicsState,
} from './workforce-nebula-physics';

export interface WorkforceRequestLike {
  id?: string;
  mode: string;
  title: string;
  status: 'run' | 'wait' | 'queue' | 'done';
  /** 执行智能体角色名（来自 mode-teams；hover 显示「谁在做什么」） */
  agent?: string;
}

export interface WorkforceNebulaOptions {
  modes: WorkforceModeMeta[];
  requests?: WorkforceRequestLike[];
  onSelectMode?: (key: string) => void;
  onHoverMode?: (key: string | null, event?: MouseEvent) => void;
  onStats?: (stats: { settled: boolean; collisions: number; boundaryBounces: number }) => void;
}

export interface WorkforceNebulaController {
  wake: () => void;
  setFlow: (enabled: boolean) => void;
  setLight: (enabled: boolean) => void;
  /** 相机缩放（factor < 1 拉近，> 1 拉远） */
  zoomBy: (factor: number) => void;
  resetView: () => void;
  resize: () => void;
  dispose: () => void;
  getStats: () => { settled: boolean; collisions: number; boundaryBounces: number; count: number };
}

interface SceneNode {
  mode: WorkforceModeMeta;
  body: NebulaBody;
  group: THREE.Group;
  hit: THREE.Mesh;
  ring: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  label: HTMLElement;
  /** 有真实活动任务 = 点亮活动；无任务 = 暗淡静止 */
  active: boolean;
  waiting: boolean;
  restPos: { x: number; y: number; z: number };
}

interface Packet {
  mesh: THREE.Mesh;
  target: THREE.Group;
  vel: THREE.Vector3;
}

interface Flash {
  mesh: THREE.Mesh;
  life: number;
}

const mat = (color: number, options: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.2, ...options });

function makePlane(): THREE.Group {
  const g = new THREE.Group();
  const m = mat(0x9fd2ff, { metalness: 0.45, roughness: 0.35 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.26, 4, 8), m);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.014, 0.11), m);
  wing.position.set(0, 0, -0.02);
  g.add(wing);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.1, 0.08), m);
  fin.position.set(0, 0.05, -0.19);
  g.add(fin);
  const ex = new THREE.Mesh(
    new THREE.SphereGeometry(0.026, 8, 6),
    mat(0xffb45c, { emissive: 0xff9c3c, emissiveIntensity: 1.4 }),
  );
  ex.position.set(0, 0, -0.26);
  g.add(ex);
  return g;
}

function makeCarrier(): THREE.Group {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.64), mat(0x5a6b7e, { metalness: 0.45 }));
  g.add(hull);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.022, 0.72), mat(0x313c4c, { roughness: 0.8 }));
  deck.position.y = 0.055;
  g.add(deck);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.004, 0.56), mat(0xf5e2b0));
  stripe.position.set(0, 0.07, 0.03);
  g.add(stripe);
  const island = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.15), mat(0x74869a));
  island.position.set(0.08, 0.13, -0.08);
  g.add(island);
  return g;
}

function makeSatellite(): THREE.Group {
  const g = new THREE.Group();
  const metal = mat(0xd6dce4, { metalness: 0.7, roughness: 0.28 });
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), metal));
  for (const sx of [-1, 1]) {
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.012, 0.14),
      mat(0x2f6bb8, { emissive: 0x1d4f8f, emissiveIntensity: 0.45 }),
    );
    panel.position.set(sx * 0.22, 0, 0);
    g.add(panel);
  }
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.02, 8, 6),
    mat(0x6ff0b0, { emissive: 0x3dd090, emissiveIntensity: 1.5 }),
  );
  beacon.position.set(0, 0.09, 0);
  g.add(beacon);
  return g;
}

function makeStarTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(canvas);
}

export function createWorkforceNebulaScene(
  host: HTMLElement,
  options: WorkforceNebulaOptions,
): WorkforceNebulaController {
  const { modes, requests = [], onSelectMode, onHoverMode, onStats } = options;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050812);
  scene.fog = new THREE.FogExp2(0x050812, 0.004);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  host.appendChild(renderer.domElement);

  const labelHost = document.createElement('div');
  labelHost.className = 'yz-nebula-labels';
  Object.assign(labelHost.style, {
    position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden',
  });
  host.appendChild(labelHost);

  const tip = document.createElement('div');
  tip.className = 'yz-nebula-tip';
  tip.style.display = 'none';
  Object.assign(tip.style, {
    position: 'absolute', zIndex: '6', maxWidth: '290px', padding: '9px 11px',
    borderRadius: '10px', background: 'rgba(10,17,30,.94)', border: '1px solid rgba(150,180,225,.24)',
    color: '#dce6f5', fontSize: '11px', lineHeight: '1.55', pointerEvents: 'none',
    boxShadow: '0 10px 28px rgba(0,0,0,.45)',
  });
  host.appendChild(tip);

  scene.add(new THREE.AmbientLight(0xffffff, 1.65));
  scene.add(new THREE.HemisphereLight(0xdce8ff, 0x222a44, 0.7));
  const keyLight = new THREE.PointLight(0xffd488, 10, 120, 1.2);
  scene.add(keyLight);

  const starTex = makeStarTexture();
  const sg = new THREE.BufferGeometry();
  const sp = new Float32Array(4200 * 3);
  const sc = new Float32Array(4200 * 3);
  for (let i = 0; i < 4200; i++) {
    const r = 65 + Math.random() * 180;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    sp[i * 3] = r * Math.sin(ph) * Math.cos(th);
    sp[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
    sp[i * 3 + 2] = r * Math.cos(ph);
    const t = Math.random();
    sc[i * 3] = t < 0.7 ? 1 : 0.8;
    sc[i * 3 + 1] = t < 0.7 ? 1 : 0.9;
    sc[i * 3 + 2] = t < 0.7 ? 1 : 0.7;
  }
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const stars = new THREE.Points(
    sg,
    new THREE.PointsMaterial({
      size: 0.7, vertexColors: true, map: starTex, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }),
  );
  scene.add(stars);

  const cloud = new THREE.Group();
  scene.add(cloud);
  const activeCounts: Record<string, number> = {};
  for (const r of requests) {
    if (r.status !== 'done') activeCounts[r.mode] = (activeCounts[r.mode] || 0) + 1;
  }
  const bodies = createNebulaBodies(modes, activeCounts);
  injectNebulaEnergy(bodies);
  const physics: NebulaPhysicsState = createNebulaPhysicsState();
  const nodes: SceneNode[] = [];
  const hitMeshes: THREE.Mesh[] = [];
  const vehicles: { group: THREE.Group; model: THREE.Group; radius: number; speed: number; phase: number; angle: number }[] = [];
  const flowDots: { mesh: THREE.Mesh; radius: number; phase: number }[] = [];
  const flashes: Flash[] = [];
  const loader = new THREE.TextureLoader();
  const textures: THREE.Texture[] = [];
  let disposed = false;

  modes.forEach((m, i) => {
    const body = bodies[i];
    const group = new THREE.Group();
    group.position.set(body.pos.x, body.pos.y, body.pos.z);
    group.userData.size = body.radius;
    cloud.add(group);

    const texture = loader.load(textureUrl(m.texture));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    textures.push(texture);
    const cnt = activeCounts[m.key] || 0;
    const hasActivity = cnt > 0;
    const hasWait = requests.some((r) => r.mode === m.key && r.status === 'wait');
    const material = new THREE.MeshStandardMaterial({
      color: hasActivity ? 0xffffff : 0x9aa8bd,
      map: texture, roughness: hasActivity ? 0.78 : 0.9, metalness: 0.04,
      emissive: hasActivity ? (hasWait ? 0xffb45c : 0x7fd4ff) : 0x0a0f18,
      emissiveIntensity: hasActivity ? 0.46 : 0.08, emissiveMap: texture,
    });
    const hit = new THREE.Mesh(new THREE.SphereGeometry(body.radius, 32, 24), material);
    hit.userData.mode = m.key;
    group.add(hit);
    hitMeshes.push(hit);

    const ringCol = hasWait ? 0xf0a83a : hasActivity ? 0x3dd090 : 0x6f85a8;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(body.radius * 1.22, body.radius * 1.28, 48),
      new THREE.MeshBasicMaterial({
        color: ringCol, opacity: hasActivity ? 0.55 : 0.06, transparent: true,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      }),
    );
    ring.rotation.x = Math.PI / 2.3;
    group.add(ring);
    if (!hasActivity) group.scale.setScalar(0.97);

    const kind = (['plane', 'satellite', 'carrier'] as const)[i % 3];
    const model = kind === 'plane' ? makePlane() : kind === 'carrier' ? makeCarrier() : makeSatellite();
    model.scale.setScalar(kind === 'carrier' ? 1.6 : 1.5);
    const vr = body.radius + (kind === 'carrier' ? 1.0 : kind === 'plane' ? 0.78 : 0.65);
    const og = new THREE.Group();
    og.rotation.x = (i % 4) * 0.22;
    og.rotation.z = kind === 'satellite' ? 0.5 : 0.12;
    const vg = new THREE.Group();
    vg.add(model);
    og.add(vg);
    group.add(og);
    vehicles.push({
      group: vg, model, radius: vr,
      speed: (kind === 'plane' ? 0.55 : kind === 'carrier' ? 0.32 : 0.48) * (1 + (i % 3) * 0.1),
      phase: i * 1.7,
      angle: 0,
    });

    if (hasActivity) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 8, 6),
        new THREE.MeshBasicMaterial({
          color: hasWait ? 0xf0a83a : 0x5b9cf6, transparent: true, opacity: 0.85,
          blending: THREE.AdditiveBlending,
        }),
      );
      group.add(dot);
      flowDots.push({ mesh: dot, radius: body.radius * 1.5, phase: i * 2.1 });
    }

    const label = document.createElement('div');
    label.style.cssText =
      'position:absolute;display:flex;align-items:center;gap:5px;transform:translate(-50%,-50%);' +
      'padding:2px 7px;border-radius:999px;background:rgba(8,14,26,.78);border:1px solid rgba(150,180,225,.22);' +
      'color:#e6eefb;font-size:10.5px;font-weight:650;white-space:nowrap;pointer-events:auto;cursor:pointer;';
    if (hasActivity) label.style.borderColor = hasWait ? 'rgba(240,168,58,.65)' : 'rgba(92,230,160,.6)';
    label.style.opacity = hasActivity ? '1' : '.62';
    label.innerHTML = `<i style="width:6px;height:6px;border-radius:50%;background:${hasActivity ? (hasWait ? '#f0a83a' : '#3dd090') : modeAccentColor(i)};flex:none"></i><span>${m.short}</span>`;
    label.setAttribute('aria-label', `${m.label} ${m.route}`);
    label.addEventListener('click', () => onSelectMode?.(m.key));
    label.addEventListener('mouseenter', (e) => showTip(e, m.key));
    label.addEventListener('mouseleave', () => { labelHoverKey = ''; hideTip(); });
    labelHost.appendChild(label);
    nodes.push({
      mode: m, body, group, hit, ring, material, label,
      active: hasActivity, waiting: hasWait,
      restPos: { x: body.pos.x, y: body.pos.y, z: body.pos.z },
    });
  });

  // 星云核心（请求分发源，不是太阳）
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.85, 1),
    new THREE.MeshBasicMaterial({ color: 0xf0c47a, transparent: true, opacity: 0.85, wireframe: true }),
  );
  cloud.add(core);
  const coreGlow = new THREE.Mesh(
    new THREE.SphereGeometry(1.5, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xf0c47a, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending }),
  );
  cloud.add(coreGlow);

  // 请求包严格来自真实活动请求（run/wait/queue）；已完成任务不发包，无活动时不生成假包
  const packets: Packet[] = [];
  requests.filter((r) => r.status !== 'done').slice(0, 14).forEach((r, i) => {
    const target = nodes.find((n) => n.mode.key === r.mode);
    if (!target) return;
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 8, 6),
      new THREE.MeshBasicMaterial({
        color: r.status === 'wait' ? 0xf0a83a : 0x6ff0b0, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending,
      }),
    );
    dot.position.copy(target.group.position).multiplyScalar(0.4 + (i % 6) * 0.12);
    cloud.add(dot);
    const dir = new THREE.Vector3(Math.cos(i * 2.4), Math.sin(i * 1.3) * 0.45, Math.sin(i * 2.4)).normalize();
    packets.push({ mesh: dot, target: target.group, vel: dir.multiplyScalar(2.1 + (i % 4) * 0.3) });
  });

  function addFlash(pos: THREE.Vector3, color: number) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.42, 32),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    mesh.position.copy(pos);
    mesh.lookAt(camera.position);
    cloud.add(mesh);
    flashes.push({ mesh, life: 0 });
  }

  let labelHoverKey = '';
  let canvasHoverKey = '';
  const STATUS_TEXT = { run: '执行中', wait: '待确认', queue: '排队中', done: '已完成' } as const;
  function showTipAt(key: string, clientX: number, clientY: number, e?: MouseEvent) {
    const node = nodes.find((n) => n.mode.key === key);
    if (!node) return;
    const all = requests.filter((r) => r.mode === key);
    const active = all.filter((r) => r.status !== 'done');
    const colorOf = (s: WorkforceRequestLike['status']) => (s === 'wait' ? '#f0a83a' : s === 'done' ? '#7f8fa8' : '#3dd090');
    const activeRows = active.slice(0, 4)
      .map((r) => `<div style="margin-top:3px">· ${r.agent ? `${escapeHtml(r.agent)}：` : ''}${escapeHtml(r.title)} <span style="color:${colorOf(r.status)}">${STATUS_TEXT[r.status]}</span></div>`)
      .join('');
    const body = active.length
      ? `<div style="margin-top:6px;color:#a9b9d4;font-weight:700">正在执行 ${active.length} 项</div>${activeRows}`
      : '<div style="margin-top:6px;color:#8d9bb2">暂无任务 · 静止待命中</div>';
    tip.innerHTML = `<b>${escapeHtml(node.mode.label)} · ${escapeHtml(node.mode.short)}</b><br>${escapeHtml(node.mode.route)} · ${escapeHtml(node.mode.desc)}`
      + body
      + '<div style="margin-top:6px;font-size:9.5px;color:#8d9bb2">单击星体 → 查看 / 派活</div>';
    tip.style.display = 'block';
    const b = host.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(8, clientX - b.left + 10), Math.max(8, b.width - 290))}px`;
    tip.style.top = `${Math.max(50, clientY - b.top - 90)}px`;
    onHoverMode?.(key, e);
  }
  function showTip(e: MouseEvent, key: string) {
    labelHoverKey = key;
    showTipAt(key, e.clientX, e.clientY, e);
  }
  function hideTip() {
    tip.style.display = 'none';
    onHoverMode?.(null);
  }
  function hideIfFree() {
    if (!labelHoverKey && !canvasHoverKey) hideTip();
  }

  let theta = 0.25, phi = 0.22, radius = 47, showFlow = true;
  let dragging = false, lastX = 0, lastY = 0, moved = false, pinchDist = 0;
  const activePointers = new Map<number, { x: number; y: number }>();
  const clampRadius = (v: number) => Math.max(22, Math.min(120, v));
  function isPortrait() { return host.clientWidth / Math.max(host.clientHeight, 1) < 0.85; }
  function fitRadius() { return isPortrait() ? 62 : 47; }
  function updateCamera() {
    camera.position.set(
      Math.sin(theta) * Math.cos(phi) * radius,
      Math.sin(phi) * radius,
      Math.cos(theta) * Math.cos(phi) * radius,
    );
    camera.lookAt(0, 0, 0);
  }
  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    radius = fitRadius();
    theta = isPortrait() ? 0.12 : 0.25;
    phi = isPortrait() ? 0.15 : 0.22;
    updateCamera();
    placeLabels();
  }
  function placeLabels() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    const pts: { el: HTMLElement; x: number; y: number; vis: boolean }[] = [];
    for (const n of nodes) {
      const v = new THREE.Vector3(0, n.body.radius + 0.55, 0);
      n.group.localToWorld(v);
      v.project(camera);
      pts.push({
        el: n.label,
        x: Math.max(32, Math.min(w - 32, (v.x * 0.5 + 0.5) * w)),
        y: Math.max(50, Math.min(h - 34, (-v.y * 0.5 + 0.5) * h)),
        vis: v.z <= 1,
      });
    }
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i], b = pts[j];
          if (!a.vis || !b.vis) continue;
          if (Math.abs(a.x - b.x) < 54 && Math.abs(a.y - b.y) < 21) {
            const push = (21 - Math.abs(a.y - b.y)) * 0.5 * (a.y <= b.y ? -1 : 1);
            a.y = Math.max(50, Math.min(h - 34, a.y + push));
            b.y = Math.max(50, Math.min(h - 34, b.y - push));
          }
        }
      }
    }
    pts.forEach((p) => {
      p.el.style.left = `${p.x}px`;
      p.el.style.top = `${p.y}px`;
      p.el.style.display = p.vis ? 'flex' : 'none';
    });
  }

  const onPointerDown = (e: PointerEvent) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      dragging = true; moved = false; lastX = e.clientX; lastY = e.clientY;
    } else if (activePointers.size === 2) {
      dragging = false; moved = true;
      const [a, b] = [...activePointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    try { renderer.domElement.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = activePointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (activePointers.size >= 2) {
      moved = true;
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
    if (Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) > 3) moved = true;
    theta -= (e.clientX - lastX) * 0.005;
    phi = Math.max(-0.8, Math.min(1.2, phi + (e.clientY - lastY) * 0.004));
    lastX = e.clientX; lastY = e.clientY;
    updateCamera();
  };
  const onPointerUp = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    pinchDist = 0;
    if (activePointers.size === 1) {
      const rest = [...activePointers.values()][0];
      dragging = true; lastX = rest.x; lastY = rest.y;
    } else if (activePointers.size === 0) {
      dragging = false;
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    radius = clampRadius(radius + e.deltaY * 0.03);
    updateCamera();
  };
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const onClick = (e: MouseEvent) => {
    if (moved) return;
    const b = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(hitMeshes, false)[0];
    if (hit) onSelectMode?.(String(hit.object.userData.mode));
  };
  /** 悬停星体本体也能看「正在运行的智能体在执行什么任务」（不只在标签上） */
  const onCanvasMove = (e: PointerEvent) => {
    if (dragging || activePointers.size > 0) return;
    const b = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(hitMeshes, false)[0];
    if (hit) {
      canvasHoverKey = String(hit.object.userData.mode);
      showTipAt(canvasHoverKey, e.clientX, e.clientY);
    } else if (canvasHoverKey) {
      canvasHoverKey = '';
      hideIfFree();
    }
  };
  const onCanvasLeave = () => {
    canvasHoverKey = '';
    hideIfFree();
  };
  renderer.domElement.style.touchAction = 'none';
  renderer.domElement.style.cursor = 'grab';
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  renderer.domElement.addEventListener('pointermove', onCanvasMove);
  renderer.domElement.addEventListener('pointerleave', onCanvasLeave);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
  renderer.domElement.addEventListener('click', onClick);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(host);
  resize();

  const clock = new THREE.Clock();
  let frameId = 0;
  let lastStatsEmit = 0;
  function animate() {
    if (disposed) return;
    frameId = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const prevCollisions = physics.collisions;
    const prevBounces = physics.boundaryBounces;
    const anyActive = nodes.some((n) => n.active);
    const result = anyActive
      ? stepNebulaPhysics(bodies, physics, dt, t)
      : { collisions: physics.collisions, boundaryBounces: physics.boundaryBounces, avgSpeed: 0, settled: true, lastCollision: physics.lastCollision };
    core.rotation.y += dt * 0.35;
    core.rotation.x += dt * 0.18;
    coreGlow.scale.setScalar(1 + Math.sin(t * 1.5) * 0.08);
    nodes.forEach((n, i) => {
      const body = bodies[i];
      if (n.active) {
        n.group.position.set(body.pos.x, body.pos.y, body.pos.z);
        n.hit.rotation.y += dt * 0.16;
        n.material.emissiveIntensity = (n.waiting ? 0.55 : 0.46) + (0.5 + Math.sin(t * 2.1 + i) * 0.2) * 0.22;
        n.group.scale.setScalar(1 + Math.sin(t * 1.9 + i) * 0.025);
        (n.ring.material as THREE.MeshBasicMaterial).opacity = 0.44 + Math.sin(t * 2.3 + i) * 0.16;
      } else {
        // 无任务星球：静止在待命位置，不旋转、不发光、光环熄灭
        body.pos.x = n.restPos.x; body.pos.y = n.restPos.y; body.pos.z = n.restPos.z;
        body.vel.x = 0; body.vel.y = 0; body.vel.z = 0;
        n.group.position.set(n.restPos.x, n.restPos.y, n.restPos.z);
        n.material.emissiveIntensity = 0.08;
        n.group.scale.setScalar(0.97);
        (n.ring.material as THREE.MeshBasicMaterial).opacity = 0.05;
      }
    });
    if (physics.collisions > prevCollisions) {
      const a = nodes.find((n) => n.mode.key === physics.lastCollision.split(' ↔ ')[0]);
      const b = nodes.find((n) => n.mode.key === physics.lastCollision.split(' ↔ ')[1]);
      if (a && b) addFlash(a.group.position.clone().add(b.group.position).multiplyScalar(0.5), 0xf0c47a);
    }
    if (physics.boundaryBounces > prevBounces) {
      const n = nodes[Math.floor(t) % nodes.length];
      if (n) addFlash(n.group.position.clone(), 0x7cc0ff);
    }
    vehicles.forEach((v, idx) => {
      const active = nodes[idx]?.active ?? false;
      if (active) v.angle += dt * v.speed;
      v.group.rotation.y = -v.angle - v.phase;
      v.model.position.set(v.radius, active ? Math.sin(t + v.phase) * 0.08 : 0, 0);
    });
    flowDots.forEach((d) => {
      const a = t * 0.55 + d.phase;
      d.mesh.position.set(Math.cos(a) * d.radius, Math.sin(a * 1.4) * d.radius * 0.3, Math.sin(a) * d.radius);
    });
    if (showFlow) {
      for (const p of packets) {
        const pos = p.mesh.position, vel = p.vel;
        const to = p.target.position.clone().sub(pos);
        const d = to.length();
        if (d > 0.01) vel.addScaledVector(to.normalize(), 0.14 * dt);
        vel.multiplyScalar(Math.max(0, 1 - 0.2 * dt));
        const sp = vel.length();
        if (sp > 3.2) vel.multiplyScalar(3.2 / sp);
        pos.addScaledVector(vel, dt);
        const e = (pos.x / 27) ** 2 + (pos.y / 12) ** 2 + (pos.z / 19) ** 2;
        if (e > 1) {
          const s = 1 / Math.sqrt(e);
          pos.multiplyScalar(s);
          const n = new THREE.Vector3(pos.x / 27 ** 2, pos.y / 12 ** 2, pos.z / 19 ** 2).normalize();
          const dot = vel.dot(n);
          if (dot > 0) vel.addScaledVector(n, -1.45 * dot);
        }
        if (d < p.target.userData.size + 1.4 || pos.length() < 2.2) {
          vel.addScaledVector(pos.clone().normalize(), 6 * dt);
        }
      }
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.life += dt;
      f.mesh.lookAt(camera.position);
      f.mesh.scale.setScalar(1 + f.life * 4.5);
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 - f.life * 1.4);
      if (f.life > 0.7) {
        cloud.remove(f.mesh);
        f.mesh.geometry.dispose();
        (f.mesh.material as THREE.Material).dispose();
        flashes.splice(i, 1);
      }
    }
    stars.rotation.y += dt * 0.002;
    placeLabels();
    if (onStats && t - lastStatsEmit > 0.5) {
      lastStatsEmit = t;
      onStats({ settled: result.settled, collisions: physics.collisions, boundaryBounces: physics.boundaryBounces });
    }
    renderer.render(scene, camera);
  }
  animate();

  return {
    wake: () => { injectNebulaEnergy(bodies); physics.settled = false; },
    setFlow: (enabled: boolean) => {
      showFlow = enabled;
      packets.forEach((p) => { p.mesh.visible = enabled; });
      if (enabled && physics.settled) injectNebulaEnergy(bodies);
    },
    setLight: (enabled: boolean) => {
      // enabled = 亮色主题：较亮的暮蓝星场 + 更高曝光；暗色 = 深空
      scene.background = new THREE.Color(enabled ? 0x1c3357 : 0x050812);
      if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(enabled ? 0x1c3357 : 0x050812);
      renderer.toneMappingExposure = enabled ? 1.5 : 1.22;
      const starMat = stars.material as THREE.PointsMaterial;
      starMat.opacity = enabled ? 0.55 : 0.95;
      starMat.needsUpdate = true;
    },
    zoomBy: (factor: number) => {
      radius = clampRadius(radius * factor);
      updateCamera();
    },
    resetView: () => {
      theta = isPortrait() ? 0.12 : 0.25;
      phi = isPortrait() ? 0.15 : 0.22;
      radius = fitRadius();
      updateCamera();
      injectNebulaEnergy(bodies);
      physics.settled = false;
    },
    resize,
    getStats: () => ({
      settled: physics.settled, collisions: physics.collisions,
      boundaryBounces: physics.boundaryBounces, count: nodes.length,
    }),
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      ro?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onCanvasMove);
      renderer.domElement.removeEventListener('pointerleave', onCanvasLeave);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('click', onClick);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
          obj.geometry.dispose();
          const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
          materials.forEach((m) => m.dispose());
        }
      });
      textures.forEach((tx) => tx.dispose());
      starTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      labelHost.remove();
      tip.remove();
    },
  };
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c] || c));
}
