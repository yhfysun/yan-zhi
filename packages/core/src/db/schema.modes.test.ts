import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('local conversation mode schema migration', () => {
  it('adds conversation.mode before backfilling space.modes_json from it', () => {
    const source = readFileSync(resolve(__dirname, 'schema.ts'), 'utf8');
    const modeColumn = source.indexOf("ALTER TABLE conversation ADD COLUMN mode TEXT DEFAULT 'office'");
    const modeBackfill = source.indexOf("UPDATE conversation SET mode = 'office'");
    const spaceBackfill = source.indexOf('UPDATE space SET modes_json = COALESCE');
    expect(modeColumn).toBeGreaterThan(-1);
    expect(modeBackfill).toBeGreaterThan(modeColumn);
    expect(spaceBackfill).toBeGreaterThan(modeBackfill);
  });
});
