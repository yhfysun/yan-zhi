import {
  parseCadDocument,
  type CadDocument,
} from './cad/cadDocument';
import {
  normalizeFreeModelDocument,
  type FreeModelDocument,
} from '../free-modeling/freeModelDocument';

export type CncTemplateKey = 'vase' | 'organizer' | 'phone-stand' | 'bracket';
export type CncMaterialKey = 'PLA' | 'PETG' | 'TPU' | 'ABS';
export type CncOrientation = 'upright' | 'flat' | 'side';
export type CncPreviewMode = 'solid' | 'layers';
export type CncCheckStatus = 'pass' | 'warn' | 'error';

export interface CncParams {
  template: CncTemplateKey;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  wallMm: number;
  infillPercent: number;
  layerHeightMm: number;
  material: CncMaterialKey;
  color: string;
  orientation: CncOrientation;
  supports: boolean;
  brim: boolean;
}

export interface CncTemplateMeta {
  key: CncTemplateKey;
  label: string;
  shortLabel: string;
  description: string;
  widthLabel: string;
  depthLabel: string;
  wallLabel: string;
  defaultColor: string;
  defaults: Omit<CncParams, 'template'>;
}

export interface CncPrinterPreset {
  key: string;
  label: string;
  description: string;
  buildXMm: number;
  buildYMm: number;
  buildZMm: number;
  nozzleMm: number;
  maxFlowMm3s: number;
}

export interface CncMaterialMeta {
  key: CncMaterialKey;
  label: string;
  densityGcm3: number;
  pricePerKg: number;
  flowFactor: number;
  note: string;
}

export interface CncColorPreset {
  label: string;
  value: string;
}

export interface CncPrintEstimate {
  shellVolumeCm3: number;
  effectiveVolumeCm3: number;
  materialGrams: number;
  filamentMeters: number;
  layerCount: number;
  printMinutes: number;
  costCny: number;
  flowMm3s: number;
}

export interface CncCheck {
  id: string;
  label: string;
  status: CncCheckStatus;
  detail: string;
  short: string;
}

export interface CncProposalChange {
  key: keyof CncParams;
  label: string;
  before: string;
  after: string;
  reason: string;
}

export interface CncProposal {
  title: string;
  summary: string;
  changes: CncProposalChange[];
  nextParams: CncParams;
  riskBefore: number;
  riskAfter: number;
}

export interface CncProjectSnapshot {
  format: 'yanzhi.cnc-studio.project';
  version: 1 | 2 | 3;
  modelMode?: 'template' | 'manual' | 'free';
  title: string;
  revision: number;
  savedAt: string;
  printerKey: string;
  params: CncParams;
  cad?: CadDocument;
  freeModel?: FreeModelDocument;
}

export const CNC_DEFAULT_PRINTER_KEY = 'desktop-256';
export const CNC_VASE_RADIUS_SCALE = 1.035 * 1.045;

export const CNC_PRINTERS: readonly CncPrinterPreset[] = [
  {
    key: 'compact-180',
    label: '紧凑桌面机 · 180',
    description: '180 × 180 × 180 mm · 0.4 mm 喷嘴',
    buildXMm: 180,
    buildYMm: 180,
    buildZMm: 180,
    nozzleMm: 0.4,
    maxFlowMm3s: 10,
  },
  {
    key: 'desktop-256',
    label: '通用桌面机 · 256',
    description: '256 × 256 × 256 mm · 0.4 mm 喷嘴',
    buildXMm: 256,
    buildYMm: 256,
    buildZMm: 256,
    nozzleMm: 0.4,
    maxFlowMm3s: 12.5,
  },
  {
    key: 'studio-300',
    label: '大尺寸桌面机 · 300',
    description: '300 × 300 × 300 mm · 0.6 mm 喷嘴',
    buildXMm: 300,
    buildYMm: 300,
    buildZMm: 300,
    nozzleMm: 0.6,
    maxFlowMm3s: 17,
  },
] as const;

