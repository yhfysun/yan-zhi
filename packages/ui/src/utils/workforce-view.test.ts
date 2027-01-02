// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { lastWorkforceRoute, readWorkforceView, saveWorkforceView, workforceRouteOf } from './workforce-view';

describe('workforce-view · 记住大厦/星系上次视图', () => {
  beforeEach(() => localStorage.clear());

  it('首次没有记录时默认大厦', () => {
    expect(readWorkforceView()).toBe('tower');
    expect(lastWorkforceRoute()).toBe('/tower');
  });

  it('切到星系后记住，下次进入回到 /nebula', () => {
    saveWorkforceView('nebula');
    expect(readWorkforceView()).toBe('nebula');
    expect(lastWorkforceRoute()).toBe('/nebula');
    expect(workforceRouteOf('nebula')).toBe('/nebula');
  });

  it('再切回大厦时覆盖记录', () => {
    saveWorkforceView('nebula');
    saveWorkforceView('tower');
    expect(readWorkforceView()).toBe('tower');
    expect(lastWorkforceRoute()).toBe('/tower');
  });

  it('非法存储值回落大厦，不抛错', () => {
    localStorage.setItem('yz:workforce_view', 'weird');
    expect(readWorkforceView()).toBe('tower');
  });
});
