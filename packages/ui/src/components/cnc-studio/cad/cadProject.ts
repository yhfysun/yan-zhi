import {
  createDefaultCadDocument,
  normalizeCadDocument,
  parseCadDocument,
  type CadDocument,
  type CadFeature,
} from './cadDocument';
import {
  createCadAssembly,
  normalizeCadAssembly,
  type CadAssemblyDocument,
} from './cadAssembly';
import {
  createDefaultCadDrawingSheet,
  normalizeCadDrawingSheet,
  type CadDrawingSheet,
} from './cadDrawing';
import {
  createRectangleCadSketch,
  solveCadSketch,
  type CadSketchDocument,
} from './cadSketch';
import {
  createFreeModelDocument,
  normalizeFreeModelDocument,
  type FreeModelDocument,
} from '../../free-modeling/freeModelDocument';

export interface CadConfigurationOverride {
  featureId: string;
  path: string;
  value: number | boolean | string;
}

export interface CadConfiguration {
  id: string;
  name: string;
  description: string;
  suppressedFeatureIds: string[];
  overrides: CadConfigurationOverride[];
}

export interface CadProjectSketch {
  id: string;
  name: string;
  sketch: CadSketchDocument;
}

export interface CadProjectPart {
  id: string;
  name: string;
  material: string;
  cad: CadDocument;
}

export interface CadProjectAssembly {
  id: string;
  name: string;
  assembly: CadAssemblyDocument;
}

export interface CadProjectDrawing {
  id: string;
  name: string;
  partId: string;
  sheet: CadDrawingSheet;
}

export interface ModelingProject {
  format: 'yanzhi.modeling.project';
  version: 2;
  id: string;
  units: 'mm';
  name: string;
  activeConfigurationId: string;
  configurations: CadConfiguration[];
  sketches: CadProjectSketch[];
  parts: CadProjectPart[];
  assemblies: CadProjectAssembly[];
  drawings: CadProjectDrawing[];
  freeModel: FreeModelDocument;
  selectedPartId: string;
  selectedAssemblyId: string;
  selectedDrawingId: string;
  selectedSketchId: string;
  updatedAt: string;
}

export interface ProjectSummary {
  partCount: number;
  sketchCount: number;
  assemblyCount: number;
  drawingCount: number;
  configurationCount: number;
  featureCount: number;
}

