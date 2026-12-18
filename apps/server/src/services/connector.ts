// 多数据源连接器层（P1.2）：统一 Connector 接口 + 按类型实现 + 连接池缓存。
// 所有外部数据库连接与查询收敛在 server 进程内（Web 端无 shell 跑不了驱动），三端前端只调 API。
// 只读约束：连接器层面尽力强制（PG 会话只读 / SQLite readonly 连接），SQL 文本级护栏在路由层（sql-guard）。
import fs from 'node:fs';
import path from 'path';
import { createRequire } from 'node:module';
import { encrypt, decrypt } from '../utils/crypto.js';
import { dataDir } from '../db.js';
import { productDatabaseFileName } from '../product-mode.js';
import { getExecutionProfile, isHostedNetworkProfile, type ExecutionProfile } from '../execution-profile.js';
import type { DialectType } from './dialect.js';
import { ElasticConnector, MongoConnector } from './doc-connectors.js';
import { assertHostedRemoteTargetAllowed } from './outbound-url.js';
import { currentRequestExecutionProfile } from './request-provenance.js';

/**
 * SQLite 文件数据源的驱动探测（connector 专用，与主库 sqlite-driver 同源）：
 * better-sqlite3 可用 → 原生（readonly 透传驱动层禁写）；
 * 不可用且只读 → sql.js（WASM）整文件读进内存，**物理不落盘** —— 移动端项目库
 * （强制 readonly）因此可用，ontology 内置本体得以在手机上生成。
 * 不可用且需要可写 → 抛错拒绝：sql.js 是内存库，静默回退会假装写成功实则丢数据。
 */
async function openSqliteFile(file: string, readonly: boolean): Promise<import('./sqlite-driver.js').YzSqliteDb> {
  const { openSqlite } = await import('./sqlite-driver.js');
  const res = await openSqlite(file, { readonly });
  if (res.driver === 'sql.js' && !readonly) {
    try { res.db.close(); } catch { /* ignore */ }
    throw new Error(
      '可写 SQLite 数据源需要原生 better-sqlite3 驱动，当前运行环境（移动端内嵌后端）未内置；只读数据源不受影响',
    );
  }
  // 主库连接在 db.ts 里加载了 sqlite-vec。项目库连接是独立的 better-sqlite3
  // 实例，也必须加载扩展，否则读到 memory_vec 虚拟表时会报 no such module: vec0。
  if (res.driver === 'better-sqlite3' && res.db.loadExtension) {
    try {
      const require = createRequire(import.meta.url);
      const sqliteVec = require('sqlite-vec') as { getLoadablePath(): string };
      res.db.loadExtension(sqliteVec.getLoadablePath());
    } catch {
      // 向量扩展缺失时保持关键词检索降级，不阻断普通 SQLite 数据源。
    }
  }
  return res.db;
}

export type DataSourceType = DialectType | 'project' | 'mongo' | 'elasticsearch';

export const DATASOURCE_TYPES: readonly DataSourceType[] = [
  'mysql', 'postgres', 'dm', 'oracle', 'sqlite', 'project', 'mongo', 'elasticsearch',
];

export type RunParam = string | number | boolean | null;

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  latencyMs: number;
}

/** 参数化执行入参：SQL 母语占位符 + 值数组（顺序对应）。 */
export interface ParamQueryResult extends QueryResult {
  paramCount: number;
}

export interface WriteExecutionResult {
  affectedRows: number;
  latencyMs: number;
}

/** 方言占位符形态：sqlite/mysql 用 `?`，postgres 用 `$1/$2…`，oracle/dm 拼参数化不支持 */
export type ParamStyle = '?' | 'pg' | 'none';

export interface SchemaColumn {
  name: string;
  type: string;
  pk: boolean;
  nullable: boolean;
  comment?: string;
}

export interface SchemaTable {
  name: string;
  kind: 'table' | 'view';
  comment?: string;
  columns: SchemaColumn[];
}

export interface TestResult {
  ok: boolean;
  latencyMs: number;
  version?: string;
  error?: string;
}

