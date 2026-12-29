export interface ModelingProjectDocumentSummary {
  name: string;
  partCount: number;
  sketchCount: number;
  assemblyCount: number;
  drawingCount: number;
  configurationCount: number;
  featureCount: number;
  bytes: number;
}

export interface ModelingProjectDocumentDiff {
  hasChanges: boolean;
  changedSections: string[];
  featureIdsAdded: string[];
  featureIdsRemoved: string[];
  featureIdsModified: string[];
  before: ModelingProjectDocumentSummary;
  after: ModelingProjectDocumentSummary;
  summary: string[];
}

type RecordLike = Record<string, unknown>;

function asRecord(value: unknown): RecordLike {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordLike
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function featureList(document: RecordLike): RecordLike[] {
  return asArray(document.parts)
    .flatMap((part) => {
      const cad = asRecord(asRecord(part).cad);
      return asArray(cad.features);
    })
    .map(asRecord);
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

export function summarizeModelingProjectDocument(raw: unknown): ModelingProjectDocumentSummary {
  const document = asRecord(raw);
  const parts = asArray(document.parts);
  return {
    name: typeof document.name === 'string' ? document.name : '',
    partCount: parts.length,
    sketchCount: asArray(document.sketches).length,
    assemblyCount: asArray(document.assemblies).length,
    drawingCount: asArray(document.drawings).length,
    configurationCount: asArray(document.configurations).length,
    featureCount: featureList(document).length,
    bytes: Buffer.byteLength(stableJson(document), 'utf8'),
  };
}

export function diffModelingProjectDocuments(
  beforeRaw: unknown,
  afterRaw: unknown,
): ModelingProjectDocumentDiff {
  const before = asRecord(beforeRaw);
  const after = asRecord(afterRaw);
  const sections = [
    'name',
    'activeConfigurationId',
    'configurations',
    'sketches',
    'parts',
    'assemblies',
    'drawings',
    'freeModel',
  ];
  const changedSections = sections.filter((section) => (
    stableJson(before[section]) !== stableJson(after[section])
  ));
  const beforeFeatures = new Map(featureList(before).map((feature) => [String(feature.id || ''), feature]));
  const afterFeatures = new Map(featureList(after).map((feature) => [String(feature.id || ''), feature]));
  const featureIdsAdded = [...afterFeatures.keys()].filter((id) => id && !beforeFeatures.has(id));
  const featureIdsRemoved = [...beforeFeatures.keys()].filter((id) => id && !afterFeatures.has(id));
  const featureIdsModified = [...beforeFeatures.keys()].filter((id) => {
    const next = afterFeatures.get(id);
    return !!id && !!next && stableJson(beforeFeatures.get(id)) !== stableJson(next);
  });
  const beforeSummary = summarizeModelingProjectDocument(before);
  const afterSummary = summarizeModelingProjectDocument(after);
  const summary = [
    `零件 ${beforeSummary.partCount} → ${afterSummary.partCount}`,
    `草图 ${beforeSummary.sketchCount} → ${afterSummary.sketchCount}`,
    `特征 ${beforeSummary.featureCount} → ${afterSummary.featureCount}`,
    `配置 ${beforeSummary.configurationCount} → ${afterSummary.configurationCount}`,
    `装配 ${beforeSummary.assemblyCount} → ${afterSummary.assemblyCount}`,
    `工程图 ${beforeSummary.drawingCount} → ${afterSummary.drawingCount}`,
  ];
  if (featureIdsAdded.length) summary.push(`新增特征 ${featureIdsAdded.join(', ')}`);
  if (featureIdsRemoved.length) summary.push(`移除特征 ${featureIdsRemoved.join(', ')}`);
  if (featureIdsModified.length) summary.push(`修改特征 ${featureIdsModified.join(', ')}`);
  return {
    hasChanges: changedSections.length > 0,
    changedSections,
    featureIdsAdded,
    featureIdsRemoved,
    featureIdsModified,
    before: beforeSummary,
    after: afterSummary,
    summary,
  };
}
