export type BoardTemplateKey = 'smart-switch-board' | 'robot-controller' | 'sensor-node';
export type BoardPartKind = 'mcu' | 'power' | 'button' | 'led' | 'resistor' | 'relay' | 'header' | 'sensor' | 'driver';
export type BoardCheckStatus = 'pass' | 'warn' | 'error';

export interface BoardTemplateMeta {
  key: BoardTemplateKey;
  label: string;
  description: string;
  widthMm: number;
  heightMm: number;
}

export interface BoardPinDef {
  id: string;
  label: string;
  x: number;
  y: number;
  isolation?: boolean;
}

export interface BoardPart {
  id: string;
  ref: string;
  name: string;
  kind: BoardPartKind;
  x: number;
  y: number;
  w: number;
  h: number;
  pins: BoardPinDef[];
  keepout?: { side: 'left' | 'right' | 'top' | 'bottom'; depth: number; label: string };
}

export interface BoardNet {
  id: string;
  label: string;
  color: string;
  category: 'power' | 'ground' | 'signal' | 'isolated';
  pins: Array<{ ref: string; pin: string }>;
}

export interface BoardProject {
  template: BoardTemplateKey;
  title: string;
  widthMm: number;
  heightMm: number;
  parts: BoardPart[];
  nets: BoardNet[];
}

export interface BoardCheck {
  id: string;
  label: string;
  status: BoardCheckStatus;
  detail: string;
  short: string;
}

export interface BoardBomRow {
  refs: string[];
  name: string;
  footprint: string;
  qty: number;
}

export interface BoardGerberPackage {
  outline: string;
  topCopper: string;
  drill: string;
  readme: string;
}

export interface BoardLibraryItem {
  kind: BoardPartKind;
  name: string;
  w: number;
  h: number;
  pins: BoardPinDef[];
}

export const BOARD_TEMPLATES: readonly BoardTemplateMeta[] = [
  {
    key: 'smart-switch-board',
    label: '低电压智能开关控制板',
    description: 'ESP32-C3 + 五脚继电器模块接口 + 实体按键 + 状态灯',
    widthMm: 86,
    heightMm: 52,
  },
  {
    key: 'robot-controller',
    label: '桌面机器人控制板',
    description: 'ESP32 + 双路电机驱动接口 + 舵机/超声/I2C 扩展',
    widthMm: 96,
    heightMm: 64,
  },
  {
    key: 'sensor-node',
    label: '环境传感器节点',
    description: 'ESP32-C3 + DHT22 + 光敏传感器 + 状态灯',
    widthMm: 66,
    heightMm: 48,
  },
] as const;

export const BOARD_LIBRARY: readonly BoardLibraryItem[] = [
  {
    kind: 'header',
    name: '3 针排针',
    w: 9,
    h: 10,
    pins: [
      { id: '1', label: 'VCC', x: 3, y: 2 },
      { id: '2', label: 'GND', x: 3, y: 5 },
      { id: '3', label: 'SIG', x: 3, y: 8 },
    ],
  },
  {
    kind: 'sensor',
    name: '传感器模块',
    w: 14,
    h: 12,
    pins: [
      { id: '1', label: 'VCC', x: 3, y: 2 },
      { id: '2', label: 'GND', x: 3, y: 5 },
      { id: '3', label: 'SIG', x: 3, y: 8 },
    ],
  },
  {
    kind: 'button',
    name: '轻触按键',
    w: 10,
    h: 7,
    pins: [
      { id: 'A', label: 'A', x: 2, y: 3.5 },
      { id: 'B', label: 'B', x: 8, y: 3.5 },
    ],
  },
  {
    kind: 'resistor',
    name: '限流电阻',
    w: 9,
    h: 5,
    pins: [
      { id: 'A', label: 'A', x: 1.5, y: 2.5 },
      { id: 'B', label: 'B', x: 7.5, y: 2.5 },
    ],
  },
] as const;

function pin(id: string, label: string, x: number, y: number, isolation = false): BoardPinDef {
  return { id, label, x, y, ...(isolation ? { isolation: true } : {}) };
}

function part(
  id: string,
  ref: string,
  name: string,
  kind: BoardPartKind,
  x: number,
  y: number,
  w: number,
  h: number,
  pins: BoardPinDef[],
  keepout?: BoardPart['keepout'],
): BoardPart {
  return { id, ref, name, kind, x, y, w, h, pins, ...(keepout ? { keepout } : {}) };
}

function net(
  id: string,
  label: string,
  color: string,
  category: BoardNet['category'],
  pins: Array<[string, string]>,
): BoardNet {
  return { id, label, color, category, pins: pins.map(([ref, pinId]) => ({ ref, pin: pinId })) };
}

function switchBoardNets(): BoardNet[] {
  return [
    net('5v', '5V', '#e85d4a', 'power', [['J1', '5V'], ['U1', '5V'], ['K1', 'VCC']]),
    net('gnd', 'GND', '#4f5963', 'ground', [
      ['J1', 'GND'], ['U1', 'GND'], ['U1', 'GND2'], ['K1', 'GND'], ['J2', 'GND'], ['SW1', 'B'], ['D1', 'K'],
    ]),
    net('3v3', '3.3V', '#df8f2d', 'power', [['U1', '3V3'], ['J2', '3V3']]),
    net('btn', 'BUTTON', '#3f8fc4', 'signal', [['SW1', 'A'], ['U1', 'GPIO4']]),
    net('relay', 'RELAY', '#2f9b82', 'signal', [['U1', 'GPIO5'], ['K1', 'IN']]),
    net('led_gpio', 'LED_GPIO', '#8f66bd', 'signal', [['U1', 'GPIO6'], ['R1', 'A']]),
    net('led_a', 'LED_A', '#d46a9b', 'signal', [['R1', 'B'], ['D1', 'A']]),
    net('sensor', 'SENSOR', '#5d8f3f', 'signal', [['U1', 'GPIO7'], ['J2', 'SIG']]),
  ];
}

