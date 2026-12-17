// Steam AppBuild VDF 静态预检 —— 移植 awesome-gamedev-agent-skills/workflows/steam-publish
// 的 check_steam_build.py 核心静态检查（Apache-2.0，见 build/game-studio/NOTICE.md）。
//
// 为什么不移植全部 996 行：上游还做了通配符文件枚举/大小写/跨平台路径等重活，依赖真实磁盘目录。
// 我们的发布链路（game-release-adapter）会自己生成结构正确的 app_build.vdf，真正会出错的是
// 「配置面」——AppID/DepotID 非数字、缺 Depots、DepotID 与键不一致、depot 脚本缺失、空映射。
// 这里覆盖这些上传前就能确定的静态项，零依赖、可离线单测；不跑 steamcmd、不写盘。
export interface SteamCheckProblem {
  code: string;
  message: string;
}

export interface SteamBuildCheckResult {
  ok: boolean;
  appId?: string;
  depotIds: string[];
  problems: SteamCheckProblem[];
}

/** 从 VDF 文本里抓 `"Key" "value"` 形式的第一处值（够覆盖我们生成的扁平键）。 */
function vdfValue(text: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s+"([^"]*)"`, 'i');
  const m = re.exec(text);
  return m ? m[1] : undefined;
}

/** 抓 Depots 块里的 "depotId" "depotFile.vdf" 映射。 */
function parseDepots(text: string): Array<{ id: string; file?: string }> {
  const start = text.search(/"Depots"\s*\{/i);
  if (start < 0) return [];
  // 从 Depots 块起，花括号配平取块内文本
  let i = text.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  const block = end > start ? text.slice(start, end) : '';
  const out: Array<{ id: string; file?: string }> = [];
  const re = /"(\d+)"\s+(?:"([^"]+)"|\{)/g; // 键为数字 depotId；值要么脚本路径，要么内联 { }
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) out.push({ id: m[1], file: m[2] });
  return out;
}

/**
 * 校验一个 AppBuild vdf 文本。
 * @param appVdfText app_build.vdf 全文
 * @param readDepot 读取被引用 depot 脚本内容（不存在返回 null）——用于 DepotID/ContentRoot/FileMapping 校验
 */
export function checkSteamBuildVdf(
  appVdfText: string,
  readDepot: (fileName: string) => string | null,
): SteamBuildCheckResult {
  const problems: SteamCheckProblem[] = [];
  if (!/"AppBuild"/i.test(appVdfText)) {
    return { ok: false, depotIds: [], problems: [{ code: 'not-appbuild', message: '这不是 AppBuild 脚本（可能误传了 depot 脚本）' }] };
  }

  const appId = vdfValue(appVdfText, 'AppID');
  if (appId === undefined) problems.push({ code: 'appid-missing', message: 'AppBuild 缺少 AppID' });
  else if (!/^\d+$/.test(appId)) problems.push({ code: 'appid-not-numeric', message: `AppID "${appId}" 不是数字，steamcmd 会把它当异常配置` });

  const contentRoot = vdfValue(appVdfText, 'ContentRoot');
  if (!contentRoot) problems.push({ code: 'app-contentroot-missing', message: 'AppBuild 缺少 ContentRoot（steamcmd 找不到要上传的目录）' });

  const depots = parseDepots(appVdfText);
  if (!depots.length) problems.push({ code: 'depots-missing', message: '没有 Depots 块，或为空——不会上传任何内容' });

  const seen = new Set<string>();
  for (const d of depots) {
    if (seen.has(d.id)) { problems.push({ code: 'depot-duplicate', message: `DepotID ${d.id} 重复` }); continue; }
    seen.add(d.id);
    if (!d.file) {
      // 内联 DepotBuild：这里不深解，只提示交由 steamcmd（保守不判失败）
      continue;
    }
    const depotText = readDepot(d.file);
    if (depotText === null) {
      problems.push({ code: 'depot-script-missing', message: `DepotID ${d.id} 指向的脚本不存在：${d.file}` });
      continue;
    }
    const depotId = vdfValue(depotText, 'DepotID');
    if (!depotId) problems.push({ code: 'depotid-missing', message: `${d.file} 缺少 DepotID` });
    else if (depotId !== d.id) problems.push({ code: 'depotid-mismatch', message: `${d.file} 的 DepotID ${depotId} 与 AppBuild 里的键 ${d.id} 不一致` });
    else if (!/^\d+$/.test(depotId)) problems.push({ code: 'depotid-not-numeric', message: `DepotID "${depotId}" 不是数字` });
    if (!vdfValue(depotText, 'ContentRoot')) problems.push({ code: 'depot-contentroot-missing', message: `${d.file} 缺少 ContentRoot` });
    if (!/"FileMapping"/i.test(depotText)) problems.push({ code: 'depot-empty', message: `${d.file} 没有 FileMapping，可能上传 0 个文件` });
  }

  return { ok: problems.length === 0, appId, depotIds: [...seen], problems };
}
