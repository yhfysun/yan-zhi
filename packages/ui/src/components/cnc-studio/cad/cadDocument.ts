export type CadPlane = 'XY' | 'XZ' | 'YZ';
export type CadExtrudeOperation = 'new' | 'add' | 'cut';
export type CadExtrudeDirection = 'normal' | 'reverse';
export type CadEdgeTarget = 'all' | 'vertical' | 'top' | 'bottom' | 'edge';
export type CadShellOpenFace = 'top' | 'bottom';
export type CadAxis = 'X' | 'Y' | 'Z';
export type CadMirrorPlane = 'XY' | 'XZ' | 'YZ';
export type CadPoint2 = [number, number];

export interface CadRectangleProfile {
  kind: 'rectangle';
  center: CadPoint2;
  widthMm: number;
  heightMm: number;
  cornerRadiusMm: number;
}

export interface CadCircleProfile {
  kind: 'circle';
  center: CadPoint2;
  radiusMm: number;
}

export interface CadPolygonProfile {
  kind: 'polygon';
  points: CadPoint2[];
}

export type CadExtrudeProfile =
  | CadRectangleProfile
  | CadCircleProfile
  | CadPolygonProfile;

export interface CadExtrudeFeature {
  id: string;
  kind: 'extrude';
  name: string;
  plane: CadPlane;
  offsetMm: number;
  profile: CadExtrudeProfile;
  depthMm: number;
  direction: CadExtrudeDirection;
  operation: CadExtrudeOperation;
}

export interface CadRevolveFeature {
  id: string;
  kind: 'revolve';
  name: string;
  /** [radiusMm, heightMm] profile; at least three non-collinear points. */
  profile: CadPoint2[];
  angleDeg: number;
  operation: CadExtrudeOperation;
}

export interface CadFilletFeature {
  id: string;
  kind: 'fillet';
  name: string;
  radiusMm: number;
  target: CadEdgeTarget;
  edgeId?: number;
  edgePointMm?: [number, number, number];
}

export interface CadChamferFeature {
  id: string;
  kind: 'chamfer';
  name: string;
  distanceMm: number;
  target: CadEdgeTarget;
  edgeId?: number;
  edgePointMm?: [number, number, number];
}

export interface CadShellFeature {
  id: string;
  kind: 'shell';
  name: string;
  thicknessMm: number;
  openFace: CadShellOpenFace;
}

export interface CadTransformFeature {
  id: string;
  kind: 'transform';
  name: string;
  translateMm: [number, number, number];
  rotateDeg: [number, number, number];
}

export interface CadLinearPatternFeature {
  id: string;
  kind: 'linear-pattern';
  name: string;
  axis: CadAxis;
  count: number;
  spacingMm: number;
}

export interface CadCircularPatternFeature {
  id: string;
  kind: 'circular-pattern';
  name: string;
  axis: CadAxis;
  count: number;
  angleDeg: number;
}

export interface CadMirrorFeature {
  id: string;
  kind: 'mirror';
  name: string;
  plane: CadMirrorPlane;
}

export interface CadImportFeature {
  id: string;
  kind: 'import-step' | 'import-stl';
  name: string;
  fileName: string;
  sourceBase64: string;
  merge: boolean;
}

export type CadFeature =
  | CadExtrudeFeature
  | CadRevolveFeature
  | CadFilletFeature
  | CadChamferFeature
  | CadShellFeature
  | CadTransformFeature
  | CadLinearPatternFeature
  | CadCircularPatternFeature
  | CadMirrorFeature
  | CadImportFeature;

export interface CadDocument {
  format: 'yanzhi.cnc-studio.cad';
  version: 1;
  units: 'mm';
  features: CadFeature[];
}

export interface CadDocumentSummary {
  featureCount: number;
  solidCount: number;
  sketchCount: number;
  lastFeatureName: string;
}

let nextFeatureSequence = 0;

function featureId(prefix: string): string {
  nextFeatureSequence += 1;
  return `${prefix}_${Date.now().toString(36)}_${nextFeatureSequence.toString(36)}`;
}