function robotBoardNets(): BoardNet[] {
  return [
    net('vm', 'VM 6V', '#e85d4a', 'power', [['J1', 'VM'], ['U2', 'VM']]),
    net('gnd', 'GND', '#4f5963', 'ground', [
      ['J1', 'GND'], ['U1', 'GND'], ['U2', 'GND'], ['J2', 'GND'], ['J3', 'GND'], ['J4', 'GND'],
    ]),
    net('5v', '5V', '#df8f2d', 'power', [['U1', '5V'], ['U2', 'VCC'], ['J2', 'VCC'], ['J3', 'VCC']]),
    net('3v3', '3.3V', '#d8aa31', 'power', [['U1', '3V3'], ['J4', 'VCC']]),
    net('ain1', 'AIN1', '#3f8fc4', 'signal', [['U1', 'AIN1'], ['U2', 'AIN1']]),
    net('ain2', 'AIN2', '#3f8fc4', 'signal', [['U1', 'AIN2'], ['U2', 'AIN2']]),
    net('bin1', 'BIN1', '#2f9b82', 'signal', [['U1', 'BIN1'], ['U2', 'BIN1']]),
    net('bin2', 'BIN2', '#2f9b82', 'signal', [['U1', 'BIN2'], ['U2', 'BIN2']]),
    net('pwma', 'PWMA', '#8f66bd', 'signal', [['U1', 'PWMA'], ['U2', 'PWMA']]),
    net('pwmb', 'PWMB', '#8f66bd', 'signal', [['U1', 'PWMB'], ['U2', 'PWMB']]),
    net('servo', 'SERVO', '#d46a9b', 'signal', [['U1', 'SERVO'], ['J2', 'SIG']]),
    net('trig', 'TRIG', '#5d8f3f', 'signal', [['U1', 'TRIG'], ['J3', 'TRIG']]),
    net('echo', 'ECHO', '#5d8f3f', 'signal', [['U1', 'ECHO'], ['J3', 'ECHO']]),
    net('sda', 'SDA', '#318aa5', 'signal', [['U1', 'SDA'], ['J4', 'SDA']]),
    net('scl', 'SCL', '#318aa5', 'signal', [['U1', 'SCL'], ['J4', 'SCL']]),
  ];
}

function sensorNodeNets(): BoardNet[] {
  return [
    net('5v', '5V', '#e85d4a', 'power', [['J1', '5V'], ['U1', '5V']]),
    net('gnd', 'GND', '#4f5963', 'ground', [
      ['J1', 'GND'], ['U1', 'GND'], ['J2', 'GND'], ['J3', 'GND'], ['D1', 'K'],
    ]),
    net('3v3', '3.3V', '#df8f2d', 'power', [['U1', '3V3'], ['J2', 'VCC'], ['J3', 'VCC']]),
    net('dht', 'DHT_DATA', '#3f8fc4', 'signal', [['U1', 'GPIO4'], ['J2', 'SIG']]),
    net('light', 'LIGHT', '#2f9b82', 'signal', [['U1', 'GPIO5'], ['J3', 'SIG']]),
    net('led_gpio', 'LED_GPIO', '#8f66bd', 'signal', [['U1', 'GPIO6'], ['R1', 'A']]),
    net('led_a', 'LED_A', '#d46a9b', 'signal', [['R1', 'B'], ['D1', 'A']]),
  ];
}

export function createBoardProject(template: BoardTemplateKey = 'smart-switch-board'): BoardProject {
  if (template === 'robot-controller') {
    return {
      template,
      title: '桌面机器人控制板',
      widthMm: 96,
      heightMm: 64,
      parts: [
        part('pwr', 'J1', '6V 电源输入', 'power', 5, 22, 10, 14, [
          pin('VM', 'VM', 3, 4), pin('GND', 'GND', 3, 10),
        ]),
        part('mcu', 'U1', 'ESP32 DevKit', 'mcu', 20, 10, 26, 36, [
          pin('3V3', '3V3', 5, 6), pin('GND', 'GND', 5, 11), pin('5V', '5V', 5, 16),
          pin('PWMA', 'PWM A', 5, 22), pin('PWMB', 'PWM B', 5, 27), pin('AIN1', 'AIN1', 5, 32),
          pin('AIN2', 'AIN2', 22, 6), pin('BIN1', 'BIN1', 22, 12), pin('BIN2', 'BIN2', 22, 18),
          pin('SERVO', 'SERVO', 22, 24), pin('TRIG', 'TRIG', 22, 29), pin('ECHO', 'ECHO', 22, 34),
          pin('SDA', 'SDA', 12, 36), pin('SCL', 'SCL', 17, 36),
        ]),
        part('driver', 'U2', 'TB6612 双电机驱动', 'driver', 54, 14, 24, 34, [
          pin('VM', 'VM', 4, 4), pin('VCC', 'VCC', 4, 9), pin('GND', 'GND', 4, 14),
          pin('PWMA', 'PWMA', 4, 21), pin('PWMB', 'PWMB', 4, 27), pin('AIN1', 'AIN1', 4, 32),
          pin('AIN2', 'AIN2', 19, 6), pin('BIN1', 'BIN1', 19, 12), pin('BIN2', 'BIN2', 19, 18),
        ]),
        part('servo', 'J2', '舵机接口', 'header', 81, 7, 10, 11, [
          pin('VCC', '5V', 3, 2), pin('GND', 'GND', 3, 5), pin('SIG', 'SIG', 3, 9),
        ]),
        part('ultrasonic', 'J3', '3.3V 超声接口', 'header', 81, 22, 10, 13, [
          pin('VCC', '5V', 3, 2), pin('GND', 'GND', 3, 5), pin('TRIG', 'TRIG', 3, 8), pin('ECHO', 'ECHO', 3, 11),
        ]),
        part('i2c', 'J4', 'I2C 扩展', 'header', 81, 43, 10, 12, [
          pin('VCC', '3V3', 3, 2), pin('GND', 'GND', 3, 5), pin('SDA', 'SDA', 3, 8), pin('SCL', 'SCL', 3, 11),
        ]),
      ],
      nets: robotBoardNets(),
    };
  }
  if (template === 'sensor-node') {
    return {
      template,
      title: '环境传感器节点',
      widthMm: 66,
      heightMm: 48,
      parts: [
        part('pwr', 'J1', '5V 输入', 'power', 4, 14, 9, 12, [
          pin('5V', '5V', 3, 3), pin('GND', 'GND', 3, 8),
        ]),
        part('mcu', 'U1', 'ESP32-C3 Mini', 'mcu', 17, 8, 22, 28, [
          pin('5V', '5V', 4, 4), pin('GND', 'GND', 4, 8), pin('3V3', '3V3', 4, 12),
          pin('GPIO4', 'GPIO4', 18, 5), pin('GPIO5', 'GPIO5', 18, 10), pin('GPIO6', 'GPIO6', 18, 15),
        ]),
        part('dht', 'J2', 'DHT22 接口', 'sensor', 43, 4, 14, 12, [
          pin('VCC', 'VCC', 3, 2), pin('SIG', 'SIG', 3, 5), pin('GND', 'GND', 3, 9),
        ]),
        part('light', 'J3', '光敏传感器', 'sensor', 43, 20, 14, 10, [
          pin('VCC', 'VCC', 3, 2), pin('SIG', 'SIG', 3, 5), pin('GND', 'GND', 3, 8),
        ]),
        part('resistor', 'R1', '限流电阻', 'resistor', 18, 40, 9, 5, [
          pin('A', 'A', 1.5, 2.5), pin('B', 'B', 7.5, 2.5),
        ]),
        part('led', 'D1', '状态 LED', 'led', 43, 34, 10, 8, [
          pin('A', 'A', 2, 4), pin('K', 'K', 8, 4),
        ]),
      ],
      nets: sensorNodeNets(),
    };
  }
  return {
    template: 'smart-switch-board',
    title: '低电压智能开关控制板',
    widthMm: 86,
    heightMm: 52,
    parts: [
      part('pwr', 'J1', '5V 电源输入', 'power', 5, 18, 10, 14, [
        pin('5V', '5V', 3, 4), pin('GND', 'GND', 3, 10),
      ]),
      part('mcu', 'U1', 'ESP32-C3 Mini', 'mcu', 21, 10, 24, 30, [
        pin('5V', '5V', 4, 5), pin('GND', 'GND', 4, 10), pin('3V3', '3V3', 4, 15),
        pin('GPIO4', 'GPIO4', 20, 5), pin('GPIO5', 'GPIO5', 20, 10), pin('GPIO6', 'GPIO6', 20, 15),
        pin('GPIO7', 'GPIO7', 20, 20), pin('GND2', 'GND', 4, 25),
      ]),
      part('button', 'SW1', '实体按键', 'button', 8, 5, 10, 7, [
        pin('A', 'A', 2, 3.5), pin('B', 'B', 8, 3.5),
      ]),
      part('resistor', 'R1', '限流电阻', 'resistor', 52, 5, 9, 5, [
        pin('A', 'A', 1.5, 2.5), pin('B', 'B', 7.5, 2.5),
      ]),
      part('led', 'D1', '状态 LED', 'led', 67, 4, 9, 8, [
        pin('A', 'A', 2, 4), pin('K', 'K', 7, 4),
      ]),
      part('relay', 'K1', '隔离继电器模块', 'relay', 61, 18, 18, 24, [
        pin('VCC', 'VCC', 4, 4), pin('GND', 'GND', 4, 9), pin('IN', 'IN', 4, 14),
        pin('COM', 'COM', 13, 19, true), pin('NO', 'NO', 13, 23, true),
      ], { side: 'right', depth: 7, label: '继电器负载侧隔离区' }),
      part('sensor', 'J2', '传感器扩展', 'header', 5, 38, 10, 10, [
        pin('3V3', '3V3', 3, 2), pin('GND', 'GND', 3, 5), pin('SIG', 'GPIO7', 3, 8),
      ]),
    ],
    nets: switchBoardNets(),
  };
}

