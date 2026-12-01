/**
 * 剪辑工作台布局与草稿态会话的守门测试。
 *
 * 为什么用「读源码做结构断言」而不是挂载渲染：
 *   这两类问题是**模板/CSS 写法的静态错误**（flex 值写错、媒体查询漏断点、
 *   动词调用缺失），挂载要拖 router/pinia/chat store 整条链，成本远高于收益。
 *   已验证过的行为面（拖放建会话、真渲染时间轴）在 tmp_verify_clip.cjs 的 CDP 真跑里。
 *
 * ★ 为什么必须钉住这几条（都是本轮真实踩到的缺陷）：
 *   ① 根节点写 height:100% → 上层 .main-content 是 flex 列容器，拿不到父高，
 *      整页缩成内容高度挤在上半屏（用户截图一眼看出"页面设计不行"）；
 *   ② 监视器定高 + 时间轴 flex:1 → 监视器被挤成窄条、时间轴下方大片空白（方向反了）；
 *   ③ stageStyle 给舞台加 maxWidth → 竖屏工程把舞台宽度塌成 146px；
 *   ④ 草稿态（currentConvId 为空）直接改工程 → 没有 id 可写，刷新即丢；
 *      且 createConversation **不会**切当前会话，必须再调 selectConv。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(here, '../views/ClipWorkbench.vue');
const SRC = readFileSync(FILE, 'utf8');

/** 剥注释（只剥整行与块注释，保留行尾注释所在行的代码 —— 见 skill 坑 60j）。 */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*<!--[\s\S]*?-->\s*$/gm, '').replace(/^[ \t]*\/\/.*$/gm, '');
const CODE = strip(SRC);

/**
 * 取一个函数的**完整体**（按大括号配对）。
 * ★ 不要用 `slice(i, i + 1800)` 这种固定窗口：函数一变长就"假红"，
 *   而假红通常被当成"测试坏了"直接把数字改大 —— 锚点从此失效（本项目踩过）。
 */
function fnBody(name: string): string {
  const i = CODE.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
  if (i < 0) return '';
  const open = CODE.indexOf('{', i);
  if (open < 0) return '';
  let depth = 0;
  for (let j = open; j < CODE.length; j++) {
    if (CODE[j] === '{') depth++;
    else if (CODE[j] === '}') {
      depth--;
      if (depth === 0) return CODE.slice(i, j + 1);
    }
  }
  return CODE.slice(i);
}

/**
 * ★ 只解析 `<style scoped>` 块内部。
 *   直接在整文件上跑「选择器比较」会失败：第一个规则的捕获串里混着
 *   `<style scoped>` 之前的模板/脚本残留（`...</script> <style scoped> .clip-page`），
 *   trim 后永不等于 `.clip-page` —— 这不是源码问题，是解析范围没界定（实测踩到）。
 */
function styleBlockOf(src: string, scoped = true): string {
  const open = scoped ? '<style scoped>' : '<style>';
  const i = src.indexOf(open);
  if (i < 0) return '';
  const j = src.indexOf('</style>', i);
  return src.slice(i + open.length, j < 0 ? undefined : j);
}
const CSS = strip(styleBlockOf(SRC));

/** 精确取某个选择器的声明块（按 `}` 截断单块，不用 [^}]* 跨块 —— 见 skill 坑 37）。 */
function declBlockOf(css: string, selector: string): string | null {
  // 选择器列表按逗号切开逐个精确比较，避免 `.a, .b {...}` 被 `.a` 命中的假绿
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    const sels = m[1].split(',').map((s) => s.trim());
    if (sels.includes(selector)) return m[2];
  }
  return null;
}

