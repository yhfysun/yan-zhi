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

function danmakuRuleText(spec: DanmakuPlaySpec): string {
  if (spec.theme === 'stars') return '弹幕发「点灯 / 观星」聚星力 · 发「守心 / 随命」压回';
  if (spec.theme === 'debate') return '弹幕发「甜」或「咸」加码 · 礼物推高本阵营';
  if (spec.theme === 'board') return '弹幕报出你的姓 · 按笔画分入多笔 / 少笔队';
  if (spec.theme === 'quiz') return '弹幕发四字母人格（如 INFP）· I / E 两方实时抢票';
  return '弹幕发「东风 / 火」助火攻 · 发「守 / 稳」压回';
}

function danmakuScoreLabel(spec: DanmakuPlaySpec): string {
  if (spec.theme === 'stars') return '星力改写度';
  if (spec.theme === 'debate') return '甜党支持度';
  if (spec.theme === 'board') return '多笔队占比';
  if (spec.theme === 'quiz') return '内向 I 方占比';
  return '火攻改写度';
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
const W = 540;
const H = 960;
let viewScale = 1, viewX = 0, viewY = 0;

function fitCanvas() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.max(1, Math.floor(window.innerWidth * dpr));
  const ch = Math.max(1, Math.floor(window.innerHeight * dpr));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  viewScale = Math.min(canvas.width / W, canvas.height / H);
  viewX = (canvas.width - W * viewScale) / 2;
  viewY = (canvas.height - H * viewScale) / 2;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// ===== 可改配置 =====
const GAME_TITLE = ${JSON.stringify(title)};
const RULE = ${JSON.stringify(danmakuRuleText(spec))};
const SCORE_LABEL = ${JSON.stringify(danmakuScoreLabel(spec))};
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
  flash: { a: 0, b: 0 },
  pulses: [],
  lastType: '',
  lastTypeAt: 0,
  lastSurname: '',
  lastSurnameAt: 0,
  frames: 0,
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
  state.flash = { a: 0, b: 0 };
  state.pulses = [];
  state.lastType = '';
  state.lastTypeAt = 0;
  state.lastSurname = '';
  state.lastSurnameAt = 0;
  state.rngSeed = Number.isFinite(seed) ? seed : 42;
}

function sideOf(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (WORDS.a.some((w) => t === w || t.includes(w))) return 'a';
  if (WORDS.b.some((w) => t === w || t.includes(w))) return 'b';
  // 团队玩法：姓氏/MBTI 等自定义归类
  if (THEME === 'quiz' && /^[IEie]/.test(t)) return t[0].toUpperCase() === 'E' ? 'b' : 'a';
  if (THEME === 'board') {
    const name = surnameToken(t);
    if (name) return strokeCount(name) >= 8 ? 'a' : 'b';
  }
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

const SURNAME_TABLE = {
  王: 4, 李: 7, 张: 7, 刘: 6, 陈: 7, 杨: 7, 黄: 11, 赵: 9, 吴: 7, 周: 8,
  徐: 10, 孙: 6, 胡: 9, 朱: 6, 高: 10, 林: 8, 何: 7, 郭: 10, 马: 3, 罗: 8,
  梁: 11, 宋: 7, 郑: 8, 谢: 12, 韩: 12, 唐: 10, 冯: 5, 于: 3, 董: 12, 萧: 11,
  程: 12, 曹: 11, 袁: 10, 邓: 4, 许: 6, 傅: 12, 沈: 7, 曾: 12, 彭: 12, 吕: 6,
  苏: 7, 卢: 5, 蒋: 12, 蔡: 14, 贾: 10, 丁: 2, 魏: 17, 薛: 16, 叶: 5, 阎: 11,
  余: 7, 潘: 15, 杜: 7, 戴: 17, 夏: 10, 钟: 9, 汪: 7, 田: 5, 任: 6, 姜: 9,
  范: 8, 方: 4, 石: 5, 姚: 9, 谭: 14, 廖: 14, 邹: 7, 熊: 14, 金: 8, 陆: 7,
  郝: 9, 孔: 4, 白: 5, 崔: 11, 康: 11, 毛: 4, 邱: 7, 秦: 10, 江: 6, 史: 5,
  顾: 10, 侯: 9, 邵: 7, 孟: 8, 龙: 5, 万: 3, 段: 9, 雷: 13, 钱: 10, 汤: 6,
  尹: 4, 黎: 15, 易: 8, 常: 11, 武: 8, 乔: 6, 贺: 9, 赖: 13, 龚: 11, 文: 4,
  庞: 8, 樊: 15, 兰: 5, 殷: 10, 施: 9, 陶: 10, 洪: 9, 翟: 14, 安: 6, 颜: 15,
  倪: 10, 严: 7, 牛: 4, 温: 12, 季: 8, 俞: 9, 章: 11, 鲁: 12, 葛: 12, 伍: 6,
  韦: 4, 申: 5, 尤: 4, 毕: 6, 聂: 10, 焦: 12, 向: 6, 柳: 9, 邢: 6, 路: 13,
  岳: 8, 齐: 6, 梅: 11, 莫: 10, 庄: 6, 辛: 7, 管: 14, 祝: 9, 左: 5, 涂: 10,
  谷: 7, 祁: 6, 时: 7, 舒: 12, 耿: 10, 牟: 6, 卜: 2, 詹: 13, 关: 6, 苗: 8,
  凌: 10, 费: 9, 纪: 6, 靳: 13, 盛: 11, 童: 12, 欧: 8, 甄: 13, 项: 9, 曲: 6,
  成: 6, 游: 12, 阳: 6, 裴: 14, 席: 10, 卫: 3, 查: 9, 屈: 8, 鲍: 13, 覃: 12,
  霍: 16, 翁: 10, 隋: 11, 甘: 5, 景: 12, 薄: 16, 单: 8, 包: 5, 司: 5, 柏: 9,
  宁: 5, 柯: 9, 阮: 6, 桂: 10, 闵: 7, 欧阳: 17, 司马: 5, 诸葛: 15, 上官: 8,
  夏侯: 10, 东方: 5, 皇甫: 9, 尉迟: 12, 公孙: 4, 慕容: 14,
};

function surnameToken(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  return Object.prototype.hasOwnProperty.call(SURNAME_TABLE, t) ? t : '';
}

function strokeCount(ch) {
  return SURNAME_TABLE[ch] || 8;
}

function push(event) {
  applyDanmaku(event);
}

function themeFocus(side) {
  if (THEME === 'stars') return { x: W * 0.5, y: H * 0.44 };
  if (THEME === 'battle') return side === 'a' ? { x: W * 0.28, y: H * 0.52 } : { x: W * 0.74, y: H * 0.50 };
  if (THEME === 'debate') return side === 'a' ? { x: W * 0.30, y: H * 0.40 } : { x: W * 0.70, y: H * 0.40 };
  if (THEME === 'board') return { x: W * 0.5, y: H * 0.28 };
  return { x: W * 0.5, y: H * 0.42 };
}

function feedback(side, power) {
  const amount = Number(power) || 0.7;
  state.flash[side] = Math.min(1.4, state.flash[side] + amount);
  if (THEME === 'board' || THEME === 'quiz') return;
  const pos = themeFocus(side);
  state.pulses.push({
    x: pos.x,
    y: pos.y,
    color: SIDES[side].color,
    r: 10,
    life: 1,
    power: amount,
  });
  if (state.pulses.length > 24) state.pulses.shift();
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
    feedback(side, 1.2);
    float(user + ' 送出 ' + (ev.giftName || '礼物') + ' → ' + SIDES[side].name, SIDES[side].color);
    return;
  }

  if (kind === 'follow') {
    const side = sideForUser(user);
    if (!state.resolved && !TEAM) state.rewrite = clamp(state.rewrite + (side === 'a' ? 1 : -1), 0, 100);
    feedback(side, 0.55);
    float(user + ' 关注了', PALETTE.dim);
    return;
  }

  const text = String(ev.text || '').trim();
  if (text === '1' || text === '2') {
    const chosen = text === '1' ? 'a' : 'b';
    assignSide(user, chosen);
    feedback(chosen, 0.55);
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
        const name = surnameToken(String(ev.text || '').trim());
        if (name) {
          state.surnameCount[name] = (state.surnameCount[name] || 0) + 1;
          state.lastSurname = name;
          state.lastSurnameAt = performance.now();
        }
      }
      // MBTI 玩法：记到具体型号格子上（不是只记阵营）
      if (THEME === 'quiz') {
        const m = /^[IEie][NSns][TFtf][JPjp]$/.exec(String(ev.text || '').trim());
        if (m) {
          const type = m[0].toUpperCase();
          state.typeCount[type] = (state.typeCount[type] || 0) + 1;
          state.lastType = type;
          state.lastTypeAt = performance.now();
        }
      }
    } else {
      state.rewrite = clamp(state.rewrite + (side === 'a' ? 0.8 : -0.8), 0, 100);
      state.joins[side] += 1;
    }
  }
  feedback(side, 0.8);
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
  const COMPACT = THEME === 'board' || THEME === 'quiz';
  if (COMPACT && String(text).indexOf('送出') < 0) return;
  if (!COMPACT && state.floats.length >= 9 && String(text).indexOf('送出') < 0) return;
  const LANES = COMPACT ? 3 : 5;
  const lane = state.floatSeq++ % LANES;
  const laneBase = COMPACT ? H * 0.128 : (THEME === 'battle' ? H * 0.185 : H * 0.155);
  const laneGap = H * 0.025;
  state.floats.push({
    text: text,
    color: color,
    x: COMPACT ? W * 0.5 : W * 0.5 + (rand() - 0.5) * W * 0.46,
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
  state.flash.a = Math.max(0, state.flash.a - dt / 430);
  state.flash.b = Math.max(0, state.flash.b - dt / 430);
  for (const p of state.pulses) { p.life -= dt / 680; p.r += dt * 0.11; }
  state.pulses = state.pulses.filter(function (p) { return p.life > 0; });
  for (const f of state.floats) { f.life -= dt / 1350; f.y -= dt * 0.028; }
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
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = PALETTE.bg;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(viewScale, 0, 0, viewScale, viewX, viewY);
  g.save();
  g.beginPath();
  g.rect(0, 0, W, H);
  g.clip();
  g.textBaseline = 'alphabetic';
  drawBackdrop(g, now);
  drawPulses(g);
  drawHeader(g, now);
  drawGauge(g);
  drawFloats(g);
  drawBanner(g);
  g.restore();
  // 主动汇报帧计数，供仿真/宿主判断是否卡死（load 事件背后若主线程被拖慢会看不出）
  state.frames = (state.frames || 0) + 1;
}

function rr(g, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rad, y);
  g.arcTo(x + w, y, x + w, y + h, rad);
  g.arcTo(x + w, y + h, x, y + h, rad);
  g.arcTo(x, y + h, x, y, rad);
  g.arcTo(x, y, x + w, y, rad);
  g.closePath();
}

