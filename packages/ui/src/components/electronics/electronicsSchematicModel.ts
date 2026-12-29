import type {
  BoardCheckStatus,
  BoardNet,
  BoardPart,
  BoardPartKind,
  BoardProject,
} from './electronicsStudioModel';

export type SchematicSymbolKind =
  | 'mcu-esp32c3'
  | 'power-5v'
  | 'power-3v3'
  | 'ground'
  | 'resistor'
  | 'capacitor'
  | 'led'
  | 'diode'
  | 'button'
  | 'relay-module'
  | 'relay'
  | 'connector-3p'
  | 'sensor-module'
  | 'i2c-sensor';

export type SchematicPinRole =
  | 'power_in'
  | 'power_out'
  | 'ground'
  | 'input'
  | 'output'
  | 'bidirectional'
  | 'passive';

export interface SchematicPinDef {
  id: string;
  label: string;
  x: number;
  y: number;
  role: SchematicPinRole;
  maxVoltageV?: number;
}

export interface SchematicSymbolDef {
  kind: SchematicSymbolKind;
  name: string;
  category: 'power' | 'core' | 'basic' | 'electromechanical' | 'interface';
  width: number;
  height: number;
  prefix: string;
  pins: SchematicPinDef[];
  defaultColor: string;
}

export interface SchematicComponent {
  id: string;
  ref: string;
  kind: SchematicSymbolKind;
  name: string;
  x: number;
  y: number;
  value: string;
  voltageV?: number;
  maxCurrentA?: number;
  properties: Record<string, string | number | boolean>;
}

export interface SchematicEndpoint {
  componentId: string;
  pinId: string;
}

export interface SchematicWire {
  id: string;
  from: SchematicEndpoint;
  to: SchematicEndpoint;
  color?: string;
}

export interface SchematicDocument {
  format: 'yanzhi.electronics.schematic';
  version: 1;
  title: string;
  components: SchematicComponent[];
  wires: SchematicWire[];
}

export interface SchematicNet {
  id: string;
  label: string;
  category: 'power' | 'ground' | 'signal';
  voltageV?: number;
  color: string;
  pins: Array<{
    componentId: string;
    ref: string;
    pinId: string;
    pinLabel: string;
    role: SchematicPinRole;
  }>;
}

export interface SchematicCheck {
  id: string;
  label: string;
  status: BoardCheckStatus;
  short: string;
  detail: string;
  componentIds?: string[];
  netIds?: string[];
}

export interface SchematicAiIssue {
  severity: 'error' | 'warn' | 'info';
  title: string;
  evidence: string;
  suggestion: string;
  componentRefs?: string[];
  netLabels?: string[];
}

export interface SchematicAiReview {
  summary: string;
  issues: SchematicAiIssue[];
}

