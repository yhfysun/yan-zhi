// 空间（文件夹）store —— 组织会话与目录绑定
//
// 父子层级（2026-10-17「父任务目录」）：子目录 = 子空间（parentId 指向父空间）。
//   层级只允许两级；收编（磁盘子文件夹 → 子空间）由服务端 sync-subdirs 负责。
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { getPlatformAdapter } from '@yan-zhi/core';
import { uid, type RemoteWorkspaceConfig, type RemoteWorkspaceDraft, type Space } from '@yan-zhi/shared';
import { api } from '../api/client';
import { useAuthStore } from './auth';

const LS_KEY = 'yz_current_space_id';
type RemoteWorkspacePayload = RemoteWorkspaceConfig | RemoteWorkspaceDraft;

function rowToSpace(r: any): Space {
  return {
    id: r.id,
    name: r.name,
    dirPath: r.dir_path ?? r.dirPath,
    remoteWorkspace: normalizeRemoteWorkspace(r.remoteWorkspace ?? r.remote_json),
    description: r.description,
    taskType: r.task_type ?? r.taskType ?? undefined,
    taskConfigJson: r.task_config_json ?? r.taskConfigJson ?? undefined,
    parentId: r.parent_id ?? r.parentId ?? undefined,
    // 多模式归属 / 多目录（2026-12-13）：server 已解析成数组；本地库行是 JSON 列，这里兜底解析。
    modes: normalizeArr(r.modes ?? r.modes_json),
    dirs: normalizeArr(r.dirs ?? r.dirs_json),
    sortOrder: r.sort_order ?? r.sortOrder ?? 0,
    createdAt: r.created_at ?? r.createdAt,
    updatedAt: r.updated_at ?? r.updatedAt,
  };
}

function normalizeRemoteWorkspace(value: unknown): RemoteWorkspaceConfig | undefined {
  let raw = value;
  if (typeof raw === 'string' && raw.trim()) {
    try { raw = JSON.parse(raw); } catch { return undefined; }
  }
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.connectionId !== 'string'
    || typeof item.rootPath !== 'string'
    || item.protocol !== 'ssh'
    || (item.platform !== 'linux' && item.platform !== 'windows' && item.platform !== 'macos')
  ) return undefined;
  return {
    connectionId: item.connectionId,
    rootPath: item.rootPath,
    protocol: 'ssh',
    platform: item.platform,
  };
}

/** 接受数组或 JSON 字符串，统一成去重去空的字符串数组；坏值 → []。 */
function normalizeArr(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && !!x.trim());
  if (typeof v === 'string' && v.trim()) {
    try { const p = JSON.parse(v); if (Array.isArray(p)) return p.filter((x): x is string => typeof x === 'string' && !!x.trim()); } catch { /* ignore */ }
  }
  return [];
}