function drawHeader(g, now) {
  const fade = g.createLinearGradient(0, 0, 0, 122);
  fade.addColorStop(0, 'rgba(4,7,12,.90)');
  fade.addColorStop(0.72, 'rgba(4,7,12,.46)');
  fade.addColorStop(1, 'rgba(4,7,12,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, W, 122);

  g.fillStyle = 'rgba(255,255,255,.09)';
  rr(g, 22, 22, 66, 22, 11);
  g.fill();
  const pulse = 0.55 + 0.45 * Math.sin(now / 320);
  g.fillStyle = 'rgba(255,102,88,' + pulse + ')';
  g.beginPath();
  g.arc(36, 33, 3.2, 0, 6.28);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,.9)';
  g.font = '700 9px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'left';
  g.fillText('LIVE', 45, 36.5);

  const joined = state.joined.a + state.joined.b;
  g.textAlign = 'right';
  g.font = '600 10px -apple-system,"PingFang SC",sans-serif';
  g.fillStyle = 'rgba(230,242,238,.68)';
  g.fillText(joined ? joined + ' 人参与' : '等待弹幕', W - 22, 36.5);

  g.textAlign = 'left';
  g.fillStyle = PALETTE.ink;
  g.font = '800 27px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  g.fillText(GAME_TITLE, 22, 76);
  g.fillStyle = SIDES.a.color;
  rr(g, 22, 85, 26, 2.6, 1.3);
  g.fill();
  g.fillStyle = 'rgba(235,245,240,.72)';
  g.font = '500 11px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
  g.fillText(RULE, 22, 104);
}

function drawPulses(g) {
  for (const p of state.pulses) {
    const a = clamp(p.life, 0, 1);
    g.globalAlpha = a * 0.5;
    g.strokeStyle = p.color;
    g.lineWidth = 2 + a * 2;
    g.beginPath();
    g.arc(p.x, p.y, p.r + (1 - a) * 54, 0, 6.28);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function softGlow(g, x, y, rx, ry, rgb, alpha) {
  g.save();
  g.translate(x, y);
  g.scale(rx, ry);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  gr.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
  gr.addColorStop(0.55, 'rgba(' + rgb + ',' + (alpha * 0.42) + ')');
  gr.addColorStop(1, 'rgba(' + rgb + ',0)');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, 1, 0, 6.28);
  g.fill();
  g.restore();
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
  const progress = clamp(state.rewrite / 100, 0, 1);
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#050714');
  bg.addColorStop(0.55, '#0a0e24');
  bg.addColorStop(1, '#15102d');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  function nebula(x, y, r, color, alpha) {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(' + color + ',' + alpha + ')');
    gr.addColorStop(0.55, 'rgba(' + color + ',' + (alpha * 0.35) + ')');
    gr.addColorStop(1, 'rgba(' + color + ',0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, 6.28);
    g.fill();
  }
  nebula(105, 290, 235, '112,88,255', 0.20);
  nebula(440, 250, 220, '54,118,255', 0.18);
  nebula(270, 470, 275, '255,186,112', 0.09);

  for (let i = 0; i < 170; i++) {
    const x = (i * 89 + i * i * 17) % W;
    const y = 58 + ((i * 151 + i * i * 11) % (H - 130));
    const tw = 0.32 + 0.68 * Math.abs(Math.sin(st * 1.25 + i * 1.7));
    g.beginPath();
    g.arc(x, y, 0.55 + (i % 4) * 0.34, 0, 6.28);
    g.fillStyle = 'rgba(206,224,255,' + (0.52 * tw) + ')';
    g.fill();
  }

  // 流星：每 7 秒划过一颗
  const cycle = (st % 7) / 7;
  if (cycle < 0.16) {
    const p = cycle / 0.16;
    const sx = 440 - p * 150;
    const sy = 160 + p * 92;
    const tail = g.createLinearGradient(sx, sy, sx + 66, sy - 40);
    tail.addColorStop(0, 'rgba(255,244,214,.85)');
    tail.addColorStop(1, 'rgba(255,244,214,0)');
    g.strokeStyle = tail;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(sx + 66, sy - 40);
    g.stroke();
  }

  const cx = W / 2;
  const cy = 432;
  const halo = g.createRadialGradient(cx, cy, 56, cx, cy, 262);
  halo.addColorStop(0, 'rgba(125,116,255,' + (0.14 + progress * 0.12) + ')');
  halo.addColorStop(0.55, 'rgba(76,116,255,.06)');
  halo.addColorStop(1, 'rgba(60,90,255,0)');
  g.fillStyle = halo;
  g.beginPath();
  g.arc(cx, cy, 262, 0, 6.28);
  g.fill();

  // 星盘外环 + 刻度
  const outerR = 232;
  g.strokeStyle = 'rgba(158,180,255,.18)';
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(cx, cy, outerR, 0, 6.28);
  g.stroke();
  g.setLineDash([4, 8]);
  g.strokeStyle = 'rgba(158,180,255,.20)';
  g.beginPath();
  g.arc(cx, cy, 214, 0, 6.28);
  g.stroke();
  g.setLineDash([]);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * 6.28 - 1.57 + st * 0.025;
    const major = i % 7 === 0;
    const r1 = major ? 208 : 218;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
    g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    g.strokeStyle = major ? 'rgba(208,220,255,.52)' : 'rgba(160,182,255,.22)';
    g.lineWidth = major ? 1.8 : 1;
    g.stroke();
  }
  [78, 124, 170].forEach(function (r, i) {
    g.beginPath();
    g.arc(cx, cy, r, 0, 6.28);
    g.strokeStyle = 'rgba(146,174,255,' + (0.11 + i * 0.035) + ')';
    g.lineWidth = i === 2 ? 1.4 : 1;
    g.stroke();
  });

  // 八主星 + 连线
  const NAMES = ['紫微', '天机', '太阳', '武曲', '天同', '廉贞', '天府', '破军'];
  const starR = 160;
  g.strokeStyle = 'rgba(180,198,255,' + (0.12 + progress * 0.24) + ')';
  g.lineWidth = 1;
  g.beginPath();
  for (let i = 0; i <= 8; i++) {
    const a = -1.57 + (i / 8) * 6.28;
    const x = cx + Math.cos(a) * starR;
    const y = cy + Math.sin(a) * starR;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = -1.57 + (i / 8) * 6.28;
    const x = cx + Math.cos(a) * starR;
    const y = cy + Math.sin(a) * starR;
    const shimmer = 0.72 + 0.28 * Math.sin(st * 2.1 + i * 1.15);
    const lit = clamp(0.28 + progress * 0.78 + state.flash.a * 0.18, 0, 1);
    const rad = 2.4 + lit * 3.4 + state.flash.a * 0.8;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad * 4.8);
    gr.addColorStop(0, 'rgba(205,224,255,' + (0.55 * lit * shimmer) + ')');
    gr.addColorStop(0.35, 'rgba(154,178,255,' + (0.28 * lit) + ')');
    gr.addColorStop(1, 'rgba(140,160,255,0)');
    g.beginPath();
    g.arc(x, y, rad * 4.8, 0, 6.28);
    g.fillStyle = gr;
    g.fill();
    g.beginPath();
    g.arc(x, y, rad, 0, 6.28);
    g.fillStyle = 'rgba(240,247,255,' + (0.62 + 0.38 * lit) + ')';
    g.fill();
    g.beginPath();
    g.arc(x, y, rad + 4, 0, 6.28);
    g.strokeStyle = 'rgba(202,220,255,' + (0.12 + 0.25 * lit) + ')';
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = 'rgba(210,224,255,' + (0.46 + 0.44 * lit) + ')';
    g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
    g.textAlign = 'center';
    g.fillText(NAMES[i], x, y - rad - 9);
  }

  // 中央星核与进度环
  const coreR = 56;
  g.strokeStyle = 'rgba(255,255,255,.10)';
  g.lineWidth = 5;
  g.beginPath();
  g.arc(cx, cy, coreR, -1.57, 4.71);
  g.stroke();
  if (progress > 0.005) {
    g.strokeStyle = progress >= GATE / 100 ? '#ffe08c' : SIDES.a.color;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(cx, cy, coreR, -1.57, -1.57 + 6.283 * progress);
    g.stroke();
    g.lineCap = 'butt';
  }
  const corePulse = 1 + Math.sin(st * 3.2) * 0.05 + state.flash.a * 0.16;
  const coreGlow = g.createRadialGradient(cx, cy, 0, cx, cy, 66 * corePulse);
  coreGlow.addColorStop(0, 'rgba(255,238,196,' + (0.56 + progress * 0.3) + ')');
  coreGlow.addColorStop(0.45, 'rgba(154,140,255,.26)');
  coreGlow.addColorStop(1, 'rgba(120,110,255,0)');
  g.beginPath();
  g.arc(cx, cy, 66 * corePulse, 0, 6.28);
  g.fillStyle = coreGlow;
  g.fill();
  g.beginPath();
  g.arc(cx, cy, 28 * corePulse, 0, 6.28);
  g.fillStyle = 'rgba(8,11,30,.82)';
  g.fill();
  g.strokeStyle = 'rgba(255,230,170,.55)';
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = '#fff5d9';
  g.beginPath();
  g.arc(cx, cy, 7.5, 0, 6.28);
  g.fill();
  g.strokeStyle = 'rgba(255,240,200,.72)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.28 + st * 0.2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12);
    g.lineTo(cx + Math.cos(a) * (i % 2 ? 19 : 24), cy + Math.sin(a) * (i % 2 ? 19 : 24));
    g.stroke();
  }

  // 客星（金色彗星）沿椭圆轨道巡行
  const ca = st * 0.42 - 2.45;
  const cxp = cx + Math.cos(ca) * 236;
  const cyp = cy + Math.sin(ca) * 150;
  const tx = cx + Math.cos(ca - 0.2) * 236;
  const ty = cy + Math.sin(ca - 0.2) * 150;
  const tail = g.createLinearGradient(cxp, cyp, tx, ty);
  tail.addColorStop(0, 'rgba(255,229,178,.85)');
  tail.addColorStop(1, 'rgba(255,190,110,0)');
  g.strokeStyle = tail;
  g.lineWidth = 2.2;
  g.beginPath();
  g.moveTo(cxp, cyp);
  g.lineTo(tx, ty);
  g.stroke();
  const cg = g.createRadialGradient(cxp, cyp, 0, cxp, cyp, 22);
  cg.addColorStop(0, 'rgba(255,234,190,.95)');
  cg.addColorStop(0.4, 'rgba(255,188,116,.45)');
  cg.addColorStop(1, 'rgba(255,180,120,0)');
  g.beginPath();
  g.arc(cxp, cyp, 22, 0, 6.28);
  g.fillStyle = cg;
  g.fill();
  g.beginPath();
  g.arc(cxp, cyp, 3.2, 0, 6.28);
  g.fillStyle = '#fff1d0';
  g.fill();

  // 星力光尘：从底部升向星盘
  for (let i = 0; i < 16; i++) {
    const ph = (st * (0.16 + (i % 4) * 0.03) + i * 0.17) % 1;
    const mx = 90 + ((i * 83) % 360) + Math.sin(st + i) * 8;
    const my = 790 - ph * 300;
    g.globalAlpha = (1 - ph) * (0.18 + progress * 0.42);
    g.fillStyle = i % 3 === 0 ? '#ffe4a8' : '#cdd7ff';
    g.beginPath();
    g.arc(mx, my, 1.3 + (i % 3) * 0.5, 0, 6.28);
    g.fill();
  }
  g.globalAlpha = 1;
}

