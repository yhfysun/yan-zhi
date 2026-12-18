// 单词闯关模板生成器（game-studio · 学习教育）
//
// 用途：把公众号「书呆不呆」《让学生主动背单词，老师看这篇就够了！》里演示的
//   「Word 词库 → 6 题型互动闯关网页」固化成**可 Remix 的自研游戏工程**。
//   UI 与内容风格参考成熟产品：不背单词（真实语境例句 + 极简美）、百词斩（视觉联想）、
//   词根单词（构词法 / 词根词缀优先）。老师/学生拿内置词书即可一键套模板，或换自己的词书复用。
//
// 设计约束（对齐 danmaku-templates.ts 同构模式）：
//   - 单文件自包含（index.html + src/main.js），零外部资源，导出/分享都能跑；
//   - 确定性：同 seed + 同动作序列 → 同结果（仿真/擂台可重放）；
//   - 教育游戏必备 design/knowledge.json + window.__yzGameTestHooks，
//     Remix 后可直接跑 game_project_ground_truth / game_project_verify；
//   - 手机自适应（原文强调「适配手机浏览」）。
//
// 玩法忠实原文 6 环节：认词卡 / 听音选词 / 看义选词 / 拼写挑战 / 例句填空 / 错题复习。
// 可自动验证的确定性核心是 1–5 关（统一四选一）；第 6 关「错题复习」是真人模式强化回合
// （回看前 5 关答错词的词根+联想+例句），不参与 won/lost，以保证 headless 仿真稳定可复现。

export interface VocabWord {
  /** 单词 */
  word: string;
  /** 音标 */
  phonetic: string;
  /** 词义（中文） */
  gloss: string;
  /** 词性 */
  pos: string;
  /** 例句（含单词，供例句填空挖空 + 反馈高亮，不背单词式真实语境） */
  example: string;
  /** 难度 1-3 */
  difficulty: number;
  /** 视觉锚点（百词斩式 emoji 联想） */
  emoji: string;
  /** 词根 / 构词拆解（词根单词式，优先展示） */
  root: string;
  /** 联想 / 助记（一句话钩子） */
  mnemonic: string;
}

export interface VocabLevel {
  key: 'recognize' | 'listen' | 'meaning' | 'spelling' | 'cloze' | 'review';
  label: string;
  hint: string;
  color: string;
}

export interface VocabQuestSpec {
  slug: string;
  title: string;
  description: string;
  /** 词库（Remix 时替换成 learning_word 行即可） */
  words: VocabWord[];
  /** 每关题数（确定性关卡 1-5 各出 PER_LEVEL 题） */
  perLevel: number;
  /** 正确率达到此比例算通关（won），否则 lost */
  passRatio: number;
}

/** 原文 6 个闯关环节（color 决定该关渐变主题，对标成熟 App 的关卡视觉） */
export const VOCAB_LEVELS: VocabLevel[] = [
  { key: 'recognize', label: '认词卡', hint: '看单词，选正确词义', color: '#5b8ff9' },
  { key: 'listen', label: '听音选词', hint: '点喇叭听读音，选正确词义', color: '#37d6b0' },
  { key: 'meaning', label: '看义选词', hint: '看中文词义，选正确单词', color: '#a78bfa' },
  { key: 'spelling', label: '拼写挑战', hint: '看词根提示，选拼写正确的单词', color: '#fbbf24' },
  { key: 'cloze', label: '例句填空', hint: '把单词放进真实语境里', color: '#fb7185' },
  { key: 'review', label: '错题复习', hint: '回看错词的词根与联想', color: '#38bdf8' },
];

/** 内置示例词库（P0 让关卡完整可跑；正式版 Remix 时替换为任意词书） */
const SAMPLE_WORDS: VocabWord[] = [
  { word: 'apple', phonetic: '/ˈæpl/', gloss: '苹果', pos: 'n.', example: 'I have an apple.', difficulty: 1, emoji: '🍎', root: '基础词（无词根）', mnemonic: 'a 一个 + pple，顶上带把儿像个🍎' },
  { word: 'banana', phonetic: '/bəˈnɑːnə/', gloss: '香蕉', pos: 'n.', example: 'She likes bananas.', difficulty: 1, emoji: '🍌', root: '源自西非语，16 世纪入英语', mnemonic: 'ba-na-na 三段，像在一段段剥香蕉🍌' },
  { word: 'school', phonetic: '/skuːl/', gloss: '学校', pos: 'n.', example: 'We go to school every day.', difficulty: 1, emoji: '🏫', root: 'schol-（希腊 schole：闲暇→学习）', mnemonic: '闲暇时间去处=学校🏫' },
  { word: 'library', phonetic: '/ˈlaɪbrəri/', gloss: '图书馆', pos: 'n.', example: 'We read in the library.', difficulty: 2, emoji: '📚', root: 'libr-（拉丁 liber：书）+ -ary（场所）', mnemonic: '放书(lib)的地方📚' },
  { word: 'homework', phonetic: '/ˈhəʊmwɜːk/', gloss: '家庭作业', pos: 'n.', example: 'Finish your homework.', difficulty: 1, emoji: '🏠', root: 'home（家）+ work（活）合成词', mnemonic: '带回家干的活🏠' },
  { word: 'tomorrow', phonetic: '/təˈmɒrəʊ/', gloss: '明天', pos: 'adv.', example: 'See you tomorrow.', difficulty: 2, emoji: '🌅', root: 'to（到）+ morrow（=morrow 早晨）', mnemonic: '到下一个早晨🌅就是明天' },
  { word: 'ability', phonetic: '/əˈbɪləti/', gloss: '能力；才能', pos: 'n.', example: 'She has the ability to solve problems.', difficulty: 3, emoji: '💪', root: 'able（能）+ -ity（名词后缀）', mnemonic: '能(able)的东西=能力💪' },
  { word: 'absorb', phonetic: '/əbˈzɔːb/', gloss: '吸收；理解', pos: 'v.', example: 'Plants absorb water through roots.', difficulty: 3, emoji: '🧽', root: 'ab-（离开）+ sorb（吸，sorbere）', mnemonic: '把外面(sorb)吸进来(absorb)🧽' },
  { word: 'achieve', phonetic: '/əˈtʃiːv/', gloss: '达到；实现', pos: 'v.', example: 'You can achieve your goal.', difficulty: 3, emoji: '🏆', root: 'a-(朝) + chieve(=chief 头/尽头)', mnemonic: '做到头(尽头)=达成🏆' },
  { word: 'brave', phonetic: '/breɪv/', gloss: '勇敢的', pos: 'adj.', example: 'The brave firefighter ran in.', difficulty: 2, emoji: '🦁', root: '源自意大利语 bravo（好样的）', mnemonic: '一声 bravo 喝彩=勇敢🦁' },
  { word: 'deliver', phonetic: '/dɪˈlɪvə/', gloss: '递送；交付', pos: 'v.', example: 'We deliver packages to your door.', difficulty: 2, emoji: '📦', root: 'de-(离开) + liver(=liber 自由)', mnemonic: '让东西离手变自由=递出去📦' },
  { word: 'predict', phonetic: '/prɪˈdɪkt/', gloss: '预言；预测', pos: 'v.', example: 'Scientists predict the weather.', difficulty: 3, emoji: '🔮', root: 'pre-(提前) + dict(说)', mnemonic: '提前(dict)说出来=预言🔮' },
];