function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function finiteNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function positiveNumber(value: unknown, fallback: number, max = 5000): number {
  return Math.min(max, Math.max(0.01, finiteNumber(value, fallback)));
}

function stringValue(value: unknown, fallback: string, max = 80): string {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, max)
    : fallback;
}

function point2(value: unknown, fallback: CadPoint2): CadPoint2 {
  if (!Array.isArray(value) || value.length < 2) return [...fallback];
  return [
    Math.min(5000, Math.max(-5000, finiteNumber(value[0], fallback[0]))),
    Math.min(5000, Math.max(-5000, finiteNumber(value[1], fallback[1]))),
  ];
}

function point3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return [
    Math.min(5000, Math.max(-5000, finiteNumber(value[0], fallback[0]))),
    Math.min(5000, Math.max(-5000, finiteNumber(value[1], fallback[1]))),
    Math.min(5000, Math.max(-5000, finiteNumber(value[2], fallback[2]))),
  ];
}

function normalizeProfile(raw: unknown): CadExtrudeProfile {
  if (!raw || typeof raw !== 'object') {
    return {
      kind: 'rectangle',
      center: [0, 0],
      widthMm: 60,
      heightMm: 40,
      cornerRadiusMm: 0,
    };
  }
  const source = raw as Record<string, unknown>;
  if (source.kind === 'circle') {
    return {
      kind: 'circle',
      center: point2(source.center, [0, 0]),
      radiusMm: positiveNumber(source.radiusMm, 8),
    };
  }
  if (source.kind === 'polygon') {
    const points = Array.isArray(source.points)
      ? source.points.slice(0, 64).map((point, index) => point2(point, [index * 10, 0]))
      : [];
    if (points.length < 3) {
      return {
        kind: 'rectangle',
        center: [0, 0],
        widthMm: 60,
        heightMm: 40,
        cornerRadiusMm: 0,
      };
    }
    return { kind: 'polygon', points };
  }
  const width = positiveNumber(source.widthMm, 60);
  const height = positiveNumber(source.heightMm, 40);
  return {
    kind: 'rectangle',
    center: point2(source.center, [0, 0]),
    widthMm: width,
    heightMm: height,
    cornerRadiusMm: Math.min(
      Math.max(0, finiteNumber(source.cornerRadiusMm, 0)),
      Math.max(0, Math.min(width, height) / 2 - 0.01),
    ),
  };
}