const symbolDefs: Record<SchematicSymbolKind, SchematicSymbolDef> = {
  'mcu-esp32c3': {
    kind: 'mcu-esp32c3',
    name: 'ESP32-C3 Mini',
    category: 'core',
    width: 150,
    height: 180,
    prefix: 'U',
    defaultColor: '#4b7396',
    pins: [
      { id: '5V', label: '5V', x: 0, y: 28, role: 'power_in', maxVoltageV: 6 },
      { id: 'GND', label: 'GND', x: 0, y: 122, role: 'ground' },
      { id: 'GPIO4', label: 'GPIO4', x: 150, y: 28, role: 'bidirectional', maxVoltageV: 3.6 },
      { id: 'GPIO5', label: 'GPIO5', x: 150, y: 61, role: 'bidirectional', maxVoltageV: 3.6 },
      { id: 'GPIO6', label: 'GPIO6', x: 150, y: 94, role: 'bidirectional', maxVoltageV: 3.6 },
    ],
  },
  'power-5v': {
    kind: 'power-5v',
    name: '5V 电源',
    category: 'power',
    width: 76,
    height: 48,
    prefix: 'J',
    defaultColor: '#a64f45',
    pins: [{ id: 'OUT', label: '5V', x: 76, y: 24, role: 'power_out', maxVoltageV: 5 }],
  },
  'power-3v3': {
    kind: 'power-3v3',
    name: '3.3V 电源',
    category: 'power',
    width: 76,
    height: 48,
    prefix: 'U',
    defaultColor: '#9d6e31',
    pins: [{ id: 'OUT', label: '3V3', x: 76, y: 24, role: 'power_out', maxVoltageV: 3.3 }],
  },
  ground: {
    kind: 'ground',
    name: '公共地 GND',
    category: 'power',
    width: 42,
    height: 42,
    prefix: 'GND',
    defaultColor: '#545e65',
    pins: [{ id: 'IN', label: 'GND', x: 21, y: 0, role: 'ground' }],
  },
  resistor: {
    kind: 'resistor',
    name: '电阻',
    category: 'basic',
    width: 74,
    height: 30,
    prefix: 'R',
    defaultColor: '#6b7964',
    pins: [
      { id: 'A', label: 'A', x: 0, y: 15, role: 'passive' },
      { id: 'B', label: 'B', x: 74, y: 15, role: 'passive' },
    ],
  },
  capacitor: {
    kind: 'capacitor',
    name: '电容',
    category: 'basic',
    width: 42,
    height: 42,
    prefix: 'C',
    defaultColor: '#687888',
    pins: [
      { id: '1', label: '1', x: 0, y: 21, role: 'passive' },
      { id: '2', label: '2', x: 42, y: 21, role: 'passive' },
    ],
  },
  led: {
    kind: 'led',
    name: '状态 LED',
    category: 'basic',
    width: 58,
    height: 36,
    prefix: 'D',
    defaultColor: '#b95856',
    pins: [
      { id: 'A', label: 'A', x: 0, y: 18, role: 'passive' },
      { id: 'K', label: 'K', x: 58, y: 18, role: 'passive' },
    ],
  },
  diode: {
    kind: 'diode',
    name: '续流二极管',
    category: 'basic',
    width: 58,
    height: 36,
    prefix: 'D',
    defaultColor: '#7b6b5e',
    pins: [
      { id: 'A', label: 'A', x: 0, y: 18, role: 'passive' },
      { id: 'K', label: 'K', x: 58, y: 18, role: 'passive' },
    ],
  },
  button: {
    kind: 'button',
    name: '轻触按键',
    category: 'basic',
    width: 64,
    height: 42,
    prefix: 'SW',
    defaultColor: '#6c7d86',
    pins: [
      { id: 'A', label: 'A', x: 0, y: 21, role: 'passive' },
      { id: 'B', label: 'B', x: 64, y: 21, role: 'passive' },
    ],
  },
  'relay-module': {
    kind: 'relay-module',
    name: '隔离继电器模块',
    category: 'electromechanical',
    width: 104,
    height: 76,
    prefix: 'K',
    defaultColor: '#a8633c',
    pins: [
      { id: 'VCC', label: 'VCC', x: 0, y: 18, role: 'power_in', maxVoltageV: 5.5 },
      { id: 'GND', label: 'GND', x: 0, y: 38, role: 'ground' },
      { id: 'IN', label: 'IN', x: 0, y: 58, role: 'input', maxVoltageV: 5.5 },
    ],
  },
  relay: {
    kind: 'relay',
    name: '裸继电器线圈',
    category: 'electromechanical',
    width: 92,
    height: 66,
    prefix: 'K',
    defaultColor: '#996b50',
    pins: [
      { id: 'COIL+', label: 'COIL+', x: 0, y: 20, role: 'power_in', maxVoltageV: 5.5 },
      { id: 'COIL-', label: 'COIL-', x: 0, y: 46, role: 'ground' },
      { id: 'COM', label: 'COM', x: 92, y: 18, role: 'passive' },
      { id: 'NO', label: 'NO', x: 92, y: 33, role: 'passive' },
      { id: 'NC', label: 'NC', x: 92, y: 48, role: 'passive' },
    ],
  },
  'connector-3p': {
    kind: 'connector-3p',
    name: '3 针接口',
    category: 'interface',
    width: 92,
    height: 76,
    prefix: 'J',
    defaultColor: '#5a7e74',
    pins: [
      { id: 'VCC', label: 'VCC', x: 0, y: 18, role: 'power_in', maxVoltageV: 5.5 },
      { id: 'GND', label: 'GND', x: 0, y: 38, role: 'ground' },
      { id: 'SIG', label: 'SIG', x: 0, y: 58, role: 'bidirectional', maxVoltageV: 3.6 },
    ],
  },
  'sensor-module': {
    kind: 'sensor-module',
    name: '传感器模块',
    category: 'interface',
    width: 108,
    height: 76,
    prefix: 'J',
    defaultColor: '#527b70',
    pins: [
      { id: 'VCC', label: 'VCC', x: 0, y: 18, role: 'power_in', maxVoltageV: 5.5 },
      { id: 'GND', label: 'GND', x: 0, y: 38, role: 'ground' },
      { id: 'SIG', label: 'SIG', x: 0, y: 58, role: 'bidirectional', maxVoltageV: 3.6 },
    ],
  },
  'i2c-sensor': {
    kind: 'i2c-sensor',
    name: 'I²C 传感器',
    category: 'interface',
    width: 112,
    height: 88,
    prefix: 'J',
    defaultColor: '#597a8b',
    pins: [
      { id: 'VCC', label: 'VCC', x: 0, y: 18, role: 'power_in', maxVoltageV: 3.6 },
      { id: 'GND', label: 'GND', x: 0, y: 36, role: 'ground' },
      { id: 'SDA', label: 'SDA', x: 0, y: 54, role: 'bidirectional', maxVoltageV: 3.6 },
      { id: 'SCL', label: 'SCL', x: 0, y: 72, role: 'input', maxVoltageV: 3.6 },
    ],
  },
};

