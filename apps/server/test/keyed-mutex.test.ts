import { describe, expect, it } from 'vitest';
import { KeyedMutex } from '../src/services/keyed-mutex.js';

describe('KeyedMutex', () => {
  it('同一 key 严格串行，前一个释放后下一个才继续', async () => {
    const mutex = new KeyedMutex();
    const events: string[] = [];
    const release1 = await mutex.acquire('tiancai');
    events.push('first-acquired');

    const second = mutex.acquire('tiancai').then((release) => {
      events.push('second-acquired');
      return release;
    });
    await Promise.resolve();
    expect(events).toEqual(['first-acquired']);

    release1();
    const release2 = await second;
    expect(events).toEqual(['first-acquired', 'second-acquired']);
    release2();
  });

  it('不同 key 可并行，重复 release 不重复放行', async () => {
    const mutex = new KeyedMutex();
    const releaseA = await mutex.acquire('a');
    const releaseB = await mutex.acquire('b');
    releaseA();
    releaseA();
    releaseB();
    const next = await mutex.acquire('a');
    next();
  });
});