function normalizeFeature(raw: unknown, index: number): CadFeature | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const id = stringValue(source.id, `feature_${index + 1}`, 100);
  const kind = String(source.kind || '');
  const name = stringValue(source.name, `特征 ${index + 1}`);

  if (kind === 'extrude') {
    const operation = source.operation === 'add' || source.operation === 'cut'
      ? source.operation
      : 'new';
    return {
      id,
      kind,
      name,
      plane: source.plane === 'XZ' || source.plane === 'YZ' ? source.plane : 'XY',
      offsetMm: Math.min(5000, Math.max(-5000, finiteNumber(source.offsetMm, 0))),
      profile: normalizeProfile(source.profile),
      depthMm: positiveNumber(source.depthMm, 20),
      direction: source.direction === 'reverse' ? 'reverse' : 'normal',
      operation,
    };
  }

  if (kind === 'revolve') {
    const sourcePoints = Array.isArray(source.profile) ? source.profile : [];
    const profile = sourcePoints.slice(0, 96).map((point, pointIndex) => {
      const normalized = point2(point, [0, pointIndex * 10]);
      return [Math.max(0, normalized[0]), normalized[1]] as CadPoint2;
    });
    return {
      id,
      kind,
      name,
      profile: profile.length >= 3 ? profile : [
        [8, 0],
        [16, 0],
        [16, 28],
        [8, 28],
      ],
      angleDeg: Math.min(360, Math.max(1, finiteNumber(source.angleDeg, 360))),
      operation: source.operation === 'add' || source.operation === 'cut'
        ? source.operation
        : 'new',
    };
  }

  if (kind === 'fillet' || kind === 'chamfer') {
    const target = source.target === 'vertical'
      || source.target === 'top'
      || source.target === 'bottom'
      || source.target === 'edge'
      ? source.target
      : 'all';
    const edgeId = Number.isFinite(Number(source.edgeId))
      ? Math.max(0, Math.round(Number(source.edgeId)))
      : undefined;
    const edgePointMm = Array.isArray(source.edgePointMm)
      ? point3(source.edgePointMm, [0, 0, 0])
      : undefined;
    return kind === 'fillet'
      ? {
          id,
          kind,
          name,
          radiusMm: positiveNumber(source.radiusMm, 3),
          target,
          ...(edgeId !== undefined ? { edgeId } : {}),
          ...(edgePointMm ? { edgePointMm } : {}),
        }
      : {
          id,
          kind,
          name,
          distanceMm: positiveNumber(source.distanceMm, 2),
          target,
          ...(edgeId !== undefined ? { edgeId } : {}),
          ...(edgePointMm ? { edgePointMm } : {}),
        };
  }

  if (kind === 'shell') {
    return {
      id,
      kind,
      name,
      thicknessMm: positiveNumber(source.thicknessMm, 2),
      openFace: source.openFace === 'bottom' ? 'bottom' : 'top',
    };
  }

  if (kind === 'transform') {
    return {
      id,
      kind,
      name,
      translateMm: point3(source.translateMm, [0, 0, 0]),
      rotateDeg: point3(source.rotateDeg, [0, 0, 0]),
    };
  }

  if (kind === 'linear-pattern') {
    return {
      id,
      kind,
      name,
      axis: source.axis === 'X' || source.axis === 'Y' ? source.axis : 'Z',
      count: Math.min(24, Math.max(2, Math.round(finiteNumber(source.count, 2)))),
      spacingMm: positiveNumber(source.spacingMm, 20, 1000),
    };
  }

  if (kind === 'circular-pattern') {
    return {
      id,
      kind,
      name,
      axis: source.axis === 'X' || source.axis === 'Y' ? source.axis : 'Z',
      count: Math.min(24, Math.max(2, Math.round(finiteNumber(source.count, 4)))),
      angleDeg: Math.min(360, Math.max(1, finiteNumber(source.angleDeg, 360))),
    };
  }

  if (kind === 'mirror') {
    return {
      id,
      kind,
      name,
      plane: source.plane === 'XZ' || source.plane === 'YZ' ? source.plane : 'XY',
    };
  }

  if (kind === 'import-step' || kind === 'import-stl') {
    const sourceBase64 = typeof source.sourceBase64 === 'string'
      ? source.sourceBase64.trim()
      : '';
    if (!sourceBase64) return null;
    return {
      id,
      kind,
      name,
      fileName: stringValue(source.fileName, kind === 'import-step' ? 'import.step' : 'import.stl', 160),
      sourceBase64,
      merge: source.merge === true,
    };
  }

  return null;
}

export function normalizeCadDocument(raw: unknown): CadDocument {
  const source = raw && typeof raw === 'object'
    ? raw as Record<string, unknown>
    : {};
  const rawFeatures = Array.isArray(source.features) ? source.features : [];
  const features: CadFeature[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < rawFeatures.length && features.length < 120; index += 1) {
    const feature = normalizeFeature(rawFeatures[index], index);
    if (!feature) continue;
    let uniqueId = feature.id;
    let suffix = 2;
    while (seen.has(uniqueId)) {
      uniqueId = `${feature.id}_${suffix}`;
      suffix += 1;
    }
    seen.add(uniqueId);
    features.push({ ...feature, id: uniqueId });
  }
  if (!features.length) return createDefaultCadDocument();
  return {
    format: 'yanzhi.cnc-studio.cad',
    version: 1,
    units: 'mm',
    features,
  };
}

export function parseCadDocument(raw: unknown): CadDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Partial<CadDocument>;
  if (source.format !== 'yanzhi.cnc-studio.cad' || source.version !== 1) return null;
  if (!Array.isArray(source.features) || source.features.length === 0) return null;
  return normalizeCadDocument(source);
}