export interface Connector {
  readonly type: DataSourceType;
  test(): Promise<TestResult>;
  query(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult>;
  /** 参数绑定执行。params 按 SQL 内占位符顺序一一对应（? 或 pg $n）。不支持时抛可读错误。 */
  queryParam(sql: string, params: RunParam[], opts?: { maxRows?: number; timeoutMs?: number }): Promise<ParamQueryResult>;
  /** 在独立事务中执行单条 DML；rollback=true 用于预检，提交/回滚后均释放连接。 */
  executeWrite?(sql: string, params: RunParam[], opts: { rollback: boolean; timeoutMs?: number }): Promise<WriteExecutionResult>;
  schemaInfo(): Promise<SchemaTable[]>;
  close(): void;
}

// ===== 行工具 =====

export interface DataSourceRow {
  id: string;
  user_id: string;
  name: string;
  type: string;
  host: string | null;
  port: number | null;
  database: string | null;
  service_name: string | null;
  file_path: string | null;
  username: string | null;
  password_enc: string | null;
  options_json: string | null;
  readonly: number;
  allow_write: number;
  /** 2.3b 写权限打开时刻（ms）；15 分钟窗口过期即视为关闭。NULL = 从未打开 */
  write_enabled_at: number | null;
  builtin: number;
  status: string;
  last_error: string | null;
  last_test_at: number | null;
  schema_synced_at: number | null;
  table_count: number | null;
  created_at: number;
  updated_at: number;
}

export function parseOptions(row: DataSourceRow): Record<string, unknown> {
  try {
    return JSON.parse(row.options_json || '{}');
  } catch {
    return {};
  }
}

export function getPassword(row: DataSourceRow): string | null {
  if (!row.password_enc) return null;
  try {
    return decrypt(row.password_enc);
  } catch {
    return null;
  }
}

export function encryptPassword(plain: string): string {
  return encrypt(plain);
}

function maskError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // 防止连接串里的密码泄进错误信息
  return msg.replace(/:\/\/[^:]+:[^@]+@/g, '://***:***@');
}

const DEFAULT_MAX_ROWS = 500;
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * MySQL/PG 行数上限下推：把任意 SELECT 包成派生表加 LIMIT，避免大表全量拉回内存。
 * 已含 LIMIT/FETCH/ROWNUM（宽松全文判断）或非 SELECT（WITH 起头的 CTE 在 MySQL 派生表内兼容性差）时不包，
 * 此时仍由结果集截断兜底。
 */
function withRowCap(sql: string, maxRows: number): string {
  if (maxRows <= 0) return sql;
  if (/limit\s+\d|fetch\s+(first|next)|rownum/i.test(sql)) return sql;
  if (!/^\s*select\b/i.test(sql)) return sql;
  return `SELECT * FROM (${sql}) _yz_cap LIMIT ${maxRows + 1}`;
}

// ===== 项目库 / SQLite（better-sqlite3，同步接口）=====

class SqliteLikeConnector implements Connector {
  readonly type: DataSourceType;
  /** 惰性连接：better-sqlite3 缺失时 openSqliteFile 走 sql.js（WASM 加载是异步的），
   *  而 Connector 接口的方法全部 async —— 首次调用时 ensureInit() 一次打开，后续复用。 */
  private conn: import('./sqlite-driver.js').YzSqliteDb | null = null;
  private initPromise: Promise<void> | null = null;
  private disposed = false;
  private readonly readonly: boolean;

  constructor(type: DataSourceType, file: string, allowWrite: boolean) {
    this.type = type;
    // 项目库与未开写权限的 sqlite 一律 readonly 连接，驱动层禁写
    this.readonly = type === 'project' ? true : !allowWrite;
    this.file = file;
  }

  private file: string;