export const SCHEMATIC_SYMBOLS: readonly SchematicSymbolDef[] = Object.values(symbolDefs);

const NET_COLORS = {
  power: '#d6604d',
  ground: '#56646c',
  signal: '#3f91a6',
  signalAlt: '#4c9a7e',
  warning: '#d49442',
};

let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}_${Date.now().toString(36)}_${sequence.toString(36)}`;
}

function finite(value: unknown, fallback: number, min = -100000, max = 100000): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function schematicSymbolDef(kind: SchematicSymbolKind): SchematicSymbolDef {
  return symbolDefs[kind] || symbolDefs.resistor;
}

export function nextSchematicRef(document: SchematicDocument, kind: SchematicSymbolKind): string {
  const def = symbolDefs[kind];
  if (kind === 'ground') return 'GND';
  const used = new Set(document.components.map((component) => component.ref));
  let index = 1;
  while (used.has(`${def.prefix}${index}`)) index += 1;
  return `${def.prefix}${index}`;
}

export function createSchematicComponent(
  document: SchematicDocument,
  kind: SchematicSymbolKind,
  position: { x: number; y: number } = { x: 220, y: 180 },
): SchematicComponent {
  const def = schematicSymbolDef(kind);
  const value = kind === 'resistor' ? '1k'
    : kind === 'capacitor' ? '100nF'
      : kind === 'led' ? '红 2V'
        : kind === 'diode' ? '1N4148'
          : kind === 'relay-module' ? '5V 光耦隔离'
            : kind === 'relay' ? '5V 线圈'
              : def.name;
  const properties: Record<string, string | number | boolean> = kind === 'relay-module'
    ? { internalFlyback: true, isolatedLoadSide: true }
    : {};
  return {
    id: nextId('sch_part'),
    ref: nextSchematicRef(document, kind),
    kind,
    name: def.name,
    x: Math.round(position.x),
    y: Math.round(position.y),
    value,
    ...(kind === 'power-5v' ? { voltageV: 5, maxCurrentA: 0.8 } : {}),
    ...(kind === 'power-3v3' ? { voltageV: 3.3, maxCurrentA: 0.5 } : {}),
    ...(kind === 'relay-module' ? { voltageV: 5 } : {}),
    properties,
  };
}

function wire(
  id: string,
  from: [string, string],
  to: [string, string],
  color?: string,
): SchematicWire {
  return {
    id,
    from: { componentId: from[0], pinId: from[1] },
    to: { componentId: to[0], pinId: to[1] },
    ...(color ? { color } : {}),
  };
}

export function createSchematicDocument(template: 'blank' | 'switch' = 'switch'): SchematicDocument {
  if (template === 'blank') {
    return {
      format: 'yanzhi.electronics.schematic',
      version: 1,
      title: '未命名电路图',
      components: [],
      wires: [],
    };
  }
  const components: SchematicComponent[] = [
    { id: 'pwr5', ref: 'J1', kind: 'power-5v', name: '5V 电源输入', x: 70, y: 90, value: '5V / 0.8A', voltageV: 5, maxCurrentA: 0.8, properties: {} },
    { id: 'mcu', ref: 'U1', kind: 'mcu-esp32c3', name: 'ESP32-C3 Mini', x: 390, y: 150, value: 'ESP32-C3', properties: {} },
    { id: 'gnd1', ref: 'GND', kind: 'ground', name: '公共地', x: 850, y: 560, value: 'GND', properties: {} },
    { id: 'sw1', ref: 'SW1', kind: 'button', name: '轻触按键', x: 760, y: 105, value: '离线按键', properties: {} },
    { id: 'r1', ref: 'R1', kind: 'resistor', name: '限流电阻', x: 720, y: 240, value: '1k', properties: {} },
    { id: 'd1', ref: 'D1', kind: 'led', name: '状态 LED', x: 860, y: 238, value: '红 2V', properties: {} },
    { id: 'k1', ref: 'K1', kind: 'relay-module', name: '隔离继电器模块', x: 760, y: 350, value: '5V 光耦隔离', voltageV: 5, properties: { internalFlyback: true, isolatedLoadSide: true } },
  ];
  const wires: SchematicWire[] = [
    wire('w_pwr_mcu', ['pwr5', 'OUT'], ['mcu', '5V'], NET_COLORS.power),
    wire('w_pwr_relay', ['pwr5', 'OUT'], ['k1', 'VCC'], NET_COLORS.power),
    wire('w_mcu_sw', ['mcu', 'GPIO4'], ['sw1', 'A'], NET_COLORS.signalAlt),
    wire('w_sw_gnd1', ['sw1', 'B'], ['mcu', 'GND'], NET_COLORS.ground),
    wire('w_mcu_r1', ['mcu', 'GPIO6'], ['r1', 'A'], NET_COLORS.signal),
    wire('w_r1_led', ['r1', 'B'], ['d1', 'A'], NET_COLORS.warning),
    wire('w_led_gnd', ['d1', 'K'], ['gnd1', 'IN'], NET_COLORS.ground),
    wire('w_mcu_relay', ['mcu', 'GPIO5'], ['k1', 'IN'], NET_COLORS.signalAlt),
    wire('w_relay_gnd', ['k1', 'GND'], ['gnd1', 'IN'], NET_COLORS.ground),
    wire('w_mcu_gnd', ['mcu', 'GND'], ['gnd1', 'IN'], NET_COLORS.ground),
  ];
  return {
    format: 'yanzhi.electronics.schematic',
    version: 1,
    title: '低电压智能开关原理图',
    components,
    wires,
  };
}

export function schematicPinPosition(
  document: SchematicDocument,
  endpoint: SchematicEndpoint,
): { x: number; y: number } | null {
  const component = document.components.find((item) => item.id === endpoint.componentId);
  if (!component) return null;
  const def = schematicSymbolDef(component.kind);
  const pin = def.pins.find((item) => item.id === endpoint.pinId);
  if (!pin) return null;
  return { x: component.x + pin.x, y: component.y + pin.y };
}

export function schematicWirePoints(
  document: SchematicDocument,
  item: SchematicWire,
): Array<{ x: number; y: number }> {
  const start = schematicPinPosition(document, item.from);
  const end = schematicPinPosition(document, item.to);
  if (!start || !end) return [];
  if (Math.abs(start.x - end.x) < 2 || Math.abs(start.y - end.y) < 2) return [start, end];
  const midX = Math.round((start.x + end.x) / 2);
  return [
    start,
    { x: midX, y: start.y },
    { x: midX, y: end.y },
    end,
  ];
}

export function schematicWirePath(document: SchematicDocument, item: SchematicWire): string {
  return schematicWirePoints(document, item)
    .map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(' ');
}

function netKey(endpoint: SchematicEndpoint): string {
  return `${endpoint.componentId}:${endpoint.pinId}`;
}

export function extractSchematicNets(document: SchematicDocument): SchematicNet[] {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    const current = parent.get(key) || key;
    if (current === key) return key;
    const root = find(current);
    parent.set(key, root);
    return root;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  const pinLookup = new Map<string, {
    component: SchematicComponent;
    pinId: string;
    pinLabel: string;
    role: SchematicPinRole;
    maxVoltageV?: number;
  }>();
  for (const component of document.components) {
    const def = schematicSymbolDef(component.kind);
    for (const pin of def.pins) {
      const key = netKey({ componentId: component.id, pinId: pin.id });
      parent.set(key, key);
      pinLookup.set(key, {
        component,
        pinId: pin.id,
        pinLabel: pin.label,
        role: pin.role,
        ...(pin.maxVoltageV !== undefined ? { maxVoltageV: pin.maxVoltageV } : {}),
      });
    }
  }
  for (const item of document.wires) {
    const a = netKey(item.from);
    const b = netKey(item.to);
    if (parent.has(a) && parent.has(b)) union(a, b);
  }
  const groups = new Map<string, string[]>();
  for (const key of parent.keys()) {
    const root = find(key);
    groups.set(root, [...(groups.get(root) || []), key]);
  }
  const nets: SchematicNet[] = [];
  let signalIndex = 1;
  for (const keys of groups.values()) {
    const entries = keys
      .map((key) => pinLookup.get(key))
      .filter((item): item is NonNullable<typeof item> => !!item);
    if (!entries.length) continue;
    const powerSources = entries.filter((entry) => entry.component.kind === 'power-5v' || entry.component.kind === 'power-3v3');
    const grounds = entries.filter((entry) => entry.component.kind === 'ground' || entry.role === 'ground');
    let category: SchematicNet['category'] = 'signal';
    let voltageV: number | undefined;
    let label = '';
    if (powerSources.length) {
      category = 'power';
      voltageV = Math.max(...powerSources.map((entry) => Number(entry.component.voltageV) || (entry.component.kind === 'power-5v' ? 5 : 3.3)));
      label = `${Number(voltageV).toFixed(voltageV === 3.3 ? 1 : 0)}V`;
    } else if (grounds.length) {
      category = 'ground';
      voltageV = 0;
      label = 'GND';
    } else {
      const named = entries.find((entry) => /^(SDA|SCL|TX|RX|MOSI|MISO|SCK)$/i.test(entry.pinLabel));
      label = named ? named.pinLabel.toUpperCase() : `N$${signalIndex++}`;
    }
    nets.push({
      id: `net_${nets.length + 1}_${keys[0].replace(/[^a-z0-9]/gi, '_').slice(0, 24)}`,
      label,
      category,
      ...(voltageV !== undefined ? { voltageV } : {}),
      color: category === 'power' ? NET_COLORS.power : category === 'ground' ? NET_COLORS.ground : nets.length % 2 ? NET_COLORS.signal : NET_COLORS.signalAlt,
      pins: entries.map((entry) => ({
        componentId: entry.component.id,
        ref: entry.component.ref,
        pinId: entry.pinId,
        pinLabel: entry.pinLabel,
        role: entry.role,
      })),
    });
  }
  return nets.sort((a, b) => (
    (a.category === 'power' ? -2 : a.category === 'ground' ? -1 : 0)
    - (b.category === 'power' ? -2 : b.category === 'ground' ? -1 : 0)
  ));
}

export function schematicPinNet(
  nets: SchematicNet[],
  componentId: string,
  pinId: string,
): SchematicNet | undefined {
  return nets.find((net) => net.pins.some((pin) => pin.componentId === componentId && pin.pinId === pinId));
}

export function validateSchematic(document: SchematicDocument): SchematicCheck[] {
  const checks: SchematicCheck[] = [];
  const nets = extractSchematicNets(document);
  const byNetKey = new Map<string, SchematicNet>();
  for (const net of nets) {
    for (const pin of net.pins) byNetKey.set(`${pin.componentId}:${pin.pinId}`, net);
  }

  const duplicateRefs = [...new Set(document.components
    .map((component) => component.ref)
    .filter((ref, index, refs) => refs.indexOf(ref) !== index))];
  checks.push({
    id: 'sch_refs',
    label: '位号唯一',
    status: duplicateRefs.length ? 'error' : 'pass',
    short: duplicateRefs.length ? `重复 ${duplicateRefs.join('、')}` : `${document.components.length} 个器件`,
    detail: duplicateRefs.length ? `位号重复：${duplicateRefs.join('、')}` : '每个器件都使用唯一位号',
    ...(duplicateRefs.length
      ? { componentIds: document.components.filter((component) => duplicateRefs.includes(component.ref)).map((component) => component.id) }
      : {}),
  });

  const unconnected: string[] = [];
  const unconnectedComponentIds = new Set<string>();
  for (const component of document.components) {
    const def = schematicSymbolDef(component.kind);
    for (const pin of def.pins) {
      const net = byNetKey.get(`${component.id}:${pin.id}`);
      if (!net || net.pins.length < 2) {
        unconnected.push(`${component.ref}.${pin.label}`);
        unconnectedComponentIds.add(component.id);
      }
    }
  }
  checks.push({
    id: 'sch_connectivity',
    label: '引脚连接',
    status: unconnected.length ? 'error' : 'pass',
    short: unconnected.length ? `${unconnected.length} 处悬空` : '全部引脚成网',
    detail: unconnected.length
      ? `未完成连接：${unconnected.slice(0, 8).join('、')}${unconnected.length > 8 ? ` 等 ${unconnected.length} 处` : ''}`
      : '所有引脚都已经通过导线接入至少两个端点的网络',
    ...(unconnected.length ? { componentIds: [...unconnectedComponentIds] } : {}),
  });

  const powerOk = nets.some((net) => net.category === 'power');
  const groundOk = nets.some((net) => net.category === 'ground');
  checks.push({
    id: 'sch_power',
    label: '供电与公共地',
    status: powerOk && groundOk ? 'pass' : 'error',
    short: powerOk && groundOk ? '供电成网' : powerOk ? '缺少 GND' : '缺少电源',
    detail: powerOk && groundOk
      ? '原理图同时包含供电网络与公共地网络'
      : '至少需要一路明确电源与公共地，模块之间不能只连信号线',
  });

  const multipleDrivers: SchematicNet[] = [];
  for (const net of nets) {
    const drivers = net.pins.filter((pin) => pin.role === 'output' || pin.role === 'power_out');
    if (drivers.length > 1) multipleDrivers.push(net);
  }
  checks.push({
    id: 'sch_driver',
    label: '驱动冲突',
    status: multipleDrivers.length ? 'error' : 'pass',
    short: multipleDrivers.length ? `${multipleDrivers.length} 个冲突网络` : '输出互不冲突',
    detail: multipleDrivers.length
      ? `多个输出同时驱动：${multipleDrivers.map((net) => net.label).join('、')}`
      : '未发现两个强驱动输出直接接在同一网络',
    ...(multipleDrivers.length ? { netIds: multipleDrivers.map((net) => net.id) } : {}),
  });

  const voltageIssues: Array<{ componentId: string; text: string; netId: string }> = [];
  for (const net of nets) {
    if (net.category !== 'power' || net.voltageV === undefined) continue;
    for (const pin of net.pins) {
      const component = document.components.find((item) => item.id === pin.componentId);
      const def = component ? schematicSymbolDef(component.kind) : null;
      const pinDef = def?.pins.find((item) => item.id === pin.pinId);
      if (pinDef?.maxVoltageV !== undefined && net.voltageV > pinDef.maxVoltageV + 0.01) {
        voltageIssues.push({
          componentId: pin.componentId,
          netId: net.id,
          text: `${pin.ref}.${pin.pinLabel} 耐压 ${pinDef.maxVoltageV}V，当前网络为 ${net.voltageV}V`,
        });
      }
    }
  }
  checks.push({
    id: 'sch_voltage',
    label: '电压域',
    status: voltageIssues.length ? 'error' : 'pass',
    short: voltageIssues.length ? `${voltageIssues.length} 个不匹配` : '电平匹配',
    detail: voltageIssues.length ? voltageIssues.map((item) => item.text).join('；') : '电源电压未超过已知引脚耐压',
    ...(voltageIssues.length
      ? { componentIds: [...new Set(voltageIssues.map((item) => item.componentId))], netIds: [...new Set(voltageIssues.map((item) => item.netId))] }
      : {}),
  });

  const ledProblems: string[] = [];
  const ledComponentIds: string[] = [];
  for (const component of document.components.filter((item) => item.kind === 'led')) {
    const def = schematicSymbolDef(component.kind);
    const connectedNets = def.pins
      .map((pin) => byNetKey.get(`${component.id}:${pin.id}`))
      .filter((net): net is SchematicNet => !!net);
    const hasResistor = connectedNets.some((net) => net.pins.some((pin) => (
      document.components.find((item) => item.id === pin.componentId)?.kind === 'resistor'
    )));
    if (!hasResistor) {
      ledProblems.push(`${component.ref} 没有串联限流电阻`);
      ledComponentIds.push(component.id);
    }
  }
  checks.push({
    id: 'sch_led',
    label: 'LED 限流',
    status: ledProblems.length ? 'error' : 'pass',
    short: ledProblems.length ? ledProblems.join('；') : 'LED 均有电阻',
    detail: ledProblems.length ? ledProblems.join('；') : '每颗 LED 的相邻网络中都检测到电阻',
    ...(ledProblems.length ? { componentIds: ledComponentIds } : {}),
  });

  const i2cPins = [...byNetKey.values()].filter((net) => (
    net.pins.some((pin) => pin.pinLabel === 'SDA' || pin.pinLabel === 'SCL')
  ));
  const uniqueI2cNets = [...new Map(i2cPins.map((net) => [net.id, net])).values()];
  const missingPullups = uniqueI2cNets.filter((net) => !net.pins.some((pin) => (
    document.components.find((item) => item.id === pin.componentId)?.kind === 'resistor'
  )));
  checks.push({
    id: 'sch_i2c',
    label: 'I²C 上拉',
    status: missingPullups.length ? 'warn' : 'pass',
    short: !uniqueI2cNets.length ? '无 I²C 网络' : missingPullups.length ? `${missingPullups.length} 条总线待确认` : '已检测上拉',
    detail: !uniqueI2cNets.length
      ? '当前原理图没有 SDA/SCL 总线'
      : missingPullups.length
      ? `${missingPullups.map((net) => net.label).join('、')} 尚未检测到上拉电阻；部分模块可能内置`
      : 'SDA/SCL 网络已出现电阻，仍需按模块原理图确认阻值',
    ...(missingPullups.length ? { netIds: missingPullups.map((net) => net.id) } : {}),
  });

  const bareRelays = document.components.filter((component) => component.kind === 'relay');
  const relayProblems: string[] = [];
  for (const relay of bareRelays) {
    const coilNets = ['COIL+', 'COIL-']
      .map((pinId) => byNetKey.get(`${relay.id}:${pinId}`))
      .filter((net): net is SchematicNet => !!net);
    const hasFlyback = coilNets.some((net) => net.pins.some((pin) => (
      document.components.find((item) => item.id === pin.componentId)?.kind === 'diode'
    )));
    if (!hasFlyback) relayProblems.push(`${relay.ref} 线圈旁未检测到续流二极管`);
  }
  checks.push({
    id: 'sch_relay',
    label: '继电器保护',
    status: relayProblems.length ? 'warn' : 'pass',
    short: relayProblems.length ? '待确认续流' : '线圈保护已确认',
    detail: relayProblems.length
      ? relayProblems.join('；')
      : bareRelays.length
        ? '裸继电器线圈网络存在二极管；隔离模块按其内部驱动/续流属性处理'
        : '当前使用继电器模块，仍需确认模块内部续流与隔离规格',
    ...(relayProblems.length ? { componentIds: bareRelays.map((item) => item.id) } : {}),
  });

  checks.push({
    id: 'sch_boundary',
    label: '安全边界',
    status: 'warn',
    short: '仅低电压控制侧',
    detail: '原理图编辑器不绘制裸露市电走线；强电负载必须通过板外认证继电器、保险丝、阻燃外壳与现场电气人员处理。',
  });
  return checks;
}

export function connectSchematicPins(
  document: SchematicDocument,
  from: SchematicEndpoint,
  to: SchematicEndpoint,
): SchematicDocument {
  if (netKey(from) === netKey(to)) return document;
  const source = schematicPinPosition(document, from);
  const target = schematicPinPosition(document, to);
  if (!source || !target) return document;
  return {
    ...document,
    wires: [
      ...document.wires,
      {
        id: nextId('sch_wire'),
        from,
        to,
      },
    ],
  };
}

export function removeSchematicComponent(
  document: SchematicDocument,
  componentId: string,
): SchematicDocument {
  return {
    ...document,
    components: document.components.filter((component) => component.id !== componentId),
    wires: document.wires.filter((item) => item.from.componentId !== componentId && item.to.componentId !== componentId),
  };
}

export function removeSchematicWire(document: SchematicDocument, wireId: string): SchematicDocument {
  return {
    ...document,
    wires: document.wires.filter((wire) => wire.id !== wireId),
  };
}

export function schematicNetlistText(document: SchematicDocument): string {
  const nets = extractSchematicNets(document);
  const lines = [
    `# ${document.title}`,
    `# components: ${document.components.length}, nets: ${nets.length}`,
    '',
    ...document.components.map((component) => `${component.ref}\t${component.name}\t${component.value}`),
    '',
    ...nets.map((net) => `${net.label}: ${net.pins.map((pin) => `${pin.ref}.${pin.pinLabel}`).join(' ')}`),
    '',
  ];
  return lines.join('\n');
}

