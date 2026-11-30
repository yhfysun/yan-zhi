import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROUTE_TOOL_COVERAGE } from '../src/tool-coverage-manifest';

const REPO = resolve(__dirname, '..', '..', '..');

describe('接口工具覆盖审计', () => {
  it('每个 routes/*.ts 都必须登记覆盖状态', () => {
    const routeModules = readdirSync(resolve(REPO, 'apps/server/src/routes'))
      .filter((name) => name.endsWith('.ts'))
      .map((name) => name.slice(0, -3))
      .sort();
    expect(Object.keys(ROUTE_TOOL_COVERAGE).sort()).toEqual(routeModules);
  });

  it('internal / partial 必须说明原因，tooled 必须列出工具族', () => {
    for (const [module, entry] of Object.entries(ROUTE_TOOL_COVERAGE)) {
      if (entry.status === 'tooled') {
        expect(entry.tools.length, `${module} 未列出工具族`).toBeGreaterThan(0);
      } else {
        expect(entry.reason?.trim(), `${module} 未说明非纯工具原因`).toBeTruthy();
      }
    }
  });
});
