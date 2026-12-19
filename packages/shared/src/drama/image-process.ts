export type DramaImageOperation = 'remove-background' | 'erase-region' | 'layer-separation';
export type DramaImageDerivedRole = 'foreground' | 'background' | 'mask' | 'cleaned';

export interface DramaImageDerivedFile {
  id: string;
  role: DramaImageDerivedRole;
  label: string;
  file: string;
  mimeType: 'image/png';
}

export interface DramaImageDerivation {
  id: string;
  shotId?: string;
  sourceFile: string;
  sourceReferenceId?: string;
  operation: DramaImageOperation;
  provider: 'local-model';
  modelKey?: string;
  parameters: Record<string, unknown>;
  derivedFiles: DramaImageDerivedFile[];
  rightsConfirmedAt?: number;
  createdAt: number;
}

export interface DramaImageProcessModel {
  id: string;
  label: string;
  installed: boolean;
  note?: string;
  license: string;
}

export const DRAMA_IMAGE_OPERATION_LABEL: Record<DramaImageOperation, string> = {
  'remove-background': '去背景',
  'erase-region': '局部修复',
  'layer-separation': '图层分离',
};

export function normalizeDramaImageDerivation(input: unknown): DramaImageDerivation | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const raw = input as Partial<DramaImageDerivation>;
  const operation = raw.operation === 'erase-region' || raw.operation === 'layer-separation'
    ? raw.operation
    : raw.operation === 'remove-background'
      ? raw.operation
      : null;
  if (!operation || !raw.sourceFile) return undefined;
  const derivedFiles = Array.isArray(raw.derivedFiles)
    ? raw.derivedFiles
      .filter((item) => item && item.file && item.role)
      .map((item) => ({
        id: String(item.id || `img-file-${Date.now()}`),
        role: item.role,
        label: String(item.label || item.role),
        file: String(item.file),
        mimeType: 'image/png' as const,
      }))
    : [];
  if (!derivedFiles.length) return undefined;
  return {
    id: String(raw.id || `imgd-${Date.now()}`),
    ...(raw.shotId ? { shotId: String(raw.shotId) } : {}),
    sourceFile: String(raw.sourceFile),
    ...(raw.sourceReferenceId ? { sourceReferenceId: String(raw.sourceReferenceId) } : {}),
    operation,
    provider: 'local-model',
    ...(raw.modelKey ? { modelKey: String(raw.modelKey) } : {}),
    parameters: raw.parameters && typeof raw.parameters === 'object' && !Array.isArray(raw.parameters)
      ? raw.parameters as Record<string, unknown>
      : {},
    derivedFiles,
    ...(Number(raw.rightsConfirmedAt) > 0 ? { rightsConfirmedAt: Number(raw.rightsConfirmedAt) } : {}),
    createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : Date.now(),
  };
}
