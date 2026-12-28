/**
 * PostCSS 兼容修复：旧版 Android System WebView（Chromium 113 等）解析
 * `border: 1px solid color-mix(in srgb, var(--x) 40%, var(--y))` 与
 * `box-shadow: 0 4px 16px color-mix(in srgb, var(--x) 16%, transparent)`
 * 时会把 color-mix 整段丢掉，颜色回退成 currentColor —— 页面上出现粗黑描边/黑影。
 *
 * 修复方式：把 shorthand 里带 var() 的 color-mix 抽成同规则的自定义属性，
 * shorthand 改成 `var(--yz-cm-xxxx)`；自定义属性在计算值阶段展开，旧 WebView 正常。
 * 仅处理实测会丢色的 border / box-shadow / text-shadow 三个属性。
 */
const crypto = require('node:crypto');

const TARGET_PROPS = new Set(['border', 'box-shadow', 'text-shadow']);

/** 找出值里所有平衡括号的 color-mix(...) 片段 */
function findColorMix(value) {
  const out = [];
  const re = /color-mix\(/gi;
  let m;
  while ((m = re.exec(value))) {
    let i = m.index + m[0].length;
    let depth = 1;
    while (i < value.length && depth > 0) {
      const ch = value[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    if (depth !== 0) break;
    out.push({ start: m.index, end: i, text: value.slice(m.index, i) });
    re.lastIndex = i;
  }
  return out;
}

module.exports = function yzColorMixShorthand() {
  return {
    postcssPlugin: 'yz-color-mix-shorthand',
    Declaration(decl) {
      const prop = decl.prop.toLowerCase();
      if (!TARGET_PROPS.has(prop)) return;
      if (!/color-mix\(/i.test(decl.value) || !/var\(/i.test(decl.value)) return;

      const mixes = findColorMix(decl.value).filter((item) => /var\(/i.test(item.text));
      if (!mixes.length) return;

      let value = decl.value;
      const vars = [];
      for (let i = mixes.length - 1; i >= 0; i--) {
        const mix = mixes[i];
        const hash = crypto.createHash('sha1').update(mix.text).digest('hex').slice(0, 8);
        const name = `--yz-cm-${hash}`;
        value = value.slice(0, mix.start) + `var(${name})` + value.slice(mix.end);
        vars.unshift({ name, text: mix.text });
      }

      const seen = new Set();
      for (const item of vars) {
        if (seen.has(item.name)) continue;
        seen.add(item.name);
        decl.cloneBefore({ prop: item.name, value: item.text });
      }
      decl.value = value;
    },
  };
};

module.exports.postcss = true;
