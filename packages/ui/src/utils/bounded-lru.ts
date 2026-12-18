export interface BoundedLruCacheOptions<K, V> {
  maxEntries: number;
  /** Optional aggregate weight cap. Weight is supplied by `weigh`. */
  maxWeight?: number;
  weigh?: (value: V, key: K) => number;
  /** Keep a single oversized latest value after evicting everything else. */
  keepOversizeLatest?: boolean;
}

interface CacheEntry<V> {
  value: V;
  weight: number;
}

/**
 * Small insertion-ordered LRU used for memory-sensitive in-process caches.
 * Map iteration order is recency order: oldest first, newest last.
 */
export class BoundedLruCache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private readonly maxEntries: number;
  private readonly maxWeight?: number;
  private totalWeight = 0;

  constructor(private readonly options: BoundedLruCacheOptions<K, V>) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    if (options.maxWeight !== undefined) {
      this.maxWeight = Math.max(1, Number(options.maxWeight));
    }
  }

  get size(): number {
    return this.entries.size;
  }

  get weight(): number {
    return this.totalWeight;
  }

  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V): this {
    const previous = this.entries.get(key);
    if (previous) {
      this.entries.delete(key);
      this.totalWeight -= previous.weight;
    }

    const measured = this.options.weigh ? this.options.weigh(value, key) : 1;
    const weight = Number.isFinite(measured) ? Math.max(1, Math.ceil(measured)) : 1;
    if (this.maxWeight !== undefined && weight > this.maxWeight && !this.options.keepOversizeLatest) {
      return this;
    }

    this.entries.set(key, { value, weight });
    this.totalWeight += weight;
    this.evict();
    return this;
  }

  delete(key: K): boolean {
    const previous = this.entries.get(key);
    if (!previous) return false;
    this.entries.delete(key);
    this.totalWeight -= previous.weight;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.totalWeight = 0;
  }

  private evict(): void {
    while (
      this.entries.size > this.maxEntries
      || (this.maxWeight !== undefined && this.totalWeight > this.maxWeight)
    ) {
      if (this.options.keepOversizeLatest && this.entries.size <= 1) break;
      const oldest = this.entries.keys().next().value as K | undefined;
      if (oldest === undefined && this.entries.size === 0) break;
      const entry = this.entries.get(oldest as K);
      if (!entry) break;
      this.entries.delete(oldest as K);
      this.totalWeight -= entry.weight;
    }
  }
}
