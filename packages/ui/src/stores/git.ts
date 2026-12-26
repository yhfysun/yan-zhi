// Git store（前端调用 /api/git）
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../api/client';

export interface GitFileNode {
  name: string;
  path: string;
  type: 'file' | 'dir';
  gitStatus?: string;
  size?: number;
}

export interface GitNumstatEntry {
  path: string;
  added: number;
  deleted: number;
}

export interface GitAheadBehind {
  ahead: number;
  behind: number;
}

/** 远程仓库配置（后端 /git/remoteList 返回） */
export interface GitRemote {
  name: string;
  /** 拉取地址 */
  fetchUrl: string;
  /** 推送地址；未单独配置时与 fetchUrl 相同 */
  pushUrl: string;
}

/** status 接口返回的单个文件条目（simple-git 结构） */
export interface GitStatusFile {
  path: string;
  index: string;
  working_dir: string;
}

/** 分支切换结果（后端 /git/checkout 返回） */
export interface GitCheckoutResult {
  ok: boolean;
  conflicts: string[];
  dirty: string[];
  stashed: boolean;
  message: string;
}

// ===== 「这个目录是不是 Git 仓库」探针（2026-10-16）=====
//
// ★ 为什么需要（用户实报）：工作目录不是 Git 仓库时（新建的小说目录、任何普通文件夹），
//   Git 区的**每一条**读取都会失败 —— simple-git 抛
//   `fatal: not a git repository (or any of the parent directories): .git`，后端路由统一转 400。
//   实测一次进入就齐刷刷四条：
//     GET /api/git/status?repo=…    400
//     GET /api/git/branches?repo=…  400
//     GET /api/git/conflicts?repo=… 400
//     GET /api/git/log?repo=…&n=30  400
//   用户视角是「Git 区没数据 + 控制台一片红」，完全看不出根因是「这个目录本来就不是仓库」。
//
// ★ 口径是**三态**不是布尔（见 shouldSkipGitRead）：明确不是仓库才短路；
//   探测本身失败要当作"未知"照旧拉取 —— 否则一次网络抖动就会把"后端没起来"伪装成"不是仓库"。

/**
 * 探针：该目录（或任一父目录）是不是 Git 仓库。
 * @returns true/false = 后端明确回答；null = 探测失败（网络层 / 后端 400），调用方按"未知"处理
 */
export async function probeGitRepo(repo: string): Promise<boolean | null> {
  if (!repo) return false;
  const res = await api.get<{ isRepo: boolean }>(`/git/isRepo?repo=${encodeURIComponent(repo)}`);
  if (!('data' in res)) return null;
  return res.data?.isRepo === true;
}

/**
 * 探针结果 → 是否**跳过** Git 读取。
 * ★ `null` 必须返回 false（不跳过）：未知 ≠ 不是仓库，见上方口径。
 */
export function shouldSkipGitRead(probe: boolean | null): boolean {
  return probe === false;
}

/**
 * 面板快照**落盘前**的净化：本次探针明确"不是仓库"时，把随快照落盘的仓库数据一律清空。
 *
 * ★ 为什么必须在写盘前清（2026-10-16 用户实报「这个目录都没 git 初始化，左边还显示 master / 变更 1」）：
 *   `gitStore.status` 是**全局单槽**——切到非 Git 目录时它不会自己清空，还留着上一个仓库的值
 *   （实测：先看过 chat_excel，再打开小说目录 第一本，缓存里就写进了 chat_excel 的
 *    `current:"master"` 与它已暂存的文件）。面板 persist() 会把这份值写进**当前目录**的
 *   .yan-zhi/git-cache.json ⇒ 下次打开该目录时缓存被恢复，一个从没有过 .git 的目录
 *   就长期显示着别的仓库的变更。清空是唯一能打断这条污染链的位置。
 *
 * `null`（还没探 / 探测失败）**不净化**：未知不等于不是仓库，见 probeGitRepo 注释。
 */