export const CNC_MATERIALS: readonly CncMaterialMeta[] = [
  {
    key: 'PLA',
    label: 'PLA',
    densityGcm3: 1.24,
    pricePerKg: 95,
    flowFactor: 1,
    note: '易打印、尺寸稳定，适合外观件与入门模型',
  },
  {
    key: 'PETG',
    label: 'PETG',
    densityGcm3: 1.27,
    pricePerKg: 120,
    flowFactor: 0.9,
    note: '韧性和耐热性更均衡，适合功能件与支架',
  },
  {
    key: 'TPU',
    label: 'TPU',
    densityGcm3: 1.21,
    pricePerKg: 180,
    flowFactor: 0.58,
    note: '柔性材料，建议低速、减少回抽并检查挤出机支持',
  },
  {
    key: 'ABS',
    label: 'ABS',
    densityGcm3: 1.04,
    pricePerKg: 110,
    flowFactor: 0.86,
    note: '耐热但易翘边，建议封箱并保持稳定环境温度',
  },
] as const;

export const CNC_COLORS: readonly CncColorPreset[] = [
  { label: '云白', value: '#e6e7e2' },
  { label: '石墨', value: '#30363d' },
  { label: '青瓷', value: '#2f9b82' },
  { label: '珊瑚', value: '#e96b43' },
  { label: '湖蓝', value: '#3e8fb2' },
  { label: '麦黄', value: '#dcb34a' },
] as const;

export const CNC_TEMPLATES: readonly CncTemplateMeta[] = [
  {
    key: 'vase',
    label: '参数花瓶',
    shortLabel: '花瓶',
    description: '旋转薄壁结构，适合演示壁厚、层纹与减重',
    widthLabel: '直径',
    depthLabel: '深度（锁定）',
    wallLabel: '壁厚',
    defaultColor: '#2f9b82',
    defaults: {
      widthMm: 90,
      depthMm: 90,
      heightMm: 132,
      wallMm: 1.6,
      infillPercent: 18,
      layerHeightMm: 0.2,
      material: 'PLA',
      color: '#2f9b82',
      orientation: 'upright',
      supports: false,
      brim: false,
    },
  },
  {
    key: 'organizer',
    label: '桌面收纳盒',
    shortLabel: '收纳盒',
    description: '开放腔体与底板结构，适合快速做尺寸定制',
    widthLabel: '宽度',
    depthLabel: '深度',
    wallLabel: '壁厚',
    defaultColor: '#e6e7e2',
    defaults: {
      widthMm: 150,
      depthMm: 96,
      heightMm: 52,
      wallMm: 1.6,
      infillPercent: 15,
      layerHeightMm: 0.2,
      material: 'PLA',
      color: '#e6e7e2',
      orientation: 'upright',
      supports: false,
      brim: false,
    },
  },
  {
    key: 'phone-stand',
    label: '手机支架',
    shortLabel: '支架',
    description: '底座、挡边与后支撑组合，展示功能件校核',
    widthLabel: '宽度',
    depthLabel: '底座深度',
    wallLabel: '板厚',
    defaultColor: '#e96b43',
    defaults: {
      widthMm: 82,
      depthMm: 88,
      heightMm: 112,
      wallMm: 2.4,
      infillPercent: 28,
      layerHeightMm: 0.2,
      material: 'PETG',
      color: '#e96b43',
      orientation: 'upright',
      supports: false,
      brim: false,
    },
  },
  {
    key: 'bracket',
    label: 'L 型加固角码',
    shortLabel: '角码',
    description: '直角承力件，适合演示填充率、板厚与承载边界',
    widthLabel: '宽度',
    depthLabel: '底边长度',
    wallLabel: '板厚',
    defaultColor: '#30363d',
    defaults: {
      widthMm: 64,
      depthMm: 58,
      heightMm: 46,
      wallMm: 3.2,
      infillPercent: 36,
      layerHeightMm: 0.24,
      material: 'PETG',
      color: '#30363d',
      orientation: 'upright',
      supports: false,
      brim: false,
    },
  },
] as const;

export const CNC_PARAM_LIMITS = {
  widthMm: { min: 24, max: 300, step: 1 },
  depthMm: { min: 24, max: 300, step: 1 },
  heightMm: { min: 18, max: 300, step: 1 },
  wallMm: { min: 0.6, max: 12, step: 0.2 },
  infillPercent: { min: 0, max: 100, step: 1 },
  layerHeightMm: { min: 0.08, max: 0.4, step: 0.02 },
} as const;

export function clampCncNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function templateMeta(key: CncTemplateKey): CncTemplateMeta {
  return CNC_TEMPLATES.find((item) => item.key === key) || CNC_TEMPLATES[0];
}

