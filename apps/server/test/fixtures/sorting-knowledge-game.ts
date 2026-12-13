// 真实排序教育游戏工程 fixture（tasks/subscription-codex-provider-handoff-2026-12-08.md 第 3 步）
//
// 产出可直接落进游戏工程的真实可运行文件：index.html + src/main.js + design/knowledge.json。
// 游戏实现 groundTruth 所需的全部钩子：reset(seed) / step(action) / getState()
// / nextAction({strategy, ruleId}) / actionTags(action)。
//
// 动作编码为 `${roundIndex}:${methodId}`，这样 actionTags(action) 只凭动作本身
// 就能判断它落在哪一轮、是否违反该轮的主规则。

export interface SortingGameFixtureOptions {
  /** 是否写入 design/knowledge.json */
  withKnowledge?: boolean;
  /** 写入的 knowledge.json 内容；缺省用三规则有效表 */
  knowledge?: unknown;
  /** 是否暴露 nextAction / actionTags（关闭即模拟缺少策略钩子） */
  exposeNextAction?: boolean;
  exposeActionTags?: boolean;
  /** 误区无代价：所有排序方法比较次数相同 */
  costless?: boolean;
  /** nextAction 死循环：用于验证真实浏览器下的硬超时 */
  infiniteLoop?: boolean;
}

export const SORTING_GAME_KNOWLEDGE = {
  version: 1,
  goal: '根据输入有序程度选择排序方法，用真实比较次数证明选择依据。',
  rules: [
    {
      id: 'K1',
      kind: 'skill',
      statement: '接近有序时插入排序的比较次数接近 n，而不是固定执行 n log n。',
      misconception: '任何输入都优先归并排序。',
      source: 'CLRS §2.1-2.2',
      boundary: 'simplified',
      boundaryNote: '比较次数来自本工程自己的排序实现。',
      mechanic: '接近有序的输入只有少量逆序对。',
      verification: '比较 informed 与 mis:K1 的总比较次数。',
    },
    {
      id: 'K2',
      kind: 'skill',
      statement: '固定用末位元素作基准的快排在逆序输入上退化为平方级比较。',
      misconception: '快排平均很快，所以任何数据都能直接选末位基准快排。',
      source: 'CLRS §7.1-7.2',
      boundary: 'simplified',
      boundaryNote: '只模拟末位基准 Lomuto 分区。',
      mechanic: '逆序输入让每次分区都极度不均衡。',
      verification: '比较 informed 与 mis:K2 的总比较次数。',
    },
    {
      id: 'K3',
      kind: 'skill',
      statement: '大而随机的输入上，归并排序以稳定的 n log n 比较数胜过平方级方法。',
      misconception: '数据量不大时随便选平方级排序，比较次数差异可以忽略。',
      source: 'CLRS §2.3',
      boundary: 'simplified',
      boundaryNote: '只比较本工程三种实现的比较次数。',
      mechanic: '随机输入的逆序对数量接近 n²/4。',
      verification: '比较 informed 与 mis:K3 的总比较次数。',
    },
  ],
};

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>排序调度台</title>
  </head>
  <body>
    <canvas id="game" width="640" height="360"></canvas>
    <script src="./src/main.js"></script>
  </body>
</html>
`;

function mainScript(options: Required<Pick<SortingGameFixtureOptions,
  'exposeNextAction' | 'exposeActionTags' | 'costless' | 'infiniteLoop'>>): string {
  return `/* 排序调度台：真实可运行的排序教育游戏 fixture */