export function createEmptyCadDocument(): CadDocument {
  return {
    format: 'yanzhi.cnc-studio.cad',
    version: 1,
    units: 'mm',
    features: [],
  };
}

export function createDefaultCadDocument(): CadDocument {
  const sketch = createRectangleExtrude({
    name: '底座',
    widthMm: 80,
    heightMm: 48,
    depthMm: 8,
  });
  return {
    format: 'yanzhi.cnc-studio.cad',
    version: 1,
    units: 'mm',
    features: [sketch],
  };
}

export function createRectangleExtrude(options: {
  name?: string;
  widthMm?: number;
  heightMm?: number;
  depthMm?: number;
  center?: CadPoint2;
  cornerRadiusMm?: number;
  plane?: CadPlane;
  offsetMm?: number;
  operation?: CadExtrudeOperation;
  direction?: CadExtrudeDirection;
} = {}): CadExtrudeFeature {
  return {
    id: featureId('extrude'),
    kind: 'extrude',
    name: options.name || '矩形拉伸',
    plane: options.plane || 'XY',
    offsetMm: options.offsetMm ?? 0,
    profile: {
      kind: 'rectangle',
      center: options.center || [0, 0],
      widthMm: options.widthMm ?? 60,
      heightMm: options.heightMm ?? 40,
      cornerRadiusMm: options.cornerRadiusMm ?? 0,
    },
    depthMm: options.depthMm ?? 20,
    direction: options.direction || 'normal',
    operation: options.operation || 'new',
  };
}

export function createCircleExtrude(options: {
  name?: string;
  radiusMm?: number;
  depthMm?: number;
  center?: CadPoint2;
  plane?: CadPlane;
  offsetMm?: number;
  operation?: CadExtrudeOperation;
  direction?: CadExtrudeDirection;
} = {}): CadExtrudeFeature {
  return {
    id: featureId('extrude'),
    kind: 'extrude',
    name: options.name || '圆形拉伸',
    plane: options.plane || 'XY',
    offsetMm: options.offsetMm ?? 0,
    profile: {
      kind: 'circle',
      center: options.center || [0, 0],
      radiusMm: options.radiusMm ?? 8,
    },
    depthMm: options.depthMm ?? 20,
    direction: options.direction || 'normal',
    operation: options.operation || 'new',
  };
}

export function createPolygonExtrude(options: {
  name?: string;
  points: CadPoint2[];
  depthMm?: number;
  plane?: CadPlane;
  offsetMm?: number;
  operation?: CadExtrudeOperation;
  direction?: CadExtrudeDirection;
}): CadExtrudeFeature {
  return {
    id: featureId('extrude'),
    kind: 'extrude',
    name: options.name || '轮廓拉伸',
    plane: options.plane || 'XY',
    offsetMm: options.offsetMm ?? 0,
    profile: {
      kind: 'polygon',
      points: options.points.map((point) => [...point] as CadPoint2),
    },
    depthMm: options.depthMm ?? 12,
    direction: options.direction || 'normal',
    operation: options.operation || 'new',
  };
}

export function createRevolve(options: {
  name?: string;
  profile?: CadPoint2[];
  angleDeg?: number;
  operation?: CadExtrudeOperation;
} = {}): CadRevolveFeature {
  return {
    id: featureId('revolve'),
    kind: 'revolve',
    name: options.name || '旋转体',
    profile: (options.profile || [
      [10, 0],
      [18, 0],
      [20, 16],
      [18, 32],
      [10, 32],
    ]).map((point) => [...point] as CadPoint2),
    angleDeg: options.angleDeg ?? 360,
    operation: options.operation || 'new',
  };
}