  private ensureInit(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        if (this.disposed) return;
        if (!fs.existsSync(this.file)) {
          // ★ sql.js（移动端）是内存库：落盘有 250ms 防抖 + 周期兜底，进程刚起来
          //   的头几秒 data.db 可能还没生成。直接判存在性会把「尚未落盘」误判成
          //   「文件不存在」—— 手机上的表现就是内置本体每次启动都生成失败。
          //   这里先主动刷一次，再走原来的判据。
          try {
            const { flushSqliteInstances } = await import('./sqlite-driver.js');
            flushSqliteInstances();
          } catch { /* 驱动不可用时保持原判据 */ }
        }
        if (!fs.existsSync(this.file)) {
          const hint = this.type === 'project' ? `（DATA_DIR=${process.env.DATA_DIR || '(未设置，按 server 源码目录推断)'}）` : '';
          throw new Error(`SQLite 文件不存在: ${this.file}${hint}`);
        }
        this.conn = await openSqliteFile(this.file, this.readonly);
      })();
      // 失败可重试（test 连通性探测要拿到真实错误并允许修好后再试）：清掉 promise，下次重建
      this.initPromise.catch(() => { this.initPromise = null; });
    }
    return this.initPromise;
  }

  async test(): Promise<TestResult> {
    const start = Date.now();
    try {
      await this.ensureInit();
      const row = this.conn!.prepare('SELECT sqlite_version() AS v').get() as { v: string };
      return { ok: true, latencyMs: Date.now() - start, version: `SQLite ${row.v}` };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: maskError(err) };
    }
  }

  async query(sql: string, opts?: { maxRows?: number }): Promise<QueryResult> {
    const start = Date.now();
    await this.ensureInit();
    const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
    const stmt = this.conn!.prepare(sql);
    const all = stmt.all() as Record<string, unknown>[];
    // 列名：原生 stmt.columns() 优先；sql.js 回退到首行 keys（空结果集则无列名可给）
    // ★ better-sqlite3 的 columns() 运行时返回 **对象数组**（{name, column, table, ...}），
    //   类型声明却写成 string[]。不取 name 会让列名变成 "[object Object]"：
    //   契约层的列白名单 / 工作台列头 / 预览类型统计全部失效。
    const columns = typeof stmt.columns === 'function'
      ? (stmt.columns() as unknown as Array<{ name?: string } | string>)
        .map((c) => (typeof c === 'string' ? c : String(c?.name ?? '')))
        .filter(Boolean)
      : all.length ? Object.keys(all[0]) : [];
    const rows = all.slice(0, maxRows);
    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated: all.length > maxRows,
      latencyMs: Date.now() - start,
    };
  }

  async queryParam(sql: string, params: RunParam[], opts?: { maxRows?: number }): Promise<ParamQueryResult> {
    // better-sqlite3 原生 `?` 占位 + 顺序传参即真绑定；驱动层负责类型与转义，杜绝字符串拼值
    const start = Date.now();
    await this.ensureInit();
    const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
    const stmt = this.conn!.prepare(sql);
    const all = stmt.all(...params) as Record<string, unknown>[];
    // 同 query()：columns() 运行时是对象数组，必须取 name
    const columns = typeof stmt.columns === 'function'
      ? (stmt.columns() as unknown as Array<{ name?: string } | string>)
        .map((c) => (typeof c === 'string' ? c : String(c?.name ?? '')))
        .filter(Boolean)
      : all.length ? Object.keys(all[0]) : [];
    const rows = all.slice(0, maxRows);
    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated: all.length > maxRows,
      latencyMs: Date.now() - start,
      paramCount: params.length,
    };
  }

  async executeWrite(
    sql: string,
    params: RunParam[],
    opts: { rollback: boolean },
  ): Promise<WriteExecutionResult> {
    const start = Date.now();
    await this.ensureInit();
    const conn = this.conn!;
    conn.exec('BEGIN IMMEDIATE');
    try {
      const result = conn.prepare(sql).run(...params);
      conn.exec(opts.rollback ? 'ROLLBACK' : 'COMMIT');
      return { affectedRows: result.changes, latencyMs: Date.now() - start };
    } catch (err) {
      try { conn.exec('ROLLBACK'); } catch { /* 事务可能已自动回滚 */ }
      throw err;
    }
  }

  async schemaInfo(): Promise<SchemaTable[]> {
    await this.ensureInit();
    const conn = this.conn!;
    const tables = conn
      .prepare(
        `SELECT name, type FROM sqlite_master
         WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'
         ORDER BY name`,
      )
      .all() as { name: string; type: string }[];
    const out: SchemaTable[] = [];
    for (const t of tables) {
      const infos = conn.prepare(`PRAGMA table_info("${t.name.replaceAll('"', '""')}")`).all() as {
        name: string; type: string; pk: number; notnull: number;
      }[];
      out.push({
        name: t.name,
        kind: t.type === 'view' ? 'view' : 'table',
        columns: infos.map((c) => ({
          name: c.name,
          type: c.type || 'ANY',
          pk: !!c.pk,
          nullable: !c.notnull && !c.pk,
        })),
      });
    }
    return out;
  }

  close(): void {
    this.disposed = true;
    if (this.conn) {
      try { this.conn.close(); } catch { /* ignore */ }
      this.conn = null;
      this.initPromise = null;
    } else if (this.initPromise) {
      // 打开进行中被 close（闲置回收竞态）：等它完成后立即释放
      this.initPromise.then(() => { if (this.disposed && this.conn) { try { this.conn.close(); } catch { /* ignore */ } this.conn = null; } }).catch(() => {});
    }
  }
}

// ===== MySQL（mysql2/promise 连接池）=====

interface MysqlField { name?: string }
type MysqlPool = {
  query: (cfg: { sql: string; values?: unknown[]; timeout?: number }) => Promise<[Record<string, unknown>[], MysqlField[]]>;
  getConnection: () => Promise<MysqlConnection>;
  end: () => Promise<void>;
};
type MysqlConnection = {
  query: (cfg: { sql: string; values?: unknown[]; timeout?: number }) => Promise<[unknown, MysqlField[]]>;
  beginTransaction: () => Promise<void>;
  commit: () => Promise<void>;
  rollback: () => Promise<void>;
  release: () => void;
};

class MysqlConnector implements Connector {
  readonly type: DataSourceType = 'mysql';
  private init: Promise<MysqlPool>;

