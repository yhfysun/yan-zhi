import { describe, it, expect } from 'vitest';
import { on, emit, __resetBus } from '../src/services/event-bus';

describe('event-bus', () => {
  it('emit 命中对应订阅，返回投递数', () => {
    __resetBus();
    let got: unknown = null;
    const off = on('hook.received', (p) => { got = p; });
    const n = emit('hook.received', { a: 1 });
    expect(n).toBe(1);
    expect(got).toEqual({ a: 1 });
    off();
    expect(emit('hook.received', { a: 2 })).toBe(0);
  });

  it('* 订阅全部；取消订阅后不再收', () => {
    __resetBus();
    const seen: string[] = [];
    const off = on('*', (_p, m) => seen.push(m.type));
    emit('x'); emit('y');
    expect(seen).toEqual(['x', 'y']);
    off();
    emit('z');
    expect(seen).toEqual(['x', 'y']);
  });

  it('handler 抛错被吞，不影响其它订阅与主链路', () => {
    __resetBus();
    let second = false;
    on('evt', () => { throw new Error('boom'); });
    on('evt', () => { second = true; });
    expect(() => emit('evt')).not.toThrow();
    expect(second).toBe(true);
  });
});
