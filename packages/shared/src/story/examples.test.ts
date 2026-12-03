import { describe, expect, it } from 'vitest';
import { STORY_EXAMPLE_DEFINITIONS } from './examples.js';

describe('story studio default examples', () => {
  it('ships distinct, writable examples across useful genres', () => {
    expect(STORY_EXAMPLE_DEFINITIONS).toHaveLength(3);
    expect(new Set(STORY_EXAMPLE_DEFINITIONS.map((item) => item.genre))).toEqual(
      new Set(['悬疑', '都市', '科幻']),
    );
    for (const example of STORY_EXAMPLE_DEFINITIONS) {
      expect(example.title.trim()).not.toBe('');
      expect(example.logline.trim()).not.toBe('');
      expect(example.chapters.length).toBeGreaterThan(0);
      expect(example.chapters[0].content.trim().length).toBeGreaterThan(80);
    }
  });
});