describe('ClipWorkbench · 布局（撑满 + 剪辑软件比例）', () => {
  it('★★ 根节点必须 flex:1 而非 height:100%（否则整页缩成内容高度）', () => {
    const block = declBlockOf(CSS, '.clip-page');
    expect(block).toBeTruthy();
    expect(block).toMatch(/flex:\s*1\b/);
    expect(block).not.toMatch(/height:\s*100%/);
  });

  it('★ 监视器占剩余高度、时间轴按内容定高（方向不能反）', () => {
    const monitor = declBlockOf(CSS, '.cp-monitor');
    const timeline = declBlockOf(CSS, '.cp-timeline');
    expect(monitor).toMatch(/grid-row:\s*1\b/);
    expect(monitor).toMatch(/min-height:\s*140px/);
    expect(timeline).toMatch(/grid-row:\s*2\b/);
  });

  it('★ 比例只约束画面，不约束舞台（否则竖屏工程舞台宽度塌陷）', () => {
    // 模板里舞台不得绑 :style（比例要落在 video 上）
    const monitorTag = CODE.match(/<div class="cp-monitor-stage"[^>]*>/);
    expect(monitorTag).toBeTruthy();
    expect(monitorTag![0]).not.toContain(':style');
    // stageStyle 里不得出现 maxWidth
    const fn = CODE.slice(CODE.indexOf('const stageStyle'), CODE.indexOf('const stageStyle') + 400);
    expect(fn).toContain('aspectRatio');
    expect(fn).not.toMatch(/maxWidth/);
  });

  it('三栏宽度与纵向收缩：均声明 min-height:0（漏一个滚动就会跑到最外层）', () => {
    for (const sel of ['.clip-page', '.cp-body', '.cp-left', '.cp-center', '.cp-right']) {
      const b = declBlockOf(CSS, sel);
      expect(b, sel).toBeTruthy();
      expect(b, sel).toMatch(/min-height:\s*0/);
    }
  });

  it('剪映式骨架：上排素材/预览/属性，下排时间轴横跨整窗', () => {
    const body = declBlockOf(CSS, '.cp-body');
    const center = declBlockOf(CSS, '.cp-center');
    const monitor = declBlockOf(CSS, '.cp-monitor');
    const timeline = declBlockOf(CSS, '.cp-timeline');
    const right = declBlockOf(CSS, '.cp-right');
    expect(body).toMatch(/display:\s*grid/);
    expect(body).toMatch(/grid-template-columns:/);
    expect(center).toMatch(/display:\s*contents/);
    expect(monitor).toMatch(/grid-column:\s*2/);
    expect(right).toMatch(/grid-column:\s*3/);
    expect(timeline).toMatch(/grid-column:\s*1\s*\/\s*-1/);
  });

  it('窄屏断点齐备且素材栏不直接消失（1199 收窄 / 900 隐藏 / 640 收右栏）', () => {
    expect(CSS).toMatch(/@media \(max-width: 1199px\)/);
    expect(CSS).toMatch(/@media \(max-width: 900px\)/);
    expect(CSS).toMatch(/@media \(max-width: 640px\)/);
    expect(CSS).toMatch(/\.cp-top \{ flex-wrap: wrap; \}/);
  });

  it('窄栏文字不被压成竖排：关键文本声明 nowrap / 空态允许自然断行', () => {
    expect(CSS).toMatch(/\.cp-media-name[^{]*\{[^}]*white-space:\s*nowrap/);
    expect(CSS).toMatch(/\.cp-badge[^{]*\{[^}]*white-space:\s*nowrap/);
    expect(CSS).toMatch(/\.cp-meta[^{]*\{[^}]*white-space:\s*nowrap/);
  });

  it('素材栏、右侧 AI 和上下工作区都提供可持久化拖拽分隔条', () => {
    expect(CODE).toContain('cp-pane-resizer is-left');
    expect(CODE).toContain('cp-pane-resizer is-right');
    expect(CODE).toContain('cp-row-resizer');
    expect(CODE).toContain("useResizable('clip_left'");
    expect(CODE).toContain("useResizable('clip_right'");
    expect(CODE).toContain('yz_resize_clip_timeline_height');
    expect(CODE).toContain('@dblclick="resetClipWidth');
    expect(CODE).toContain('@dblclick="resetTimelineHeight"');
  });

  it('AI 剪辑师保留现有聊天链路，并提供项目级快捷指令', () => {
    expect(CODE).toContain('class="cp-ai-context"');
    expect(CODE).toContain('class="cp-ai-actions"');
    expect(CODE).toContain('一句话成片');
    expect(CODE).toContain('智能剪口播');
    expect(CODE).toContain('<ChatMessageList>');
    expect(CODE).toContain('<ChatInputArea ref="clipChatInputRef"');
    expect(CODE).toContain('fillClipAiInput');
  });
});

describe('ClipWorkbench · 整体工作台可用性', () => {
  it('监视器传输栏有显眼的播放/暂停键，三种预览模式共用状态', () => {
    expect(CODE).toMatch(/class="cp-mini cp-play-btn"/);
    expect(CODE).toMatch(/@click="togglePlay"/);
    expect(CODE).toMatch(/:aria-label="transportPlaying \? '暂停' : '播放'/);
    expect(CODE).toContain('transportPlaying');
    expect(CODE).toContain('clipPlaying');
    expect(CODE).toContain('livePlaying');
    expect(declBlockOf(CSS, '.cp-transport .cp-play-btn')).toMatch(/border-radius:\s*50%/);
  });

  it('智能抠像诊断默认折叠，只展示状态且可键盘展开', () => {
    expect(CODE).toMatch(/const mattePanelExpanded = ref\(false\)/);
    expect(CODE).toMatch(/@click="mattePanelExpanded = !mattePanelExpanded"/);
    expect(CODE).toMatch(/v-show="mattePanelExpanded"/);
    expect(CODE).toContain('mattePanelSummary');
    expect(CODE).toMatch(/class="cp-collapse-trigger"[^>]*aria-expanded/);
  });

  it('顶栏低频工程操作收进「更多」，保存/刷新/预览/导出保持直达', () => {
    expect(CODE).toContain('cp-top-more');
    expect(SRC).toContain('更多工程工具');
    expect(CODE).toContain('cp-top-more-menu');
    expect(CODE).toMatch(/class="cp-btn primary"[^>]*@click="render\(false\)"/);
    expect(CODE).toMatch(/@click="openQueue"/);
  });

  it('按钮体系统一：主按钮/工具图标/轨道微工具分层，字符按钮改为图标', () => {
    const btn = declBlockOf(CSS, '.cp-btn');
    const mini = declBlockOf(CSS, '.cp-mini');
    const thBtn = declBlockOf(CSS, '.cp-th-btn');
    expect(btn).toMatch(/min-height:\s*30px/);
    expect(btn).toMatch(/border-radius:\s*6px/);
    expect(mini).toMatch(/width:\s*28px/);
    expect(thBtn).toMatch(/width:\s*22px/);
    expect(declBlockOf(CSS, '.cp-btn.ghost')).toMatch(/border-color:\s*transparent/);
    expect(CODE).toMatch(/title="上一帧（,）"[\s\S]{0,180}<CaretLeft/);
    expect(CODE).toMatch(/title="轨道合成：透明度与混合模式"[\s\S]{0,220}<Operation/);
    expect(CODE).toContain("tr.muted ? 'Mute' : 'Headset'");
    expect(CODE).toMatch(/title="删除音轨"[\s\S]{0,180}<Delete/);
  });
});

describe('ClipWorkbench · 草稿态会话（工程可落盘）', () => {
  it('★★ 加素材前必须 ensureConversation（草稿态否则无处落盘，刷新即丢）', () => {
    for (const fn of ['async function appendClip', 'async function setBgm', 'async function render']) {
      const start = CODE.indexOf(fn);
      expect(start, fn).toBeGreaterThan(-1);
      const body = CODE.slice(start, CODE.indexOf('\n}', start));
      expect(body, fn).toContain('ensureConversation()');
    }
  });

  it('★★ ensureConversation 必须 createConversation + selectConv 两步（只建不切 = currentConvId 仍为空）', () => {
    const start = CODE.indexOf('async function ensureConversation');
    expect(start).toBeGreaterThan(-1);
    const body = CODE.slice(start, CODE.indexOf('\n}', start));
    expect(body).toContain('createConversation');
    expect(body).toContain('selectConv');
    // selectConv 必须在 createConversation 之后
    expect(body.indexOf('selectConv')).toBeGreaterThan(body.indexOf('createConversation'));
  });

  it('applyClipPatch / applyTextPatch 也走 save()，草稿态不落盘（判定在 persistProject）', () => {
    // ★ 断言目标要跟着重构走：save 现在只负责"快照+入栈"，草稿态判定搬到了 persistProject
    //   （重构后仍断言旧位置 = 假红，见项目铁律"锚点必须跟实现同步"）
    const i = CODE.indexOf('async function persistProject');
    expect(i).toBeGreaterThan(-1);
    const body = CODE.slice(i, i + 600);
    expect(body).toContain('if (!convId.value) return false');
  });

  it('工程设置有「补帧方式」下拉；保存时保留 output 的其它字段（否则选完即被抹掉）', () => {
    expect(CODE).toContain('outputInterpolate');
    expect(CODE).toMatch(/v-model="outputInterpolate"/);
    // 诚实定位：必须写清非 AI，避免被当成 RIFE
    expect(CODE).toContain('非 AI 补帧');
    const body = fnBody('persistProject');
    expect(body).toContain('...root.output');
    expect(body).not.toMatch(/output\s*=\s*\{\s*size:/);
  });
});

describe('ClipWorkbench · 手动剪辑闭环（双驱动：UI 与对话都得能用）', () => {
  it('★★ 字幕必须能在 UI 里新增（此前只有删除 → 手动剪辑缺半个功能）', () => {
    expect(CODE).toContain('addTextAtPlayhead');
    // 工具条里要有入口按钮（不能只是定义了函数没人调 —— 死代码）
    expect(CODE).toMatch(/@click="addTextAtPlayhead"/);
  });

  it('★ 新增字幕要夹在成片时长内（越过片尾会被渲染静默截断，不报错）', () => {
    const i = CODE.indexOf('async function addTextAtPlayhead');
    expect(i).toBeGreaterThan(-1);
    const body = CODE.slice(i, i + 900);
    expect(body).toContain('estTotal');
    expect(body).toContain('Math.min');
    expect(body).toContain('无法在此添加字幕');
  });

  it('★★ splitAtPlayhead 必须先取片段序号（漏了这行会引用未定义变量 → 运行期崩）', () => {
    const i = CODE.indexOf('async function splitAtPlayhead');
    const body = CODE.slice(i, i + 300);
    expect(body).toContain('const i = selectedClipIndex.value');
    // 且 i 必须在被使用之前声明
    expect(body.indexOf('const i =')).toBeLessThan(body.indexOf('if (i < 0'));
  });

  it('手动操作前都要 ensureConversation（草稿态落盘）', () => {
    const i = CODE.indexOf('async function addTextAtPlayhead');
    expect(CODE.slice(i, i + 300)).toContain('ensureConversation()');
  });
});

describe('ClipWorkbench · 素材导入（剪辑第一步必须能走通）', () => {
  it('★★ 必须有「导入素材」入口（空态文案承诺了上传，就必须真有入口）', () => {
    expect(CODE).toContain('importMedia');
    expect(CODE).toMatch(/@click="importMedia"/);
    // 文案不得再提不存在的「+」按钮（用户截图直接指出这个误导）
    expect(CODE).not.toContain('用「+」上传');
  });

  it('★ 导入走系统文件选择器；Web 端回落字节上传（不让按钮变死按钮）', () => {
    const i = CODE.indexOf('async function importMedia');
    const body = CODE.slice(i, i + 2000);
    expect(body).toContain('showOpenFiles');
    expect(body).toContain('pickViaInput');           // Web 端兜底，不是"仅桌面端可用"就完事
    // 登记到会话（引用式素材：只登记路径，不复制字节 —— 渲染读的是绝对路径）
    expect(body).toContain('/files');
    expect(body).toContain("category: 'upload'");
  });

  it('★★ 拖入必须用 electronAPI.getPathForFile（Electron 32+ 已移除 File.path）', () => {
    const i = CODE.indexOf('async function onDropMedia');
    const body = CODE.slice(i, i + 1600);
    expect(body).toContain('getPathForFile');
    // 不得只依赖 File.path（在 Electron 33 上恒为 undefined → 拖入静默失败）
    expect(body).toMatch(/getPath\s*\?\s*getPath\(f\)/);
  });

  it('★ Web 端字节上传走 /files/upload（base64），分块避免大文件爆栈', () => {
    const i = CODE.indexOf('async function uploadFileBytes');
    const body = CODE.slice(i, i + 900);
    expect(body).toContain('/files/upload');
    expect(body).toContain('CHUNK');   // 一次性 btoa 大文件会爆栈
  });

  it('★ 素材栏支持直接拖入文件（同一条登记链路）', () => {
    expect(CODE).toContain('onDropMedia');
    expect(CODE).toMatch(/@drop="onDropMedia"/);
  });

  it('★ 编辑视图也能看到/更换项目目录（不能只在项目列表里）', () => {
    expect(CODE).toContain('cp-dir-tag');
    expect(CODE).toContain('projectDirTitle');
  });
});

describe('ClipWorkbench · 项目管理（剪映式草稿箱）', () => {
  it('★★ 进模式默认是项目列表视图，不是空白时间轴', () => {
    const onMounted = CODE.slice(CODE.indexOf('onMounted(async'), CODE.indexOf('</script>'));
    expect(onMounted).toContain('loadProjects');
    // 默认视图必须是 projects
    expect(CODE).toMatch(/const view = ref<'projects' \| 'editor'>\('projects'\)/);
  });

  it('★★ 规格只能在建项目时定：侧栏不得再有可改规格的选择器', () => {
    // 侧栏工程设置块必须是只读展示（cp-prop），不能再出现可改规格的绑定。
    // ★ 切片边界要用**唯一锚点**：'删除项目' 在项目卡片上先出现（title 文本），
    //   拿它当右边界会切到空串（实测踩到）。
    const specBlock = CODE.slice(CODE.indexOf('工程设置'), CODE.indexOf('背景音乐'));
    expect(specBlock).toContain('新建');
    expect(specBlock).not.toContain('v-model="outSize"');
    expect(specBlock).not.toContain('v-model.number="outFps"');
    // 建项目对话框里是规格的唯一写入点
    const npStart = CODE.indexOf('新建剪辑项目');
    const npBlock = CODE.slice(npStart, npStart + 2000);
    expect(npBlock).toContain('SPEC_PRESETS');
  });

  it('★ 新建项目必须 createConversation + selectConv + 落工程三步（缺一就会存不上）', () => {
    const start = CODE.indexOf('async function createProject');
    const body = CODE.slice(start, CODE.indexOf('\n}', start));
    expect(body).toContain('createConversation');
    expect(body).toContain('selectConv');
    expect(body).toContain("api.put('/plugin/clip-mode/project'");
  });

  it('项目列表走 /plugin/clip-mode/projects 一次拉全（不逐会话 N+1）', () => {
    const start = CODE.indexOf('async function loadProjects');
    const body = CODE.slice(start, CODE.indexOf('\n}', start));
    expect(body).toContain("api.get<{ projects: ProjectListItem[] }>('/plugin/clip-mode/projects')");
  });

  it('删除项目明确只删工程与会话（提示不删素材源文件）', () => {
    expect(CODE).toMatch(/api\.delete\(`\/plugin\/clip-mode\/projects\//);
    const body = CODE.slice(CODE.indexOf('async function doDeleteProject'), CODE.indexOf('const specLabel'));
    expect(body).toContain('素材源文件未动');
  });

  it('素材缺失要可见（引用式工程的 Offline 提示）', () => {
    expect(CODE).toContain('missingClips');
    expect(CODE).toMatch(/素材文件已不在原位置/);
  });
});


describe('ClipWorkbench · 蒙版与字幕样式（对标商用软件的"能建立"）', () => {
  it('★★ 蒙版必须能在 UI 里设置（此前完全没有此能力）', () => {
    expect(CODE).toContain('MASK_SHAPES');
    expect(CODE).toContain('MASK_KEYS');
    // 2026-10-21：蒙版从文字按钮升级为**缩略图卡片**（EffectCardGrid），入口语义不变
    expect(CODE).toMatch(/@pick="pickMaskShape"/);
    expect(CODE).toMatch(/@pick="pickMaskKey"/);
    expect(CODE).toContain('kind="mask"');
  });

  it('★ 形状与抠像互斥（同时生效会让用户搞不清哪个起作用）', () => {
    const shapeFn = CODE.slice(CODE.indexOf('function pickMaskShape'), CODE.indexOf('function pickMaskKey'));
    expect(shapeFn).toContain('maskKey = ');
    const keyFn = CODE.slice(CODE.indexOf('function pickMaskKey'), CODE.indexOf('function clearClipMask'));
    expect(keyFn).toContain('maskShape = ');
  });

  it('★ 蒙版要能写进工程（applyClipPatch 里处理 mask 字段）', () => {
    const body = fnBody('applyClipPatch');
    expect(body).toContain('c.mask');
    expect(body).toContain('delete c.mask');   // 清空时要真删，不留空对象
  });

  it('★★ 字幕样式模板必须来自效果库（不得手写第二份清单）', () => {
    expect(CODE).toContain('TEXT_STYLES');
    expect(CODE).toMatch(/applyTextStyle/);
  });

  it('★ 套用模板只覆盖模板里有的字段（不能重置用户已调好的时间/文案）', () => {
    const i = CODE.indexOf('function applyTextStyle');
    const body = CODE.slice(i, i + 900);
    expect(body).not.toContain('textPatch.text =');
    expect(body).not.toContain('textPatch.start =');
    expect(body).not.toContain('textPatch.end =');
  });
});


describe('ClipWorkbench · 实时预览（边剪辑边预览）', () => {
  it('★★ 默认必须是实时模式，且监视器渲染实时帧（不是只有成片播放）', () => {
    // 此前"预览"= 上一次渲染的成片，等于没有预览（用户："边剪辑边预览没有？"）
    // P0-10 起三态：live（实时帧）/ proxy（段代理连播）/ clip（成片）
    expect(CODE).toMatch(/const monitorMode = ref<'live' \| 'proxy' \| 'clip'>\('live'\)/);
    expect(CODE).toContain('cp-live-frame');
    expect(CODE).toContain('liveFrameUrl');
  });

  it('★ 没有成片时也要能出画面（条件不能依赖 previewUrl）', () => {
    // 实时帧分支不得出现 previewUrl 作为前提
    const tpl = CODE.slice(CODE.indexOf('cp-monitor-stage'), CODE.indexOf('cp-transport'));
    const liveBranch = tpl.slice(tpl.indexOf('monitorMode === \'live\''), tpl.indexOf('monitorMode === \'clip\''));
    expect(liveBranch).not.toContain('previewUrl');
  });

  it('★★ 播放头变化必须驱动取帧（这是"边剪边看"的驱动核心）', () => {
    expect(CODE).toMatch(/watch\(playhead,[\s\S]{0,80}scheduleFrameFetch/);
  });

  it('★★ 取帧必须防竞态（拖动时旧响应不能覆盖新画面）', () => {
    const i = CODE.indexOf('async function fetchFrame');
    const body = CODE.slice(i, i + 1600);
    expect(body).toContain('frameSeq');           // 序号比对
    expect(body).toContain('mySeq !== frameSeq'); // 作废旧响应
  });

  it('★★ 请求 URL 必须带工程版本，且不能依赖浏览器缓存（否则改参数画面不动）', () => {
    const i = CODE.indexOf('async function fetchFrame');
    const body = CODE.slice(i, i + 1000);
    // 实测踩到：URL 只有 t → 改参数后 URL 未变 → 浏览器回旧图，表现为"预览不刷新"
    expect(body).toContain('&v=');
  });

  it('★ 换帧要释放旧 object URL（否则持续泄漏内存）', () => {
    const i = CODE.indexOf('function replaceFrameUrl');
    const body = CODE.slice(i, i + 400);
    expect(body).toContain('revokeObjectURL');
  });

  it('★ 取帧失败要如实展示（不静默留空白）', () => {
    expect(CODE).toContain('cp-live-err');
    expect(CODE).toContain('frameError');
  });
});


describe('ClipWorkbench · 鼠标与键盘交互（对标商用软件）', () => {
  it('★★ 必须有右键菜单（此前 42 个 click 但零 contextmenu）', () => {
    expect(CODE).toContain('@contextmenu.prevent');
    expect(CODE).toContain('onClipMenu');
    expect(CODE).toContain('onTextMenu');
    expect(CODE).toContain('onMediaMenu');
    expect(CODE).toContain('onEmptyMenu');
  });

  it('★★ 右键菜单必须做边界夹取（否则贴边右击菜单跑出视窗且无法滚动）', () => {
    const i = CODE.indexOf('function openCtxMenu');
    const body = CODE.slice(i, i + 500);
    expect(body).toContain('clampMenuPos');
  });

  it('★ 片段边缘必须能拖动修剪（拖动即改裁剪点，比进面板改数字直观）', () => {
    expect(CODE).toContain('cp-clip-handle');
    expect(CODE).toContain('startTrim');
    expect(CODE).toMatch(/@mousedown\.stop="startTrim/);
  });

  it('★★ 拖动修剪要按 speed 换算回素材时间（否则变速段的裁剪点会错位）', () => {
    const i = CODE.indexOf('function startTrim');
    const body = CODE.slice(i, i + 2600);
    expect(body).toContain('/ pxPerSec.value) * sp');
    // 拖动中要刷新预览帧（边剪边看）
    expect(body).toContain('scheduleFrameFetch');
    // 拖动中不落盘、松手才落盘
    expect(body).toContain('window.removeEventListener');
    expect(body).toMatch(/void save\(/);
  });

  it('★★ 快捷键必须在输入框聚焦时不拦截（否则打字按 Delete 会删片段）', () => {
    const i = CODE.indexOf('function onKeyDown');
    const body = CODE.slice(i, i + 900);
    expect(body).toContain("tag === 'input'");
    expect(body).toContain("tag === 'textarea'");
    expect(body).toContain('isContentEditable');
  });

  it('★ 快捷键要在弹窗打开时不生效（避免误删）', () => {
    const i = CODE.indexOf('function onKeyDown');
    const body = CODE.slice(i, i + 900);
    expect(body).toContain('hasVisibleModalOpen()');
  });

  it('★★ 已关闭但留在 DOM 的 Element Plus overlay 不得吞掉快捷键', () => {
    const body = fnBody('hasVisibleModalOpen');
    expect(body).toContain('.el-dialog, .el-overlay');
    expect(body).toContain('getComputedStyle');
    expect(body).toContain("display !== 'none'");
    expect(body).toContain("visibility !== 'hidden'");
    expect(body).toContain('width > 0');
    expect(body).toContain('height > 0');
    expect(fnBody('onKeyDown')).toContain('hasVisibleModalOpen()');
  });

  it('★ 快捷键表要覆盖商用软件的高频键（空格/S/Ctrl+D/Delete/方向键）', () => {
    const i = CODE.indexOf('const SHORTCUTS');
    const body = CODE.slice(i, i + 1200);
    for (const k of ["' '", "'s'", "'d'", "'Delete'", "'ArrowLeft'", "'ArrowRight'", "'Home'", "'End'"]) {
      expect(body, `缺快捷键 ${k}`).toContain(k);
    }
  });

  it('★ 键盘监听必须在卸载时移除（否则切页面后快捷键仍生效）', () => {
    expect(CODE).toMatch(/onBeforeUnmount\(\(\) => \{[\s\S]{0,200}removeEventListener\('keydown'/);
  });

  it('★ 播放定时器与帧定时器要在卸载时清理（否则后台空跑）', () => {
    // ★ 锚点必须用**代码片段**而不是 import 行：`onBeforeUnmount` 先出现在
    //   `import { ... onBeforeUnmount ... } from 'vue'`（本项目第三次踩这个坑）
    const i = CODE.indexOf('onBeforeUnmount(() => {');
    expect(i, '未找到 onBeforeUnmount 回调').toBeGreaterThan(-1);
    const body = CODE.slice(i, i + 400);
    expect(body).toContain('clearInterval(playTimer');
    expect(body).toContain('clearTimeout(frameTimer');
  });
});


describe('ClipWorkbench · 转场 / 音效 / 音效库（对标商用软件的三个入口）', () => {
  it('★★ 属性面板必须有转场入口（此前效果库有 25 种转场但 UI 没接）', () => {
    expect(CODE).toContain('TRANSITION_GROUPS');
    expect(CODE).toContain('clipPatch.transitionType');
    // 2026-10-21：转场升级为可悬停播放的**卡片网格**（EffectCardGrid）
    expect(CODE).toMatch(/kind="transition"[\s\S]{0,160}:groups="TRANSITION_GROUPS"/);
  });

  it('★★ 第一段不该有转场选项（没有"前一段"，接了也是无效配置）', () => {
    expect(CODE).toContain('selectedClipIndex === 0');
    // 落盘时要挡掉第一段
    expect(fnBody('applyClipPatch')).toMatch(/clipPatch\.transitionType && i > 0/);
  });

  it('★★ 必须有音效链入口（整片音频效果）', () => {
    expect(CODE).toContain('audioFx');
    expect(CODE).toContain('onPickAudioFx');
    expect(CODE).toContain('setAudioFx');
    expect(CODE).toMatch(/AUDIO_GROUPS/);
  });

  it('★ 音效链上限 4 个（叠加过多互相污染；后端也有同样闸门）', () => {
    const i = CODE.indexOf('async function onPickAudioFx');
    const body = CODE.slice(i, i + 800);
    expect(body).toContain('>= 4');
  });

  it('★★ 必须有音效库入口与生成（此前素材库空白）', () => {
    expect(CODE).toContain('openSfxLibrary');
    expect(CODE).toContain('generateSfx');
    expect(CODE).toMatch(/@click="generateSfx/);
    // 弹窗要如实说明"旋律配乐无法合成"，不能假装有配乐库
    expect(CODE).toContain('旋律性配乐无法合成');
  });

  it('★ 音效生成后要刷新素材列表（否则用户看不到刚生成的音效）', () => {
    const i = CODE.indexOf('async function generateSfx');
    const body = CODE.slice(i, i + 900);
    expect(body).toContain('loadFiles');
  });
});


describe('ClipWorkbench · 编辑器基础三件套（撤销 / 拖拽 / 吸附）', () => {
  it('★★★ 必须有撤销/重做（任何编辑器的门槛；此前 grep undo = 0 处）', () => {
    expect(CODE).toContain('undoStack');
    expect(CODE).toContain('redoStack');
    expect(CODE).toContain('async function undo()');
    expect(CODE).toContain('async function redo()');
    // 工具条要有按钮
    expect(CODE).toMatch(/@click="undo"/);
    expect(CODE).toMatch(/@click="redo"/);
  });

  it('★★ 快照必须在唯一落盘入口 save() 里统一入栈（不在 11 个改动点逐个手写 → 必漏）', () => {
    const i = CODE.indexOf('async function save()');
    expect(i).toBeGreaterThan(-1);
    const body = CODE.slice(i, i + 700);
    expect(body).toContain('snapshotProject');
    expect(body).toContain('pushHistory');
    // 必须是"落盘成功才入栈"（失败还入栈 = 给用户假历史）
    expect(body).toMatch(/if \(ok\) \{[\s\S]{0,80}pushHistory/);
  });

  it('★★★ 入栈的必须是「改动前」快照（实跑踩到：撤销点了没反应）', () => {
    // 第一版在 save() 里 `const before = snapshotProject()` —— 但 save 是调用方**改完之后**调的，
    // 取到的是改动后的状态 → 撤销回现状 = 看似无效。修法是维护 lastCommitted 基线。
    const i = CODE.indexOf('async function save()');
    const body = CODE.slice(i, i + 800);
    expect(body, 'save 必须入栈 lastCommitted 而不是现场快照').toContain('pushHistory(pendingLabel.value, lastCommitted)');
    expect(body, '入栈后要推进基线').toContain('lastCommitted = after');
    // 基线必须在载入工程后重置（否则首次编辑会撤销到空工程）
    expect(CODE).toContain('function resetHistory');
    const reloadBody = fnBody('reload');
    expect(reloadBody).toContain('await loadMediaMeta();');
    expect(reloadBody.indexOf('resetHistory()')).toBeGreaterThan(reloadBody.indexOf('await loadMediaMeta();'));
    // undo/redo 也要同步基线
    for (const fn of ['async function undo()', 'async function redo()']) {
      const k = CODE.indexOf(fn);
      expect(CODE.slice(k, k + 800), fn + ' 未同步基线').toContain('lastCommitted = snapshotProject()');
    }
  });

  it('★★ 撤销/重做时不能再入栈（否则撤销本身变成新历史，陷入循环）', () => {
    expect(CODE).toContain('applyingHistory');
    const i = CODE.indexOf('async function undo()');
    const body = CODE.slice(i, i + 700);
    expect(body).toContain('applyingHistory = true');
    expect(body).toContain('persistProject');   // 只落盘不入栈
    // undo 里不得调用 save（那会入栈）
    expect(body).not.toMatch(/await save\(\)/);
  });

  it('★ 撤销后要清理已不存在的选中项（否则属性面板指向幽灵片段）', () => {
    const i = CODE.indexOf('function refreshSelectionAfterHistory');
    const body = CODE.slice(i, i + 600);
    expect(body).toContain('selectedClipId.value');
    expect(body).toContain('selectedTextId.value');
  });

  it('★ 历史栈有上限（否则长任务内存无限增长）', () => {
    expect(CODE).toContain('HISTORY_MAX');
    const i = CODE.indexOf('function pushHistory');
    const body = CODE.slice(i, i + 600);
    expect(body).toContain('HISTORY_MAX');
    expect(body).toContain('shift()');
  });

  it('★★ 拖动片段 = 移动（吸附 + 同轨不重叠）；S3 起主轨允许空档与跨轨', () => {
    const i = CODE.indexOf('function onClipMouseDown');
    const body = CODE.slice(i, i + 2200);
    expect(body).toContain('clampWithinGaps');    // 同轨重叠夹取（不许压住邻居）
    expect(body).toContain('moveItemToTrack');    // 竖拖换轨
    expect(body).toContain('dragMoved.value = true');
    // 松手才落盘（拖动中不动磁盘）
    expect(body).toMatch(/(void|await) save\(/);
  });

  it('★★ 拖动要有像素阈值（否则轻微抖动会弄乱片段顺序）', () => {
    const i = CODE.indexOf('function onClipMouseDown');
    const body = CODE.slice(i, i + 1800);
    expect(body).toMatch(/Math\.abs\(ev\.clientX - startX\) < 4/);
  });

  it('★★ 必须有吸附（手动拖到正好段开头做不到，差 0.03s 字幕就错位）', () => {
    expect(CODE).toContain('snapTime');
    expect(CODE).toContain('snapPoints');
    expect(CODE).toContain('SNAP_PX');
  });

  it('★★ 吸附阈值必须按像素而非秒（用秒在大缩放下形同虚设）', () => {
    const i = CODE.indexOf('function snapTime');
    const body = CODE.slice(i, i + 500);
    expect(body).toContain('SNAP_PX / pxPerSec.value');
  });

  it('★ 播放头定位要走吸附（否则"拖到片段开头"永远差一点点）', () => {
    const i = CODE.indexOf('function seekFromEvent');
    const body = CODE.slice(i, i + 400);
    expect(body).toContain('snapTime');
  });

  it('★ 撤销/重做快捷键（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）', () => {
    const i = CODE.indexOf('const SHORTCUTS');
    const body = CODE.slice(i, i + 1600);
    expect(body).toContain("key: 'z'");
    expect(body).toContain("key: 'Z'");   // Shift+Ctrl+Z
    expect(body).toContain("key: 'y'");
    expect(body).toContain('undo()');
    expect(body).toContain('redo()');
  });

  it('★ 关键操作要设置可读标签（撤销时能看懂撤了什么）', () => {
    expect(CODE).toContain('pendingLabel.value');
    for (const label of ['删除片段', '分割片段', '修改片段参数', '添加字幕', '移动片段']) {
      expect(CODE, `缺标签 ${label}`).toContain(label);
    }
  });
});

describe('ClipWorkbench · 与后端契约一致', () => {
  it('★★ 字幕动画清单不得再手写（必须来自 shared 效果库，否则与后端漂移）', () => {
    // 架构改进后：UI 从 @yan-zhi/shared 的 TEXT_ANIMATIONS 取，不再自己维护一份
    expect(CODE).toContain('TEXT_ANIMATIONS');
    expect(CODE).toMatch(/from '@yan-zhi\/shared'/);
    // 不得再出现手写的 8 项 id 清单
    expect(CODE).not.toMatch(/\{ id: 'fade', label: '淡入淡出'/);
  });

  it('★★ 调色/音效下拉也来自效果库（按 group 分组渲染）', () => {
    expect(CODE).toContain('COLOR_EFFECTS');
    expect(CODE).toContain('COLOR_GROUPS');
    // 2026-10-21：调色改为缩略图卡片（分组仍来自注册表）
    expect(CODE).toMatch(/kind="color"[\s\S]{0,160}:groups="COLOR_GROUPS"/);
    expect(CODE).toContain('EffectCardGrid');
  });

  it('预览地址参数名与 FilePreview 一致（媒体参数统一走 mediaAuthQuery，非 x-license）', () => {
    const start = CODE.indexOf('function streamUrl');
    const body = CODE.slice(start, CODE.indexOf('\n}', start));
    // 2026-11-02：license/token/viewAs 统一由 mediaAuthQuery 拼（媒体元素带不了请求头）
    expect(body).toContain('mediaAuthQuery()');
    expect(body).not.toContain('x-license=');
  });

  it('工程读写走 /plugin/clip-mode/project 接口（GET 带 conversationId、PUT 带 project）', () => {
    expect(CODE).toContain('/plugin/clip-mode/project?conversationId=');
    expect(CODE).toMatch(/api\.put\('\/plugin\/clip-mode\/project'/);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 语音转字幕（本地 whisper.cpp）入口 —— 2026-10-08 新增
  //
  // ★ 为什么钉：ASR 后端（media_asr_transcribe / whisper.cpp）此前**只能从对话触发**，
  //   工作台里"素材只有音频想自动打轴"却没有入口 = 能力有了、用户用不上。
  //   这是典型的「注册了 ≠ 能用」—— 不钉住的话，后续重构很容易把入口删掉而不报错。
  //   同样容易错的还有：忘了加**片段起点偏移**（ASR 时间轴是相对音频文件的，
  //   字幕要落成片时间轴）→ 字幕整体前移。
  // ══════════════════════════════════════════════════════════════════════════
  it('★ 工作台有「语音转字幕」入口（按钮 + 处理函数 + 调 /plugin/clip-mode/asr）', () => {
    expect(CODE).toContain('runAsrOnSelected');
    expect(CODE).toMatch(/runAsrOnSelected/);
    expect(CODE).toContain("'/plugin/clip-mode/asr'");
    // 按钮存在且带禁用条件（识别中/未选片段时不可点）
    expect(CODE).toMatch(/asrRunning/);
  });

  it('★ ASR 结果必须加「片段起点偏移」再落到字幕轨（否则整体前移）', () => {
    const start = CODE.indexOf('async function runAsrOnSelected');
    expect(start).toBeGreaterThan(0);
    const body = CODE.slice(start, start + 2600);
    // offset 取自片段 start，且用于 start/end 计算
    expect(body).toMatch(/offset/);
    expect(body).toMatch(/offset \+ c\.start/);
    expect(body).toMatch(/offset \+ c\.end/);
  });

  it('★ 解包口径对齐 /clip/probe：用 `\'error\' in r` 判错、取 r.data（不能 r.data.data）', () => {
    const start = CODE.indexOf('async function runAsrOnSelected');
    const body = CODE.slice(start, start + 2600);
    expect(body).toContain("'error' in r");
    expect(body).toMatch(/r\.data/);
    expect(body).not.toMatch(/r\.data\.data/);
  });
});

describe('ClipWorkbench · S4 复合片段', () => {
  it('工具栏与片段右键都有「打包为复合片段」入口', () => {
    expect(CODE).toContain('packSelectedAsCompound');
    expect(CODE).toMatch(/@click="packSelectedAsCompound"/);
    expect(CODE).toContain("label: '打包为复合片段'");
  });

  it('复合片段可双击进入内部编辑，面包屑可逐级返回', () => {
    expect(CODE).toMatch(/@dblclick\.stop="enterCompound/);
    expect(CODE).toContain('compoundStack');
    expect(CODE).toContain('exitCompoundTo');
    expect(SRC).toContain('复合片段内部编辑');
  });

  it('内部保存写回外层根工程，而不是只保存内部 project', () => {
    const body = fnBody('persistProject');
    expect(body).toContain('rootProject');
    expect(body).toContain('commitCurrentProjectReference');
  });
});

describe('ClipWorkbench · 工作台密度与可操作性', () => {
  it('时间轴高级工具默认收起，核心编辑仍保持一键可达', () => {
    expect(CODE).toContain('timelineToolsExpanded');
    expect(CODE).toMatch(/@click="timelineToolsExpanded = !timelineToolsExpanded"/);
    expect(CODE).toContain('cp-toolbar-advanced');
    expect(CODE).toMatch(/v-if="timelineToolsExpanded"/);
    expect(CODE).toContain('高级剪辑工具');
  });

  it('右侧空检视器可收起；选中对象时自动展开', () => {
    expect(CODE).toContain('rightPanelCollapsed');
    expect(CODE).toContain('cp-right-rail');
    expect(CODE).toMatch(/@click="rightPanelCollapsed = false"/);
    expect(CODE).toMatch(/@click="rightPanelCollapsed = true"/);
    expect(CODE).toMatch(/watch\(hasInspectorSelection/);
    expect(CODE).toMatch(/if \(has\) rightPanelCollapsed\.value = false/);
  });

  it('轨道头加宽、轨道区限高可滚动，缓解时间轴挤压', () => {
    const labels = declBlockOf(CSS, '.cp-tl-labels');
    const timeline = declBlockOf(CSS, '.cp-tl');
    const left = declBlockOf(CSS, '.cp-left');
    expect(labels).toMatch(/flex:\s*0\s+0\s+168px/);
    expect(timeline).toMatch(/max-height:/);
    expect(timeline).toMatch(/overflow-y:\s*auto/);
    expect(left).toMatch(/overflow-y:\s*auto/);
  });

  it('选中复合片段后右侧显示可编辑属性，而不是空白面板', () => {
    expect(CODE).toMatch(/v-else-if="selectedCompound"/);
    expect(SRC).toContain('复合片段参数');
    for (const bind of ['compoundX', 'compoundY', 'compoundScale', 'compoundOpacity', 'compoundVolume']) {
      expect(CODE).toContain(bind);
    }
    expect(CODE).toMatch(/@click="enterSelectedCompound"/);
  });
});

describe('ClipWorkbench · 显式时间区间打包', () => {
  it('高级工具栏提供区间打包入口，右键菜单也可打开', () => {
    expect(CODE).toContain('openPackRangeDialog');
    expect(CODE).toMatch(/@click="openPackRangeDialog"/);
    expect(CODE).toContain('按时间区间打包…');
  });

  it('区间对话框包含起止时间、实时时长与校验错误', () => {
    expect(CODE).toContain('packRangeDialog');
    expect(SRC).toContain('按时间区间打包');
    expect(CODE).toContain('packRangeStart');
    expect(CODE).toContain('packRangeEnd');
    expect(CODE).toContain('packRangeDuration');
    expect(CODE).toContain('packRangeError');
  });

  it('应用区间时传入 trackId/start/end，而不是重新按片段 id 打包', () => {
    const body = fnBody('applyPackRange');
    expect(body).toContain('packMainTrackRange');
    expect(body).toContain('trackId: main.id');
    expect(body).toContain('start:');
    expect(body).toContain('end:');
    expect(body).not.toContain('clipIds:');
  });
});

describe('ClipWorkbench · S5 多机位角度轨', () => {
  it('角度轨在时间轴上标记为只读参考轨，并可打开所属多机位组', () => {
    expect(CODE).toContain('isMulticamAngleTrack');
    expect(CODE).toContain('openMulticamForTrack');
    expect(SRC).toContain('多机位角度参考轨');
    expect(CODE).toMatch(/@click\.stop="openMulticamForTrack\(tr\)"/);
  });

  it('多机位弹窗提供全组机位激活开关', () => {
    expect(CODE).toContain('activateMulticamAngle');
    expect(SRC).toContain('全组激活');
    expect(CODE).toMatch(/v-for="\(_, angle\) in selectedMulticamGroup\.files"/);
    expect(CODE).toMatch(/@click="activateMulticamAngle\(angle\)"/);
  });

  it('角度轨不参与手动排序和删除', () => {
    const head = CODE.slice(CODE.indexOf('v-for="(tr, ti) in videoTrackRows"'), CODE.indexOf('cp-tl-addrow'));
    expect(head).toContain('v-if="isMulticamAngleTrack(tr)"');
    expect(head).toContain('v-else');
    expect(CODE).toContain("if (isMulticamAngleTrack(tr)) return");
  });
});

describe('ClipWorkbench · compound 整体代理', () => {
  it('含 compound 的主轨代理按 trackItem 定位并使用 itemId 请求', () => {
    expect(CODE).toContain('proxyTimelineItems');
    expect(CODE).toContain('proxyUsesTrackItems');
    expect(CODE).toContain('itemId=');
    expect(CODE).toContain('trackId=');
    expect(CODE).toMatch(/type: isCompoundItem\(item\) \? 'compound' : 'clip'/);
  });

  it('普通无 compound 工程继续走旧段下标代理', () => {
    expect(CODE).toContain('&i=${i}');
  });
});

describe('ClipWorkbench · 多视频轨代理叠放', () => {
  it('非主轨代理使用独立 video 层，按窗口渲染且不会出声', () => {
    expect(CODE).toContain('activeVideoOverlayLayers');
    expect(CODE).toContain('proxyOverlayLayers');
    expect(CODE).toMatch(/v-for="layer in proxyOverlayLayers"/);
    expect(CODE).toMatch(/class="cp-video cp-proxy-overlay"/);
    expect(CODE).toMatch(/:style="proxyOverlayStyle\(layer\)"/);
    expect(CODE).toContain('muted');
    expect(CODE).toContain('playsinline');
  });

  it('叠放层与主轨代理同步 seek/play/pause，并在卸载时清理引用', () => {
    expect(CODE).toContain('setProxyOverlayVideo');
    expect(CODE).toContain('syncProxyOverlayVideos');
    expect(CODE).toContain('onProxyOverlayLoadedMeta');
    expect(CODE).toContain('proxyOverlayVideoEls.clear()');
  });
});

describe('ClipWorkbench · 视频轨合成设置', () => {
  it('非主视频轨提供紧凑「混」入口，主轨与角度轨不显示', () => {
    expect(CODE).toContain('trackSupportsComposition');
    expect(CODE).toContain("isMulticamAngleTrack(row)");
    expect(CODE).toContain("mainVideoTrack.value?.id === row.id");
    expect(CODE).toMatch(/v-if="trackSupportsComposition\(tr\)"/);
    expect(CODE).toContain('调整轨道透明度');
    expect(CODE).toContain('cp-track-mix');
  });

  it('透明度实时预览、松手落盘；混合模式来自共享 BLEND_MODES', () => {
    expect(CODE).toMatch(/@input="onTrackOpacityInput\(tr\.id, \$event\)"/);
    expect(CODE).toMatch(/@change="onTrackOpacityCommit\(tr\.id\)"/);
    expect(CODE).toMatch(/@change="onTrackBlendChange\(tr\.id, \$event\)"/);
    expect(CODE).toMatch(/v-for="b in BLEND_MODES"/);
    expect(CODE).toContain(':value="tr.blend || \'normal\'"');
  });

  it('合成变更走纯函数、标脏并保存，不另写一套轨道字段规则', () => {
    const set = fnBody('setTrackComposition');
    expect(set).toContain('applyVideoTrackComposition');
    expect(set).toContain('pendingLabel');
    expect(set).toContain('dirty.value = true');
    expect(set).toContain('syncProxyOverlayVideos');
    expect(set).toContain('scheduleFrameFetch');
    expect(fnBody('onTrackOpacityCommit')).toContain('save()');
    expect(fnBody('onTrackBlendChange')).toContain('save()');
  });
});

describe('ClipWorkbench · 音频轨整体音量', () => {
  it('每条音频轨提供「量」入口，滑块 0~200% 并显示当前值', () => {
    expect(CODE).toContain('applyAudioTrackVolume');
    expect(CODE).toMatch(/v-for="\(tr, ai\) in audioTrackRows"[\s\S]{0,1800}title="音频轨整体音量"/);
    expect(CODE).toContain('cp-audio-track-volume');
    expect(CODE).toMatch(/@input="onAudioTrackVolumeInput\(tr\.id, \$event\)"/);
    expect(CODE).toMatch(/@change="onAudioTrackVolumeCommit\(tr\.id\)"/);
    expect(CODE).toContain('trackVolumePct');
  });

  it('音频轨音量变更标脏并走统一 save()', () => {
    const set = fnBody('setAudioTrackVolume');
    expect(set).toContain('applyAudioTrackVolume');
    expect(set).toContain('pendingLabel');
    expect(set).toContain('dirty.value = true');
    expect(fnBody('onAudioTrackVolumeCommit')).toContain('save()');
  });
});

describe('ClipWorkbench · 画中画变换 / 关键帧（P0-2）', () => {
  it('★ 面板必须有四个变换控件，且绑定到 computed（直接绑 selectedOverlay 会因为 undefined 显示错位）', () => {
    for (const bind of ['overlayX', 'overlayY', 'overlayRotation', 'overlayOpacity']) {
      expect(CODE).toMatch(new RegExp(`v-model\.number="${bind}"`));
    }
    // computed 的 get 兜底默认值（computed 不是函数声明，fnBody 取不到 → 用切片）
    const rot = CODE.slice(CODE.indexOf('const overlayRotation'), CODE.indexOf('const overlayRotation') + 400);
    const op = CODE.slice(CODE.indexOf('const overlayOpacity'), CODE.indexOf('const overlayOpacity') + 400);
    expect(rot).toContain('?? 0');
    expect(op).toContain('?? 1');
  });

  it('★ 关键帧区：打点/删点/清空都要有入口（只有定义没有按钮 = 死代码）', () => {
    expect(CODE).toMatch(/@click\.stop="addOverlayKf"/);
    expect(CODE).toMatch(/@click="removeOverlayKf\(ki\)"/);
    expect(CODE).toMatch(/@click\.stop="clearOverlayKfs"/);
    expect(CODE).toContain('selectedOverlay.keyframes');
  });

  it('★★ 两个轴必须同时进入绝对偏移模式，否则拖一个轴另一个跳回居中', () => {
    const body = fnBody('setOverlayOffset');
    expect(body).toContain('if (o.x == null)');
    expect(body).toContain('if (o.y == null)');
    // 初值来自九宫格注册表（不许手写第二份比例表）
    const frac = CODE.slice(CODE.indexOf('function overlayAnchorFraction'), CODE.indexOf('function overlayAnchorFraction') + 400);
    expect(frac).toContain('OVERLAY_POSITIONS.find');
    expect(frac).toContain('.fx');
  });

  it('★ 应用时归一化关键帧：钳制值域 + 按 t 排序（脏值进 ffmpeg 只会静默出错）', () => {
    const body = fnBody('applyOverlayPatch');
    expect(body).toContain('keyframes');
    expect(body).toContain('Math.max(0, Math.min(1');
    expect(body).toContain('.sort((a, b) => a.t - b.t)');
  });

  it('★ 播放头换算用画中画自身的 start/end（用成片时长会把 t 算错）', () => {
    const body = fnBody('playheadFractionInSelectedOverlay');
    expect(body).toContain('o.end - o.start');
    expect(body).toContain('playhead.value - o.start');
  });

  it('★ 混合模式下拉选项来自共享注册表', () => {
    expect(CODE).toMatch(/v-for="b in BLEND_MODES"/);
    expect(CODE).toContain('BLEND_MODES');
  });
});

/**
 * P1-10（C-1）矢量图层实时合成：静态守门。
 * ★ 这些断言对应方案文档的硬约束：
 *   · 矢量层必须叠在**画面框**上（量底图，不是给舞台 inset:0）；
 *   · 代理模式要有「代理预览 · 矢量图层实时合成」角标（避免误以为成片是这个码率）；
 *   · 拖动松手才落盘（拖动过程不请求服务端）；
 *   · 播放头用 rAF 跟 <video>（timeupdate 只有 ~4Hz，关键帧会一顿一顿）。
 */
describe('ClipWorkbench · P1-10 矢量图层实时合成', () => {
  const VEC = readFileSync(path.resolve(here, '../components/clip/ClipVectorLayer.vue'), 'utf8');

  it('★ 监视器里叠了矢量图层，且画中画按模式分「代理第二路 video / live 命中框」', () => {
    expect(SRC).toContain('<ClipVectorLayer');
    expect(SRC).toContain('class="cp-vector-frame"');
    expect(SRC).toMatch(/:pip-mode="monitorMode === 'proxy' \? 'video' : 'hit'"/);
  });

  it('★★ 矢量层贴在底图实际渲染框上（舞台有黑边，不能铺满舞台）', () => {
    const m = fnBody('measureStageBox');
    expect(m).toContain('getBoundingClientRect');
    expect(m).toContain('liveImgEl.value');
    expect(m).toContain('proxyVideoEl.value');
    // 容器用测量值定位
    expect(SRC).toContain(':style="vectorFrameStyle"');
    const i = CODE.indexOf('const vectorLayerVisible');
    const vis = CODE.slice(i, i + 400);
    expect(vis).toContain("'clip'");
    // 成片模式不叠（已烤进成片）
    expect(vis).toContain('proxyClipUrl.value');
  });

  it('★ 角标明确标注「代理预览 · 矢量图层实时合成」与细微差异提示', () => {
    expect(SRC).toContain('代理预览 · 矢量图层实时合成');
    expect(SRC).toContain('实时预览（与成片可能有细微差异）');
  });

  it('★ 拖动松手才落盘：onVectorCommit 里 save()，拖动过程只改本地覆盖值', () => {
    const body = fnBody('onVectorCommit');
    expect(body).toContain('shiftLayerPosition');
    expect(body).toContain('await save()');
    expect(body).toContain('dirty.value = true');
    // 组件侧：pointerup 才 emit commit
    expect(VEC).toContain("emit('commit'");
    expect(VEC).toMatch(/function onDragUp\(/);
  });

  it('★ 图层素材走工程引用白名单端点（不是任意路径流）', () => {
    const body = fnBody('layerMediaUrl');
    expect(body).toContain('/plugin/clip-mode/layer-media');
    expect(body).toContain('conversationId=');
    expect(body).toContain('encodeURIComponent(p)');
  });

  it('★ 代理播放用 rAF 推播放头（timeupdate 太粗，关键帧会跳）', () => {
    const clock = fnBody('startProxyClock');
    expect(clock).toContain('requestAnimationFrame');
    expect(clock).toContain('v.currentTime');
    const adv = fnBody('setProxyAdvancing');
    expect(adv).toContain('startProxyClock');
    expect(adv).toContain('stopProxyClock');
    // 组件靠 playing 决定画中画 <video> 的播放/暂停
    expect(VEC).toContain('props.playing');
  });

  it('★ 组件按播放头过滤图层并采样关键帧（不自己发明公式）', () => {
    expect(VEC).toContain('layerVisibleAt');
    expect(VEC).toContain('sampleLayerTf');
    expect(VEC).toContain('layerCenterPx');
    expect(VEC).toContain('buildTextCss');
  });
});

/**
 * P2-5 智能剪口播：静态守门。
 * ★ 对应硬约束：只走服务端管线（ASR+切片+ripple 同一出口）、切完清理失效选中并刷新工程。
 */
describe('ClipWorkbench · P2-5 智能剪口播', () => {
  it('工具栏入口存在且调用 talkingCutSelected', () => {
    expect(SRC).toMatch(/@click="talkingCutSelected"/);
    expect(SRC).toContain('智能剪口播');
  });

  it('★ 请求走 /talking-cut，带 clipId 与本地模型档位', () => {
    const body = fnBody('talkingCutSelected');
    expect(body).toContain('/plugin/clip-mode/talking-cut');
    expect(body).toContain('clipId: clip.id');
    expect(body).toContain('model: asrModel.value');
    expect(body).toContain('conversationId: convId.value');
  });

  it('★ 切完清掉失效选中并重新读取工程（原 id 已不存在）', () => {
    const body = fnBody('talkingCutSelected');
    expect(body).toContain("selectedClipId.value = ''");
    expect(body).toContain('await reloadAll()');
  });
});

/**
 * 录音（旁白/口播）：静态守门。
 * ★ MediaRecorder 在 jsdom 里不存在，这里锁的是"接线正确"：
 *   麦克风授权 → 计时 → 试听 → 上传拿路径 → 放进音频轨；关窗必须释放麦克风。
 */
describe('ClipWorkbench · 录音（MediaRecorder）', () => {
  it('工具栏入口 + 录音弹窗（停止/重录/保存到音轨）', () => {
    expect(SRC).toMatch(/@click="openRecorder"/);
    expect(SRC).toMatch(/v-model="recOpen"/);
    expect(SRC).toContain('保存到音轨');
    expect(SRC).toContain('重录');
  });

  it('★ 打开录音要申请麦克风并选支持的 MIME（不写死 webm）', () => {
    const start = fnBody('startRecording');
    expect(start).toContain('getUserMedia');
    expect(start).toContain('MediaRecorder');
    expect(start).toContain('pickRecorderMime');
    expect(start).toContain('MediaRecorder.isTypeSupported');
  });

  it('★ 保存走会话上传拿绝对路径 → addAudioAtPlayhead（与其它音频同一链路）', () => {
    const save = fnBody('saveRecording');
    expect(save).toContain('uploadFileBytesPath');
    expect(save).toContain('addAudioAtPlayhead');
    expect(save).toContain('recordingFileName');
  });

  it('★ 关闭弹窗/卸载都要释放麦克风与临时 URL', () => {
    const cleanup = fnBody('cleanupRecording');
    expect(cleanup).toContain('stopRecStream');
    expect(cleanup).toContain('revokeRecUrl');
    expect(fnBody('stopRecStream')).toContain('getTracks');
    expect(fnBody('revokeRecUrl')).toContain('revokeObjectURL');
    expect(CODE).toMatch(/watch\(recOpen, \(open\) => \{ if \(!open\) cleanupRecording\(\); \}\);/);
    const i = CODE.indexOf('onBeforeUnmount(');
    expect(i).toBeGreaterThan(0);
    expect(CODE.slice(i, i + 400)).toContain('cleanupRecording');
  });

  it('单次录音有上限（防止忘记录音占满磁盘）', () => {
    const start = fnBody('startRecording');
    expect(start).toContain('RECORDING_MAX_MS');
  });
});

/**
 * AI 音效匹配（按描述找音效）：静态守门。
 * ★ 必须与工具 sfx.search 共用 shared 的 matchSfx —— 两边各写一套就会出现
 *   "剪辑师找得到、界面搜不到"的割裂。
 */
describe('ClipWorkbench · 按描述找音效', () => {
  it('音效弹窗有搜索框与无匹配提示', () => {
    expect(SRC).toContain('v-model="sfxQuery"');
    expect(SRC).toContain('sfxViewGroups');
    expect(SRC).toContain('sfxNoMatch');
  });

  it('★ 使用 shared 的 matchSfx（不自己写一份匹配）', () => {
    expect(CODE).toContain('matchSfx');
    expect(CODE).toMatch(/matchSfx\(q, sfxLibItems\.value/);
  });

  it('关闭弹窗清空搜索词（下次打开回到完整分组）', () => {
    const body = CODE.slice(CODE.indexOf('watch(sfxLibOpen'), CODE.indexOf('watch(sfxLibOpen') + 400);
    expect(body).toContain("sfxQuery.value = ''");
  });
});

describe('ClipWorkbench · 短剧制片入口', () => {
  it('项目首页提供 AI 导演入口并挂载独立制片台', () => {
    expect(SRC).toContain('aria-label="打开 AI 导演作品库"');
    expect(SRC).toContain('AI 导演');
    expect(SRC).toContain('DramaProductionStudio');
    expect(SRC).toContain("const dramaStudioOpen = ref(false)");
  });

  it('制片台通过 Teleport 渲染到 body，避免被剪辑页和移动 TabBar 的层叠上下文盖住', () => {
    expect(SRC).toContain('<Teleport to="body">');
    expect(SRC).toMatch(/<DramaProductionStudio[\s\S]*?v-if="dramaStudioOpen"/);
  });

  it('真实生产会创建 AI 短剧导演任务并按档位路由对话模型', () => {
    expect(CODE).toContain('startDramaProduction');
    expect(CODE).toContain("'a_builtin_storyboard_agent'");
    expect(CODE).toContain('pickDramaChatModel');
    expect(CODE).toContain('list_models');
    expect(CODE).toContain('2×2 关键帧拼图');
    expect(CODE).toContain("router.push({ name: 'chat-detail'");
  });

  it('真实生产先登记持久制片任务，并支持单镜重试', () => {
    expect(CODE).toContain('/background-jobs/drama-production');
    expect(CODE).toContain('jobId: queued.data.job.jobId');
    expect(CODE).toContain('retryShotId');
    expect(CODE).toContain('逐镜重试任务');
    expect(CODE).toContain('dramaShotId');
  });

  it('网页模型通道会优先复用已选择的豆包连接器并直接提交生产包', () => {
    expect(CODE).toContain('resolveDramaWebConnector');
    expect(CODE).toContain('yz:webConnectorSelection');
    expect(CODE).toContain("agentId: isWeb ? 'a_builtin_web_connector_agent'");
    expect(CODE).toContain('chat.setWebConnectorSelection(webConnector)');
    expect(CODE).toContain('buildDramaWebPrompt');
    expect(CODE).toContain('buildDramaWebImagePrompt');
    expect(CODE).toContain("platform.protocol === 'web-session'");
    expect(CODE).toContain('请使用当前网页模型完成以下短剧生产包');
  });
});