function boardKind(kind: SchematicSymbolKind): BoardPartKind {
  if (kind === 'mcu-esp32c3') return 'mcu';
  if (kind === 'power-5v' || kind === 'power-3v3' || kind === 'ground') return 'power';
  if (kind === 'resistor') return 'resistor';
  if (kind === 'led') return 'led';
  if (kind === 'button') return 'button';
  if (kind === 'relay' || kind === 'relay-module') return 'relay';
  if (kind === 'sensor-module' || kind === 'i2c-sensor') return 'sensor';
  return 'header';
}

/**
 * 将结构化原理图转成现有原型 PCB 文档。转换只做轻度缩放与摆放，不承诺满足制造间距；
 * 进入 PCB 工作区后仍由 validateBoard/DFM 继续检查。
 */
export function schematicToBoardProject(document: SchematicDocument): BoardProject {
  const scale = 0.085;
  const rawWidth = Math.max(...document.components.map((component) => component.x + schematicSymbolDef(component.kind).width), 600) * scale + 14;
  const rawHeight = Math.max(...document.components.map((component) => component.y + schematicSymbolDef(component.kind).height), 420) * scale + 14;
  const widthMm = Math.round(Math.min(180, Math.max(40, rawWidth)));
  const heightMm = Math.round(Math.min(140, Math.max(30, rawHeight)));
  const minX = Math.min(...document.components.map((component) => component.x), 0);
  const minY = Math.min(...document.components.map((component) => component.y), 0);
  const parts: BoardPart[] = document.components.map((component) => {
    const def = schematicSymbolDef(component.kind);
    const w = Math.max(6, Math.round(def.width * scale));
    const h = Math.max(5, Math.round(def.height * scale));
    const x = Math.min(widthMm - w, Math.max(0, Math.round((component.x - minX) * scale + 4)));
    const y = Math.min(heightMm - h, Math.max(0, Math.round((component.y - minY) * scale + 4)));
    return {
      id: component.id,
      ref: component.ref,
      name: component.name,
      kind: boardKind(component.kind),
      x,
      y,
      w,
      h,
      pins: def.pins.map((pin) => ({
        id: pin.id,
        label: pin.label,
        x: Math.round(pin.x * scale * 10) / 10,
        y: Math.round(pin.y * scale * 10) / 10,
        ...(component.kind === 'relay' && ['COM', 'NO', 'NC'].includes(pin.id) ? { isolation: true } : {}),
      })),
    };
  });
  const nets: BoardNet[] = extractSchematicNets(document).map((net) => ({
    id: net.id,
    label: net.label,
    color: net.color,
    category: net.category === 'ground' ? 'ground' : net.category === 'power' ? 'power' : 'signal',
    pins: net.pins.map((pin) => ({ ref: pin.ref, pin: pin.pinId })),
  }));
  return {
    template: 'smart-switch-board',
    title: `${document.title || '原理图'} · PCB 原型`,
    widthMm,
    heightMm,
    parts,
    nets,
  };
}