const DEFAULT_CONFIGURATION_ID = 'default';
let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}_${Date.now().toString(36)}_${sequence.toString(36)}`;
}

function text(value: unknown, fallback: string, max = 80): string {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, max)
    : fallback;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultConfiguration(): CadConfiguration {
  return {
    id: DEFAULT_CONFIGURATION_ID,
    name: '默认配置',
    description: '所有特征按零件文档原始参数计算',
    suppressedFeatureIds: [],
    overrides: [],
  };
}

function normalizeOverride(raw: unknown): CadConfigurationOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  const featureId = text(source.featureId, '');
  const path = text(source.path, '');
  if (!featureId || !path) return null;
  const value = source.value;
  if (typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'string') {
    return null;
  }
  return {
    featureId,
    path: path.slice(0, 120),
    value: typeof value === 'number' && !Number.isFinite(value) ? 0 : value,
  };
}

function normalizeConfiguration(raw: unknown, index: number): CadConfiguration {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const id = text(source.id, index === 0 ? DEFAULT_CONFIGURATION_ID : `config_${index + 1}`, 100);
  return {
    id,
    name: text(source.name, index === 0 ? '默认配置' : `配置 ${index + 1}`),
    description: text(source.description, '', 240),
    suppressedFeatureIds: Array.isArray(source.suppressedFeatureIds)
      ? [...new Set(source.suppressedFeatureIds.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map((item) => item.trim()))].slice(0, 120)
      : [],
    overrides: Array.isArray(source.overrides)
      ? source.overrides.map(normalizeOverride).filter((item): item is CadConfigurationOverride => !!item).slice(0, 240)
      : [],
  };
}

function normalizeSketchEntry(raw: unknown, index: number): CadProjectSketch {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const sketchSource = source.sketch && typeof source.sketch === 'object'
    ? source.sketch as Record<string, unknown>
    : source;
  const fallback = createRectangleCadSketch();
  const sketch: CadSketchDocument = {
    format: 'yanzhi.cad-sketch',
    version: 1,
    plane: sketchSource.plane === 'XZ' || sketchSource.plane === 'YZ' ? sketchSource.plane : 'XY',
    points: Array.isArray(sketchSource.points)
      ? sketchSource.points.slice(0, 512).map((point, pointIndex) => {
          const row = point && typeof point === 'object' ? point as Record<string, unknown> : {};
          return {
            id: text(row.id, `p${pointIndex + 1}`, 80),
            xMm: Number.isFinite(Number(row.xMm)) ? Number(row.xMm) : 0,
            yMm: Number.isFinite(Number(row.yMm)) ? Number(row.yMm) : 0,
          };
        })
      : fallback.points,
    entities: Array.isArray(sketchSource.entities)
      ? sketchSource.entities
          .filter((entity): entity is Record<string, unknown> => !!entity && typeof entity === 'object')
          .slice(0, 512)
          .map((entity, entityIndex) => {
            if (entity.kind === 'circle') {
              return {
                id: text(entity.id, `c${entityIndex + 1}`, 80),
                kind: 'circle' as const,
                centerPointId: text(entity.centerPointId, 'p1', 80),
                radiusMm: Math.max(0.01, Number.isFinite(Number(entity.radiusMm)) ? Number(entity.radiusMm) : 10),
              };
            }
            return {
              id: text(entity.id, `l${entityIndex + 1}`, 80),
              kind: 'line' as const,
              startPointId: text(entity.startPointId, 'p1', 80),
              endPointId: text(entity.endPointId, 'p2', 80),
            };
          })
      : fallback.entities,
    constraints: Array.isArray(sketchSource.constraints)
      ? sketchSource.constraints
          .filter((constraint): constraint is Record<string, unknown> => !!constraint && typeof constraint === 'object')
          .slice(0, 512)
          .map((constraint, constraintIndex) => ({
            ...constraint,
            id: text(constraint.id, `constraint_${constraintIndex + 1}`, 80),
          })) as CadSketchDocument['constraints']
      : fallback.constraints,
  };
  return {
    id: text(source.id, `sketch_${index + 1}`, 100),
    name: text(source.name, `草图 ${index + 1}`),
    sketch,
  };
}

function normalizePart(raw: unknown, index: number): CadProjectPart {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const cad = parseCadDocument(source.cad)
    || parseCadDocument(raw)
    || createDefaultCadDocument();
  return {
    id: text(source.id, `part_${index + 1}`, 100),
    name: text(source.name, index === 0 ? '主体零件' : `零件 ${index + 1}`),
    material: text(source.material, 'PLA'),
    cad,
  };
}

function normalizeAssemblyEntry(raw: unknown, index: number, fallbackPartId: string): CadProjectAssembly {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const assembly = normalizeCadAssembly(source.assembly || source);
  if (!assembly.components.length && fallbackPartId) {
    assembly.components.push({
      id: 'component_1',
      name: '主体零件',
      partId: fallbackPartId,
      fixed: true,
      transform: { translateMm: [0, 0, 0], rotateDeg: [0, 0, 0] },
    });
  }
  return {
    id: text(source.id, `assembly_${index + 1}`, 100),
    name: text(source.name, assembly.name || `装配体 ${index + 1}`),
    assembly,
  };
}

function normalizeDrawingEntry(raw: unknown, index: number, partId: string): CadProjectDrawing {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const sheet = normalizeCadDrawingSheet(source.sheet || source);
  const normalizedSheet = sheet.views.length
    ? sheet
    : createDefaultCadDrawingSheet(partId, text(source.name, '工程图 A4'));
  return {
    id: text(source.id, `drawing_${index + 1}`, 100),
    name: text(source.name, normalizedSheet.name),
    partId: text(source.partId, partId, 100),
    sheet: normalizedSheet,
  };
}

export function createDefaultModelingProject(name = '未命名工程'): ModelingProject {
  const partId = 'part_main';
  const part: CadProjectPart = {
    id: partId,
    name: '主体零件',
    material: 'PLA',
    cad: createDefaultCadDocument(),
  };
  const sketch = createRectangleCadSketch();
  return {
    format: 'yanzhi.modeling.project',
    version: 2,
    id: nextId('project'),
    units: 'mm',
    name,
    activeConfigurationId: DEFAULT_CONFIGURATION_ID,
    configurations: [defaultConfiguration()],
    sketches: [{
      id: 'sketch_main',
      name: '矩形草图',
      sketch,
    }],
    parts: [part],
    assemblies: [{
      id: 'assembly_main',
      name: '装配体',
      assembly: createCadAssembly({
        name: '装配体',
        components: [{
          id: 'component_main',
          name: part.name,
          partId,
          fixed: true,
          transform: { translateMm: [0, 0, 0], rotateDeg: [0, 0, 0] },
        }],
      }),
    }],
    drawings: [{
      id: 'drawing_main',
      name: '工程图 A4',
      partId,
      sheet: createDefaultCadDrawingSheet(partId, '工程图 A4'),
    }],
    freeModel: createFreeModelDocument('character'),
    selectedPartId: partId,
    selectedAssemblyId: 'assembly_main',
    selectedDrawingId: 'drawing_main',
    selectedSketchId: 'sketch_main',
    updatedAt: new Date().toISOString(),
  };
}

function ensureUniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id || 'item';
    let suffix = 2;
    while (seen.has(id)) {
      id = `${item.id}_${suffix}`;
      suffix += 1;
    }
    seen.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

export function normalizeModelingProject(raw: unknown): ModelingProject | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (source.format === 'yanzhi.cnc-studio.cad') {
    const cad = parseCadDocument(source) || normalizeCadDocument(source);
    const project = createDefaultModelingProject('工程零件');
    project.parts[0].cad = cad;
    return project;
  }
  if (source.format === 'yanzhi.modeling-studio.project' && Number(source.version) === 1) {
    const project = createDefaultModelingProject(text(source.title, '建模项目'));
    const cad = parseCadDocument(source.cad);
    if (cad) project.parts[0].cad = cad;
    const freeModel = normalizeFreeModelDocument(source.freeModel);
    if (freeModel) project.freeModel = freeModel;
    return normalizeModelingProject(project);
  }
  if (source.format !== 'yanzhi.modeling.project' || Number(source.version) !== 2) return null;
  const configurations = ensureUniqueIds(
    (Array.isArray(source.configurations) ? source.configurations : [])
      .slice(0, 64)
      .map(normalizeConfiguration),
  );
  if (!configurations.length) configurations.push(defaultConfiguration());
  const parts = ensureUniqueIds(
    (Array.isArray(source.parts) ? source.parts : [])
      .slice(0, 128)
      .map(normalizePart),
  );
  if (!parts.length) parts.push(normalizePart({}, 0));
  const sketches = ensureUniqueIds(
    (Array.isArray(source.sketches) ? source.sketches : [])
      .slice(0, 256)
      .map(normalizeSketchEntry),
  );
  const assemblies = ensureUniqueIds(
    (Array.isArray(source.assemblies) ? source.assemblies : [])
      .slice(0, 64)
      .map((item, index) => normalizeAssemblyEntry(item, index, parts[0].id)),
  );
  if (!assemblies.length) {
    assemblies.push(normalizeAssemblyEntry({}, 0, parts[0].id));
  }
  const drawings = ensureUniqueIds(
    (Array.isArray(source.drawings) ? source.drawings : [])
      .slice(0, 64)
      .map((item, index) => normalizeDrawingEntry(item, index, parts[0].id)),
  );
  if (!drawings.length) {
    drawings.push(normalizeDrawingEntry({}, 0, parts[0].id));
  }
  const activeConfigurationId = configurations.some((item) => item.id === source.activeConfigurationId)
    ? String(source.activeConfigurationId)
    : configurations[0].id;
  const freeModel = normalizeFreeModelDocument(source.freeModel)
    || createFreeModelDocument('character');
  const selectedPartId = parts.some((item) => item.id === source.selectedPartId)
    ? String(source.selectedPartId)
    : parts[0].id;
  const selectedAssemblyId = assemblies.some((item) => item.id === source.selectedAssemblyId)
    ? String(source.selectedAssemblyId)
    : assemblies[0].id;
  const selectedDrawingId = drawings.some((item) => item.id === source.selectedDrawingId)
    ? String(source.selectedDrawingId)
    : drawings[0].id;
  const selectedSketchId = sketches.some((item) => item.id === source.selectedSketchId)
    ? String(source.selectedSketchId)
    : (sketches[0]?.id || '');
  return {
    format: 'yanzhi.modeling.project',
    version: 2,
    id: text(source.id, 'project_main', 120),
    units: 'mm',
    name: text(source.name, '未命名工程'),
    activeConfigurationId,
    configurations,
    sketches,
    parts,
    assemblies,
    drawings,
    freeModel,
    selectedPartId,
    selectedAssemblyId,
    selectedDrawingId,
    selectedSketchId,
    updatedAt: text(source.updatedAt, new Date().toISOString(), 64),
  };
}

export function parseModelingProject(raw: unknown): ModelingProject | null {
  return normalizeModelingProject(raw);
}

export function activeConfiguration(project: ModelingProject): CadConfiguration {
  return project.configurations.find((item) => item.id === project.activeConfigurationId)
    || project.configurations[0]
    || defaultConfiguration();
}

export function selectedProjectPart(project: ModelingProject): CadProjectPart {
  return project.parts.find((item) => item.id === project.selectedPartId)
    || project.parts[0];
}

function pathSegments(path: string): string[] {
  return path.split('.').map((segment) => segment.trim()).filter(Boolean).slice(0, 12);
}

function setPathIfNumeric(target: unknown, path: string, value: number | boolean | string): void {
  const segments = pathSegments(path);
  if (!segments.length) return;
  let cursor: unknown = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (!cursor || typeof cursor !== 'object') return;
    cursor = (cursor as Record<string, unknown>)[segments[index]];
  }
  const key = segments.at(-1)!;
  if (!cursor || typeof cursor !== 'object') return;
  const record = cursor as Record<string, unknown>;
  const current = record[key];
  if (typeof current !== 'number' || typeof value !== 'number' || !Number.isFinite(value)) return;
  record[key] = value;
}

export function applyConfigurationToCadDocument(
  document: CadDocument,
  configuration: CadConfiguration | null | undefined,
): CadDocument {
  if (!configuration) return clone(document);
  const next = clone(document);
  const suppressed = new Set(configuration.suppressedFeatureIds);
  next.features = next.features.filter((feature) => !suppressed.has(feature.id));
  for (const override of configuration.overrides) {
    const feature = next.features.find((item) => item.id === override.featureId);
    if (!feature) continue;
    setPathIfNumeric(feature, override.path, override.value);
  }
  return next;
}

export function effectiveProjectPartDocument(
  project: ModelingProject,
  partId = project.selectedPartId,
): CadDocument {
  const part = project.parts.find((item) => item.id === partId) || selectedProjectPart(project);
  return applyConfigurationToCadDocument(part.cad, activeConfiguration(project));
}

export function addProjectConfiguration(
  project: ModelingProject,
  name: string,
): { project: ModelingProject; configuration: CadConfiguration } {
  const configuration: CadConfiguration = {
    id: nextId('config'),
    name: text(name, `配置 ${project.configurations.length + 1}`),
    description: '',
    suppressedFeatureIds: [],
    overrides: [],
  };
  return {
    configuration,
    project: {
      ...project,
      configurations: [...project.configurations, configuration],
      activeConfigurationId: configuration.id,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function updateProjectConfiguration(
  project: ModelingProject,
  configurationId: string,
  patch: Partial<Omit<CadConfiguration, 'id'>>,
): ModelingProject {
  return {
    ...project,
    configurations: project.configurations.map((configuration) => (
      configuration.id === configurationId
        ? {
            ...configuration,
            ...patch,
            name: patch.name !== undefined ? text(patch.name, configuration.name) : configuration.name,
            description: patch.description !== undefined
              ? text(patch.description, '', 240)
              : configuration.description,
          }
        : configuration
    )),
    updatedAt: new Date().toISOString(),
  };
}

function numericEntries(value: unknown, prefix = ''): Map<string, number> {
  const result = new Map<string, number>();
  if (!value || typeof value !== 'object') return result;
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value);
  for (const [key, child] of entries) {
    if (key === 'id' || key === 'name' || key === 'kind' || key.startsWith('source')) continue;
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'number' && Number.isFinite(child)) {
      result.set(nextPrefix, child);
    } else if (child && typeof child === 'object') {
      for (const [childPath, childValue] of numericEntries(child, nextPrefix)) {
        result.set(childPath, childValue);
      }
    }
  }
  return result;
}

export function diffCadFeatureNumericOverrides(
  before: CadDocument,
  after: CadDocument,
): CadConfigurationOverride[] {
  const afterById = new Map(after.features.map((feature) => [feature.id, feature]));
  const overrides: CadConfigurationOverride[] = [];
  for (const feature of before.features) {
    const next = afterById.get(feature.id);
    if (!next || next.kind !== feature.kind) continue;
    const beforeValues = numericEntries(feature);
    const afterValues = numericEntries(next);
    for (const [path, value] of afterValues) {
      const previous = beforeValues.get(path);
      if (previous === undefined || Math.abs(previous - value) < 1e-9) continue;
      overrides.push({ featureId: feature.id, path, value });
    }
  }
  return overrides;
}

export function projectSummary(project: ModelingProject): ProjectSummary {
  return {
    partCount: project.parts.length,
    sketchCount: project.sketches.length,
    assemblyCount: project.assemblies.length,
    drawingCount: project.drawings.length,
    configurationCount: project.configurations.length,
    featureCount: project.parts.reduce((sum, part) => sum + part.cad.features.length, 0),
  };
}

export function solveProjectSketch(
  project: ModelingProject,
  sketchId = project.selectedSketchId,
): ModelingProject {
  const entry = project.sketches.find((item) => item.id === sketchId);
  if (!entry) return project;
  const solved = solveCadSketch(entry.sketch);
  return {
    ...project,
    sketches: project.sketches.map((item) => (
      item.id === sketchId ? { ...item, sketch: solved.document } : item
    )),
    updatedAt: new Date().toISOString(),
  };
}

export function projectVersionSignature(project: ModelingProject): string {
  return JSON.stringify({
    id: project.id,
    name: project.name,
    activeConfigurationId: project.activeConfigurationId,
    configurations: project.configurations,
    sketches: project.sketches,
    parts: project.parts,
    assemblies: project.assemblies,
    drawings: project.drawings,
    freeModel: project.freeModel,
  });
}

export function projectLegacyCadDocument(project: ModelingProject): CadDocument {
  return clone(effectiveProjectPartDocument(project));
}

export function projectFeatureById(
  document: CadDocument,
  featureId: string,
): CadFeature | null {
  return document.features.find((feature) => feature.id === featureId) || null;
}
