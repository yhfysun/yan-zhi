import { describe, expect, it } from 'vitest';
import { BoundedLruCache } from './bounded-lru';

describe('BoundedLruCache', () => {
  it('evicts the least recently used entry when maxEntries is exceeded', () => {
    const cache = new BoundedLruCache<string, string>({ maxEntries: 2 });
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C');

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('A');
    expect(cache.get('c')).toBe('C');
    expect(cache.size).toBe(2);
  });

  it('evicts oldest entries until aggregate weight is under budget', () => {
    const cache = new BoundedLruCache<string, string>({
      maxEntries: 10,
      maxWeight: 10,
      weigh: (value) => value.length,
    });
    cache.set('a', '12345');
    cache.set('b', '123456');
    expect(cache.weight).toBe(6);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('123456');
    expect(cache.size).toBe(1);
  });

  it('does not retain an oversized value unless it is allowed as the latest value', () => {
    const rejected = new BoundedLruCache<string, string>({
      maxEntries: 2,
      maxWeight: 4,
      weigh: (value) => value.length,
    });
    rejected.set('huge', '123456789');
    expect(rejected.size).toBe(0);

    const keepLatest = new BoundedLruCache<string, string>({
      maxEntries: 2,
      maxWeight: 4,
      weigh: (value) => value.length,
      keepOversizeLatest: true,
    });
    keepLatest.set('old', '12');
    keepLatest.set('huge', '123456789');
    expect(keepLatest.get('old')).toBeUndefined();
    expect(keepLatest.get('huge')).toBe('123456789');
    expect(keepLatest.size).toBe(1);
  });
});