function normalizeComponent(raw: unknown, index: number): SchematicComponent | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const kind = String(source.kind || 'resistor') as SchematicSymbolKind;
  if (!(kind in symbolDefs)) return null;
  const def = symbolDefs[kind];
  return {
    id: typeof source.id === 'string' && source.id ? source.id : `component_${index + 1}`,
    ref: typeof source.ref === 'string' && source.ref.trim() ? source.ref.trim().slice(0, 16) : `${def.prefix}${index + 1}`,
    kind,
    name: typeof source.name === 'string' && source.name.trim() ? source.name.trim().slice(0, 60) : def.name,
    x: Math.round(finite(source.x, 100, -10000, 10000)),
    y: Math.round(finite(source.y, 100, -10000, 10000)),
    value: typeof source.value === 'string' ? source.value.slice(0, 60) : def.name,
    ...(Number.isFinite(Number(source.voltageV)) ? { voltageV: finite(source.voltageV, 0, 0, 1000) } : {}),
    ...(Number.isFinite(Number(source.maxCurrentA)) ? { maxCurrentA: finite(source.maxCurrentA, 0, 0, 1000) } : {}),
    properties: source.properties && typeof source.properties === 'object'
      ? source.properties as Record<string, string | number | boolean>
      : {},
  };
}