export function boardPinPosition(project: BoardProject, ref: string, pinId: string): { x: number; y: number } | null {
  const p = project.parts.find((item) => item.ref === ref);
  const pn = p?.pins.find((item) => item.id === pinId);
  if (!p || !pn) return null;
  return { x: p.x + pn.x, y: p.y + pn.y };
}

const NEW_NET_COLORS = ['#3f8fc4', '#2f9b82', '#8f66bd', '#d46a9b', '#5d8f3f', '#c47d35'];

export function boardPinNet(project: BoardProject, ref: string, pinId: string): BoardNet | undefined {
  return project.nets.find((net) => net.pins.some((item) => item.ref === ref && item.pin === pinId));
}

/**
 * 把器件引脚挂到已有网络、创建新信号网络，或传 null 断开连接。
 * 一个引脚同一时刻只能属于一个网络，避免界面产生接线歧义。
 */
export function connectBoardPinToNet(
  project: BoardProject,
  ref: string,
  pinId: string,
  netId: string | null,
): void {
  const part = project.parts.find((item) => item.ref === ref);
  const pin = part?.pins.find((item) => item.id === pinId);
  if (!part || !pin || pin.isolation) return;
  for (const net of project.nets) {
    net.pins = net.pins.filter((item) => !(item.ref === ref && item.pin === pinId));
  }
  if (!netId) return;
  const existing = project.nets.find((net) => net.id === netId);
  if (existing) {
    existing.pins.push({ ref, pin: pinId });
    return;
  }
  if (netId !== '__new__') return;

  const usedIds = new Set(project.nets.map((net) => net.id));
  let idIndex = 1;
  while (usedIds.has(`net_${idIndex}`)) idIndex += 1;
  const baseLabel = `${ref}_${pin.label || pinId}`;
  let label = baseLabel;
  let labelIndex = 2;
  while (project.nets.some((net) => net.label === label)) {
    label = `${baseLabel}_${labelIndex}`;
    labelIndex += 1;
  }
  project.nets.push({
    id: `net_${idIndex}`,
    label,
    color: NEW_NET_COLORS[project.nets.length % NEW_NET_COLORS.length],
    category: 'signal',
    pins: [{ ref, pin: pinId }],
  });
}

export function routeBoardNet(project: BoardProject, boardNet: BoardNet): Array<Array<{ x: number; y: number }>> {
  const positions = boardNet.pins
    .map((item) => boardPinPosition(project, item.ref, item.pin))
    .filter((item): item is { x: number; y: number } => !!item);
  if (positions.length < 2) return [];
  const origin = positions[0];
  return positions.slice(1).map((target) => {
    const midX = Math.round(((origin.x + target.x) / 2) * 10) / 10;
    return [
      { ...origin },
      { x: midX, y: origin.y },
      { x: midX, y: target.y },
      { ...target },
    ];
  });
}

function rectsOverlap(a: BoardPart, b: BoardPart): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function keepoutRect(p: BoardPart): { x: number; y: number; w: number; h: number } | null {
  if (!p.keepout) return null;
  if (p.keepout.side === 'right') return { x: p.x + p.w, y: p.y, w: p.keepout.depth, h: p.h };
  if (p.keepout.side === 'left') return { x: p.x - p.keepout.depth, y: p.y, w: p.keepout.depth, h: p.h };
  if (p.keepout.side === 'top') return { x: p.x, y: p.y - p.keepout.depth, w: p.w, h: p.keepout.depth };
  return { x: p.x, y: p.y + p.h, w: p.w, h: p.keepout.depth };
}

