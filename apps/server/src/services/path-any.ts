import path from 'node:path';

const WINDOWS_DRIVE_ABS = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_ABS = /^\\\\[^\\]+\\/;

export function isWindowsAbsolutePath(p: string): boolean {
  return WINDOWS_DRIVE_ABS.test(p) || WINDOWS_UNC_ABS.test(p);
}

export function isAnyAbsolutePath(p: string): boolean {
  return isWindowsAbsolutePath(p) || p.startsWith('/');
}

export function isWindowsPathLike(p: string): boolean {
  return WINDOWS_DRIVE_ABS.test(p) || WINDOWS_UNC_ABS.test(p) || (!p.startsWith('/') && p.includes('\\'));
}

function apiFor(p: string): typeof path.win32 | typeof path.posix {
  return isWindowsPathLike(p) ? path.win32 : path.posix;
}

export function resolveAnyPath(raw: string, base?: string): string {
  const input = String(raw || '');
  const fallback = String(base || '');
  if (isWindowsAbsolutePath(input)) return path.win32.normalize(input);
  if (input.startsWith('/')) return path.posix.normalize(input);
  if (!fallback) return input;
  const api = apiFor(fallback);
  return api.resolve(fallback, input || '.');
}

export function dirnameAnyPath(p: string): string {
  return apiFor(p).dirname(p);
}

export function basenameAnyPath(p: string): string {
  return apiFor(p).basename(p);
}

export function extnameAnyPath(p: string): string {
  return apiFor(p).extname(p);
}

export function joinAnyPath(base: string, ...parts: string[]): string {
  return apiFor(base).join(base, ...parts);
}

export function relativeAnyPath(from: string, to: string): string {
  return apiFor(from).relative(from, to);
}

export function normalizeAnyPath(p: string): string {
  return apiFor(p).normalize(p).replace(/[\\/]+$/, '');
}

export function isWithinAnyRoot(target: string, root: string): boolean {
  if (!target || !root) return false;
  const api = apiFor(root);
  const t = api.resolve(target);
  const r = api.resolve(root);
  const rel = api.relative(r, t);
  return rel === '' || (!!rel && !rel.startsWith('..') && !api.isAbsolute(rel));
}
