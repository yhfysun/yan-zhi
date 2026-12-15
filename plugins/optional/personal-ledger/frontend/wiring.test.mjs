// 前端接线自测：panel.html / settings.html 里必须存在 .mjs 引用的每个 id 与脚本。
// 插件窗口是独立 HTML 页，写错一个 id 就是「按钮点了没反应 / 半边白屏」，
// 而这类错误在 vue-tsc / 后端测试里都看不见——只能这样钉住。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

function idsIn(html) {
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
}

for (const [htmlFile, jsFile] of [['panel.html', 'panel.mjs'], ['settings.html', 'settings.mjs']]) {
  test(`${jsFile} 引用的每个 DOM id 都存在于 ${htmlFile}`, () => {
    const html = read(htmlFile);
    const js = read(jsFile);
    const ids = idsIn(html);
    const used = new Set();
    for (const m of js.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) used.add(m[1]);
    for (const m of js.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)) used.add(m[1]);
    const missing = [...used].filter((id) => !ids.has(id));
    assert.deepEqual(missing, [], `HTML 里缺这些 id：${missing.join(', ')}`);
  });

  test(`${jsFile} 引用的 querySelector 静态 id/class 有落点`, () => {
    const html = read(htmlFile);
    const js = read(jsFile);
    for (const m of js.matchAll(/querySelectorAll?\(\s*'#([A-Za-z0-9_-]+)/g)) {
      assert.ok(idsIn(html).has(m[1]), `#${m[1]} 选择器在 ${htmlFile} 中不存在`);
    }
  });

  test(`${htmlFile} 只引同目录相对脚本，且文件真实存在（离线插件不许引 CDN）`, () => {
    const html = read(htmlFile);
    assert.doesNotMatch(html, /https?:\/\/|cdn\./i, '不许出现外链脚本/CDN——断网就白屏');
    const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(srcs.length, '必须挂脚本');
    for (const s of srcs) {
      assert.ok(s.startsWith('./'), `脚本必须是同目录相对路径：${s}`);
      assert.ok(fs.existsSync(path.join(DIR, s.slice(2))), `缺文件 ${s}`);
    }
    for (const m of html.matchAll(/<link[^>]+href="([^"]+)"/g)) {
      assert.doesNotMatch(m[1], /^https?:/, '样式也不许外链');
    }
  });
}

test('charts.js 零依赖且被 panel.mjs 用上的导出都存在', () => {
  const charts = read('charts.js');
  assert.doesNotMatch(charts, /from\s+['"](?!\.)|require\s*\(|https?:\/\//, '图表必须零外部依赖（离线）');
  const panel = read('panel.mjs');
  const m = panel.match(/import\s*\{([^}]+)\}\s*from\s*'\.\/charts\.js'/);
  assert.ok(m, 'panel.mjs 需从 ./charts.js 引入');
  const wanted = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  for (const fn of wanted) {
    assert.match(charts, new RegExp(`export function ${fn}\\b`), `charts.js 未导出 ${fn}`);
  }
});

test('面板与设置页都声明了 viewport（移动端 320px 不破版的前提）', () => {
  for (const f of ['panel.html', 'settings.html']) {
    assert.match(read(f), /name="viewport"/, `${f} 缺 viewport`);
  }
  assert.match(read('panel.html'), /@media \(max-width: 760px\)/, '窄屏必须有响应式规则');
});
