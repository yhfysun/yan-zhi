import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { isParentTaskType } from '@yan-zhi/shared';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { db } from '../db.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import { readSpaceMemory, writeSpaceMemory } from '../services/space-memory.js';
import { setSpaceTaskType, listResourceDir, summarizeResourceDirs, resolveResourceFilePath } from '../services/space-resources.js';
import { syncSpaceSubdirs, promoteChildSpaces, validateParent } from '../services/space-tree.js';
import { parseStoredRemoteWorkspace, prepareRemoteWorkspace } from '../services/remote-workspace.js';

const router = Router();
router.use(authMiddleware);

function rowToSpace(r: any) {
  let remoteWorkspace;
  try {
    remoteWorkspace = parseStoredRemoteWorkspace(r.remote_json);
  } catch {
    remoteWorkspace = undefined;
  }
  return {
    id: r.id,
    name: r.name,
    dirPath: r.dir_path,
    remoteWorkspace,
    description: r.description,
    taskType: r.task_type ?? null,
    taskConfigJson: r.task_config_json ?? null,
    parentId: r.parent_id ?? null,
    // 多模式归属 / 多目录（2026-12-13）：解析 JSON 列，坏值/空一律兜底。
    modes: parseJsonArray(r.modes_json),
    dirs: parseJsonArray(r.dirs_json),
    sortOrder: r.sort_order ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 解析 JSON 数组列：非数组 / 解析失败 / 空 → []。元素只保留非空字符串。 */
function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is string => typeof x === 'string' && !!x.trim());
  } catch {
    return [];
  }
}

/** 规范化模式数组入参：去重、去空、限制为合法 key 形态（[a-z][a-z0-9-]{1,31}）。 */
function normalizeModes(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const out: string[] = [];
  for (const x of input) {
    if (typeof x === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(x) && !out.includes(x)) out.push(x);
  }
  return out;
}

/** 规范化目录数组入参：去重、去空、去首尾斜杠差异后比较。 */
function normalizeDirs(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of input) {
    if (typeof x !== 'string') continue;
    const t = x.trim();
    if (!t) continue;
    const key = t.replace(/[\\/]+$/, '');
    if (!seen.has(key)) { seen.add(key); out.push(t); }
  }
  return out;
}


// GET /api/spaces —— 列出当前用户的所有空间（按 sort_order 升序、updated_at 降序）
//
// ★ 不在这里建资源目录：资源目录**只在设了任务类型时才有意义**（用户 2026-09-27 明确）。
//   没绑类型的空间是"零散任务"的容器，不该被塞进 00-source 等空目录。
router.get('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const rows = db.prepare(
    'SELECT * FROM space WHERE user_id = ? ORDER BY sort_order ASC, updated_at DESC',
  ).all(userId);
  res.json({ data: rows.map(rowToSpace) });
});

