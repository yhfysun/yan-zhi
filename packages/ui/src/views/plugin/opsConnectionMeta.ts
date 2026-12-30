export type OpsDbType = 'mysql' | 'mariadb' | 'postgres' | 'oracle' | 'dm' | 'sqlite';

export interface OpsDbTypeMeta {
  value: OpsDbType;
  label: string;
  shortLabel: string;
  port: number;
  fileBased?: boolean;
}

export const OPS_DB_TYPES: readonly OpsDbTypeMeta[] = [
  { value: 'mysql', label: 'MySQL', shortLabel: 'MySQL', port: 3306 },
  { value: 'mariadb', label: 'MariaDB', shortLabel: 'Maria', port: 3306 },
  { value: 'postgres', label: 'PostgreSQL', shortLabel: 'PG', port: 5432 },
  { value: 'oracle', label: 'Oracle', shortLabel: 'Oracle', port: 1521 },
  { value: 'dm', label: '达梦 DM', shortLabel: '达梦', port: 5236 },
  { value: 'sqlite', label: 'SQLite', shortLabel: 'SQLite', port: 0, fileBased: true },
];

const DB_TYPE_MAP = new Map<string, OpsDbTypeMeta>(OPS_DB_TYPES.map((item) => [item.value, item]));

export function normalizeOpsDbType(value: unknown): OpsDbType {
  return typeof value === 'string' && DB_TYPE_MAP.has(value) ? value as OpsDbType : 'mysql';
}

export function opsDbTypeMeta(value: unknown): OpsDbTypeMeta {
  return DB_TYPE_MAP.get(normalizeOpsDbType(value)) || OPS_DB_TYPES[0];
}

export function isFileDatabase(value: unknown): boolean {
  return opsDbTypeMeta(value).fileBased === true;
}

export function defaultOpsDbPort(value: unknown): number {
  return opsDbTypeMeta(value).port;
}

export function opsDbTypeLabel(value: unknown): string {
  return opsDbTypeMeta(value).label;
}

export function opsDbTypeShortLabel(value: unknown): string {
  return opsDbTypeMeta(value).shortLabel;
}

export function opsDatabaseFieldLabel(value: unknown): string {
  switch (normalizeOpsDbType(value)) {
    case 'oracle': return '服务名';
    case 'dm': return '模式 / 数据库';
    case 'sqlite': return 'SQLite 文件';
    default: return '数据库';
  }
}

export function opsDatabasePlaceholder(value: unknown): string {
  switch (normalizeOpsDbType(value)) {
    case 'oracle': return '如 ORCLPDB1';
    case 'dm': return '如 SYSDBA';
    case 'sqlite': return '如 D:\\data\\archive.db';
    default: return '默认连接的数据库名';
  }
}

export function opsTablePreviewSql(value: unknown, table: string): string {
  const type = normalizeOpsDbType(value);
  const name = type === 'mysql' || type === 'mariadb'
    ? `\`${table.replaceAll('`', '``')}\``
    : `"${table.replaceAll('"', '""')}"`;
  return type === 'oracle'
    ? `SELECT * FROM ${name} FETCH FIRST 20 ROWS ONLY`
    : `SELECT * FROM ${name} LIMIT 20`;
}
