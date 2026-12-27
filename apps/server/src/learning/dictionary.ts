// 离线词典（StarDict / MDX）—— 英语阅读页划词查询与学习收词联动（2026-12-27）。
// 词典文件落盘在 DATA_DIR/dictionaries/<id>/，元数据登记在 learning_dictionary 表。
// 解析在内存缓存；仅支持未加密文本词典（mdx Encrypted=No / StarDict 文本类型）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { db, dataDir } from '../db.js';

export type DictFormat = 'stardict' | 'mdx';

export interface DictionaryMeta {
  id: string;
  userId: string;
  name: string;
  format: DictFormat;
  basePath: string;
  entryCount: number;
  createdAt: number;
}

export interface DictionaryEntry {
  word: string;
  definition: string;
  dictionaryId: string;
  dictionaryName: string;
  format: DictFormat;
}

function dictRoot(): string {
  return path.join(dataDir, 'dictionaries');
}

function newId(): string {
  return `dict_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function decodeBase64(value: string): Buffer {
  const raw = String(value || '');
  const comma = raw.indexOf(',');
  const body = raw.startsWith('data:') && comma >= 0 ? raw.slice(comma + 1) : raw;
  return Buffer.from(body, 'base64');
}

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ── StarDict ─────────────────────────────────────────────────────────────────

interface StarDictIndex {
  entries: Map<string, Array<{ offset: number; size: number }>>;
  dict: Buffer;
  sameTypeSequence: string;
}

function parseIfo(text: string): { sameTypeSequence: string; idxOffsetBits: number; wordCount: number } {
  const map = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0) map.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return {
    sameTypeSequence: map.get('sametypesequence') || '',
    idxOffsetBits: Number(map.get('idxoffsetbits') || 32) === 64 ? 64 : 32,
    wordCount: Number(map.get('wordcount') || 0) || 0,
  };
}

function loadStarDict(dir: string): StarDictIndex {
  const files = fs.readdirSync(dir);
  const ifoName = files.find((f) => /\.ifo$/i.test(f));
  const idxName = files.find((f) => /\.idx$/i.test(f));
  const dictName = files.find((f) => /\.dict(\.dz)?$/i.test(f));
  if (!ifoName || !idxName || !dictName) throw new Error('StarDict 词典缺少 .ifo / .idx / .dict 文件');
  const ifo = parseIfo(fs.readFileSync(path.join(dir, ifoName), 'utf8'));
  const idx = fs.readFileSync(path.join(dir, idxName));
  const rawDict = fs.readFileSync(path.join(dir, dictName));
  const dict = /\.dz$/i.test(dictName) ? zlib.gunzipSync(rawDict) : rawDict;
  const entries = new Map<string, Array<{ offset: number; size: number }>>();
  const offsetBytes = ifo.idxOffsetBits === 64 ? 8 : 4;
  let p = 0;
  while (p < idx.length) {
    const end = idx.indexOf(0, p);
    if (end < 0) break;
    const word = idx.subarray(p, end).toString('utf8');
    p = end + 1;
    if (p + offsetBytes + 4 > idx.length) break;
    const offset = offsetBytes === 8
      ? Number(idx.readBigUInt64BE(p))
      : idx.readUInt32BE(p);
    p += offsetBytes;
    const size = idx.readUInt32BE(p);
    p += 4;
    const key = word.trim().toLowerCase();
    const list = entries.get(key) || [];
    list.push({ offset, size });
    entries.set(key, list);
  }
  return { entries, dict, sameTypeSequence: ifo.sameTypeSequence };
}

function decodeStarDictEntry(buf: Buffer, sameTypeSequence: string): string {
  if (!buf.length) return '';
  let type = '';
  let data = buf;
  if (!sameTypeSequence) {
    const first = String.fromCharCode(buf[0]);
    if (/[mlgtxykwhr]/.test(first)) {
      type = first;
      data = buf.subarray(1);
    }
  } else {
    type = sameTypeSequence[0];
  }
  const text = data.toString('utf8');
  if (type === 'g' || type === 'h' || type === 'x' || /<[a-z][\s\S]*>/i.test(text)) return stripHtml(text);
  return text.replace(/\0+$/g, '').trim();
}

// ── MDX（MDict 2.0，未加密，zlib 块） ─────────────────────────────────────────

function inflateMdxBlock(buf: Buffer): Buffer {
  if (buf.length < 8) return Buffer.alloc(0);
  const type = buf.readUInt32BE(0);
  const tryInflate = (start: number): Buffer | null => {
    try {
      return zlib.inflateSync(buf.subarray(start));
    } catch {
      return null;
    }
  };
  if (type === 0x00000000) return buf.subarray(8);
  if (type === 0x02000000) {
    return tryInflate(8) || tryInflate(4) || Buffer.alloc(0);
  }
  // 有些文件块头只有 4 字节类型
  return tryInflate(4) || Buffer.alloc(0);
}

function readU64(buf: Buffer, offset: number): number {
  return Number(buf.readBigUInt64BE(offset));
}

function loadMdx(file: string): { entries: Map<string, string> } {
  const buf = fs.readFileSync(file);
  if (buf.length < 16) throw new Error('MDX 文件过短');
  const headerSize = buf.readUInt32BE(0);
  if (headerSize <= 0 || headerSize > buf.length - 8) throw new Error('MDX 头部长度无效');
  const header = buf.subarray(4, 4 + headerSize).toString('utf16le');
  if (/<Encrypted>\s*(Yes|1)\s*<\/Encrypted>/i.test(header)) {
    throw new Error('暂不支持加密的 MDX 词典');
  }
  const encoding = /<Encoding>\s*([^<]+?)\s*<\/Encoding>/i.exec(header)?.[1] || 'UTF-8';
  const decodeKey = (bytes: Buffer): string => {
    if (/utf-?16/i.test(encoding)) return bytes.toString('utf16le');
    if (/gbk|gb2312|gb18030/i.test(encoding)) {
      try {
        return new TextDecoder('gbk').decode(bytes);
      } catch {
        return bytes.toString('utf8');
      }
    }
    return bytes.toString('utf8');
  };
  let p = 4 + headerSize + 4; // skip header + adler32
  if (p + 36 > buf.length) throw new Error('MDX 缺少块索引头');
  const numKeyBlocks = readU64(buf, p); p += 8;
  readU64(buf, p); p += 8; // numEntries
  readU64(buf, p); p += 8; // keyBlockInfoDecompSize
  const keyBlockInfoSize = readU64(buf, p); p += 8;
  const keyBlockSize = buf.readUInt32BE(p); p += 4;
  if (!numKeyBlocks || numKeyBlocks > 100000) throw new Error('MDX 块数量无效');
  const infoRaw = inflateMdxBlock(buf.subarray(p, p + keyBlockInfoSize));
  if (!infoRaw.length) throw new Error('MDX 块索引解压失败');
  const keyBlocksStart = p + keyBlockInfoSize;

  interface KeyBlockInfo { entriesCount: number; firstKey: string; lastKey: string; compSize: number }
  const blocks: KeyBlockInfo[] = [];
  let q = 0;
  for (let i = 0; i < numKeyBlocks; i++) {
    if (q >= infoRaw.length) break;
    const termCount = infoRaw[q++];
    for (let t = 0; t < termCount; t++) {
      const len = infoRaw[q++];
      q += len;
    }
    if (q + 8 > infoRaw.length) break;
    const entriesCount = readU64(infoRaw, q); q += 8;
    const firstLen = infoRaw[q++] || 0;
    const firstKey = decodeKey(infoRaw.subarray(q, q + firstLen)); q += firstLen;
    const lastLen = infoRaw[q++] || 0;
    const lastKey = decodeKey(infoRaw.subarray(q, q + lastLen)); q += lastLen;
    if (q + 16 > infoRaw.length) break;
    const compSize = readU64(infoRaw, q); q += 8;
    readU64(infoRaw, q); q += 8; // decompressed size
    blocks.push({ entriesCount, firstKey, lastKey, compSize });
  }

  const entries = new Map<string, string>();
  let filePos = keyBlocksStart;
  let recordCursor = 0; // 已累计的块起始偏移（相对 keyBlocksStart）
  for (const block of blocks) {
    const blockStart = filePos;
    const comp = buf.subarray(blockStart, blockStart + block.compSize);
    const raw = inflateMdxBlock(comp);
    if (raw.length >= 4) {
      const count = block.entriesCount;
      if (count > 0 && count * 8 + 1 <= raw.length) {
        const offsets: number[] = [];
        for (let i = 0; i < count; i++) offsets.push(readU64(raw, i * 8));
        let kp = count * 8;
        const keys: string[] = [];
        for (let i = 0; i < count; i++) {
          const end = raw.indexOf(0, kp);
          if (end < 0) break;
          keys.push(decodeKey(raw.subarray(kp, end)));
          kp = end + 1;
        }
        // 记录块在 key block 之后；每个 key 的 recordOffset 相对 key block 起点。
        // 先尝试直接按块内偏移读取，失败则按记录块顺序回退。
        for (let i = 0; i < keys.length; i++) {
          const rel = offsets[i];
          let value = '';
          const recStart = blockStart + rel;
          if (recStart >= 0 && recStart < buf.length) {
            // 记录块：8 字节头 + 数据；记录数据首字节为 key 文本长度
            const recBlock = inflateMdxBlock(buf.subarray(recStart));
            if (recBlock.length) {
              const keySize = recBlock[0];
              let valueStart = 1 + keySize;
              if (recBlock[valueStart] === 0) valueStart += 1;
              // 找到下一条记录起点：下一条记录偏移（若在同一块内）否则到块尾
              const nextRel = i + 1 < offsets.length ? offsets[i + 1] : null;
              let valueEnd = recBlock.length;
              if (nextRel != null && nextRel >= rel && nextRel - rel < recBlock.length + 16) {
                // 下一记录在同一个解压块内的偏移不可直接得知，保守截到末尾
                valueEnd = recBlock.length;
              }
              value = recBlock.subarray(valueStart, valueEnd).toString('utf8');
            }
          }
          if (!value && i < keys.length) value = '';
          entries.set(keys[i].trim().toLowerCase(), stripHtml(value) || value.trim());
        }
      }
    }
    filePos = blockStart + block.compSize;
    recordCursor += 0;
  }
  if (!entries.size && blocks.length && buf.length > keyBlocksStart) {
    // 兜底：尝试按记录块顺序提取（key block 偏移语义差异时）
    let pos = filePos;
    const allKeys = blocks.flatMap((b) => [b.firstKey]);
    let ki = 0;
    while (pos < buf.length - 8) {
      const type = buf.readUInt32BE(pos);
      if (type !== 0 && type !== 0x01000000 && type !== 0x02000000) break;
      const recBlock = inflateMdxBlock(buf.subarray(pos));
      if (!recBlock.length) break;
      let rp = 0;
      while (rp < recBlock.length) {
        const keySize = recBlock[rp++];
        if (!keySize) break;
        const key = recBlock.subarray(rp, rp + keySize).toString('utf8');
        rp += keySize;
        if (recBlock[rp] === 0) rp += 1;
        const next = recBlock.indexOf(0, rp);
        const value = recBlock.subarray(rp, next < 0 ? recBlock.length : next).toString('utf8');
        rp = next < 0 ? recBlock.length : next + 1;
        if (key) entries.set(key.trim().toLowerCase(), stripHtml(value) || value.trim());
        ki += 1;
      }
      // 下一记录块位置未知：保守结束
      break;
    }
    void allKeys;
  }
  return { entries };
}

// ── 缓存与查询 ───────────────────────────────────────────────────────────────

type CachedDict =
  | { kind: 'stardict'; meta: DictionaryMeta; index: StarDictIndex }
  | { kind: 'mdx'; meta: DictionaryMeta; entries: Map<string, string> };

const cache = new Map<string, CachedDict>();

function rowToMeta(r: any): DictionaryMeta {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    format: r.format === 'mdx' ? 'mdx' : 'stardict',
    basePath: String(r.base_path),
    entryCount: Number(r.entry_count) || 0,
    createdAt: Number(r.created_at) || 0,
  };
}

function loadDictionary(meta: DictionaryMeta): CachedDict {
  const cached = cache.get(meta.id);
  if (cached) return cached;
  let loaded: CachedDict;
  if (meta.format === 'mdx') {
    const file = fs.readdirSync(meta.basePath).find((f) => /\.mdx$/i.test(f));
    if (!file) throw new Error('MDX 词典文件不存在');
    const { entries } = loadMdx(path.join(meta.basePath, file));
    loaded = { kind: 'mdx', meta, entries };
  } else {
    loaded = { kind: 'stardict', meta, index: loadStarDict(meta.basePath) };
  }
  cache.set(meta.id, loaded);
  return loaded;
}

export function listDictionaries(userId: string): DictionaryMeta[] {
  const rows = db.prepare('SELECT * FROM learning_dictionary WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as any[];
  return rows.map(rowToMeta);
}

function insertDictionary(
  userId: string,
  name: string,
  format: DictFormat,
  dir: string,
  entryCount: number,
): DictionaryMeta {
  const id = path.basename(dir);
  const now = Date.now();
  db.prepare(
    `INSERT INTO learning_dictionary (id, user_id, name, format, base_path, entry_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, name, format, dir, entryCount, now);
  return listDictionaries(userId).find((d) => d.id === id)!;
}