export function printerPreset(key: string): CncPrinterPreset {
  return CNC_PRINTERS.find((item) => item.key === key) || CNC_PRINTERS[1];
}

export function materialMeta(key: CncMaterialKey): CncMaterialMeta {
  return CNC_MATERIALS.find((item) => item.key === key) || CNC_MATERIALS[0];
}

export function defaultCncParams(template: CncTemplateKey = 'organizer'): CncParams {
  const meta = templateMeta(template);
  return { template: meta.key, ...meta.defaults };
}

export function normalizeCncParams(input: Partial<CncParams> | null | undefined): CncParams {
  const validTemplate = CNC_TEMPLATES.some((item) => item.key === input?.template);
  const base = defaultCncParams(validTemplate ? input!.template as CncTemplateKey : 'organizer');
  const material = CNC_MATERIALS.some((item) => item.key === input?.material)
    ? input!.material as CncMaterialKey
    : base.material;
  const orientation: CncOrientation[] = ['upright', 'flat', 'side'];
  const color = typeof input?.color === 'string' && /^#[0-9a-f]{6}$/i.test(input.color)
    ? input.color
    : base.color;
  return {
    template: base.template,
    widthMm: clampCncNumber(input?.widthMm, CNC_PARAM_LIMITS.widthMm.min, CNC_PARAM_LIMITS.widthMm.max, base.widthMm),
    depthMm: clampCncNumber(input?.depthMm, CNC_PARAM_LIMITS.depthMm.min, CNC_PARAM_LIMITS.depthMm.max, base.depthMm),
    heightMm: clampCncNumber(input?.heightMm, CNC_PARAM_LIMITS.heightMm.min, CNC_PARAM_LIMITS.heightMm.max, base.heightMm),
    wallMm: Math.round(clampCncNumber(input?.wallMm, CNC_PARAM_LIMITS.wallMm.min, CNC_PARAM_LIMITS.wallMm.max, base.wallMm) * 10) / 10,
    infillPercent: Math.round(clampCncNumber(input?.infillPercent, 0, 100, base.infillPercent)),
    layerHeightMm: Math.round(clampCncNumber(input?.layerHeightMm, CNC_PARAM_LIMITS.layerHeightMm.min, CNC_PARAM_LIMITS.layerHeightMm.max, base.layerHeightMm) * 100) / 100,
    material,
    color,
    orientation: orientation.includes(input?.orientation as CncOrientation)
      ? input!.orientation as CncOrientation
      : base.orientation,
    supports: Boolean(input?.supports),
    brim: Boolean(input?.brim),
  };
}

/**
 * 返回摆放后的 X / Y(竖直) / Z 尺寸，单位 mm。
 * 几何模型按同样的 upright / flat / side 规则旋转，检查与视口共用这一口径。
 */
export function placedDimensionsMm(params: CncParams): [number, number, number] {
  const x = params.widthMm;
  const y = params.heightMm;
  const z = params.depthMm;
  if (params.orientation === 'flat') return [x, z, y];
  if (params.orientation === 'side') return [y, x, z];
  return [x, y, z];
}

function shellVolumesMm3(params: CncParams): { shell: number; cavity: number } {
  const { widthMm: w, depthMm: d, heightMm: h, wallMm: wall } = params;
  if (params.template === 'vase') {
    const outerR = w / (2 * CNC_VASE_RADIUS_SCALE);
    const innerR = Math.max(0, outerR - wall);
    const bulgeArea = Math.PI * ((outerR * 1.035) ** 2 - innerR ** 2);
    const shell = bulgeArea * h + Math.PI * innerR ** 2 * wall;
    const cavity = Math.PI * innerR ** 2 * Math.max(0, h - wall);
    return { shell, cavity };
  }
  if (params.template === 'organizer') {
    const innerW = Math.max(0, w - wall * 2);
    const innerD = Math.max(0, d - wall * 2);
    const wallH = Math.max(0, h - wall);
    const shell = w * d * wall
      + 2 * w * wall * wallH
      + 2 * innerD * wall * wallH;
    return { shell, cavity: innerW * innerD * wallH };
  }
  if (params.template === 'phone-stand') {
    const tilt = 12 * Math.PI / 180;
    const supportHeight = Math.max(wall, h - wall);
    const fitHeight = Math.min(supportHeight, Math.max(wall, (d - wall) / Math.max(0.15, Math.sin(tilt) + 0.25)));
    const lipH = Math.max(wall * 2, h * 0.12);
    const shell = w * d * wall
      + w * lipH * wall
      + w * fitHeight * wall * 1.2
      - w * wall * wall * 1.2;
    return { shell: Math.max(0, shell), cavity: 0 };
  }
  const profileArea = d * wall + Math.max(0, h - wall) * wall;
  return { shell: profileArea * w, cavity: 0 };
}