(function () {
  var CONFIG = {
    exposeNextAction: ${options.exposeNextAction},
    exposeActionTags: ${options.exposeActionTags},
    costless: ${options.costless},
    infiniteLoop: ${options.infiniteLoop},
  };

  var METHODS = ['insertion', 'merge', 'quick-last'];
  var METHOD_LABELS = { insertion: '插入排序', merge: '归并排序', 'quick-last': '末位基准快排' };

  function seededRandom(seed) {
    var state = (seed >>> 0) || 1;
    return function () {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function insertionComparisons(input) {
    var values = input.slice();
    var comparisons = 0;
    for (var index = 1; index < values.length; index += 1) {
      var current = values[index];
      var scan = index - 1;
      while (scan >= 0) {
        comparisons += 1;
        if (values[scan] <= current) break;
        values[scan + 1] = values[scan];
        scan -= 1;
      }
      values[scan + 1] = current;
    }
    return comparisons;
  }

  function mergeComparisons(input) {
    var comparisons = 0;
    function sort(values) {
      if (values.length <= 1) return values.slice();
      var middle = Math.floor(values.length / 2);
      var left = sort(values.slice(0, middle));
      var right = sort(values.slice(middle));
      var merged = [];
      var leftIndex = 0;
      var rightIndex = 0;
      while (leftIndex < left.length && rightIndex < right.length) {
        comparisons += 1;
        if (left[leftIndex] <= right[rightIndex]) merged.push(left[leftIndex++]);
        else merged.push(right[rightIndex++]);
      }
      while (leftIndex < left.length) merged.push(left[leftIndex++]);
      while (rightIndex < right.length) merged.push(right[rightIndex++]);
      return merged;
    }
    sort(input);
    return comparisons;
  }

  function quickLastComparisons(input) {
    var values = input.slice();
    var comparisons = 0;
    function sort(leftIndex, rightIndex) {
      if (leftIndex >= rightIndex) return;
      var pivot = values[rightIndex];
      var store = leftIndex;
      for (var scan = leftIndex; scan < rightIndex; scan += 1) {
        comparisons += 1;
        if (values[scan] <= pivot) {
          var swapped = values[store];
          values[store] = values[scan];
          values[scan] = swapped;
          store += 1;
        }
      }
      var moved = values[store];
      values[store] = values[rightIndex];
      values[rightIndex] = moved;
      sort(leftIndex, store - 1);
      sort(store + 1, rightIndex);
    }
    sort(0, values.length - 1);
    return comparisons;
  }

  function comparisonsFor(values, methodId) {
    if (methodId === 'insertion') return insertionComparisons(values);
    if (methodId === 'merge') return mergeComparisons(values);
    return quickLastComparisons(values);
  }

  function buildRounds(seed) {
    var nearlySorted = [];
    for (var index = 1; index <= 16; index += 1) nearlySorted.push(index);
    var firstSwap = nearlySorted[4];
    nearlySorted[4] = nearlySorted[5];
    nearlySorted[5] = firstSwap;
    var secondSwap = nearlySorted[11];
    nearlySorted[11] = nearlySorted[12];
    nearlySorted[12] = secondSwap;

    var reversed = [];
    for (var value = 20; value >= 1; value -= 1) reversed.push(value);

    var random = seededRandom((seed >>> 0) ^ 0xa53c9e1d);
    var shuffled = [];
    for (var item = 1; item <= 24; item += 1) shuffled.push(item * 3);
    for (var position = shuffled.length - 1; position > 0; position -= 1) {
      var target = Math.floor(random() * (position + 1));
      var held = shuffled[position];
      shuffled[position] = shuffled[target];
      shuffled[target] = held;
    }

    return [
      {
        id: 'nearly-sorted-truck',
        title: '几乎排好的冷链车',
        ruleId: 'K1',
        followMethod: 'insertion',
        misconceptionMethod: 'merge',
        values: nearlySorted,
      },
      {
        id: 'reversed-truck',
        title: '完全逆序的退货车',
        ruleId: 'K2',
        followMethod: 'merge',
        misconceptionMethod: 'quick-last',
        values: reversed,
      },
      {
        id: 'shuffled-truck',
        title: '大件混装车',
        ruleId: 'K3',
        followMethod: 'merge',
        misconceptionMethod: 'insertion',
        values: shuffled,
      },
    ];
  }

  function tagsFor(round, methodId) {
    if (round.ruleId === 'K1') return [methodId === 'insertion' ? 'K1:follow' : 'K1:violate'];
    if (round.ruleId === 'K2') return [methodId === 'quick-last' ? 'K2:violate' : 'K2:follow'];
    return [methodId === 'merge' ? 'K3:follow' : 'K3:violate'];
  }

  function parseAction(action) {
    var parts = String(action).split(':');
    return { index: Number(parts[0]), methodId: parts[1] };
  }

  var state = null;

  function reset(seed) {
    var rounds = buildRounds(seed);
    var referenceCost = 0;
    for (var index = 0; index < rounds.length; index += 1) {
      var round = rounds[index];
      round.costs = {};
      for (var method = 0; method < METHODS.length; method += 1) {
        var methodId = METHODS[method];
        round.costs[methodId] = CONFIG.costless
          ? round.values.length
          : comparisonsFor(round.values, methodId);
      }
      round.best = CONFIG.costless
        ? round.followMethod
        : METHODS.slice().sort(function (left, right) {
          return round.costs[left] - round.costs[right];
        })[0];
      referenceCost += round.costs[round.best];
    }
    state = {
      seed: seed,
      rounds: rounds,
      index: 0,
      totalCost: 0,
      referenceCost: referenceCost,
      budget: referenceCost + 4,
      status: 'playing',
      score: 0,
    };
    render();
    return true;
  }

  function step(action) {
    if (!state || state.status !== 'playing') return;
    var parsed = parseAction(action);
    var round = state.rounds[parsed.index];
    if (!round || METHODS.indexOf(parsed.methodId) < 0) return;
    state.totalCost += round.costs[parsed.methodId];
    state.index += 1;
    if (state.index >= state.rounds.length) {
      state.status = state.totalCost <= state.budget ? 'won' : 'lost';
      state.score = state.budget - state.totalCost;
    }
    render();
  }

  function getState() {
    if (!state) return null;
    return {
      score: state.score,
      status: state.status,
      round: state.index,
      totalCost: state.totalCost,
      budget: state.budget,
      referenceCost: state.referenceCost,
    };
  }

  function nextAction(request) {
    if (CONFIG.infiniteLoop) {
      while (true) { /* 故意死循环：验证真实浏览器下的硬超时 */ }
    }
    if (!state || state.status !== 'playing') return null;
    var round = state.rounds[state.index];
    var methodId = round.best;
    if (request && request.strategy === 'misconception' && request.ruleId === round.ruleId) {
      methodId = round.misconceptionMethod;
    }
    return state.index + ':' + methodId;
  }

  function actionTags(action) {
    var parsed = parseAction(action);
    var round = state && state.rounds[parsed.index];
    if (!round) return [];
    return tagsFor(round, parsed.methodId);
  }

  function render() {
    var canvas = document.getElementById('game');
    if (!canvas || !canvas.getContext) return;
    var context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#17211e';
    context.font = '16px sans-serif';
    context.fillText('排序调度台', 20, 32);
    if (!state) return;
    var round = state.rounds[Math.min(state.index, state.rounds.length - 1)];
    context.fillText('第 ' + (Math.min(state.index, state.rounds.length - 1) + 1) + ' / ' + state.rounds.length + ' 轮：' + round.title, 20, 64);
    context.fillText('总比较次数 ' + state.totalCost + ' / 预算 ' + state.budget, 20, 96);
    context.fillText('状态：' + state.status, 20, 128);
    for (var method = 0; method < METHODS.length; method += 1) {
      var methodId = METHODS[method];
      context.fillText(METHOD_LABELS[methodId] + '：' + round.costs[methodId] + ' 次', 20, 168 + method * 28);
    }
  }

  var hooks = { reset: reset, step: step, getState: getState };
  if (CONFIG.exposeNextAction) hooks.nextAction = nextAction;
  if (CONFIG.exposeActionTags) hooks.actionTags = actionTags;
  window.__yzGameTestHooks = hooks;

  reset(42);
})();
`;
}

export function sortingGameFixtureFiles(
  options: SortingGameFixtureOptions = {},
): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [
    { path: 'index.html', content: INDEX_HTML },
    {
      path: 'src/main.js',
      content: mainScript({
        exposeNextAction: options.exposeNextAction ?? true,
        exposeActionTags: options.exposeActionTags ?? true,
        costless: options.costless ?? false,
      }),
    },
  ];
  if (options.withKnowledge ?? true) {
    files.push({
      path: 'design/knowledge.json',
      content: `${JSON.stringify(options.knowledge ?? SORTING_GAME_KNOWLEDGE, null, 2)}\n`,
    });
  }
  return files;
}