export function validateBoard(project: BoardProject): BoardCheck[] {
  const checks: BoardCheck[] = [];
  const refs = new Set<string>();
  const duplicates = new Set<string>();
  for (const p of project.parts) {
    if (refs.has(p.ref)) duplicates.add(p.ref);
    refs.add(p.ref);
  }
  const out = project.parts.filter((p) => p.x < 0 || p.y < 0 || p.x + p.w > project.widthMm || p.y + p.h > project.heightMm);
  checks.push({
    id: 'bounds',
    label: '板框与器件边界',
    status: out.length ? 'error' : 'pass',
    short: out.length ? `${out.length} 个越界` : '全部在板内',
    detail: out.length
      ? `超出板框：${out.map((p) => p.ref).join('、')}`
      : `${project.parts.length} 个器件均位于 ${project.widthMm} × ${project.heightMm} mm 板框内`,
  });

  const overlaps: string[] = [];
  for (let i = 0; i < project.parts.length; i++) {
    for (let j = i + 1; j < project.parts.length; j++) {
      if (rectsOverlap(project.parts[i], project.parts[j])) {
        overlaps.push(`${project.parts[i].ref}×${project.parts[j].ref}`);
      }
    }
  }
  checks.push({
    id: 'overlap',
    label: '器件碰撞',
    status: overlaps.length ? 'error' : 'pass',
    short: overlaps.length ? `${overlaps.length} 处重叠` : '无重叠',
    detail: overlaps.length ? `重叠：${overlaps.join('、')}` : '器件外框未相互重叠',
  });

  const validRefs = new Set(project.parts.map((p) => p.ref));
  const brokenNets = project.nets.filter((n) => n.pins.some((p) => !validRefs.has(p.ref) || !project.parts.find((x) => x.ref === p.ref)?.pins.some((pin) => pin.id === p.pin)));
  checks.push({
    id: 'netlist',
    label: '网络表',
    status: brokenNets.length || duplicates.size ? 'error' : 'pass',
    short: brokenNets.length || duplicates.size ? '存在断网' : `${project.nets.length} 个网络`,
    detail: duplicates.size
      ? `位号重复：${[...duplicates].join('、')}`
      : brokenNets.length
        ? `未找到引脚：${brokenNets.map((n) => n.label).join('、')}`
        : '每个网络端点都能映射到真实器件引脚',
  });

  const hasPower = project.nets.some((n) => n.category === 'power' && n.pins.length >= 2);
  const hasGround = project.nets.some((n) => n.category === 'ground' && n.pins.length >= 2);
  checks.push({
    id: 'power',
    label: '电源与地',
    status: hasPower && hasGround ? 'pass' : 'error',
    short: hasPower && hasGround ? '供电闭合' : '缺少电源/地',
    detail: hasPower && hasGround ? '检测到电源网络与公共地网络' : '至少需要一条供电网络和一条公共地网络',
  });

  const connectedPins = new Map<string, string[]>();
  for (const net of project.nets) {
    for (const endpoint of net.pins) {
      const key = `${endpoint.ref}:${endpoint.pin}`;
      connectedPins.set(key, [...(connectedPins.get(key) || []), net.label]);
    }
  }
  const unconnected: string[] = [];
  const multiNet: string[] = [];
  for (const part of project.parts) {
    for (const pin of part.pins) {
      if (pin.isolation) continue;
      const nets = connectedPins.get(`${part.ref}:${pin.id}`) || [];
      if (nets.length === 0) unconnected.push(`${part.ref}.${pin.label}`);
      if (nets.length > 1) multiNet.push(`${part.ref}.${pin.label}（${nets.join(' / ')}）`);
    }
  }
  const incompleteNets = project.nets.filter((net) => net.pins.length > 0 && net.pins.length < 2);
  const connectivityBad = unconnected.length > 0 || multiNet.length > 0 || incompleteNets.length > 0;
  checks.push({
    id: 'connectivity',
    label: '引脚连接',
    status: connectivityBad ? 'error' : 'pass',
    short: connectivityBad ? `${unconnected.length + multiNet.length + incompleteNets.length} 处待连接` : '全部引脚已归网',
    detail: multiNet.length
      ? `同一引脚被多个网络占用：${multiNet.join('、')}`
      : unconnected.length
        ? `未连接引脚：${unconnected.join('、')}`
        : incompleteNets.length
          ? `单端网络：${incompleteNets.map((net) => net.label).join('、')}`
          : '所有非隔离引脚都已接入网络，且每个有效网络至少连接两个端点',
  });

  const keepoutErrors: string[] = [];
  for (const p of project.parts) {
    const box = keepoutRect(p);
    if (!box || !p.keepout) continue;
    if (box.x < 0 || box.y < 0 || box.x + box.w > project.widthMm || box.y + box.h > project.heightMm) {
      keepoutErrors.push(`${p.ref} ${p.keepout.label}超出板框`);
      continue;
    }
    for (const other of project.parts) {
      if (other.id === p.id) continue;
      if (other.x < box.x + box.w && other.x + other.w > box.x && other.y < box.y + box.h && other.y + other.h > box.y) {
        keepoutErrors.push(`${other.ref} 进入 ${p.ref} 的${p.keepout.label}`);
      }
    }
  }
  checks.push({
    id: 'isolation',
    label: '隔离区',
    status: keepoutErrors.length ? 'error' : 'pass',
    short: keepoutErrors.length ? '隔离区被占用' : '隔离区净空',
    detail: keepoutErrors.length ? keepoutErrors.join('；') : '继电器负载侧保留净空；本板只布低电压控制信号，市电端子与走线不进入板内',
  });

  checks.push({
    id: 'routing',
    label: '原型走线',
    status: 'warn',
    short: '需 KiCad/DFM 复核',
    detail: 'Gerber 走线由原型按网络生成，未做载流、阻抗、间距、丝印和生产签核；投板前必须在 KiCad/厂家 DFM 中复核',
  });
  return checks;
}

export function boardBom(project: BoardProject): BoardBomRow[] {
  const groups = new Map<string, BoardBomRow>();
  for (const p of project.parts) {
    const key = `${p.name}|${p.kind}|${p.w}×${p.h}`;
    const row = groups.get(key);
    if (row) {
      row.refs.push(p.ref);
      row.qty += 1;
    } else {
      groups.set(key, { refs: [p.ref], name: p.name, footprint: `${p.w}×${p.h} mm`, qty: 1 });
    }
  }
  return [...groups.values()].map((row) => ({ ...row, refs: [...row.refs].sort() }));
}

function gerberCoord(value: number): string {
  return String(Math.round(value * 1_000_000));
}