export function estimateCncPrint(
  params: CncParams,
  printer: CncPrinterPreset,
): CncPrintEstimate {
  const material = materialMeta(params.material);
  const { shell, cavity } = shellVolumesMm3(params);
  const effectiveVolumeMm3 = shell + cavity * (params.infillPercent / 100);
  const effectiveVolumeCm3 = effectiveVolumeMm3 / 1000;
  const materialGrams = effectiveVolumeCm3 * material.densityGcm3;
  const filamentAreaMm2 = Math.PI * 0.875 ** 2;
  const filamentMeters = effectiveVolumeMm3 / filamentAreaMm2 / 1000;
  const placed = placedDimensionsMm(params);
  const layerCount = Math.max(1, Math.ceil(placed[1] / Math.max(0.04, params.layerHeightMm)));
  const flow = Math.max(2.5, printer.maxFlowMm3s * material.flowFactor);
  const layerFactor = params.layerHeightMm > printer.nozzleMm * 0.62 ? 0.94 : 1;
  let printMinutes = (
    effectiveVolumeMm3 / flow / layerFactor
    + layerCount * 0.42
    + 180
  ) / 60;
  if (params.supports) printMinutes *= 1.14;
  if (params.brim) printMinutes *= 1.04;
  return {
    shellVolumeCm3: shell / 1000,
    effectiveVolumeCm3,
    materialGrams,
    filamentMeters,
    layerCount,
    printMinutes,
    costCny: materialGrams / 1000 * material.pricePerKg,
    flowMm3s: flow,
  };
}

function overhangRisk(params: CncParams): { degrees: number; reason: string } {
  if (params.orientation === 'side') {
    if (params.template === 'vase') return { degrees: 82, reason: '花瓶侧放后顶部形成大面积悬垂' };
    if (params.template === 'organizer') return { degrees: 68, reason: '收纳盒侧放会让开口附近的顶面失去支撑' };
    if (params.template === 'phone-stand') return { degrees: 54, reason: '支架侧放后底座与后撑的受力面悬空' };
    return { degrees: 38, reason: '角码侧放时仍存在局部悬垂' };
  }
  if (params.orientation === 'flat') {
    if (params.template === 'vase') return { degrees: 84, reason: '花瓶平放会形成长距离管壁悬垂' };
    if (params.template === 'organizer') return { degrees: 58, reason: '收纳盒平放后开口顶壁需要跨桥' };
    if (params.template === 'phone-stand') return { degrees: 42, reason: '支架平放时挡边需要局部支撑' };
    return { degrees: 18, reason: '角码平放时倾角较小' };
  }
  if (params.template === 'vase') return { degrees: 26, reason: '花瓶外壁外扩，属于温和悬垂' };
  if (params.template === 'organizer') return { degrees: 14, reason: '收纳盒直立打印，四壁基本垂直' };
  if (params.template === 'phone-stand') return { degrees: 24, reason: '后支撑向后倾 12°，仍在常规范围' };
  return { degrees: 0, reason: '角码直立摆放，底板与立板均落在成型方向内' };
}

