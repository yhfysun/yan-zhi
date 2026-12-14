// 数值输入 fixture：确定性“目标分拣”小游戏，专供 game-env-arena-e2e 真实浏览器验证。
//
// 规则：5 轮，每轮公开 target=(seed+round)%3；step(input) 猜对 +1 分、猜错 -1 分；
// 必须满分（5/5）才 won。informed（nextAction 读 target）必胜；greedy 恒 0 必败
// （target 序列必然含非 0）；random 五连中概率 1/243，留出集期望胜率≈0。
// → 真实浏览器上 arena 应判 passed（mastery≥0.15）。

export const ARENA_ENV_MANIFEST = {
  version: 1,
  goal: '每轮按观察到的目标编号选择动作。',
  actionSpace: [{ id: 0 }, { id: 1 }, { id: 2 }],
  observationFields: ['round', 'target', 'score', 'status'],
  difficultyTiers: [
    { id: 'train', seeds: [1, 2, 3, 4] },
    { id: 'heldout', seeds: [5, 6, 7, 8] },
  ],
  split: { train: ['train'], heldout: ['heldout'] },
  deterministic: true,
};

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head><meta charset="utf-8" /><title>目标分拣</title></head>
  <body>
    <canvas id="game" width="640" height="360"></canvas>
    <script src="./src/main.js"></script>
  </body>
</html>
`;

const MAIN_JS = `/* 目标分拣：数值输入确定性 fixture（真实可运行） */
(function () {
  var ROUNDS = 5;
  var state = null;

  function targetAt(seed, round) {
    return (seed + round) % 3;
  }

  function reset(seed) {
    state = { seed: seed >>> 0, round: 0, score: 0, status: 'playing' };
    render();
    return true;
  }

  function step(input) {
    if (!state || state.status !== 'playing') return;
    var n = Math.floor(Number(input));
    if (n !== 0 && n !== 1 && n !== 2) return;
    var target = targetAt(state.seed, state.round);
    state.score += n === target ? 1 : -1;
    state.round += 1;
    if (state.round >= ROUNDS) {
      state.status = state.score >= ROUNDS ? 'won' : 'lost';
    }
    render();
  }

  function getState() {
    if (!state) return null;
    return {
      score: state.score,
      status: state.status,
      round: state.round,
      target: targetAt(state.seed, Math.min(state.round, ROUNDS - 1)),
    };
  }

  function nextAction() {
    if (!state || state.status !== 'playing') return null;
    return targetAt(state.seed, state.round);
  }

  function render() {
    var canvas = document.getElementById('game');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#101418';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0f9f8f';
    ctx.font = '16px sans-serif';
    if (state) {
      ctx.fillText('第 ' + Math.min(state.round + 1, ROUNDS) + ' 轮 · 目标 ' + targetAt(state.seed, Math.min(state.round, ROUNDS - 1)) + ' · 得分 ' + state.score + ' · ' + state.status, 20, 40);
    }
  }

  window.__yzGameTestHooks = { reset: reset, step: step, getState: getState, nextAction: nextAction };
  reset(42);
})();
`;

export function arenaFixtureFiles(withEnv = true): Array<{ path: string; content: string }> {
  const files = [
    { path: 'index.html', content: INDEX_HTML },
    { path: 'src/main.js', content: MAIN_JS },
  ];
  if (withEnv) {
    files.push({ path: 'design/env.json', content: `${JSON.stringify(ARENA_ENV_MANIFEST, null, 2)}\n` });
  }
  return files;
}