export function createFillet(options: {
  name?: string;
  radiusMm?: number;
  target?: CadEdgeTarget;
  edgeId?: number;
  edgePointMm?: [number, number, number];
} = {}): CadFilletFeature {
  return {
    id: featureId('fillet'),
    kind: 'fillet',
    name: options.name || '圆角',
    radiusMm: options.radiusMm ?? 2,
    target: options.target || 'vertical',
    ...(options.edgeId !== undefined ? { edgeId: options.edgeId } : {}),
    ...(options.edgePointMm ? { edgePointMm: options.edgePointMm } : {}),
  };
}

export function createChamfer(options: {
  name?: string;
  distanceMm?: number;
  target?: CadEdgeTarget;
  edgeId?: number;
  edgePointMm?: [number, number, number];
} = {}): CadChamferFeature {
  return {
    id: featureId('chamfer'),
    kind: 'chamfer',
    name: options.name || '倒角',
    distanceMm: options.distanceMm ?? 1.5,
    target: options.target || 'top',
    ...(options.edgeId !== undefined ? { edgeId: options.edgeId } : {}),
    ...(options.edgePointMm ? { edgePointMm: options.edgePointMm } : {}),
  };
}

export function createShell(options: {
  name?: string;
  thicknessMm?: number;
  openFace?: CadShellOpenFace;
} = {}): CadShellFeature {
  return {
    id: featureId('shell'),
    kind: 'shell',
    name: options.name || '抽壳',
    thicknessMm: options.thicknessMm ?? 2,
    openFace: options.openFace || 'top',
  };
}

export function createTransform(options: {
  name?: string;
  translateMm?: [number, number, number];
  rotateDeg?: [number, number, number];
} = {}): CadTransformFeature {
  return {
    id: featureId('transform'),
    kind: 'transform',
    name: options.name || '移动/旋转',
    translateMm: options.translateMm || [0, 0, 0],
    rotateDeg: options.rotateDeg || [0, 0, 0],
  };
}

export function createLinearPattern(options: {
  name?: string;
  axis?: CadAxis;
  count?: number;
  spacingMm?: number;
} = {}): CadLinearPatternFeature {
  return {
    id: featureId('pattern'),
    kind: 'linear-pattern',
    name: options.name || '线性阵列',
    axis: options.axis || 'X',
    count: options.count ?? 3,
    spacingMm: options.spacingMm ?? 20,
  };
}

export function createCircularPattern(options: {
  name?: string;
  axis?: CadAxis;
  count?: number;
  angleDeg?: number;
} = {}): CadCircularPatternFeature {
  return {
    id: featureId('pattern'),
    kind: 'circular-pattern',
    name: options.name || '圆周阵列',
    axis: options.axis || 'Z',
    count: options.count ?? 4,
    angleDeg: options.angleDeg ?? 360,
  };
}

export function createMirror(options: {
  name?: string;
  plane?: CadMirrorPlane;
} = {}): CadMirrorFeature {
  return {
    id: featureId('mirror'),
    kind: 'mirror',
    name: options.name || '镜像',
    plane: options.plane || 'YZ',
  };
}

export function createImportFeature(
  kind: 'import-step' | 'import-stl',
  sourceBase64: string,
  fileName: string,
): CadImportFeature {
  return {
    id: featureId('import'),
    kind,
    name: kind === 'import-step' ? '导入 STEP' : '导入 STL',
    fileName: fileName.trim().slice(0, 160) || (kind === 'import-step' ? 'import.step' : 'import.stl'),
    sourceBase64,
    merge: false,
  };
}

export function updateCadFeature(
  document: CadDocument,
  featureIdValue: string,
  patch: Partial<CadFeature>,
): CadDocument {
  return {
    ...document,
    features: document.features.map((feature) => {
      if (feature.id !== featureIdValue) return feature;
      const safePatch = { ...patch } as Partial<CadFeature>;
      delete (safePatch as { id?: string }).id;
      delete (safePatch as { kind?: string }).kind;
      return { ...feature, ...safePatch } as CadFeature;
    }),
  };
}

export function removeCadFeature(
  document: CadDocument,
  featureIdValue: string,
): CadDocument {
  const index = document.features.findIndex((feature) => feature.id === featureIdValue);
  if (index < 0) return document;
  return {
    ...document,
    features: document.features.filter((feature) => feature.id !== featureIdValue),
  };
}