export function validateCncPrint(
  params: CncParams,
  printer: CncPrinterPreset,
): CncCheck[] {
  const checks: CncCheck[] = [];
  const placed = placedDimensionsMm(params);
  const build = [printer.buildXMm, printer.buildYMm, printer.buildZMm];
  const fits = placed.every((size, index) => size <= build[index]);
  checks.push({
    id: 'fit',
    label: '构建空间',
    status: fits ? 'pass' : 'error',
    short: fits ? '尺寸可放入' : '超出打印空间',
    detail: fits
      ? `摆放后 ${placed.map((n) => Math.round(n)).join(' × ')} mm，在 ${printer.buildXMm} × ${printer.buildZMm} × ${printer.buildZMm} mm 成型空间内`
      : `摆放后 ${placed.map((n) => Math.round(n)).join(' × ')} mm，超出 ${printer.buildXMm} × ${printer.buildZMm} × ${printer.buildZMm} mm 成型空间`,
  });

  const minWall = Math.max(0.8, printer.nozzleMm * 2.5);
  const wallOk = params.wallMm + 1e-6 >= minWall;
  checks.push({
    id: 'wall',
    label: '最小壁厚',
    status: wallOk ? 'pass' : 'error',
    short: wallOk ? `${params.wallMm.toFixed(1)} mm` : '壁厚不足',
    detail: wallOk
      ? `当前壁厚 ${params.wallMm.toFixed(1)} mm，满足 ${printer.nozzleMm.toFixed(1)} mm 喷嘴建议下限 ${minWall.toFixed(1)} mm`
      : `当前壁厚 ${params.wallMm.toFixed(1)} mm，低于 ${printer.nozzleMm.toFixed(1)} mm 喷嘴建议下限 ${minWall.toFixed(1)} mm`,
  });

  const layerOk = params.layerHeightMm <= printer.nozzleMm * 0.76
    && params.layerHeightMm >= printer.nozzleMm * 0.12;
  checks.push({
    id: 'layer',
    label: '层高匹配',
    status: layerOk ? 'pass' : 'error',
    short: layerOk ? `${params.layerHeightMm.toFixed(2)} mm` : '层高不匹配',
    detail: layerOk
      ? `层高 ${params.layerHeightMm.toFixed(2)} mm 与 ${printer.nozzleMm.toFixed(1)} mm 喷嘴匹配，共约 ${Math.ceil(placed[1] / params.layerHeightMm)} 层`
      : `层高 ${params.layerHeightMm.toFixed(2)} mm 超出 ${printer.nozzleMm.toFixed(1)} mm 喷嘴的稳定区间（${(printer.nozzleMm * 0.12).toFixed(2)}–${(printer.nozzleMm * 0.76).toFixed(2)} mm）`,
  });

  const thinCavity = params.template === 'vase'
    ? params.widthMm - params.wallMm * 2 < 12
    : params.template === 'organizer'
      ? params.widthMm - params.wallMm * 2 < 8 || params.depthMm - params.wallMm * 2 < 8
      : false;
  checks.push({
    id: 'cavity',
    label: '结构闭合',
    status: thinCavity ? 'error' : 'pass',
    short: thinCavity ? '内腔过窄' : '实体有效',
    detail: thinCavity
      ? '壁厚已经挤占主体空间，继续打印会形成退化薄片或零厚度内壁'
      : params.template === 'phone-stand'
        ? '底座、挡边与后支撑将作为并集网格导出，打印前仍应在切片器确认重叠壳体已合并'
        : params.template === 'bracket'
          ? 'L 型截面可生成闭合挤出网格；本原型不校核真实载荷、螺栓孔或安全系数'
          : '内外壁与底板保持有效厚度，可生成闭合壳体网格',
  });

  const overhang = overhangRisk(params);
  let overhangStatus: CncCheckStatus = 'pass';
  let overhangShort = `${overhang.degrees}° 悬垂`;
  let overhangDetail = `${overhang.reason}，估算最大悬垂角 ${overhang.degrees}°`;
  if (overhang.degrees >= 80) {
    overhangStatus = params.supports ? 'warn' : 'error';
    overhangShort = params.supports ? '需支撑并确认表面' : '高风险悬垂';
    overhangDetail += params.supports
      ? '；已打开支撑，但接触面可能留下拆除痕迹，建议换回直立摆放'
      : '；风险很高，应换回直立摆放或打开支撑';
  } else if (overhang.degrees >= 55) {
    overhangStatus = params.supports ? 'warn' : 'warn';
    overhangShort = params.supports ? '悬垂需复核' : '建议支撑';
    overhangDetail += params.supports
      ? '；已打开支撑，请复核接触面与会拆除区域'
      : '；建议打开支撑或换成更稳的摆放方向';
  } else if (overhang.degrees >= 45 && params.supports) {
    overhangStatus = 'warn';
    overhangShort = '支撑可能多余';
    overhangDetail += '；当前倾角通常无需支撑，可关闭支撑以减少耗材并提升表面质量';
  }
  checks.push({
    id: 'overhang',
    label: '悬垂与支撑',
    status: overhangStatus,
    short: overhangShort,
    detail: overhangDetail,
  });

  const footprint = placed[0] * placed[2];
  const slender = params.orientation === 'upright'
    && placed[1] > Math.max(placed[0], placed[2]) * 2.1;
  const adhesionOk = !slender || params.brim;
  checks.push({
    id: 'adhesion',
    label: '底面附着',
    status: adhesionOk ? 'pass' : 'warn',
    short: adhesionOk ? '附着稳定' : '建议加裙边',
    detail: adhesionOk
      ? `估算接触面积 ${Math.round(footprint)} mm²${params.brim ? '，已启用裙边' : '，底面比例稳定'}`
      : `高宽比偏大且接触面积仅约 ${Math.round(footprint)} mm²，建议打开裙边或降低高度`,
  });

  const functional = params.template === 'bracket' || params.template === 'phone-stand';
  const infillOk = !functional || params.infillPercent >= (params.template === 'bracket' ? 30 : 20);
  checks.push({
    id: 'infill',
    label: '填充与用途',
    status: infillOk ? 'pass' : 'warn',
    short: infillOk ? `${params.infillPercent}% 填充` : '填充偏低',
    detail: infillOk
      ? `${params.template === 'bracket' ? '承力角码' : params.template === 'phone-stand' ? '功能支架' : '当前模型'}使用 ${params.infillPercent}% 填充；估算仅用于比较方案，不能替代载荷测试`
      : `${params.template === 'bracket' ? '承力角码建议至少 30%' : '功能支架建议至少 20%'} 填充；当前 ${params.infillPercent}% 更偏展示或轻载用途`,
  });

  if (params.material === 'TPU' && printer.nozzleMm < 0.4) {
    checks.push({
      id: 'material',
      label: '材料与设备',
      status: 'warn',
      short: '柔性料需慢打',
      detail: 'TPU 需要较低体积流量和回抽策略，请确认挤出机支持柔性耗材',
    });
  }
  if (params.material === 'ABS' && !params.brim) {
    checks.push({
      id: 'material',
      label: '材料与环境',
      status: 'warn',
      short: 'ABS 注意翘边',
      detail: 'ABS 建议封箱并打开裙边；本原型未读取环境温度',
    });
  }

  return checks;
}

