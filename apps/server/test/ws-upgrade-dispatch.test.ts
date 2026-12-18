// WebSocket upgrade 必须只有一个分发入口：browser-assist 不能再挂第二个 upgrade 监听器，
// 否则它会把已经由 index.ts 升级成功的 /ws/chat 连接当成未知路径直接 socket.destroy()。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleAssistUpgrade } from '../src/routes/browser-assist.js';

describe('WebSocket upgrade 单入口', () => {
  it('browser-assist 不再自行注册 httpServer upgrade 监听器', () => {
    const root = path.resolve(__dirname, '../src');
    const indexSrc = fs.readFileSync(path.join(root, 'index.ts'), 'utf8');
    const assistSrc = fs.readFileSync(path.join(root, 'routes/browser-assist.ts'), 'utf8');
    const executable = (src: string) => src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(executable(indexSrc).match(/httpServer\.on\(['"]upgrade['"]/g)?.length || 0).toBe(1);
    expect(executable(assistSrc)).not.toMatch(/httpServer\.on\(['"]upgrade['"]/);
  });

  it('browser-assist 对 /ws/chat 返回未认领，不得写响应或销毁 socket', () => {
    const socket = { write: vi.fn(), destroy: vi.fn() };
    const handled = handleAssistUpgrade(
      { url: '/ws/chat?token=valid', headers: { host: 'vigorduovex.xyz' } },
      socket,
      Buffer.alloc(0),
    );
    expect(handled).toBe(false);
    expect(socket.write).not.toHaveBeenCalled();
    expect(socket.destroy).not.toHaveBeenCalled();
  });

  it('browser-assist 只认领自己的路径，无效票据返回 401 并关闭连接', () => {
    const socket = { write: vi.fn(), destroy: vi.fn() };
    const handled = handleAssistUpgrade(
      { url: '/api/browser/assist/ws?token=invalid', headers: { host: 'vigorduovex.xyz' } },
      socket,
      Buffer.alloc(0),
    );
    expect(handled).toBe(true);
    expect(socket.write).toHaveBeenCalledWith(expect.stringContaining('401 Unauthorized'));
    expect(socket.destroy).toHaveBeenCalledTimes(1);
  });
});
