import type { DramaSceneCameraSnapshot } from './scene';

export type DramaCameraShotSize =
  | 'extreme-wide'
  | 'wide'
  | 'full'
  | 'medium'
  | 'close'
  | 'extreme-close'
  | 'custom';

export type DramaCameraAngle =
  | 'eye-level'
  | 'high'
  | 'low'
  | 'over-shoulder'
  | 'pov'
  | 'top-down'
  | 'custom';

export type DramaCameraMovementType =
  | 'static'
  | 'push-in'
  | 'pull-out'
  | 'pan'
  | 'tilt'
  | 'truck'
  | 'track'
  | 'crane'
  | 'orbit'
  | 'handheld'
  | 'custom';

export interface DramaCameraSpec {
  shotSize: DramaCameraShotSize;
  shotSizeLabel?: string;
  angle: DramaCameraAngle;
  angleLabel?: string;
  azimuthDeg?: number;
  heightM?: number;
  distanceM?: number;
  focalLengthMm?: number;
  fovDeg?: number;
  movement: {
    type: DramaCameraMovementType;
    label?: string;
    speed?: number;
  };
  axis?: string;
  subjectTarget?: string;
  previewSnapshot?: DramaSceneCameraSnapshot;
}

export interface DramaCameraShotSource {
  shotSize?: string;
  stage?: {
    camera?: {
      angle?: string;
      movement?: string;
      axis?: string;
    };
  };
  sceneComposition?: {
    camera?: DramaSceneCameraSnapshot;
  };
  cameraSpec?: unknown;
}

const SHOT_SIZE_LABELS: Record<DramaCameraShotSize, string> = {
  'extreme-wide': '大远景',
  wide: '远景',
  full: '全景',
  medium: '中景',
  close: '近景',
  'extreme-close': '特写',
  custom: '自定义',
};

const ANGLE_LABELS: Record<DramaCameraAngle, string> = {
  'eye-level': '平视',
  high: '俯拍',
  low: '仰拍',
  'over-shoulder': '过肩',
  pov: '主观视角',
  'top-down': '鸟瞰',
  custom: '自定义',
};

const MOVEMENT_LABELS: Record<DramaCameraMovementType, string> = {
  static: '定镜',
  'push-in': '推',
  'pull-out': '拉',
  pan: '摇',
  tilt: '俯仰',
  truck: '横移',
  track: '跟',
  crane: '升降',
  orbit: '环绕',
  handheld: '手持',
  custom: '自定义',
};

function finiteNumber(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function shotSizeFromLabel(value: unknown): DramaCameraShotSize {
  const text = String(value || '').trim();
  if (/大远景/.test(text)) return 'extreme-wide';
  if (/中近景|中景/.test(text)) return 'medium';
  if (/远景/.test(text)) return 'wide';
  if (/全景/.test(text)) return 'full';
  if (/大特写/.test(text)) return 'extreme-close';
  if (/特写|近景/.test(text)) return 'close';
  const raw = text as DramaCameraShotSize;
  return raw in SHOT_SIZE_LABELS ? raw : 'medium';
}

function angleFromLabel(value: unknown): DramaCameraAngle {
  const text = String(value || '').trim();
  if (/过肩/.test(text)) return 'over-shoulder';
  if (/鸟瞰|顶拍/.test(text)) return 'top-down';
  if (/俯拍|俯视/.test(text)) return 'high';
  if (/仰拍|仰视/.test(text)) return 'low';
  if (/主观|第一人称|POV/i.test(text)) return 'pov';
  if (/平视/.test(text)) return 'eye-level';
  const raw = text as DramaCameraAngle;
  return raw in ANGLE_LABELS ? raw : 'eye-level';
}

function movementFromLabel(value: unknown): DramaCameraMovementType {
  const text = String(value || '').trim();
  if (/环绕|绕/.test(text)) return 'orbit';
  if (/升降|摇臂/.test(text)) return 'crane';
  if (/手持/.test(text)) return 'handheld';
  if (/跟/.test(text)) return 'track';
  if (/横移|移/.test(text)) return 'truck';
  if (/俯仰|抬/.test(text)) return 'tilt';
  if (/推/.test(text)) return 'push-in';
  if (/拉/.test(text)) return 'pull-out';
  if (/摇/.test(text)) return 'pan';
  if (/定镜|固定/.test(text)) return 'static';
  const raw = text as DramaCameraMovementType;
  return raw in MOVEMENT_LABELS ? raw : 'static';
}

export function normalizeDramaSceneCameraSnapshot(input: unknown): DramaSceneCameraSnapshot | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = input as Partial<DramaSceneCameraSnapshot>;
  return {
    x: finiteNumber(raw.x) ?? 3.2,
    y: finiteNumber(raw.y) ?? 2.1,
    z: finiteNumber(raw.z) ?? 5.2,
    targetX: finiteNumber(raw.targetX) ?? 0,
    targetY: finiteNumber(raw.targetY) ?? 1.1,
    targetZ: finiteNumber(raw.targetZ) ?? 0,
    fov: Math.max(16, Math.min(90, finiteNumber(raw.fov) ?? 42)),
  };
}