/** 默认模板规格 */
export const VOCAB_QUEST_DEFAULT: VocabQuestSpec = {
  slug: 'vocab-quest',
  title: '单词闯关 · 背单词大冒险',
  description: '把英语词库做成 6 关互动闯关：认词卡 / 听音选词 / 看义选词 / 拼写挑战 / 例句填空 / 错题复习。连击加分、词根拆解、真实例句语境、视觉联想，答错也长记性，手机即点即玩。',
  words: SAMPLE_WORDS,
  perLevel: 5,
  passRatio: 0.6,
};

export interface VocabQuestFile {
  path: string;
  content: string;
}

/** 生成单词闯关工程的完整文件集（index.html / src/main.js / design/knowledge.json / design/brief.md / README.md） */
export function buildVocabQuestFiles(spec: VocabQuestSpec, opts: { title?: string } = {}): VocabQuestFile[] {
  const title = opts.title || spec.title;
  return [
    { path: 'index.html', content: quizHtml(title) },
    { path: 'src/main.js', content: quizMainJs(spec, title) },
    { path: 'design/knowledge.json', content: knowledgeJson() },
    { path: 'design/brief.md', content: briefMd(spec, title) },
    { path: 'README.md', content: readmeMd(spec, title) },
  ];
}

function quizHtml(title: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <meta name="theme-color" content="#0f1420" />
  <title>${title}</title>
  <link rel="icon" href="data:," />
  <style>
    * { -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; height: 100%; background: #0f1420; color: #eef2f8;
      font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; -webkit-text-size-adjust: 100%; }
    #app { max-width: 460px; margin: 0 auto; min-height: 100%; display: flex; flex-direction: column;
      padding: 22px 20px calc(22px + env(safe-area-inset-bottom)); box-sizing: border-box; }
    /* 顶栏 */
    .bar { display: flex; align-items: center; justify-content: space-between; font-size: 14px; color: #93a4c0; }
    .bar .sc { font-size: 15px; } .bar .sc b { color: #ffd166; font-size: 18px; margin: 0 2px; }
    .streak { color: #ff8a3d; font-weight: 800; }
    /* 分段进度（百词斩式关卡圆点） */
    .dots { display: flex; gap: 6px; margin: 12px 0 18px; }
    .dots i { flex: 1; height: 6px; border-radius: 3px; background: #1d2740; transition: .2s; }
    .dots i.on { background: var(--ac, #37d6b0); } .dots i.cur { background: var(--ac, #37d6b0); opacity: .45; }
    .xpbar { height: 8px; background: #1d2740; border-radius: 999px; margin: 10px 0 16px; overflow: hidden; }
    .xpbar > i { display: block; height: 100%; width: 0; border-radius: 999px;
      background: linear-gradient(90deg, #ffd166, #37d6b0); transition: width .3s; }
    .mascot { display: flex; align-items: center; gap: 8px; justify-content: center; margin-top: 16px;
      font-size: 14px; color: #93a4c0; } .mascot span { font-size: 14px; }
    /* 关卡角标 + 卡片 */
    .lvb { display: inline-flex; align-self: flex-start; align-items: center; gap: 6px; font-size: 12px;
      color: #0f1420; background: var(--ac, #37d6b0); border-radius: 999px; padding: 4px 12px; font-weight: 800; }
    .card { margin-top: 14px; background: linear-gradient(160deg, #18223c, #121a30);
      border: 1px solid #26324f; border-radius: 22px; padding: 22px 20px; text-align: center;
      box-shadow: 0 14px 40px rgba(0,0,0,.35); }
    .word { font-size: 42px; font-weight: 900; letter-spacing: .5px; line-height: 1.1; }
    .pho { font-size: 15px; color: #8aa0c4; margin-top: 6px; }
    .emo { font-size: 58px; line-height: 1; margin-bottom: 8px; filter: drop-shadow(0 6px 14px rgba(0,0,0,.4)); }
    .big-prompt { font-size: 24px; font-weight: 800; line-height: 1.4; }
    .hintline { margin-top: 12px; font-size: 13px; color: #9fb0c8; line-height: 1.6; }
    .root-chip { display: inline-block; margin-top: 10px; font-size: 13px; color: #37d6b0;
      background: #123027; border: 1px dashed #2b6b57; border-radius: 10px; padding: 6px 12px; }
    .peek { margin-top: 14px; font-size: 14px; color: #cdd9ee; background: #1a2440; border: 1px solid #2c3a5e;
      border-radius: 12px; padding: 9px 16px; cursor: pointer; }
    .speakbtn { margin-top: 6px; font-size: 22px; background: #16203a; color: #37d6b0;
      border: 1px solid #26406a; border-radius: 999px; width: 66px; height: 66px; cursor: pointer; }
    /* 选项 */
    .opts { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; }
    .opt { position: relative; font-size: 18px; text-align: center; background: #16203a; color: #eef2f8;
      border: 1px solid #2a3a5e; border-radius: 16px; padding: 16px; cursor: pointer; transition: transform .08s, background .15s, border-color .15s; }
    .opt:active { transform: scale(.985); }
    .opt.right { background: #12483a; border-color: #37d6b0; animation: pop .28s; }
    .opt.wrong { background: #4a1f28; border-color: #ff6b81; animation: shake .32s; }
    .opt[disabled] { cursor: default; }
    @keyframes pop { 0%{transform:scale(1)} 40%{transform:scale(1.04)} 100%{transform:scale(1)} }
    @keyframes shake { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-8px)} 60%{transform:translateX(8px)} }
    @keyframes rise { from{opacity:1; transform:translate(-50%,0)} to{opacity:0; transform:translate(-50%,-46px)} }
    .fly { position: fixed; left: 50%; top: 40%; transform: translateX(-50%); font-weight: 900; color: #ffd166;
      font-size: 22px; pointer-events: none; animation: rise .8s forwards; text-shadow: 0 4px 12px rgba(0,0,0,.5); }
    /* 反馈解说卡（不背单词式：真实例句 + 词根 + 联想） */
    .fb { margin-top: 4px; }
    .fb .tag { font-size: 22px; font-weight: 900; }
    .fb .ok { color: #37d6b0; } .fb .no { color: #ff6b81; }
    .fb .ex { margin-top: 12px; text-align: left; font-size: 16px; line-height: 1.7; background:#121a30;
      border:1px solid #26324f; border-radius: 14px; padding: 14px 16px; }
    .fb .ex b { color: #ffd166; }
    .fb .mini { text-align: left; margin-top: 10px; font-size: 13px; color: #9fb0c8; line-height: 1.7; }
    .fb .mini span { color: #37d6b0; }
    .btn { margin-top: 18px; font-size: 18px; background: linear-gradient(90deg,#37d6b0,#5b8ff9); color: #06121a;
      border: none; border-radius: 16px; padding: 16px; cursor: pointer; font-weight: 900; }
    .btn.ghost { background: transparent; color: #9fb0c8; border: 1px solid #2c3a5e; font-weight: 700; }
    .center { text-align: center; }
    .spacer { flex: 1; }
    /* 开始 / 结算 */
    .logo { font-size: 46px; margin: 18vh 0 6px; }
    .h1 { font-size: 28px; font-weight: 900; } .lead { color: #93a4c0; margin-top: 10px; font-size: 15px; line-height: 1.7; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin: 18px 0; }
    .chips span { font-size: 13px; color: #cdd9ee; background: #18223c; border: 1px solid #28375a; border-radius: 999px; padding: 6px 12px; }
    .stars { font-size: 30px; letter-spacing: 6px; margin: 8px 0; }
    .stat { display: flex; justify-content: space-around; margin: 14px 0 4px; }
    .stat div { text-align: center; } .stat b { font-size: 24px; color: #ffd166; display:block; } .stat small { color:#93a4c0; font-size: 12px; }
    .wlist { text-align: left; margin-top: 14px; font-size: 14px; color: #cdd9ee; line-height: 1.9; }
    /* 关卡树地图（多邻国式路径） */
    .map { display: flex; flex-direction: column; gap: 18px; margin: 24px 0 8px; align-items: center; }
    .map .node { display: flex; flex-direction: column; align-items: center; gap: 6px; width: 64px; }
    .map .bubble { width: 58px; height: 58px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      font-size: 26px; background: #1d2740; border: 3px solid #2a3a5e; color: #4a5a7a; }
    .map .node.done .bubble { background: #12483a; border-color: #37d6b0; color: #fff; }
    .map .node.cur .bubble { background: var(--ac, #37d6b0); border-color: #fff; color: #06121a; animation: pulse 1.4s infinite; }
    .map .node .cap { font-size: 12px; color: #93a4c0; } .map .node.cur .cap { color: #eef2f8; }
    @keyframes pulse { 0%,100%{transform:scale(1)} 50%{transform:scale(1.08)} }
    /* 连胜 streak */
    .streakbadge { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; color: #ff8a3d;
      background: #2a1c16; border: 1px solid #5a3a22; border-radius: 999px; padding: 8px 16px; font-weight: 800; }
    .metarow { display: flex; gap: 10px; justify-content: center; align-items: center; margin: 14px 0 4px; flex-wrap: wrap; }
    .bestline { font-size: 13px; color: #93a4c0; } .bestline b { color: #ffd166; }
    /* 单元地图（多邻国式分组路径） */
    .units { display: flex; flex-direction: column; gap: 14px; margin: 18px 0 6px; }
    .units .unit { background: #121a30; border: 1px solid #26324f; border-radius: 16px; padding: 12px 14px; }
    .units .uname { font-size: 13px; color: #9fb0c8; font-weight: 800; margin-bottom: 8px; }
    .units .unodes { display: flex; gap: 6px; align-items: flex-start; }
    .units .upair { display: flex; flex-direction: column; align-items: center; }
    .units .ub { width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      font-size: 20px; background: #1d2740; border: 2px solid #2a3a5e; color: #cdd9ee; }
    .units .ul { font-size: 11px; color: #93a4c0; text-align: center; margin-top: 4px; max-width: 48px; }
    .units .arrow { color: #2a3a5e; font-size: 18px; align-self: center; }
    /* 过场 */
    .inter { text-align: center; } .inter .big { font-size: 56px; margin: 22vh 0 6px; }
    .hide { display: none; }
  </style>
</head>
<body>
  <div id="app"></div>
  <script src="./src/main.js"></script>
</body>
</html>
`;
}

function knowledgeJson(): string {
  const doc = {
    version: 1,
    goal: '玩家通过反复闯关，应提升「据词形/词义/词根/语境正确匹配单词」的判断准确率',
    rules: [
      {
        id: 'K1',
        kind: 'skill',
        statement: '每个单词只对应一个正确词义/词形，正确作答依据是单词与释义、拼写、词根、语境的准确匹配。',
        misconception: '凭单词长短、位置或熟悉度瞎选，而不真正核对词义、词根与拼写是否匹配。',
        source: '内置英语词库（word/gloss/pos/root/example 对应关系）',
        boundary: 'simplified',
        boundaryNote: '本游戏把词义匹配简化为四选一，词根为教学性拆解；未覆盖一词多义、时态变形与真实听力语音差异。',
        mechanic: '答对 +2 分并计入正确数；答错不得分且写入错题本。全部确定性关卡答完后，正确率达到门槛才判 won，否则判 lost——误区策略（恒选干扰项）正确率为 0，必然 lost。',
        verification: 'window.__yzGameTestHooks 在同一固定 seed 上分别跑 informed（恒选正确项）与 misconception（恒选错误项）：前者 won、后者 lost 且得分显著更高，即证明规则决定胜负。',
        dependsOn: [],
      },
    ],
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

function briefMd(spec: VocabQuestSpec, title: string): string {
  const levels = VOCAB_LEVELS.map((l, i) => '- 第 ' + (i + 1) + ' 关 · ' + l.label + '：' + l.hint).join('\n');
  return `# 设计简报：${title}

- 画幅：竖屏 · 手机自适应 · 每关独立配色
- 题型：6 个闯关环节，前 5 关为确定性核心（每关 ${spec.perLevel} 题，四选一）
- 计分：答对 +2；连击（combo）有视觉反馈；答错不得分并进入「错题本」；核心关答完后正确率 ≥ ${Math.round(spec.passRatio * 100)}% 通关

## 内容差异化（对标成熟产品）
- **不背单词**：每题反馈给真实例句（单词高亮）+ 发音，学的是语境不是孤立词表。
- **词根优先**：每题可「看词根」，反馈常驻显示构词拆解（root），拼写关直接给词根提示。
- **百词斩**：每词配 emoji 视觉锚点 + 一句话联想（mnemonic），答错也长记性。

## 一句话玩法
学生逐关作答，凭单词与词义/拼写/词根/语境的匹配选对答案；答对加分、答错进错题本并在解说卡里看例句+词根+联想，6 关打完按正确率判通关与否，错题第 6 关自动回看。

## 六个闯关环节
${levels}

> 本模板源自公众号「书呆不呆」背单词闯关教程，在言智里固化成可 Remix、可自动验收的游戏工程。
> 老师上传自己的 Word 词书（转成 learning_word 行）后替换 WORDS 即可复用。
`;
}

function readmeMd(spec: VocabQuestSpec, title: string): string {
  return `# ${title}

言智游戏工作室 · 单词闯关模板（源自公众号「书呆不呆」背单词闯关教程，内容风格参考不背单词 / 百词斩 / 词根单词）。

## 玩法
- 6 个闯关环节：${VOCAB_LEVELS.map((l) => l.label).join(' / ')}
- 每关 ${spec.perLevel} 题、答对 +2 分、连击特效、错题自动收集，核心关答完按正确率判胜负
- 手机自适应、Web Speech 发音、Web Audio 音效、词根拆解 + 联想 + 真实例句反馈

## 换词书（Remix 后核心改造）
\`src/main.js\` 顶部的 \`var WORDS = [...]\` 就是词库，字段为
\`{ word, phonetic, gloss, pos, example, difficulty, emoji, root, mnemonic }\`。

- 用言智内置词书 / 老师上传 Word 解析出的 \`learning_word\` 行替换即可生成全新闯关；
  \`root\`/\`mnemonic\`/\`emoji\` 缺失时填 \`''\`，游戏会自动隐藏对应提示区。
- \`perLevel\` / \`passRatio\` 是难度与通关门槛旋钮（见 \`buildVocabQuestFiles\` 的 spec）。

## 教育验收
\`design/knowledge.json\` + \`window.__yzGameTestHooks\` 让本工程可被 \`game_project_ground_truth\` /
\`game_project_verify\` 直接验证（informed 恒胜、misconception 恒负、同 seed 可复现）；未过六道验收不冒充完成。

## 导出后单独运行
导出 ZIP 双击 index.html 即玩（纯前端、零外部依赖）。发布成分享链接走言智 publish-queue + Pages。
`;
}

// ===== 生成到工程里的游戏源码 =====
// 注意：内层游戏代码刻意不使用模板字符串反引号与 ${}，以保证外层 TS 模板字面量安全；
// 字符串一律用 + 拼接，正则用无 ${ 的写法。
function quizMainJs(spec: VocabQuestSpec, title: string): string {
  const wordsJson = JSON.stringify(spec.words);
  const levelsJson = JSON.stringify(VOCAB_LEVELS.map((l) => ({ key: l.key, label: l.label, hint: l.hint, color: l.color })));
  return `// ${title} — 单词闯关（言智游戏工作室模板）
'use strict';

// ===== 可改数据 =====
var WORDS = ${wordsJson};
var LEVELS = ${levelsJson};
var PER_LEVEL = ${spec.perLevel};
var PASS_RATIO = ${spec.passRatio};
var POINTS = 2;

// ===== 表现层存档（localStorage，跨天连胜 / 最佳战绩；缺失环境自动降级）=====
var STORE_KEY = ${JSON.stringify('vq:' + spec.slug + ':' + spec.words.length)};
var _prevLevel = 0;

// 确定性随机：同 seed + 同动作序列 → 同结果（仿真/擂台可重放）
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===== 题目构造 =====
function pickN(rng, arr, n) {
  var pool = arr.slice();
  var out = [];
  for (var i = 0; i < n && pool.length; i++) {
    var idx = Math.floor(rng() * pool.length);
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return out;
}

// 造错误拼写（仅干扰项，确定性）：换相邻字符 / 末尾加 z / 去首字母
function mangle(word) {
  if (word.length >= 3) {
    var i = Math.floor(word.length / 2);
    return word.slice(0, i - 1) + word[i] + word[i - 1] + word.slice(i + 1);
  }
  return word + 's';
}

// 每个选项附视觉锚点（百词斩式：词义类选项带 emoji 帮助联想）
function glossopt(w) { return w.gloss + '  ' + (w.emoji || ''); }

function shuffleOpts(rng, q) {
  var indices = [0, 1, 2, 3];
  for (var i = indices.length - 1; i > 0; i--) {
    var j = Math.floor(rng() * (i + 1));
    var tmp = indices[i]; indices[i] = indices[j]; indices[j] = tmp;
  }
  q.options = indices.map(function (k) { return q.options[k]; });
  q.correct = indices.indexOf(0);
  return q;
}

function buildQuestion(rng, type, w, bank) {
  var q = { type: type, word: w.word, phonetic: w.phonetic, gloss: w.gloss, pos: w.pos,
    example: w.example, emoji: w.emoji, root: w.root, mnemonic: w.mnemonic, speak: null, prompt: '' };
  var others = pickN(rng, bank.filter(function (x) { return x.word !== w.word; }), 3);
  if (type === 'recognize' || type === 'listen' || type === 'cloze') {
    // 给单词/读音/例句，选词义
    q.options = [glossopt(w)].concat(others.map(glossopt));
    q.correct = 0;
    if (type === 'cloze') { q.prompt = w.example.replace(new RegExp(w.word, 'i'), '______'); }
    else if (type === 'listen') { q.prompt = ''; }
    else { q.prompt = w.word; }
    if (type !== 'cloze') q.speak = w.word;
  } else if (type === 'meaning') {
    // 给词义，选单词
    q.prompt = w.gloss;
    q.options = [w.word].concat(others.map(function (x) { return x.word; }));
    q.correct = 0;
    q.speak = w.word;
  } else {
    // spelling：给词义 + 词根提示，选正确拼写
    q.prompt = w.gloss;
    q.options = [w.word, mangle(w.word), w.word + 'z', w.word.slice(1)];
    q.correct = 0;
    q.speak = w.word;
  }
  return shuffleOpts(rng, q);
}

function buildQuestions(seed) {
  var rng = mulberry32(seed >>> 0);
  var qs = [];
  for (var li = 0; li < LEVELS.length; li++) {
    if (LEVELS[li].key === 'review') continue; // 第 6 关为真人强化回合，确定性核心不含它
    var type = LEVELS[li].key;
    var color = LEVELS[li].color;
    var targets = pickN(rng, WORDS, Math.min(PER_LEVEL, WORDS.length));
    for (var qi = 0; qi < targets.length; qi++) {
      var q = buildQuestion(rng, type, targets[qi], WORDS);
      q.level = li + 1;
      q.levelLabel = LEVELS[li].label;
      q.color = color;
      qs.push(q);
    }
  }
  return qs;
}

// ===== 确定性纯模型（人类 UI 与测试钩子共用）=====
var model = { phase: 'intro', seed: 42, questions: [], qi: 0, score: 0, correct: 0,
  answered: 0, combo: 0, maxCombo: 0, wrongWords: [], done: false, result: null, total: 0,
  hearts: 5, heartsMax: 5 }; // hearts 仅表现层（多邻国式生命），不写进 getState，保确定性

function current() { return model.qi < model.questions.length ? model.questions[model.qi] : null; }

function reset(seed) {
  model.seed = (seed === undefined ? 42 : seed) >>> 0;
  model.questions = buildQuestions(model.seed);
  model.qi = 0; model.score = 0; model.correct = 0; model.answered = 0;
  model.combo = 0; model.maxCombo = 0; model.wrongWords = [];
  model.hearts = model.heartsMax;
  model.done = false; model.result = null; model.total = model.questions.length;
  if (typeof render === 'function') render();
  return true;
}

function step(action) {
  if (model.done) return false;
  var q = current();
  if (!q) return false;
  var idx = Math.max(0, Math.min(q.options.length - 1, Number(action) | 0));
  var ok = idx === q.correct;
  model.answered++;
  if (ok) {
    model.score += POINTS; model.correct++;
    model.combo++; if (model.combo > model.maxCombo) model.maxCombo = model.combo;
  } else {
    model.combo = 0;
    if (model.wrongWords.indexOf(q) < 0) model.wrongWords.push(q);
  }
  model.qi++;
  if (model.qi >= model.total) {
    model.done = true;
    model.result = (model.correct / model.total) >= PASS_RATIO ? 'won' : 'lost';
  }
  return true;
}

function getState() {
  if (!model.done) return { score: model.score, status: 'playing' };
  return { score: model.score, status: model.result };
}

function nextAction(opt) {
  var q = current();
  if (!q) return 0;
  var strategy = opt && opt.strategy;
  if (strategy === 'informed') return q.correct;
  return (q.correct + 1) % q.options.length; // misconception：恒选一个错误项
}

function actionTags(action) {
  var q = current();
  if (!q) return [];
  var ok = (Number(action) | 0) === q.correct;
  return [ok ? 'K1:follow' : 'K1:violate'];
}

function replay(seed, actions) {
  reset(seed);
  for (var i = 0; i < actions.length; i++) { step(actions[i]); if (model.done) break; }
  return getState();
}

window.__yzGameTestHooks = {
  reset: function (seed) { return reset(seed); },
  step: function (action) { return step(action); },
  getState: function () { return getState(); },
  nextAction: function (opt) { return nextAction(opt); },
  actionTags: function (action) { return actionTags(action); },
  replay: function (seed, actions) { return replay(seed, actions); }
};

// ===== 人类玩法渲染（DOM，手机自适应）=====
var app = typeof document !== 'undefined' ? document.getElementById('app') : null;

function speak(word) {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(word);
      u.lang = 'en-US'; u.rate = 0.9;
      window.speechSynthesis.speak(u);
    }
  } catch (e) { /* 无语音环境静默降级 */ }
}

// Web Audio 音效（零外部文件）
var AC;
function tone(freq, dur, type, delay) {
  try {
    if (typeof window === 'undefined') return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    AC = AC || new Ctx();
    var t0 = AC.currentTime + (delay || 0);
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    o.connect(g); g.connect(AC.destination);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.start(t0); o.stop(t0 + dur + 0.02);
  } catch (e) { /* 忽略 */ }
}
function sfxRight() { tone(660, 0.10, 'sine', 0); tone(990, 0.16, 'sine', 0.09); }
function sfxWrong() { tone(180, 0.22, 'triangle', 0); }

// ===== 存档 / 连胜 helpers（仅人类 UI 调用，绝不进 step/getState，保确定性）=====
function storeGet() {
  try { if (typeof localStorage === 'undefined') return null; var s = localStorage.getItem(STORE_KEY); return s ? JSON.parse(s) : null; }
  catch (e) { return null; }
}
function storeSet(m) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_KEY, JSON.stringify(m)); } catch (e) {}
}
function todayStr() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function dateOf(s) { if (!s) return 0; var p = String(s).split('-'); return p.length === 3 ? Date.UTC(+p[0], +p[1] - 1, +p[2]) : 0; }
function metaNow() {
  var m = storeGet();
  if (!m || typeof m !== 'object') m = {};
  if (typeof m.streak !== 'number') m.streak = 0;
  if (typeof m.best !== 'number') m.best = 0;
  if (typeof m.plays !== 'number') m.plays = 0;
  if (typeof m.lastDay !== 'string') m.lastDay = '';
  return m;
}
// 完成一局即记一次「今日打卡」：若昨天打过则连胜 +1，断档重置为 1，同日重复不叠加
function markPractice(score) {
  var m = metaNow(); var t = todayStr();
  if (m.lastDay !== t) {
    var gap = m.lastDay ? Math.round((dateOf(t) - dateOf(m.lastDay)) / 86400000) : 999;
    m.streak = gap === 1 ? m.streak + 1 : 1;
    m.lastDay = t;
  } else if (m.streak === 0) { m.streak = 1; }
  if (score > m.best) m.best = score;
  m.plays += 1;
  storeSet(m);
  return m;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function exampleHtml(q) {
  if (!q.example) return '';
  // 单词高亮（不背单词式真实语境）
  try {
    return q.example.replace(new RegExp('\\\\b' + q.word + '\\\\b', 'ig'), '<b>$&</b>');
  } catch (e) { return esc(q.example); }
}

function rootBlock(q) {
  var parts = '';
  if (q.root && q.root.indexOf('无词根') < 0) parts += '<div class="root-chip">🧩 词根：' + esc(q.root) + '</div>';
  if (q.mnemonic) parts += '<div class="hintline">💡 ' + esc(q.mnemonic) + '</div>';
  return parts;
}

function render() {
  if (!app) return;
  if (model.phase === 'intro') return renderIntro();
  if (model.done) return renderEnd();
  return renderQ();
}

function levelChips() {
  var s = '';
  for (var i = 0; i < LEVELS.length; i++) {
    s += '<span style="border-color:' + LEVELS[i].color + '55">' + (i + 1) + '·' + esc(LEVELS[i].label) + '</span>';
  }
  return s;
}

function mascotLine(q) {
  if (model.hearts <= 1) return '别慌，答错我陪你记词根～';
  if (model.combo >= 5) return '太强了！连击不断！';
  if (model.combo >= 3) return '手感来了，稳住！';
  if (q.type === 'listen') return '仔细听，看词根提示～';
  return '你可以的，加油！';
}

var UNIT_GROUPS = [
  { name: '第 1 单元 · 热身', keys: ['recognize', 'listen'] },
  { name: '第 2 单元 · 攻坚', keys: ['meaning', 'spelling'] },
  { name: '第 3 单元 · 巩固', keys: ['cloze', 'review'] },
];

function levelIcon(key) {
  return key === 'recognize' ? '👁' : key === 'listen' ? '👂' : key === 'meaning' ? '🧠'
    : key === 'spelling' ? '✍️' : key === 'cloze' ? '📝' : '🔁';
}

function unitMapHtml() {
  var html = '<div class="units">';
  for (var u = 0; u < UNIT_GROUPS.length; u++) {
    var g = UNIT_GROUPS[u];
    html += '<div class="unit"><div class="uname">' + esc(g.name) + '</div><div class="unodes">';
    for (var i = 0; i < LEVELS.length; i++) {
      if (g.keys.indexOf(LEVELS[i].key) < 0) continue;
      html += '<div class="upair"><div class="ub" style="border-color:' + LEVELS[i].color + '88">' + levelIcon(LEVELS[i].key) + '</div><div class="ul">' + esc(LEVELS[i].label) + '</div></div>';
    }
    html += '</div></div>';
  }
  html += '</div>';
  return html;
}

function renderIntro() {
  model.phase = 'intro';
  var m = metaNow();
  var streakHtml = m.streak > 0 ? '<div class="streakbadge">🔥 连胜 ' + m.streak + ' 天</div>' : '';
  var bestHtml = m.plays > 0 ? '<div class="bestline">最佳 <b>' + m.best + '</b> XP · 已玩 ' + m.plays + ' 局</div>' : '';
  var metaRow = (streakHtml || bestHtml) ? '<div class="metarow">' + streakHtml + bestHtml + '</div>' : '';
  var btnText = m.plays > 0 ? '继续挑战' : '开始闯关';
  app.innerHTML =
    '<div class="center"><div class="logo">🚀</div>' +
    '<div class="h1">单词闯关</div>' +
    metaRow +
    '<div class="lead">6 关互动练习 · 词根拆解 + 真实例句 + 视觉联想<br>答错也长记性，连击有特效</div></div>' +
    unitMapHtml() +
    '<div class="spacer"></div>' +
    '<button class="btn" id="start">' + btnText + '</button>';
  var b = document.getElementById('start');
  if (b) b.onclick = function () { _prevLevel = 0; reset((Math.random() * 1e9) >>> 0); model.phase = 'q'; render(); };
}

function renderQ() {
  model.phase = 'q';
  var q = current();
  if (!q) { model.done = true; model.result = (model.correct / model.total) >= PASS_RATIO ? 'won' : 'lost'; return renderEnd(); }
  if (_prevLevel && q.level > _prevLevel) { fly('🎉 第 ' + q.level + ' 关 · ' + q.levelLabel); tone(880, 0.12, 'sine', 0); }
  _prevLevel = q.level;
  var dots = '';
  for (var d = 0; d < model.total; d++) {
    dots += '<i class="' + (d < model.answered ? 'on' : (d === model.answered ? 'cur' : '')) + '"></i>';
  }
  var ac = ' style="--ac:' + q.color + '"';
  var heartsHtml = '';
  for (var h = 0; h < model.heartsMax; h++) heartsHtml += h < model.hearts ? '❤️' : '🤍';
  var xpPct = model.total ? Math.round((model.answered / model.total) * 100) : 0;
  var topbar = '<div class="bar"><span>' + heartsHtml + '</span>' +
    '<span class="sc">XP <b>' + model.score + '</b>' + (model.combo >= 2 ? ' <span class="streak">🔥' + model.combo + '</span>' : '') + '</span></div>' +
    '<div class="xpbar"><i style="width:' + xpPct + '%"></i></div>';
  var promptCard;
  if (q.type === 'listen') {
    promptCard = '<div class="card"><div style="font-size:15px;color:#93a4c0">👂 听发音，选出词义</div>' +
      '<div style="margin:14px 0"><button class="speakbtn" id="speak">🔊</button></div>' +
      '<div class="hintline">点喇叭可重听</div>' + rootBlock(q) + '</div>';
  } else if (q.type === 'cloze') {
    promptCard = '<div class="card"><div class="big-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="hintline">例句填空 · 选出最合适的单词</div>' + rootBlock(q) + '</div>';
  } else if (q.type === 'meaning') {
    promptCard = '<div class="card"><div class="emo">' + esc(q.emoji || '📖') + '</div>' +
      '<div class="big-prompt">' + esc(q.prompt) + '</div><div class="hintline">选出对应英文</div>' + rootBlock(q) + '</div>';
  } else if (q.type === 'spelling') {
    promptCard = '<div class="card"><div class="big-prompt">' + esc(q.prompt) + '</div>' +
      '<div class="hintline">哪个拼写才对？</div>' + rootBlock(q) + '</div>';
  } else {
    promptCard = '<div class="card"><div class="word">' + esc(q.word) + '</div>' +
      '<div class="pho">' + esc(q.phonetic) + '  ' + esc(q.pos) + '</div>' +
      '<div style="margin-top:8px"><button class="speakbtn" id="speak" style="width:auto;height:auto;padding:8px 18px">🔊 读</button></div>' +
      '<div id="peekwrap"><button class="peek" id="peek">💡 看词根 / 联想</button><div id="peekbox" class="hide">' + rootBlock(q) + '</div></div></div>';
  }
  var opts = '';
  for (var i = 0; i < q.options.length; i++) {
    opts += '<button class="opt" data-i="' + i + '">' + esc(q.options[i]) + '</button>';
  }
  app.innerHTML =
    '<div' + ac + '>' + topbar +
    '<div class="dots">' + dots + '</div>' +
    '<span class="lvb">第 ' + q.level + ' 关 · ' + esc(q.levelLabel) + ' · ' + (model.answered + 1) + '/' + model.total + '</span>' +
    promptCard + '<div class="opts">' + opts + '</div>' +
    '<div class="mascot">🦉 <span>' + mascotLine(q) + '</span></div></div>';

  var sp = document.getElementById('speak');
  if (sp) sp.onclick = function () { speak(q.word); };
  if (q.type === 'listen') speak(q.word);
  var pk = document.getElementById('peek');
  if (pk) pk.onclick = function () {
    var bx = document.getElementById('peekbox');
    if (bx) { bx.className = bx.className.indexOf('hide') >= 0 ? 'hintline' : 'hide'; }
  };
  var btns = app.querySelectorAll('.opt');
  for (var b = 0; b < btns.length; b++) {
    (function (btn) {
      btn.onclick = function () {
        if (btn.hasAttribute('disabled')) return;
        var i = parseInt(btn.getAttribute('data-i'), 10);
        humanPick(i, btns, btn, q);
      };
    })(btns[b]);
  }
}

function humanPick(i, btns, btn, q) {
  for (var k = 0; k < btns.length; k++) btns[k].setAttribute('disabled', '1');
  var ok = i === q.correct;
  btn.classList.add(ok ? 'right' : 'wrong');
  if (!ok && btns[q.correct]) btns[q.correct].classList.add('right');
  step(i); // 推进确定性模型（informed/misconception 擂台走这里，与 hearts 无关）
  if (ok) {
    sfxRight();
    var cmt = model.combo >= 5 ? 'PERFECT! 🔥' : '+' + POINTS + ' XP';
    fly(cmt);
    if (model.combo >= 5) setTimeout(function () { tone(1320, 0.12, 'sine', 0); }, 60);
    setTimeout(function () { render(); }, 620);
  } else {
    if (model.hearts > 0) model.hearts--; // 表现层扣血，不影响胜负判定
    sfxWrong();
    renderFeedback(q); // 答错：给解说卡（例句高亮 + 词根 + 联想）
  }
}

function fly(text) {
  if (!app) return;
  var el = document.createElement('div');
  el.className = 'fly';
  el.innerHTML = esc(text);
  app.appendChild(el);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 800);
}

function renderFeedback(q) {
  var ac = ' style="--ac:' + q.color + '"';
  var head = '<div class="fb"><div class="tag no">❌ 正确答案：' + esc(q.options[q.correct]) + '</div></div>';
  var heartsHtml = '';
  for (var h = 0; h < model.heartsMax; h++) heartsHtml += h < model.hearts ? '❤️' : '🤍';
  app.innerHTML = '<div' + ac + '><div class="bar"><span>' + heartsHtml + '</span>' +
    '<span class="sc">XP <b>' + model.score + '</b></span></div>' +
    '<span class="lvb">💡 解析一下，加深印象</span>' +
    '<div class="card" style="text-align:left">' + head +
    '<div class="word" style="font-size:30px;text-align:center">' + esc(q.word) + ' ' + esc(q.emoji || '') + '</div>' +
    '<div class="pho" style="text-align:center">' + esc(q.phonetic) + '  ' + esc(q.pos) + '  ' + esc(q.gloss) + '</div>' +
    '<div class="ex">📖 ' + exampleHtml(q) + ' <button class="speakbtn" id="speak" style="width:auto;height:auto;padding:6px 14px;font-size:16px">🔊</button></div>' +
    '<div class="mini">' + (q.root ? '<span>🧩 词根：</span>' + esc(q.root) + '<br>' : '') +
    (q.mnemonic ? '<span>💡 联想：</span>' + esc(q.mnemonic) + '<br>' : '') + '</div></div>' +
    '<div class="spacer"></div><button class="btn" id="cont">继续</button></div>';
  var sp = document.getElementById('speak');
  if (sp) sp.onclick = function () { speak(q.word); };
  speak(q.word);
  document.getElementById('cont').onclick = function () { render(); };
}

function renderEnd() {
  model.phase = 'end';
  var m = markPractice(model.score);
  var won = model.result === 'won';
  var acc = model.total ? Math.round((model.correct / model.total) * 100) : 0;
  var stars = acc >= 90 ? '★★★' : acc >= 70 ? '★★☆' : acc >= 50 ? '★☆☆' : '☆☆☆';
  var streakNote = m.streak >= 2 ? '<div class="streakbadge" style="margin-top:10px">🔥 已连胜 ' + m.streak + ' 天，明天继续！</div>'
    : m.streak === 1 ? '<div class="bestline" style="margin-top:10px">🌱 连胜开始啦，明天记得回来～</div>' : '';
  var review = '';
  if (model.wrongWords.length) {
    var rows = model.wrongWords.map(function (w) {
      return '· ' + esc(w.word) + ' ' + esc(w.emoji || '') + ' ' + esc(w.gloss) +
        (w.root ? '  <span style="color:#37d6b0">「' + esc(w.root) + '」</span>' : '');
    }).join('<br>');
    review = '<div class="wlist">📌 第 6 关 · 错题复习<br>' + rows + '</div>';
  }
  app.innerHTML = '<div class="center">' +
    '<div class="logo">' + (won ? '🎉' : '💪') + '</div>' +
    '<div class="h1">' + (won ? '通关！' : '差一点点，再来！') + '</div>' +
    '<div class="stars">' + stars + '</div>' +
    '<div class="stat"><div><b>' + model.score + '</b><small>总分</small></div>' +
    '<div><b>' + acc + '%</b><small>正确率</small></div>' +
    '<div><b>🔥' + model.maxCombo + '</b><small>最高连击</small></div>' +
    '<div><b>' + m.streak + '</b><small>连胜天</small></div></div>' +
    streakNote + review + '</div>' +
    '<div class="spacer"></div>' +
    '<button class="btn" id="again">再来一局</button>' +
    '<button class="btn ghost" id="share">分享给同学</button>';
  document.getElementById('again').onclick = function () { _prevLevel = 0; reset((Math.random() * 1e9) >>> 0); render(); };
  var sh = document.getElementById('share');
  if (sh) sh.onclick = function () {
    var txt = '我在「' + document.title + '」闯单词关：拿了 ' + model.score + ' XP、正确率 ' + acc + '%、最高连击 ' + model.maxCombo + '，已连胜 ' + m.streak + ' 天！来跟我一起 PK～';
    if (navigator.share) { navigator.share({ title: document.title, text: txt }).catch(function () {}); }
    else {
      try { if (navigator.clipboard) navigator.clipboard.writeText(txt); } catch (e) {}
      alert('成绩已复制，发班级群 / 家长群拉同学一起闯关！ ' + txt);
    }
  };
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('resize', function () { if (model.phase === 'q') render(); });
}

// 初始化：加载确定性内核（供钩子），但人类从开始页进入
reset(42);
model.phase = 'intro';
if (typeof render === 'function') render();
`;
}
