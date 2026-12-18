import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeDramaProject,
  type DramaProject,
  type DramaShot,
  type DramaOutput,
} from '@yan-zhi/shared';
import { db, resolveArtifactDirFor } from '../host-bridge.js';
import { currentDeviceExecution } from './device-execution.js';
import { getExecutionProfile, isHostedNetworkProfile } from '../execution-profile.js';
import { currentRequestExecutionProfile } from './request-provenance.js';
import { joinAnyPath } from './path-any.js';

const DRAMA_FILE_MAX_BYTES = 12 * 1024 * 1024;

function safeUserId(userId: string | null | undefined): string {
  const raw = String(userId || 'guest').trim() || 'guest';
  return raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 96);
}

export function dramaProjectsPath(userId?: string | null): { dir: string; file: string } {
  const root = resolveArtifactDirFor({ category: 'intermediate' }).dir;
  const dir = joinAnyPath(root, 'drama-projects');
  return { dir, file: joinAnyPath(dir, `${safeUserId(userId)}.json`) };
}

function useControlPlaneStore(): boolean {
  return !!currentDeviceExecution()?.capabilities.filesystem
    || isHostedNetworkProfile(currentRequestExecutionProfile() || getExecutionProfile());
}

function dbKey(userId?: string | null): string {
  return `drama_projects:${safeUserId(userId)}`;
}

function listDramaProjectsFromDb(userId?: string | null): DramaProject[] {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(dbKey(userId)) as { value?: string } | undefined;
    if (!row?.value) return [];
    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeDramaProject(item))
      .filter((item): item is DramaProject => !!item)
      .slice(0, 100);
  } catch {
    return [];
  }
}

function saveDramaProjectsToDb(userId: string | null | undefined, projects: DramaProject[]): void {
  const body = JSON.stringify(projects);
  if (Buffer.byteLength(body, 'utf8') > DRAMA_FILE_MAX_BYTES) {
    throw new Error('剧集项目数据超过 12MB，请减少内嵌图片或拆分作品');
  }
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(dbKey(userId), body, Date.now());
}

export function listDramaProjects(userId?: string | null): DramaProject[] {
  if (useControlPlaneStore()) return listDramaProjectsFromDb(userId);
  const { file } = dramaProjectsPath(userId);
  if (!fs.existsSync(file)) return [];
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > DRAMA_FILE_MAX_BYTES) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeDramaProject(item))
      .filter((item): item is DramaProject => !!item)
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function saveDramaProjects(userId: string | null | undefined, projects: unknown[]): DramaProject[] {
  if (!Array.isArray(projects)) throw new Error('projects 必须是数组');
  const normalized: DramaProject[] = [];
  for (const raw of projects.slice(0, 100)) {
    const project = normalizeDramaProject(raw as Partial<DramaProject>);
    if (project) normalized.push(project);
  }
  if (useControlPlaneStore()) {
    saveDramaProjectsToDb(userId, normalized);
    return normalized;
  }
  const { dir, file } = dramaProjectsPath(userId);
  fs.mkdirSync(dir, { recursive: true });
  const body = JSON.stringify(normalized, null, 2);
  if (Buffer.byteLength(body, 'utf8') > DRAMA_FILE_MAX_BYTES) {
    throw new Error('剧集项目数据超过 12MB，请减少内嵌图片或拆分作品');
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, file);
  return normalized;
}

export function getDramaProject(userId: string | null | undefined, projectId: string): DramaProject | null {
  return listDramaProjects(userId).find((project) => project.id === projectId) || null;
}

export function upsertDramaProject(userId: string | null | undefined, project: unknown): DramaProject {
  const normalized = normalizeDramaProject(project as Partial<DramaProject>);
  if (!normalized) throw new Error('剧集项目结构非法');
  const current = listDramaProjects(userId);
  const next = current.filter((item) => item.id !== normalized.id);
  next.unshift(normalized);
  saveDramaProjects(userId, next);
  return normalized;
}

export function patchDramaShot(
  userId: string | null | undefined,
  projectId: string,
  shotId: string,
  patch: Partial<DramaShot>,
): DramaProject {
  const project = getDramaProject(userId, projectId);
  if (!project) throw new Error(`剧集项目不存在: ${projectId}`);
  let found = false;
  for (const episode of project.episodes) {
    const shot = episode.shots.find((item) => item.id === shotId);
    if (!shot) continue;
    Object.assign(shot, patch);
    found = true;
    break;
  }
  if (!found) throw new Error(`镜头不存在: ${shotId}`);
  project.updatedAt = Date.now();
  return upsertDramaProject(userId, project);
}

export function recordDramaOutput(
  userId: string | null | undefined,
  input: {
    projectId: string;
    shotId?: string;
    episodeId?: string;
    clipProjectId?: string;
    output: DramaOutput;
  },
): DramaProject {
  const project = getDramaProject(userId, input.projectId);
  if (!project) throw new Error(`剧集项目不存在: ${input.projectId}`);
  const output = {
    ...input.output,
    id: String(input.output.id || `out-${Date.now()}`),
    file: String(input.output.file || ''),
    createdAt: Number(input.output.createdAt) || Date.now(),
  };
  if (!output.file) throw new Error('output.file 必填');
  if (input.shotId) {
    const shot = project.episodes.flatMap((episode) => episode.shots).find((item) => item.id === input.shotId);
    if (!shot) throw new Error(`镜头不存在: ${input.shotId}`);
    shot.outputs = [...(shot.outputs || []), output];
    if (output.kind === 'video' || output.kind === 'image' || output.kind === 'audio') {
      shot.status = 'review';
    }
  } else {
    const episode = input.episodeId
      ? project.episodes.find((item) => item.id === input.episodeId)
      : project.episodes.find((item) => item.id === project.selectedEpisodeId);
    if (!episode) throw new Error(`剧集不存在: ${input.episodeId || project.selectedEpisodeId}`);
    episode.outputs = [...(episode.outputs || []), output];
    if (output.kind === 'final') {
      episode.status = 'review';
      if (input.clipProjectId) episode.clipProjectId = input.clipProjectId;
    }
  }
  if (project.productionHandoff) {
    project.productionHandoff = {
      ...project.productionHandoff,
      status: output.kind === 'final' ? 'completed' : 'producing',
      updatedAt: Date.now(),
    };
  }
  project.updatedAt = Date.now();
  return upsertDramaProject(userId, project);
}

export function linkDramaEpisodeClip(
  userId: string | null | undefined,
  projectId: string,
  episodeId: string,
  clipProjectId: string,
): DramaProject {
  const project = getDramaProject(userId, projectId);
  if (!project) throw new Error(`剧集项目不存在: ${projectId}`);
  const episode = project.episodes.find((item) => item.id === episodeId);
  if (!episode) throw new Error(`剧集不存在: ${episodeId}`);
  if (!clipProjectId.trim()) throw new Error('clipProjectId 必填');
  episode.clipProjectId = clipProjectId.trim();
  project.updatedAt = Date.now();
  return upsertDramaProject(userId, project);
}