function checkRisk(checks: CncCheck[]): number {
  return checks.reduce((sum, item) => sum + (item.status === 'error' ? 10 : item.status === 'warn' ? 3 : 0), 0);
}

function formatNumber(value: number, digits = 0): string {
  return Number(value.toFixed(digits)).toString();
}

function bestOrientationForFit(params: CncParams, printer: CncPrinterPreset): CncOrientation | null {
  const options: CncOrientation[] = ['upright', 'flat', 'side'];
  for (const orientation of options) {
    const candidate = { ...params, orientation };
    const [w, h, d] = placedDimensionsMm(candidate);
    if (w <= printer.buildXMm && h <= printer.buildZMm && d <= printer.buildZMm) return orientation;
  }
  return null;
}

export function createCncProposal(
  params: CncParams,
  printer: CncPrinterPreset,
): CncProposal | null {
  const current = normalizeCncParams(params);
  const currentChecks = validateCncPrint(current, printer);
  const riskBefore = checkRisk(currentChecks);
  const next: CncParams = { ...current };
  const changes: CncProposalChange[] = [];
  const addChange = (
    key: keyof CncParams,
    label: string,
    before: string,
    after: string,
    reason: string,
  ) => {
    if (!changes.some((item) => item.key === key)) {
      changes.push({ key, label, before, after, reason });
    }
  };

  const minWall = Math.max(0.8, printer.nozzleMm * 2.5);
  if (current.wallMm < minWall) {
    addChange('wallMm', '壁厚', `${current.wallMm.toFixed(1)} mm`, `${minWall.toFixed(1)} mm`, '低于当前喷嘴的建议最小壁厚');
    next.wallMm = Math.min(CNC_PARAM_LIMITS.wallMm.max, Math.round(minWall * 10) / 10);
  }
  if (currentChecks.find((item) => item.id === 'layer')?.status !== 'pass') {
    const safeLayer = Math.min(printer.nozzleMm * 0.6, 0.24);
    addChange('layerHeightMm', '层高', `${current.layerHeightMm.toFixed(2)} mm`, `${safeLayer.toFixed(2)} mm`, '回到当前喷嘴的稳定层高区间');
    next.layerHeightMm = Math.round(safeLayer * 100) / 100;
  }

  if (current.template === 'vase' && current.widthMm - current.wallMm * 2 < 12) {
    const width = Math.ceil((next.wallMm * 2 + 12) * 10) / 10;
    addChange('widthMm', '直径', `${current.widthMm} mm`, `${width} mm`, '恢复可用内腔，避免内壁退化');
    next.widthMm = Math.min(CNC_PARAM_LIMITS.widthMm.max, width);
    next.depthMm = next.widthMm;
  }
  if (current.template === 'organizer'
    && (current.widthMm - current.wallMm * 2 < 8 || current.depthMm - current.wallMm * 2 < 8)) {
    const minSide = Math.ceil((next.wallMm * 2 + 8) * 10) / 10;
    if (current.widthMm - next.wallMm * 2 < 8) {
      addChange('widthMm', '宽度', `${current.widthMm} mm`, `${minSide} mm`, '恢复最小内腔宽度');
      next.widthMm = Math.min(CNC_PARAM_LIMITS.widthMm.max, minSide);
    }
    if (current.depthMm - next.wallMm * 2 < 8) {
      addChange('depthMm', '深度', `${current.depthMm} mm`, `${minSide} mm`, '恢复最小内腔深度');
      next.depthMm = Math.min(CNC_PARAM_LIMITS.depthMm.max, minSide);
    }
  }

  const afterWallChecks = validateCncPrint(next, printer);
  if (afterWallChecks.some((item) => item.id === 'fit' && item.status === 'error')) {
    const best = bestOrientationForFit(next, printer);
    if (best && best !== next.orientation) {
      addChange('orientation', '摆放方向', next.orientation, best, '换到可放入构建空间且更稳的方向');
      next.orientation = best;
    } else {
      const [x, y, z] = placedDimensionsMm(next);
      const scale = Math.min(
        printer.buildXMm / x,
        printer.buildYMm / y,
        printer.buildZMm / z,
      ) * 0.96;
      if (scale < 1) {
        const old = [next.widthMm, next.depthMm, next.heightMm] as const;
        next.widthMm = Math.max(24, Math.floor(next.widthMm * scale));
        next.depthMm = Math.max(24, Math.floor(next.depthMm * scale));
        next.heightMm = Math.max(18, Math.floor(next.heightMm * scale));
        if (next.template === 'vase') next.depthMm = next.widthMm;
        addChange('widthMm', '整体尺寸', `${old[0]} × ${old[1]} × ${old[2]} mm`, `${next.widthMm} × ${next.depthMm} × ${next.heightMm} mm`, '等比缩到当前构建空间可打印范围');
      }
    }
  }

  const candidateBeforeOverhang = validateCncPrint(next, printer);
  const overhang = candidateBeforeOverhang.find((item) => item.id === 'overhang');
  if (overhang?.status === 'error' || overhang?.status === 'warn') {
    if (next.orientation !== 'upright') {
      addChange('orientation', '摆放方向', next.orientation, 'upright', '直立摆放能显著降低当前模型的悬垂风险');
      next.orientation = 'upright';
    } else if (!next.supports) {
      addChange('supports', '支撑', '关闭', '开启', '当前悬垂建议由支撑承托');
      next.supports = true;
    }
  } else if (overhang?.short === '支撑可能多余') {
    addChange('supports', '支撑', '开启', '关闭', '当前倾角可稳定打印，关闭支撑可减少耗材与拆除痕迹');
    next.supports = false;
  }

  const adhesion = validateCncPrint(next, printer).find((item) => item.id === 'adhesion');
  if (adhesion?.status === 'warn' && !next.brim) {
    addChange('brim', '裙边', '关闭', '开启', '增加首层接触面积，降低高模型翘边或脱落风险');
    next.brim = true;
  }

  const infill = validateCncPrint(next, printer).find((item) => item.id === 'infill');
  if (infill?.status === 'warn') {
    const target = next.template === 'bracket' ? 30 : 20;
    addChange('infillPercent', '填充率', `${next.infillPercent}%`, `${target}%`, '功能件至少保留这一填充率作为演示下限');
    next.infillPercent = target;
  }

  const finalChecks = validateCncPrint(next, printer);
  const riskAfter = checkRisk(finalChecks);
  if (!changes.length || riskAfter >= riskBefore) {
    const currentEstimate = estimateCncPrint(current, printer);
    const speedLayer = Math.min(
      Math.floor(printer.nozzleMm * 0.62 * 100) / 100,
      Math.round((current.layerHeightMm + 0.04) * 100) / 100,
    );
    if (speedLayer > current.layerHeightMm) {
      const speedParams = normalizeCncParams({ ...current, layerHeightMm: speedLayer });
      const speedChecks = validateCncPrint(speedParams, printer);
      const speedEstimate = estimateCncPrint(speedParams, printer);
      if (checkRisk(speedChecks) <= riskBefore && speedEstimate.printMinutes < currentEstimate.printMinutes) {
        return {
          title: '打印提效提案',
          summary: `保持模型不变，把层高从 ${current.layerHeightMm.toFixed(2)} mm 调到 ${speedLayer.toFixed(2)} mm，预计节省 ${Math.max(1, Math.round(currentEstimate.printMinutes - speedEstimate.printMinutes))} 分钟。`,
          changes: [{
            key: 'layerHeightMm',
            label: '层高',
            before: `${current.layerHeightMm.toFixed(2)} mm`,
            after: `${speedLayer.toFixed(2)} mm`,
            reason: '仍处于当前喷嘴稳定区间，换来更少层数与更短打印时间',
          }],
          nextParams: speedParams,
          riskBefore,
          riskAfter: checkRisk(speedChecks),
        };
      }
    }
    return null;
  }

  return {
    title: riskBefore >= 10 ? '可打印性修复提案' : '打印风险收敛提案',
    summary: `共调整 ${changes.length} 项参数，把检查风险分从 ${riskBefore} 降到 ${riskAfter}。所有改动都需要你确认后才会写入当前 revision。`,
    changes,
    nextParams: normalizeCncParams(next),
    riskBefore,
    riskAfter,
  };
}

