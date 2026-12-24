const KEY = 'recordingRecoveryJson';

export interface NoteRecordingRecovery {
  version: 1;
  startedAt: number;
  updatedAt: number;
  segments: number;
}

export function parseNoteRecordingRecovery(
  data: Record<string, unknown> | null | undefined,
): NoteRecordingRecovery | null {
  const raw = data?.[KEY];
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<NoteRecordingRecovery>;
    if (parsed.version !== 1 || !Number.isFinite(Number(parsed.startedAt))) return null;
    return {
      version: 1,
      startedAt: Number(parsed.startedAt),
      updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Number(parsed.updatedAt) : Number(parsed.startedAt),
      segments: Math.max(0, Math.floor(Number(parsed.segments) || 0)),
    };
  } catch {
    return null;
  }
}

export function withNoteRecordingRecovery(
  data: Record<string, unknown> | null | undefined,
  recovery: NoteRecordingRecovery,
): Record<string, string | number | boolean | string[] | null> {
  return {
    ...(data || {}),
    [KEY]: JSON.stringify(recovery),
  } as Record<string, string | number | boolean | string[] | null>;
}

export function withoutNoteRecordingRecovery(
  data: Record<string, unknown> | null | undefined,
): Record<string, string | number | boolean | string[] | null> {
  const next = { ...(data || {}) };
  delete next[KEY];
  return next as Record<string, string | number | boolean | string[] | null>;
}