// ── 赤壁：长江两岸山川 + 两军小兵列阵厮杀 + 关键战役事件 ──
function drawBattle(g, st) {
  const fire = state.rewrite / 100;
  const t = (state.elapsed || 0) / 1000;

  // 夜空：深蓝 → 被火光映红
  const sky = g.createLinearGradient(0, 80, 0, 440);
  sky.addColorStop(0, '#060813');
  sky.addColorStop(0.52, '#12162d');
  sky.addColorStop(0.82, fire > 0.02 ? '#3d1b22' : '#1b2036');
  sky.addColorStop(1, fire > 0.02 ? '#7a2e18' : '#263250');
  g.fillStyle = sky;
  g.fillRect(0, 90, W, 360);

  // 星与月
  for (let i = 0; i < 54; i++) {
    const sx = (i * 97 + i * i * 11) % W;
    const sy = 112 + ((i * 67) % 210);
    const tw = 0.25 + 0.65 * Math.abs(Math.sin(st * 1.4 + i));
    g.fillStyle = 'rgba(214,226,255,' + (0.45 * tw) + ')';
    g.beginPath();
    g.arc(sx, sy, 0.7 + (i % 3) * 0.35, 0, 6.28);
    g.fill();
  }
  const moonX = 416;
  const moonY = 190;
  const moonGlow = g.createRadialGradient(moonX, moonY, 8, moonX, moonY, 74);
  moonGlow.addColorStop(0, 'rgba(255,236,198,.32)');
  moonGlow.addColorStop(0.48, 'rgba(220,214,255,.12)');
  moonGlow.addColorStop(1, 'rgba(200,210,255,0)');
  g.fillStyle = moonGlow;
  g.beginPath();
  g.arc(moonX, moonY, 74, 0, 6.28);
  g.fill();
  g.fillStyle = '#f7ead0';
  g.beginPath();
  g.arc(moonX, moonY, 29, 0, 6.28);
  g.fill();
  g.fillStyle = 'rgba(220,200,164,.26)';
  g.beginPath();
  g.arc(moonX - 8, moonY - 5, 8, 0, 6.28);
  g.arc(moonX + 9, moonY + 6, 5, 0, 6.28);
  g.fill();

  // 远山三层（用亮边勾出山脊，否则一片糊）
  drawMountains(g, 352, 0.10, 'rgba(22,24,42,.96)', 'rgba(146,154,198,.20)');
  drawMountains(g, 388, 0.17, 'rgba(30,24,38,.98)', 'rgba(166,122,126,.22)');
  drawMountains(g, 422, 0.26, '#2c1d25', 'rgba(218,138,102,.20)');

  // 江面
  const water = g.createLinearGradient(0, 424, 0, 714);
  water.addColorStop(0, fire > 0.05 ? '#243041' : '#152a42');
  water.addColorStop(0.42, '#0c1b2e');
  water.addColorStop(1, '#060d18');
  g.fillStyle = water;
  g.fillRect(0, 424, W, 290);
  g.fillStyle = 'rgba(170,196,255,.14)';
  g.fillRect(0, 424, W, 1.5);

  // 月光与火光倒影
  for (let i = 0; i < 6; i++) {
    const x = 70 + i * 84;
    const flick = 0.58 + 0.42 * Math.sin(t * 3.1 + i * 1.7);
    const a = (0.08 + fire * 0.32) * flick;
    g.globalAlpha = a;
    g.fillStyle = i === 4 ? '#ffb35c' : '#ff8a32';
    g.beginPath();
    g.ellipse(x, 446 + (i % 2) * 7, 52, 10 + fire * 13, 0, 0, 6.28);
    g.fill();
  }
  g.globalAlpha = 0.18;
  g.strokeStyle = '#ffe9ba';
  g.lineWidth = 1.5;
  for (let i = 0; i < 9; i++) {
    const rw = 9 + ((i * 7) % 17);
    const rx = 408 + Math.sin(t * 1.5 + i) * 10;
    g.beginPath();
    g.moveTo(rx - rw, 456 + i * 20);
    g.lineTo(rx + rw, 456 + i * 20);
    g.stroke();
  }
  g.globalAlpha = 1;

  // 江面波纹
  for (let i = 0; i < 40; i++) {
    const y = 438 + (i % 16) * 15;
    const off = (st * 24 + i * 47) % (W + 72) - 36;
    g.beginPath();
    g.moveTo(off, y);
    g.lineTo(off + 26 + (i % 3) * 8, y);
    g.strokeStyle = 'rgba(128,178,238,' + (0.06 + (i % 4) * 0.025) + ')';
    g.lineWidth = 1; g.stroke();
  }

  // 两军战船：东吴轻舰在左，曹军连环楼船在右
  const wuGlow = 0.35 + fire * 0.45 + state.flash.a * 0.3;
  softGlow(g, 140, 570, 126, 32, '255,122,69', clamp(wuGlow * 0.45, 0, 0.55));
  drawShip(g, 118 + Math.sin(t * 1.1) * 2, 574 + Math.sin(t * 1.7) * 2, SIDES.a.color, 0.64, -1, fire);
  drawShip(g, 210 + Math.sin(t * 1.3 + 1) * 2, 606 + Math.sin(t * 1.8 + 2) * 2, SIDES.a.color, 0.50, -1, fire);
  const caoGlow = 0.28 + fire * 0.55 + state.flash.b * 0.35;
  softGlow(g, 424, 592, 148, 42 + fire * 16, '255,138,52', clamp(caoGlow * 0.50, 0, 0.62));
  for (let i = 0; i < 3; i++) {
    drawShip(g, 342 + i * 68, 568 + i * 20 + Math.sin(t * 1.5 + i) * 2, SIDES.b.color, 0.68 - i * 0.07, 1, fire);
  }
  // 连环铁索
  g.strokeStyle = 'rgba(214,194,164,.42)';
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(356, 600);
  g.quadraticCurveTo(418, 632, 488, 648);
  g.stroke();

  // 近岸：左右两块弧形滩岸，中间留出江面
  drawShoreline(g, 688, SIDES.a.color, -1);
  drawShoreline(g, 700, SIDES.b.color, 1);
  g.fillStyle = 'rgba(7,11,18,.55)';
  g.fillRect(0, 724, W, 80);

  // 两军列阵：放大到可辨认的剪影，左右对垒
  drawArmy(g, 122, 724, SIDES.a.color, -1, 0.35 + fire * 0.65, t);
  drawArmy(g, 420, 732, SIDES.b.color, 1, 1 - fire * 0.58, t);

  // 战火粒子
  const sparks = Math.round(10 + fire * 34);
  for (let i = 0; i < sparks; i++) {
    const ph = (t * 1.1 + i * 0.37) % 1;
    const sx = 250 + ((i * 137) % 260);
    const sy = 600 - ph * 190;
    g.globalAlpha = (1 - ph) * (0.32 + fire * 0.58);
    g.fillStyle = i % 3 === 0 ? '#ffe08a' : '#ff7a2b';
    g.beginPath();
    g.arc(sx + Math.sin(ph * 8 + i) * 9, sy, 1.3 + (i % 3) * 0.6, 0, 6.28);
    g.fill();
  }
  g.globalAlpha = 1;

  // 东风气流
  g.globalAlpha = 0.18 + fire * 0.22;
  for (let i = 0; i < 5; i++) {
    const y = 274 + i * 26;
    const x = ((st * 62 + i * 116) % (W + 120)) - 60;
    g.beginPath();
    g.moveTo(x, y); g.quadraticCurveTo(x + 26, y - 7, x + 58, y);
    g.moveTo(x + 58, y); g.lineTo(x + 50, y - 4.5);
    g.moveTo(x + 58, y); g.lineTo(x + 50, y + 4.5);
    g.strokeStyle = 'rgba(255,218,160,.78)';
    g.lineWidth = 1.4; g.stroke();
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
  const ROWS = 4;
  const COLS = 7;
  const gap = 13;
  const alive = Math.max(2, Math.round(COLS * (0.40 + strength * 0.60)));
  // 帅旗
  g.save();
  g.translate(cx - dir * 30, cy - 4);
  g.strokeStyle = 'rgba(232,220,196,.65)';
  g.lineWidth = 1.8;
  g.beginPath();
  g.moveTo(0, 4);
  g.lineTo(0, -56);
  g.stroke();
  g.fillStyle = color;
  g.globalAlpha = 0.82;
  g.beginPath();
  g.moveTo(1, -54);
  g.lineTo(dir * 26 + 1, -47 + Math.sin(t * 3 + cx) * 2.5);
  g.lineTo(1, -34);
  g.closePath();
  g.fill();
  g.restore();
  g.globalAlpha = 1;
  for (let r = ROWS - 1; r >= 0; r--) {
    for (let c = 0; c < alive; c++) {
      const x = cx + dir * (c * gap - (alive * gap) / 2);
      const y = cy + r * 12 + Math.sin(t * 4.4 + c * 0.7 + r) * 1.4;
      const alpha = 0.55 + (ROWS - r) * 0.10;
      g.globalAlpha = alpha;
      g.fillStyle = color;
      // 身体
      g.beginPath();
      g.moveTo(x - 3.6, y);
      g.lineTo(x - 2.8, y - 12);
      g.lineTo(x + 2.8, y - 12);
      g.lineTo(x + 3.6, y);
      g.closePath();
      g.fill();
      // 头
      g.beginPath(); g.arc(x, y - 15.5, 3.1, 0, 6.28); g.fill();
      // 斗笠盔
      g.fillStyle = 'rgba(228,218,196,.55)';
      g.beginPath();
      g.moveTo(x - 4.6, y - 17);
      g.lineTo(x, y - 21.5);
      g.lineTo(x + 4.6, y - 17);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
      // 第一排（最前）持矛
      if (r === 0) {
        g.strokeStyle = 'rgba(238,226,204,.72)';
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(x + dir * 4.2, y - 1);
        g.lineTo(x + dir * 4.2, y - 27);
        g.stroke();
        g.fillStyle = 'rgba(238,226,204,.8)';
        g.beginPath();
        g.moveTo(x + dir * 4.2, y - 31);
        g.lineTo(x + dir * 2.6, y - 25);
        g.lineTo(x + dir * 5.8, y - 25);
        g.closePath();
        g.fill();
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
  g.font = '600 12px -apple-system,"PingFang SC",sans-serif';
  const label = '【' + e.name + '】';
  const w = g.measureText(label).width + 30;
  const x = (W - w) / 2;
  const y = 126;
  g.fillStyle = 'rgba(8,10,16,.72)';
  rr(g, x, y, w, 27, 13.5);
  g.fill();
  g.strokeStyle = 'rgba(255,208,140,.24)';
  g.lineWidth = 1;
  g.stroke();
  g.textAlign = 'center';
  g.fillStyle = 'rgba(255,224,170,.95)';
  g.fillText(label, W / 2, y + 18);
  for (let i = 0; i < EVENTS.length; i++) {
    g.beginPath();
    g.arc(W / 2 - 18 + i * 12, y + 35, 2.2, 0, 6.28);
    g.fillStyle = i <= cur ? 'rgba(255,180,90,.95)' : 'rgba(255,255,255,.18)';
    g.fill();
  }
}

function drawShip(g, x, y, color, scale, dir, fire) {
  g.save();
  g.translate(x, y);
  g.scale(scale * dir, scale);
  // 船体
  const hull = g.createLinearGradient(0, -14, 0, 12);
  hull.addColorStop(0, '#4a2f20');
  hull.addColorStop(0.55, '#25160f');
  hull.addColorStop(1, '#0d0907');
  g.fillStyle = hull;
  g.beginPath();
  g.moveTo(-52, -3);
  g.quadraticCurveTo(-44, 11, -26, 11);
  g.lineTo(30, 11);
  g.quadraticCurveTo(46, 10, 56, -4);
  g.lineTo(42, -14);
  g.lineTo(-38, -14);
  g.closePath(); g.fill();
  g.strokeStyle = color;
  g.globalAlpha = 0.6;
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(-50, -2);
  g.quadraticCurveTo(0, 2, 54, -3);
  g.stroke();
  g.globalAlpha = 1;
  // 船首尾楼与船灯
  g.fillStyle = '#3a2418';
  g.fillRect(-30, -30, 20, 17);
  g.fillStyle = fire > 0.45 ? '#ffb357' : '#ffd28a';
  g.globalAlpha = 0.55 + (fire || 0) * 0.35;
  g.fillRect(-25, -25, 4, 6);
  g.fillRect(-18, -25, 4, 6);
  g.globalAlpha = 1;
  // 桅杆与风帆
  g.strokeStyle = 'rgba(56,36,22,.95)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(6, -14);
  g.lineTo(6, -82);
  g.stroke();
  const sail = g.createLinearGradient(0, -78, 0, -28);
  sail.addColorStop(0, 'rgba(248,235,208,.96)');
  sail.addColorStop(1, 'rgba(194,162,122,.9)');
  g.fillStyle = sail;
  g.beginPath();
  g.moveTo(6, -78);
  g.quadraticCurveTo(34 + Math.sin(x * 0.1) * 2, -62, 36, -30);
  g.lineTo(6, -26);
  g.closePath(); g.fill();
  g.strokeStyle = color;
  g.globalAlpha = 0.75;
  g.lineWidth = 1.2;
  g.strokeRect(12, -58, 14, 14);
  g.globalAlpha = 1;
  // 旗帜
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-38, -14);
  g.lineTo(-38, -58);
  g.lineTo(-60, -50);
  g.lineTo(-38, -40);
  g.closePath();
  g.fill();
  // 船桨与水线
  g.strokeStyle = 'rgba(196,158,108,.5)';
  g.lineWidth = 1.4;
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.moveTo(-22 + i * 13, 4);
    g.lineTo(-30 + i * 13, 17);
    g.stroke();
  }
  g.strokeStyle = 'rgba(140,190,240,.25)';
  g.lineWidth = 1.2;
  g.beginPath();
  g.ellipse(0, 13, 56, 5, 0, 0, 6.28);
  g.stroke();
  g.restore();
}

// ── 甜咸：两碗豆腐脑 + 天平 ──
function drawDebate(g, st) {
  const shareA = clamp(state.rewrite / 100, 0, 1);
  const shareB = 1 - shareA;
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#11130e');
  grd.addColorStop(0.55, '#17180f');
  grd.addColorStop(1, '#0a0b08');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);

  const mid = W / 2;
  const leftGlow = g.createRadialGradient(138, 374, 0, 138, 374, 230);
  leftGlow.addColorStop(0, 'rgba(255,200,87,' + (0.16 + shareA * 0.18 + state.flash.a * 0.12) + ')');
  leftGlow.addColorStop(1, 'rgba(255,200,87,0)');
  g.fillStyle = leftGlow;
  g.fillRect(0, 110, W, 520);
  const rightGlow = g.createRadialGradient(402, 374, 0, 402, 374, 230);
  rightGlow.addColorStop(0, 'rgba(78,201,176,' + (0.16 + shareB * 0.18 + state.flash.b * 0.12) + ')');
  rightGlow.addColorStop(1, 'rgba(78,201,176,0)');
  g.fillStyle = rightGlow;
  g.fillRect(0, 110, W, 520);

  // 背景装饰环与桌面纹理
  g.strokeStyle = 'rgba(240,236,220,.06)';
  g.lineWidth = 1;
  [168, 208, 246].forEach(function (r) {
    g.beginPath();
    g.arc(mid, 390, r, 0, 6.28);
    g.stroke();
  });
  g.strokeStyle = 'rgba(240,236,220,.05)';
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(0, 514 + i * 14);
    g.lineTo(W, 514 + i * 14);
    g.stroke();
  }
  g.fillStyle = 'rgba(5,7,5,.35)';
  g.fillRect(0, 510, W, 290);

  const bowlScaleA = 1.18 + shareA * 0.18 + state.flash.a * 0.06;
  const bowlScaleB = 1.18 + shareB * 0.18 + state.flash.b * 0.06;
  drawBowl(g, 144, 408 + Math.sin(st * 2.2) * 2, SIDES.a.color, '甜', 1, bowlScaleA, st, state.flash.a);
  drawBowl(g, 396, 408 + Math.sin(st * 2.2 + 2) * 2, SIDES.b.color, '咸', -1, bowlScaleB, st, state.flash.b);

  // 中间 VS 徽章
  g.save();
  g.translate(mid, 392);
  g.fillStyle = 'rgba(10,12,9,.72)';
  g.beginPath();
  g.arc(0, 0, 27, 0, 6.28);
  g.fill();
  g.strokeStyle = 'rgba(240,236,220,.22)';
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = 'rgba(247,241,226,.86)';
  g.font = '800 17px Georgia,serif';
  g.textAlign = 'center';
  g.fillText('VS', 0, 6);
  g.restore();

  // 天平
  const by = 610;
  const tilt = clamp((state.rewrite - 50) / 50, -1, 1) * 0.24;
  g.fillStyle = 'rgba(8,10,8,.55)';
  g.beginPath();
  g.ellipse(mid, 774, 92, 14, 0, 0, 6.28);
  g.fill();
  const pillar = g.createLinearGradient(mid - 8, 0, mid + 8, 0);
  pillar.addColorStop(0, 'rgba(116,94,56,.35)');
  pillar.addColorStop(0.5, 'rgba(252,224,160,.82)');
  pillar.addColorStop(1, 'rgba(116,94,56,.35)');
  g.fillStyle = pillar;
  rr(g, mid - 4, by - 2, 8, 154, 4);
  g.fill();
  g.fillStyle = 'rgba(212,174,104,.78)';
  rr(g, mid - 52, by + 146, 104, 12, 6);
  g.fill();
  g.globalAlpha = 0.35;
  g.fillStyle = '#fff2cf';
  g.beginPath();
  g.ellipse(mid, by + 144, 30, 4, 0, 0, 6.28);
  g.fill();
  g.globalAlpha = 1;

  g.save();
  g.translate(mid, by);
  g.rotate(tilt);
  const beam = g.createLinearGradient(-114, 0, 114, 0);
  beam.addColorStop(0, 'rgba(174,140,82,.7)');
  beam.addColorStop(0.5, 'rgba(255,232,176,.96)');
  beam.addColorStop(1, 'rgba(174,140,82,.7)');
  g.fillStyle = beam;
  rr(g, -116, -5, 232, 10, 5);
  g.fill();
  g.fillStyle = '#ffe8b4';
  g.beginPath();
  g.arc(0, 0, 12, 0, 6.28);
  g.fill();
  g.fillStyle = '#8d6b37';
  g.beginPath();
  g.arc(0, 0, 4, 0, 6.28);
  g.fill();
  for (let side = -1; side <= 1; side += 2) {
    const px = side * 108;
    g.strokeStyle = 'rgba(236,212,164,.46)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(px, 2);
    g.lineTo(px - 28, 68);
    g.moveTo(px, 2);
    g.lineTo(px + 28, 68);
    g.stroke();
    const panColor = side < 0 ? SIDES.a.color : SIDES.b.color;
    g.fillStyle = 'rgba(10,12,10,.75)';
    g.beginPath();
    g.ellipse(px, 72, 54, 14, 0, 0, 6.28);
    g.fill();
    g.strokeStyle = panColor;
    g.globalAlpha = 0.8;
    g.lineWidth = 2;
    g.stroke();
    g.globalAlpha = 1;
    // 盘子里的支持票小圆点
    const share = side < 0 ? shareA : shareB;
    const pips = Math.max(1, Math.round(share * 7));
    for (let k = 0; k < pips; k++) {
      g.fillStyle = panColor;
      g.globalAlpha = 0.55 + 0.35 * (k / Math.max(1, pips));
      g.beginPath();
      g.arc(px - 34 + k * 11, 68 - (k % 2) * 5, 3.2, 0, 6.28);
      g.fill();
    }
    g.globalAlpha = 1;
  }
  g.restore();

  // 飘起的甜/咸粒子
  for (let i = 0; i < 18; i++) {
    const p = ((st * 0.18 + i * 0.13) % 1);
    const side = i % 2 === 0 ? 0 : 1;
    const bx = side === 0 ? 104 + (i % 4) * 22 : 360 + (i % 4) * 22;
    const byy = 372 - p * 190;
    g.globalAlpha = (1 - p) * (0.18 + (side === 0 ? shareA : shareB) * 0.45);
    g.fillStyle = side === 0 ? SIDES.a.color : SIDES.b.color;
    if (i % 3 === 0) {
      g.fillRect(bx + Math.sin(st + i) * 6, byy, 4, 4);
    } else {
      g.beginPath();
      g.arc(bx + Math.sin(st + i) * 8, byy, 1.8 + (i % 2), 0, 6.28);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

function drawBowl(g, x, y, color, label, dir, scale, st, glow) {
  g.save();
  g.translate(x, y);
  g.scale(scale || 1, scale || 1);
  // 蒸汽
  for (let i = 0; i < 3; i++) {
    const wob = Math.sin(st * 1.8 + i * 1.2) * 5;
    g.globalAlpha = 0.16 + (glow || 0) * 0.2;
    g.beginPath();
    g.moveTo((i - 1) * 18, -30);
    g.bezierCurveTo((i - 1) * 18 - 14 + wob, -58, (i - 1) * 18 + 12 - wob, -78, (i - 1) * 18 + wob, -104);
    g.strokeStyle = '#fff8e8';
    g.lineWidth = 2.2;
    g.stroke();
  }
  g.globalAlpha = 1;
  // 光晕
  if (glow > 0.02) {
    const aura = g.createRadialGradient(0, -8, 0, 0, -8, 80);
    aura.addColorStop(0, color);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = Math.min(0.3, glow * 0.25);
    g.fillStyle = aura;
    g.beginPath();
    g.arc(0, -8, 80, 0, 6.28);
    g.fill();
    g.globalAlpha = 1;
  }
  // 碗身
  const bowl = g.createLinearGradient(0, 0, 0, 52);
  bowl.addColorStop(0, '#f8f4e8');
  bowl.addColorStop(0.72, '#e3dccb');
  bowl.addColorStop(1, '#b8ae98');
  g.beginPath();
  g.moveTo(-54, 0);
  g.quadraticCurveTo(-50, 52, 0, 54);
  g.quadraticCurveTo(50, 52, 54, 0);
  g.closePath();
  g.fillStyle = bowl;
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 2.6;
  g.stroke();
  // 碗口与豆腐脑
  g.beginPath();
  g.ellipse(0, 0, 54, 13, 0, 0, 6.28);
  g.fillStyle = color;
  g.globalAlpha = 0.9;
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.ellipse(0, -2, 45, 9, 0, 0, 6.28);
  g.fillStyle = 'rgba(255,252,242,.94)';
  g.fill();
  for (let i = 0; i < 3; i++) {
    g.beginPath();
    g.ellipse(-18 + i * 18, -3 - (i % 2) * 2, 13, 4, 0, 0, 6.28);
    g.strokeStyle = 'rgba(166,150,122,.45)';
    g.lineWidth = 1.4;
    g.strokeStyle = color;
    g.stroke();
  }
  // 配料
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 === 0 ? color : 'rgba(255,244,214,.9)';
    g.beginPath();
    g.arc(-28 + i * 14, -8 + (i % 2) * 4, 3.2, 0, 6.28);
    g.fill();
  }
  // 汤匙
  g.save();
  g.translate(dir * 20, -13);
  g.rotate(dir * 0.5);
  g.strokeStyle = 'rgba(176,140,88,.85)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(dir * 36, -24);
  g.stroke();
  g.fillStyle = 'rgba(255,246,224,.95)';
  g.beginPath();
  g.ellipse(0, 0, 10, 5, dir * 0.3, 0, 6.28);
  g.fill();
  g.restore();
  // 碗上大字
  g.fillStyle = '#1b1b13';
  g.font = '800 26px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'center';
  g.fillText(label, 0, 34);
  g.restore();
}

// ── 百家姓：真实投出的姓进格阵（不是空框），字越大代表票越多 ──
function drawBoard(g) {
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#19120d');
  bg.addColorStop(0.55, '#21160f');
  bg.addColorStop(1, '#110c08');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  // 纸纹/木纹
  for (let i = 0; i < 56; i++) {
    g.globalAlpha = 0.045;
    g.beginPath();
    g.moveTo(0, (i * 17) % H);
    g.lineTo(W, ((i * 17) % H) + 1.5);
    g.strokeStyle = '#f0e6d8';
    g.lineWidth = 1;
    g.stroke();
  }
  g.globalAlpha = 1;
  // 四角回纹装饰
  g.strokeStyle = 'rgba(212,163,115,.22)';
  g.lineWidth = 1.2;
  [[18, 126, 1, 1], [W - 18, 126, -1, 1], [18, 794, 1, -1], [W - 18, 794, -1, -1]].forEach(function (c) {
    g.beginPath();
    g.moveTo(c[0] + c[2] * 26, c[1]);
    g.lineTo(c[0], c[1]);
    g.lineTo(c[0], c[1] + c[3] * 26);
    g.stroke();
  });

  // 把投过票的姓按票数降序放进格阵；没满的格子留淡框当"待认领"
  const entries = Object.keys(state.surnameCount)
    .map(function (k) { return { ch: k, n: state.surnameCount[k] }; })
    .sort(function (x, y) { return y.n - x.n; })
    .slice(0, 15);
  const maxN = entries.length ? entries[0].n : 1;

  const COLS = 5;
  const cell = 90;
  const gap = 8;
  const x0 = (W - (COLS * cell + (COLS - 1) * gap)) / 2;
  const y0 = 150;
  const now = performance.now();

  for (let i = 0; i < 15; i++) {
    const cx = x0 + (i % COLS) * (cell + gap);
    const cy = y0 + Math.floor(i / COLS) * (cell + gap);
    const e = entries[i];
    const weight = e ? e.n / maxN : 0;
    g.save();
    if (e && i < 3) {
      g.shadowColor = 'rgba(255,196,106,.35)';
      g.shadowBlur = 14;
    }
    rr(g, cx, cy, cell, cell, 9);
    g.fillStyle = e
      ? 'rgba(76,48,28,' + (0.72 + weight * 0.2) + ')'
      : 'rgba(240,230,216,.035)';
    g.fill();
    g.restore();
    if (e) {
      const tileBg = g.createLinearGradient(cx, cy, cx + cell, cy + cell);
      tileBg.addColorStop(0, 'rgba(252,235,204,' + (0.11 + weight * 0.26) + ')');
      tileBg.addColorStop(1, 'rgba(212,163,115,' + (0.05 + weight * 0.16) + ')');
      g.fillStyle = tileBg;
      rr(g, cx, cy, cell, cell, 9);
      g.fill();
    }
    rr(g, cx + 0.75, cy + 0.75, cell - 1.5, cell - 1.5, 9);
    g.strokeStyle = e
      ? (i === 0 ? 'rgba(255,214,146,.9)' : i < 3 ? 'rgba(232,178,104,.72)' : 'rgba(212,163,115,.46)')
      : 'rgba(240,230,216,.11)';
    g.lineWidth = e && i < 3 ? 1.8 : 1;
    g.stroke();

    if (e) {
      const fresh = state.lastSurname === e.ch && now - state.lastSurnameAt < 520;
      if (fresh) {
        const freshSide = strokeCount(e.ch) >= 8 ? 'a' : 'b';
        g.save();
        g.shadowColor = SIDES[freshSide].color;
        g.shadowBlur = 18;
        rr(g, cx + 2, cy + 2, cell - 4, cell - 4, 8);
        g.strokeStyle = 'rgba(255,244,214,.85)';
        g.lineWidth = 2;
        g.stroke();
        g.restore();
      }
      // 字：票越多越大越亮
      const isCompound = e.ch.length > 1;
      const size = (isCompound ? 21 : 31) + weight * (isCompound ? 7 : 14);
      g.fillStyle = 'rgba(250,242,230,' + (0.65 + weight * 0.35) + ')';
      g.font = '800 ' + Math.round(size) + 'px "STKaiti","KaiTi","PingFang SC",serif';
      g.textAlign = 'center';
      g.fillText(e.ch, cx + cell / 2, cy + cell / 2 + size * 0.34);
      // 票数角标
      g.fillStyle = 'rgba(255,218,160,.92)';
      g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
      g.textAlign = 'right';
      g.fillText('x' + e.n, cx + cell - 9, cy + cell - 8);
      // 名次
      if (i < 3) {
        g.fillStyle = i === 0 ? 'rgba(255,210,120,.95)' : 'rgba(226,180,124,.78)';
        g.font = '800 10px Georgia,serif';
        g.textAlign = 'left';
        g.fillText('#' + (i + 1), cx + 9, cy + 18);
      }
    } else {
      g.fillStyle = 'rgba(240,230,216,.10)';
      g.font = '600 20px "STKaiti","KaiTi",serif';
      g.textAlign = 'center';
      g.fillText('姓', cx + cell / 2, cy + cell / 2 + 7);
    }
  }

  // 榜单区
  const panelY = 456;
  g.fillStyle = 'rgba(9,6,4,.42)';
  rr(g, 24, panelY, W - 48, 332, 16);
  g.fill();
  g.strokeStyle = 'rgba(212,163,115,.18)';
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = 'rgba(255,226,178,.76)';
  g.font = '700 12px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'left';
  g.fillText('姓氏榜单', 42, panelY + 26);
  g.fillStyle = 'rgba(212,163,115,.55)';
  g.font = '500 10px -apple-system,"PingFang SC",sans-serif';
  g.fillText('实时累计 · 前 6 名', 112, panelY + 26);

  const top = entries[0];
  // 榜首大卡
  rr(g, 40, panelY + 42, 168, 268, 12);
  g.fillStyle = top ? 'rgba(99,62,34,.54)' : 'rgba(255,255,255,.025)';
  g.fill();
  g.strokeStyle = top ? 'rgba(255,205,132,.42)' : 'rgba(240,230,216,.10)';
  g.lineWidth = 1.2;
  g.stroke();
  if (top) {
    g.textAlign = 'center';
    g.fillStyle = 'rgba(255,210,130,.82)';
    g.font = '800 11px Georgia,serif';
    g.fillText('TOP 1', 124, panelY + 68);
    const hero = g.createRadialGradient(124, panelY + 158, 0, 124, panelY + 158, 92);
    hero.addColorStop(0, 'rgba(255,214,146,.20)');
    hero.addColorStop(1, 'rgba(255,214,146,0)');
    g.fillStyle = hero;
    g.beginPath();
    g.arc(124, panelY + 158, 92, 0, 6.28);
    g.fill();
    g.fillStyle = '#fff4df';
    g.font = '800 ' + (top.ch.length > 1 ? 48 : 76) + 'px "STKaiti","KaiTi","PingFang SC",serif';
    g.fillText(top.ch, 124, panelY + 184);
    g.fillStyle = 'rgba(255,218,160,.94)';
    g.font = '700 13px -apple-system,"PingFang SC",sans-serif';
    g.fillText(top.n + ' 票', 124, panelY + 242);
    const team = strokeCount(top.ch) >= 8 ? SIDES.a : SIDES.b;
    g.fillStyle = team.color;
    g.globalAlpha = 0.82;
    rr(g, 82, panelY + 260, 84, 24, 12);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#16110d';
    g.font = '700 10px -apple-system,"PingFang SC",sans-serif';
    g.fillText(team.name, 124, panelY + 276);
  } else {
    g.textAlign = 'center';
    g.fillStyle = 'rgba(240,230,216,.18)';
    g.font = '800 60px "STKaiti","KaiTi",serif';
    g.fillText('姓', 124, panelY + 178);
    g.fillStyle = 'rgba(240,230,216,.42)';
    g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
    g.fillText('等待第一位观众', 124, panelY + 214);
    g.fillText('报出自己的姓', 124, panelY + 232);
  }

  // 第 2-6 名
  const rest = entries.slice(1, 6);
  const rowH = 44;
  for (let i = 0; i < 5; i++) {
    const ry = panelY + 46 + i * rowH;
    const e = rest[i];
    rr(g, 224, ry, 278, 38, 8);
    g.fillStyle = e ? 'rgba(255,255,255,.045)' : 'rgba(255,255,255,.018)';
    g.fill();
    if (e) {
      g.fillStyle = 'rgba(255,218,160,.58)';
      g.font = '700 11px Georgia,serif';
      g.textAlign = 'left';
      g.fillText('#' + (i + 2), 236, ry + 24);
      g.fillStyle = '#f7ead8';
      g.font = '700 ' + (e.ch.length > 1 ? 14 : 19) + 'px "STKaiti","KaiTi","PingFang SC",serif';
      g.fillText(e.ch, 266, ry + 26);
      const w = (e.n / maxN) * 132;
      g.fillStyle = 'rgba(255,255,255,.07)';
      rr(g, 302, ry + 17, 132, 6, 3);
      g.fill();
      const team = strokeCount(e.ch) >= 8 ? SIDES.a : SIDES.b;
      g.fillStyle = team.color;
      rr(g, 302, ry + 17, Math.max(6, w), 6, 3);
      g.fill();
      g.textAlign = 'right';
      g.fillStyle = 'rgba(255,226,180,.86)';
      g.font = '700 11px -apple-system,"PingFang SC",sans-serif';
      g.fillText(e.n + ' 票', 492, ry + 24);
    } else {
      g.fillStyle = 'rgba(240,230,216,.12)';
      g.font = '700 11px Georgia,serif';
      g.textAlign = 'left';
      g.fillText('#' + (i + 2), 236, ry + 24);
      g.fillStyle = 'rgba(240,230,216,.15)';
      g.font = '500 11px -apple-system,"PingFang SC",sans-serif';
      g.fillText('虚位以待', 266, ry + 24);
    }
  }
}

// ── MBTI：4×4 人格矩阵 ──
function drawQuiz(g) {
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0c0a18');
  bg.addColorStop(0.52, '#15112b');
  bg.addColorStop(1, '#1b1322');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  // 阵营氛围光
  let aura = g.createRadialGradient(110, 360, 0, 110, 360, 250);
  aura.addColorStop(0, 'rgba(179,157,219,' + (0.12 + state.flash.a * 0.14) + ')');
  aura.addColorStop(1, 'rgba(179,157,219,0)');
  g.fillStyle = aura;
  g.fillRect(0, 90, W, 560);
  aura = g.createRadialGradient(430, 360, 0, 430, 360, 250);
  aura.addColorStop(0, 'rgba(255,171,145,' + (0.12 + state.flash.b * 0.14) + ')');
  aura.addColorStop(1, 'rgba(255,171,145,0)');
  g.fillStyle = aura;
  g.fillRect(0, 90, W, 560);
  const COLS = 4;
  const cw = 108;
  const ch = 108;
  const gap = 10;
  const x0 = (W - (COLS * cw + (COLS - 1) * gap)) / 2;
  const y0 = 166;
  const TYPES = ['INFP', 'INFJ', 'INTP', 'INTJ', 'ISFP', 'ISFJ', 'ISTP', 'ISTJ',
    'ENFP', 'ENFJ', 'ENTP', 'ENTJ', 'ESFP', 'ESFJ', 'ESTP', 'ESTJ'];
  const total = state.votes.a + state.votes.b || 1;
  let maxType = 1;
  for (const k in state.typeCount) if (state.typeCount[k] > maxType) maxType = state.typeCount[k];
  const now = performance.now();

  // 阵营分组标题
  const groupY = 138;
  g.fillStyle = 'rgba(179,157,219,.14)';
  rr(g, x0, groupY - 16, cw * 2 + gap, 26, 13);
  g.fill();
  g.fillStyle = 'rgba(255,171,145,.14)';
  rr(g, x0 + (cw + gap) * 2, groupY - 16, cw * 2 + gap, 26, 13);
  g.fill();
  g.font = '700 11px -apple-system,"Segoe UI",sans-serif';
  g.textAlign = 'left';
  g.fillStyle = SIDES.a.color;
  g.fillText('INNER · I  内向  ' + state.votes.a, x0 + 12, groupY + 1);
  g.fillStyle = SIDES.b.color;
  g.fillText('OUTER · E  外向  ' + state.votes.b, x0 + (cw + gap) * 2 + 12, groupY + 1);
  // 中间分界线
  const divX = x0 + (cw + gap) * 2 - gap / 2;
  const div = g.createLinearGradient(0, y0 - 6, 0, y0 + ch * 4 + gap * 3 + 6);
  div.addColorStop(0, 'rgba(255,255,255,0)');
  div.addColorStop(0.5, 'rgba(255,255,255,.18)');
  div.addColorStop(1, 'rgba(255,255,255,0)');
  g.strokeStyle = div;
  g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(divX, y0 - 6);
  g.lineTo(divX, y0 + ch * 4 + gap * 3 + 6);
  g.stroke();

  g.textAlign = 'center';
  for (let i = 0; i < TYPES.length; i++) {
    const cx = x0 + (i % COLS) * (cw + gap);
    const cy = y0 + Math.floor(i / COLS) * (ch + gap);
    const side = TYPES[i][0] === 'E' ? 'b' : 'a';
    const mine = state.typeCount[TYPES[i]] || 0;
    const rel = mine / maxType;
    const fresh = state.lastType === TYPES[i] && now - state.lastTypeAt < 520;

    g.save();
    if (mine === maxType && mine > 0) {
      g.shadowColor = SIDES[side].color;
      g.shadowBlur = 16;
    }
    rr(g, cx, cy, cw, ch, 12);
    g.fillStyle = 'rgba(255,255,255,.045)';
    g.fill();
    g.restore();
    if (mine > 0) {
      const fill = 0.18 + rel * 0.74;
      const fillGrd = g.createLinearGradient(cx, cy + ch * (1 - fill), cx, cy + ch);
      fillGrd.addColorStop(0, SIDES[side].color);
      fillGrd.addColorStop(1, 'rgba(0,0,0,.05)');
      g.globalAlpha = 0.3 + rel * 0.45;
      g.fillStyle = fillGrd;
      rr(g, cx + 1, cy + 1, cw - 2, ch - 2, 11);
      g.fill();
      g.globalAlpha = 1;
    }
    rr(g, cx + 0.75, cy + 0.75, cw - 1.5, ch - 1.5, 12);
    g.strokeStyle = fresh ? '#fff4db' : mine > 0 ? SIDES[side].color : 'rgba(255,255,255,.10)';
    g.lineWidth = fresh ? 2.4 : mine === maxType && mine > 0 ? 2 : 1;
    g.stroke();
    g.fillStyle = mine > 0 ? '#fff' : 'rgba(240,236,250,.45)';
    g.font = '800 19px -apple-system,"Segoe UI",sans-serif';
    g.fillText(TYPES[i], cx + cw / 2, cy + ch / 2 + 2);
    if (mine > 0) {
      g.fillStyle = 'rgba(255,255,255,.84)';
      g.font = '700 11px -apple-system,"Segoe UI",sans-serif';
      g.fillText(mine + ' 票', cx + cw / 2, cy + ch / 2 + 23);
      g.fillStyle = 'rgba(255,255,255,.12)';
      rr(g, cx + 15, cy + ch - 15, cw - 30, 4, 2);
      g.fill();
      g.fillStyle = SIDES[side].color;
      rr(g, cx + 15, cy + ch - 15, Math.max(4, (cw - 30) * rel), 4, 2);
      g.fill();
    } else {
      g.fillStyle = 'rgba(255,255,255,.12)';
      g.font = '600 9px -apple-system,"Segoe UI",sans-serif';
      g.fillText('等待投票', cx + cw / 2, cy + ch / 2 + 22);
    }
  }
  void total;

  // 人气型号 TOP 3
  const panelY = 642;
  g.fillStyle = 'rgba(8,7,16,.46)';
  rr(g, 32, panelY, W - 64, 148, 14);
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,.08)';
  g.lineWidth = 1;
  g.stroke();
  g.fillStyle = 'rgba(244,236,255,.72)';
  g.font = '700 11px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'left';
  g.fillText('人气型号 TOP 3', 48, panelY + 23);
  const ranked = Object.keys(state.typeCount)
    .map(function (k) { return { type: k, n: state.typeCount[k] }; })
    .sort(function (a, b) { return b.n - a.n; })
    .slice(0, 3);
  for (let i = 0; i < 3; i++) {
    const cardX = 48 + i * 152;
    const cardY = panelY + 36;
    const row = ranked[i];
    const side = row && row.type[0] === 'E' ? 'b' : 'a';
    rr(g, cardX, cardY, 140, 94, 10);
    g.fillStyle = row ? 'rgba(255,255,255,.055)' : 'rgba(255,255,255,.02)';
    g.fill();
    if (row) {
      g.fillStyle = SIDES[side].color;
      g.globalAlpha = 0.14;
      rr(g, cardX, cardY, 140, 94, 10);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(255,255,255,.42)';
      g.font = '700 10px Georgia,serif';
      g.textAlign = 'left';
      g.fillText('#' + (i + 1), cardX + 11, cardY + 19);
      g.fillStyle = '#fff';
      g.font = '800 23px -apple-system,"Segoe UI",sans-serif';
      g.textAlign = 'center';
      g.fillText(row.type, cardX + 70, cardY + 47);
      g.fillStyle = SIDES[side].color;
      g.font = '700 11px -apple-system,"PingFang SC",sans-serif';
      g.fillText(SIDES[side].name + ' · ' + row.n + ' 票', cardX + 70, cardY + 72);
    } else {
      g.fillStyle = 'rgba(255,255,255,.16)';
      g.font = '700 10px Georgia,serif';
      g.textAlign = 'left';
      g.fillText('#' + (i + 1), cardX + 11, cardY + 19);
      g.textAlign = 'center';
      g.font = '600 11px -apple-system,"PingFang SC",sans-serif';
      g.fillText('虚位以待', cardX + 70, cardY + 54);
    }
  }
}

function drawGauge(g) {
  const value = TEAM ? shareOf() : Math.round(state.rewrite);
  const panelX = 18;
  const panelY = 804;
  const panelW = W - 36;
  const panelH = 136;
  const left = Math.max(0, Math.ceil((JUDGE_AT - (performance.now() - state.startedAt)) / 1000));

  g.save();
  g.shadowColor = 'rgba(0,0,0,.5)';
  g.shadowBlur = 22;
  g.shadowOffsetY = 7;
  g.fillStyle = 'rgba(7,11,16,.86)';
  rr(g, panelX, panelY, panelW, panelH, 18);
  g.fill();
  g.restore();
  g.strokeStyle = 'rgba(255,255,255,.10)';
  g.lineWidth = 1;
  rr(g, panelX + 0.5, panelY + 0.5, panelW - 1, panelH - 1, 18);
  g.stroke();
  // 顶部阵营微光
  const leadColor = TEAM
    ? (state.votes.a >= state.votes.b ? SIDES.a.color : SIDES.b.color)
    : (state.rewrite >= GATE ? SIDES.a.color : SIDES.b.color);
  const edge = g.createLinearGradient(panelX + 26, 0, panelX + panelW - 26, 0);
  edge.addColorStop(0, 'rgba(255,255,255,0)');
  edge.addColorStop(0.5, leadColor);
  edge.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalAlpha = 0.55 + Math.max(state.flash.a, state.flash.b) * 0.25;
  g.fillStyle = edge;
  rr(g, panelX + 26, panelY, panelW - 52, 2, 1);
  g.fill();
  g.globalAlpha = 1;

  // 主数字 / 领先方
  g.textAlign = 'left';
  g.fillStyle = PALETTE.ink;
  g.font = '800 40px -apple-system,"PingFang SC","Segoe UI",sans-serif';
  const bigText = TEAM
    ? (state.votes.a === state.votes.b ? '平票' : (state.votes.a > state.votes.b ? SIDES.a.name : SIDES.b.name))
    : value + '%';
  g.fillText(bigText, panelX + 22, panelY + 51);
  g.fillStyle = PALETTE.dim;
  g.font = '600 10px -apple-system,"PingFang SC",sans-serif';
  g.fillText(TEAM ? '当前领跑' : SCORE_LABEL, panelX + 24, panelY + 68);

  // 倒计时
  g.textAlign = 'right';
  g.fillStyle = PALETTE.ink;
  g.font = '800 21px -apple-system,"Segoe UI",sans-serif';
  g.fillText(state.resolved ? '已判定' : left + 's', panelX + panelW - 22, panelY + 47);
  g.fillStyle = PALETTE.dim;
  g.font = '500 10px -apple-system,"PingFang SC",sans-serif';
  g.fillText(state.resolved ? '按 R 再来一局' : '距判定', panelX + panelW - 22, panelY + 64);

  // 双向进度条
  const barX = panelX + 22;
  const barY = panelY + 82;
  const barW = panelW - 44;
  const barH = 10;
  const aPct = clamp(value, 0, 100);
  const aW = (barW * aPct) / 100;
  const bW = barW - aW;
  g.fillStyle = 'rgba(255,255,255,.10)';
  rr(g, barX, barY, barW, barH, 5);
  g.fill();
  if (bW > 1) {
    g.fillStyle = SIDES.b.color;
    g.globalAlpha = 0.86;
    rr(g, barX + aW, barY, bW, barH, 5);
    g.fill();
    g.globalAlpha = 1;
  }
  if (aW > 1) {
    g.fillStyle = SIDES.a.color;
    rr(g, barX, barY, aW, barH, 5);
    g.fill();
  }
  if (!TEAM) {
    const gateX = barX + (barW * GATE) / 100;
    g.fillStyle = 'rgba(255,255,255,.82)';
    rr(g, gateX - 1, barY - 6, 2, barH + 12, 1);
    g.fill();
    g.beginPath();
    g.moveTo(gateX, barY - 11);
    g.lineTo(gateX - 4, barY - 16);
    g.lineTo(gateX + 4, barY - 16);
    g.closePath();
    g.fill();
  }

  // 阵营票数
  g.font = '700 10px -apple-system,"PingFang SC",sans-serif';
  g.textAlign = 'left';
  g.fillStyle = SIDES.a.color;
  g.fillText(SIDES.a.name + ' ' + state.votes.a, barX, panelY + 116);
  g.textAlign = 'right';
  g.fillStyle = SIDES.b.color;
  g.fillText(state.votes.b + ' ' + SIDES.b.name, barX + barW, panelY + 116);
  g.textAlign = 'center';
  g.fillStyle = PALETTE.dim;
  g.font = '500 10px -apple-system,"PingFang SC",sans-serif';
  g.fillText(TEAM ? '票数实时累计' : '门槛 ' + GATE + '%', W / 2, panelY + 116);
}

function drawFloats(g) {
  g.textAlign = 'center';
  g.font = '600 12px -apple-system,"PingFang SC",sans-serif';
  for (const f of state.floats) {
    const alpha = clamp(f.life, 0, 1);
    const w = g.measureText(f.text).width + 16;
    g.globalAlpha = alpha * 0.88;
    g.fillStyle = 'rgba(6,10,14,.66)';
    rr(g, f.x - w / 2, f.y - 14, w, 20, 10);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,.08)';
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = f.color;
    g.fillText(f.text, f.x, f.y);
  }
  g.globalAlpha = 1;
}