function gerberHeader(name: string): string[] {
  return [
    `G04 ${name}*`,
    'G04 YanZhi electronics studio prototype; verify in KiCad/DFM before fabrication*',
    '%FSLAX46Y46*%',
    '%MOMM*%',
    '%LPD*%',
  ];
}

export function generateBoardGerber(project: BoardProject): BoardGerberPackage {
  const outline = [...gerberHeader('Edge.Cuts board outline'), '%ADD10C,0.150000*%', 'D10*'];
  const x0 = 0;
  const y0 = 0;
  const x1 = project.widthMm;
  const y1 = project.heightMm;
  outline.push(
    `X${gerberCoord(x0)}Y${gerberCoord(y0)}D02*`,
    `X${gerberCoord(x1)}Y${gerberCoord(y0)}D01*`,
    `X${gerberCoord(x1)}Y${gerberCoord(y1)}D01*`,
    `X${gerberCoord(x0)}Y${gerberCoord(y1)}D01*`,
    `X${gerberCoord(x0)}Y${gerberCoord(y0)}D01*`,
    'M02*',
  );

  const copper = [
    ...gerberHeader('F.Cu prototype copper'),
    '%ADD11R,1.200000X1.200000*%',
    '%ADD12C,0.300000*%',
  ];
  for (const net of project.nets) {
    copper.push(`G04 NET ${net.label}*`, 'D12*');
    for (const path of routeBoardNet(project, net)) {
      if (path.length < 2) continue;
      copper.push(`X${gerberCoord(path[0].x)}Y${gerberCoord(path[0].y)}D02*`);
      for (const point of path.slice(1)) {
        copper.push(`X${gerberCoord(point.x)}Y${gerberCoord(point.y)}D01*`);
      }
    }
    copper.push('D11*');
    for (const endpoint of net.pins) {
      const pos = boardPinPosition(project, endpoint.ref, endpoint.pin);
      if (!pos) continue;
      copper.push(`X${gerberCoord(pos.x)}Y${gerberCoord(pos.y)}D03*`);
    }
  }
  copper.push('M02*');

  const drill = [
    'M48',
    '; YanZhi electronics studio prototype drill file',
    'METRIC,TZ',
    'T1C0.800',
    '%',
    'T1',
  ];
  for (const net of project.nets) {
    for (const endpoint of net.pins) {
      const pos = boardPinPosition(project, endpoint.ref, endpoint.pin);
      if (!pos) continue;
      drill.push(`X${pos.x.toFixed(3)}Y${pos.y.toFixed(3)}`);
    }
  }
  drill.push('M30');

  const readme = [
    `# ${project.title} · 原型制造包`,
    '',
    `板框：${project.widthMm} × ${project.heightMm} mm`,
    `网络：${project.nets.length}，器件：${project.parts.length}`,
    '',
    '文件：',
    '- `board-outline.gbr`：板框原型',
    '- `top-copper.gbr`：单层演示铜箔/焊盘',
    '- `drills.xln`：0.8 mm 过孔/插件孔原型',
    '- `bom.csv`：物料清单',
    '',
    '边界：这是可打开检查的原型 Gerber，不是已通过 DRC/DFM 的量产制造包。',
    '投板前必须在 KiCad Gerber Viewer 或板厂 DFM 中复核层定义、间距、线宽、载流、封装和阻焊。',
    '继电器板只布低电压控制侧；市电/负载端子必须在板外使用认证继电器模块与隔离结构。',
  ].join('\n');

  return { outline: outline.join('\n'), topCopper: copper.join('\n'), drill: drill.join('\n'), readme };
}

export function boardBomCsv(project: BoardProject): string {
  const rows = boardBom(project);
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  return [
    ['位号', '名称', '封装', '数量'].map(escape).join(','),
    ...rows.map((row) => [row.refs.join(' '), row.name, row.footprint, String(row.qty)].map(escape).join(',')),
  ].join('\n');
}

export type RobotTemplateKey = 'rover' | 'servo-arm';
export type RobotAction = 'forward' | 'back' | 'left' | 'right' | 'wait' | 'servo' | 'stop';

export interface RobotStep {
  id: string;
  action: RobotAction;
  value: number;
  channel?: number;
}

export interface RobotConfig {
  template: RobotTemplateKey;
  title: string;
  obstacleStopCm: number;
  servoMinUs: number;
  servoMaxUs: number;
  program: RobotStep[];
}

export interface RobotTemplateMeta {
  key: RobotTemplateKey;
  label: string;
  description: string;
  pins: Record<string, number>;
  parts: Array<{ name: string; qty: number; note: string }>;
}

export const ROBOT_TEMPLATES: readonly RobotTemplateMeta[] = [
  {
    key: 'rover',
    label: '避障小车',
    description: '双路电机 + 3.3V 兼容超声模块，验证运动顺序和停止逻辑',
    pins: { AIN1: 18, AIN2: 19, BIN1: 21, BIN2: 22, PWMA: 23, PWMB: 25, TRIG: 4, ECHO: 5 },
    parts: [
      { name: 'ESP32 DevKit', qty: 1, note: '3.3V 逻辑主控' },
      { name: 'TB6612 / L298N 逻辑兼容驱动', qty: 1, note: '注意电机 VM 独立供电与共地' },
      { name: '3.3V 兼容超声波模块', qty: 1, note: '5V Echo 必须先分压' },
      { name: 'TT 减速电机', qty: 2, note: '与轮径匹配' },
      { name: '3D 打印底盘', qty: 1, note: '可在数控工作室做外壳与支架' },
    ],
  },
  {
    key: 'servo-arm',
    label: '三轴舵机机械臂',
    description: '三个舵机 + 程序角度序列，导出 ESP32Servo 固件',
    pins: { SERVO0: 13, SERVO1: 14, SERVO2: 27 },
    parts: [
      { name: 'ESP32 DevKit', qty: 1, note: '3.3V PWM 主控' },
      { name: 'SG90 / MG90S 舵机', qty: 3, note: '大负载需独立 5V 供电与共地' },
      { name: '机械臂 3D 打印结构件', qty: 1, note: '由数控工作室导出' },
      { name: '5V / 3A 电源', qty: 1, note: '不要从 MCU 板载稳压直接带三个舵机' },
    ],
  },
] as const;

export function robotTemplateMeta(key: RobotTemplateKey): RobotTemplateMeta {
  return ROBOT_TEMPLATES.find((item) => item.key === key) || ROBOT_TEMPLATES[0];
}

function step(id: string, action: RobotAction, value: number, channel?: number): RobotStep {
  return { id, action, value, ...(channel !== undefined ? { channel } : {}) };
}

