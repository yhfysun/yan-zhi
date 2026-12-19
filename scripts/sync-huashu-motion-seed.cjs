// 从第三方 huashu-art-motion（花叔，MIT）生成「代码艺术动画」内置技能种子：
//   apps/server/src/skills/huashu-motion-skills.generated.ts
//
// 真相源 = `build/ai-motion/huashu-source/`（浅克隆上游，仅移植参考，不进发行包）。
// 为什么生成而不手抄：db.ts 的 skill 正文有 2000 字预算（超了静默截断，见 truncateSkillBody），
//   参考正文要落进 files_json 也要可复核；上游更新后重跑本脚本刷新，
//   `apps/server/test/huashu-motion-skills.test.ts` 会回读校验。
//
// 用法：node scripts/sync-huashu-motion-seed.cjs [--source <dir>]
//
// ★ 融入定位（2026-12-19 调研，见 AI动画-huashu-art-motion融入方案-2026-12-19.md §1.5）：
//   huashu 的价值是「53 种艺术风格的动画 know-how」，不是渲染引擎。
//   言智已有 `code_video_render`（本机 Chrome 驱动场景页 window.renderAt(t) → WebCodecs 编码 → ffmpeg 拼接），
//   与 huashu 的 `render.py`（Playwright-Chromium 驱动 window.renderFrame(t) → ffmpeg）**同机制、且更省**。
//   因此：只移植「风格配方 + 方法文档」为按需 file_read 的参考，渲染走现成 code_video_render；
//   上游 render.py/qa.py/deliver.py 的 Python 渲染农场**不作为默认路径**（详见随技能落盘的「言智落地」参考）。
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = process.argv.includes('--source')
  ? path.resolve(process.argv[process.argv.indexOf('--source') + 1])
  : path.join(ROOT, 'build', 'ai-motion', 'huashu-source');
const OUT = path.join(ROOT, 'apps', 'server', 'src', 'skills', 'huashu-motion-skills.generated.ts');

/** 正文预算：给 truncateSkillBody 的 2000 字留余量（连同末尾收口句一起注入不能被截断）。 */
const BODY_BUDGET = 1740;