export function moveCadFeature(
  document: CadDocument,
  featureIdValue: string,
  offset: -1 | 1,
): CadDocument {
  const index = document.features.findIndex((feature) => feature.id === featureIdValue);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= document.features.length) return document;
  const features = [...document.features];
  [features[index], features[target]] = [features[target], features[index]];
  return { ...document, features };
}

export function cadDocumentSummary(document: CadDocument): CadDocumentSummary {
  const sketchCount = document.features.filter(
    (feature) => feature.kind === 'extrude' || feature.kind === 'revolve',
  ).length;
  return {
    featureCount: document.features.length,
    solidCount: document.features.filter(
      (feature) => feature.kind === 'extrude' || feature.kind === 'revolve',
    ).length,
    sketchCount,
    lastFeatureName: document.features.at(-1)?.name || '空零件',
  };
}

export function cadFeatureKindLabel(feature: CadFeature): string {
  if (feature.kind === 'extrude') {
    if (feature.operation === 'cut') return '切除拉伸';
    if (feature.operation === 'add') return '增料拉伸';
    return '新实体拉伸';
  }
  if (feature.kind === 'revolve') {
    if (feature.operation === 'cut') return '旋转切除';
    if (feature.operation === 'add') return '旋转合并';
    return '旋转实体';
  }
  if (feature.kind === 'fillet') return '圆角';
  if (feature.kind === 'chamfer') return '倒角';
  if (feature.kind === 'shell') return '抽壳';
  if (feature.kind === 'transform') return '移动/旋转';
  if (feature.kind === 'linear-pattern') return '线性阵列';
  if (feature.kind === 'circular-pattern') return '圆周阵列';
  if (feature.kind === 'mirror') return '镜像';
  if (feature.kind === 'import-step') return feature.merge ? '导入 STEP 合并' : '导入 STEP 新实体';
  return feature.merge ? '导入 STL 合并' : '导入 STL 新实体';
}

export function cadDocumentSignature(document: CadDocument): string {
  return JSON.stringify(document);
}

export function describeCadFeature(feature: CadFeature): string {
  if (feature.kind === 'extrude') {
    if (feature.profile.kind === 'rectangle') {
      return `${round(feature.profile.widthMm, 1)} × ${round(feature.profile.heightMm, 1)} × ${round(feature.depthMm, 1)} mm`;
    }
    if (feature.profile.kind === 'circle') {
      return `Ø${round(feature.profile.radiusMm * 2, 1)} × ${round(feature.depthMm, 1)} mm`;
    }
    return `${feature.profile.points.length} 点轮廓 × ${round(feature.depthMm, 1)} mm`;
  }
  if (feature.kind === 'revolve') {
    return `${feature.profile.length} 点剖面 · ${round(feature.angleDeg, 0)}°`;
  }
  if (feature.kind === 'fillet') {
    return `R${round(feature.radiusMm, 1)} · ${feature.target === 'edge' ? '单条边' : feature.target}`;
  }
  if (feature.kind === 'chamfer') {
    return `C${round(feature.distanceMm, 1)} · ${feature.target === 'edge' ? '单条边' : feature.target}`;
  }
  if (feature.kind === 'shell') return `${round(feature.thicknessMm, 1)} mm · 开口 ${feature.openFace}`;
  if (feature.kind === 'transform') {
    return `T ${feature.translateMm.map((value) => round(value, 1)).join(' / ')} mm`;
  }
  if (feature.kind === 'linear-pattern') {
    return `${feature.count} 个 · ${feature.axis} ${round(feature.spacingMm, 1)} mm`;
  }
  if (feature.kind === 'circular-pattern') {
    return `${feature.count} 个 · ${feature.axis} ${round(feature.angleDeg, 0)}°`;
  }
  if (feature.kind === 'mirror') return `平面 ${feature.plane}`;
  return `${feature.fileName} · ${Math.round(feature.sourceBase64.length * 0.75 / 1024)} KB`;
}