export function normalizeSchematicDocument(raw: unknown): SchematicDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (source.format !== 'yanzhi.electronics.schematic' || Number(source.version) !== 1) return null;
  const components = Array.isArray(source.components)
    ? source.components.slice(0, 200).map(normalizeComponent).filter((item): item is SchematicComponent => !!item)
    : [];
  const componentIds = new Set(components.map((component) => component.id));
  const wires: SchematicWire[] = [];
  for (const rawWire of Array.isArray(source.wires) ? source.wires.slice(0, 500) : []) {
    if (!rawWire || typeof rawWire !== 'object') continue;
    const item = rawWire as Record<string, unknown>;
    const from = item.from && typeof item.from === 'object' ? item.from as Record<string, unknown> : null;
    const to = item.to && typeof item.to === 'object' ? item.to as Record<string, unknown> : null;
    if (!from || !to) continue;
    const fromId = String(from.componentId || '');
    const toId = String(to.componentId || '');
    if (!componentIds.has(fromId) || !componentIds.has(toId)) continue;
    wires.push({
      id: typeof item.id === 'string' && item.id ? item.id : `wire_${wires.length + 1}`,
      from: { componentId: fromId, pinId: String(from.pinId || '') },
      to: { componentId: toId, pinId: String(to.pinId || '') },
      ...(typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? { color: item.color } : {}),
    });
  }
  return {
    format: 'yanzhi.electronics.schematic',
    version: 1,
    title: typeof source.title === 'string' && source.title.trim() ? source.title.trim().slice(0, 80) : '未命名电路图',
    components,
    wires,
  };
}

export function cloneSchematicDocument(document: SchematicDocument): SchematicDocument {
  return clone(document);
}