  constructor(row: DataSourceRow) {
    const password = getPassword(row);
    const opts = parseOptions(row);
    this.init = import('mysql2/promise').then(
      (mod) =>
        mod.createPool({
          host: row.host || '127.0.0.1',
          port: row.port || 3306,
          user: row.username || undefined,
          password: password || undefined,
          database: row.database || undefined,
          connectionLimit: 4,
          connectTimeout: DEFAULT_TIMEOUT_MS,
          charset: (opts.charset as string) || 'utf8mb4',
          ...(opts.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
        }) as unknown as MysqlPool,
      (err) => {
        throw new Error(`mysql2 驱动加载失败（请 pnpm add mysql2 --filter @yan-zhi/server）: ${maskError(err)}`);
      },
    );
  }

  private async pool(): Promise<MysqlPool> {
    return this.init;
  }

  async test(): Promise<TestResult> {
    const start = Date.now();
    try {
      const pool = await this.pool();
      const [rows] = await pool.query({ sql: 'SELECT VERSION() AS v', timeout: DEFAULT_TIMEOUT_MS });
      const v = (rows[0] as { v?: string } | undefined)?.v;
      return { ok: true, latencyMs: Date.now() - start, version: `MySQL ${v || ''}`.trim() };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: maskError(err) };
    }
  }