export function createRobotConfig(template: RobotTemplateKey = 'rover'): RobotConfig {
  if (template === 'servo-arm') {
    return {
      template,
      title: '三轴舵机机械臂',
      obstacleStopCm: 20,
      servoMinUs: 500,
      servoMaxUs: 2500,
      program: [
        step('s1', 'servo', 45, 0),
        step('s2', 'wait', 0.4),
        step('s3', 'servo', 110, 1),
        step('s4', 'servo', 70, 2),
        step('s5', 'wait', 0.4),
        step('s6', 'stop', 0),
      ],
    };
  }
  return {
    template: 'rover',
    title: '避障小车',
    obstacleStopCm: 20,
    servoMinUs: 500,
    servoMaxUs: 2500,
    program: [
      step('s1', 'forward', 1.2),
      step('s2', 'right', 0.55),
      step('s3', 'forward', 1),
      step('s4', 'left', 0.45),
      step('s5', 'stop', 0),
    ],
  };
}

export interface RobotSimulationResult {
  trace: Array<{ x: number; y: number; heading: number }>;
  finalPose: { x: number; y: number; heading: number };
  servoAngles: Array<number | null>;
  blocked: boolean;
  events: string[];
}

export function simulateRobotProgram(config: RobotConfig, arena = { width: 180, height: 110 }): RobotSimulationResult {
  const pose = { x: 38, y: arena.height / 2, heading: 0 };
  const trace = [{ ...pose }];
  const servoAngles: Array<number | null> = [null, null, null];
  const events: string[] = [];
  let blocked = false;
  const obstacle = { x: 124, y: arena.height / 2, r: 13 };
  const margin = 12;

  if (config.template === 'servo-arm') {
    const home = [90, 90, 90];
    servoAngles.splice(0, 3, ...home);
    for (const item of config.program) {
      if (item.action === 'servo') {
        const channel = Math.max(0, Math.min(2, item.channel ?? 0));
        servoAngles[channel] = Math.max(0, Math.min(180, Math.round(item.value)));
        events.push(`舵机 ${channel + 1} → ${servoAngles[channel]}°`);
      } else if (item.action === 'wait') {
        events.push(`保持 ${Math.max(0, item.value).toFixed(1)} 秒`);
      } else if (item.action === 'stop') {
        events.push('停止并保持当前位置');
      }
    }
    return { trace, finalPose: pose, servoAngles, blocked, events };
  }

  const speed = 16;
  for (const item of config.program) {
    if (item.action === 'stop') {
      events.push('电机停止，程序结束');
      continue;
    }
    if (item.action === 'wait') {
      events.push(`等待 ${Math.max(0, item.value).toFixed(1)} 秒`);
      continue;
    }
    if (item.action === 'servo') {
      events.push('当前小车模板未映射舵机通道，已忽略');
      continue;
    }
    const next = { ...pose };
    const seconds = Math.max(0.05, Math.min(5, item.value));
    if (item.action === 'left') next.heading = (next.heading - 90 * seconds) % 360;
    else if (item.action === 'right') next.heading = (next.heading + 90 * seconds) % 360;
    else {
      const direction = item.action === 'back' ? -1 : 1;
      const rad = (next.heading * Math.PI) / 180;
      const distance = speed * seconds * direction;
      const candidateX = next.x + Math.cos(rad) * distance;
      const candidateY = next.y + Math.sin(rad) * distance;
      const outside = candidateX < margin || candidateX > arena.width - margin || candidateY < margin || candidateY > arena.height - margin;
      const hitObstacle = Math.hypot(candidateX - obstacle.x, candidateY - obstacle.y) < obstacle.r + 6;
      const sensorDistanceCm = Math.hypot(obstacle.x - pose.x, obstacle.y - pose.y) * 0.45;
      const obstacleAhead = direction > 0 && Math.cos(rad) > 0.35 && item.action === 'forward' && sensorDistanceCm < config.obstacleStopCm;
      if (outside || hitObstacle || obstacleAhead) {
        blocked = true;
        events.push(`${item.action} 被阻止：${obstacleAhead ? '超声阈值触发' : '边界或障碍碰撞'}`);
        continue;
      }
      next.x = candidateX;
      next.y = candidateY;
    }
    Object.assign(pose, next);
    trace.push({ ...pose });
    events.push(`${item.action} ${seconds.toFixed(1)} 秒`);
  }
  return { trace, finalPose: pose, servoAngles, blocked, events };
}