export const useSpaceStore = defineStore('space', () => {
  const spaces = ref<Space[]>([]);
  const loading = ref(false);
  /** 当前选中的空间 ID：null 表示"全部"，undefined 表示未归类，具体 ID 表示某空间 */
  const currentSpaceId = ref<string | null>(loadCurrentSpaceId());

  function loadCurrentSpaceId(): string | null {
    try {
      const v = localStorage.getItem(LS_KEY);
      return v === null ? null : v;
    } catch {
      return null;
    }
  }

  function persistCurrentSpaceId() {
    try {
      if (currentSpaceId.value === null) localStorage.removeItem(LS_KEY);
      else localStorage.setItem(LS_KEY, currentSpaceId.value);
    } catch {}
  }

  const isServerMode = () => useAuthStore().useServerApi;

  const currentSpace = computed(() => spaces.value.find((s) => s.id === currentSpaceId.value) || null);

  /** 顶层空间（未挂父的）—— 侧栏第一层 */
  const rootSpaces = computed(() => spaces.value.filter((s) => !s.parentId));
  /** 某父任务目录下的子空间（子目录），按名称排序 */
  function childSpacesOf(parentId: string): Space[] {
    return spaces.value
      .filter((s) => s.parentId === parentId)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name));
  }

  async function loadSpaces() {
    loading.value = true;
    try {
      if (isServerMode()) {
        const r = await api.get<any[]>('/spaces');
        if ('data' in r) {
          spaces.value = (r.data as any[]).map(rowToSpace);
        }
      } else {
        const adapter = getPlatformAdapter();
        const rows = await adapter.db.query<any>('SELECT * FROM space ORDER BY sort_order ASC, updated_at DESC');
        spaces.value = rows.map(rowToSpace);
      }
    } finally {
      loading.value = false;
    }
  }

  async function createSpace(data: { name: string; dirPath?: string; remoteWorkspace?: RemoteWorkspacePayload | null; description?: string; parentId?: string; modes?: string[]; dirs?: string[] }): Promise<string> {
    if (!isServerMode() && data.remoteWorkspace) {
      throw new Error('远程任务目录需要连接本机服务端的 SSH 连接管理');
    }
    if (isServerMode()) {
      const r = await api.post<any>('/spaces', {
        name: data.name, dirPath: data.dirPath, description: data.description, parentId: data.parentId,
        modes: data.modes, dirs: data.dirs, remoteWorkspace: data.remoteWorkspace || undefined,
      });
      if ('data' in r) {
        const space = rowToSpace(r.data);
        spaces.value.unshift(space);
        return space.id;
      }
      throw new Error('创建空间失败');
    }
    const adapter = getPlatformAdapter();
    const id = uid('sp_');
    const now = Date.now();
    const remote = data.remoteWorkspace || null;
    await adapter.db.exec(
      'INSERT INTO space (id, name, dir_path, remote_json, description, parent_id, sort_order, modes_json, dirs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, data.name, remote ? null : (data.dirPath || null), remote ? JSON.stringify(remote) : null, data.description || null, data.parentId || null, 0,
        JSON.stringify(data.modes && data.modes.length ? data.modes : ['office']),
        !remote && data.dirs && data.dirs.length ? JSON.stringify(data.dirs) : null,
        now, now],
    );
    await loadSpaces();
    return id;
  }

  /** 按 dirPath 查找空间，找不到则创建；在另一模式显式打开同一目录时把它加入该模式可见列表。 */
  async function findOrCreateByDirPath(dirPath: string, mode = 'office'): Promise<string> {
    const norm = dirPath.replace(/[\\/]+$/, '');
    const targetMode = String(mode || '').trim() || 'office';
    const existing = spaces.value.find((s) => s.dirPath && s.dirPath.replace(/[\\/]+$/, '') === norm);
    if (existing) {
      const currentModes = Array.isArray(existing.modes) && existing.modes.length ? existing.modes : ['office'];
      if (!currentModes.includes(targetMode)) {
        await updateSpace(existing.id, { modes: [...new Set([...currentModes, targetMode])] });
      }
      return existing.id;
    }
    const name = norm.split(/[\\/]/).filter(Boolean).pop() || '项目';
    return createSpace({ name, dirPath, modes: [targetMode] });
  }

  async function updateSpace(id: string, patch: { name?: string; dirPath?: string; remoteWorkspace?: RemoteWorkspacePayload | null; description?: string; sortOrder?: number; taskType?: string | null; taskConfigJson?: string | null; parentId?: string | null; modes?: string[]; dirs?: string[] }) {
    if (!isServerMode() && patch.remoteWorkspace) {
      throw new Error('远程任务目录需要连接本机服务端的 SSH 连接管理');
    }
    if (isServerMode()) {
      const body: any = {};
      if (patch.name !== undefined) body.name = patch.name;
      if (patch.dirPath !== undefined) body.dirPath = patch.dirPath;
      if (patch.remoteWorkspace !== undefined) body.remoteWorkspace = patch.remoteWorkspace;
      if (patch.description !== undefined) body.description = patch.description;
      if (patch.sortOrder !== undefined) body.sortOrder = patch.sortOrder;
      if (patch.taskType !== undefined) body.taskType = patch.taskType;
      if (patch.taskConfigJson !== undefined) body.taskConfigJson = patch.taskConfigJson;
      if (patch.parentId !== undefined) body.parentId = patch.parentId;
      if (patch.modes !== undefined) body.modes = patch.modes;
      if (patch.dirs !== undefined) body.dirs = patch.dirs;
      if (Object.keys(body).length === 0) return;
      await api.patch(`/spaces/${id}`, body);
    } else {
      const adapter = getPlatformAdapter();
      const sets: string[] = [];
      const params: unknown[] = [];
      if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
      if (patch.dirPath !== undefined && !patch.remoteWorkspace) { sets.push('dir_path = ?'); params.push(patch.dirPath || null); }
      if (patch.remoteWorkspace !== undefined) {
        sets.push('remote_json = ?');
        params.push(patch.remoteWorkspace ? JSON.stringify(patch.remoteWorkspace) : null);
        if (patch.remoteWorkspace) {
          sets.push('dir_path = ?'); params.push(null);
          sets.push('dirs_json = ?'); params.push(null);
        }
      }
      if (patch.description !== undefined) { sets.push('description = ?'); params.push(patch.description || null); }
      if (patch.sortOrder !== undefined) { sets.push('sort_order = ?'); params.push(patch.sortOrder); }
      if (patch.parentId !== undefined) { sets.push('parent_id = ?'); params.push(patch.parentId || null); }
      if (patch.modes !== undefined) { sets.push('modes_json = ?'); params.push(JSON.stringify(patch.modes && patch.modes.length ? patch.modes : ['office'])); }
      if (patch.dirs !== undefined) { sets.push('dirs_json = ?'); params.push(patch.dirs && patch.dirs.length ? JSON.stringify(patch.dirs) : null); }
      if (sets.length === 0) return;
      sets.push('updated_at = ?'); params.push(Date.now());
      params.push(id);
      await adapter.db.exec(`UPDATE space SET ${sets.join(', ')} WHERE id = ?`, params);
    }
    await loadSpaces();
  }

  // ── 资源目录（「目录即任务」的目录级资源；跨会话共享）──

  /** 资源目录概览：各段（00-source 等）的项数与文件名 */
  async function loadSpaceResources(spaceId: string): Promise<Array<{ dir: string; label: string; count: number; names: string[] }>> {
    const r = await api.get<any[]>(`/spaces/${spaceId}/resources`);
    if ('error' in r) return [];
    return (r.data as any[]) || [];
  }

  /** 列举某段资源目录下的文件（一层） */
  async function listResourceDir(spaceId: string, dir: string): Promise<Array<{ name: string; path: string; size: number; mtime: number; isDir: boolean }>> {
    const r = await api.get<any[]>(`/spaces/${spaceId}/resources/${encodeURIComponent(dir)}`);
    if ('error' in r) return [];
    return (r.data as any[]) || [];
  }

  /** 删除空间：仅删 space 记录，其下会话 space_id 置空归"未归类"；子空间上提为顶层 */
  async function deleteSpace(id: string) {
    if (isServerMode()) {
      await api.delete(`/spaces/${id}`);
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec('UPDATE conversation SET space_id = NULL WHERE space_id = ?', [id]);
      // 删父不毁子：子空间上提为顶层（与服务端 promoteChildSpaces 同语义）
      await adapter.db.exec('UPDATE space SET parent_id = NULL WHERE parent_id = ?', [id]);
      await adapter.db.exec('DELETE FROM space WHERE id = ?', [id]);
    }
    if (currentSpaceId.value === id) {
      currentSpaceId.value = null;
      persistCurrentSpaceId();
    }
    await loadSpaces();
  }

  // ── 父任务目录的子目录同步（2026-10-17）──

  /**
   * 把父任务目录 dir_path 下的磁盘子文件夹同步成子空间（服务端扫盘，幂等）。
   * 已有的平铺空间（dirPath 命中）被自动收编，绝不重复建 —— 用户拍板的「自动合并」。
   * 返回 { adopted, created } 供 toast 汇报。
   */
  async function syncSubdirs(spaceId: string): Promise<{ adopted: string[]; created: string[] }> {
    const r = await api.post<any>(`/spaces/${spaceId}/sync-subdirs`);
    if ('error' in r && r.error) throw new Error(String((r as any).error));
    await loadSpaces();
    const d = (r as any).data || {};
    return { adopted: d.adopted || [], created: d.created || [] };
  }

  function selectSpace(id: string | null) {
    currentSpaceId.value = id;
    persistCurrentSpaceId();
  }

  // ── 空间记忆文件（MEMORY.md，跨会话、该空间下所有智能体共享）──
  // 与 memory 表无关：挂在 space 维度上，落盘路径由后端决定（绑定目录 → <dirPath>/MEMORY.md）。

  /** 读取空间记忆文件。文件不存在时 exists=false、content='' */
  async function readSpaceMemory(spaceId: string): Promise<{ content: string; path: string; exists: boolean }> {
    const r = await api.get<any>(`/spaces/${spaceId}/memory`);
    if ('error' in r) throw new Error((r as any).error);
    const d = (r as any).data || {};
    return { content: d.content || '', path: d.path || '', exists: !!d.exists };
  }

  /** 整体保存空间记忆文件（覆盖） */
  async function writeSpaceMemory(spaceId: string, content: string): Promise<{ path: string; size: number }> {
    const r = await api.put<any>(`/spaces/${spaceId}/memory`, { content });
    if ('error' in r) throw new Error((r as any).error);
    const d = (r as any).data || {};
    return { path: d.path || '', size: Number(d.size) || 0 };
  }

  return {
    spaces, loading, currentSpaceId, currentSpace,
    rootSpaces, childSpacesOf,
    loadSpaces, createSpace, findOrCreateByDirPath, updateSpace, deleteSpace, selectSpace,
    syncSubdirs,
    readSpaceMemory, writeSpaceMemory,
    loadSpaceResources, listResourceDir,
  };
});
