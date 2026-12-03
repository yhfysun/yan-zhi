// 弹幕玩法模板生成器（game-studio · 直播互动）
//
// 用途：把 live 模块的五个弹幕玩法移植成**可 Remix 的独立游戏工程**，
// 让粉丝能自己改主题/美术/规则后开直播玩，弹幕通过 __yzDanmakuHandler 驱动战局。
//
// 设计约束：
//   - 单文件自包含（index.html + src/main.js），不依赖宿主与外部资源，导出/分享都能跑；
//   - 确定性：同种子 + 同弹幕序列 → 同样结果（仿真钩子要能重放）；
//   - 无宿主时静默：没有 __yzDanmaku 时游戏照常当单机跑（导出包直接打开不报错）。
//
// 玩法移植自 packages/ui/src/components/live/danmaku/（赤壁/观星/甜咸/姓氏/MBTI），
// 保留阵营、门槛、判定时刻与战报口径，视觉重做为可改的自包含实现。

export interface DanmakuPlaySpec {
  /** 模板 slug（确定性 id 用） */
  slug: string;
  /** 玩法键（与 live 引擎一致，便于对照） */
  key: string;
  title: string;
  description: string;
  sideA: string;
  sideB: string;
  colorA: string;
  colorB: string;
  /** 拉锯起始值（甜咸 50，其余 0） */
  startAt: number;
  /** 改写方过此值算改写成功 */
  gate: number;
  /** 团队抢榜（姓氏/MBTI）：不走拉锯，弹幕/礼物按队记票 */
  team: boolean;
  /** 弹幕关键词 → 站队（团队玩法里是「投给某队」） */
  wordsA: string[];
  wordsB: string[];
  /** 场景基调（决定绘制配色与元素） */
  theme: 'battle' | 'stars' | 'debate' | 'board' | 'quiz';
}

export const DANMAKU_PLAY_SPECS: DanmakuPlaySpec[] = [
  {
    slug: 'danmaku-chibi',
    key: 'chibi',
    title: '赤壁 · 借东风',
    description: '曹操大军压境 vs 东吴水军。弹幕发「风」借东风，发「火」烧曹营，风火到 60% 改写赤壁结局。',
    sideA: '东吴（改写方）',
    sideB: '曹军（守常方）',
    colorA: '#ff7a45',
    colorB: '#5b8ff9',
    startAt: 0,
    gate: 60,
    team: false,
    wordsA: ['东风', '借风', '起风', '风'],
    wordsB: ['稳', '守', '不动', '静'],
    theme: 'battle',
  },
  {
    slug: 'danmaku-stars',
    key: 'stars',
    title: '观星台 · 天命',
    description: '客星犯心宿主兵灾。发「点灯」点亮主星，星力到 60% 则这一夜天命可违。',
    sideA: '人力（改写方）',
    sideB: '天命（守常方）',
    colorA: '#c3a6ff',
    colorB: '#8fa6ff',
    startAt: 0,
    gate: 60,
    team: false,
    wordsA: ['点灯', '观星', '亮'],
    wordsB: ['守心', '随命'],
    theme: 'stars',
  },
  {
    slug: 'danmaku-debate',
    key: 'debate',
    title: '甜咸之争 · 豆腐脑',
    description: '甜的赢了还是咸的赢了。发「甜」或「咸」各自加码，到 60% 定输赢，平局按基线判。',
    sideA: '甜党（改写方）',
    sideB: '咸党（守常方）',
    colorA: '#ffc857',
    colorB: '#4ec9b0',
    startAt: 50,
    gate: 60,
    team: false,
    wordsA: ['甜', '甜的'],
    wordsB: ['咸', '咸的'],
    theme: 'debate',
  },
  {
    slug: 'danmaku-surname',
    key: 'surname',
    title: '百家姓 · 抢榜',
    description: '弹幕报出自己的姓，按姓的笔画数自动分队抢榜。直播结束时笔画多的一方登顶。',
    sideA: '多笔队',
    sideB: '少笔队',
    colorA: '#d4a373',
    colorB: '#83a598',
    startAt: 0,
    gate: 0,
    team: true,
    wordsA: [],
    wordsB: [],
    theme: 'board',
  },
  {
    slug: 'danmaku-mbti',
    key: 'mbti',
    title: 'MBTI · 十六型阵营战',
    description: '弹幕发自己的 MBTI（如 INFP）。按 I/E 分两大阵营抢票，结束时看哪方人多势众。',
    sideA: '内向 I 方',
    sideB: '外向 E 方',
    colorA: '#b39ddb',
    colorB: '#ffab91',
    startAt: 0,
    gate: 0,
    team: true,
    wordsA: [],
    wordsB: [],
    theme: 'quiz',
  },
];

const THEME_PALETTE: Record<DanmakuPlaySpec['theme'], { bg: string; bg2: string; ink: string; dim: string }> = {
  battle: { bg: '#160f0c', bg2: '#2a1a12', ink: '#ffe8d6', dim: '#a8836a' },
  stars: { bg: '#070a18', bg2: '#0a0d1c', ink: '#e8eeff', dim: '#7f8cb3' },
  debate: { bg: '#12130f', bg2: '#1c1e17', ink: '#f4f1e4', dim: '#9a9782' },
  board: { bg: '#14100d', bg2: '#241a14', ink: '#f0e6d8', dim: '#9c8b78' },
  quiz: { bg: '#131019', bg2: '#1e1a29', ink: '#f1ecfa', dim: '#9b91b5' },
};

export interface DanmakuPlayFile {
  path: string;
  content: string;
}

/** 生成一个弹幕玩法工程的完整文件集 */
export function buildDanmakuPlayFiles(spec: DanmakuPlaySpec, opts: { title?: string } = {}): DanmakuPlayFile[] {
  const title = opts.title || spec.title;
  const palette = THEME_PALETTE[spec.theme];
  return [
    { path: 'index.html', content: playHtml(title) },
    { path: 'src/main.js', content: playMainJs(spec, title, palette) },
    { path: 'README.md', content: playReadme(spec, title) },
  ];
}