export function normalizeDramaCameraSpec(
  input: unknown,
  fallback?: Partial<DramaCameraSpec>,
): DramaCameraSpec {
  const raw = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Partial<DramaCameraSpec>
    : {};
  const base = fallback || {};
  const rawMovement = typeof raw.movement === 'string'
    ? { type: movementFromLabel(raw.movement) }
    : (raw.movement || base.movement || { type: 'static' as const });
  const shotSize = raw.shotSize && raw.shotSize in SHOT_SIZE_LABELS
    ? raw.shotSize as DramaCameraShotSize
    : raw.shotSizeLabel
      ? shotSizeFromLabel(raw.shotSizeLabel)
      : base.shotSize || 'medium';
  const angle = raw.angle && raw.angle in ANGLE_LABELS
    ? raw.angle as DramaCameraAngle
    : raw.angleLabel
      ? angleFromLabel(raw.angleLabel)
      : base.angle || 'eye-level';
  const movementType = rawMovement.type && rawMovement.type in MOVEMENT_LABELS
    ? rawMovement.type as DramaCameraMovementType
    : movementFromLabel(rawMovement.label || '');
  const focalLengthMm = finiteNumber(raw.focalLengthMm) ?? base.focalLengthMm;
  const fovDeg = finiteNumber(raw.fovDeg) ?? base.fovDeg ?? (focalLengthMm ? 2 * Math.atan(18 / focalLengthMm) * 180 / Math.PI : undefined);
  const previewSnapshot = normalizeDramaSceneCameraSnapshot(raw.previewSnapshot ?? base.previewSnapshot);
  return {
    shotSize,
    ...(raw.shotSizeLabel || shotSize === 'custom' ? { shotSizeLabel: String(raw.shotSizeLabel || SHOT_SIZE_LABELS[shotSize]) } : {}),
    angle,
    ...(raw.angleLabel || angle === 'custom' ? { angleLabel: String(raw.angleLabel || ANGLE_LABELS[angle]) } : {}),
    ...(finiteNumber(raw.azimuthDeg) ?? base.azimuthDeg) !== undefined
      ? { azimuthDeg: finiteNumber(raw.azimuthDeg) ?? base.azimuthDeg }
      : {},
    ...(finiteNumber(raw.heightM) ?? base.heightM) !== undefined
      ? { heightM: finiteNumber(raw.heightM) ?? base.heightM }
      : {},
    ...(finiteNumber(raw.distanceM) ?? base.distanceM) !== undefined
      ? { distanceM: finiteNumber(raw.distanceM) ?? base.distanceM }
      : {},
    ...(focalLengthMm !== undefined ? { focalLengthMm } : {}),
    ...(fovDeg !== undefined ? { fovDeg: Math.max(16, Math.min(90, fovDeg)) } : {}),
    movement: {
      type: movementType,
      ...(rawMovement.label || movementType === 'custom'
        ? { label: String(rawMovement.label || MOVEMENT_LABELS[movementType]) }
        : {}),
      ...(finiteNumber(rawMovement.speed) ?? base.movement?.speed) !== undefined
        ? { speed: finiteNumber(rawMovement.speed) ?? base.movement?.speed }
        : {},
    },
    ...(raw.axis || base.axis ? { axis: String(raw.axis || base.axis) } : {}),
    ...(raw.subjectTarget || base.subjectTarget ? { subjectTarget: String(raw.subjectTarget || base.subjectTarget) } : {}),
    ...(previewSnapshot ? { previewSnapshot } : {}),
  };
}