// POST /api/spaces —— 创建空间
router.post('/', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, dirPath, remoteWorkspace, description, sortOrder, parentId, modes, dirs } = req.body || {};
  if (!name) { res.status(400).json({ error: '名称为必填项' }); return; }
  // parent_id（2026-10-17 父任务目录）：给了就必须合法（存在 / 不是自己 / 只允许两级）
  if (parentId) {
    const bad = validateParent(userId, null, String(parentId));
    if (bad) { res.status(400).json({ error: bad }); return; }
  }
  const id = uuid();
  const now = Date.now();
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  const hosted = isHostedNetworkProfile(executionProfile);
  if (hosted && remoteWorkspace) {
    res.status(403).json({ error: '托管 Web 版本暂不允许绑定远程 SSH 任务目录；请在桌面本机运行时使用' });
    return;
  }
  let savedRemoteWorkspace;
  if (remoteWorkspace) {
    try {
      savedRemoteWorkspace = await prepareRemoteWorkspace(userId, remoteWorkspace);
    } catch (e: unknown) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
  let modesArr = normalizeModes(modes);
  if ((!modesArr || modesArr.length === 0) && parentId) {
    const parent = db.prepare('SELECT modes_json FROM space WHERE id = ? AND user_id = ?').get(String(parentId), userId) as any;
    modesArr = parseJsonArray(parent?.modes_json);
  }
  const dirsArr = hosted ? null : normalizeDirs(dirs);
  db.prepare(
    'INSERT INTO space (id, user_id, name, dir_path, remote_json, description, parent_id, sort_order, modes_json, dirs_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, name, savedRemoteWorkspace || hosted ? null : (dirPath || null),
    savedRemoteWorkspace ? JSON.stringify(savedRemoteWorkspace) : null,
    description || null, parentId || null, sortOrder ?? 0,
    // 缺省归属当前由前端传；没传 → office（与存量迁移口径一致）
    JSON.stringify(modesArr && modesArr.length ? modesArr : ['office']),
    savedRemoteWorkspace ? null : (dirsArr && dirsArr.length ? JSON.stringify(dirsArr) : null),
    now, now);
  // ★ 建空间时**不建资源目录**：目录骨架只在设任务类型时建（见 setSpaceTaskType）。
  //   用户明确："没有任务类型默认目录不需要建立" —— 没绑类型的空间是零散任务容器。
  const row = db.prepare('SELECT * FROM space WHERE id = ?').get(id);
  res.json({ data: rowToSpace(row) });
});

