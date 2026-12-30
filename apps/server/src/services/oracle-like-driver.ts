export interface OracleLikeDriverConnection {
  execute(
    sql: string,
    binds?: unknown,
    options?: { autoCommit?: boolean },
  ): Promise<{
    rows?: Record<string, unknown>[];
    metaData?: Array<{ name: string }>;
    rowsAffected?: number;
  }>;
  commit?: () => Promise<void>;
  rollback?: () => Promise<void>;
  close?: () => Promise<void>;
}

export interface OracleLikeDriver {
  getConnection(config: Record<string, unknown>): Promise<OracleLikeDriverConnection>;
}

type DriverModuleShape = {
  getConnection?: unknown;
  default?: { getConnection?: unknown };
  dmdb?: { getConnection?: unknown };
};

/**
 * Oracle 与达梦官方驱动的导出形态不同：
 * - oracledb 是 ESM/CJS 双形态，通常可直接取顶层 getConnection；
 * - dmdb 是 CommonJS，动态 import 后能力挂在 default/dmdb 上。
 */
export async function loadOracleLikeDriver(type: 'oracle' | 'dm'): Promise<OracleLikeDriver> {
  const moduleName = type === 'oracle' ? 'oracledb' : 'dmdb';
  let imported: unknown;
  try {
    imported = await import(/* @vite-ignore */ moduleName);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const hint = type === 'oracle'
      ? 'oracledb 26+ 默认使用 Thin 模式，无需 Oracle Instant Client'
      : 'dmdb 为达梦官方 Node 驱动';
    throw new Error(`驱动 ${moduleName} 加载失败：${detail}（${hint}）`);
  }

  const mod = imported as DriverModuleShape;
  const candidates = [mod, mod.default, mod.dmdb];
  const driver = candidates.find((item) => item && typeof item.getConnection === 'function');
  if (!driver) {
    throw new Error(`驱动 ${moduleName} 已安装，但未导出可用的 getConnection()`);
  }
  return driver as OracleLikeDriver;
}
