import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { getPlatformAdapter, type FsAdapter } from '../../platform/types';

/**
 * 工具层文件执行面：生产环境恒走注入的 PlatformAdapter（服务端/桌面/Web OPFS）。
 * packages/core 的离线单测未注入适配器时，退回本机 fs，保证纯工具测试可独立运行。
 */
const localFallback: FsAdapter = {
  readFile: (p) => fsp.readFile(p, 'utf8'),
  readFileBase64: async (p) => (await fsp.readFile(p)).toString('base64'),
  async readFileRangeBase64(p, start, end) {
    const st = await fsp.stat(p);
    const safeStart = Math.max(0, Math.floor(start));
    const safeEnd = Math.min(Math.max(0, st.size - 1), Math.max(safeStart, Math.floor(end)));
    if (!st.isFile() || safeStart > safeEnd || safeStart >= st.size) {
      return { base64: '', size: st.size, mtimeMs: st.mtimeMs };
    }
    const handle = await fsp.open(p, 'r');
    try {
      const buf = Buffer.alloc(safeEnd - safeStart + 1);
      const { bytesRead } = await handle.read(buf, 0, buf.length, safeStart);
      return { base64: buf.subarray(0, bytesRead).toString('base64'), size: st.size, mtimeMs: st.mtimeMs };
    } finally {
      await handle.close();
    }
  },
  async writeFile(p, content) {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, content, 'utf8');
  },
  async writeFileBase64(p, b64) {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, Buffer.from(b64, 'base64'));
  },
  async exists(p) { return await fsp.stat(p).then(() => true).catch(() => false); },
  async stat(p) {
    const st = await fsp.stat(p);
    return { size: st.size, mtimeMs: st.mtimeMs, isDir: st.isDirectory() };
  },
  async mkdir(p) { await fsp.mkdir(p, { recursive: true }); },
  async remove(p) { await fsp.rm(p, { recursive: true, force: true }); },
  async readDir(p) { return await fsp.readdir(p); },
};

export function getToolFs(): FsAdapter {
  try {
    return getPlatformAdapter().fs;
  } catch {
    return localFallback;
  }
}