// PATCH /api/spaces/:id —— 更新空间
router.patch('/:id', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(sid, userId) as any;
  if (!existing) { res.status(404).json({ error: '空间不存在' }); return; }
  const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
  let existingRemote: ReturnType<typeof parseStoredRemoteWorkspace> | undefined;
  try { existingRemote = parseStoredRemoteWorkspace(existing.remote_json); } catch { existingRemote = undefined; }
  let remoteForPatch: any;
  if (req.body.remoteWorkspace !== undefined) {
    if (req.body.remoteWorkspace === null || req.body.remoteWorkspace === '') {
      remoteForPatch = null;
    } else {
      if (isHostedNetworkProfile(executionProfile)) {
        res.status(403).json({ error: '托管 Web 版本暂不允许绑定远程 SSH 任务目录' });
        return;
      }
      const incoming = req.body.remoteWorkspace;
      const unchanged = existingRemote
        && incoming
        && incoming.connectionId === existingRemote.connectionId
        && incoming.rootPath === existingRemote.rootPath
        && (incoming.platform === existingRemote.platform || incoming.platform === 'auto');
      if (unchanged) {
        remoteForPatch = existingRemote;
      } else {
        try {
          remoteForPatch = await prepareRemoteWorkspace(userId, incoming);
        } catch (e: unknown) {
          res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
          return;
        }
      }
    }
  }
  const hasRemoteForPatch = !!remoteForPatch;
  const remoteAfterPatch = remoteForPatch !== undefined ? !!remoteForPatch : !!existing.remote_json;
  if (remoteAfterPatch && req.body.taskType && req.body.taskType !== existing.task_type) {
    res.status(400).json({ error: '远程任务目录首期暂不支持绑定本地资源任务类型' });
    return;
  }

  const sets: string[] = [];
  const vals: any[] = [];
  if (req.body.name !== undefined) { sets.push('name = ?'); vals.push(req.body.name); }
  if (remoteForPatch !== undefined) {
    sets.push('remote_json = ?'); vals.push(remoteForPatch ? JSON.stringify(remoteForPatch) : null);
    if (remoteForPatch) {
      sets.push('dir_path = ?'); vals.push(null);
      sets.push('dirs_json = ?'); vals.push(null);
    }
  }
  if (req.body.dirPath !== undefined && !hasRemoteForPatch) {
    sets.push('dir_path = ?');
    vals.push(isHostedNetworkProfile(executionProfile) ? null : (req.body.dirPath || null));
  }
  if (req.body.description !== undefined) { sets.push('description = ?'); vals.push(req.body.description || null); }
  if (req.body.sortOrder !== undefined) { sets.push('sort_order = ?'); vals.push(req.body.sortOrder); }
  // parent_id（2026-10-17）：null = 上提为顶层；变更时校验父合法性
  if (req.body.parentId !== undefined) {
    const pid = req.body.parentId || null;
    if (pid) {
      const bad = validateParent(userId, sid, String(pid));
      if (bad) { res.status(400).json({ error: bad }); return; }
    }
    sets.push('parent_id = ?'); vals.push(pid);
  }
  // taskType：走专用服务（建资源目录骨架 + 写 task.json，幂等），不在这里裸改列
  if (req.body.taskType !== undefined && req.body.taskType !== existing.task_type) {
    try {
      await setSpaceTaskType(userId, sid, req.body.taskType || null, executionProfile);
    } catch (e: unknown) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
  if (req.body.taskConfigJson !== undefined) {
    sets.push('task_config_json = ?'); vals.push(req.body.taskConfigJson || null);
  }
  // modes（多模式归属，2026-12-13）：传数组即整体覆盖；空数组按 ['office'] 兜底避免目录"消失"。
  if (req.body.modes !== undefined) {
    const m = normalizeModes(req.body.modes);
    sets.push('modes_json = ?'); vals.push(JSON.stringify(m && m.length ? m : ['office']));
  }
  // dirs（多目录，2026-12-13）：传数组即整体覆盖；空 → NULL。
  if (req.body.dirs !== undefined && !hasRemoteForPatch) {
    const d = isHostedNetworkProfile(executionProfile) ? null : normalizeDirs(req.body.dirs);
    sets.push('dirs_json = ?'); vals.push(d && d.length ? JSON.stringify(d) : null);
  }
  if (sets.length > 0) {
    sets.push('updated_at = ?'); vals.push(Date.now());
    vals.push(sid);
    db.prepare(`UPDATE space SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }

  // ★ 自动收编子目录（2026-10-17 用户拍板「设置成父任务类型自动合并」）：
  //   空间设成**父任务类型**（有子线）后，把它 dir_path 下的子文件夹同步成子空间
  //   （已有的平铺空间直接收编，不重复建）。dirPath 变更且已是父类型时也重扫一次。
  //   失败不阻塞更新本身（收编是增强动作，报错会在显式同步端点里暴露）。
  const after = db.prepare('SELECT * FROM space WHERE id = ?').get(sid) as any;
  const isParentSpace = !!after?.task_type && after.parent_id == null && isParentTaskType(after.task_type);
  if (!isHostedNetworkProfile(executionProfile) && !after?.remote_json && isParentSpace
    && (req.body.taskType !== undefined || req.body.dirPath !== undefined)) {
    try { await syncSpaceSubdirs(userId, sid); } catch { /* 显式同步端点里会给出可读错误 */ }
  }

  const row = db.prepare('SELECT * FROM space WHERE id = ?').get(sid);
  res.json({ data: rowToSpace(row) });
});

// POST /api/spaces/:id/sync-subdirs —— 把父任务目录下的磁盘子文件夹同步成子空间（幂等）
//
// ★ 自动收编的显式入口：侧栏父任务目录右键「同步子目录」；绑定父任务类型时 PATCH 里也会
//   自动触发一次，这里是重扫/补救入口（新放了文件夹进来、或自动同步失败时用）。
router.post('/:id/sync-subdirs', async (req: Request, res: Response) => {
  try {
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    if (isHostedNetworkProfile(executionProfile)) {
      res.status(403).json({ error: '网络版不能扫描 Web 后端服务器目录；请在本机桌面同步目录', code: 'HOSTED_LOCAL_SURFACE_DISABLED' });
      return;
    }
    const data = await syncSpaceSubdirs(req.user!.userId, req.params.id);
    res.json({ data });
  } catch (e: unknown) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// GET /api/spaces/:id/resources —— 资源目录概览（各段文件数，供「项目资源」段渲染）
router.get('/:id/resources', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    const space = db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(req.params.id, userId);
    if (!space) { res.status(404).json({ error: '空间不存在' }); return; }
    const data = await summarizeResourceDirs(req.params.id, executionProfile);
    res.json({ data });
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// GET /api/spaces/:id/resources/:dir/raw?name=xxx —— 直读资源目录下的某个文件
//
// ★ 为什么必须有这个接口（2026-09-27 修的真实缺陷）：
//   「项目资源」段列出的条目，路径是**服务端绝对路径**（如 <空间目录>/00-source/剧本.txt）。
//   桌面端能直接读本地盘；但 Web 端 fs 适配器走 File System Access API，
//   只认用户授权过的根句柄，拿到服务端绝对路径必然解析失败。
//   而既有的 /conversations/:id/file-path 兜底又依赖 conversationId（资源文件
//   根本没登记进 conversation_file）→ 点开就是"找不到文件"。
//   这里给「按空间 + 资源目录 + 文件名」的直读通道，两端一致可用。
router.get('/:id/resources/:dir/raw', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    const space = db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(req.params.id, userId);
    if (!space) { res.status(404).json({ error: '空间不存在' }); return; }
    const dir = String(req.params.dir || '');
    const name = String(req.query.name || '').trim();
    if (!name) { res.status(400).json({ error: 'name 为必填项' }); return; }
    const hit = resolveResourceFilePath(req.params.id, dir, name, executionProfile);
    if (!hit) { res.status(404).json({ error: '文件不存在' }); return; }
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.sendFile(hit);
  } catch (e: unknown) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// GET /api/spaces/:id/resources/:dir —— 列举某段资源目录下的文件（一层）
router.get('/:id/resources/:dir', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const executionProfile = executionProfileForRequest(isLoopbackRequest(req));
    const space = db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(req.params.id, userId);
    if (!space) { res.status(404).json({ error: '空间不存在' }); return; }
    const data = await listResourceDir(req.params.id, req.params.dir, executionProfile);
    res.json({ data });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(msg.includes('未知的资源目录') ? 400 : 500).json({ error: msg });
  }
});

// GET /api/spaces/:id/memory —— 读取空间记忆文件（MEMORY.md，跨会话、所有智能体共享）
router.get('/:id/memory', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const data = await readSpaceMemory(userId, req.params.id);
    res.json({ data });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('不存在') ? 404 : message.includes('敏感内容') ? 400 : 500).json({ error: message });
  }
});

// PUT /api/spaces/:id/memory —— 整体保存空间记忆文件（前端编辑器保存）
router.put('/:id/memory', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const content = String(req.body?.content ?? '');
    if (content.length > 512 * 1024) { res.status(400).json({ error: '空间记忆文件过大（上限 512KB）' }); return; }
    const r = await writeSpaceMemory(userId, req.params.id, content, {
      type: 'human',
      id: userId,
      source: 'trusted-direct:manual-editor',
    });
    res.json({ data: r });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    res.status(message.includes('不存在') ? 404 : message.includes('敏感内容') ? 400 : 500).json({
      error: message,
    });
  }
});

// DELETE /api/spaces/:id —— 删除空间（其下会话 space_id 置空归"未归类"，目录文件不动）
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const sid = req.params.id;
  const existing = db.prepare('SELECT * FROM space WHERE id = ? AND user_id = ?').get(sid, userId);
  if (!existing) { res.status(404).json({ error: '空间不存在' }); return; }
  // 置空其下会话的 space_id
  db.prepare('UPDATE conversation SET space_id = NULL WHERE space_id = ? AND user_id = ?').run(sid, userId);
  // 子空间上提为顶层（删父不毁子，与 task-types 删父类型同语义）
  promoteChildSpaces(sid);
  db.prepare('DELETE FROM space WHERE id = ?').run(sid);
  res.json({ ok: true });
});

export default router;
