/**
 * 跨异步生命周期持有的按 key 互斥锁。
 *
 * acquire() 返回的 release 必须且只需调用一次；前一个持有者释放后，下一个等待者
 * 才会获得锁。不同 key 可并行，适合串行化同一网页会话配置目录的浏览器操作。
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async acquire(key: string): Promise<() => void> {
    const previous = this.tails.get(key) || Promise.resolve();
    let resolveCurrent!: () => void;
    const current = new Promise<void>((resolve) => { resolveCurrent = resolve; });
    this.tails.set(key, current);
    await previous;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      resolveCurrent();
      if (this.tails.get(key) === current) this.tails.delete(key);
    };
  }
}