export function generateRobotFirmware(config: RobotConfig): string {
  const meta = robotTemplateMeta(config.template);
  if (config.template === 'servo-arm') {
    const servoProgram = config.program
      .map((item) => {
        if (item.action === 'servo') return `  servo[${Math.max(0, Math.min(2, item.channel ?? 0))}].write(${Math.max(0, Math.min(180, Math.round(item.value)))}); delay(350);`;
        if (item.action === 'wait') return `  delay(${Math.max(0, Math.round(item.value * 1000))});`;
        return '  // stop: 舵机保持当前位置';
      })
      .join('\n');
    return `#include <Arduino.h>
#include <ESP32Servo.h>

// ${config.title} · generated by YanZhi Electronics Studio
constexpr int SERVO_PINS[3] = {${meta.pins.SERVO0}, ${meta.pins.SERVO1}, ${meta.pins.SERVO2}};
Servo servo[3];

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 3; i++) {
    servo[i].setPeriodHertz(50);
    servo[i].attach(SERVO_PINS[i], ${config.servoMinUs}, ${config.servoMaxUs});
    servo[i].write(90);
  }
  delay(600);
}

void loop() {
${servoProgram}
  while (true) {
    delay(1000);
  }
}
`;
  }
  const pins = meta.pins;
  const program = config.program
    .map((item) => {
      const ms = Math.max(50, Math.round(item.value * 1000));
      if (item.action === 'forward') return `  if (readDistanceCm() < OBSTACLE_STOP_CM) { stopMotors(); delay(250); return; }\n  moveForward(); delay(${ms}); stopMotors();`;
      if (item.action === 'back') return `  moveBackward(); delay(${ms}); stopMotors();`;
      if (item.action === 'left') return `  turnLeft(); delay(${ms}); stopMotors();`;
      if (item.action === 'right') return `  turnRight(); delay(${ms}); stopMotors();`;
      if (item.action === 'wait') return `  stopMotors(); delay(${ms});`;
      return '  stopMotors();';
    })
    .join('\n');
  return `#include <Arduino.h>

// ${config.title} · generated by YanZhi Electronics Studio
constexpr int AIN1 = ${pins.AIN1};
constexpr int AIN2 = ${pins.AIN2};
constexpr int BIN1 = ${pins.BIN1};
constexpr int BIN2 = ${pins.BIN2};
constexpr int PWMA = ${pins.PWMA};
constexpr int PWMB = ${pins.PWMB};
constexpr int TRIG_PIN = ${pins.TRIG};
constexpr int ECHO_PIN = ${pins.ECHO};
constexpr int MOTOR_PWM = 180;
constexpr float OBSTACLE_STOP_CM = ${config.obstacleStopCm.toFixed(1)};

void stopMotors() {
  digitalWrite(AIN1, LOW); digitalWrite(AIN2, LOW);
  digitalWrite(BIN1, LOW); digitalWrite(BIN2, LOW);
  analogWrite(PWMA, 0); analogWrite(PWMB, 0);
}
void moveForward() {
  digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
  digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
  analogWrite(PWMA, MOTOR_PWM); analogWrite(PWMB, MOTOR_PWM);
}
void moveBackward() {
  digitalWrite(AIN1, LOW); digitalWrite(AIN2, HIGH);
  digitalWrite(BIN1, LOW); digitalWrite(BIN2, HIGH);
  analogWrite(PWMA, MOTOR_PWM); analogWrite(PWMB, MOTOR_PWM);
}
void turnLeft() {
  digitalWrite(AIN1, LOW); digitalWrite(AIN2, HIGH);
  digitalWrite(BIN1, HIGH); digitalWrite(BIN2, LOW);
  analogWrite(PWMA, MOTOR_PWM); analogWrite(PWMB, MOTOR_PWM);
}
void turnRight() {
  digitalWrite(AIN1, HIGH); digitalWrite(AIN2, LOW);
  digitalWrite(BIN1, LOW); digitalWrite(BIN2, HIGH);
  analogWrite(PWMA, MOTOR_PWM); analogWrite(PWMB, MOTOR_PWM);
}
float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW); delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 25000UL);
  if (duration == 0) return 999.0f;
  return duration * 0.0343f / 2.0f;
}
void setup() {
  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT);
  pinMode(PWMA, OUTPUT); pinMode(PWMB, OUTPUT);
  pinMode(TRIG_PIN, OUTPUT); pinMode(ECHO_PIN, INPUT);
  stopMotors();
  Serial.begin(115200);
}
void loop() {
${program}
  stopMotors();
  while (true) delay(1000);
}
`;
}

export type SmartSwitchRestoreMode = 'ALWAYS_OFF' | 'RESTORE_DEFAULT_OFF' | 'RESTORE_DEFAULT_ON';
export type SmartSwitchSensor = 'none' | 'DHT22';

export interface SmartSwitchConfig {
  title: string;
  relayPin: number;
  buttonPin: number;
  ledPin: number;
  debounceMs: number;
  restoreMode: SmartSwitchRestoreMode;
  relayActiveLow: boolean;
  sensor: SmartSwitchSensor;
  sensorPin: number;
  autoThresholdC: number;
  autoHeatOn: boolean;
  homeAssistantApi: boolean;
  otaUpdates: boolean;
}

export interface SmartSwitchState {
  relayOn: boolean;
  online: boolean;
  powerCycles: number;
  lastEvent: string;
  history: string[];
}

export const SMART_SWITCH_PRESETS: Array<{ label: string; detail: string; config: SmartSwitchConfig }> = [
  {
    label: '单路懒人开关',
    detail: '实体按键 + 继电器 + 状态灯',
    config: {
      title: '懒人开关',
      relayPin: 5,
      buttonPin: 4,
      ledPin: 6,
      debounceMs: 25,
      restoreMode: 'ALWAYS_OFF',
      relayActiveLow: true,
      sensor: 'none',
      sensorPin: 7,
      autoThresholdC: 30,
      autoHeatOn: false,
      homeAssistantApi: true,
      otaUpdates: true,
    },
  },
  {
    label: '温湿度联动开关',
    detail: 'DHT22 + 超过阈值自动开/关',
    config: {
      title: '温湿度联动开关',
      relayPin: 5,
      buttonPin: 4,
      ledPin: 6,
      debounceMs: 30,
      restoreMode: 'ALWAYS_OFF',
      relayActiveLow: true,
      sensor: 'DHT22',
      sensorPin: 7,
      autoThresholdC: 28,
      autoHeatOn: true,
      homeAssistantApi: true,
      otaUpdates: true,
    },
  },
] as const;

export function defaultSmartSwitchConfig(): SmartSwitchConfig {
  return { ...SMART_SWITCH_PRESETS[0].config };
}

export function createSmartSwitchState(): SmartSwitchState {
  return {
    relayOn: false,
    online: true,
    powerCycles: 0,
    lastEvent: '上电默认关闭',
    history: ['上电默认关闭：ALWAYS_OFF'],
  };
}

export function pressSmartSwitch(state: SmartSwitchState, offline?: boolean): SmartSwitchState {
  const isOffline = offline ?? !state.online;
  const relayOn = !state.relayOn;
  const event = isOffline ? `离线本地按键：${relayOn ? '开' : '关'}` : `物理按键：${relayOn ? '开' : '关'}`;
  return {
    ...state,
    relayOn,
    online: offline === undefined ? state.online : !offline,
    lastEvent: event,
    history: [event, ...state.history].slice(0, 8),
  };
}

export function toggleSmartSwitchFromRemote(state: SmartSwitchState): SmartSwitchState {
  if (!state.online) return { ...state, lastEvent: '离线，远端命令未执行' };
  const relayOn = !state.relayOn;
  const event = `Home Assistant：${relayOn ? '开' : '关'}`;
  return { ...state, relayOn, lastEvent: event, history: [event, ...state.history].slice(0, 8) };
}

export function powerCycleSmartSwitch(state: SmartSwitchState, config: SmartSwitchConfig): SmartSwitchState {
  const relayOn = config.restoreMode === 'RESTORE_DEFAULT_ON';
  const event = `断电恢复 ${config.restoreMode} → ${relayOn ? '开' : '关'}`;
  return {
    ...state,
    relayOn,
    powerCycles: state.powerCycles + 1,
    lastEvent: event,
    history: [event, ...state.history].slice(0, 8),
  };
}

export function slugifyEspHomeName(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return ascii || 'lazy-switch';
}

