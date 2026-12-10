// §6.3 端到端回归补强（P0）+ §6.2 审计 + §1.3 TCP 鉴权。
//
//   · 假 serialport 注入（setSerialportLoader）：让 openBridge 走真实串口代码路径，
//     验证「枚举/打开/收发/断开 + 端口锁互斥」在没有硬件的环境下也被回归覆盖；
//   · db 迁移幂等：ensureEmbeddedAuditSchema 连调两次不报错；
//   · 烧录/擦除审计：按用户隔离；
//   · TCP token 鉴权：桥端回 DENY → 传输层报 reason='auth'（不静默）。
import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import {
  openBridge,
  writeBridge,
  readBridgeFrames,
  closeBridge,
  listSerialPorts,
  setSerialportLoader,
  TcpSerialTransport,
} from '../src/plugins/embedded-mode/serial-bridge.js';
import {
  ensureEmbeddedAuditSchema,
  insertEmbeddedFlashAudit,
  listEmbeddedFlashAudit,
  embeddedActionLabelKey,
} from '../src/services/embedded-store.js';

/** 满足 createSerialTransport 期望的 serialport API：构造(cfg, cb) + on/write/close/isOpen。 */
class FakeSerialPort {
  static instance: FakeSerialPort | null = null;
  static listResult: Array<{ path: string }> = [{ path: 'FAKE0', manufacturer: 'fake' }];
  isOpen = false;
  readonly written: Buffer[] = [];
  private readonly handlers: Record<string, Array<(arg?: unknown) => void>> = {};
  constructor(public readonly cfg: any, cb?: (err?: Error | null) => void) {
    FakeSerialPort.instance = this;
    process.nextTick(() => { this.isOpen = true; cb?.(null); });
  }
  on(ev: string, cb: (arg?: unknown) => void): void { (this.handlers[ev] ||= []).push(cb); }
  once(ev: string, cb: (arg?: unknown) => void): void { this.on(ev, cb); }
  emit(ev: string, arg?: unknown): void { for (const h of this.handlers[ev] || []) h(arg); }
  write(buf: Buffer, cb?: (err?: Error | null) => void): void { this.written.push(buf); cb?.(null); }
  close(cb?: () => void): void { this.isOpen = false; cb?.(); }
  static async list(): Promise<Array<{ path: string }>> { return FakeSerialPort.listResult; }
}

afterEach(() => setSerialportLoader(null));

describe('§6.3 serialport 注入回归（无硬件覆盖真串口路径）', () => {
  it('注入假 serialport：枚举/打开/收发/断开 + 端口锁', async () => {
    setSerialportLoader(async () => FakeSerialPort as unknown as any);
    const listing = await listSerialPorts();
    expect(listing.available).toBe(true);
    expect(listing.ports.map((p) => p.path)).toContain('FAKE0');

    const opened = await openBridge({ kind: 'serial', port: 'FAKE0', baud: 115200 });
    if (!opened.ok) throw new Error(`打开失败：${opened.message}`);
    const id = opened.session.id;

    // 同端口第二个会话被写者锁挡下
    const second = await openBridge({ kind: 'serial', port: 'FAKE0' });
    expect(!second.ok && second.code === 'PORT_BUSY').toBe(true);

    // 设备发来一帧 → 进入 rx 缓冲并被解析
    FakeSerialPort.instance!.emit('data', Buffer.from([0xaa, 0x03, 0x10, 0x20, 0xdd]));
    const wrote = writeBridge(id, 'AA 03 20 2A');
    expect(wrote.ok).toBe(true);
    expect(FakeSerialPort.instance!.written.at(-1)).toEqual(Buffer.from([0xaa, 0x03, 0x20, 0x2a]));

    const frames = readBridgeFrames(id, 0);
    expect(frames.ok).toBe(true);
    if (frames.ok) {
      expect(frames.frames.some((f) => f.direction === 'rx' && f.hex.includes('AA'))).toBe(true);
    }

    const closed = await closeBridge(id);
    expect(closed.ok).toBe(true);
    // 锁已释放
    const again = await openBridge({ kind: 'serial', port: 'FAKE0' });
    expect(again.ok).toBe(true);
    if (again.ok) await closeBridge(again.session.id);
  });

  it('serialport 未安装（loader=null，import 失败）→ 结构化降级不抛错', async () => {
    setSerialportLoader(async () => null);
    const opened = await openBridge({ kind: 'serial', port: 'COM77' });
    expect(!opened.ok && opened.code === 'SERIAL_UNAVAILABLE').toBe(true);
  });
});

describe('§6.3 db 迁移幂等 + §6.2 审计', () => {
  it('ensureEmbeddedAuditSchema 连调两次不抛错（IF NOT EXISTS）', () => {
    expect(() => ensureEmbeddedAuditSchema()).not.toThrow();
    expect(() => ensureEmbeddedAuditSchema()).not.toThrow();
  });

  it('烧录/擦除审计按用户隔离；动作 i18n 键映射', () => {
    const u = `audit-${Date.now()}`;
    const other = `audit-2-${Date.now()}`;
    insertEmbeddedFlashAudit(u, { boardId: 'stm32f103-c8t6', chip: 'STM32F103C8T6', action: 'flash', ok: true, kind: 'success', port: 'COM7', message: 'Performing STCFly' });
    insertEmbeddedFlashAudit(u, { boardId: 'esp32-s3', action: 'erase', ok: false, kind: 'flash-failed', message: 'verify fail' });
    const mine = listEmbeddedFlashAudit(u);
    expect(mine.length).toBe(2);
    expect(listEmbeddedFlashAudit(u, { action: 'erase' }).length).toBe(1);
    expect(listEmbeddedFlashAudit(other).length).toBe(0); // 用户隔离
    expect(embeddedActionLabelKey('erase')).toBe('embedded.action.erase');
    expect(embeddedActionLabelKey('mystery')).toBe('embedded.action.other');
  });
});

describe('§1.3 TCP token 鉴权（真回环）', () => {
  it('桥端回 DENY → 传输层报 reason=auth；不静默丢数据', async () => {
    const server = net.createServer((sock) => {
      sock.on('data', () => sock.write('DENY bad token\n'));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;

    const transport = new TcpSerialTransport('127.0.0.1', port, { token: 'wrong', heartbeatMs: 5000 });
    let authErr: { reason?: string } | null = null;
    transport.onError((err) => { authErr = err as { reason?: string }; });
    await transport.open();
    await new Promise((r) => setTimeout(r, 120));
    expect(authErr?.reason).toBe('auth');
    await transport.close();
    server.close();
  });

  it('无 token 的 ser2net 原始流：首帧直接透传（向后兼容）', async () => {
    const server = net.createServer((sock) => {
      sock.on('data', (chunk) => { if (!chunk.toString().startsWith('AUTH')) sock.write(Buffer.from([0xaa, 0x03, 0x10, 0x20, 0xdd])); });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    const transport = new TcpSerialTransport('127.0.0.1', port, {});
    const got: Uint8Array[] = [];
    transport.onData((b) => got.push(b));
    await transport.open();
    await transport.write(Uint8Array.from([0x01, 0x02]));
    await new Promise((r) => setTimeout(r, 120));
    expect(got.some((b) => b[0] === 0xaa)).toBe(true);
    await transport.close();
    server.close();
  });
});
