import { v4 as uuid } from 'uuid';
import { readFile } from 'node:fs/promises';
import { db, hasSqliteVec } from '../db.js';
import { embedText, ollamaChat } from './ollama-embed.js';
import { DEFAULT_CONTEXT_WINDOW } from '../constants.js';
import { LlmClient, convertDocumentBytesToMarkdown } from '@yan-zhi/core';
import { TOKEN_DEAD_PLATFORM_IDS_SQL } from './token-pool.js';
import { modelPriorityOrderSql } from './model-ranking.js';
import { segmentTokens, rankChunksByTokens } from './kb-tokenize.js';
import { chunkText } from './kb-chunk.js';

function now() {
  return Date.now();
}

// ── 向量检索辅助：与 packages/core/src/kb/local-knowledge.ts 一致的 Float32 编码 + 余弦相似度 ──
function vecToBytes(v: number[] | null): Uint8Array | null {
  if (!v) return null;
  return new Uint8Array(new Float32Array(v).buffer);
}
function bytesToVec(b: Uint8Array | Buffer | null): number[] | null {
  if (!b) return null;
  try {
    const u = b instanceof Uint8Array ? b : new Uint8Array(b as any);
    return Array.from(new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4));
  } catch {
    return null;
  }
}
function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function rowToBase(r: any) {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    description: r.description,
    visibility: r.visibility || 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** guest 用户只能建 public 库（共享）；普通用户默认 private，可自行指定 */
function resolveVisibility(userId: string, input: { visibility?: string }): string {
  if (userId === 'guest') return 'public';
  return input.visibility === 'public' ? 'public' : 'private';
}

/** 读权限：库主 或 public 可读（guest 身份也遵循 public 才可见/可写自己建的） */
function canReadBase(userId: string, base: any): boolean {
  const owner = base.user_id || base.userId;
  if (owner === userId) return true;
  return (base.visibility || 'private') === 'public';
}

/** 写权限：仅库主可改文档/增删；普通用户对他人 public 库只读 */
function canWriteBase(userId: string, base: any): boolean {
  const owner = base.user_id || base.userId;
  return owner === userId;
}

function rowToDoc(r: any) {
  return {
    id: r.id,
    baseId: r.base_id,
    name: r.name,
    content: r.content,
    sourcePath: r.source_path,
    metadata: r.metadata_json ? JSON.parse(r.metadata_json) : {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToChunk(r: any) {
  return {
    id: r.id,
    docId: r.doc_id,
    baseId: r.base_id,
    chunkIndex: r.chunk_index,
    content: r.content,
    metadata: r.metadata_json ? JSON.parse(r.metadata_json) : {},
    createdAt: r.created_at,
  };
}

export function listKnowledgeBases(userId: string) {
  // guest：仅见所有 public 库；登录用户：自己的全部 + 他人 public
  const rows = userId === 'guest'
    ? db.prepare("SELECT * FROM knowledge_base WHERE visibility = 'public' ORDER BY updated_at DESC").all()
    : db.prepare("SELECT * FROM knowledge_base WHERE user_id = ? OR visibility = 'public' ORDER BY updated_at DESC").all(userId);
  return (rows as any[]).map(rowToBase);
}

/** 挂载的知识库列表（供 AI 查询/选择 baseId 用）：所有可见库 + 内置「应用使用说明」（默认挂载，始终在列）。 */
export function listMountedKnowledgeBases(userId: string) {
  const list = listKnowledgeBases(userId).map((b) => ({ ...b, mounted: true, builtin: false, defaultMounted: false }));
  // 内置「应用使用说明」保证在列（默认挂载）
  let builtin = list.find((b) => b.id === BUILTIN_GUIDE_BASE_ID);
  if (!builtin) {
    const row = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(BUILTIN_GUIDE_BASE_ID) as any;
    if (row) builtin = { ...rowToBase(row), mounted: true, builtin: true, defaultMounted: true };
  }
  if (builtin) {
    builtin.mounted = true;
    builtin.builtin = true;
    builtin.defaultMounted = true;
    const others = list.filter((b) => b.id !== BUILTIN_GUIDE_BASE_ID);
    return [builtin, ...others];
  }
  return list;
}

export function createKnowledgeBase(userId: string, input: { name: string; description?: string; visibility?: string }) {
  if (!input.name) throw new Error('知识库名称为必填项');
  const id = uuid();
  const ts = now();
  const visibility = resolveVisibility(userId, input);
  db.prepare(
    'INSERT INTO knowledge_base (id, user_id, name, description, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, input.name, input.description || null, visibility, ts, ts);
  return rowToBase(db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(id));
}

export function getKnowledgeBase(userId: string, baseId: string) {
  const row = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!row) throw new Error('知识库不存在');
  if (!canReadBase(userId, row)) throw new Error('无权访问该知识库');
  return rowToBase(row);
}

export function updateKnowledgeBase(userId: string, baseId: string, input: { name?: string; description?: string; visibility?: string }) {
  const existing = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!existing) throw new Error('知识库不存在');
  if (!canWriteBase(userId, existing)) throw new Error('无权修改该知识库');
  // guest 建的库固定 public，不允许改为 private（访客数据默认共享）
  const sets: string[] = [];
  const vals: any[] = [];
  if (input.name !== undefined) {
    sets.push('name = ?');
    vals.push(input.name);
  }
  if (input.description !== undefined) {
    sets.push('description = ?');
    vals.push(input.description);
  }
  if (input.visibility !== undefined && existing.user_id !== 'guest') {
    sets.push('visibility = ?');
    vals.push(input.visibility === 'public' ? 'public' : 'private');
  }
  if (sets.length === 0) return rowToBase(existing);
  sets.push('updated_at = ?');
  vals.push(now(), baseId);
  db.prepare(`UPDATE knowledge_base SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return rowToBase(db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId));
}

export function deleteKnowledgeBase(userId: string, baseId: string) {
  const existing = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(baseId) as any;
  if (!existing) throw new Error('知识库不存在');
  if (!canWriteBase(userId, existing)) throw new Error('无权删除该知识库');
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(baseId);
  return true;
}

export function listKnowledgeDocs(userId: string, baseId: string) {
  const base = getKnowledgeBase(userId, baseId);
  const rows = db.prepare(
    'SELECT * FROM knowledge_doc WHERE base_id = ? ORDER BY created_at DESC',
  ).all(base.id);
  return (rows as any[]).map(rowToDoc);
}

// 上传文档解析：二进制办公格式走 core 的 file-to-markdown 管道（离线），纯文本按 UTF-8 解码。
// 修复「docx/pdf/xlsx 用 file.text() 读成乱码」——入库前先转成干净文本再切分。
const OFFICE_EXTS = new Set(['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'pdf']);

async function decodeUploadedDoc(
  b64: string,
  filename?: string,
  mime?: string,
): Promise<{ text: string; meta: Record<string, unknown> }> {
  const ext = (filename?.split('.').pop() || '').toLowerCase();
  const looksOffice = OFFICE_EXTS.has(ext)
    || (!ext && /officedocument|msword|ms-excel|powerpoint|application\/pdf/i.test(mime || ''));
  if (looksOffice) {
    try {
      const md = await convertDocumentBytesToMarkdown(b64, ext || 'pdf');
      if (!md || !md.trim()) throw new Error('未提取到文本（可能是扫描件，需 OCR）');
      return { text: md, meta: { parser: `file-to-markdown:${ext || 'pdf'}`, parse_status: 'ok', mime: mime || null, filename: filename || null } };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`文档解析失败（${ext || 'office'}）：${msg}`);
    }
  }
  const text = Buffer.from(b64, 'base64').toString('utf8');
  return { text, meta: { parser: 'utf8', parse_status: 'ok', mime: mime || null, filename: filename || null } };
}

export async function addKnowledgeDoc(
  userId: string,
  baseId: string,
  input: {
    name: string;
    content?: string;
    sourcePath?: string;
    metadata?: Record<string, unknown>;
    fileBase64?: string;
    filename?: string;
    mime?: string;
  },
) {
  const base = getKnowledgeBase(userId, baseId);
  if (!canWriteBase(userId, base)) throw new Error('无权向该知识库添加文档');
  if (!input.name) throw new Error('文档名称为必填项');
  if (!input.content && !input.sourcePath && !input.fileBase64) throw new Error('content / sourcePath / 上传文件 至少提供一个');

  let content = input.content || '';
  let parseMeta: Record<string, unknown> = {};
  if (!content && input.fileBase64) {
    const decoded = await decodeUploadedDoc(input.fileBase64, input.filename, input.mime);
    content = decoded.text;
    parseMeta = decoded.meta;
  } else if (!content && input.sourcePath) {
    content = await readFile(input.sourcePath, 'utf8');
  }
  const metadataJson = JSON.stringify({ ...(input.metadata || {}), ...parseMeta });

  const id = uuid();
  const ts = now();
  db.prepare(
    `INSERT INTO knowledge_doc
      (id, base_id, user_id, name, content, source_path, metadata_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    base.id,
    base.userId,
    input.name,
    content || null,
    input.sourcePath || null,
    metadataJson,
    ts,
    ts,
  );

  const chunks = chunkText(content);
  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunk
      (id, doc_id, base_id, user_id, chunk_index, content, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const chunkIds: string[] = [];
  for (const [index, text] of chunks.entries()) {
    const cid = uuid();
    chunkIds.push(cid);
    insertChunk.run(cid, id, base.id, base.userId, index, text, '{}', ts);
  }
  db.prepare('UPDATE knowledge_base SET updated_at = ? WHERE id = ?').run(ts, base.id);

  // fire-and-forget 生成 embedding（不阻塞返回；模型不可用则跳过，检索降级为 LIKE）
  if (chunkIds.length > 0) {
    embedChunksInBackground(chunkIds, chunks).catch(() => undefined);
  }

  return {
    doc: rowToDoc(db.prepare('SELECT * FROM knowledge_doc WHERE id = ?').get(id)),
    chunkCount: chunks.length,
  };
}

/** 后台批量生成 chunk embedding 并写库。失败静默跳过（检索自动降级为 LIKE）。 */
async function embedChunksInBackground(chunkIds: string[], texts: string[]) {
  for (let i = 0; i < chunkIds.length; i++) {
    try {
      const vec = await embedText(texts[i]);
      if (!vec) continue;
      const bytes = vecToBytes(vec);
      if (bytes) db.prepare('UPDATE knowledge_chunk SET embedding = ? WHERE id = ?').run(Buffer.from(bytes), chunkIds[i]);
    } catch {
      // 单条失败不影响其他 chunk
    }
  }
}

// ── 重新向量化：切换 embedding 模型后，用新模型重新生成所有 chunk 的向量 ──
let revectorizeStatus: { running: boolean; total: number; done: number; error: string } = {
  running: false, total: 0, done: 0, error: '',
};

export function getRevectorizeStatus() {
  return { ...revectorizeStatus };
}

/** 逐条生成 chunk embedding（调用方负责先清 NULL）。单条失败跳过。 */
async function embedChunkList(chunks: Array<{ id: string; content: string }>): Promise<number> {
  let done = 0;
  for (const chunk of chunks) {
    try {
      const vec = await embedText(chunk.content || '');
      if (vec) {
        const bytes = vecToBytes(vec);
        if (bytes) {
          db.prepare('UPDATE knowledge_chunk SET embedding = ? WHERE id = ?').run(Buffer.from(bytes), chunk.id);
        }
      }
    } catch {
      // 单条失败跳过
    }
    done++;
    revectorizeStatus.done = done;
  }
  return done;
}

/** 重新向量化 chunk。传 baseId 只重建该知识库（列表右击按库触发），不传 = 全量兜底。
 *  流程：清除旧 embedding → 用当前 embedding 模型重新生成。 */
export async function revectorizeAllKnowledgeBases(baseId?: string): Promise<{ total: number; done: number }> {
  if (revectorizeStatus.running) {
    throw new Error('重新向量化正在进行中，请等待完成');
  }
  const chunks = baseId
    ? db.prepare('SELECT id, content FROM knowledge_chunk WHERE base_id = ?').all(baseId) as any[]
    : db.prepare('SELECT id, content FROM knowledge_chunk').all() as any[];
  // 清除旧 embedding（只清目标范围）
  if (baseId) {
    db.prepare('UPDATE knowledge_chunk SET embedding = NULL WHERE base_id = ?').run(baseId);
  } else {
    db.prepare('UPDATE knowledge_chunk SET embedding = NULL').run();
  }
  revectorizeStatus = { running: true, total: chunks.length, done: 0, error: '' };
  try {
    await embedChunkList(chunks);
    return { total: revectorizeStatus.total, done: revectorizeStatus.done };
  } catch (error) {
    revectorizeStatus.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    revectorizeStatus.running = false;
  }
}

/** 重新向量化单个文档的 chunk（文档右击触发；只清/只建该文档范围）。 */
export async function revectorizeKnowledgeDoc(userId: string, docId: string): Promise<{ total: number; done: number }> {
  if (revectorizeStatus.running) {
    throw new Error('重新向量化正在进行中，请等待完成');
  }
  const doc = db.prepare('SELECT * FROM knowledge_doc WHERE id = ?').get(docId) as any;
  if (!doc) throw new Error('文档不存在');
  const base = getKnowledgeBase(userId, doc.base_id); // 校验读权限
  if (!canWriteBase(userId, base)) throw new Error('无权修改该知识库文档');
  const chunks = db.prepare('SELECT id, content FROM knowledge_chunk WHERE doc_id = ?').all(docId) as any[];
  db.prepare('UPDATE knowledge_chunk SET embedding = NULL WHERE doc_id = ?').run(docId);
  revectorizeStatus = { running: true, total: chunks.length, done: 0, error: '' };
  try {
    await embedChunkList(chunks);
    return { total: revectorizeStatus.total, done: revectorizeStatus.done };
  } catch (error) {
    revectorizeStatus.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    revectorizeStatus.running = false;
  }
}

const BUILTIN_GUIDE_BASE_ID = 'builtin-app-guide';
const BUILTIN_GUIDE_BASE_NAME = '应用使用说明';
const BUILTIN_GUIDE_DESC = '内置应用使用说明（系统库，公开共享，无需发布）';

function builtinGuideDescription(version?: number) {
  const tag = Number.isInteger(version) && Number(version) > 0 ? ` [guide:v${version}]` : '';
  return `${BUILTIN_GUIDE_DESC}${tag}`;
}

function clearBuiltinGuideGraph() {
  db.prepare('DELETE FROM kb_entity_chunk WHERE base_id = ?').run(BUILTIN_GUIDE_BASE_ID);
  db.prepare('DELETE FROM kb_relation WHERE base_id = ?').run(BUILTIN_GUIDE_BASE_ID);
  db.prepare('DELETE FROM kb_entity WHERE base_id = ?').run(BUILTIN_GUIDE_BASE_ID);
  db.prepare('DELETE FROM kb_processed_doc WHERE base_id = ?').run(BUILTIN_GUIDE_BASE_ID);
}

/** 确保内置「应用使用说明」作为普通知识库存在（固定 id，public，owner=guest）。
 *  该库由系统维护：无文档时用 content 创建一份（走正常切分 → 出现在分片/图谱）。
 *  不额外校验当前用户（系统级库，所有人可读，访问走 visibility=public）。 */
export async function ensureBuiltinAppGuide(
  userId: string,
  docs: Array<{ name?: string; content?: string }>,
  guideVersion?: number,
) {
  const owner = 'guest';
  const description = builtinGuideDescription(guideVersion);
  const existing = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(BUILTIN_GUIDE_BASE_ID) as any;
  if (!existing) {
    const ts = now();
    db.prepare(
      'INSERT INTO knowledge_base (id, user_id, name, description, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(BUILTIN_GUIDE_BASE_ID, owner, BUILTIN_GUIDE_BASE_NAME, description, 'public', ts, ts);
  }
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(BUILTIN_GUIDE_BASE_ID) as any;
  if (!base) throw new Error('内置库创建失败');
  const expect = Array.isArray(docs) && docs.length ? docs.length : 1;
  const docCount = (db.prepare('SELECT COUNT(*) AS c FROM knowledge_doc WHERE base_id = ?').get(BUILTIN_GUIDE_BASE_ID) as any).c;
  const versionTag = Number.isInteger(guideVersion) && Number(guideVersion) > 0 ? `[guide:v${guideVersion}]` : '';
  const versionMatches = !versionTag || String(base.description || '').includes(versionTag);
  // 版本与结构都一致才复用；旧说明或旧文档数量会按当前 docs 重建一次
  if (versionMatches && docCount === expect) {
    if (String(base.description || '') !== description) {
      db.prepare('UPDATE knowledge_base SET description = ?, updated_at = ? WHERE id = ?')
        .run(description, now(), BUILTIN_GUIDE_BASE_ID);
    }
    return { baseId: BUILTIN_GUIDE_BASE_ID, seeded: false, docCount };
  }
  const old = db.prepare('SELECT id FROM knowledge_doc WHERE base_id = ?').all(BUILTIN_GUIDE_BASE_ID) as any[];
  for (const d of old) {
    db.prepare('DELETE FROM knowledge_chunk WHERE doc_id = ?').run(d.id);
    db.prepare('DELETE FROM knowledge_doc WHERE id = ?').run(d.id);
  }
  clearBuiltinGuideGraph();
  db.prepare('UPDATE knowledge_base SET description = ?, updated_at = ? WHERE id = ?')
    .run(description, now(), BUILTIN_GUIDE_BASE_ID);
  const seeded = seedGuideDocs(owner, BUILTIN_GUIDE_BASE_ID, docs);
  return { baseId: BUILTIN_GUIDE_BASE_ID, seeded: true, docCount: seeded };
}

/** 按「一个功能一个文档」写入分片化的说明文档。返回写入文档数。 */
function seedGuideDocs(owner: string, baseId: string, docs: Array<{ name?: string; content?: string }>) {
  const list = Array.isArray(docs) && docs.length ? docs : [{ name: BUILTIN_GUIDE_BASE_NAME, content: '' }];
  const ts = now();
  const insertChunk = db.prepare(
    'INSERT INTO knowledge_chunk (id, doc_id, base_id, user_id, chunk_index, content, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const d of list) {
    const name = String(d?.name || '').trim() || '应用使用说明';
    const content = String(d?.content || '');
    const id = uuid();
    db.prepare(
      'INSERT INTO knowledge_doc (id, base_id, user_id, name, content, source_path, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, baseId, owner, name, content || null, null, '{}', ts, ts);
    const chunks = chunkText(content || '');
    for (const [index, text] of chunks.entries()) insertChunk.run(uuid(), id, baseId, owner, index, text, '{}', ts);
    db.prepare('UPDATE knowledge_base SET updated_at = ? WHERE id = ?').run(ts, baseId);
  }
  return list.length;
}

/** 重置内置「应用使用说明」：清空旧文档+分片，按 docs（一个功能一个文档）重新写入。 */
export function resetBuiltinAppGuide(
  userId: string,
  docs: Array<{ name?: string; content?: string }>,
  guideVersion?: number,
) {
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(BUILTIN_GUIDE_BASE_ID) as any;
  if (!base) throw new Error('内置库不存在');
  const old = db.prepare('SELECT id FROM knowledge_doc WHERE base_id = ?').all(BUILTIN_GUIDE_BASE_ID) as any[];
  for (const d of old) {
    db.prepare('DELETE FROM knowledge_chunk WHERE doc_id = ?').run(d.id);
    db.prepare('DELETE FROM knowledge_doc WHERE id = ?').run(d.id);
  }
  // 清掉旧实体/关系/切片关联 + 已处理标记，让重置后重新抽取
  clearBuiltinGuideGraph();
  db.prepare('UPDATE knowledge_base SET description = ?, updated_at = ? WHERE id = ?')
    .run(builtinGuideDescription(guideVersion), now(), BUILTIN_GUIDE_BASE_ID);
  const count = seedGuideDocs('guest', BUILTIN_GUIDE_BASE_ID, docs);
  return { seeded: true, docCount: count };
}

export function deleteKnowledgeDoc(userId: string, docId: string) {
  const existing = db.prepare('SELECT * FROM knowledge_doc WHERE id = ?').get(docId) as any;
  if (!existing) throw new Error('文档不存在');
  const base = db.prepare('SELECT * FROM knowledge_base WHERE id = ?').get(existing.base_id) as any;
  if (!base || !canWriteBase(userId, base)) throw new Error('无权删除该文档');
  db.prepare('DELETE FROM knowledge_chunk WHERE doc_id = ?').run(docId);
  db.prepare('DELETE FROM knowledge_doc WHERE id = ?').run(docId);
  db.prepare('UPDATE knowledge_base SET updated_at = ? WHERE id = ?').run(now(), existing.base_id);
  return true;
}

/** 列出某知识库的分片节点（可按文档过滤），用于「分片关系/节点」可视化。 */
export function listKnowledgeChunks(userId: string, baseId: string, docId?: string) {
  const base = getKnowledgeBase(userId, baseId); // 已校验读权限
  const rows = docId
    ? db.prepare(
        'SELECT c.*, d.name AS doc_name FROM knowledge_chunk c LEFT JOIN knowledge_doc d ON d.id = c.doc_id WHERE c.base_id = ? AND c.doc_id = ? ORDER BY c.chunk_index ASC',
      ).all(base.id, docId)
    : db.prepare(
        'SELECT c.*, d.name AS doc_name FROM knowledge_chunk c LEFT JOIN knowledge_doc d ON d.id = c.doc_id WHERE c.base_id = ? ORDER BY d.name ASC, c.chunk_index ASC',
      ).all(base.id);
  return (rows as any[]).map((r) => ({ ...rowToChunk(r), docName: r.doc_name || '' }));
}

/** 转义 LIKE 通配符，避免用户词里的 % _ 变成通配。 */
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

/**
 * 关键词候选粗筛：把 query 切成的项做 OR `LIKE`（DB 只负责「含任一项」的召回），
 * 精排交给纯函数 `rankChunksByTokens`。分词为空时退回整串子串（保持旧行为兜底）。
 * @param selectCols SELECT 列，如 `*` 或 `c.*, b.name AS base_name, ...`
 * @param fromWhere  FROM 到 WHERE 的前缀（含 JOIN/WHERE，但以可追加 ` AND (...)` 的形态结尾）
 */
function keywordCandidateRows(
  selectCols: string, fromWhere: string, baseArgs: unknown[], query: string, cap: number, column = 'content',
): any[] {
  const tokens = segmentTokens(query);
  const terms = tokens.length ? tokens : [query];
  const likes = terms.map(() => `${column} LIKE ? ESCAPE '\\'`).join(' OR ');
  const args = [...baseArgs, ...terms.map((t) => `%${likeEscape(t)}%`), cap];
  return db.prepare(`SELECT ${selectCols} FROM ${fromWhere} AND (${likes}) LIMIT ?`).all(...args) as any[];
}

export function searchKnowledgeBase(
  userId: string, baseId: string, query: string, topK = 5,
  opts: { minScore?: number } = {},
) {
  const base = getKnowledgeBase(userId, baseId); // 已校验读权限
  if (!query) throw new Error('query 为必填项');
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 50);
  // 候选池放大，给精排留余地；再按分词命中数排序
  const candidate = keywordCandidateRows('*', 'knowledge_chunk WHERE base_id = ?', [base.id], query, Math.max(limit * 8, 80));
  const ranked = rankChunksByTokens(candidate, query, { minScore: opts.minScore ?? 0, topK: limit });
  return ranked.map((x) => rowToChunk(x.item));
}

/**
 * 从 knowledge_doc 行解析「原文地址」：优先 metadata.url / metadata.sourceUrl，
 * 其次 source_path 是 http(s) 链接时直接用作 URL。无则返回 null。
 * 目的（P2·融入 Gemini Skills 的 article_url 思路）：引用带可点原文地址，
 * 且 URL 一律由**系统**从入库元数据带出，绝不让大模型自己拼（易编错）。
 */
export function resolveDocSourceUrl(r: { source_path?: string | null; metadata_json?: string | null } | undefined): string | null {
  if (!r) return null;
  let meta: any = {};
  try { meta = r.metadata_json ? JSON.parse(r.metadata_json) : {}; } catch { meta = {}; }
  const direct = meta?.url || meta?.sourceUrl || meta?.source_url || meta?.article_url;
  if (typeof direct === 'string' && /^https?:\/\//i.test(direct.trim())) return direct.trim();
  const sp = typeof r.source_path === 'string' ? r.source_path.trim() : '';
  if (/^https?:\/\//i.test(sp)) return sp;
  return null;
}

/**
 * 跨该用户可见的所有知识库检索（prompt 命中注入 + 知识查询工具共用）：
 * 登录用户=自己的+public；guest=仅 public。返回携带 库/文档 归属，便于多跳与图谱。
 */
export function searchAllKnowledgeBases(
  userId: string, query: string, topK = 5, opts: { minScore?: number } = {},
) {
  if (!query) throw new Error('query 为必填项');
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 30);
  const visWhere = userId === 'guest' ? "b.visibility = 'public'" : "(b.user_id = ? OR b.visibility = 'public')";
  const baseArgs: unknown[] = userId === 'guest' ? [] : [userId];
  const fromWhere = `knowledge_chunk c
     JOIN knowledge_base b ON b.id = c.base_id
     LEFT JOIN knowledge_doc d ON d.id = c.doc_id
     WHERE ${visWhere}`;
  const candidate = keywordCandidateRows(
    'c.*, b.name AS base_name, b.user_id AS owner_id, d.name AS doc_name, d.source_path AS doc_source_path, d.metadata_json AS doc_meta',
    fromWhere, baseArgs, query, Math.max(limit * 8, 80), 'c.content',
  );
  const ranked = rankChunksByTokens(candidate, query, { minScore: opts.minScore ?? 0, topK: limit });
  return ranked.map((x) => {
    const r = x.item as any;
    return { ...rowToChunk(r), baseName: r.base_name, docName: r.doc_name || '', docId: r.doc_id, baseId: r.base_id, sourceUrl: resolveDocSourceUrl({ source_path: r.doc_source_path, metadata_json: r.doc_meta }) };
  });
}

// ── 向量检索：生成 query embedding → 拉取有 embedding 的 chunk → JS 端余弦相似度排序 ──
// 与 packages/core/src/kb/local-knowledge.ts 一致；embedding 缺失/模型不可用返回 null（调用方降级 LIKE）

/** 单库向量检索。返回 null 表示无法向量检索（应降级）。 */
export async function vectorSearchChunks(userId: string, baseId: string, query: string, topK = 5): Promise<any[] | null> {
  if (!hasSqliteVec) return null;
  if (!query) return null;
  const base = getKnowledgeBase(userId, baseId); // 校验读权限
  const qVec = await embedText(query);
  if (!qVec) return null;
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 50);
  const rows = db.prepare(
    'SELECT * FROM knowledge_chunk WHERE base_id = ? AND embedding IS NOT NULL',
  ).all(base.id) as any[];
  const scored = rows
    .map((r) => {
      const v = bytesToVec(r.embedding);
      if (!v) return null;
      return { r, score: cosine(qVec, v) };
    })
    .filter((x): x is { r: any; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map((x) => ({ ...rowToChunk(x.r), score: x.score }));
}

/** 跨所有可见库向量检索。返回 null 表示无法向量检索（应降级）。 */
export async function vectorSearchAll(userId: string, query: string, topK = 5): Promise<any[] | null> {
  if (!hasSqliteVec) return null;
  if (!query) return null;
  const qVec = await embedText(query);
  if (!qVec) return null;
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 30);
  const sql = `SELECT c.*, b.name AS base_name, b.user_id AS owner_id, d.name AS doc_name, d.source_path AS doc_source_path, d.metadata_json AS doc_meta
     FROM knowledge_chunk c
     JOIN knowledge_base b ON b.id = c.base_id
     LEFT JOIN knowledge_doc d ON d.id = c.doc_id
     WHERE ${userId === 'guest' ? "b.visibility = 'public'" : "(b.user_id = ? OR b.visibility = 'public')"}
     AND c.embedding IS NOT NULL`;
  const args: unknown[] = userId === 'guest' ? [] : [userId];
  const rows = db.prepare(sql).all(...args) as any[];
  const scored = rows
    .map((r) => {
      const v = bytesToVec(r.embedding);
      if (!v) return null;
      return { r, score: cosine(qVec, v) };
    })
    .filter((x): x is { r: any; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map((x) => ({
    ...rowToChunk(x.r), score: x.score, baseName: x.r.base_name, docName: x.r.doc_name || '', docId: x.r.doc_id, baseId: x.r.base_id, sourceUrl: resolveDocSourceUrl({ source_path: x.r.doc_source_path, metadata_json: x.r.doc_meta }),
  }));
}

/**
 * RRF 混合检索（跨所有可见库）：关键词 LIKE 与向量两路各自召回 → 倒数排名融合（RRF, k=60）合并排序。
 * 相比「向量优先、关键词兜底」的串行策略，混合融合对专有名词（关键词强）与语义改写（向量强）两类 query 都稳健。
 * 向量不可用（embedding 缺失/模型挂了）时自动降级为纯关键词结果。返回条目带 rrfScore 与 mode 标记。
 */
export async function hybridSearchAll(
  userId: string,
  query: string,
  topK = 5,
): Promise<{ data: any[]; mode: 'hybrid' | 'keyword' | 'empty' }> {
  if (!query) throw new Error('query 为必填项');
  const limit = Math.min(Math.max(Number(topK) || 5, 1), 30);
  const pool = Math.min(limit * 3, 50); // 每路多召回一些，融合后截断，缓解单路排序偏差
  const kw = searchAllKnowledgeBases(userId, query, pool);
  const vec = await vectorSearchAll(userId, query, pool);
  if (!vec || vec.length === 0) {
    return { data: kw.slice(0, limit), mode: kw.length ? 'keyword' : 'empty' };
  }
  const K = 60;
  const scores = new Map<string, { item: any; score: number }>();
  const addList = (list: any[]) => {
    list.forEach((item, i) => {
      if (!item?.id) return;
      const s = 1 / (K + i + 1);
      const cur = scores.get(item.id);
      if (cur) cur.score += s;
      else scores.set(item.id, { item, score: s });
    });
  };
  addList(kw);
  addList(vec);
  const merged = [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => ({ ...x.item, rrfScore: Number(x.score.toFixed(4)) }));
  return { data: merged, mode: 'hybrid' };
}

/**
 * 多跳检索（知识查询工具用）：命中 → 一跳=同文档相邻片段+同库相关片段 → 二跳=一跳邻接库/文档的相似片段。
 * 返回带 hop 标记的关联链路，前端可选高亮。
 */
export function multiHopSearchKnowledge(userId: string, query: string, topK = 3, hops = 2) {
  const first = searchAllKnowledgeBases(userId, query, topK);
  if (first.length === 0) return [];
  const out: any[] = first.map((c) => ({ ...c, hop: 1, reason: '关键词命中' }));
  const seen = new Set(first.map((c) => c.id));
  const qw = query.trim().split(/\s+/).filter(Boolean).slice(0, 4); // 前几个词做关联
  let frontier = first;
  for (let h = 2; h <= hops; h += 1) {
    const next: any[] = [];
    for (const hit of frontier) {
      // 一跳 a) 同文档相邻片段（chunk_index 附近的邻居）
      if (hit.docId) {
        const neighbors = db.prepare(
          `SELECT c.*, b.name AS base_name, b.user_id AS owner_id, d.name AS doc_name
           FROM knowledge_chunk c
           JOIN knowledge_base b ON b.id = c.base_id
           LEFT JOIN knowledge_doc d ON d.id = c.doc_id
           WHERE c.doc_id = ? AND c.id != ? AND ABS(c.chunk_index - ?) <= 2
           LIMIT 3`,
        ).all(hit.docId, hit.id, hit.chunkIndex || 0) as any[];
        for (const n of neighbors) {
          if (seen.has(n.id)) continue;
          seen.add(n.id);
          next.push({ ...rowToChunk(n), baseName: n.base_name, docName: n.doc_name || '', docId: n.doc_id, baseId: n.base_id, hop: h, reason: '同文档相邻片段' });
        }
      }
      // 一跳 b) 同库内其它文档，用原词/关联词再命中
      const related = db.prepare(
        `SELECT c.*, b.name AS base_name, b.user_id AS owner_id, d.name AS doc_name
         FROM knowledge_chunk c
         JOIN knowledge_base b ON b.id = c.base_id
         LEFT JOIN knowledge_doc d ON d.id = c.doc_id
         WHERE c.base_id = ? AND c.id != ? AND (${qw.map(() => 'c.content LIKE ?').join(' OR ')})
         LIMIT 2`,
      ).all(hit.baseId, hit.id, ...qw.map((w) => `%${w}%`)) as any[];
      for (const n of related) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        next.push({ ...rowToChunk(n), baseName: n.base_name, docName: n.doc_name || '', docId: n.doc_id, baseId: n.base_id, hop: h, reason: '同库相关片段' });
      }
    }
    if (next.length === 0) break;
    out.push(...next);
    frontier = next;
  }
  return out;
}

/** 可见库 id 列表（guest=全部 public；登录=自己的+public） */
function visibleBaseIds(userId: string): string[] {
  const rows = userId === 'guest'
    ? db.prepare("SELECT id FROM knowledge_base WHERE visibility = 'public'").all()
    : db.prepare("SELECT id FROM knowledge_base WHERE user_id = ? OR visibility = 'public'").all(userId);
  return (rows as any[]).map((r) => r.id);
}

/**
 * 实体导向多跳查询：
 * 1) Query 匹配实体（命中实体名/描述，或实体关联切片命中 query）；
 * 2) 返回每个命中实体的关联切片；
 * 3) 沿 kb_relation 做 BFS 扩展，最多 maxHops（可配，上限 3）级——每级关联实体的切片都取回。
 * 返回带 hop / entity / reason 的分片列表。
 */
export function entityGraphSearch(userId: string, query: string, maxHops = 3, topPerEntity = 3, onlyBaseIds?: string[]) {
  if (!query) throw new Error('query 为必填项');
  const hops = Math.min(Math.max(Number(maxHops) || 3, 1), 3); // 最多 3 级关联
  const per = Math.min(Math.max(Number(topPerEntity) || 3, 1), 10);
  const allVisible = visibleBaseIds(userId);
  const baseIds = onlyBaseIds && onlyBaseIds.length
    ? onlyBaseIds.filter((id) => allVisible.includes(id))
    : allVisible;
  if (baseIds.length === 0) return [];
  const q = query.trim();
  const placeholders = baseIds.map(() => '?').join(',');
  const out: any[] = [];
  const seen = new Set<string>();
  // 每库：实体 → 实体id / 关系邻接
  const entityIdByName: Map<string, Map<string, string>> = new Map();
  const adjacency: Map<string, Map<string, Array<{ id: string; relation: string }>>> = new Map(); // baseId -> entityId -> [{id,relation}]
  const chunkMap: Map<string, Map<string, Array<{ id: string; content: string; chunkIndex: number; docId: string; baseId: string; baseName: string; docName: string }>>> = new Map(); // baseId -> entityId -> chunks
  const baseNameById = new Map(baseIds.map((id) => [id, (db.prepare('SELECT name FROM knowledge_base WHERE id = ?').get(id) as any)?.name || '']));

  for (const baseId of baseIds) {
    const ents = db.prepare('SELECT id, name, description FROM kb_entity WHERE base_id = ?').all(baseId) as any[];
    const idx = new Map<string, string>();
    entityIdByName.set(baseId, idx);
    const adj = new Map<string, Array<{ id: string; relation: string }>>();
    adjacency.set(baseId, adj);
    const cmap = new Map<string, Array<any>>();
    chunkMap.set(baseId, cmap);
    for (const e of ents) idx.set(e.name, e.id);

    // 邻接
    const rels = db.prepare('SELECT source, target, relation FROM kb_relation WHERE base_id = ?').all(baseId) as any[];
    for (const r of rels) {
      const s = idx.get(r.source), t = idx.get(r.target);
      if (s && t) {
        if (!adj.has(s)) adj.set(s, []);
        adj.get(s)!.push({ id: t, relation: r.relation });
      }
    }
    // 实体 → 切片
    const links = db.prepare(
      `SELECT ec.entity_id, ec.chunk_id, c.content, c.chunk_index, c.doc_id
       FROM kb_entity_chunk ec
       JOIN knowledge_chunk c ON c.id = ec.chunk_id
       WHERE ec.base_id = ?`,
    ).all(baseId) as any[];
    for (const l of links) {
      const arr = cmap.get(l.entity_id) || [];
      arr.push({ id: l.chunk_id, content: l.content || '', chunkIndex: l.chunk_index, docId: l.doc_id, baseId, baseName: baseNameById.get(baseId) || '' });
      cmap.set(l.entity_id, arr);
    }
  }

  // ----- 1) 匹配种子实体 -----
  const seedEntities: Array<{ baseId: string; entityId: string; entityName: string; reason: string }> = [];
  for (const baseId of baseIds) {
    const idx = entityIdByName.get(baseId)!;
    const ents = db.prepare('SELECT id, name, description FROM kb_entity WHERE base_id = ?').all(baseId) as any[];
    for (const e of ents) {
      // 实体名被 query 完整/子串命中（实体名即唯一标识，优先）
      if (q.includes(e.name) || e.name.includes(q) || q === e.name) {
        seedEntities.push({ baseId, entityId: e.id, entityName: e.name, reason: '实体名命中' });
        continue;
      }
      // 描述命中 query 词
      if (e.description && e.description.split(/[\s,，。]+/).some((w: string) => w && q.includes(w))) {
        seedEntities.push({ baseId, entityId: e.id, entityName: e.name, reason: '实体描述命中' });
        continue;
      }
      // 实体关联切片里命中 query（宽松）
      const cmap = chunkMap.get(baseId)!.get(e.id) || [];
      if (cmap.some((c) => c.content && c.content.includes(q))) {
        seedEntities.push({ baseId, entityId: e.id, entityName: e.name, reason: '关联切片命中' });
      }
    }
  }

  // ----- 2) BFS 扩展 1..hops 级，取每级关联实体的切片 -----
  const outEntities: Array<{ baseId: string; entityId: string; entityName: string; hop: number; via?: string }> = [];
  const queue = seedEntities.map((s) => ({ ...s, hop: 1 }));
  const visitedEnt = new Set<string>(seedEntities.map((s) => `${s.baseId}:${s.entityId}`));
  while (queue.length) {
    const cur = queue.shift()!;
    outEntities.push({ baseId: cur.baseId, entityId: cur.entityId, entityName: cur.entityName, hop: cur.hop, via: cur.reason });
    if (cur.hop >= hops) continue;
    const adj = adjacency.get(cur.baseId)?.get(cur.entityId) || [];
    for (const n of adj) {
      const key = `${cur.baseId}:${n.id}`;
      if (visitedEnt.has(key)) continue;
      visitedEnt.add(key);
      const name = [...(entityIdByName.get(cur.baseId)?.keys() || [])].find((k) => entityIdByName.get(cur.baseId)!.get(k) === n.id) || '';
      queue.push({ baseId: cur.baseId, entityId: n.id, entityName: name, hop: cur.hop + 1, reason: `经「${cur.entityName} ─${n.relation}→ 」关联` });
    }
  }

  // 收集切片
  for (const e of outEntities) {
    const chunks = (chunkMap.get(e.baseId)?.get(e.entityId) || []).slice(0, per);
    for (const c of chunks) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const docName = (c.docId ? (db.prepare('SELECT name FROM knowledge_doc WHERE id = ?').get(c.docId) as any)?.name : '') || '';
      out.push({ ...c, docName, entity: e.entityName, hop: e.hop, via: e.via || '', reason: e.via || '实体关联' });
    }
  }
  return out;
}

/** 按知识库分组的多跳查询：baseIds 为空/只传 ['*'] 时查所有可见（含内置挂载）库；否则只查指定库。返回 { [baseId]: chunks[] }。 */
export function entityGraphSearchGrouped(userId: string, query: string, baseIds?: string[], maxHops = 3, topPerEntity = 3) {
  const visible = visibleBaseIds(userId);
  const targets = baseIds && baseIds.length && !baseIds.includes('*')
    ? baseIds.filter((b) => visible.includes(b))
    : visible;
  const grouped: Record<string, any[]> = {};
  for (const baseId of targets) {
    const rows = entityGraphSearch(userId, query, maxHops, topPerEntity, [baseId]);
    if (rows.length) grouped[baseId] = rows;
  }
  return grouped;
}
export function getKnowledgeGraph(userId: string, baseId: string) {
  const base = getKnowledgeBase(userId, baseId);
  const docs = listKnowledgeDocs(userId, base.id);
  const chunks = listKnowledgeChunks(userId, base.id);
  const nodes: any[] = [{ id: `b:${base.id}`, type: 'base', label: base.name, sub: base.visibility === 'public' ? '公开' : '私有' }];
  const edges: any[] = [];
  const docToChunks = new Map<string, any[]>();
  for (const c of chunks) {
    const k = c.docId || 'none';
    if (!docToChunks.has(k)) docToChunks.set(k, []);
    docToChunks.get(k)!.push(c);
  }
  for (const d of docs) {
    nodes.push({ id: `d:${d.id}`, type: 'doc', label: d.name, sub: '' });
    edges.push({ source: `b:${base.id}`, target: `d:${d.id}` });
  }
  for (const [docId, items] of docToChunks) {
    const doc = docs.find((x) => x.id === docId);
    const docNodeId = doc ? `d:${doc.id}` : `d:(无)`;
    if (!doc && !nodes.some((n) => n.id === docNodeId)) nodes.push({ id: docNodeId, type: 'doc', label: '(无归属文档)', sub: '' });
    if (!doc && !edges.some((e) => e.source === `b:${base.id}` && e.target === docNodeId)) edges.push({ source: `b:${base.id}`, target: docNodeId });
    for (const c of items) {
      const cid = `c:${c.id}`;
      nodes.push({ id: cid, type: 'chunk', label: `片 ${c.chunkIndex}`, sub: (c.content || '').slice(0, 30), content: c.content || '', docName: doc?.name || '' });
      edges.push({ source: docNodeId, target: cid });
    }
  }
  return { base, nodes, edges };
}

// ================= 实体关系图谱（抽取 + 融合 + 展示） =================

const EXTRACT_SYSTEM = `你是「知识库实体抽取与关系融合」引擎。
你要从给定的知识分片中抽取「实体（名称/描述）和实体间关系」，并与「已有实体图谱」融合。

输出必须是严格 JSON，不要输出任何其它文字或 markdown：
{"entities":[{"name":"实体名","description":"一句话描述"}],"relations":[{"source":"实体A","target":"实体B","relation":"关系短语"}],"chunks":[{"chunkId":"cid","entityNames":["本分片提到的实体名"]}]}

规则：
- 实体 name 是唯一标识。若与「已有实体」同名，必须复用该 name，并取两者中更完整准确的描述融合。
- relation 的 source/target 必须用实体 name。
- 只抽取文档里确实描述、对回答案有帮助的事实与关系；不要捏造。
- 若某实体/关系在已有图谱中已被更完整覆盖，可保留即可；新信息则补充或修正。
- chunks 里每个 chunkId 列出该分片贡献/关联到的实体名（用于点击实体回溯原文切片）。`;

/** 获得当前主体图谱快照（供增量融合时作为 LLM 输入） */
function graphSnapshot(baseId: string): { entities: Array<{ name: string; description: string }>; relations: Array<{ source: string; target: string; relation: string }> } {
  const entities = (db.prepare('SELECT name, description FROM kb_entity WHERE base_id = ?').all(baseId) as any[]).map((r) => ({ name: r.name, description: r.description || '' }));
  const relations = (db.prepare('SELECT source, target, relation FROM kb_relation WHERE base_id = ?').all(baseId) as any[]).map((r) => ({ source: r.source, target: r.target, relation: r.relation }));
  return { entities, relations };
}

function parseJsonOf(text: string): any {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}

/** 增量提取实体图谱的模型解析链：
 *  ① 调用方显式指定（设置页「图谱抽取模型」下发）→ ② 全局默认模型（is_default=1 的 llm，通常是 agnes 云端模型）
 *  → ③ null = 走本地 Ollama 兜底。 */
function resolveGraphExtractLlm(userId: string, prefer?: { platformId?: string; modelId?: string }): { platform: any; model: any } | null {
  void userId;
  const candidates: Array<{ pid: string; mid: string }> = [];
  if (prefer?.platformId && prefer?.modelId) candidates.push({ pid: prefer.platformId, mid: prefer.modelId });
  // 兜底的全局默认模型只认「可见」的：用户把模型/平台隐藏后不该再被自动挑中。
  // 上面的候选①是设置页显式下发的模型，不受可见性限制（用户显式选过）。
  const def = db
    .prepare(`SELECT m.id, m.platform_id FROM model m JOIN platform p ON p.id = m.platform_id WHERE m.type = 'llm' AND m.enabled = 1 AND m.visible = 1 AND p.llm_enabled = 1 AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL}) ORDER BY ${modelPriorityOrderSql('m')}, m.is_default DESC, m.created_at DESC LIMIT 1`)
    .get() as { id: string; platform_id: string } | undefined;
  if (def) candidates.push({ pid: def.platform_id, mid: def.id });
  for (const c of candidates) {
    const p = db.prepare('SELECT * FROM platform WHERE id = ?').get(c.pid) as any;
    const m = db.prepare('SELECT * FROM model WHERE id = ?').get(c.mid) as any;
    if (p && m && m.enabled) return { platform: p, model: m };
  }
  return null;
}

/** 用解析出的云端模型发一次抽取请求；失败返回 null（由调用方回退本地 Ollama） */
async function graphChatViaLlm(llm: { platform: any; model: any }, system: string, user: string, maxTokens: number): Promise<string | null> {
  try {
    const platform = {
      id: llm.platform.id,
      name: llm.platform.name,
      protocol: llm.platform.protocol || 'openai',
      apiUrl: llm.platform.api_url,
      headers: (() => { try { return JSON.parse(llm.platform.headers_json || '{}'); } catch { return {}; } })(),
    };
    const model = {
      id: llm.model.id,
      platformId: llm.model.platform_id,
      modelId: llm.model.model_id,
      alias: llm.model.alias,
      type: llm.model.type || 'llm',
      contextWindow: llm.model.context_window || DEFAULT_CONTEXT_WINDOW,
      capabilities: (() => { try { return JSON.parse(llm.model.capabilities_json || '[]'); } catch { return []; } })(),
    };
    const client = new LlmClient(platform as any, model as any);
    const r = await client.chat(
      [
        { id: 'sys', conversationId: '', role: 'system', content: system, createdAt: 0 },
        { id: 'u', conversationId: '', role: 'user', content: user, createdAt: 0 },
      ],
      { temperature: 0.2, maxTokens },
    );
    const content = String(r.delta?.content || r.delta?.reasoningContent || '').trim();
    return content || null;
  } catch {
    return null;
  }
}

/** 增量提取实体图谱：对未处理文档的分片抽取 + 与已有图谱融合。
 *  模型链：设置下发的图谱抽取模型 → 全局默认模型（云端）→ 本地 Ollama 兜底。 */
export async function extractEntityGraph(
  userId: string,
  baseId: string,
  prefer?: { platformId?: string; modelId?: string },
): Promise<{ ok: boolean; processed: number; error?: string }> {
  const base = getKnowledgeBase(userId, baseId);
  const unprocessed = db.prepare(
    'SELECT id FROM knowledge_doc WHERE base_id = ? AND id NOT IN (SELECT doc_id FROM kb_processed_doc WHERE base_id = ?)',
  ).all(base.id, baseId) as any[];
  if (unprocessed.length === 0) return { ok: true, processed: 0 };
  const ts = now();
  const llm = resolveGraphExtractLlm(userId, prefer);
  let fused = graphSnapshot(baseId);
  let processed = 0;
  for (const doc of unprocessed) {
    const docId = doc.id;
    const chunks = db.prepare('SELECT id, chunk_index, content FROM knowledge_chunk WHERE doc_id = ? ORDER BY chunk_index ASC').all(docId) as any[];
    for (const c of chunks) {
      const prompt =
        `现有实体图谱（JSON）：\n${JSON.stringify(fused)}\n\n---\n\n新的知识分片（chunkId=${c.id}）：\n${c.content}`;
      let content = llm ? await graphChatViaLlm(llm, EXTRACT_SYSTEM, prompt, 1600) : null;
      if (!content) {
        // 云端不可用/未配置 → 本地 Ollama 兜底（保持旧行为）
        const res = await ollamaChat(
          [{ role: 'system', content: EXTRACT_SYSTEM }, { role: 'user', content: prompt }],
          { temperature: 0.2, maxTokens: 1200 },
        );
        content = res?.content || '';
      }
      if (!content) {
        return { ok: false, processed, error: llm ? '云端模型请求失败且本地 Ollama 不可用，无法抽取实体图谱' : 'Ollama 不可用或无 chat 模型，无法抽取实体图谱' };
      }
      const parsed = parseJsonOf(content);
      if (parsed && Array.isArray(parsed.entities)) {
        // 融合：以解析结果为新的 fused（模型已按规则与 old 融合）
        fused = {
          entities: parsed.entities.map((e: any) => ({ name: String(e?.name || '').trim(), description: String(e?.description || '').trim() })).filter((e: any) => e.name),
          relations: (Array.isArray(parsed.relations) ? parsed.relations : []).map((r: any) => ({ source: String(r?.source || '').trim(), target: String(r?.target || '').trim(), relation: String(r?.relation || '').trim() })).filter((r: any) => r.source && r.target),
        };
        // 记录本分片关联实体
        const chunkEntities = (Array.isArray(parsed.chunks) ? parsed.chunks : [])
          .filter((x: any) => x?.chunkId === c.id && Array.isArray(x.entityNames))
          .flatMap((x: any) => x.entityNames as string[]);
        applyFusedGraphToDb(baseId, fused, c.id, chunkEntities);
      }
    }
    db.prepare('INSERT OR REPLACE INTO kb_processed_doc (doc_id, base_id, extracted_at) VALUES (?, ?, ?)').run(docId, baseId, ts);
    processed++;
  }
  return { ok: true, processed };
}

/** 一次性重建实体↔切片关联（修复历史遗留 / 增量异常）：不跑 LLM，按现有实体名在分片文本中的包含关系重连整库。 */
export function reconcileEntityLinks(userId: string, baseId: string): { entities: number; links: number } {
  const base = getKnowledgeBase(userId, baseId);
  applyFusedGraphToDb(base.id, graphSnapshot(base.id));
  const entities = (db.prepare('SELECT COUNT(*) AS c FROM kb_entity WHERE base_id = ?').get(base.id) as any).c;
  const links = (db.prepare('SELECT COUNT(*) AS c FROM kb_entity_chunk WHERE base_id = ?').get(base.id) as any).c;
  return { entities, links };
}

/** 把融合后的图谱写入 DB（增量安全版）：
 *  - 实体按 (base_id, name) 幂等 upsert，保持 id 稳定，避免旧分片的实体↔切片关联因 id 重生成而悬空；
 *  - 关系按累积 fused 幂等重建（fused 含历史，先删后插去重，不影响切片关联表）；
 *  - 实体↔切片关联：增量模式只重建「当前分片」的 link，保留其它分片（修此前整库 DELETE 导致的旧关联丢失）；
 *    全量模式（无 chunkId）才清空整库 link 后按文本包含重建。 */
export function applyFusedGraphToDb(baseId: string, fused: { entities: any[]; relations: any[] }, chunkId?: string, chunkEntities?: string[]) {
  const ts = now();
  const names = new Set<string>();
  const idByName = new Map<string, string>();

  const getEnt = db.prepare('SELECT id, description FROM kb_entity WHERE base_id = ? AND name = ?');
  const updEnt = db.prepare('UPDATE kb_entity SET description = ?, updated_at = ? WHERE id = ?');
  const insEnt = db.prepare('INSERT INTO kb_entity (id, base_id, name, description, updated_at) VALUES (?, ?, ?, ?, ?)');
  for (const e of fused.entities) {
    names.add(e.name);
    const existing = getEnt.get(baseId, e.name) as { id: string; description: string | null } | undefined;
    if (existing) {
      idByName.set(e.name, existing.id);
      // 仅当模型给出新描述时更新，避免省略字段把已有描述清空
      if (e.description && e.description !== existing.description) updEnt.run(e.description, ts, existing.id);
    } else {
      const id = uuid();
      idByName.set(e.name, id);
      insEnt.run(id, baseId, e.name, e.description || null, ts);
    }
  }

  const insRel = db.prepare('INSERT INTO kb_relation (id, base_id, source, target, relation, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const relKeys = new Set<string>();
  const relRows: Array<[string, string, string, string, string]> = [];
  for (const r of fused.relations) {
    if (!names.has(r.source) || !names.has(r.target)) continue;
    const key = `${r.source}\u0000${r.target}\u0000${r.relation}`;
    if (relKeys.has(key)) continue;
    relKeys.add(key);
    relRows.push([uuid(), baseId, r.source, r.target, r.relation]);
  }
  // 关系整库重建（fused 累积，含全部历史关系），不影响 entity_chunk
  db.prepare('DELETE FROM kb_relation WHERE base_id = ?').run(baseId);
  for (const [id, b, s, t, rel] of relRows) insRel.run(id, b, s, t, rel, ts);

  const insLink = db.prepare('INSERT OR IGNORE INTO kb_entity_chunk (entity_id, chunk_id, base_id) VALUES (?, ?, ?)');
  if (chunkId) {
    // 增量：只重建当前分片的 link，保留其它分片
    db.prepare('DELETE FROM kb_entity_chunk WHERE base_id = ? AND chunk_id = ?').run(baseId, chunkId);
    for (const name of chunkEntities ?? []) {
      const eid = idByName.get(name);
      if (eid) insLink.run(eid, chunkId, baseId);
    }
  } else {
    // 全量重建：清空后按实体名在分片文本中的包含关系重连
    db.prepare('DELETE FROM kb_entity_chunk WHERE base_id = ?').run(baseId);
    const ents = db.prepare('SELECT id, name FROM kb_entity WHERE base_id = ?').all(baseId) as any[];
    const chunks = db.prepare('SELECT id, content FROM knowledge_chunk WHERE base_id = ?').all(baseId) as any[];
    for (const ent of ents) {
      for (const c of chunks) {
        if ((c.content || '').includes(ent.name)) insLink.run(ent.id, c.id, baseId);
      }
    }
  }
}

/** 读取实体关系图谱（用于前端展示）：nodes=实体，edges=关系，每个实体携带其来源切片。 */
export function getEntityGraph(userId: string, baseId: string): { entities: any[]; relations: any[]; chunks: any[] } {
  const base = getKnowledgeBase(userId, baseId);
  const entities = (db.prepare('SELECT id, name, description FROM kb_entity WHERE base_id = ? ORDER BY name').all(base.id) as any[]).map((r: any) => ({ id: r.id, name: r.name, description: r.description || '' }));
  // 每个实体关联的来源切片 id
  const links = db.prepare(
    'SELECT ec.entity_id, ec.chunk_id FROM kb_entity_chunk ec WHERE ec.base_id = ?',
  ).all(base.id) as any[];
  const id2chunks = new Map<string, string[]>();
  for (const l of links) {
    const arr = id2chunks.get(l.entity_id) || [];
    arr.push(l.chunk_id);
    id2chunks.set(l.entity_id, arr);
  }
  for (const e of entities) (e as any).chunkIds = id2chunks.get(e.id) || [];
  const relations = (db.prepare('SELECT source, target, relation FROM kb_relation WHERE base_id = ? ORDER BY source').all(base.id) as any[]).map((r) => ({ source: r.source, target: r.target, relation: r.relation }));
  const chunks = (db.prepare('SELECT id, chunk_index, content, doc_id FROM knowledge_chunk WHERE base_id = ? ORDER BY chunk_index ASC').all(base.id) as any[]).map((r) => ({ id: r.id, chunkIndex: r.chunk_index, content: r.content || '', docId: r.doc_id }));
  return { entities, relations, chunks };
}

// chunkText 见 ./kb-chunk.ts（结构化切分：代码块整体不拆 / 标题成边界 / 长度为兜底），
// 与服务端调用点（文档入库 addKnowledgeDoc、说明文档 seedGuideDocs）保持一致；
// 跨包镜像 packages/core/src/kb/local-knowledge.ts 同步该算法。
