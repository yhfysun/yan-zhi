import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export interface ServerInstanceLockHolder {
  pid: number;
  token: string;
  port?: number;
  instance?: string;
  startedAt: number;
}

export interface ServerInstanceLockResult {
  acquired: boolean;
  lockPath: string;
  holder?: ServerInstanceLockHolder;
  release: () => void;
}

const LOCK_FILE = 'server-instance.lock';

function readHolder(lockPath: string): ServerInstanceLockHolder | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<ServerInstanceLockHolder>;
    const pid = Number(parsed.pid);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return {
      pid,
      token: String(parsed.token || ''),
      port: Number(parsed.port) || undefined,
      instance: parsed.instance ? String(parsed.instance) : undefined,
      startedAt: Number(parsed.startedAt) || 0,
    };
  } catch {
    return null;
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: any) {
    return error?.code === 'EPERM';
  }
}

function noop() {}

/**
 * 同一 DATA_DIR 只允许一个后端实例。
 *
 * 端口冲突只能拦住同端口实例；开发/排障时若用不同端口启动第二份后端，
 * 它仍会打开同一个 data.db，并在启动清理中把另一实例正在跑的任务标成
 * interrupted。锁文件在业务初始化之前获取，第二实例会直接退出，不碰任务状态。
 */
export function acquireServerDataLock(dataDir: string): ServerInstanceLockResult {
  const lockPath = path.join(dataDir, LOCK_FILE);
  fs.mkdirSync(dataDir, { recursive: true });

  for (let attempt = 0; attempt < 2; attempt++) {
    const holder: ServerInstanceLockHolder = {
      pid: process.pid,
      token: randomBytes(12).toString('hex'),
      port: Number(process.env.PORT || process.env.YANZHI_API_PORT) || undefined,
      instance: process.env.YANZHI_DEV_INSTANCE === '1' ? 'dev' : 'production',
      startedAt: Date.now(),
    };

    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify(holder), 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }

      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        try {
          const current = readHolder(lockPath);
          if (current?.token === holder.token && current.pid === process.pid) {
            fs.unlinkSync(lockPath);
          }
        } catch {
          // 锁文件已被清理或不可写时，进程退出无需再制造二次错误
        }
      };
      process.once('exit', release);
      return { acquired: true, lockPath, release };
    } catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
    }

    const existing = readHolder(lockPath);
    if (existing && isPidAlive(existing.pid)) {
      return { acquired: false, lockPath, holder: existing, release: noop };
    }

    // 崩溃后残留的锁（PID 已不存在或文件损坏）可以被下一次启动接管。
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // 另一个实例可能已抢先清理；下一轮会重新竞争创建
    }
  }

  return { acquired: false, lockPath, release: noop };
}