  async query(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult> {
    const start = Date.now();
    const pool = await this.pool();
    const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
    const [raw, fields] = await pool.query({ sql: withRowCap(sql, maxRows), timeout: opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS });
    const rowsAll = raw as Record<string, unknown>[];
    const columns = Array.isArray(fields) && fields.length
      ? fields.map((f) => f.name || '').filter(Boolean)
      : Object.keys(rowsAll[0] || {});
    const rows = rowsAll.slice(0, maxRows);
    return { columns, rows, rowCount: rows.length, truncated: rowsAll.length > maxRows, latencyMs: Date.now() - start };
  }

  async queryParam(sql: string, params: RunParam[], opts?: { maxRows?: number; timeoutMs?: number }): Promise<ParamQueryResult> {
    // mysql2 用对象 values 字段做 `?` 绑定（driver 原生转义），防字符串拼值。
    // 注意：不再套 withRowCap——把带绑定参数的语句包成派生表会改变占位符作用域，
    // 行数上限由调用方(query-contract pager)在 SQL 尾部显式 LIMIT 控制，这里只做结果集截断兜底。
    const start = Date.now();
    const pool = await this.pool();
    const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
    const [raw, fields] = await pool.query({
      sql,
      values: params,
      timeout: opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const rowsAll = raw as Record<string, unknown>[];
    const columns = Array.isArray(fields) && fields.length
      ? fields.map((f) => f.name || '').filter(Boolean)
      : Object.keys(rowsAll[0] || {});
    const rows = rowsAll.slice(0, maxRows);
    return {
      columns, rows, rowCount: rows.length,
      truncated: rowsAll.length > maxRows, latencyMs: Date.now() - start, paramCount: params.length,
    };
  }

  async executeWrite(
    sql: string,
    params: RunParam[],
    opts: { rollback: boolean; timeoutMs?: number },
  ): Promise<WriteExecutionResult> {
    const start = Date.now();
    const conn = await (await this.pool()).getConnection();
    try {
      await conn.beginTransaction();
      const [raw] = await conn.query({
        sql,
        values: params,
        timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      });
      if (opts.rollback) await conn.rollback();
      else await conn.commit();
      const affectedRows = Array.isArray(raw)
        ? raw.length
        : Number((raw as { affectedRows?: number } | null)?.affectedRows || 0);
      return { affectedRows, latencyMs: Date.now() - start };
    } catch (err) {
      try { await conn.rollback(); } catch { /* ignore */ }
      throw err;
    } finally {
      conn.release();
    }
  }

  async schemaInfo(): Promise<SchemaTable[]> {
    const pool = await this.pool();
    const [rows] = await pool.query({
      sql:
        `SELECT t.TABLE_NAME AS tbl, t.TABLE_TYPE AS kind, t.TABLE_COMMENT AS tbl_comment,
              c.COLUMN_NAME AS col, c.COLUMN_TYPE AS col_type, c.IS_NULLABLE AS nullable,
              c.COLUMN_KEY AS ckey, c.COLUMN_COMMENT AS col_comment, c.ORDINAL_POSITION AS pos
       FROM information_schema.TABLES t
       JOIN information_schema.COLUMNS c
         ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
       WHERE t.TABLE_SCHEMA = DATABASE()
       ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION`,
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return groupSchema(rows as Record<string, unknown>[], {
      table: 'tbl', kind: 'kind', tableComment: 'tbl_comment', column: 'col',
      colType: 'col_type', nullable: 'nullable', pk: 'ckey', colComment: 'col_comment',
      isView: (kind) => kind === 'VIEW', isPk: (ckey) => ckey === 'PRI',
    });
  }

  close(): void {
    void this.init.then((p) => p.end()).catch(() => {});
  }
}

// ===== PostgreSQL（pg 连接池；只读数据源在会话层强制 default_transaction_read_only）=====

type PgClient = {
  query: (sql: string, values?: unknown[]) => Promise<{
    rows: Record<string, unknown>[];
    fields: { name: string }[];
    rowCount?: number | null;
  }>;
  release: () => void;
};
type PgPool = {
  connect: () => Promise<PgClient>;
  end: () => Promise<void>;
};

class PgConnector implements Connector {
  readonly type: DataSourceType = 'postgres';
  private init: Promise<PgPool>;
  private readonly: boolean;

  constructor(row: DataSourceRow) {
    this.readonly = !row.allow_write;
    const password = getPassword(row);
    this.init = import('pg').then(
      (mod) =>
        new mod.Pool({
          host: row.host || '127.0.0.1',
          port: row.port || 5432,
          user: row.username || undefined,
          password: password || undefined,
          database: row.database || 'postgres',
          max: 4,
          connectionTimeoutMillis: DEFAULT_TIMEOUT_MS,
          ssl: parseOptions(row).ssl ? { rejectUnauthorized: false } : undefined,
        }) as unknown as PgPool,
      (err) => {
        throw new Error(`pg 驱动加载失败（请 pnpm add pg --filter @yan-zhi/server）: ${maskError(err)}`);
      },
    );
  }

  private async client(): Promise<PgClient> {
    const pool = await this.init;
    const client = await pool.connect();
    if (this.readonly) {
      await client.query('SET default_transaction_read_only = on');
    }
    return client;
  }

  async test(): Promise<TestResult> {
    const start = Date.now();
    let client: PgClient | null = null;
    try {
      client = await this.client();
      const r = await client.query('SELECT version() AS v');
      return {
        ok: true,
        latencyMs: Date.now() - start,
        version: String((r.rows[0] as { v: string }).v).split(' ').slice(0, 2).join(' '),
      };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: maskError(err) };
    } finally {
      client?.release();
    }
  }

  async query(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult> {
    const start = Date.now();
    const client = await this.client();
    try {
      const timeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      if (timeout > 0) await client.query(`SET statement_timeout = ${Math.floor(timeout)}`);
      const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
      const r = await client.query(withRowCap(sql, maxRows));
      const rows = r.rows.slice(0, maxRows);
      return {
        columns: r.fields.map((f) => f.name),
        rows,
        rowCount: rows.length,
        truncated: r.rows.length > maxRows,
        latencyMs: Date.now() - start,
      };
    } finally {
      client.release();
    }
  }

  async queryParam(sql: string, params: RunParam[], opts?: { maxRows?: number; timeoutMs?: number }): Promise<ParamQueryResult> {
    // pg 用 `$1/$2…` 占位，values 数组一一对应（driver 原生绑定），防字符串拼值
    const start = Date.now();
    const client = await this.client();
    try {
      const timeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      if (timeout > 0) await client.query(`SET statement_timeout = ${Math.floor(timeout)}`);
      const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
      // pg `$n` 占位：直接透传 values 做 driver 原生绑定；行数上限由调用方显式 LIMIT，
      // 此处不做 withRowCap 包裹以免破坏 $n 作用域，仅结果集截断兜底。
      const r = await client.query(sql, params);
      const rows = r.rows.slice(0, maxRows);
      return {
        columns: r.fields.map((f) => f.name),
        rows,
        rowCount: rows.length,
        truncated: r.rows.length > maxRows,
        latencyMs: Date.now() - start,
        paramCount: params.length,
      };
    } finally {
      client.release();
    }
  }

  async executeWrite(
    sql: string,
    params: RunParam[],
    opts: { rollback: boolean; timeoutMs?: number },
  ): Promise<WriteExecutionResult> {
    const start = Date.now();
    const client = await this.client();
    try {
      const timeout = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      if (timeout > 0) await client.query(`SET statement_timeout = ${Math.floor(timeout)}`);
      await client.query('BEGIN');
      const result = await client.query(sql, params);
      await client.query(opts.rollback ? 'ROLLBACK' : 'COMMIT');
      return {
        affectedRows: Number(result.rowCount ?? result.rows.length),
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }
  }

  async schemaInfo(): Promise<SchemaTable[]> {
    const client = await this.client();
    try {
      const r = await client.query(
        `SELECT c.table_name AS tbl, t.table_type AS kind,
                obj_description((quote_ident(c.table_schema)||'.'||quote_ident(c.table_name))::regclass) AS tbl_comment,
                c.column_name AS col, c.data_type AS col_type, c.is_nullable AS nullable,
                EXISTS (
                  SELECT 1 FROM information_schema.table_constraints tc
                  JOIN information_schema.key_column_usage kcu
                    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
                 WHERE tc.constraint_type='PRIMARY KEY' AND tc.table_schema=c.table_schema
                   AND tc.table_name=c.table_name AND kcu.column_name=c.column_name
                ) AS pk,
                col_description((quote_ident(c.table_schema)||'.'||quote_ident(c.table_name))::regclass, c.ordinal_position) AS col_comment
         FROM information_schema.columns c
         JOIN information_schema.tables t
           ON t.table_schema=c.table_schema AND t.table_name=c.table_name
         WHERE c.table_schema = current_schema()
         ORDER BY c.table_name, c.ordinal_position`,
      );
      return groupSchema(r.rows, {
        table: 'tbl', kind: 'kind', tableComment: 'tbl_comment', column: 'col',
        colType: 'col_type', nullable: 'nullable', pk: 'pk', colComment: 'col_comment',
        isView: (kind) => kind === 'VIEW', isPk: (pk) => pk === true || pk === 1,
      });
    } finally {
      client.release();
    }
  }

  close(): void {
    void this.init.then((p) => p.end()).catch(() => {});
  }
}

// ===== Oracle / 达梦（可选驱动：oracledb / dmdb，未安装时给出明确安装指引）=====
// 两家官方 Node 驱动同构（getConnection/execute/metaData），共用一个实现类。

export interface OracleLikeConn {
  execute: (
    sql: string,
    binds?: unknown,
    options?: { autoCommit?: boolean },
  ) => Promise<{
    rows?: Record<string, unknown>[];
    metaData?: { name: string }[];
    rowsAffected?: number;
  }>;
  commit?: () => Promise<void>;
  rollback?: () => Promise<void>;
  close?: () => Promise<void>;
}

export class OracleLikeConnector implements Connector {
  readonly type: DataSourceType;
  private row: DataSourceRow;
  private init: Promise<OracleLikeConn>;

  constructor(
    type: 'oracle' | 'dm',
    row: DataSourceRow,
    connectorFactory?: (type: 'oracle' | 'dm', row: DataSourceRow) => Promise<OracleLikeConn>,
  ) {
    this.type = type;
    this.row = row;
    this.init = connectorFactory ? connectorFactory(type, row) : this.connect();
  }

  private async connect(): Promise<OracleLikeConn> {
    const moduleName = this.type === 'oracle' ? 'oracledb' : 'dmdb';
    let mod: { getConnection: (cfg: unknown) => Promise<OracleLikeConn> };
    try {
      mod = await import(/* @vite-ignore */ moduleName);
    } catch {
      throw new Error(
        `驱动 ${moduleName} 未安装。请执行：pnpm add ${moduleName} --filter @yan-zhi/server（${this.type === 'oracle' ? 'oracledb 需 Oracle Instant Client' : 'dmdb 为达梦官方 Node 驱动'}）`,
      );
    }
    const password = getPassword(this.row);
    const connectString =
      this.type === 'oracle'
        ? `${this.row.host || '127.0.0.1'}:${this.row.port || 1521}/${this.row.service_name || this.row.database || 'ORCLPDB1'}`
        : `${this.row.host || '127.0.0.1'}:${this.row.port || 5236}`;
    return mod.getConnection({ user: this.row.username, password, connectString });
  }

  async test(): Promise<TestResult> {
    const start = Date.now();
    try {
      const conn = await this.init;
      const sql =
        this.type === 'oracle'
          ? "SELECT banner AS v FROM v$version WHERE ROWNUM = 1"
          : 'SELECT * FROM V$VERSION';
      const r = await conn.execute(sql);
      return { ok: true, latencyMs: Date.now() - start, version: String(r.rows?.[0]?.v || this.type).slice(0, 60) };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: maskError(err) };
    }
  }

  async query(sql: string, opts?: { maxRows?: number }): Promise<QueryResult> {
    const start = Date.now();
    const conn = await this.init;
    const maxRows = opts?.maxRows ?? DEFAULT_MAX_ROWS;
    // ROWNUM 防御性截断（正常路径由引擎走 dialect.paginate，这里兜底执行器直查）
    const guarded = /fetch\s+first|rownum|limit/i.test(sql)
      ? sql
      : `SELECT * FROM (${sql}) _q WHERE ROWNUM <= ${maxRows + 1}`;
    const r = await conn.execute(guarded);
    const rowsAll = (r.rows || []) as Record<string, unknown>[];
    const columns = (r.metaData || []).map((m) => m.name);
    const rows = rowsAll.slice(0, maxRows);
    return { columns, rows, rowCount: rows.length, truncated: rowsAll.length > maxRows, latencyMs: Date.now() - start };
  }

  async queryParam(): Promise<ParamQueryResult> {
    // Oracle/DM 绑定执行需 ora:bind 位置绑定，Q1 不纳入（明细主链路首要覆盖 sqlite/project + mysql/pg）
    throw new Error(`${this.type} 驱动暂不支持参数化浏览；请改用 SQL 控制台或切换 sqlite/pg/mysql 数据源`);
  }

  async executeWrite(
    sql: string,
    params: RunParam[],
    opts: { rollback: boolean },
  ): Promise<WriteExecutionResult> {
    if (params.length) {
      throw new Error(`${this.type} 数据编辑暂不支持绑定参数；请直接提交不含参数的 DML`);
    }
    const start = Date.now();
    const conn = await this.init;
    if (!conn.commit || !conn.rollback) {
      throw new Error(`${this.type} 驱动未提供事务提交/回滚接口，已拒绝写入`);
    }
    try {
      const result = await conn.execute(sql, [], { autoCommit: false });
      if (opts.rollback) await conn.rollback();
      else await conn.commit();
      return {
        affectedRows: Number(result.rowsAffected ?? 0),
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      try { await conn.rollback(); } catch { /* ignore */ }
      throw err;
    }
  }

  async schemaInfo(): Promise<SchemaTable[]> {
    const conn = await this.init;
    const r = await conn.execute(
      `SELECT tc.table_name AS tbl, 'TABLE' AS kind,
              cc.comments AS tbl_comment,
              t.column_name AS col, t.data_type AS col_type, t.nullable AS nullable,
              CASE WHEN EXISTS (
                SELECT 1 FROM user_constraints k
                JOIN user_cons_columns kc ON kc.constraint_name = k.constraint_name
                WHERE k.constraint_type = 'P' AND k.table_name = t.table_name AND kc.column_name = t.column_name
              ) THEN 1 ELSE 0 END AS pk,
              colc.comments AS col_comment
       FROM user_tab_columns t
       LEFT JOIN user_tab_comments cc ON cc.table_name = t.table_name
       LEFT JOIN user_col_comments colc ON colc.table_name = t.table_name AND colc.column_name = t.column_name
       ORDER BY t.table_name, t.column_id`,
    );
    return groupSchema((r.rows || []) as Record<string, unknown>[], {
      table: 'TBL', kind: 'KIND', tableComment: 'TBL_COMMENT', column: 'COL',
      colType: 'COL_TYPE', nullable: 'NULLABLE', pk: 'PK', colComment: 'COL_COMMENT',
      isView: () => false, isPk: (pk) => pk === 1 || pk === '1',
    });
  }

  close(): void {
    void this.init.then((c) => c.close?.()).catch(() => {});
  }
}

// ===== schema 行分组（MySQL/PG/Oracle/DM 共用）=====

interface GroupMap {
  table: string;
  kind: string;
  tableComment: string;
  column: string;
  colType: string;
  nullable: string;
  pk: string;
  colComment: string;
  isView: (kind: string) => boolean;
  isPk: (v: unknown) => boolean;
}

function groupSchema(rows: Record<string, unknown>[], m: GroupMap): SchemaTable[] {
  const byTable = new Map<string, SchemaTable>();
  for (const r of rows) {
    const tbl = String(r[m.table]);
    let t = byTable.get(tbl);
    if (!t) {
      t = {
        name: tbl,
        kind: m.isView(String(r[m.kind] || '')) ? 'view' : 'table',
        comment: ((r[m.tableComment] as string) || '').trim() || undefined,
        columns: [],
      };
      byTable.set(tbl, t);
    }
    t.columns.push({
      name: String(r[m.column]),
      type: String(r[m.colType] || 'ANY'),
      pk: m.isPk(r[m.pk]),
      nullable: /^(YES|Y)$/i.test(String(r[m.nullable] || 'YES')),
      comment: ((r[m.colComment] as string) || '').trim() || undefined,
    });
  }
  return [...byTable.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ===== 连接池缓存 =====

const poolCache = new Map<string, { connector: Connector; lastUsedAt: number }>();
const IDLE_CLOSE_MS = 10 * 60_000;

function createConnector(row: DataSourceRow): Connector {
  switch (row.type) {
    case 'project': {
      const file = path.join(dataDir, productDatabaseFileName());
      return new SqliteLikeConnector('project', file, false);
    }
    case 'sqlite': {
      if (isHostedNetworkProfile(currentRequestExecutionProfile() || getExecutionProfile())) {
        throw new Error('网络版禁止在 Web 后端打开服务器宿主机 SQLite 文件；请在本地桌面版使用，或连接远程数据库。');
      }
      if (!row.file_path) throw new Error('SQLite 数据源缺少文件路径');
      return new SqliteLikeConnector('sqlite', row.file_path, !!row.allow_write);
    }
    case 'mysql':
      return new MysqlConnector(row);
    case 'postgres':
      return new PgConnector(row);
    case 'oracle':
      return new OracleLikeConnector('oracle', row);
    case 'dm':
      return new OracleLikeConnector('dm', row);
    case 'elasticsearch': {
      const opts = parseOptions(row);
      const scheme = opts.scheme === 'https' ? 'https' : 'http';
      const host = row.host || '127.0.0.1';
      const url = typeof opts.url === 'string' && opts.url
        ? opts.url
        : `${scheme}://${host}:${row.port || 9200}`;
      return new ElasticConnector({
        url, username: row.username, password: getPassword(row),
        index: row.database, timeoutMs: Number(opts.timeoutMs) || undefined,
      });
    }
    case 'mongo': {
      const opts = parseOptions(row);
      const host = row.host || '127.0.0.1';
      const url = typeof opts.url === 'string' && opts.url
        ? opts.url
        : `${host}:${row.port || 27017}`;
      return new MongoConnector({
        url, username: row.username, password: getPassword(row),
        database: row.database, index: typeof opts.collection === 'string' ? opts.collection : null,
        timeoutMs: Number(opts.timeoutMs) || undefined,
      });
    }
    default:
      throw new Error(`不支持的数据源类型: ${row.type}`);
  }
}

function remoteTargetsOfRow(row: DataSourceRow): string[] {
  if (row.type === 'project') return [];
  const opts = parseOptions(row);
  if ((row.type === 'mongo' || row.type === 'elasticsearch') && typeof opts.url === 'string' && opts.url.trim()) {
    const raw = opts.url.trim();
    try {
      const url = raw.includes('://') ? new URL(raw) : new URL(`mongodb://${raw}`);
      if (url.hostname) return [url.hostname];
    } catch {
      throw new Error('数据源 URL 格式非法');
    }
  }
  return [String(row.host || '127.0.0.1').trim() || '127.0.0.1'];
}

/** 托管网络版数据源统一闸：允许远程私网库，但每次建连/查询前阻断回环与云元数据。 */
class HostedGuardedConnector implements Connector {
  readonly type: DataSourceType;
  private readonly profile: ExecutionProfile;
  private readonly targets: string[];

  constructor(private readonly inner: Connector, row: DataSourceRow, profile: ExecutionProfile) {
    this.type = inner.type;
    this.profile = profile;
    this.targets = remoteTargetsOfRow(row);
  }

  private async guard(): Promise<void> {
    for (const host of this.targets) {
      await assertHostedRemoteTargetAllowed(host, this.profile, '数据源主机');
    }
  }

  async test(): Promise<TestResult> {
    await this.guard();
    return await this.inner.test();
  }

  async query(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult> {
    await this.guard();
    return await this.inner.query(sql, opts);
  }

  async queryParam(
    sql: string,
    params: RunParam[],
    opts?: { maxRows?: number; timeoutMs?: number },
  ): Promise<ParamQueryResult> {
    await this.guard();
    return await this.inner.queryParam(sql, params, opts);
  }

  async executeWrite(
    sql: string,
    params: RunParam[],
    opts: { rollback: boolean; timeoutMs?: number },
  ): Promise<WriteExecutionResult> {
    await this.guard();
    if (!this.inner.executeWrite) throw new Error('当前数据源不支持写操作');
    return await this.inner.executeWrite(sql, params, opts);
  }

  async schemaInfo(): Promise<SchemaTable[]> {
    await this.guard();
    return await this.inner.schemaInfo();
  }

  close(): void {
    this.inner.close();
  }
}

/** 取连接器（缓存复用；闲置 10 分钟由 closeIdleConnectors 关闭） */
export function getConnector(row: DataSourceRow): Connector {
  const cached = poolCache.get(row.id);
  if (cached) {
    cached.lastUsedAt = Date.now();
    return cached.connector;
  }
  const profile = currentRequestExecutionProfile() || getExecutionProfile();
  const rawConnector = createConnector(row);
  const connector = isHostedNetworkProfile(profile) && row.type !== 'project'
    ? new HostedGuardedConnector(rawConnector, row, profile)
    : rawConnector;
  poolCache.set(row.id, { connector, lastUsedAt: Date.now() });
  return connector;
}

/** 配置变更 / 删除数据源时使缓存失效（连接器按最新配置重建） */
export function invalidateConnector(dsId: string): void {
  const cached = poolCache.get(dsId);
  if (cached) {
    try {
      cached.connector.close();
    } catch {
      // 关闭失败不影响主流程
    }
    poolCache.delete(dsId);
  }
}

export function closeIdleConnectors(): void {
  const now = Date.now();
  for (const [id, cached] of poolCache) {
    if (now - cached.lastUsedAt > IDLE_CLOSE_MS) {
      invalidateConnector(id);
    }
  }
}