export function sanitizeSnapshotForPersist<T extends Record<string, unknown>>(
  snap: T,
  isRepo: boolean | null,
): T {
  if (isRepo !== false) return snap;
  return {
    ...snap,
    status: null,
    log: null,
    branches: [],
    currentBranch: '',
    numstat: [],
    aheadBehind: { ahead: 0, behind: 0 },
    remoteBranches: [],
    tags: [],
    stash: [],
    graph: [],
    repoSummaries: [],
  };
}

export const useGitStore = defineStore('git', () => {
  const supported = ref(false);
  const status = ref<Record<string, unknown> | null>(null);
  const fileTree = ref<GitFileNode[]>([]);
  const branches = ref<string[]>([]);
  const log = ref<Record<string, unknown> | null>(null);

  /**
   * Git 状态版本号（单一事实来源）。
   *
   * ★ 为什么需要：界面上有**两份** git 快照，各自发请求、各自刷新 ——
   *   · 顶栏（CodeWorkbench 的 gitBranch / gitDirty / gitAhead / gitBehind 本地 ref）
   *   · 侧栏源码管理面板（ChatGitPanel 的 aheadBehind + gitStore.status）
   *   于是任何一侧刷新后另一侧都是陈旧值。实测现象：侧栏已显示「变更 0 / ↑7」，
   *   顶栏还停在「↑1」——看起来像「刷新了但没同步」。
   *
   * 口径：**只由「会改变仓库状态」的写操作 bump**（提交/推送/拉取/检出/储藏…），
   * 纯读接口（status / diff / log / 缓存读写）绝不 bump —— 否则订阅方 refresh 会再触发
   * bump，直接成环。
   *
   * 订阅方（顶栏与侧栏）watch 它之后各自重新拉取，用哪份 repo 路径由各自决定
   * （顶栏用 code.projectDir，侧栏用 activeRepo，可能不同仓库）。
   */
  const statusVersion = ref(0);
  function bumpStatusVersion() { statusVersion.value += 1; }

  /**
   * 包一层写操作：执行后统一 bump。
   * 用包装器而不是逐个方法里写 bump，是为了避免漏写 —— 漏一个就重现
   * 「这条路径刷新了那边没跟」的原始 bug。
   *
   * ⚠️ 只管**会改变仓库状态**的方法。特别注意 `writeRepoCache`（写的是面板缓存，
   *    不是仓库）**不能** bump：侧栏 refreshAll 结束会 persist() 写缓存，
   *    若它也 bump，就成 refresh → persist → bump → refresh 的死循环。
   */
  function withBump<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
    return async (...args: A): Promise<R> => {
      const r = await fn(...args);
      // 失败也 bump：失败时更需要让两侧回到真实状态（这条分支不抛异常，返回 { error }）
      bumpStatusVersion();
      return r;
    };
  }

  /**
   * 清空**全局**仓库数据（状态 / 文件树 / 分支 / log）。
   *
   * ★ 为什么需要（2026-10-16 用户实报「这目录都没用 git 初始化管理，左边的还有这玩意」）：
   *   本 store 是**单槽**的 —— 切目录、切仓库时没有任何一处会清它。于是「先看过仓库 A，
   *   再打开非 Git 目录 B」时，面板从 `gitStore.status` 渲染出来的变更列表仍然是 A 的
   *   （实测：侧栏显示 master / 变更 1 / 已暂存 1，其实是上一个仓库的文件），
   *   还会被写进 B 的缓存长期留存（另一半防线见 sanitizeSnapshotForPersist）。
   *
   * ⚠️ 不 bump statusVersion：这不是仓库状态变更，只是"当前视图没有数据"。bump 会让
   *    两侧订阅方再拉一轮（而它们各自本来就会先探针 → 直接短路），白跑且可能自激。
   */
  function clearRepoState() {
    status.value = null;
    fileTree.value = [];
    branches.value = [];
    log.value = null;
  }

  async function checkCapability(): Promise<void> {
    const res = await api.get<{ supported: boolean }>('/git/capability');
    supported.value = 'data' in res ? res.data.supported : false;
  }

  async function fetchStatus(repo: string): Promise<void> {
    const res = await api.get<Record<string, unknown>>(`/git/status?repo=${encodeURIComponent(repo)}`);
    if ('data' in res) status.value = res.data;
  }

  /** 只读当前仓库状态（不写全局 status，避免多仓库并发串数据） */
  async function fetchStatusRaw(repo: string): Promise<{ branch: string; files: GitStatusFile[] }> {
    const res = await api.get<Record<string, unknown>>(`/git/status?repo=${encodeURIComponent(repo)}`);
    if (!('data' in res)) throw new Error(('error' in res && res.error) || '读取仓库状态失败');
    const d = (res.data || {}) as { current?: string; files?: GitStatusFile[] };
    return {
      branch: d.current || '',
      files: Array.isArray(d.files) ? d.files : [],
    };
  }

  async function fetchFileTree(repo: string, subPath = ''): Promise<void> {
    const res = await api.get<GitFileNode[]>(
      `/git/fileTree?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(subPath)}`,
    );
    if ('data' in res) fileTree.value = res.data;
  }

  async function fetchBranches(repo: string): Promise<void> {
    const res = await api.get<string[]>(`/git/branches?repo=${encodeURIComponent(repo)}`);
    if ('data' in res) branches.value = res.data;
  }

  async function fetchLog(repo: string): Promise<void> {
    const res = await api.get<Record<string, unknown>>(`/git/log?repo=${encodeURIComponent(repo)}&n=30`);
    if ('data' in res) log.value = res.data;
  }

  async function readFile(repo: string, filePath: string): Promise<string> {
    const res = await api.get<string>(
      `/git/readFile?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(filePath)}`,
    );
    return 'data' in res ? res.data : '';
  }

  async function diff(repo: string, opts: { file?: string; staged?: boolean } = {}): Promise<string> {
    const res = await api.get<string>(
      `/git/diff?repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(opts.file || '')}&staged=${opts.staged ? '1' : '0'}`,
    );
    return 'data' in res ? res.data : '';
  }

  async function show(repo: string, filePath: string, ref = 'HEAD'): Promise<string> {
    const res = await api.get<string>(
      `/git/show?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(filePath)}&ref=${encodeURIComponent(ref)}`,
    );
    return 'data' in res ? res.data : '';
  }

  async function add(repo: string, files: string[]) {
    return api.post('/git/add', { repo, files });
  }
  async function commit(repo: string, message: string, files?: string[]) {
    return api.post('/git/commit', { repo, message, files });
  }
  /** 追加到上次提交（--amend） */
  async function commitAmend(repo: string, message?: string) {
    return api.post('/git/commitAmend', { repo, message });
  }
  async function pull(repo: string, branch?: string) {
    return api.post('/git/pull', { repo, branch });
  }
  async function push(repo: string, branch?: string) {
    return api.post('/git/push', { repo, branch });
  }
  /**
   * 切换分支。strategy：check=只预检不切换 / normal=直接切 / smart=储藏后切换再恢复 / force=丢弃冲突改动
   */
  async function checkout(repo: string, branch: string, strategy: 'check' | 'normal' | 'smart' | 'force' = 'normal') {
    return api.post<GitCheckoutResult>('/git/checkout', { repo, branch, strategy });
  }

  /** 冲突（未合并）文件清单 */
  async function conflicts(repo: string): Promise<string[]> {
    const res = await api.get<string[]>(`/git/conflicts?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data || [] : [];
  }

  /** 冲突文件三版本：base(:1) / ours(:2) / theirs(:3) */
  async function conflictVersions(repo: string, filePath: string): Promise<{ base: string; ours: string; theirs: string }> {
    const res = await api.get<{ base: string; ours: string; theirs: string }>(
      `/git/conflictVersions?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(filePath)}`,
    );
    return 'data' in res ? res.data : { base: '', ours: '', theirs: '' };
  }

  /** 标记冲突已解决（git add） */
  async function resolveConflict(repo: string, file: string) {
    return api.post('/git/resolve', { repo, file });
  }

  /** 写入手动合并结果并标记已解决 */
  async function resolveContent(repo: string, file: string, content: string) {
    return api.post('/git/resolveContent', { repo, file, content });
  }
  async function restore(repo: string, files: string[]) {
    return api.post('/git/restore', { repo, files });
  }

  async function fetchNumstat(repo: string): Promise<GitNumstatEntry[]> {
    const res = await api.get<GitNumstatEntry[]>(`/git/numstat?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }

  async function fetchAheadBehind(repo: string, branch?: string): Promise<GitAheadBehind> {
    const q = branch ? `&branch=${encodeURIComponent(branch)}` : '';
    const res = await api.get<GitAheadBehind>(`/git/aheadBehind?repo=${encodeURIComponent(repo)}${q}`);
    return 'data' in res ? res.data : { ahead: 0, behind: 0 };
  }

  async function fetchTree(repo: string): Promise<Array<{ path: string; type: 'file' }>> {
    const res = await api.get<Array<{ path: string; type: 'file' }>>(`/git/lsTree?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }

  async function stageFiles(repo: string, files: string[]) {
    return api.post('/git/add', { repo, files });
  }

  async function unstageFiles(repo: string, files: string[]) {
    return api.post('/git/unstage', { repo, files });
  }

  /** 把路径追加进仓库 .gitignore（后端去重；目录项带尾斜杠）。调用方按 'error' in res 判错 */
  async function ignoreFiles(repo: string, paths: string[]) {
    return api.post<{ added: string[]; skipped: string[] }>('/git/ignore', { repo, paths });
  }

  async function createBranch(repo: string, name: string) {
    return api.post('/git/createBranch', { repo, name });
  }

  /** 合并分支；冲突时 ok=false 并返回冲突清单 */
  async function mergeBranch(repo: string, branch: string) {
    return api.post<{ ok: boolean; conflicts: string[]; message: string }>('/git/merge', { repo, branch });
  }

  async function abortMerge(repo: string) {
    return api.post('/git/abortMerge', { repo });
  }

  /**
   * 非 Git 目录一键初始化（后端只做 `git init`，不提交）。
   * 会改变仓库状态 → 必须 withBump：探针结论从"不是仓库"翻面后，
   * 顶栏与侧栏都靠这次 bump 重新拉取（各自先探针再拉数据，见 probeGitRepo 注释）。
   */
  async function initRepo(repo: string) {
    return api.post('/git/init', { repo });
  }

  // ===== fetch / stash / tag / blame / revert / reset / cherry-pick / rebase =====
  async function fetch(repo: string, remote?: string, branch?: string) {
    return api.post('/git/fetch', { repo, remote, branch });
  }
  async function stashSave(repo: string, message?: string) {
    return api.post('/git/stashSave', { repo, message });
  }
  async function stashList(repo: string): Promise<string[]> {
    const res = await api.get<string[]>(`/git/stashList?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }
  async function stashPop(repo: string, index = 0) {
    return api.post('/git/stashPop', { repo, index });
  }
  async function stashApply(repo: string, index = 0) {
    return api.post('/git/stashApply', { repo, index });
  }
  async function stashDrop(repo: string, index = 0) {
    return api.post('/git/stashDrop', { repo, index });
  }
  async function tagCreate(repo: string, name: string, message?: string, ref?: string) {
    return api.post('/git/tagCreate', { repo, name, message, ref });
  }
  async function tagList(repo: string): Promise<string[]> {
    const res = await api.get<string[]>(`/git/tagList?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }
  async function tagDelete(repo: string, name: string) {
    return api.post('/git/tagDelete', { repo, name });
  }
  async function blame(repo: string, file: string) {
    const res = await api.get<Array<{ hash: string; author: string; line: number; content: string }>>(
      `/git/blame?repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(file)}`,
    );
    return 'data' in res ? res.data : [];
  }
  async function revert(repo: string, commit: string) {
    return api.post('/git/revert', { repo, commit });
  }
  async function reset(repo: string, mode: 'soft' | 'mixed' | 'hard', target: string) {
    return api.post('/git/reset', { repo, mode, target });
  }
  async function cherryPick(repo: string, commit: string) {
    return api.post('/git/cherryPick', { repo, commit });
  }
  async function rebase(repo: string, branch: string) {
    return api.post('/git/rebase', { repo, branch });
  }
  async function rebaseAbort(repo: string) {
    return api.post('/git/rebaseAbort', { repo });
  }
  async function remoteBranches(repo: string): Promise<string[]> {
    const res = await api.get<string[]>(`/git/remoteBranches?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }

  // ===== 远程仓库地址（查看 / 修改）=====
  /** 远程列表（名字 + 拉取/推送地址）。没配远程时是空数组，不是错误。 */
  async function remoteList(repo: string): Promise<GitRemote[]> {
    const res = await api.get<GitRemote[]>(`/git/remoteList?repo=${encodeURIComponent(repo)}`);
    return 'data' in res ? res.data : [];
  }
  async function remoteAdd(repo: string, name: string, url: string) {
    return api.post('/git/remoteAdd', { repo, name, url });
  }
  /** push=true 只改推送地址（fetch/push 指向不同仓库的部署需要它） */
  async function remoteSetUrl(repo: string, name: string, url: string, push = false) {
    return api.post('/git/remoteSetUrl', { repo, name, url, push });
  }
  async function remoteRename(repo: string, oldName: string, newName: string) {
    return api.post('/git/remoteRename', { repo, oldName, newName });
  }
  /** 只解除关联，不动本地提交与分支 */
  async function remoteRemove(repo: string, name: string) {
    return api.post('/git/remoteRemove', { repo, name });
  }
  async function deleteBranch(repo: string, name: string) {
    return api.post('/git/deleteBranch', { repo, name });
  }
  async function renameBranch(repo: string, oldName: string, newName: string) {
    return api.post('/git/renameBranch', { repo, oldName, newName });
  }
  async function diffTree(repo: string, commit: string): Promise<Array<{ status: string; path: string }>> {
    const res = await api.get<Array<{ status: string; path: string }>>(
      `/git/diffTree?repo=${encodeURIComponent(repo)}&commit=${encodeURIComponent(commit)}`,
    );
    return 'data' in res ? res.data : [];
  }
  async function commitDiff(repo: string, commit: string, file?: string): Promise<string> {
    const q = file ? `&file=${encodeURIComponent(file)}` : '';
    const res = await api.get<string>(
      `/git/commitDiff?repo=${encodeURIComponent(repo)}&commit=${encodeURIComponent(commit)}${q}`,
    );
    return 'data' in res ? res.data : '';
  }
  async function graph(repo: string, n = 50): Promise<Array<{
    hash: string; parents: string[]; refs: string[]; subject: string;
    authorName: string; authorEmail: string; date: string;
  }>> {
    const res = await api.get<Array<{
      hash: string; parents: string[]; refs: string[]; subject: string;
      authorName: string; authorEmail: string; date: string;
    }>>(`/git/graph?repo=${encodeURIComponent(repo)}&n=${n}`);
    return 'data' in res ? res.data : [];
  }
  // ===== 面板缓存（后端落在仓库内 .yan-zhi/git-cache.json，随仓库走）=====
  async function readRepoCache(repo: string): Promise<Record<string, unknown> | null> {
    if (!repo.trim()) return null;
    const res = await api.get<Record<string, unknown> | null>(
      `/git/cache?repo=${encodeURIComponent(repo)}`,
    );
    if (!('data' in res)) return null;
    const c = res.data as Record<string, unknown> | null;
    return c && typeof c === 'object' ? c : null;
  }

  async function writeRepoCache(repo: string, data: Record<string, unknown>, ui?: Record<string, unknown>) {
    if (!repo.trim()) return { data: { ok: true } };
    return api.post('/git/cache', { repo, data, ui: ui || {} });
  }

  async function clearRepoCache(repo: string) {
    if (!repo.trim()) return { data: { ok: true } };
    return api.delete(`/git/cache?repo=${encodeURIComponent(repo)}`);
  }

  async function discoverAll(dir: string): Promise<Array<{ path: string; branch: string; ahead: number; behind: number }>> {
    const res = await api.get<Array<{ path: string; branch: string; ahead: number; behind: number }>>(
      `/git/discoverAll?dir=${encodeURIComponent(dir)}`,
    );
    return 'data' in res ? res.data : [];
  }
  async function batchPull(repos: string[]) {
    return api.post('/git/batchPull', { repos });
  }
  async function batchPush(repos: string[]) {
    return api.post('/git/batchPush', { repos });
  }
  async function batchCheckout(repos: string[], branch: string) {
    return api.post('/git/batchCheckout', { repos, branch });
  }

  return {
    supported,
    status,
    fileTree,
    branches,
    log,
    // ★ 状态版本号：顶栏与侧栏都 watch 它做跨区同步（见文件顶部注释）
    statusVersion,
    bumpStatusVersion,
    checkCapability,
    fetchStatus,
    fetchStatusRaw,
    fetchFileTree,
    fetchBranches,
    fetchLog,
    readFile,
    diff,
    show,
    // ===== 写操作：一律 withBump（会改变仓库状态，需通知另一侧重新拉取）=====
    // 新增写接口务必加进这一段；纯读接口（status/diff/log/缓存/列表类）**不要**包，
    // 否则订阅方 refresh 里的读请求会再 bump → statusVersion 自激成环。
    add: withBump(add),
    commit: withBump(commit),
    commitAmend: withBump(commitAmend),
    pull: withBump(pull),
    push: withBump(push),
    checkout: withBump(checkout),
    conflicts,
    conflictVersions,
    resolveConflict: withBump(resolveConflict),
    resolveContent: withBump(resolveContent),
    restore: withBump(restore),
    fetchNumstat,
    fetchAheadBehind,
    fetchTree,
    stageFiles: withBump(stageFiles),
    unstageFiles: withBump(unstageFiles),
    ignoreFiles: withBump(ignoreFiles),
    createBranch: withBump(createBranch),
    mergeBranch: withBump(mergeBranch),
    abortMerge: withBump(abortMerge),
    initRepo: withBump(initRepo),
    fetch: withBump(fetch),
    stashSave: withBump(stashSave),
    stashList,
    stashPop: withBump(stashPop),
    stashApply: withBump(stashApply),
    stashDrop: withBump(stashDrop),
    tagCreate: withBump(tagCreate),
    tagList,
    tagDelete: withBump(tagDelete),
    blame,
    revert: withBump(revert),
    reset: withBump(reset),
    cherryPick: withBump(cherryPick),
    rebase: withBump(rebase),
    rebaseAbort: withBump(rebaseAbort),
    remoteBranches,
    // 远程地址：读列表不 bump；增/删/改会改变仓库状态（推送目标变了）→ 一律 withBump
    remoteList,
    remoteAdd: withBump(remoteAdd),
    remoteSetUrl: withBump(remoteSetUrl),
    remoteRename: withBump(remoteRename),
    remoteRemove: withBump(remoteRemove),
    deleteBranch: withBump(deleteBranch),
    renameBranch: withBump(renameBranch),
    diffTree,
    commitDiff,
    graph,
    discoverAll,
    // 非 Git 目录 / 切仓库时清空这个单槽 store 的残留（不 bump，见 clearRepoState 注释）
    clearRepoState,
    readRepoCache,
    // ⚠️ 缓存写/清**不 bump**：面板 refreshAll 收尾会 persist() 写缓存，
    //    若它也 bump 就成 refresh → persist → bump → refresh 死循环。
    writeRepoCache,
    clearRepoCache,
    batchPull: withBump(batchPull),
    batchPush: withBump(batchPush),
    batchCheckout: withBump(batchCheckout),
  };
});