export function dramaCameraSpecForShot(shot: DramaCameraShotSource): DramaCameraSpec {
  const snapshot = normalizeDramaSceneCameraSnapshot(shot.sceneComposition?.camera);
  const spec = normalizeDramaCameraSpec(shot.cameraSpec, {
    shotSize: shotSizeFromLabel(shot.shotSize),
    angle: angleFromLabel(shot.stage?.camera?.angle),
    movement: { type: movementFromLabel(shot.stage?.camera?.movement) },
    ...(shot.stage?.camera?.axis ? { axis: shot.stage.camera.axis } : {}),
    ...(snapshot ? { previewSnapshot: snapshot, fovDeg: snapshot.fov } : {}),
  });
  return snapshot ? mergeDramaCameraSpecWithSnapshot(spec, snapshot) : spec;
}

export function mergeDramaCameraSpecWithSnapshot(
  spec: DramaCameraSpec,
  snapshot: DramaSceneCameraSnapshot,
): DramaCameraSpec {
  const dx = snapshot.x - snapshot.targetX;
  const dz = snapshot.z - snapshot.targetZ;
  const azimuth = Math.atan2(dx, dz) * 180 / Math.PI;
  const distance = Math.sqrt(dx * dx + dz * dz);
  return normalizeDramaCameraSpec({
    ...spec,
    azimuthDeg: Math.round(azimuth * 10) / 10,
    heightM: Math.round(snapshot.y * 100) / 100,
    distanceM: Math.round(distance * 100) / 100,
    fovDeg: snapshot.fov,
    previewSnapshot: snapshot,
  });
}

export function dramaCameraSnapshotFromSpec(
  input: unknown,
  fallback?: DramaSceneCameraSnapshot,
): DramaSceneCameraSnapshot {
  const spec = normalizeDramaCameraSpec(input);
  const base = normalizeDramaSceneCameraSnapshot(fallback) || {
    x: 3.2, y: 2.1, z: 5.2, targetX: 0, targetY: 1.1, targetZ: 0, fov: 42,
  };
  const azimuth = (spec.azimuthDeg ?? 30) * Math.PI / 180;
  const distance = Math.max(0.3, spec.distanceM ?? 5);
  const height = Math.max(0.2, spec.heightM ?? 2.1);
  const fov = spec.fovDeg ?? base.fov;
  return {
    x: base.targetX + Math.sin(azimuth) * distance,
    y: height,
    z: base.targetZ + Math.cos(azimuth) * distance,
    targetX: base.targetX,
    targetY: base.targetY,
    targetZ: base.targetZ,
    fov,
  };
}

export function dramaCameraLegacyFields(specInput: unknown): {
  shotSize: string;
  camera: { angle: string; movement: string; axis: string };
} {
  const spec = normalizeDramaCameraSpec(specInput);
  return {
    shotSize: spec.shotSizeLabel || SHOT_SIZE_LABELS[spec.shotSize],
    camera: {
      angle: spec.angleLabel || ANGLE_LABELS[spec.angle],
      movement: spec.movement.label || MOVEMENT_LABELS[spec.movement.type],
      axis: spec.axis || '待确认',
    },
  };
}

export function describeDramaCameraSpec(specInput: unknown): string {
  const spec = normalizeDramaCameraSpec(specInput);
  const parts = [
    spec.shotSizeLabel || SHOT_SIZE_LABELS[spec.shotSize],
    spec.angleLabel || ANGLE_LABELS[spec.angle],
    spec.movement.label || MOVEMENT_LABELS[spec.movement.type],
  ];
  if (spec.focalLengthMm) parts.push(`${spec.focalLengthMm}mm`);
  if (spec.fovDeg) parts.push(`FOV ${Math.round(spec.fovDeg)}°`);
  if (spec.azimuthDeg !== undefined) parts.push(`方位 ${Math.round(spec.azimuthDeg)}°`);
  if (spec.heightM !== undefined) parts.push(`高度 ${spec.heightM.toFixed(1)}m`);
  if (spec.distanceM !== undefined) parts.push(`距离 ${spec.distanceM.toFixed(1)}m`);
  if (spec.axis) parts.push(`轴线 ${spec.axis}`);
  return parts.join('，');
}

export const DRAMA_CAMERA_UI_OPTIONS = {
  shotSize: Object.entries(SHOT_SIZE_LABELS).filter(([key]) => key !== 'custom') as Array<[DramaCameraShotSize, string]>,
  angle: Object.entries(ANGLE_LABELS).filter(([key]) => key !== 'custom') as Array<[DramaCameraAngle, string]>,
  movement: Object.entries(MOVEMENT_LABELS).filter(([key]) => key !== 'custom') as Array<[DramaCameraMovementType, string]>,
};