const toLF = (s) => s.split('\r\n').join('\n');
function stripFrontmatter(md) {
  const m = toLF(md).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  return m ? toLF(md).slice(m[0].length) : toLF(md);
}
function readVersion(md) {
  // frontmatter 里 version 可能缩进在 metadata: 之下，放宽到任意缩进的首个 version 行
  const m = toLF(md).match(/^\s*version:\s*["']?([\w.\-]+)/m);
  return m ? m[1] : 'unknown';
}

/**
 * 注入正文（决策 + 言智适配，前置关键信息，≤预算）。
 * 这一份在每轮都进「可用 Skills」；命中触发词才注入。核心是把模型从
 * 「照搬 huashu 的 render.py」引导到「写 renderAt 页 + 调 code_video_render」。
 */
const BODY = `# 代码艺术动画（huashu-art-motion 移植）

让画面用代码动起来——**不是 AI 视频模型**，每个像素来自代码绘制。上游 huashu-art-motion（MIT）把 50+ 艺术风格写成 Canvas 场景。在言智里**只借它的风格知识，渲染走现成的 \`code_video_render\`，不要搬它的 render.py/qa.py 那套 Python 渲染农场**。

## 契约对齐（照这个做，别照抄上游语法）
- 上游场景：\`SCENES[id]=()=>({draw(ctx, 本段局部秒)})\`，依赖先载 \`lib/*.js\`（window.U / setStage）与 eras.js；全局 \`renderFrame(t)\` 由 render.py 驱动 Chromium。
- 言智场景页（\`code_video_render\` 契约）：每个场景一个文件，内容是**裸 JS**（宿主自动套 \`<canvas id="c">\` 与 \`<script>\`，并按 resolution 设好尺寸），只需暴露 \`window.renderAt(t)\`（t 从 0 起，是本场景局部秒）+ \`window.TOTAL\` + \`window.ready=true\`。
- **两条落地路线**：
  - A 原生（默认，推荐）：把风格配方卡当知识，直接写言智原生 \`renderAt(t)\` 场景（配色 / 笔法 / 母题动法照卡），填 project.json 调 \`code_video_render\` 出片。零新依赖。
  - B 引擎打包（要像素级忠实）：把上游 \`scripts/engine\`（scenes + lib）复制进工程，场景页用 \`<script>\` 载入所需 lib 与该 scene 文件，再 \`window.renderAt=(t)=>SCENES[id].draw(ctx,t)\`；同样走 project.json + \`code_video_render\`。
- project.json：\`{schemaVersion:1, name, resolution:"720p|1080p|1440p|4K", fps:1~120, scenes:[{id,file,durationSec,transition:"none|fade|cut"}], audio:[{file,gain}]}\`。

## 选风格（先读 \`references/风格配方-INDEX.md\`）
- 分两层：**材料层**（笔法/材质/光色，可盖任何题材：讲产品、讲数据、讲故事都行）；**时代标本**（梵高、水墨、敦煌、浮世绘、包豪斯、8-bit、蒸汽波…适合速通/穿越/致敬，迁到新题材要**重新构图**，别搬样片坐标与角色）。
- 质量星：★★★ 可直接用；★★ 认得出但有短板；★ 要重做——「短板」就是这次先要超越的点。
- **一帧先行**：先设计一张静帧定构图与配色，再让它动；运动热区比「图片切换」更重要。

## 转场
言智 transition 只有 \`none/fade/cut\`。要滑动 / 缩放 / 擦除等丰富转场，**写进场景自身的 \`renderAt(t)\`**（交叉淡化、位移进出），别指望扩 schema。

## Python 层（按需，非常驻）
默认不碰 Python。确需 huashu 的 \`qa.py\`/\`breakdown.py\`（只用 numpy/cv2/PIL，**言智按需装的 Python 里已带**）或 \`--alpha\` 透明 ProRes，再走可选运行时层，**绝不并进常驻依赖**（改戳会让全体 Python 用户重下）。

> 📁 完整流程/技法见随技能落盘参考（按需 file_read，别一次全读）：\`references/\` 下 \`解说语法.md\`（讲解类：旁白+字幕）、\`言智落地.md\`、\`SKILL.md\`、\`风格配方-INDEX.md\`、\`04-纯代码绘制.md\`。`;

/** 随技能落盘的「言智落地」桥接文档：可直接照抄的 renderAt 页模板 + project.json + 调用序列。 */
const BRIDGE = `# 言智落地桥接（huashu 风格 → code_video_render）

> 本文件是 huashu-art-motion 移植到言智的落地说明。上游引擎（render.py + Playwright-Chromium）与言智 \`code_video_render\`（本机 Chrome + WebCodecs + ffmpeg）是**同一类机制**：都是「JS 在浏览器里把画面画成时间的函数 → 逐帧采集 → 编码 → ffmpeg 拼接」。差别只在编码：上游把 PNG 帧喂 ffmpeg，言智在页内用 WebCodecs 直接编码（更快、无 PNG 落盘）。

## 0. 什么时候用哪条路
- 要「某画风的动态短片 / 名画穿越 / 解说动画段」→ 本技能，产出走 \`code_video_render\`。
- 要「实拍感、不可代码化的画面」→ 用 \`api_video_generate\`（大模型直出），不要用本技能。
- 小说推文 → \`novel_tuiwen\`。

## 1. 路线 A：原生 renderAt（默认）
**场景文件是裸 JS，不是整页 HTML** —— 渲染器 \`buildSceneHostHtml\` 自己套 \`<canvas id="c">\` 和 \`<script>\`，并在用前把 canvas 尺寸设成 resolution。你只暴露 \`window.renderAt(t)\`、\`window.TOTAL=本场景秒数\`、\`window.ready=true\`（t 从 0 到 TOTAL，是局部秒）。

最小模板（包豪斯一帧会动的示意，可直接改）：
\`\`\`js
const c = document.getElementById('c'), ctx = c.getContext('2d');
window.TOTAL = 3; window.ready = false;
window.renderAt = (t) => {
  ctx.fillStyle='#f4f1ea'; ctx.fillRect(0,0,c.width,c.height);
  const a = t/window.TOTAL;
  ctx.save(); ctx.translate(960,540); ctx.rotate(a*Math.PI/6);
  ctx.fillStyle='#d1121d'; ctx.fillRect(-360,-360,300,300);
  ctx.fillStyle='#1f4f9c'; ctx.beginPath(); ctx.arc(240,120,180,0,7); ctx.fill();
  ctx.fillStyle='#f3c40b'; ctx.fillRect(60,180,300,90);
  ctx.restore();
  ctx.fillStyle='#111'; ctx.fillRect(240 + a*900, 900, 600, 60);
};
window.ready = true;
\`\`\`
要点：**确定性**（禁止 Date.now / 无种子随机；随机一律用 \`rng(seed)\`）；尺寸跟随 \`c.width/c.height\`（宿主按 resolution 设好）；\`renderAt\` 必须是 t 的纯函数。把这段存成 \`s1.html\` 之类文件即可（内容是 JS，宿主负责包裹）。


project.json（3 场景、硬切 + 一段淡出，附一段音轨）：
\`\`\`json
{
  "schemaVersion": 1,
  "name": "bauhaus-motion",
  "resolution": "1080p",
  "fps": 30,
  "scenes": [
    { "id": "s1", "file": "s1.html", "durationSec": 3, "transition": "cut" },
    { "id": "s2", "file": "s2.html", "durationSec": 3, "transition": "fade" },
    { "id": "s3", "file": "s3.html", "durationSec": 2, "transition": "none" }
  ],
  "audio": [ { "file": "bgm.mp3", "gain": 0.8 } ]
}
\`\`\`
把 project.json 与各场景 HTML 写进工程目录，调：
\`code_video_render({ projectJson: <上面整段字符串>, projectDir: <场景目录>, name, outDir })\`
→ 服务端用本机 Chrome 逐场景调 renderAt(t) 出帧、WebCodecs 编码、ffmpeg concat demuxer 流复制拼接、混入 audio。

## 2. 路线 B：引擎打包（像素级忠实上游风格）
需要严格复刻上游某风格渲染器时：
1. 把上游 \`build/ai-motion/huashu-source/scripts/engine\` 的 \`lib/\` 与你要用的 \`scenes/<id>.js\` 复制进工程（**只复制用到的 lib，别整包塞进提示词或提交**）。
2. 场景 HTML 里按 \`engine.js\` 头部顺序载入 lib（util→kit→brush→motion→…→该 scene），拿到 \`SCENES['<id>']\`；
3. \`window.renderAt=(t)=>{ const s=SCENES['<id>']; const cv=document.getElementById('c'); s.draw(cv.getContext('2d'), t); }\`；
4. 其余同路线 A（project.json + code_video_render）。
注意：上游 35 种风格场景按 1920×1080 画过，竖屏/其它分辨率需按 STAGE 重排（见上游 SKILL.md「开阔档」）。

## 3. 交付前自检（替代上游 qa.py，无需 Python）
- 用 \`code_video_render\` 的落盘校验（validateCodeVideoProject 卡分辨率/fps/scenes/transition）。
- 抽帧自检：让场景在关键 t 各出一帧静图，横向排一排对镜头表看，「哪一镜像从别的片子拿来的」就按画风重做（上游 SKILL.md 同款做法）。
- 真需要逐帧动感/稳定度量或 OCR，再考虑 §「Python 层」的可选运行时；默认不需要。

## 4. 风格配方怎么用
\`references/风格配方-INDEX.md\` 给每种风格的：核心渲染器/手法、母题动作（画怎么活）、签名转场、质量星、当前短板。
\`references/04-纯代码绘制.md\` 讲「把一种画在现实里怎么做出来」翻译成渲染器（浮世绘套色错位、马赛克一次布局颜色流过、金箔横向拉丝噪声…）。
做新题材：先按 INDEX 选层（材料层可盖任何题材；时代标本迁移要重构图），再「一帧先行」。`;

if (!fs.existsSync(SOURCE)) {
  console.error(`找不到上游技能源：${SOURCE}`);
  console.error('先浅克隆：git clone --depth 1 https://github.com/alchaincyf/huashu-art-motion.git build/ai-motion/huashu-source');
  process.exit(1);
}

let sourceCommit = 'unknown';
let sourceVersion = 'unknown';
try {
  const gitDir = path.join(SOURCE, '.git');
  const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
  sourceCommit = head.startsWith('ref:')
    ? fs.readFileSync(path.join(gitDir, head.slice(4).trim()), 'utf8').trim()
    : head;
} catch { /* 离线副本无 .git 时只记 unknown */ }
const skillMdRaw = path.join(SOURCE, 'SKILL.md');
if (fs.existsSync(skillMdRaw)) sourceVersion = readVersion(fs.readFileSync(skillMdRaw, 'utf8'));

// 收集随技能落盘的参考（只嵌文档，不嵌 scenes/lib 代码——保持 DB 种子精简）。
const refSpecs = [
  { src: 'SKILL.md', rel: 'references/SKILL.md', stripFm: true },
  { src: 'references/风格配方/INDEX.md', rel: 'references/风格配方-INDEX.md' },
  { src: 'references/04-纯代码绘制.md', rel: 'references/04-纯代码绘制.md' },
];
const files = [];
const missingRefs = [];
for (const r of refSpecs) {
  const p = path.join(SOURCE, r.src);
  if (!fs.existsSync(p)) { missingRefs.push(r.src); continue; }
  let text = fs.readFileSync(p, 'utf8');
  if (r.stripFm) text = stripFrontmatter(text);
  files.push({ path: r.rel, content: toLF(text).trim() + '\n' });
}
// 桥接文档（本脚本手撰，不依赖上游）。
files.push({ path: 'references/言智落地.md', content: BRIDGE.trim() + '\n' });

// 言智版「解说语法」参考（把上游 references/09-视频动画语法.md 的九种解说语法，收敛成 code_video_render 的落地流程）。
const NARRATION = `# 解说动画语法（言智落地版）

> 目标：把「讲一个概念」变成**会讲**的动画——旁白 + 字幕 + 精确图形，而不只是摆几张会动的图。判断标准：一个没参与制作的人只看成片 + 听旁白，能不能学会。讲解类**必须出声、必须有字幕**，否则只是幻灯片。

## 什么时候用哪条产线
- 讲科学/数学/算法、要「一个对象形变成下一个」→ **3Blue1Brown 式**：函数曲线/几何体是 t 的纯函数，用 renderAt 画坐标轴→画曲线→让参数连续变形（如 a² 方块「融化」成 c² 斜方块）。
- 讲新闻/数据出处、要图形+剪贴 → **Vox 式**：红线连接、荧光笔高亮、剪报拼贴（用真实截图/图当素材，代码只画运镜与标注）。
- 跟着口播一步步画关系 → **白板式**：笔尖揭开线稿，逐笔生长（stroke reveal）。
- 讲产品/功能、大数字 → **发布会式**：光斑底 + 毛玻璃卡 + 数字滚动。
- 讲财务/趋势 → **财经图表式**：先画轴 → 再让数据流入 → 只高亮一件事。
- 强节奏吐槽/笑点 → **storytime**：反应特写 + 停顿；**动态文字**：主词砸进来（缩放/位移 easeOutBack）。
- 扁平科普 → **Kurzgesagt**：无描边色块 + 尺度穿行。
纯美术风格（梵高/水墨…）见 \`风格配方-INDEX.md\`；要「讲明白」优先本文件的语法。

## 讲解片的标准流程（每步用言智工具，别搬 render.py）
1. **镜头表**（先写，落到 02-work）：每行 = 时间段｜画面里的物｜它在做什么（动词）｜镜头（停/缓推/拉远/横移/快推/砸入/切）｜屏上字（≤8 字，与旁白同句）｜用哪条语法。开头 3 秒是一个具体的小场景或问题钩子，不是标题。
2. **旁白文稿**：口语化、每镜 2–6 秒一句话说清一件事；**屏上字 = 旁白当前强调的那句的关键词**，别整段糊屏。
3. **逐镜写 renderAt 场景页**（裸 JS，见 \`言智落地.md\`）：确定性、文字用大字号高对比、图元随 t 变形。一镜一个场景文件，transition 用 fade/cut。
4. **旁白 + 字幕 + 合成**（让画面「讲」出来，关键）：
   - \`api_tts_speak\` 逐镜生成旁白 wav（同一片锁定同一音色）。
   - 按每镜实际音频时长回填 \`durationSec\`（画面跟旁白走，不是旁白赶画面）。
   - \`api_srt_generate\` 或手写 srt 出字幕，时间轴对齐旁白。
   - \`code_video_render\` 先出**画面轨** mp4；再 \`api_media_audio_sync\`/\`media_compose\` 把**旁白 + 字幕烧录**合成成片。
5. **配乐可选**：\`music_sing\`/\`api_sfx\` 卡 BPM 动机；音量压在旁白之下（ducking），别盖人声。

## 讲解类硬约束
- **必须有旁白与字幕**，且字幕与旁白同句同步；静音摆图不算「讲清楚」。
- 文字主导的镜头 ≤30%；相邻镜换构图；镜头随情绪变节奏，避免「每镜匀速慢推=放 PPT」。
- 屏上数字/术语必须与口播**同一个数**（财经/科学尤其要核对）。
- 交付前：抽几帧横排对镜头表看 + 正常速度听一遍，检查同步、可读、有没有念错。`;
files.push({ path: 'references/解说语法.md', content: NARRATION.trim() + '\n' });

if (missingRefs.length) {
  console.error('上游参考文件缺失（结构可能变了），已跳过：\n  ' + missingRefs.join('\n  '));
  // 硬依赖缺失不阻断：桥接文档已自洽，SKILL.md 全文属增强项，缺失时仍生成（但提示）。
}

if (BODY.length > BODY_BUDGET) {
  console.error(`注入正文超预算：${BODY.length} > ${BODY_BUDGET}`);
  process.exit(1);
}

const seed = {
  id: 'skill_huashu_motion',
  name: '代码艺术动画',
  category: '影视',
  description: '让画面用代码动起来（50+ 艺术风格：梵高/水墨/敦煌/浮世绘/包豪斯/8-bit/蒸汽波…，非 AI 视频模型）。做风格化动画、名画穿越、解说动画段，或「让这张画动起来」时使用；渲染走 code_video_render。',
  upstream: 'huashu-art-motion',
  triggers: [
    '让画动起来', '让这张画动', '代码动画', '艺术动画', '艺术风格动画', '名画', '画动起来',
    '动画短片', '风格动画', '梵高动画', '水墨动画', '浮世绘', '包豪斯', '8-bit', '蒸汽波', '新海诚',
    '解说动画', '动态文字', 'kinetic', 'motion design', 'art motion', 'huashu', '逐帧渲染', 'canvas 动画', '运镜',
  ],
  body: BODY.trim(),
  filesJson: JSON.stringify(files),
};

const oversized = seed.body.length > BODY_BUDGET;
if (oversized) { console.error('正文超预算'); process.exit(1); }

const header = [
  `// AUTO-GENERATED by scripts/sync-huashu-motion-seed.cjs —— 不要手改。`,
  `// 真相源：build/ai-motion/huashu-source@${sourceCommit.slice(0, 12)}（huashu-art-motion v${sourceVersion}，花叔，MIT；见 build/ai-motion/NOTICE.md）`,
  '// 改了桥接文案或上游版本后重跑：node scripts/sync-huashu-motion-seed.cjs',
  '// 用途：db.ts 把本条并入 builtinSkillDefaults，影视/创作类内置智能体按 skill_ids 挂载。',
  '// 只移植风格配方 + 方法文档为按需参考；渲染走现成 code_video_render，不搬上游 render.py。',
].join('\n');

const out = `${header}\nexport const HUASHU_MOTION_SOURCE_COMMIT: string = ${JSON.stringify(sourceCommit)};\nexport const HUASHU_MOTION_SOURCE_VERSION: string = ${JSON.stringify(sourceVersion)};\n\nexport interface HuashuMotionSkillSeed {\n  id: string;\n  name: string;\n  category: string;\n  description: string;\n  upstream: string;\n  triggers: string[];\n  body: string;\n  filesJson?: string;\n}\n\nexport const HUASHU_MOTION_SKILL_SEEDS: HuashuMotionSkillSeed[] = [\n${JSON.stringify(seed, null, 2)}\n];\n`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');

// 回读校验（与 gamedev 同款）：解析生成字面量逐条比对，防写盘/编码漂移。
const generated = fs.readFileSync(OUT, 'utf8');
const marker = 'export const HUASHU_MOTION_SKILL_SEEDS: HuashuMotionSkillSeed[] = ';
const start = generated.indexOf(marker);
if (start < 0) { console.error('生成文件缺少导出标记'); process.exit(1); }
const literal = generated.slice(start + marker.length).trim().replace(/;$/, '');
let parsed;
try { parsed = JSON.parse(literal); } catch (e) { console.error('回读解析失败：' + e.message); process.exit(1); }
if (JSON.stringify(parsed) !== JSON.stringify([seed])) { console.error('回读校验失败：生成内容与源不一致'); process.exit(1); }

// 死指针自检：正文里指向的参考文件必须都在 files 里（对齐 skill-body-budget 测试的精神）。
const fileSet = new Set(files.map((f) => f.path.replace('references/', '')));
const refHits = (seed.body.match(/references\/([\w.\-一-龥]+\.md)/g) || []).map((s) => s.replace('references/', ''));
const deadRefs = refHits.filter((h) => !fileSet.has(h));

const totalBytes = Buffer.byteLength(out, 'utf8');
console.log(`已生成 1 个内置技能种子（落盘参考 ${files.length} 个：${files.map((f) => f.path).join(', ')}）→ ${path.relative(ROOT, OUT)}`);
console.log(`体积 ${Math.round(totalBytes / 1024)} KB，正文 ${seed.body.length}/${BODY_BUDGET} 字，上游 v${sourceVersion} commit ${sourceCommit.slice(0, 8)}`);
if (deadRefs.length) { console.warn('⚠ 正文引用了未落盘的参考（可能是死指针）：' + deadRefs.join(', ')); }
