/**
 * 打包选择集的运行时消费（P5）。
 *
 * 打包脚本按 --plugins 选择集裁出插件目录（未选移出、不进安装包），并把结果写进
 * `edition.json.pluginsExcluded`；`main.cjs` 以 `YZ_BUILD_PLUGINS_EXCLUDED` 注入后端。
 * 后端据此**跳过未选插件的注册** —— 否则源码兜底注册仍会把插件拉起来（目录没了、
 * 插件却还在：包里"看起来有"、实际只有后端没界面，比整块缺席更难查）。
 *
 * 缺省（开发态 / 存量包没有该 env）时集合为空，行为与 P5 之前完全一致。
 *
 * ── slim packaging（自选模式精简打包）扩展 ──
 * `YZ_BUILD_MODES` 是**模式**选择集（与前端 select-modes.cjs 同源），用于：
 *   1) `routeEnabled(key)`：模式专属路由的运行时二次闸（生成表已物理裁剪，这里是兜底）；
 *   2) 精简包内嵌后端 index.js 由打包脚本写入该 env，行为与裁剪结果一致。
 * 未设置该 env 时一律「全开」，保证存量包与 dev 行为不变。
 */
import { BACKEND_ROUTE_MODES } from '../generated/build-routes.js';

const PLUGIN_ID_RE = /^[a-z][a-z0-9-]*$/;

/** 解析逗号/空格分隔的插件 id 列表；非法项与空值一律忽略（环境变量来自打包脚本，容忍脏值）。 */
export function parsePluginIdList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  const out: string[] = [];
  for (const part of raw.split(/[,\s]+/)) {
    const id = part.trim();
    if (!id || !PLUGIN_ID_RE.test(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** 本次构建被排除的插件 id 集合（默认读 YZ_BUILD_PLUGINS_EXCLUDED）。 */
export function excludedPluginIds(raw: unknown = process.env.YZ_BUILD_PLUGINS_EXCLUDED): Set<string> {
  return new Set(parsePluginIdList(raw));
}

/**
 * 本次构建**选中**的模式集合；未设置 YZ_BUILD_MODES 时返回 null（= 全量，不做任何 gate）。
 *
 * ★ 返回 null 而不是空集合：空集合在语义上等于「一个模式都不要」，那会让所有模式专属
 *   路由静默消失；未设置才是「不知道 → 保持历史全开行为」。
 */
export function selectedModes(raw: unknown = process.env.YZ_BUILD_MODES): Set<string> | null {
  const list = parsePluginIdList(raw);
  return list.length ? new Set(list) : null;
}

/**
 * 模式专属路由是否启用。
 *
 * 判定链：生成表里有没有 loader（物理裁剪的权威）→ 运行时模式集合是否覆盖它（兜底）。
 * 两条都放行才挂载；任一不满足即不挂载，未选模式的路由在精简包里表现为 404。
 *
 * @param key build/backend-routes.catalog.json 里的路由 key
 */
export function routeEnabled(key: string, raw: unknown = process.env.YZ_BUILD_MODES): boolean {
  const modes = BACKEND_ROUTE_MODES[key];
  // catalog 里没有 / modes 为空 = 基座路由，恒在
  if (!modes || modes.length === 0) return true;
  const selected = selectedModes(raw);
  if (!selected) return true;
  return modes.some((m) => selected.has(m));
}