function drawBanner(g) {
  const b = state.banner;
  if (!b) {
    if (state.resolved) {
      const w = 190;
      g.fillStyle = 'rgba(7,10,15,.74)';
      rr(g, (W - w) / 2, 372, w, 34, 17);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.14)';
      g.lineWidth = 1;
      g.stroke();
      g.textAlign = 'center';
      g.fillStyle = 'rgba(240,247,244,.9)';
      g.font = '700 12px -apple-system,"PingFang SC",sans-serif';
      g.fillText('本局已判定 · 按 R 重开', W / 2, 394);
    }
    return;
  }
  g.globalAlpha = Math.min(1, (2.2 - b.t) / 0.4);
  g.fillStyle = 'rgba(8,10,16,.86)';
  rr(g, 64, 338, W - 128, 112, 18);
  g.fill();
  g.strokeStyle = b.color;
  g.globalAlpha = Math.min(1, (2.2 - b.t) / 0.4) * 0.55;
  g.lineWidth = 1.5;
  g.stroke();
  g.globalAlpha = Math.min(1, (2.2 - b.t) / 0.4);
  g.textAlign = 'center';
  g.fillStyle = b.color;
  g.font = '800 26px -apple-system,"PingFang SC",sans-serif';
  g.fillText(b.title, W / 2, 390);
  g.fillStyle = 'rgba(232,236,246,.85)';
  g.font = '600 12px -apple-system,"PingFang SC",sans-serif';
  g.fillText(b.sub, W / 2, 420);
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
  if (e.key === 'r' || e.key === 'R') reset(42);
});
`;
}