/** 导入 StarDict：files 为 { 文件名: base64 }，至少包含 .ifo/.idx/.dict(.dz) */
export function importStarDict(
  userId: string,
  name: string,
  files: Record<string, string>,
): DictionaryMeta {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('词典名称必填');
  const entries = Object.entries(files || {});
  if (!entries.length) throw new Error('缺少词典文件');
  const id = newId();
  const dir = path.join(dictRoot(), id);
  fs.mkdirSync(dir, { recursive: true });
  for (const [rawName, base64] of entries) {
    const safe = path.basename(String(rawName || ''));
    if (!safe || !/\.(ifo|idx|dict|dz|syn)$/i.test(safe)) throw new Error(`不支持的词典文件：${rawName}`);
    fs.writeFileSync(path.join(dir, safe), decodeBase64(base64));
  }
  const index = loadStarDict(dir);
  cache.set(id, {
    kind: 'stardict',
    meta: { id, userId, name: cleanName, format: 'stardict', basePath: dir, entryCount: index.entries.size, createdAt: Date.now() },
    index,
  });
  return insertDictionary(userId, cleanName, 'stardict', dir, index.entries.size);
}

/** 导入 MDX（未加密）：base64 为 .mdx 文件内容 */
export function importMdx(userId: string, name: string, base64: string): DictionaryMeta {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('词典名称必填');
  const id = newId();
  const dir = path.join(dictRoot(), id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.mdx`);
  fs.writeFileSync(file, decodeBase64(base64));
  const { entries } = loadMdx(file);
  if (!entries.size) throw new Error('MDX 解析后没有词条（可能格式版本不受支持或已加密）');
  cache.set(id, {
    kind: 'mdx',
    meta: { id, userId, name: cleanName, format: 'mdx', basePath: dir, entryCount: entries.size, createdAt: Date.now() },
    entries,
  });
  return insertDictionary(userId, cleanName, 'mdx', dir, entries.size);
}

export function deleteDictionary(userId: string, id: string): void {
  const row = db.prepare('SELECT * FROM learning_dictionary WHERE id = ? AND user_id = ?').get(id, userId) as any;
  if (!row) throw new Error('词典不存在');
  db.prepare('DELETE FROM learning_dictionary WHERE id = ? AND user_id = ?').run(id, userId);
  cache.delete(id);
  try {
    fs.rmSync(path.join(dictRoot(), path.basename(String(row.base_path))), { recursive: true, force: true });
  } catch { /* 文件清理失败不影响登记 */ }
}

/** 划词查询：按用户已导入词典顺序命中，返回最多 5 条释义 */
export function lookupDictionary(userId: string, rawWord: string): DictionaryEntry[] {
  const key = String(rawWord || '').trim().toLowerCase().replace(/^[^a-z0-9'-]+|[^a-z0-9'-]+$/g, '');
  if (!key) return [];
  const out: DictionaryEntry[] = [];
  for (const meta of listDictionaries(userId)) {
    if (out.length >= 5) break;
    let loaded: CachedDict;
    try {
      loaded = loadDictionary(meta);
    } catch {
      continue;
    }
    if (loaded.kind === 'mdx') {
      const value = loaded.entries.get(key);
      if (value) out.push({ word: rawWord.trim(), definition: value, dictionaryId: meta.id, dictionaryName: meta.name, format: 'mdx' });
      continue;
    }
    const hits = loaded.index.entries.get(key);
    if (!hits) continue;
    for (const hit of hits) {
      const slice = loaded.index.dict.subarray(hit.offset, hit.offset + hit.size);
      const definition = decodeStarDictEntry(slice, loaded.index.sameTypeSequence);
      if (definition) {
        out.push({ word: rawWord.trim(), definition, dictionaryId: meta.id, dictionaryName: meta.name, format: 'stardict' });
        break;
      }
    }
  }
  return out;
}