export function generateEspHomeYaml(config: SmartSwitchConfig): string {
  const name = slugifyEspHomeName(config.title);
  const lines = [
    `esphome:`,
    `  name: ${name}`,
    `  friendly_name: "${config.title.replace(/"/g, '\\"')}"`,
    '',
    'esp32:',
    '  board: esp32-c3-devkitm-1',
    '  framework:',
    '    type: esp-idf',
    '',
    'logger:',
    '',
  ];
  if (config.homeAssistantApi) lines.push('api:', '  reboot_timeout: 15min', '');
  if (config.otaUpdates) lines.push('ota:', '  - platform: esphome', '');
  lines.push(
    'wifi:',
    '  ssid: !secret wifi_ssid',
    '  password: !secret wifi_password',
    '  ap:',
    '    ssid: "LazySwitch-Fallback"',
    '',
    'captive_portal:',
    '',
    'output:',
    '  - platform: gpio',
    '    id: relay_output',
    `    pin: GPIO${config.relayPin}`,
    ...(config.relayActiveLow ? ['    inverted: true'] : []),
    '  - platform: gpio',
    '    id: led_output',
    `    pin: GPIO${config.ledPin}`,
    '',
    'switch:',
    '  - platform: output',
    '    id: relay',
    '    name: "Relay"',
    '    output: relay_output',
    `    restore_mode: ${config.restoreMode}`,
    '    on_turn_on:',
    '      - output.turn_on: led_output',
    '    on_turn_off:',
    '      - output.turn_off: led_output',
    '',
    'binary_sensor:',
    '  - platform: gpio',
    '    id: physical_button',
    '    name: "Physical Button"',
    '    pin:',
    `      number: GPIO${config.buttonPin}`,
    '      mode:',
    '        input: true',
    '        pullup: true',
    '      inverted: true',
    '    filters:',
    `      - delayed_on_off: ${Math.max(5, Math.round(config.debounceMs))}ms`,
    '    on_press:',
    '      - switch.toggle: relay',
    '',
  );
  if (config.sensor === 'DHT22') {
    lines.push(
      'sensor:',
      '  - platform: dht',
      `    pin: GPIO${config.sensorPin}`,
      '    model: DHT22',
      '    temperature:',
      '      name: "Temperature"',
      '    humidity:',
      '      name: "Humidity"',
      '    update_interval: 30s',
      '    on_value:',
      '      - lambda: |-',
      `          if (x > ${config.autoThresholdC.toFixed(1)}) {`,
      `            if (id(relay).state != ${config.autoHeatOn ? 'true' : 'false'}) id(relay).${config.autoHeatOn ? 'turn_on' : 'turn_off'}();`,
      '          }',
      '',
    );
  }
  lines.push(
    '# 安全默认：继电器上电关闭；实体按键离线仍可操作；负载端子只在板外认证继电器模块。',
    '',
  );
  return lines.join('\n');
}

export function smartSwitchBom(config: SmartSwitchConfig): Array<{ name: string; qty: number; note: string }> {
  const rows = [
    { name: 'ESP32-C3 DevKit', qty: 1, note: '3.3V 逻辑主控' },
    { name: '带光耦/隔离的 5V 继电器模块', qty: 1, note: '负载侧在板外，强弱电分腔' },
    { name: '5V 隔离电源', qty: 1, note: '满足继电器线圈与峰值电流' },
    { name: '轻触按键', qty: 1, note: '本地离线仍可开关' },
    { name: '状态 LED + 限流电阻', qty: 1, note: '指示继电器状态' },
    { name: '阻燃外壳与应力消除', qty: 1, note: '不得裸露带电端子' },
  ];
  if (config.sensor === 'DHT22') rows.push({ name: 'DHT22 温湿度传感器', qty: 1, note: '3.3V 供电，远离热源' });
  return rows;
}

export function smartSwitchSafetyChecks(config: SmartSwitchConfig): BoardCheck[] {
  const pinEntries: Array<{ label: string; pin: number }> = [
    { label: '继电器', pin: Number(config.relayPin) },
    { label: '实体按键', pin: Number(config.buttonPin) },
    { label: '状态灯', pin: Number(config.ledPin) },
  ];
  if (config.sensor === 'DHT22') pinEntries.push({ label: 'DHT22', pin: Number(config.sensorPin) });
  const invalidPins = pinEntries.filter((entry) => !Number.isInteger(entry.pin) || entry.pin < 0 || entry.pin > 21);
  const pinGroups = new Map<number, string[]>();
  for (const entry of pinEntries) {
    if (!Number.isInteger(entry.pin)) continue;
    pinGroups.set(entry.pin, [...(pinGroups.get(entry.pin) || []), entry.label]);
  }
  const conflicts = [...pinGroups.entries()].filter(([, names]) => names.length > 1);
  const pinBad = invalidPins.length > 0 || conflicts.length > 0;
  const checks: BoardCheck[] = [
    {
      id: 'gpio',
      label: 'GPIO 分配',
      status: pinBad ? 'error' : 'pass',
      short: pinBad ? '引脚冲突' : '引脚互不冲突',
      detail: invalidPins.length
        ? `超出 ESP32-C3 可用范围（0–21）：${invalidPins.map((entry) => `${entry.label}=${entry.pin}`).join('、')}`
        : conflicts.length
          ? `多个角色占用同一引脚：${conflicts.map(([pin, names]) => `GPIO${pin}（${names.join(' / ')}）`).join('、')}`
          : '继电器、按键、状态灯与传感器使用独立 GPIO',
    },
    {
      id: 'restore',
      label: '上电默认状态',
      status: config.restoreMode === 'RESTORE_DEFAULT_ON' ? 'warn' : 'pass',
      short: config.restoreMode === 'RESTORE_DEFAULT_ON' ? '上电自动开' : '上电默认关',
      detail: config.restoreMode === 'RESTORE_DEFAULT_ON'
        ? '断电恢复会自动闭合，可能导致无人值守设备突然启动；除非负载明确安全，建议 ALWAYS_OFF'
        : '断电恢复不会自动闭合继电器',
    },
    {
      id: 'mains',
      label: '强弱电隔离',
      status: 'warn',
      short: '仅低电压控制板',
      detail: '本设计只生成 ESP32 低电压控制板；220V 负载必须由板外认证继电器模块、保险丝、阻燃外壳和持证人员处理',
    },
    {
      id: 'offline',
      label: '离线可用',
      status: 'pass',
      short: '本地按键优先',
      detail: '物理按键直接在本机切换继电器，不依赖 Home Assistant 或云平台',
    },
  ];
  if (config.autoHeatOn && config.sensor === 'DHT22') {
    checks.push({
      id: 'automation',
      label: '超温自动开启',
      status: 'warn',
      short: '需现场阈值复核',
      detail: '温度超过阈值自动开启只适合风扇等安全负载；不得用于加热器、门锁或无人值守危险设备',
    });
  }
  return checks;
}
