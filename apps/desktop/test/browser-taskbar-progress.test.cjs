// 任务栏进度条（2026-12-20）单元测试
// 直接从 main.cjs 抽取 ===TASKBAR-PROGRESS-START/END=== 之间的真实代码，
// 注入 fake downloadRecords / mainWindow 执行（不依赖 electron），验证契约：
//   ① 无进行中下载 → setProgressBar(-1) 清除；窗口缺失/销毁/无 API → 静默不抛
//   ② 聚合口径：多下载按字节加权；任一总量未知 → indeterminate；全部暂停 → paused
//   ③ 'updated' 高频触发下去重：状态没变不重复调原生 API
//   ④ 收口锚点：updateDownloadProgress 内必须调用 updateTaskbarProgress（唯一出口）
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const mainCjs = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
const start = mainCjs.indexOf('// ===TASKBAR-PROGRESS-START===');
const end = mainCjs.indexOf('// ===TASKBAR-PROGRESS-END===');
assert.ok(start > 0 && end > start, 'main.cjs 中未找到 TASKBAR-PROGRESS 哨兵块');
const block = mainCjs.slice(start, end);

function loadBlock(records, win) {
  const calls = [];
  const fakeWin = win === undefined ? {
    isDestroyed: () => false,
    setProgressBar: (value, opts) => { calls.push({ value, opts }); },
  } : win;
  const factory = new Function(
    'mainWindow',
    'downloadRecords',
    block + '\nreturn { updateTaskbarProgress };',
  );
  const api = factory(fakeWin, records);
  return { ...api, calls, win: fakeWin };
}

function rec(patch = {}) {
  return { id: 1, state: 'progressing', bytes: 0, totalBytes: 0, percent: null, paused: false, ...patch };
}

test('① 无进行中下载：setProgressBar(-1) 清除任务栏进度', () => {
  const api = loadBlock([rec({ state: 'completed', bytes: 100, totalBytes: 100, percent: 100 })]);
  api.updateTaskbarProgress();
  assert.deepStrictEqual(api.calls, [{ value: -1, opts: undefined }]);
});

test('① 无下载记录时同样清除', () => {
  const api = loadBlock([]);
  api.updateTaskbarProgress();
  assert.deepStrictEqual(api.calls, [{ value: -1, opts: undefined }]);
});

test('② 单下载按 bytes/total 报进度', () => {
  const api = loadBlock([rec({ bytes: 400, totalBytes: 1000, percent: 40 })]);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls.length, 1);
  assert.strictEqual(api.calls[0].value, 0.4);
  assert.strictEqual(api.calls[0].opts, undefined, '普通进行中不得带 paused/indeterminate 模式');
});

test('② 多下载按字节加权聚合（500/1000 + 200/400 = 0.5）', () => {
  const api = loadBlock([
    rec({ id: 1, bytes: 500, totalBytes: 1000, percent: 50 }),
    rec({ id: 2, bytes: 200, totalBytes: 400, percent: 50 }),
  ]);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls[0].value, 0.5);
});

test('② 任一总量未知 → indeterminate（流动条），不得谎报确定百分比', () => {
  const api = loadBlock([
    rec({ id: 1, bytes: 500, totalBytes: 1000, percent: 50 }),
    rec({ id: 2, bytes: 100, totalBytes: 0, percent: null }),
  ]);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls[0].value, 2);
  assert.deepStrictEqual(api.calls[0].opts, { mode: 'indeterminate' });
});

test('② 全部暂停 → paused 模式且保留已聚合的值', () => {
  const api = loadBlock([rec({ bytes: 400, totalBytes: 1000, percent: 40, paused: true })]);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls[0].value, 0.4);
  assert.deepStrictEqual(api.calls[0].opts, { mode: 'paused' });
});

test('② 终态下载不计入聚合（completed/interrupted 被排除）', () => {
  const api = loadBlock([
    rec({ id: 1, state: 'completed', bytes: 1000, totalBytes: 1000, percent: 100 }),
    rec({ id: 2, state: 'interrupted', bytes: 10, totalBytes: 1000 }),
  ]);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls[0].value, -1, '只剩终态记录时应清除任务栏进度');
});

test('③ 状态没变不重复调原生 API（updated 高频触发的去重）', () => {
  const api = loadBlock([rec({ bytes: 400, totalBytes: 1000, percent: 40 })]);
  api.updateTaskbarProgress();
  api.updateTaskbarProgress();
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls.length, 1, '同状态连续调用必须被 key 去重');
});

test('③ 进度推进跨过 1% 档位后才再次调用原生 API', () => {
  const records = [rec({ id: 1, bytes: 400, totalBytes: 1000, percent: 40 })];
  const api = loadBlock(records);
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls.length, 1);

  records[0].bytes = 404; // 0.404 → 量化仍 40，不调
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls.length, 1);

  records[0].bytes = 410; // 0.41 → 量化 41，调
  records[0].percent = 41;
  api.updateTaskbarProgress();
  assert.strictEqual(api.calls.length, 2);
  assert.strictEqual(api.calls[1].value, 0.41);
});

test('① 窗口缺失/已销毁/无 setProgressBar：静默不抛错', () => {
  assert.doesNotThrow(() => loadBlock([], null).updateTaskbarProgress(), 'mainWindow 为空不得抛错');
  assert.doesNotThrow(() => loadBlock([], { isDestroyed: () => true, setProgressBar() {} }).updateTaskbarProgress(), '已销毁窗口不得抛错');
  assert.doesNotThrow(() => loadBlock([], { isDestroyed: () => false }).updateTaskbarProgress(), '无 setProgressBar（旧测试 fake）不得抛错');
});

test('④ 收口锚点：updateDownloadProgress 内必须调用 updateTaskbarProgress（唯一出口）', () => {
  assert.match(mainCjs, /updateTaskbarProgress\(\);\s*return rec;/, '任务栏同步未挂在 updateDownloadProgress 出口');
});

test('④ 收口锚点：controlDownload 暂停/恢复路径同样经过 updateDownloadProgress（间接生效）', () => {
  const fnStart = mainCjs.indexOf('function controlDownload(');
  const fnEnd = mainCjs.indexOf('\nfunction ', fnStart + 10);
  const body = mainCjs.slice(fnStart, fnEnd);
  assert.match(body, /item\.pause\(\)/);
  assert.match(body, /updateDownloadProgress\(rec, item\.getReceivedBytes\(\)/, 'pause/resume 后必须经唯一出口刷新（含任务栏）');
});