function playHtml(title: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
  <title>${title}</title>
  <!-- 内联空图标：避免浏览器自动请求 /favicon.ico 产生一条 404（证据面板会当错误） -->
  <link rel="icon" href="data:," />
  <style>
    html, body { margin: 0; padding: 0; height: 100%; background: #101418; overflow: hidden; }
    #game { display: block; width: 100vw; height: 100vh; touch-action: none; }
  </style>
</head>
<body>
  <canvas id="game" width="540" height="960"></canvas>
  <script src="./src/main.js"></script>
</body>
</html>
`;
}

function playReadme(spec: DanmakuPlaySpec, title: string): string {
  return `# ${title}

言智游戏工作室 · 弹幕玩法模板（源自直播模块「${spec.key}」玩法）。

## 玩法

- 阵营：**${spec.sideA}** vs **${spec.sideB}**
- ${spec.team ? '团队抢榜：弹幕/礼物给所在队记票，结束时票多者胜。' : `拉锯战：改写方需把改写度推到 **${spec.gate}%** 才算改写成功（起始 ${spec.startAt}%）。`}

## 接直播弹幕（直播互动）

游戏已接入言智弹幕桥。在游戏工作室预览工具条打开「直播互动」后，
观众弹幕会实时投递进游戏，由 \`window.__yzDanmakuHandler\` 消费：

\`\`\`js
window.__yzDanmakuHandler = (ev) => {
  // ev = { kind: 'comment' | 'gift' | 'follow', user, text, giftId?, value?, at }
}
\`\`\`

也可以注册多个监听：\`window.__yzDanmaku.on(fn)\`。

## 改造建议（Remix 后）

- 换阵营名/配色：\`src/main.js\` 顶部的 \`SIDES\` 与 \`PALETTE\`
- 换弹幕关键词：\`WORDS\`
- 换门槛与起始值：\`GATE\` / \`START_AT\`
- 换画面：\`draw()\` 里按 \`theme\` 分支重画即可

## 导出后单独运行

导出 ZIP 直接打开也能玩（单机模式：没有弹幕就按基线跑完一局）。
直播互动需要配合言智宿主（预览窗或分享页）使用。
`;
}

function playMainJs(
  spec: DanmakuPlaySpec,
  title: string,
  palette: { bg: string; bg2: string; ink: string; dim: string },
): string {
  // 注意：这里是生成到工程里的源码字符串，反斜杠需转义。保持可读、可改。
  return `// ${title} — 弹幕玩法（言智游戏工作室模板）
// 规则：${spec.team ? '团队抢榜，弹幕/礼物按队记票' : `拉锯战，改写方到 ${spec.gate}% 算改写成功`}
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;

// ===== 可改配置 =====
const SIDES = {
  a: { name: ${JSON.stringify(spec.sideA)}, color: ${JSON.stringify(spec.colorA)} },
  b: { name: ${JSON.stringify(spec.sideB)}, color: ${JSON.stringify(spec.colorB)} },
};
const PALETTE = {
  bg: ${JSON.stringify(palette.bg)},
  bg2: ${JSON.stringify(palette.bg2)},
  ink: ${JSON.stringify(palette.ink)},
  dim: ${JSON.stringify(palette.dim)},
};
const WORDS = {
  a: ${JSON.stringify(spec.wordsA)},
  b: ${JSON.stringify(spec.wordsB)},
};
const GATE = ${spec.gate};
const START_AT = ${spec.startAt};
const TEAM = ${spec.team};
const THEME = ${JSON.stringify(spec.theme)};
const ROUND_MS = 60000;   // 一局 60 秒
const JUDGE_AT = 40000;   // 40 秒判定
const GIFT_PUSH = { fairy: 2, pill: 3, mirror: 4, donut: 8, battery: 12, bomb: 16, airdrop: 10, super: 24, jet: 36 };

// ===== 状态 =====
const state = {
  startedAt: 0,
  rewrite: START_AT,
  votes: { a: 0, b: 0 },
  joins: { a: 0, b: 0 },
  resolved: false,
  outcome: null,
  comboTop: null,
  combo: { user: '', n: 0 },
  floats: [],
  banner: null,
  log: [],
  rngSeed: 42,
  floatSeq: 0,
  /** 姓氏玩法：每个投过的姓累计票数（画进格阵，字越大票越多） */
  surnameCount: {},
  /** MBTI 玩法：每个型号累计票数（16 格分别计数） */
  typeCount: {},
  /** 观众明确选边（1/2 或玩法关键词）；礼物未选边时按昵称稳定分边 */
  viewerSides: {},
  joined: { a: 0, b: 0 },
  /** 局内已运行毫秒（战场事件时间轴用） */
  elapsed: 0,
};

function rand() {
  // 确定性伪随机：同种子同序列（仿真重放一致）
  state.rngSeed = (state.rngSeed * 1103515245 + 12345) & 0x7fffffff;
  return state.rngSeed / 0x7fffffff;
}

function reset(seed) {
  state.startedAt = performance.now();
  state.rewrite = START_AT;
  state.votes = { a: 0, b: 0 };
  state.joins = { a: 0, b: 0 };
  state.resolved = false;
  state.outcome = null;
  state.combo = { user: '', n: 0 };
  state.comboTop = null;
  state.floats = [];
  state.banner = null;
  state.log = [];
  state.surnameCount = {};
  state.typeCount = {};
  state.viewerSides = {};
  state.joined = { a: 0, b: 0 };
  state.floatSeq = 0;
  state.rngSeed = Number.isFinite(seed) ? seed : 42;
}

function sideOf(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (WORDS.a.some((w) => t === w || t.includes(w))) return 'a';
  if (WORDS.b.some((w) => t === w || t.includes(w))) return 'b';
  // 团队玩法：姓氏/MBTI 等自定义归类
  if (THEME === 'quiz' && /^[IEie]/.test(t)) return t[0].toUpperCase() === 'E' ? 'b' : 'a';
  if (THEME === 'board' && /^[\\u4e00-\\u9fa5]$/.test(t)) return strokeCount(t) >= 8 ? 'a' : 'b';
  return null;
}

function stableSide(user) {
  const text = String(user || '观众');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2 === 0 ? 'a' : 'b';
}

function assignSide(user, side) {
  const previous = state.viewerSides[user];
  if (previous === side) return;
  if (previous) state.joined[previous] = Math.max(0, state.joined[previous] - 1);
  state.viewerSides[user] = side;
  state.joined[side] += 1;
}

function sideForUser(user) {
  const side = state.viewerSides[user] || stableSide(user);
  assignSide(user, side);
  return side;
}

function strokeCount(ch) {
  // 简化笔画估算不够准，这里用常用字表兜底：不在表里按 8 笔中性处理
  const TABLE = { 王: 4, 李: 7, 张: 7, 刘: 6, 陈: 7, 杨: 7, 赵: 9, 黄: 11, 周: 8, 吴: 7, 徐: 10, 孙: 6, 胡: 9, 朱: 6, 高: 10, 林: 8, 何: 7, 郭: 10, 马: 3, 罗: 8 };
  return TABLE[ch] || 8;
}

function push(event) {
  applyDanmaku(event);
}

// ===== 弹幕桥（宿主投递） =====
function applyDanmaku(ev) {
  if (!ev || typeof ev !== 'object') return;
  const kind = ev.kind === 'gift' ? 'gift' : ev.kind === 'follow' ? 'follow' : 'comment';
  const user = String(ev.user || '观众').slice(0, 16);

  if (kind === 'gift') {
    const push = GIFT_PUSH[ev.giftId] || Math.min(24, Math.max(2, Number(ev.value) || 2));
    const side = sideForUser(user);
    if (!state.resolved) {
      if (TEAM) state.votes[side] += 1;
      else state.rewrite = clamp(state.rewrite + push * (side === 'a' ? 1 : -1), 0, 100);
    }
    float(user + ' 送出 ' + (ev.giftName || '礼物') + ' → ' + SIDES[side].name, SIDES[side].color);
    return;
  }

  if (kind === 'follow') {
    const side = sideForUser(user);
    if (!state.resolved && !TEAM) state.rewrite = clamp(state.rewrite + (side === 'a' ? 1 : -1), 0, 100);
    float(user + ' 关注了', PALETTE.dim);
    return;
  }

  const text = String(ev.text || '').trim();
  if (text === '1' || text === '2') {
    const chosen = text === '1' ? 'a' : 'b';
    assignSide(user, chosen);
    float(user + ' 加入 ' + SIDES[chosen].name, SIDES[chosen].color);
    return;
  }

  const side = sideOf(text);
  if (!side) return; // 与玩法无关的弹幕不参与战局
  assignSide(user, side);

  if (state.combo.user === user) state.combo.n += 1;
  else state.combo = { user: user, n: 1 };
  if (!state.comboTop || state.combo.n > state.comboTop.n) state.comboTop = { user: user, n: state.combo.n };

  if (!state.resolved) {
    if (TEAM) {
      state.votes[side] += 1;
      state.joins[side] += 1;
      // 姓氏玩法：把投出的姓记进格阵（一个字一票，字越大票越多）
      if (THEME === 'board') {
        const ch = String(ev.text || '').trim().charAt(0);
        if (ch) state.surnameCount[ch] = (state.surnameCount[ch] || 0) + 1;
      }
      // MBTI 玩法：记到具体型号格子上（不是只记阵营）
      if (THEME === 'quiz') {
        const m = /^[IEie][NSns][TFtf][JPjp]$/.exec(String(ev.text || '').trim());
        if (m) {
          const type = m[0].toUpperCase();
          state.typeCount[type] = (state.typeCount[type] || 0) + 1;
        }
      }
    } else {
      state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.8 : -0.8), 0, 100);
      state.joins[side] += 1;
    }
  }
  float(user + ' → ' + SIDES[side].name, SIDES[side].color);
}

window.__yzDanmaku = window.__yzDanmaku || { on: function () { return function () {}; }, paused: false };
window.__yzDanmakuHandler = applyDanmaku;

// ===== 仿真钩子（确定性重放） =====
window.__yzGameTestHooks = {
  reset: function (seed) { reset(seed); return true; },
  step: function (input) {
    // input: 0 挂机 / 1 reference（站改写方） / 2 idleForce
    if (state.resolved) return;
    if (input === 1) {
      applyDanmaku({ kind: 'comment', user: 'sim', text: WORDS.a[0] || 'a' });
    }
    tick(16);
  },
  /** 重放一条弹幕序列：同序列 → 同结局 */
  replay: function (events, seed) {
    reset(seed);
    for (var i = 0; i < events.length; i++) { applyDanmaku(events[i]); tick(16); }
    return getState();
  },
  getState: function () { return getState(); },
};

function getState() {
  const lead = state.votes.a === state.votes.b ? null : (state.votes.a > state.votes.b ? 'a' : 'b');
  return {
    score: Math.round(TEAM ? Math.max(state.votes.a, state.votes.b) : state.rewrite),
    rewrite: Math.round(state.rewrite * 10) / 10,
    votes: { a: state.votes.a, b: state.votes.b },
    joined: { a: state.joined.a, b: state.joined.b },
    resolved: state.resolved,
    outcome: state.outcome,
    lead: lead,
    share: TEAM ? shareOf() : Math.round(state.rewrite),
  };
}

function shareOf() {
  const total = state.votes.a + state.votes.b;
  return total ? Math.round((state.votes.a / total) * 100) : 50;
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function float(text, color) {
  // 飘字分轨：单调递增计数取模，不能用列表长度（每帧过期会被滤掉，索引又归零 → 全挤一行）
  const LANES = 6;
  const lane = state.floatSeq++ % LANES;
  // 飘字区按主题选空带：格阵玩法（姓氏/MBTI）格阵占满上半屏，飘字只能落在阵下方的窄带；
  // 战场/星盘/天平玩法上半屏较空，飘字放天空带，不压主体与底部进度条。
  let laneBase;
  let laneGap;
  if (THEME === 'board' || THEME === 'quiz') {
    laneBase = H * 0.635;
    laneGap = H * 0.026;
  } else {
    laneBase = H * 0.075;
    laneGap = H * 0.026;
  }
  state.floats.push({
    text: text,
    color: color,
    x: W * 0.5 + (rand() - 0.5) * W * 0.55,
    y: laneBase + lane * laneGap,
    life: 1,
    lane: lane,
  });
  if (state.floats.length > 40) state.floats.shift();
}

function showBanner(title, sub, color) {
  state.banner = { title: title, sub: sub, color: color, t: 0 };
}

// ===== 判定 =====
function judge() {
  if (state.resolved) return;
  state.resolved = true;
  if (TEAM) {
    const a = state.votes.a;
    const b = state.votes.b;
    state.outcome = a === b ? 'base' : (a > b ? 'altered' : 'base');
    showBanner(a === b ? '两方平票' : (a > b ? SIDES.a.name + ' 登顶' : SIDES.b.name + ' 登顶'), '票数 ' + a + ' : ' + b, SIDES[a >= b ? 'a' : 'b'].color);
  } else {
    const altered = state.rewrite >= GATE;
    state.outcome = altered ? 'altered' : 'base';
    showBanner(
      altered ? '改写成功' : '天命如常',
      '改写度 ' + Math.round(state.rewrite) + '% / 门槛 ' + GATE + '%',
      altered ? SIDES.a.color : SIDES.b.color,
    );
  }
}

// ===== 主循环 =====
let last = 0;
function tick(dt) {
  const t = performance.now() - state.startedAt;
  state.elapsed = t;
  if (!state.resolved && t >= JUDGE_AT) judge();
  for (const f of state.floats) { f.life -= dt / 900; f.y -= dt * 0.03; }
  state.floats = state.floats.filter(function (f) { return f.life > 0; });
  if (state.banner) {
    state.banner.t += dt / 1000;
    if (state.banner.t > 2.2) state.banner = null;
  }
}

function loop(now) {
  const dt = last ? Math.min(50, now - last) : 16;
  last = now;
  tick(dt);
  draw(now);
  requestAnimationFrame(loop);
}

// ===== 绘制（按主题分支，改这里就能换皮） =====
function draw(now) {
  const g = ctx;
  // 各主题自绘整张背景（drawBackdrop 内部会铺满），这里不再预铺渐变，避免盖住场景
  drawBackdrop(g, now);
  drawGauge(g);
  drawFloats(g);
  drawBanner(g);
  // 主动汇报帧计数，供仿真/宿主判断是否卡死（load 事件背后若主线程被拖慢会看不出）
  state.frames = (state.frames || 0) + 1;
}

function drawBackdrop(g, now) {
  const st = (now - state.startedAt) / 1000;
  if (THEME === 'stars') return drawStars(g, st);
  if (THEME === 'battle') return drawBattle(g, st);
  if (THEME === 'debate') return drawDebate(g, st);
  if (THEME === 'board') return drawBoard(g, st);
  return drawQuiz(g, st);
}

// ── 观星台：星野 + 三环星盘 + 八主星 + 客星轨道 ──
function drawStars(g, st) {
  g.fillStyle = '#070a18';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 120; i++) {
    const x = (i * 97 + i * i * 13) % W;
    const y = (i * 151 + i * i * 7) % H;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(st * 1.6 + i));
    g.beginPath();
    g.arc(x, y, 0.6 + (i % 3) * 0.35, 0, 6.28);
    g.fillStyle = 'rgba(200,218,255,' + (0.55 * tw) + ')';
    g.fill();
  }
  const cx = W / 2;
  const cy = H * 0.34;
  [70, 105, 140].forEach(function (r, i) {
    g.beginPath(); g.arc(cx, cy, r, 0, 6.28);
    g.strokeStyle = 'rgba(140,170,255,' + (0.10 + i * 0.03) + ')';
    g.lineWidth = 1; g.stroke();
  });
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * 6.28 - 1.57;
    const r1 = i % 7 === 0 ? 150 : 145;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 140, cy + Math.sin(a) * 140);
    g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    g.strokeStyle = i % 7 === 0 ? 'rgba(180,200,255,.30)' : 'rgba(140,170,255,.14)';
    g.stroke();
  }
  const lit = 0.25 + (state.rewrite / 100) * 0.75;
  const NAMES = ['紫微', '天机', '太阳', '武曲', '天同', '廉贞', '天府', '破军'];
  for (let i = 0; i < 8; i++) {
    const a = -1.57 + (i / 8) * 6.28;
    const x = cx + Math.cos(a) * 105;
    const y = cy + Math.sin(a) * 105;
    const rad = 2.2 + lit * 3.2;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad * 4);
    gr.addColorStop(0, 'rgba(190,215,255,' + (0.5 * lit) + ')');
    gr.addColorStop(1, 'rgba(190,215,255,0)');
    g.beginPath(); g.arc(x, y, rad * 4, 0, 6.28); g.fillStyle = gr; g.fill();
    g.beginPath(); g.arc(x, y, rad, 0, 6.28);
    g.fillStyle = 'rgba(235,242,255,' + (0.55 + 0.45 * lit) + ')'; g.fill();
    g.fillStyle = 'rgba(180,196,225,' + (0.35 + 0.4 * lit) + ')';
    g.font = '9px -apple-system,"PingFang SC",sans-serif';
    g.textAlign = 'center';
    g.fillText(NAMES[i], x, y - rad - 6);
  }
  const ca = st * 0.42 - 2.5;
  const cxp = cx + Math.cos(ca) * 150;
  const cyp = cy + Math.sin(ca) * 150;
  const cg = g.createRadialGradient(cxp, cyp, 0, cxp, cyp, 18);
  cg.addColorStop(0, 'rgba(255,220,170,.9)');
  cg.addColorStop(1, 'rgba(255,180,120,0)');
  g.beginPath(); g.arc(cxp, cyp, 18, 0, 6.28); g.fillStyle = cg; g.fill();
  g.beginPath(); g.arc(cxp, cyp, 2.6, 0, 6.28); g.fillStyle = '#fff1d0'; g.fill();
}

// ── 赤壁：长江两岸山川 + 两军小兵列阵厮杀 + 关键战役事件 ──
function drawBattle(g, st) {
  const fire = state.rewrite / 100;
  const t = (state.elapsed || 0) / 1000;

  // 夜空（自上而下：深蓝 → 火光映红的云）
  const sky = g.createLinearGradient(0, 0, 0, H * 0.52);
  sky.addColorStop(0, '#090a14');
  sky.addColorStop(0.55, '#1d1018');
  sky.addColorStop(1, '#5a2413');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H * 0.52);

  // 远山三层（用亮边勾出山脊，否则一片糊）
  drawMountains(g, H * 0.30, 0.10, '#1c1520', 'rgba(120,90,110,.20)');
  drawMountains(g, H * 0.37, 0.17, '#26161d', 'rgba(150,100,110,.22)');
  drawMountains(g, H * 0.43, 0.26, '#311a20', 'rgba(200,120,90,.18)');

  // 江面
  const water = g.createLinearGradient(0, H * 0.47, 0, H * 0.74);
  water.addColorStop(0, '#13233a');
  water.addColorStop(0.45, '#0b1626');
  water.addColorStop(1, '#060c16');
  g.fillStyle = water;
  g.fillRect(0, H * 0.47, W, H * 0.27);

  // 火光倒影：每帧建径向渐变很贵，改成实心椭圆叠加（视觉差别很小，帧率差很多）
  for (let i = 0; i < 5; i++) {
    const x = 60 + i * 105;
    const flick = 0.55 + 0.45 * Math.sin(t * 3.4 + i * 1.7);
    const a = (0.10 + fire * 0.34) * flick;
    g.globalAlpha = a;
    g.fillStyle = '#ff9632';
    g.beginPath();
    g.ellipse(x, H * 0.485, 58, 18 + fire * 14, 0, 0, 6.28);
    g.fill();
    g.globalAlpha = a * 0.6;
    g.fillStyle = '#ffd07a';
    g.beginPath();
    g.ellipse(x, H * 0.478, 30, 9 + fire * 7, 0, 0, 6.28);
    g.fill();
  }
  g.globalAlpha = 1;

  // 江面波纹
  for (let i = 0; i < 34; i++) {
    const y = H * 0.48 + (i % 12) * 8;
    const off = (st * 22 + i * 47) % (W + 60) - 30;
    g.beginPath();
    g.moveTo(off, y); g.lineTo(off + 24, y);
    g.strokeStyle = 'rgba(120,170,235,' + (0.05 + (i % 3) * 0.03) + ')';
    g.lineWidth = 1; g.stroke();
  }

  // 两岸战船：左东吴小船 / 右曹军连环大船
  drawShip(g, W * 0.12, H * 0.545, SIDES.a.color, 0.62, -1);
  drawShip(g, W * 0.26, H * 0.565, SIDES.a.color, 0.55, -1);
  for (let i = 0; i < 3; i++) {
    drawShip(g, W * 0.62 + i * 0.115 * W, H * 0.545 + i * 9, SIDES.b.color, 0.78 - i * 0.06, 1);
  }
  // 连环铁索
  g.strokeStyle = 'rgba(190,180,160,.35)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(W * 0.66, H * 0.556);
  g.lineTo(W * 0.89, H * 0.574);
  g.stroke();

  // 岸线：把水域和陆地分开（关键，之前没有岸所以兵像浮在水上）
  drawShoreline(g, H * 0.615, SIDES.a.color, -1);
  drawShoreline(g, H * 0.622, SIDES.b.color, 1);

  // 两军小兵：站在岸线之上（H*0.60 一带），与底部数字/进度条（H*0.75+）完全分离
  drawArmy(g, W * 0.19, H * 0.598, SIDES.a.color, -1, fire, t);
  drawArmy(g, W * 0.81, H * 0.605, SIDES.b.color, 1, 1 - fire * 0.7, t);

  // 战火粒子
  const sparks = Math.round(8 + fire * 26);
  for (let i = 0; i < sparks; i++) {
    const ph = (t * 1.4 + i * 0.37) % 1;
    const sx = 80 + ((i * 137) % (W - 160));
    const sy = H * 0.48 - ph * H * 0.12;
    g.globalAlpha = (1 - ph) * (0.4 + fire * 0.6);
    g.fillStyle = i % 3 === 0 ? '#ffe08a' : '#ff7a2b';
    g.beginPath();
    g.arc(sx + Math.sin(ph * 8 + i) * 6, sy, 1.5, 0, 6.28);
    g.fill();
  }
  g.globalAlpha = 1;

  // 东风气流
  g.globalAlpha = 0.22 + fire * 0.16;
  for (let i = 0; i < 4; i++) {
    const y = H * 0.34 + i * 12;
    const x = ((st * 70 + i * 96) % (W + 110)) - 55;
    g.beginPath();
    g.moveTo(x, y); g.lineTo(x + 40, y);
    g.moveTo(x + 40, y); g.lineTo(x + 33, y - 3.5);
    g.moveTo(x + 40, y); g.lineTo(x + 33, y + 3.5);
    g.strokeStyle = 'rgba(255,214,150,.7)';
    g.lineWidth = 1.3; g.stroke();
  }
  g.globalAlpha = 1;

  drawBattleEvents(g, t);
}

/** 山脊点缓存：正弦叠加每帧重算太贵（68 点 × 3 层 × 60fps），一次算好反复用 */
const ridgeCache = {};
function ridgePoints(baseY, depth) {
  const key = baseY.toFixed(1) + ':' + depth;
  if (ridgeCache[key]) return ridgeCache[key];
  const pts = [];
  for (let x = 0; x <= W; x += 8) {
    const y = baseY
      - Math.sin(x * 0.011 + depth * 9) * (30 + depth * 70)
      - Math.sin(x * 0.027 + depth * 4) * 14
      - Math.sin(x * 0.005) * 22;
    pts.push([x, y]);
  }
  ridgeCache[key] = pts;
  return pts;
}

/** 山峦剪影：填充 + 亮色山脊描边（纯填充会糊成一块） */
function drawMountains(g, baseY, depth, fill, ridge) {
  const pts = ridgePoints(baseY, depth);
  g.beginPath();
  g.moveTo(0, H * 0.55);
  for (let i = 0; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.lineTo(W, H * 0.55);
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.strokeStyle = ridge;
  g.lineWidth = 1.2;
  g.stroke();
}

/** 岸线点缓存（同样避免每帧重算正弦） */
const shoreCache = {};
function shorePoints(y, dir) {
  const key = y.toFixed(1) + ':' + dir;
  if (shoreCache[key]) return shoreCache[key];
  const pts = [];
  for (let x = 0; x <= W; x += 14) {
    pts.push([x, y - Math.sin(x * 0.02 + (dir > 0 ? 1.4 : 0)) * 4]);
  }
  shoreCache[key] = pts;
  return pts;
}

/** 岸线：水陆交界的一道沙岸 */
function drawShoreline(g, y, color, dir) {
  const pts = shorePoints(y, dir);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.lineTo(W, y + 26);
  g.lineTo(0, y + 26);
  g.closePath();
  const grd = g.createLinearGradient(0, y - 4, 0, y + 26);
  grd.addColorStop(0, 'rgba(60,44,34,.95)');
  grd.addColorStop(1, 'rgba(24,18,14,.98)');
  g.fillStyle = grd;
  g.fill();
  g.strokeStyle = color;
  g.globalAlpha = 0.30;
  g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.stroke();
  g.globalAlpha = 1;
}

/** 一军小兵：三排方阵（在岸上），第一排持矛 */
function drawArmy(g, cx, cy, color, dir, strength, t) {
  const ROWS = 3;
  const COLS = 6;
  const gap = 11;
  const alive = Math.max(2, Math.round(COLS * (0.40 + strength * 0.60)));
  for (let r = ROWS - 1; r >= 0; r--) {
    for (let c = 0; c < alive; c++) {
      const x = cx + dir * (c * gap - (alive * gap) / 2);
      const y = cy + r * 10 + Math.sin(t * 4 + c * 0.7 + r) * 1.1;
      g.fillStyle = color;
      g.globalAlpha = 0.62 + (ROWS - r) * 0.10;
      // 身体
      g.fillRect(x - 2.4, y - 7, 4.8, 7);
      // 头
      g.beginPath(); g.arc(x, y - 9, 2.1, 0, 6.28); g.fill();
      g.globalAlpha = 1;
      // 第一排（最前）持矛
      if (r === 0) {
        g.strokeStyle = 'rgba(225,215,195,.55)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x + dir * 2.6, y);
        g.lineTo(x + dir * 2.6, y - 15);
        g.stroke();
      }
    }
  }
}

/** 关键战役事件：随局内时间依次点亮 */
function drawBattleEvents(g, t) {
  const EVENTS = [
    { at: 0, name: '苦肉计 · 黄盖诈降' },
    { at: 12, name: '连环船 · 曹军锁舰' },
    { at: 25, name: '东风起 · 火攻待发' },
    { at: 40, name: '火烧连环 · 决战' },
  ];
  let cur = 0;
  for (let i = 0; i < EVENTS.length; i++) if (t >= EVENTS[i].at) cur = i;
  const e = EVENTS[cur];
  const y = H * 0.455;
  g.fillStyle = 'rgba(10,6,8,.72)';
  g.fillRect(0, y - 14, W, 26);
  g.textAlign = 'center';
  g.fillStyle = 'rgba(255,214,150,.92)';
  g.font = '600 13px -apple-system,"PingFang SC",sans-serif';
  g.fillText('【' + e.name + '】', W / 2, y + 4);
  // 进度小点
  for (let i = 0; i < EVENTS.length; i++) {
    g.beginPath();
    g.arc(W / 2 - 27 + i * 18, y + 16, 2.6, 0, 6.28);
    g.fillStyle = i <= cur ? 'rgba(255,180,90,.95)' : 'rgba(255,255,255,.18)';
    g.fill();
  }
}

function drawShip(g, x, y, color, scale, dir) {
  g.save();
  g.translate(x, y);
  g.scale(scale * dir, scale);
  g.fillStyle = 'rgba(24,16,12,.92)';
  g.beginPath();
  g.moveTo(-46, 0); g.lineTo(-38, -12); g.lineTo(38, -12); g.lineTo(48, 0);
  g.closePath(); g.fill();
  g.fillStyle = color;
  g.globalAlpha = 0.55;
  g.fillRect(-34, -20, 68, 8);
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(230,220,205,.80)';
  g.beginPath();
  g.moveTo(-6, -20); g.lineTo(-6, -58); g.lineTo(22, -24);
  g.closePath(); g.fill();
  g.strokeStyle = 'rgba(60,44,30,.9)';
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(-6, -18); g.lineTo(-6, -62); g.stroke();
  g.restore();
}

// ── 甜咸：两碗豆腐脑 + 天平 ──
function drawDebate(g, st) {
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#14150f');
  grd.addColorStop(1, '#0c0d09');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);

  const mid = W / 2;
  const shift = ((state.rewrite - 50) / 50) * (W * 0.22);
  const band = g.createLinearGradient(mid + shift - 120, 0, mid + shift + 120, 0);
  band.addColorStop(0, 'rgba(255,200,87,0)');
  band.addColorStop(0.5, 'rgba(255,200,87,.14)');
  band.addColorStop(1, 'rgba(255,200,87,0)');
  g.fillStyle = band;
  g.fillRect(0, 0, W, H * 0.58);

  drawBowl(g, mid - W * 0.22, H * 0.30, SIDES.a.color, '甜', 1);
  drawBowl(g, mid + W * 0.22, H * 0.30, SIDES.b.color, '咸', -1);

  const by = H * 0.44;
  const tilt = ((state.rewrite - 50) / 50) * 0.22;
  g.save();
  g.translate(mid, by);
  g.rotate(tilt);
  g.strokeStyle = 'rgba(240,236,220,.55)';
  g.lineWidth = 3;
  g.beginPath(); g.moveTo(-96, 0); g.lineTo(96, 0); g.stroke();
  [-96, 96].forEach(function (px) {
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, 22); g.stroke();
    g.beginPath(); g.arc(px, 26, 10, 0, 6.28);
    g.fillStyle = px < 0 ? SIDES.a.color : SIDES.b.color;
    g.globalAlpha = 0.7; g.fill(); g.globalAlpha = 1;
  });
  g.restore();
  g.beginPath();
  g.moveTo(mid, by + 62); g.lineTo(mid - 26, by + 132); g.lineTo(mid + 26, by + 132);
  g.closePath();
  g.fillStyle = 'rgba(240,236,220,.14)';
  g.fill();
  void st;
}

function drawBowl(g, x, y, color, label, dir) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = 0.22;
  for (let i = 0; i < 3; i++) {
    g.beginPath();
    g.arc(dir * (i - 1) * 14, -46 - i * 10, 10 + i * 3, 0, 6.28);
    g.strokeStyle = color;
    g.lineWidth = 1.4;
    g.stroke();
  }
  g.globalAlpha = 1;
  g.beginPath();
  g.moveTo(-46, 0);
  g.quadraticCurveTo(-40, 42, 0, 44);
  g.quadraticCurveTo(40, 42, 46, 0);
  g.closePath();
  g.fillStyle = 'rgba(250,246,236,.90)';
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.stroke();
  g.beginPath();
  g.ellipse(0, 0, 46, 11, 0, 0, 6.28);
  g.fillStyle = color;
  g.globalAlpha = 0.85;
  g.fill();
  g.globalAlpha = 1;
  g.fillStyle = '#151610';
  g.font = '700 22px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'center';
  g.fillText(label, 0, 28);
  g.restore();
}

// ── 百家姓：真实投出的姓进格阵（不是空框），字越大代表票越多 ──
function drawBoard(g) {
  g.fillStyle = '#14100d';
  g.fillRect(0, 0, W, H);
  // 纸纹
  g.globalAlpha = 0.05;
  for (let i = 0; i < 60; i++) {
    g.beginPath();
    g.moveTo(0, (i * 17) % H);
    g.lineTo(W, ((i * 17) % H) + 2);
    g.strokeStyle = '#f0e6d8';
    g.lineWidth = 1;
    g.stroke();
  }
  g.globalAlpha = 1;

  // 把投过票的姓按票数降序放进格阵；没满的格子留淡框当"待认领"
  const entries = Object.keys(state.surnameCount)
    .map(function (k) { return { ch: k, n: state.surnameCount[k] }; })
    .sort(function (x, y) { return y.n - x.n; })
    .slice(0, 15);
  const maxN = entries.length ? entries[0].n : 1;

  const COLS = 5;
  const cell = 74;
  const gap = 8;
  const x0 = (W - (COLS * cell + (COLS - 1) * gap)) / 2;
  const y0 = H * 0.085;

  for (let i = 0; i < 15; i++) {
    const cx = x0 + (i % COLS) * (cell + gap);
    const cy = y0 + Math.floor(i / COLS) * (cell + gap);
    const e = entries[i];
    // 底色：有字按票数加权，空格淡框
    const weight = e ? e.n / maxN : 0;
    g.fillStyle = e
      ? 'rgba(212,163,115,' + (0.10 + weight * 0.30) + ')'
      : 'rgba(240,230,216,.035)';
    g.fillRect(cx, cy, cell, cell);
    g.strokeStyle = e ? 'rgba(212,163,115,.55)' : 'rgba(240,230,216,.10)';
    g.lineWidth = e ? 1.5 : 1;
    g.strokeRect(cx + 0.5, cy + 0.5, cell - 1, cell - 1);

    if (e) {
      // 字：票越多越大越亮
      const size = 26 + weight * 16;
      g.fillStyle = 'rgba(250,242,230,' + (0.65 + weight * 0.35) + ')';
      g.font = '700 ' + Math.round(size) + 'px -apple-system,"PingFang SC",sans-serif';
      g.textAlign = 'center';
      g.fillText(e.ch, cx + cell / 2, cy + cell / 2 + size * 0.34);
      // 票数角标
      g.fillStyle = 'rgba(212,163,115,.9)';
      g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
      g.fillText('x' + e.n, cx + cell - 13, cy + cell - 8);
    }
  }

  // 阵营占比条（与总进度条位置区分开，放格阵正下方）
  const total = state.votes.a + state.votes.b || 1;
  const pct = Math.round((state.votes.a / total) * 100);
  const barY = H * 0.585;
  g.fillStyle = 'rgba(240,230,216,.10)';
  g.fillRect(W * 0.12, barY, W * 0.76, 10);
  g.fillStyle = SIDES.a.color;
  g.fillRect(W * 0.12, barY, (W * 0.76 * pct) / 100, 10);
  g.fillStyle = 'rgba(240,230,216,.55)';
  g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'center';
  g.fillText('多笔队 ' + pct + '%    少笔队 ' + (100 - pct) + '%', W / 2, barY + 26);
}

// ── MBTI：4×4 人格矩阵 ──
function drawQuiz(g) {
  g.fillStyle = '#0d0b13';
  g.fillRect(0, 0, W, H);
  const COLS = 4;
  const cw = 92;
  const ch = 92;
  const gap = 8;
  const x0 = (W - (COLS * cw + (COLS - 1) * gap)) / 2;
  const y0 = H * 0.065;
  const TYPES = ['INFP', 'INFJ', 'INTP', 'INTJ', 'ISFP', 'ISFJ', 'ISTP', 'ISTJ',
    'ENFP', 'ENFJ', 'ENTP', 'ENTJ', 'ESFP', 'ESFJ', 'ESTP', 'ESTJ'];
  const total = state.votes.a + state.votes.b || 1;
  // 每个型号的最大票数，用来做填充比例（自己型号票越多，格子越满越高亮）
  let maxType = 1;
  for (const k in state.typeCount) if (state.typeCount[k] > maxType) maxType = state.typeCount[k];

  g.textAlign = 'center';
  for (let i = 0; i < TYPES.length; i++) {
    const cx = x0 + (i % COLS) * (cw + gap);
    const cy = y0 + Math.floor(i / COLS) * (ch + gap);
    const side = TYPES[i][0] === 'E' ? 'b' : 'a';
    const mine = state.typeCount[TYPES[i]] || 0;
    const share = state.votes[side] / total;
    const rel = mine / maxType;

    g.fillStyle = 'rgba(255,255,255,.045)';
    g.fillRect(cx, cy, cw, ch);
    // 填充高度按「该型号自己的票数」而非整个阵营
    if (mine > 0) {
      const fill = 0.18 + rel * 0.82;
      g.globalAlpha = 0.28 + rel * 0.55;
      g.fillStyle = SIDES[side].color;
      g.fillRect(cx, cy + ch * (1 - fill), cw, ch * fill);
      g.globalAlpha = 1;
    }
    g.strokeStyle = mine > 0 ? SIDES[side].color : 'rgba(255,255,255,.10)';
    g.lineWidth = mine === maxType && mine > 0 ? 2.5 : 1;
    g.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
    g.fillStyle = mine > 0 ? '#fff' : 'rgba(240,236,250,.45)';
    g.font = '700 17px -apple-system,"Segoe UI",sans-serif';
    g.fillText(TYPES[i], cx + cw / 2, cy + ch / 2 + 2);
    // 票数
    if (mine > 0) {
      g.fillStyle = 'rgba(255,255,255,.75)';
      g.font = '600 11px -apple-system,"Segoe UI",sans-serif';
      g.fillText('x' + mine, cx + cw / 2, cy + ch / 2 + 22);
    }
    void share;
  }
  const pct = Math.round((state.votes.a / total) * 100);
  const barY = H * 0.024;
  g.fillStyle = 'rgba(255,255,255,.08)';
  g.fillRect(W * 0.14, barY, W * 0.72, 8);
  g.fillStyle = SIDES.a.color;
  g.fillRect(W * 0.14, barY, (W * 0.72 * pct) / 100, 8);
}

function drawGauge(g) {
  const value = TEAM ? shareOf() : state.rewrite;
  const barY = H * 0.78;
  const barW = W * 0.76;
  const barX = (W - barW) / 2;

  g.fillStyle = 'rgba(255,255,255,.10)';
  g.fillRect(barX, barY, barW, 14);
  g.fillStyle = SIDES.a.color;
  g.fillRect(barX, barY, (barW * value) / 100, 14);
  if (!TEAM) {
    const gateX = barX + (barW * GATE) / 100;
    g.strokeStyle = 'rgba(255,255,255,.55)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(gateX, barY - 6); g.lineTo(gateX, barY + 20); g.stroke();
  }

  g.fillStyle = PALETTE.ink;
  g.font = '700 34px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'center';
  g.fillText(TEAM ? SIDES.a.name : Math.round(state.rewrite) + '%', W / 2, barY - 26);

  g.font = '600 15px -apple-system,"PingFang SC",sans-serif';
  g.fillStyle = PALETTE.dim;
  g.fillText(
    SIDES.a.name + ' ' + state.votes.a + ' · ' + state.votes.b + ' ' + SIDES.b.name +
      ' · ' + (state.joined.a + state.joined.b) + ' 人参战',
    W / 2,
    barY + 42,
  );

  const t = performance.now() - state.startedAt;
  const left = Math.max(0, Math.ceil((JUDGE_AT - t) / 1000));
  g.font = '600 13px -apple-system,"PingFang SC",sans-serif';
  g.fillStyle = PALETTE.dim;
  g.fillText(state.resolved ? '已判定' : '判定倒计时 ' + left + 's', W / 2, barY + 68);
}

function drawFloats(g) {
  g.textAlign = 'center';
  g.font = '600 14px -apple-system,"PingFang SC",sans-serif';
  for (const f of state.floats) {
    const alpha = clamp(f.life, 0, 1);
    g.globalAlpha = alpha * 0.92;
    // 深色描边：亮色文字压在任何背景上都看得清
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0,0,0,.55)';
    g.strokeText(f.text, f.x, f.y);
    g.fillStyle = f.color;
    g.fillText(f.text, f.x, f.y);
  }
  g.globalAlpha = 1;
}

function drawBanner(g) {
  const b = state.banner;
  if (!b) return;
  g.globalAlpha = Math.min(1, (2.2 - b.t) / 0.4);
  g.fillStyle = 'rgba(8,10,16,.80)';
  g.fillRect(0, H * 0.36, W, 76);
  g.textAlign = 'center';
  g.fillStyle = b.color;
  g.font = '700 24px -apple-system,"PingFang SC",sans-serif';
  g.fillText(b.title, W / 2, H * 0.36 + 34);
  g.fillStyle = 'rgba(232,236,246,.85)';
  g.font = '600 13px -apple-system,"PingFang SC",sans-serif';
  g.fillText(b.sub, W / 2, H * 0.36 + 58);
  g.globalAlpha = 1;
}

// ===== 启动 =====
reset(42);
state.startedAt = performance.now();
requestAnimationFrame(loop);

// 键盘兜底（单机试玩：1/2 选边，3/4 触发双方关键词）
window.addEventListener('keydown', function (e) {
  if (e.key === '1') applyDanmaku({ kind: 'comment', user: '你', text: '1' });
  if (e.key === '2') applyDanmaku({ kind: 'comment', user: '你', text: '2' });
  if (e.key === '3') applyDanmaku({ kind: 'comment', user: '你', text: WORDS.a[0] || 'a' });
  if (e.key === '4') applyDanmaku({ kind: 'comment', user: '你', text: WORDS.b[0] || 'b' });
});
`;
}
