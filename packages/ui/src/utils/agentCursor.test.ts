import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_CURSOR_VARIANT,
  agentCursorOptions,
  getAgentCursorOption,
} from './agentCursor';

const REPO_ROOT = resolve(__dirname, '../../../..');
const BROWSER_PANEL = readFileSync(
  resolve(REPO_ROOT, 'packages/ui/src/components/BrowserPanel.vue'),
  'utf8',
);

describe('agent cursor assets', () => {
  it('exposes four consistent cursor choices', () => {
    expect(agentCursorOptions.map(option => option.id)).toEqual([
      'obsidian',
      'ice',
      'silver',
      'amber',
    ]);
    expect(agentCursorOptions.every(option => option.src.length > 0)).toBe(true);
  });

  it('resolves the default cursor and falls back to the first option', () => {
    expect(getAgentCursorOption()).toBe(getAgentCursorOption(DEFAULT_AGENT_CURSOR_VARIANT));
    expect(getAgentCursorOption(DEFAULT_AGENT_CURSOR_VARIANT).name).toBe('冰蓝');
  });

  it('renders the cursor asset through the shared image layer', () => {
    expect(BROWSER_PANEL).toContain(':data-cursor-variant="agentCursor.id"');
    expect(BROWSER_PANEL).toContain('class="cursor-arrow"');
    expect(BROWSER_PANEL).toContain(':src="agentCursor.src"');
    expect(BROWSER_PANEL).not.toContain('fill="#4a9eff" stroke="white"');
  });
});
