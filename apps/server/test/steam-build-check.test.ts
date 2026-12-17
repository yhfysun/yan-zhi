import { describe, it, expect } from 'vitest';
import { checkSteamBuildVdf } from '../src/services/steam-build-check.js';

// buildSteamAppVdf / buildSteamDepotVdf 未导出，用等价的合法 vdf 文本做正/负例。
const GOOD_APP = (depotFile = 'depot_build_123.vdf') => `"AppBuild"
{
  "AppID" "888"
  "Desc" "t"
  "BuildOutput" "./out"
  "ContentRoot" "./dist"
  "SetLive" "test"
  "Preview" "0"
  "Depots" { "${depotFile ? '123' : '123'}" "${depotFile}" }
}`;
const GOOD_DEPOT = `"DepotBuildConfig"
{
  "DepotID" "123"
  "ContentRoot" "./dist"
  "FileMapping" { "LocalPath" "*" "DepotPath" "." "recursive" "1" }
}`;

describe('checkSteamBuildVdf（移植 check_steam_build.py 静态核心）', () => {
  const readDepot = (f: string) => (f === 'depot_build_123.vdf' ? GOOD_DEPOT : null);

  it('合法 AppBuild + Depot：ok=true', () => {
    const r = checkSteamBuildVdf(GOOD_APP(), readDepot);
    expect(r.problems, JSON.stringify(r.problems)).toHaveLength(0);
    expect(r.ok).toBe(true);
    expect(r.depotIds).toContain('123');
  });

  it('AppID 非数字 → appid-not-numeric', () => {
    const r = checkSteamBuildVdf(GOOD_APP().replace('"AppID" "888"', '"AppID" "abc"'), readDepot);
    expect(r.problems.some((p) => p.code === 'appid-not-numeric')).toBe(true);
  });

  it('无 Depots 块 → depots-missing', () => {
    const r = checkSteamBuildVdf(`"AppBuild"\n{ "AppID" "1" "ContentRoot" "." }`, () => null);
    expect(r.problems.some((p) => p.code === 'depots-missing')).toBe(true);
  });

  it('depot 脚本缺失 → depot-script-missing', () => {
    const r = checkSteamBuildVdf(GOOD_APP('missing.vdf'), () => null);
    expect(r.problems.some((p) => p.code === 'depot-script-missing')).toBe(true);
  });

  it('DepotID 与键不一致 → depotid-mismatch', () => {
    const r = checkSteamBuildVdf(GOOD_APP(), (f) => (f === 'depot_build_123.vdf' ? GOOD_DEPOT.replace('"DepotID" "123"', '"DepotID" "999"') : null));
    expect(r.problems.some((p) => p.code === 'depotid-mismatch')).toBe(true);
  });

  it('Depot 无 FileMapping → depot-empty', () => {
    const r = checkSteamBuildVdf(GOOD_APP(), (f) => (f === 'depot_build_123.vdf' ? `"DepotBuildConfig"\n{ "DepotID" "123" "ContentRoot" "./d" }` : null));
    expect(r.problems.some((p) => p.code === 'depot-empty')).toBe(true);
  });

  it('误传 depot 脚本（非 AppBuild）→ not-appbuild', () => {
    const r = checkSteamBuildVdf(GOOD_DEPOT, () => null);
    expect(r.problems.some((p) => p.code === 'not-appbuild')).toBe(true);
  });
});