export function formatCncDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0 分钟';
  const total = Math.max(1, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest} 分钟`;
  return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

export function formatCncGrams(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 g';
  return value >= 100 ? `${Math.round(value)} g` : `${formatNumber(value, 1)} g`;
}

export function cncParamsSignature(params: CncParams, printerKey: string): string {
  return JSON.stringify([printerKey, params]);
}

export function createCncProjectSnapshot(
  title: string,
  revision: number,
  printerKey: string,
  params: CncParams,
  cad?: CadDocument | null,
  freeModel?: FreeModelDocument | null,
): CncProjectSnapshot {
  const manual = cad?.features.length ? cad : null;
  const free = freeModel?.objects.length ? freeModel : null;
  return {
    format: 'yanzhi.cnc-studio.project',
    version: free ? 3 : manual ? 2 : 1,
    ...(free
      ? { modelMode: 'free' as const, freeModel: free }
      : manual
        ? { modelMode: 'manual' as const, cad: manual }
        : {}),
    title: title.trim() || '未命名打印项目',
    revision,
    savedAt: new Date().toISOString(),
    printerKey: printerPreset(printerKey).key,
    params: normalizeCncParams(params),
  };
}

export function parseCncProjectSnapshot(raw: unknown): CncProjectSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Partial<CncProjectSnapshot>;
  if (source.format !== 'yanzhi.cnc-studio.project'
    || (source.version !== 1 && source.version !== 2 && source.version !== 3)) return null;
  const params = normalizeCncParams(source.params);
  const cad = source.version === 2 ? parseCadDocument(source.cad) : null;
  const freeModel = source.version === 3 ? normalizeFreeModelDocument(source.freeModel) : null;
  if (source.version === 2 && !cad) return null;
  if (source.version === 3 && !freeModel) return null;
  return {
    format: 'yanzhi.cnc-studio.project',
    version: source.version,
    ...(freeModel
      ? { modelMode: 'free' as const, freeModel }
      : cad
        ? { modelMode: 'manual' as const, cad }
        : { modelMode: 'template' as const }),
    title: typeof source.title === 'string' && source.title.trim() ? source.title.trim() : templateMeta(params.template).label,
    revision: Math.max(1, Math.round(Number(source.revision) || 1)),
    savedAt: typeof source.savedAt === 'string' ? source.savedAt : new Date().toISOString(),
    printerKey: printerPreset(String(source.printerKey || '')).key,
    params,
  };
}

export function orientationLabel(value: CncOrientation): string {
  if (value === 'flat') return '平放';
  if (value === 'side') return '侧放';
  return '直立';
}
