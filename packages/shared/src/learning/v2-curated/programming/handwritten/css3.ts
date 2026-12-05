// CSS3 独立课程 · 36 门逐课手写教案
// 课程名必须与 programs.ts 中 detailedStage 生成的 `CSS3 · 阶段：主题` 完全一致。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P14 · 独立语言课程' as const;
const css3Name = (stage: string, topic: string) => `CSS3 · ${stage}：${topic}`;

// ── C0 级联、继承与盒模型 ────────────────────────────────────────────────────
const c0Stage = '级联、继承与盒模型';

export const HANDWRITTEN_CSS3_C0_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c0Stage, '作者样式、继承、层叠层与顺序'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能编写 HTML 页面，并在浏览器 DevTools 中定位元素和查看 Styles 面板。',
    goal: '能按来源、重要性、层叠层、特异性与出现顺序判断声明胜负，区分直接声明和继承值，并用 DevTools 找到被覆盖的规则。',
    guidedPractice: '准备一个按钮，分别写入浏览器默认样式、`button { color: black }`、`@layer base { button { color: green } }` 和 `button { color: red }`。在 Elements 面板逐条取消勾选声明，记录最终颜色、被划掉的规则和计算值。',
    independentPractice: '建立一个包含 reset、theme、components 三层的样式文件，故意让未分层规则与三层规则争夺同一个 `--space` 和按钮背景，画出一张按优先级排序的声明清单，再用 `getComputedStyle` 核对。',
    commonErrors: [
      '把选择器特异性排在来源与重要性之前，误以为 `.button` 一定打败用户代理样式。',
      '把继承值当成元素自己的声明，排查时忽略了父元素上真正生效的 `color` 或 `line-height`。',
    ],
    sourceRefs: [
      'W3C CSS Cascading and Inheritance Level 5. https://www.w3.org/TR/css-cascade-5/',
      'MDN CSS Cascade. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascade',
      'MDN Cascade layers. https://developer.mozilla.org/en-US/docs/Web/CSS/@layer',
    ],
    steps: [
      [
        '来源和重要性先比较',
        '浏览器用一张按来源排序的声明表计算样式：用户代理默认、用户样式和作者样式属于不同来源，`!important` 又会反转来源之间的优先级。选择器只在同一来源和同一重要性层级内继续比较，因此页面里的 `.button` 无法无条件压过浏览器或用户的关键设置。验证时在 DevTools Matched Rules 中查看声明来源标签，再把同一属性分别写成普通声明和重要声明，确认胜负发生改变。',
        '先看来源，再谈选择器',
      ],
      [
        '继承只填补空缺',
        '继承不是父元素主动把属性“传下去”，而是某个属性标注为 inherited 后，当前元素没有任何层叠值时才采用父元素的计算值。`color`、`font-family`、`visibility` 会继承，`display`、`margin`、`border` 不会；显式写 `inherit` 可以主动取父值，`initial` 则回到属性的初始值。把父元素颜色改掉但仍被子规则直接覆盖时，子元素不会变化，这正好证明直接声明优先于继承。',
        '有直接声明时继承不参与',
      ],
      [
        '层叠层固定组间顺序',
        '@layer 把规则放进命名组，组的先后顺序在第一次出现名称时确定。普通声明中，未分层作者规则高于已分层规则，层间顺序相同的选择器不能靠增加类名跨越层；重要声明按相反方向处理层顺序。先用 `@layer reset, theme, components;` 声明顺序，再在三个层内写同一属性，最后新增一条未分层 `body .button` 观察结果，能看清层与特异性的边界。',
        '先定层序，再写规则',
      ],
      [
        '同层才轮到特异性与顺序',
        '来源、重要性、层叠层都相同后，浏览器才比较特异性；特异性也相同，则后出现的声明获胜，外部样式表与内联 style 的插入顺序会影响结果。不要把文件导入顺序当作唯一依据，构建工具可能合并或重排 CSS。做法是给冲突规则加固定层名，在 DevTools 查看规则来源文件和行号，再移动一条声明的前后位置，验证只有顺序变化时结果是否翻转。',
        '胜负是逐级比较的结果',
      ],
      [
        '建立可复查的层叠基线',
        '组件基线应先定义 reset、tokens、base、components、utilities 五层，并禁止随意使用 `!important`。每个组件只在自己层内处理默认态，跨组件覆盖进入明确的上层；父级只提供继承的字体与颜色，尺寸和边框由组件自身声明。验收时同时检查 Chrome 与 Firefox 的 Styles 面板，确认同一个 `data-state` 下没有来源不明的胜利声明，并保存冲突前后的计算值截图。',
        '让每条覆盖都有明确层级',
      ],
    ],
  },
  {
    name: css3Name(c0Stage, '选择器特异性与作用域'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '理解一条 CSS 声明由选择器、属性和值组成，并知道浏览器会保存匹配规则。',
    goal: '能计算常见选择器组合的特异性，区分 `:where()`、`:is()` 与 `:not()` 的参数计分规则，并用 `@scope` 限制组件样式的影响范围。',
    guidedPractice: '为同一张卡片编写 `#app .card`、`.card[data-featured]`、`:where(.card)` 和 `@scope (.card) to (.card__content)` 四组规则，逐组读取 DevTools 中显示的特异性，临时删掉 `:where()` 再观察胜负变化。',
    independentPractice: '把一个全局 `.title` 规则改造成组件作用域方案：使用数据属性根选择器、`:where()` 降低重置权重，并用 `@scope` 把正文排除在页眉样式之外。写出三条冲突测试断言并在两个浏览器核对。',
    commonErrors: [
      '把 `:where()` 当成普通类选择器计分，导致低权重重置意外覆盖组件声明。',
      '用内联样式或 `!important` 快速修补组件泄漏，却没有确认 `@scope` 的作用域边界。',
    ],
    sourceRefs: [
      'MDN CSS Specificity. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascade/Specificity',
      'W3C CSS Cascading and Inheritance Level 6. https://www.w3.org/TR/css-cascade-6/',
      'MDN @scope. https://developer.mozilla.org/en-US/docs/Web/CSS/@scope',
    ],
    steps: [
      [
        '特异性是三元组',
        '特异性通常按 ID、类和类型三个分量比较，例如 `#app` 是 `(1,0,0)`，`.card[data-featured]` 是 `(0,2,0)`，`article > h2` 是 `(0,0,2)`。它不按字符串长度计算，也不是四个独立的“权重分”；只有层叠前序阶段相同，三元组才参与决胜。用 DevTools 选中元素并查看 Styles 面板上方的 specificity 提示，再用两个只差一个类名的规则验证比较结果。',
        '按分量从左到右比较',
      ],
      [
        '函数伪类的计分边界',
        '`:is()`、`:not()`、`:has()` 本身不计分，取参数列表中最高的特异性；`:where()` 连参数一起归零，适合做不打扰业务规则的 reset。`nth-child()` 的 `of` 参数也会计入，而伪元素会在类型位之外贡献一个元素级分量。把同一组 `.card:is(.is-selected, #hero)` 与 `.card:where(.is-selected, #hero)` 并列，查看前者采用 ID 参数、后者完全失效的差异。',
        '函数参数可能抬高权重',
      ],
      [
        '低权重 reset 的用途',
        '元素默认边距、列表样式和标题字重适合放在低权重规则里，让组件的一两个类名即可覆盖。`@layer reset { :where(h1, h2, h3) { margin-block: 0 } }` 同时降低层优先级和选择器权重，因此不会追着业务选择器比拼。验证时在组件层写 `h2 { margin-block-start: 1rem }`，确认它能稳定生效，再移除 `:where()` 观察 reset 是否突然胜出。',
        'reset 不应与组件抢权重',
      ],
      [
        '作用域限制边界',
        '`@scope (.card) to (.card__content)` 把 `.card` 作为根，`.card__content` 作为下边界，根与边界之间的元素才匹配作用域规则。作用域邻近度只在特异性之后参与决胜，它不能让低来源规则越过 `!important`。先给嵌套卡片各写一条标题规则，再检查 DevTools 的作用域匹配，最后把边界选择器写错，确认内层卡片重新被污染。',
        '作用域解决隔离，不替代层叠',
      ],
      [
        '用浏览器能力检测兜底',
        '`@scope` 在旧浏览器中可能被整段忽略，因此组件仍需要可识别的根属性，例如 `[data-card]`，并为关键样式提供普通类选择器回退。使用 `CSS.supports("selector(:is(.a))")` 检查选择器能力，用固定浏览器矩阵验证新旧版本。最终检查三项：根外元素不受影响、内层边界不被误命中、删除作用域规则时回退样式仍能保持可读。',
        '隔离方案必须有降级路径',
      ],
    ],
  },
  {
    name: css3Name(c0Stage, '盒模型、逻辑属性与 box-sizing'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能使用 width、padding、border 和 margin 控制普通块级元素。',
    goal: '能解释 content-box 与 border-box 的尺寸差异，使用逻辑属性适配书写方向，并判断内边距过大时浏览器的实际盒尺寸。',
    guidedPractice: '创建两个宽度均为 `200px`、内边距均为 `24px`、边框均为 `2px` 的盒子，分别使用 `content-box` 与 `border-box`。在 DevTools Layout 面板记录内容区、padding、border 和 offsetWidth，再把页面改成 `direction: rtl` 对比 `margin-left` 与 `margin-inline-start`。',
    independentPractice: '为一个支持中英文与阿拉伯语的卡片编写只使用逻辑属性的尺寸方案，要求 `padding-block`、`border-inline-start` 和 `margin-inline` 在 `writing-mode: vertical-rl` 下仍对应正确视觉边，并用截图与计算值证明。',
    commonErrors: [
      '设置 `box-sizing: border-box` 后仍把 width 当作内容宽，忘记指定尺寸会包含 padding 与 border。',
      '混用 `border-inline-start` 与 `border-left`，当书写方向改变时后写的物理属性覆盖逻辑映射。',
    ],
    sourceRefs: [
      'MDN CSS Box Model. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_model',
      'W3C CSS Logical Properties and Values. https://www.w3.org/TR/css-logical-1/',
      'MDN box-sizing. https://developer.mozilla.org/en-US/docs/Web/CSS/box-sizing',
    ],
    steps: [
      [
        '两种盒尺寸的计算',
        '在 `box-sizing: content-box` 下，`width: 200px` 只约束内容区，实际边框盒宽度还要加左右 padding 与 border；切到 `border-box` 后，声明的 200px 包含内容区、padding 与 border。若左右 padding 合计已超过可用宽度，内容区不会被压成负数，浏览器会让边框盒超出声明值或触发溢出，所以小尺寸容器要同时检查 `getBoundingClientRect().width`。',
        'width 约束的对象并不相同',
      ],
      [
        '全局 border-box 的边界',
        '常见的 `*, *::before, *::after { box-sizing: border-box }` 让组件宽高更容易预测，但不会改变替换元素、表格布局和 `box-sizing: content-box` 显式规则的内部算法。高度 40px 的按钮仍可能因行高、min-height 或字体回退而变高。验收时同时读取 computed `box-sizing`、offsetWidth、offsetHeight 和内容滚动尺寸，不能只看 CSS 文件里的数字。',
        '声明尺寸不是最终尺寸',
      ],
      [
        '逻辑轴如何映射',
        '逻辑属性按 `writing-mode` 和 `direction` 映射到物理边：`inline-start` 在从左到右横排中对应左边，在从右到左时对应右边；`block-start` 在竖排中会改变方向。`padding-inline`、`margin-block` 和 `border-inline-end` 可以一次表达轴上的空间，不依赖页面永远横排。把父容器改成 `writing-mode: vertical-rl`，再对比计算样式中的映射结果即可验证。',
        '先认轴，再认屏幕方向',
      ],
      [
        '逻辑与物理属性冲突',
        '逻辑属性与物理属性最终都会映射到同一组盒模型长写属性，层叠时后出现或更高层级的声明胜出。例如先写 `border-inline-start-color: red`，再写 `border-left-color: blue`，横排从左到右时后者可能覆盖前者。团队应明确组件只用一组写法；迁移旧代码时按组件清单替换，并用 DevTools Computed 检查四个物理边最终值。',
        '最终只保留一套映射',
      ],
      [
        '尺寸验收写成测量表',
        '验收一个响应式卡片时，记录视口宽、内容宽、padding、border、`scrollWidth` 与 `clientWidth`，并分别测试 `ltr`、`rtl` 和竖排。目标是内容区非负、边框盒不超过父容器可分配宽度、逻辑边在方向变化后仍与预期一致。对固定尺寸控件再加 200% 页面缩放，确认文字放大后没有裁切或不可达的溢出内容。',
        '尺寸结论必须来自测量',
      ],
    ],
  },
  {
    name: css3Name(c0Stage, '长度、百分比、fr、min/max 与 clamp'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '知道 px、百分比和 rem 的基本写法，并能使用浏览器计算样式面板。',
    goal: '能按参照物选择 px、rem、ch、vw、百分比等长度，理解 `fr` 分配剩余空间、`minmax()` 设置轨道边界以及 `clamp()` 的三段计算。',
    guidedPractice: '在 Grid 容器中分别写 `1fr 2fr`、`minmax(120px, 1fr) minmax(0, 2fr)` 和 `repeat(3, minmax(80px, 1fr))`，拉宽窗口并记录每列使用宽度。再对标题使用 `clamp(1rem, 0.8rem + 1vw, 1.5rem)`，读取最小、当前和最大三档计算值。',
    independentPractice: '为一个仪表盘写出四条轨道：固定图标列、可收缩主列、最小 240px 的详情列和随内容出现的状态列。要求窄屏时通过 `minmax(0, 1fr)` 与断点避免横向溢出，并提交各轨道在 320、768、1440px 的实测宽度。',
    commonErrors: [
      '把 `fr` 当作百分比，忽略 gap、固定轨道和内容最小尺寸会先占用可用空间。',
      '在 `minmax(auto, 1fr)` 中放入长单词或宽表格，轨道被内容最小宽度撑破，误判为 Grid 失效。',
    ],
    sourceRefs: [
      'W3C CSS Values and Units Level 4. https://www.w3.org/TR/css-values-4/',
      'MDN CSS values and units. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_Values_and_Units',
      'W3C CSS Grid Layout Level 1. https://www.w3.org/TR/css-grid-1/',
    ],
    steps: [
      [
        '长度单位各有参照物',
        '`px` 是 CSS 像素，不等同于物理像素；`rem` 相对根元素字号，`em` 相对当前元素或其继承得到的字号；`ch` 近似数字 0 的宽度，适合限制阅读行宽；`vw` 相对视口宽，容器内部则应谨慎使用。选择单位前先问“这个值要随谁变化”。用 DevTools 修改根字号并读取 `getComputedStyle`，可以直接观察 rem 与 em 的差异。',
        '单位必须先确定参照物',
      ],
      [
        '百分比依赖包含块',
        '横向 `width: 50%` 通常相对包含块的内容宽计算，纵向 `height: 50%` 只有在包含块高度可确定时才有稳定结果；`padding-top: 10%` 也按包含块宽度计算，而不是高度。绝对定位元素的百分比还会受 inset 与包含块共同影响。验证时要查看包含块尺寸、父级高度声明和计算后的像素值，不能只看百分比字面量。',
        '百分比没有独立含义',
      ],
      [
        'fr 分配的是剩余空间',
        'Grid 的 `1fr 2fr` 先把 gap、固定轨道与其他不可伸缩轨道占用的空间扣除，再把剩余空间按份数分配；`fr` 的最小值默认可受内容最小尺寸影响。`minmax(0, 1fr)` 明确允许轨道缩到零，常用于表格和长文本列。把长字符串放进两种写法中，观察 `gridTemplateColumns` 和 `scrollWidth`，就能看到内容最小尺寸造成的差异。',
        'fr 有最小值，不一定能无限缩',
      ],
      [
        'minmax 与 clamp 的边界',
        '`minmax(180px, 1fr)` 表示轨道不窄于 180px，并把可用剩余空间分配给它的最大值；当所有最小轨道与 gap 之和超过容器，网格仍会溢出。`clamp(min, preferred, max)` 先计算中间值，再限制到上下界，浏览器在不同宽度下选择端点。检查 `getComputedStyle` 的实际值和容器 `scrollWidth`，避免最小轨道承诺超过视口，也避免字号上限阻碍用户放大。',
        '最小值也会制造溢出',
      ],
      [
        '先定约束再挑单位',
        '布局计算可以按三层推进：不可缩内容用 min-content 或固定最小值，弹性区域用 `minmax(0, 1fr)`，附加空间用 gap 或合理上限。把四条轨道在 320px 下从右到左删减，记录哪条轨道先触底、何时出现横向滚动，再在 1440px 检查是否留下过宽空白。最终验收同时比对截图和计算尺寸，不靠肉眼猜测。',
        '约束比魔法数值更稳定',
      ],
    ],
  },
  {
    name: css3Name(c0Stage, '溢出、换行、滚动容器与文字截断'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能设置元素宽度，并知道浏览器中存在内容区与滚动尺寸两类尺寸。',
    goal: '能区分 overflow 的裁切与滚动语义，选择 word-break、overflow-wrap、white-space 控制换行，并实现可验证的单行与多行截断。',
    guidedPractice: '制作三个 240px 宽容器，分别放入长 URL、连续中文和带空格的英文段落。依次尝试 `overflow-wrap: anywhere`、`word-break: break-all`、`white-space: nowrap` 与 `text-overflow: ellipsis`，记录 `clientWidth`、`scrollWidth`、可见行数和滚动位置。',
    independentPractice: '实现一个带固定表头的横向表格滚动区，要求键盘可聚焦、滚动条占位稳定、表头粘性、长单元格按单词换行而长 URL 可断行。用 Playwright 检查 `scrollWidth > clientWidth` 时容器仍可横向滚动。',
    commonErrors: [
      '只写 `text-overflow: ellipsis`，却没有 `white-space: nowrap`、受限宽度和 `overflow: hidden`，结果只裁切不显示省略号。',
      '把 `overflow: hidden` 当成彻底移除滚动，忽略了内容仍可通过代码或键盘滚动，造成不可见内容失焦。',
    ],
    sourceRefs: [
      'W3C CSS Overflow Level 3. https://www.w3.org/TR/css-overflow-3/',
      'MDN text-overflow. https://developer.mozilla.org/en-US/docs/Web/CSS/text-overflow',
      'MDN overflow-wrap. https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-wrap',
    ],
    steps: [
      [
        'overflow 先建立裁切语义',
        '`overflow: visible` 允许内容从盒子外绘制，`hidden` 裁切且通常仍建立滚动容器，`auto` 只在需要时显示滚动条，`scroll` 始终保留滚动能力。两个轴的 `visible` 与 `hidden` 组合会被浏览器协调成可计算的值。验收时读取 computed `overflow-x/y`、`scrollWidth` 与 `clientWidth`，再尝试 `scrollLeft = 50`，确认视觉裁切不等于内容消失。',
        '裁切与滚动不是同一件事',
      ],
      [
        '换行属性解决不同断点',
        '`overflow-wrap: break-word` 只在单词无法放入行内时允许断行，`anywhere` 还会影响最小内容尺寸；`word-break: break-all` 更激进，可能把正常英文单词从中间切断；`white-space: nowrap` 则禁止源码中的换行折叠。长 URL 先选 `overflow-wrap: anywhere`，正文优先保持正常词边界，再通过 `hyphens: auto` 与语言属性改善断词。',
        '按语言和内容选择断行策略',
      ],
      [
        '单行截断的完整条件',
        '经典单行省略需要 `overflow: hidden`、`white-space: nowrap`、`text-overflow: ellipsis`，并且元素实际可用宽度小于文本宽度。若父级是 Grid 或 Flex 项，还要处理 `min-width: auto` 导致的不收缩。检查 `scrollWidth > clientWidth` 与 computed `text-overflow`，同时保存悬停标题或可访问完整名称，避免视觉文本成为唯一信息来源。',
        '省略号需要受限的轴线',
      ],
      [
        '多行截断与可展开边界',
        '`display: -webkit-box`、`-webkit-line-clamp: 3` 和 `-webkit-box-orient: vertical` 是常见多行截断组合，`line-clamp` 的标准化仍在推进。它按行盒截断，遇到超长单词仍可能溢出，因此要配合 `overflow-wrap`。截断不是完整内容替代方案：保留原始文本的可访问名称，并提供展开动作；验收时检查 3 行、极窄容器和字体放大后是否仍保持可理解。',
        '多行截断要保留完整内容出口',
      ],
      [
        '滚动容器要有可操作边界',
        '横向滚动区可以设置 `overflow-x: auto`、`overscroll-behavior-inline: contain` 和 `scrollbar-gutter: stable`，但必须让键盘用户能把焦点移入。表格外层加 `tabindex="0"` 与可读的 `aria-label`，并避免用 `outline: none` 删除焦点。验证条件是键盘 Tab 可进入、方向键或 Shift 滚轮可浏览、`scrollWidth` 变化时滚动条占位不导致布局跳动。',
        '滚动区域也要纳入键盘路径',
      ],
    ],
  },
  {
    name: css3Name(c0Stage, '级联调试与组件样式基线'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '已完成本阶段前五课，能读取 DevTools 的 Styles、Computed 与 Layout 面板。',
    goal: '能建立有明确层序、低权重 reset、尺寸约束和可覆盖接口的组件样式基线，并用计算样式与截图验证覆盖结果。',
    guidedPractice: '为一个通知组件创建 `reset.css`、`tokens.css` 和 `notice.css`，按 `reset, tokens, base, components` 声明层序。用 DevTools 的 Computed 面板检查 padding、border、色值和字号，再临时插入一条未分层 `.notice` 规则，记录它如何改变层间胜负。',
    independentPractice: '为现有页面的按钮、输入框和卡片各写一份样式基线清单，包含默认态、尺寸下限、可继承属性、可覆盖 Token 和禁止使用 `!important` 的边界。用三条跨组件冲突用例证明样式不会泄漏。',
    commonErrors: [
      '没有固定层序，随后新增的文件位置改变导致同名规则胜负漂移。',
      '组件同时暴露大量物理尺寸与内部选择器，外部主题只能靠高特异性覆盖。',
    ],
    sourceRefs: [
      'MDN CSS Cascade and inheritance. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascade',
      'web.dev Learn CSS. https://web.dev/learn/css',
      'W3C CSS Cascading and Inheritance Level 5. https://www.w3.org/TR/css-cascade-5/',
    ],
    steps: [
      [
        '先固定层序再写规则',
        '基线文件第一行明确 `@layer reset, tokens, base, components, utilities;`，后续每段样式只进入对应层。层名首次出现顺序会固定组间优先级，因此不应散落在多个文件里重复猜顺序。把同一条按钮背景分别放进 base、components 和未分层规则，记录三层覆盖结果；再用构建后 CSS 检查顺序是否仍一致。',
        '层序需要成为架构约定',
      ],
      [
        'reset 只处理共同起点',
        '低权重 reset 用 `:where(*)`、`:where(button, input)` 统一 `box-sizing`、字体继承和 margin，不负责业务外观。这样组件只需一个类即可覆盖，不必反复增加选择器。验收时故意给 reset 增加 `/deep/` 类式的高权重规则，观察组件是否失去可覆盖性，再移除它恢复低权重。',
        'reset 的目标是少争夺',
      ],
      [
        '组件接口写成语义变量',
        '通知组件对外暴露 `--notice-surface`、`--notice-accent`、`--notice-padding`，内部尺寸与排版从这些变量派生。外部主题只设置变量，不直接改 `.notice__body`，组件即可在亮暗主题复用。用 `var(--notice-accent, currentColor)` 提供回退，并测试变量为空、非法色值和未定义三种情况下的可读性。',
        '变量是组件与主题的契约',
      ],
      [
        '用计算样式验证覆盖',
        '完成视觉检查后，读取 `getComputedStyle` 中的 `padding-block`、`border-inline-start-width`、`color` 与 `font-size`，并比对 DevTools 面板显示的实际来源。计算值能揭示逻辑属性映射和继承结果，截图能发现布局与绘制问题，两者缺一不可。把验证结果写进组件清单，后续改 Token 时可直接复跑。',
        '样式结论要有两层证据',
      ],
      [
        '补齐组件冲突用例',
        '至少准备四个用例：同名类跨组件不互相污染、父级字号改变时只有继承属性变化、外部主题变量能覆盖组件默认值、未定义变量时回退仍可读。每个用例记录输入选择器、层位置、预期 computed 值和失败截图。通过者才算组件基线稳定，后续新增状态只能扩展接口，不能靠提高选择器权重修补。',
        '冲突用例是基线的护栏',
      ],
    ],
  },
];

// ── C1 Flex、Grid 与页面布局 ─────────────────────────────────────────────────
const c1Stage = 'Flex、Grid 与页面布局';

export const HANDWRITTEN_CSS3_C1_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c1Stage, 'Flex 主轴、交叉轴、伸缩与换行'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能设置块级元素的宽高、padding 和 gap，并知道内容存在最小宽度。',
    goal: '能判断 Flex 主轴与交叉轴，使用 grow、shrink、basis 分配空间，并处理换行、自动外边距和内容最小尺寸造成的收缩失败。',
    guidedPractice: '为一条工具栏编写 `display: flex; gap: 12px; flex-wrap: wrap`，给搜索框设置 `flex: 1 1 240px`，给按钮设置 `flex: 0 0 auto`。逐步缩小容器，记录搜索框何时换行、哪些项目缩小、`flex-basis` 与最终宽度各是多少。',
    independentPractice: '实现一个包含图标、可截断标题、状态标签和操作按钮的列表项，要求标题可收缩、标签不换行、按钮触控宽度稳定。交付 320px 与 1024px 的计算宽度、溢出情况和键盘焦点截图。',
    commonErrors: [
      '把 `flex: 1` 只理解成“占满”，忽略展开后是 `1 1 0%` 以及内容最小尺寸仍可能阻止收缩。',
      '给项目设置百分比 `flex-basis` 却没确认容器尺寸是否可确定，导致内容宽度与预期不同。',
    ],
    sourceRefs: [
      'W3C CSS Flexible Box Layout Level 1. https://www.w3.org/TR/css-flexbox-1/',
      'MDN Basic concepts of flexbox. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_flexible_box_layout/Basic_concepts_of_flexbox',
      'MDN flex. https://developer.mozilla.org/en-US/docs/Web/CSS/flex',
    ],
    steps: [
      [
        '主轴由书写方向决定',
        '`display: flex` 建立 Flex 容器，`flex-direction: row` 把主轴的起点放在行内起点，`column` 则把主轴转到块轴，`writing-mode` 和 `direction` 还会继续改变起止方向。`justify-content` 沿主轴分配剩余空间，`align-items` 处理单行交叉轴。把同一个容器从 `row` 改为 `column`，观察按钮顺序、自动外边距方向和滚动轴是否同时变化。',
        '先判断轴，再选择对齐属性',
      ],
      [
        'grow、shrink、basis 分工',
        '`flex-grow` 分配剩余空间，`flex-shrink` 决定空间不足时如何压缩，`flex-basis` 提供伸缩前的基准尺寸。`flex: 1 1 0` 让多个项目从零基准开始平分剩余空间，`flex: 0 0 auto` 则保持内容基准且不伸缩。验收时在 DevTools 读取 used flex 值和项目最终宽度，逐个改用 `auto`、`0` 与固定像素基准，确认空间变化符合预期。',
        '基准、增长和收缩是三件事',
      ],
      [
        '换行会生成新行',
        '`flex-wrap: wrap` 允许项目进入新行，`align-content` 才控制多行之间的交叉轴分布；单行时 `align-content` 通常没有可分配空间。换行判定使用每个项目的假设主尺寸，包含 padding、border 与最小内容约束，所以 `min-width: auto` 会让长单词阻止压缩。检查每行项目数量和 `offsetTop`，可以确认换行发生在哪个断点。',
        '单行与多行使用不同对齐轴',
      ],
      [
        '自动外边距吸收自由空间',
        '在 Flex 项目上设置 `margin-inline-start: auto`，剩余空间会优先分给自动外边距，从而把后续项目推到主轴末端；这不同于 `justify-content: space-between` 对所有项目分散空间。若容器没有剩余空间，自动外边距退化为零。用一个品牌图标与两个操作按钮验证，当两个按钮都加自动外边距或只剩零宽时，位置会如何改变。',
        '自动外边距用于单个项目定位',
      ],
      [
        '收缩失败要查最小尺寸',
        'Flex 项目默认 `min-width: auto`，其中的长文本、宽图片或不可换行标签会形成内容最小值，即使 `flex-shrink` 很大也无法继续缩小。让标题容器设置 `min-width: 0`，再在内部文本上使用溢出与换行策略；不要给父级随意写 `overflow: hidden` 掩盖问题。最终同时检查 `scrollWidth <= clientWidth`、按钮未变形、焦点轮廓未被裁切。',
        '允许收缩先从 min-width 入手',
      ],
    ],
  },
  {
    name: css3Name(c1Stage, 'Grid 轨道、minmax、自动放置与区域'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '掌握 Flex 容器与项目的基本写法，并理解 `fr` 表示剩余空间份数。',
    goal: '能定义 Grid 的显式与隐式轨道，使用 `repeat()`、`minmax()` 和命名区域构建二维布局，并识别自动放置与 dense 排列带来的阅读顺序问题。',
    guidedPractice: '创建三列网格，先写 `repeat(3, 1fr)`，再改成 `repeat(auto-fit, minmax(220px, 1fr))`，记录列数与空隙变化。随后用 `grid-template-areas` 排出页眉、侧栏、主内容、页脚，在 900px 以下改为单列，并在 DevTools Grid 覆盖层查看轨道边界。',
    independentPractice: '为一张包含标题、筛选栏、内容区和分页的后台页面设计 Grid。要求显式声明主要轨道、给隐式行设置合理 `grid-auto-rows`、用区域名表达页面结构，并证明在内容增多时新增项目不会挤坏侧栏。',
    commonErrors: [
      '只声明列轨道却放入超过列数的项目，隐式行按内容撑高后仍误以为布局尺寸固定。',
      '使用 `grid-auto-flow: dense` 填补空洞，导致 DOM 阅读顺序与视觉顺序不一致。',
    ],
    sourceRefs: [
      'W3C CSS Grid Layout Level 1. https://www.w3.org/TR/css-grid-1/',
      'MDN Grid layout. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout',
      'MDN grid-template-areas. https://developer.mozilla.org/en-US/docs/Web/CSS/grid-template-areas',
    ],
    steps: [
      [
        '显式轨道与隐式轨道',
        '`grid-template-columns` 和 `grid-template-rows` 只定义明确写出的轨道；项目超出这些轨道时，浏览器按 `grid-auto-columns`、`grid-auto-rows` 创建隐式轨道。隐式行默认按内容自动定高，可能让页面比预估更高。用五个项目放入两列两行网格，第三个之后的位置会进入隐式行；在 Layout 面板查看行列线编号，再为 `grid-auto-rows: minmax(80px, auto)` 验证高度变化。',
        '新增项目会生成隐式轨道',
      ],
      [
        'minmax 控制轨道上下界',
        '`minmax(220px, 1fr)` 表示列至少 220px，剩余空间足够时最多扩展到一份弹性空间；`repeat(auto-fit, ...)` 会先算出能容纳的轨道数，再把剩余轨道合并，`auto-fill` 则保留空轨道。容器宽度不足最小轨道与 gap 之和时仍会溢出。将 320px 容器与 220px 最小列对照，记录 `gridTemplateColumns` 的实际值和页面 `scrollWidth`。',
        '自动列数也受最小轨道限制',
      ],
      [
        '自动放置遵循书写顺序',
        '没有明确位置的 Grid 项目按行或列自动放置，默认 `grid-auto-flow: row`，可用 span 扩展项目占位。`dense` 会回填前面留下的空洞，视觉上更紧凑，却可能让键盘顺序与 DOM 顺序错位。给一个跨两列卡片与多个单项混合布局，分别在 row、column、dense 下记录位置编号；交互组件优先保持 DOM 与视觉顺序一致。',
        '紧凑布局不能牺牲阅读顺序',
      ],
      [
        '区域名表达页面结构',
        '`grid-template-areas` 用二维字符串直接描述页眉、侧栏、主内容、页脚的关系，每个项目通过 `grid-area` 绑定名称。区域不能形成非矩形整体，也不应借区域名隐藏语义结构；HTML 仍使用 header、nav、main、aside、footer。改窄容器时把模板改成单列，并用 `grid-column` 清理遗留定位，再用截图确认没有空轨道。',
        '区域名表达意图，HTML 表达语义',
      ],
      [
        '二维布局做尺寸验收',
        '验收 Grid 页面要同时记录列模板、行模板、gap、容器宽和内容最小宽。测试四种输入：正常内容、超长标题、空状态、数量翻倍。目标是轨道按约束分配、项目不互相覆盖、DOM 顺序可通过键盘验证、隐式行不会把固定操作栏挤出视口。对可滚动区域再加 `min-width: 0` 与明确 overflow。',
        '用内容压力测试轨道承诺',
      ],
    ],
  },
  {
    name: css3Name(c1Stage, '定位、粘性、层级与包含块'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能使用 padding、margin 和固定宽度安排页面，并对浏览器如何绘制层叠有初步认识。',
    goal: '能确定 absolute、fixed、sticky 的包含块与滚动参照，识别创建层叠上下文的属性，并解释 z-index 为什么没有按预期生效。',
    guidedPractice: '制作三层卡片：外层 `position: relative`，中间层 `transform: translateZ(0)`，内部提示框 `position: absolute; z-index: 10`。依次删除 transform、给外层添加 `isolation: isolate`、把提示框改为 fixed，记录包含块、位置和层叠结果。',
    independentPractice: '实现一个带粘性表头、固定工具栏和绝对定位徽标的页面，要求工具栏不遮挡安全区、表头只在滚动容器内粘住、徽标不被卡片裁切。保存每一层 `offsetParent`、位置与焦点可见性证据。',
    commonErrors: [
      '给 static 元素设置 `z-index`，却因为元素不参与对应层叠上下文而没有得到预期层级。',
      '在祖先上使用 `overflow: hidden` 或较短高度，sticky 元素随祖先边界离开视口，被误判为浏览器不兼容。',
    ],
    sourceRefs: [
      'W3C CSS Positioned Layout Level 3. https://www.w3.org/TR/css-position-3/',
      'MDN position. https://developer.mozilla.org/en-US/docs/Web/CSS/position',
      'MDN Stacking context. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_positioned_layout/Understanding_z-index/Stacking_context',
    ],
    steps: [
      [
        '四种定位的参照不同',
        '`relative` 先保留原布局位置再偏移，`absolute` 脱离普通流并相对最近的定位祖先或某些变换祖先定位，`fixed` 通常相对视口，`sticky` 先按普通流排布再在滚动阈值内粘住。包含块会受 `position`、`transform`、`contain` 等属性共同影响。逐个修改祖先并读取 DevTools 的 offsetParent 与盒位置，能避免凭视觉猜参照物。',
        '定位前先确认包含块',
      ],
      [
        'sticky 同时受两侧约束',
        '`position: sticky` 需要至少一个 `top`、bottom、left 或 right 阈值，粘住范围受最近滚动容器与父元素边界限制。祖先 `overflow: hidden` 会改变滚动参照，父元素高度不足也会提前结束粘性。给表头设置 `top: 0`，滚动到父容器底部时观察它离开视口，再调整父级高度和 overflow 验证原因。',
        'sticky 不会逃出祖先盒子',
      ],
      [
        'z-index 只在层叠上下文内比较',
        '`z-index` 的整数只在同一层叠上下文中排序，子元素再大的数值也不能越过另一个上下文中的祖先整体。`position` 配合非 auto 的 z-index、`transform`、`filter`、`opacity` 小于 1、`isolation: isolate` 都可能建立上下文。用 DevTools Layers 或绘制顺序实验定位上下文，再决定统一层名与数值。',
        '先找上下文，再调数值',
      ],
      [
        '浮层的两种定位策略',
        '普通 tooltip 可以用 absolute 依附定位祖先，但祖先的裁切与 transform 会影响它；模态对话框更适合进入 top layer，由 `dialog.showModal()` 或 popover 机制处理顶层绘制与焦点。不要用一个极高 `z-index` 同时在所有组件中抢顶层。验收包含祖先 overflow、滚动、两个浮层重叠与 Escape 关闭四个场景。',
        '顶层问题需要顶层机制',
      ],
      [
        '定位布局做回归核对',
        '每个定位元素记录参照祖先、初始位置、滚动 300px 后位置、父级裁切结果和键盘焦点是否仍可见。固定操作区使用 `inset-block-end` 与安全区变量，粘性表头不能遮住首行，浮层不能被按钮的 overflow 裁掉。用截图对比与脚本读取 `getBoundingClientRect()`，定位问题不能只靠肉眼观察。',
        '滚动前后都要验证位置',
      ],
    ],
  },
  {
    name: css3Name(c1Stage, '侧栏、工具栏、表格与卡片布局'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能独立编写 Flex 与 Grid 的基本布局，并理解滚动容器的 `clientWidth` 与 `scrollWidth`。',
    goal: '能把后台壳层拆成侧栏、工具栏、内容区、表格和卡片，分别选择一维或二维布局，并为每个区域建立可收缩的内容边界。',
    guidedPractice: '用 `grid-template-columns: minmax(220px, 280px) minmax(0, 1fr)` 搭出侧栏与内容区，在内容区用 Flex 排工具栏，再在表格外增加 `overflow-x: auto`。把侧栏文字换成长单词、表格增加八列，记录哪一层先溢出以及最终滚动位置。',
    independentPractice: '完成一个包含导航、筛选、指标卡、数据表和分页的后台页面骨架。每个区域必须说明为何使用 Flex 或 Grid，提交宽度 320、768、1440px 下的截图和 `scrollWidth` 检查结果。',
    commonErrors: [
      '侧栏使用固定 300px 并在窄屏保留，主内容区被压到负空间后出现整页横向滚动。',
      '表格通过缩小字体强行塞进容器，单元格可读性和触控目标同时下降。',
    ],
    sourceRefs: [
      'MDN CSS layout cookbook. https://developer.mozilla.org/en-US/docs/Web/CSS/Layout_cookbook',
      'MDN CSS Grid layout. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout',
      'MDN CSS table display. https://developer.mozilla.org/en-US/docs/Web/CSS/display',
    ],
    steps: [
      [
        '壳层用 Grid 固定列关系',
        '应用壳通常是二维关系，Grid 的列轨道能明确区分侧栏与主内容：`grid-template-columns: minmax(220px, 280px) minmax(0, 1fr)`，再让主内容 `min-width: 0`。侧栏可以随容器缩到 220px，主区允许收缩到零以上并自行滚动。把窗口按 240px 递减，记录侧栏和主区的实际宽度，确认整页没有多余横向滚动。',
        '壳层先确定列，不靠绝对定位',
      ],
      [
        '工具栏优先一维排列',
        '工具栏、筛选按钮和分页条目通常沿一条轴工作，Flex 更直接：`display: flex; flex-wrap: wrap; gap: 8px`。搜索框可以 `flex: 1 1 240px; min-width: 0`，操作按钮保持 `flex: none`。若工具栏有第二行固定区域，再考虑 `grid-template-columns: auto 1fr auto`。验证按钮文字放大后整行换行，而不是互相覆盖。',
        '一维关系交给 Flex',
      ],
      [
        '卡片由内容约束尺寸',
        '指标卡可用 `grid-template-columns: repeat(auto-fit, minmax(220px, 1fr))`，卡片内部再将标题、数值和辅助文字用 Grid 行排列。不要给每张卡写死高度；用 `min-block-size`、`gap` 和 `align-content` 保证短内容整齐，长内容不会遮住操作区。用一条超长说明与一张空图测试卡片，确认文字和按钮都在盒内。',
        '卡片高度由内容和下限共同决定',
      ],
      [
        '表格使用独立滚动边界',
        '数据表仍是语义 table，外层用 `overflow-x: auto`，并让滚动器可聚焦；`table-layout: fixed` 适合列宽已知的表格，否则自动布局会按内容计算最小宽。给 `th` 设置 `position: sticky; top: 0` 时，要确认滚动参照是同一个外层。验收第 1 列、主操作列和超长单元格，确认滚动表头与正文对齐。',
        '表格滚动不要放大整页',
      ],
      [
        '区域边界写进验收',
        '组合页面检查四件事：页面只在预期容器滚动、每个区域都有可收缩的最小宽度、工具栏与分页不因文字变长重叠、表格列不会被卡片圆角或 overflow 裁掉。用 320px 截图看单手操作顺序，用 1440px 检查空白是否被合理分配。把发现的问题定位到具体轨道或子项，而不是给整个页面加 `overflow: hidden`。',
        '组合布局要逐层定位溢出点',
      ],
    ],
  },
  {
    name: css3Name(c1Stage, '内容最小宽度和横向滚动边界'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '理解 `min-content`、`max-content` 的基本含义，并能用 DevTools 检查元素盒尺寸。',
    goal: '能定位内容最小宽度来自哪个后代，使用 `min-width: 0`、`minmax(0, 1fr)` 和明确的滚动容器把横向溢出限制在预期区域。',
    guidedPractice: '构造 Grid 主列、Flex 行、长 URL、宽图片和固定宽度按钮，逐步把父级 `min-width` 改成 0，使用 DevTools 找出每个阶段仍把容器撑大的元素。给表格外层加滚动，记录修改前后 documentElement 与 table 的 `scrollWidth`。',
    independentPractice: '修复一个 390px 手机宽度下整页横向滚动的页面。要求不删除内容、不缩小字体、不隐藏真实操作，通过换行、轨道约束和局部滚动解决，并写出每一层的最小内容来源。',
    commonErrors: [
      '只给最内层文字加 `overflow: hidden`，中间 Flex 或 Grid 项仍按内容最小尺寸撑大外层。',
      '使用 `100vw` 宽度再加滚动条，导致实际可视宽度小于元素宽度并永久出现水平滚动。',
    ],
    sourceRefs: [
      'MDN min-width. https://developer.mozilla.org/en-US/docs/Web/CSS/min-width',
      'W3C CSS Sizing Level 3. https://www.w3.org/TR/css-sizing-3/',
      'MDN Overflow. https://developer.mozilla.org/en-US/docs/Web/CSS/overflow',
    ],
    steps: [
      [
        '先理解内容最小尺寸',
        '`min-content` 是元素在不发生不必要断行时能达到的最小宽，长单词、图片固有宽和 `white-space: nowrap` 都会抬高它；`max-content` 则按尽量不换行的内容宽计算。普通 Grid 轨道与 Flex 项的 automatic minimum size 会把这些尺寸带进布局。用 `width: min-content` 和 DevTools 盒模型逐个查看子元素，才能找到真正的撑宽来源。',
        '溢出总要有一个内容来源',
      ],
      [
        '逐层解除自动最小宽度',
        'Flex 项常需 `min-width: 0`，Grid 轨道常需 `minmax(0, 1fr)`，可滚动子项还需 `min-inline-size: 0`。这些声明不是全局修复药，只有确实允许该区域压缩时才使用，否则按钮和图片会被压坏。每次只改一个容器，重新读取 `scrollWidth` 和可见区，确认原来整页的滚动转移到预期表格或代码块内。',
        '允许压缩需要逐层授权',
      ],
      [
        '为长内容选择断行策略',
        'URL、代码标识符与连续中文不应一律使用 `word-break: break-all`，优先在正文容器使用 `overflow-wrap: anywhere`，在要求字符等宽的代码块中允许局部滚动。图片设置 `max-width: 100%; height: auto`，但固定图表仍可能需要外层滚动。把每个候选策略应用到同一段内容，比较行数与断词可读性。',
        '断行与滚动是两条不同策略',
      ],
      [
        '容器宽度不要混用视口单位',
        '设置 `width: 100vw` 时可能包含滚动条宽度，再用 `padding` 和 `border` 会进一步超出视口。主布局通常用 `width: auto` 交给包含块，确需视口宽度时用 `100%` 配合正常文档流，并注意 `box-sizing`。测试有、无滚动条两种状态，读取 `innerWidth`、`clientWidth` 与元素 rect，避免切换页面时横向滚动条忽隐忽现。',
        '视口宽不等于可用内容宽',
      ],
      [
        '局部滚动仍要可操作',
        '把溢出限制到表格或代码块后，滚动器应能通过键盘获得焦点，左右滚动不会把整页带走，滚动条也不会遮住最后一列。使用 `overscroll-behavior-inline: contain` 限制链式滚动，给滚动器可读名称，并检查在 200% 缩放下仍可达最后一列。最终以 `documentElement.scrollWidth === documentElement.clientWidth` 作为整页无横向溢出证据。',
        '溢出要被限制且仍可到达',
      ],
    ],
  },
  {
    name: css3Name(c1Stage, '响应式后台页面布局实验'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '已完成本阶段前五课，能分别使用 Flex、Grid 和滚动容器处理一维与二维关系。',
    goal: '能对同一后台页面比较 Flex 与 Grid 实现，选择与内容关系匹配的方案，并在 320、768、1024、1440px 四个宽度完成布局验收。',
    guidedPractice: '为同一份导航、工具栏、指标卡和数据表编写 Flex 版与 Grid 版壳层，每个版本只改布局属性。用浏览器响应式模式依次切到四个宽度，记录侧栏位置、卡片列数、工具栏换行、表格滚动以及整页横向溢出。',
    independentPractice: '选取较优方案完成可运行页面，补充键盘顺序、空状态、超长标题和 200% 缩放测试。交付一张比较表，说明哪些区域保留 Grid，哪些区域改为 Flex，以及遇到内容压力时如何收缩。',
    commonErrors: [
      '为了追求统一而在所有层级使用 Grid，工具栏和简单列表因此产生多余轨道约束。',
      '只在 1440px 检查视觉效果，没有验证 320px 下触控操作顺序与表格滚动入口。',
    ],
    sourceRefs: [
      'MDN CSS layout cookbook. https://developer.mozilla.org/en-US/docs/Web/CSS/Layout_cookbook',
      'web.dev Learn CSS layout. https://web.dev/learn/css/layout',
      'MDN Responsive design. https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design',
    ],
    steps: [
      [
        '先画布局关系再选工具',
        '壳层同时存在侧栏与主内容的二维关系，也有一行通知与按钮的一维关系。用 Grid 描述主区域行列，用 Flex 描述工具栏内部，是职责分工而不是二选一。把页面线框分成区域，在每条关系旁标注“二维轨道”或“单轴排列”，再看实现是否与标注一致。布局工具应服从关系，不为统一而统一。',
        '二维用 Grid，一维用 Flex',
      ],
      [
        '定义四个宽度档位',
        '在 320px 优先单列与局部滚动，768px 允许两列卡片，1024px 出现侧栏与主区，1440px 只扩大内容留白而不无限拉宽阅读行。每档记录页面可用宽、侧栏宽、卡片列数、表格可见列和主要操作位置。断点来自内容需求，不照搬设备名称；观察卡片何时挤压、表格何时不可读，再确定切点。',
        '断点由内容压力产生',
      ],
      [
        '内容压力取代样例填充',
        '给标题加入 40 个字符、给表格加入空值、给指标卡加入两位与七位数字、给工具栏加入最长按钮文案。检查 min-content 是否撑破轨道、数字是否跳动、按钮是否仍能点击。用 `font-variant-numeric: tabular-nums` 有助数字对齐，但真正稳定仍需要列宽和容器约束。',
        '样例内容不能只选短句',
      ],
      [
        '按阅读与操作顺序验收',
        '关闭鼠标后从页首按 Tab，记录焦点是否先经过跳转链接、主导航、工具栏、表格滚动器与分页。视觉上的侧栏若在 DOM 中排在主内容之后，键盘用户会被迫跳过正文。必要时调整源顺序而不用 `order` 反转交互元素；装饰顺序可以视觉重排，操作路径必须保持可预测。',
        '视觉顺序要服从键盘路径',
      ],
      [
        '生成比较结论与回归基线',
        '最终报告包含 Flex 与 Grid 版的截图、各档宽度尺寸、滚动器矩形、超长内容结果和键盘路径。选择依据应说明维护成本与失败边界，例如“主壳用 Grid 固定列，工具栏用 Flex 自动换行，表格仅在自身横向滚动”。把四个宽度写进自动化截图任务，后续改动用同一份内容数据复跑。',
        '比较结果要能复跑',
      ],
    ],
  },
];

// ── C2 响应式、容器查询与移动布局 ───────────────────────────────────────────
const c2Stage = '响应式、容器查询与移动布局';

export const HANDWRITTEN_CSS3_C2_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c2Stage, '视口、媒体查询与内容断点'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能编写基础响应式页面，并在浏览器设备模式中切换视口宽度。',
    goal: '能区分布局视口、视觉视口与 CSS 像素，使用媒体查询的范围语法和输入能力条件，并依据内容压力而不是设备型号设置断点。',
    guidedPractice: '在页面中同时写 `@media (width >= 48rem)`、`@media (pointer: coarse)` 和 `@media (prefers-reduced-motion: reduce)`，用 `matchMedia()` 记录匹配状态。逐步拉宽页面并删除卡片内容，记录布局应在哪一刻变化，比较设备断点与内容断点的差异。',
    independentPractice: '为一张课程卡设置两个断点：标题开始不可读时改为上下布局，操作按钮开始拥挤时改为换行。提交每个断点的内容测量依据、匹配条件与 320、768、1440px 截图。',
    commonErrors: [
      '只按 375、768、1440 等设备宽度写断点，内容或侧栏变化后条件立刻失真。',
      '把 `pointer: coarse` 当成触屏设备的完整判断，忽略混合输入设备与外部鼠标。',
    ],
    sourceRefs: [
      'W3C Media Queries Level 5. https://www.w3.org/TR/mediaqueries-5/',
      'MDN Using media queries. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_media_queries/Using_media_queries',
      'MDN Viewport concepts. https://developer.mozilla.org/en-US/docs/Web/CSS/Viewport_concepts',
    ],
    steps: [
      [
        '先区分三类视口',
        '布局视口决定 CSS 布局可用尺寸，视觉视口会随双指缩放改变，理想视口则由移动端 meta viewport 影响。页面必须声明 `width=device-width, initial-scale=1`，否则手机可能先按更宽的布局视口排版再缩放。`100vw` 仍可能包含滚动条，不总等于可见内容宽。通过 DevTools 的屏幕尺寸、视觉视口缩放与 `innerWidth` 三项对照，避免混用概念。',
        '布局宽不等于看得见的宽',
      ],
      [
        '媒体查询支持范围写法',
        '现代查询可直接写 `@media (width >= 48rem) and (width < 72rem)`，也可用 min-width 与 max-width 组合。媒体查询里的 `rem` 基于浏览器初始字号或用户默认设置，不会跟随页面根元素后来修改的 font-size。用 16px 与调整浏览器默认字号两种环境验证匹配结果，能看出根样式与媒体查询参照的差异。',
        '查询条件的参照值也要确认',
      ],
      [
        '输入能力是独立条件',
        '`hover: hover` 表示主输入设备支持悬停，`pointer: coarse` 强调粗略指针，`any-pointer` 则考虑所有输入设备。触控笔记本可能同时具备鼠标与触屏，因此不能把粗指针直接等同为手机。`prefers-reduced-motion`、`prefers-contrast` 和 `forced-colors` 是用户偏好，应提供等价体验，不应改变业务结果。',
        '设备宽度无法代表输入能力',
      ],
      [
        '让内容决定切点',
        '把卡片宽度从 420px 逐步缩到 240px，记录标题换行数、按钮是否拥挤、图像是否压扁，找到首次失效的内容宽度，再把对应视口断点写回样式。断点评测用真实最长文案和空状态，不只使用短标题。文档里记录“容器或内容在多少像素失效”，比记录设备名称更能解释未来改动。',
        '断点服务于内容约束',
      ],
      [
        '组合查询与回退路径',
        '响应式布局要覆盖宽屏、窄屏、横屏、200% 缩放和减少动态效果，不能只交换 `display`。用 `@supports` 为容器查询或新单位提供回退，用 `matchMedia` 在运行时记录实际条件。每次发布保存一张条件对照表，确认未命中的查询不会隐藏关键操作，也不会让页面只在模拟器里通过。',
        '每个查询都要有未命中状态',
      ],
    ],
  },
  {
    name: css3Name(c2Stage, '容器查询与组件自适应'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '能写媒体查询，并把组件拆成独立的 HTML 结构与 CSS 类。',
    goal: '能为组件声明查询容器，使用 `@container` 与 `cqi` 根据父容器宽度改变组件布局，并理解容器类型、命名和包含关系对查询的影响。',
    guidedPractice: '把同一张卡片分别放进 280px 侧栏与 720px 主区域，卡片根设置 `container-type: inline-size; container-name: card`，再用 `@container card (width >= 480px)` 切换横排。读取容器宽度、卡片的 `cqw` 计算值和实际布局，确认同一组件在不同容器中表现不同。',
    independentPractice: '为一个表格组件编写宽容器与窄容器两套结构：宽时显示列头，窄时变为定义列表。查询必须由外层命名容器驱动，组件在不支持容器查询的浏览器中保留媒体查询回退。',
    commonErrors: [
      '在组件自身写查询却期待匹配自己，忘记 `@container` 只匹配祖先查询容器。',
      '给容器设置 `container-type: size` 后依赖内容自动撑高，结果块轴尺寸被包含并碰撞出失败布局。',
    ],
    sourceRefs: [
      'W3C CSS Containment Module Level 3. https://www.w3.org/TR/css-contain-3/',
      'MDN CSS container queries. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries',
      'web.dev Container queries. https://web.dev/articles/cq-stable',
    ],
    steps: [
      [
        '容器查询改变参照对象',
        '媒体查询依据视口或设备能力，容器查询依据最近匹配的祖先查询容器。组件放进不同栏位时，能否切换布局应由该栏实际宽度决定，而不是整个页面宽度。把同一卡片在侧栏与主区并排显示，记录两边容器宽和查询命中结果，可以直接看出组件级响应式的价值。',
        '组件看父容器，不看整张屏幕',
      ],
      [
        '声明 inline-size 容器',
        '`container-type: inline-size` 让容器在行内轴建立尺寸包含，子元素排版不再反向撑大该轴，同时提供宽度查询；`container-name` 给容器增加名字，避免匹配到更近但无关的祖先。一般只需查询宽度时用 inline-size，不要默认使用 size，因为 size 同时包含块轴尺寸，可能让容器高度不再由内容决定。',
        '先选单轴包含，再写查询',
      ],
      [
        '查询单位跟随容器',
        '在容器内部，`cqi` 表示行内容器的 1%，`cqw` 是容器宽，`cqh` 是容器高，`cqmin` 与 `cqmax` 取对应较小或较大值。用 `padding-inline: clamp(1rem, 4cqi, 2rem)` 可以让间距随组件变化，但字号仍要保持可读下限。读取 `getComputedStyle` 的实际值和容器尺寸，避免容器未声明时单位回退成视口相关结果。',
        '容器单位只对查询容器有意义',
      ],
      [
        '查询位置与边界',
        '`@container card (width >= 30rem)` 的规则只作用于满足条件的容器后代，容器自身不能匹配自己的查询；嵌套容器会让最近祖先优先。若组件内部还有独立卡片容器，外层查询可能被内层截断。用 DevTools 的 Container 提示和 DOM 层级检查查询目标，再给每个容器命名，减少无关祖先干扰。',
        '最近容器先于命名意图',
      ],
      [
        '支持检测与降级',
        '使用 `@supports (container-type: inline-size)` 覆盖增强布局，并为旧浏览器保留媒体查询或流式布局。验收三种宽度：300px 容器保持纵向、520px 切换横排、760px 限制图像比例；再删除查询支持模拟回退。组件不依赖某一查询而失去主要操作，才可进入共享组件库。',
        '增强布局必须有普通流回退',
      ],
    ],
  },
  {
    name: css3Name(c2Stage, '流式字体、行高与阅读宽度'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能使用 rem、em 和百分比设置文字，并理解字体加载会改变行盒高度。',
    goal: '能建立随可用空间平滑变化但受上下界约束的字号与间距，使用无单位行高和 ch 控制阅读宽度，并验证字体缩放与长文排版。',
    guidedPractice: '为正文设置 `font-size: clamp(1rem, 0.95rem + 0.2vw, 1.125rem)`、`line-height: 1.6`、`max-inline-size: 68ch`，为标题设置更紧的行高。分别在 320px、1440px、200% 缩放和较长中文段落中记录每行字符数、行高与页面溢出。',
    independentPractice: '为一篇含标题、摘要、正文、注释和表格的文章建立排版系统，要求正文可读宽度稳定、标题不遮住下一段、数字列对齐、长单词不把页面撑开，并提交浏览器放大后的截图。',
    commonErrors: [
      '把行高写成固定 px，用户放大字体后行盒不增长，文字互相重叠。',
      '流式字号没有最小值或在窄屏继续使用较大的 vw 系数，文字在小屏被压得过小。',
    ],
    sourceRefs: [
      'MDN clamp. https://developer.mozilla.org/en-US/docs/Web/CSS/clamp',
      'MDN line-height. https://developer.mozilla.org/en-US/docs/Web/CSS/line-height',
      'WCAG 2.2 Text Resizing. https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html',
    ],
    steps: [
      [
        '字号需要上下界',
        '`clamp()` 接收最小值、首选值和最大值，浏览器先计算中间表达式，再限制到边界内；`min()` 与 `max()` 也可组合同类逻辑。流式字体的首选值要保留 rem 成分，避免完全跟随视口而忽视用户字号，最小端仍应接近正文可读大小。读取 computed font-size 并切换浏览器默认字号，确认用户偏好没有被覆盖。',
        '平滑变化不等于无限缩放',
      ],
      [
        '无单位行高随字号变化',
        '`line-height: 1.5` 用无单位倍数计算，子元素继承的是倍数而不是某个固定像素值，因此字号变化后行距可继续扩展；固定 `24px` 则不会。正文通常需要比标题更大的相对行高，长段落还要考虑字体 x-height 与中文行盒。用同一正文分别切到 16px 与 32px，检查相邻行是否重叠以及行盒计算值是否同步增长。',
        '行距要随字体一起生长',
      ],
      [
        '用 ch 约束阅读宽度',
        '`max-inline-size: 65ch` 到 `75ch` 常用作英文长文阅读上限，`ch` 取决于当前字体中的数字 0 宽，因此换字体后会变化；中文也可结合 `em` 与容器宽设置上限。窄屏用 `width: min(100% - 2rem, 68ch)`，既保留边距又不固定页面宽度。观察每行字符数、段落换行和横向滚动，选择较长文本仍能回看下一行的宽度。',
        '阅读宽度要限制的是行盒',
      ],
      [
        '标题节奏依赖间距而非负字距',
        '标题的大小、行高、`margin-block-start` 和 `margin-block-end` 应形成稳定节奏，不能靠负 `letter-spacing` 把长标题硬塞进一行。中文与拉丁字母混排时，允许标题自然换行，使用 `text-wrap: balance` 可改善短标题分配行宽，但不要把它用于大量正文。给标题加超长英文词并检查是否压住摘要。',
        '换行比挤压字距更可靠',
      ],
      [
        '缩放与字体加载联合验收',
        '浏览器放大到 200% 后，正文仍需在无水平滚动的情况下阅读，控件文字不能被裁切。字体加载前后可能发生回流，使用合适的 fallback 字体、`font-display` 与尺寸测量，避免布局跳动。对表格数字使用 `font-variant-numeric: tabular-nums`，对代码使用等宽栈。所有结论通过真实页面截图和 computed 值核对。',
        '用户字号是排版硬约束',
      ],
    ],
  },
  {
    name: css3Name(c2Stage, '触控目标、安全区和拇指区域'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能实现基础按钮和底部操作栏，知道移动浏览器存在刘海、圆角与动态工具栏。',
    goal: '能让常用触控目标达到稳定尺寸和间距，使用安全区环境变量避让设备边缘，并按拇指可达区域安排主要操作。',
    guidedPractice: '把一组图标按钮分别设置为 32px、44px 和 48px，测量实际可点击矩形和相邻间距。给底部操作栏加入 `padding-block-end: calc(12px + env(safe-area-inset-bottom, 0px))`，在带安全区的设备模拟器中对比内容是否被圆角或手势区域遮挡。',
    independentPractice: '改造一个移动端筛选流程：至少四个主要操作达到 44px、相邻目标不重叠、吸底按钮避开安全区、错误提示出现时不遮住确认按钮。提交触控矩形表、键盘顺序和截图。',
    commonErrors: [
      '只把图标本身设成 44px，却让按钮自身可点击区域仍由父级布局压到 32px。',
      '用固定 bottom 值写吸底工具栏，遇到安全区或浏览器地址栏变化后被系统手势区覆盖。',
    ],
    sourceRefs: [
      'WCAG 2.2 Target Size Minimum. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html',
      'MDN env. https://developer.mozilla.org/en-US/docs/Web/CSS/env',
      'MDN Viewport meta tag viewport-fit. https://developer.mozilla.org/en-US/docs/Web/HTML/Viewport_meta_tag',
    ],
    steps: [
      [
        '测量真正可点击矩形',
        '触控目标不是图标的外接圆，也不是视觉按钮里的一段文字，而是浏览器实际可接收指针事件的边框盒。按钮可通过 `min-inline-size: 44px`、`min-block-size: 44px`、padding 与 gap 获得稳定区域，图标本身可以更小。用 `getBoundingClientRect()` 导出宽高和相邻距离，避免视觉看起来大而可点击区被父级裁剪。',
        '可点击区域以按钮盒为准',
      ],
      [
        '触控密度需要自适应',
        '`@media (pointer: coarse)` 可以放大主要操作，但不能只依赖该查询；混合输入设备仍可能同时存在鼠标和触摸。为危险操作、相邻图标与始终可见控件设置最小尺寸，给密集工具栏增加 gap，避免依赖 hover 才显示操作。触控目标变大后要重新检查工具栏换行与内容遮挡。',
        '输入能力会影响尺寸选择',
      ],
      [
        '安全区需要 viewport-fit',
        '要让 `env(safe-area-inset-*)` 获得有意义的值，页面通常需要 `viewport-fit=cover`；随后用 `padding-block-end: calc(12px + env(safe-area-inset-bottom, 0px))` 把内容推离手势区。安全区变量在普通设备上可能为 0，因此要保留基础间距。把工具栏贴边、键盘弹出、横屏三种状态都截图验证。',
        '安全区值是额外增量',
      ],
      [
        '拇指区安排主要动作',
        '单手竖屏时，底部中间和两侧比屏幕顶部更容易触达，频繁操作可放在吸底位置，破坏性操作需与常用确认保持间隔。布局上用 Grid 固定按钮槽位，避免文字变长把按钮挤出屏幕；视觉层级用位置和间距表达，不只依赖颜色。横屏时底部可能变成左右边缘，应重新检查触达与安全区。',
        '位置影响操作成本',
      ],
      [
        '遮挡与焦点联合测试',
        '验收时模拟错误提示、软键盘和底部操作栏同时出现，确认没有按钮被遮住。键盘用户从表头 Tab 到操作区，确认焦点顺序与视觉顺序一致，焦点环没有被 overflow 裁切。测得目标是主要按钮至少 44px、相邻点击区域不重叠、底部内容完整落在安全区内。',
        '触控、键盘和遮挡一起验收',
      ],
    ],
  },
  {
    name: css3Name(c2Stage, '横屏、软键盘与动态视口高度'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能在移动设备模式中操作页面，并理解 vh、百分比和固定定位的基本含义。',
    goal: '能区分 svh、lvh、dvh 与 vh 的参照，设计横屏和软键盘出现时仍可滚动的布局，并说明浏览器无法由纯 CSS 统一处理的键盘边界。',
    guidedPractice: '把全屏容器分别设为 `min-height: 100vh`、`100svh`、`100lvh` 和 `100dvh`，在移动浏览器模拟器展开与收起地址栏。再把输入框放进滚动内容，聚焦后记录可见高度、页面滚动位置与底部按钮是否可达。',
    independentPractice: '实现一个聊天式输入页，要求消息区可滚到最新内容、输入框聚焦后仍能看见光标、底部按钮可到达、横屏不裁掉顶栏。用真实移动浏览器与桌面模拟器各记录一次行为差异。',
    commonErrors: [
      '给整页设 `height: 100vh; overflow: hidden`，软键盘出现后输入框被挤出可见区域且无法滚动。',
      '假设所有浏览器都会把软键盘高度暴露为某个固定环境变量，未保留自然文档滚动回退。',
    ],
    sourceRefs: [
      'MDN Viewport units. https://developer.mozilla.org/en-US/docs/Web/CSS/length#viewport-percentage-lengths',
      'MDN VisualViewport. https://developer.mozilla.org/en-US/docs/Web/API/VisualViewport',
      'W3C CSS Values and Units Level 4. https://www.w3.org/TR/css-values-4/',
    ],
    steps: [
      [
        '动态视口单位有四个参照',
        '`vh` 与旧式视口高度相关，`lvh` 对应浏览器界面收起时的较大视口，`svh` 对应界面展开时的较小视口，`dvh` 会随动态工具栏变化。`dvh` 收缩时可能引发布局变化，不应毫无节制地用于大量固定区域。用同一页面并排显示四个高度并记录 computed 值，可以看清数值与滚动行为。',
        '大小视口不是同一个高度',
      ],
      [
        '优先保留内容可滚动',
        '聊天页可以让容器使用 `min-height: 100svh`，消息区 `min-height: 0; overflow: auto`，输入区保持普通流。不要用 `height: 100dvh; overflow: hidden` 封死整页，因为软键盘与浏览器界面变化会让某些浏览器无法把焦点元素滚入可见区。验收时在最后一条消息和输入框聚焦处检查滚动位置。',
        'min-height 比死锁高度更稳',
      ],
      [
        '横屏改变主要约束',
        '横屏时页面高度骤减、左右安全区可能出现，竖直方向的标题与说明应允许横向重排，底部操作不能继续占两行。用 `@media (orientation: landscape) and (max-height: 32rem)` 收起次要说明或缩短间距，同时保留所有可操作内容。截图应包含地址栏展开与收起两种高度。',
        '横屏先处理高度竞争',
      ],
      [
        '软键盘不是统一的 CSS 环境',
        '不同浏览器对虚拟键盘使用覆盖视口、调整布局视口或改变视觉视口的方式不同，纯 CSS 不能在所有平台拿到统一键盘高度。可为支持的环境使用相应视口或交互策略，但必须保留自然滚动、输入框 `scroll-margin-block` 和焦点可见作为回退。读取 `visualViewport.height` 只作为运行时诊断，不当作跨平台固定值。',
        '键盘行为要有可滚动底路',
      ],
      [
        '真实设备收口行为差异',
        '模拟器通过了仍要在至少 iOS 与 Android 各一台设备测试：聚焦输入框、旋转横屏、切换深浅色、显示错误提示、收起键盘。记录输入框矩形、按钮矩形、文档滚动位置和可视视口。只要任一状态出现光标不可见或主要按钮不可达，就应回到布局结构修复。',
        '视口验收必须包含键盘状态',
      ],
    ],
  },
  {
    name: css3Name(c2Stage, '移动布局截图与溢出回归'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '能使用 Playwright 或同类浏览器自动化截取页面，并会读取元素的布局矩形。',
    goal: '能建立固定视口与内容数据的移动截图矩阵，检测整页横向溢出、元素重叠和状态差异，并让视觉回归结果可复查。',
    guidedPractice: '用 Playwright 依次设置 320、375、390、430px 视口，在每个宽度检查 `document.documentElement.scrollWidth <= clientWidth`，再截图首屏、长内容、表单错误和底部操作栏。故意加入一个 420px 固定宽图片，确认脚本能定位到超宽元素。',
    independentPractice: '为一个组件页建立截图矩阵，包含普通、长标题、空状态、暗色和高对比环境。为每张截图记录浏览器、视口、字体、动画设置与数据夹具，并对截图差异标注真实缺陷或可接受变化。',
    commonErrors: [
      '截图只截首屏，底部固定操作栏或表单错误在滚动后才出现的问题被漏掉。',
      '动画和字体尚未稳定就截图，随机差异被误判为布局回归。',
    ],
    sourceRefs: [
      'Playwright visual comparisons. https://playwright.dev/docs/test-snapshots',
      'Playwright emulation. https://playwright.dev/docs/emulation',
      'MDN Responsive design. https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design',
    ],
    steps: [
      [
        '先固定可复现环境',
        '截图任务要固定浏览器内核、视口、设备像素比、语言、时区和测试数据，并关闭随机动画或等待 `document.fonts.ready`。Web 字体加载前后宽度可能变化，网络慢时截到 fallback 版本会制造假差异。把环境和数据版本写进报告，截图结果才能跨人复查。',
        '视觉基线必须固定输入',
      ],
      [
        '视口矩阵覆盖真实边界',
        '至少测试 320、375、390、430px 四个移动宽度，再补 768、1024、1440px 桌面宽度。320px 暴露内容拥挤，大宽度检查阅读行是否过宽。每个视口记录可用宽和滚动条宽，不能只保存图片；同一图片尺寸不同也可能掩盖布局变化。',
        '边界宽度要出现在矩阵里',
      ],
      [
        '溢出检测定位到元素',
        '页面级断言检查 `scrollWidth` 与 `clientWidth`，元素级扫描比较每个可见元素的 `getBoundingClientRect().right` 与视口。对 position fixed、transform 和浮层要排除预期越界，但仍检查主要操作可到达。脚本输出最右侧越界元素的标签、类名与宽度，便于直接回到 CSS。',
        '整页溢出要追到具体后代',
      ],
      [
        '状态矩阵防止只测理想路径',
        '准备长标题、空列表、错误输入、禁用按钮、选中状态、暗色和高对比模式。对吸底区域滚动到底部再截图，对表单聚焦后等待键盘状态。动画组件需要捕获开始、结束和减少动态效果三种状态，不能用单一静态画面代表交互。',
        '状态比屏幕尺寸同样重要',
      ],
      [
        '差异审查要有判定规则',
        '截图 diff 只提供变化区域，最终判定仍需检查是否遮挡、裁切、错位或失去焦点。把变化按阻断、可接受和需确认分类，附带 DOM 矩形与 computed 值。基线更新必须经过审查，禁止批量接受所有新图，否则组件漂移会被静默保存。',
        '基线更新不能代替审查',
      ],
    ],
  },
];

// ── C3 设计 Token、主题与可访问性 ───────────────────────────────────────────
const c3Stage = '设计 Token、主题与可访问性';

export const HANDWRITTEN_CSS3_C3_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c3Stage, '语义变量、Token 与主题切换'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能使用自定义属性承载颜色和尺寸，并知道 CSS 变量会沿 DOM 继承。',
    goal: '能区分基础 Token、语义 Token 与组件 Token，使用自定义属性、`@property` 和主题选择器构建可回退的亮暗主题。',
    guidedPractice: '定义 `--palette-blue-600`、`--color-action`、`--button-bg` 三层变量，在 `:root` 与 `[data-theme="dark"]` 中替换语义层。用 `getComputedStyle` 读取按钮最终背景，再故意制造两个变量互相引用，观察循环引用如何让属性退回初始值或备用值。',
    independentPractice: '为一个卡片、按钮和输入框建立三层 Token 清单，要求切换主题时只改变语义层，组件层不感知颜色名称。补充未定义变量、空值和非法色的回退实验。',
    commonErrors: [
      '组件直接引用 `--palette-blue-600`，切换品牌主题时必须逐组件查找颜色。',
      '把任意文本都塞进一个未声明类型的变量，缺少单位或语法校验后直到运行时才发现无效。',
    ],
    sourceRefs: [
      'MDN Using CSS custom properties. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascading_variables/Using_CSS_custom_properties',
      'MDN @property. https://developer.mozilla.org/en-US/docs/Web/CSS/@property',
      'MDN color-scheme. https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme',
    ],
    steps: [
      [
        'Token 分三层表达意图',
        '基础 Token 描述原始色阶、字号和空间，例如 `--gray-900`；语义 Token 表达用途，例如 `--color-text-primary`；组件 Token 只连接具体组件，例如 `--button-bg`。组件读取组件层，组件层默认指向语义层，主题只重写语义层。这样改品牌色不必搜索所有组件，也不会让“蓝色”这样的视觉名称决定交互含义。',
        '从原始值走到使用意图',
      ],
      [
        '自定义属性沿作用域继承',
        '`--color-action: #2563eb` 会从声明元素继承，组件内部用 `var(--color-action)` 读取最近祖先的值。`:root` 适合全局默认，`[data-theme="dark"]` 可在子树内覆盖。变量名区分大小写，值末尾多余空格也会成为字符串的一部分。用 DevTools 的 Inherited from 提示检查真正来源。',
        '变量值来自最近的声明作用域',
      ],
      [
        '注册变量获得类型',
        '`@property --radius-control { syntax: "<length>"; inherits: true; initial-value: 0.5rem }` 让浏览器按长度解析变量，插值时可从数值变化，也能在语法非法时使用初始值。颜色可声明为 `<color>`，数字用 `<number>`。没有注册的变量保持 token 级替换，无法保证类型与动画行为。',
        '需要类型和动画时再注册',
      ],
      [
        '主题切换保留系统语义',
        '在根元素声明 `color-scheme: light dark`，再让 `[data-theme="dark"]` 设置对应 surface 与 text Token。原生表单、滚动条和系统 UI 可依据 `color-scheme` 调整，不必把所有控件重画。用户没有选择时可用 `prefers-color-scheme` 提供默认，显式主题优先于媒体查询。',
        '主题覆盖要与用户偏好协同',
      ],
      [
        '验证变量解析与回退',
        '每个消费点使用 `var(--token, 回退值)`，并用 `CSS.supports()` 与 computed 值检查解析结果。循环变量会导致属性在计算值阶段无效，非法颜色也可能使整条声明失效。测试缺变量、空变量、非法值和主题切换四类情况，确认文字与面层仍有可读对比。',
        '变量失败也要有可读结果',
      ],
    ],
  },
  {
    name: css3Name(c3Stage, '字体比例、行高与排版节奏'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '理解字体大小、行高、字重和字体族的基本 CSS 属性。',
    goal: '能建立有限层级的字体比例，使用无单位行高和 `ch` 控制段落，区分正文、标题与数据字体，并保证字体替换后布局仍稳定。',
    guidedPractice: '从 1rem 正文建立 1.25、1.5、2 三个标题级别，分别设置 line-height、margin 和字重。把页面字体替换为等宽测试字体与系统字体，记录标题换行、段落行数、按钮高度和表格数字对齐变化。',
    independentPractice: '为一套后台页面定义正文、标签、标题、指标数字和代码五种字体角色，禁止新增无对应角色的字号。提交 200% 缩放、中文与英文混排、缺失自定义字体三类截图。',
    commonErrors: [
      '每个组件随手写一个 13px、15px、17px 字号，最终无法判断层级且响应式规则互相冲突。',
      '所有文字都使用相同行高倍数，长正文过挤或短标签占用过多垂直空间。',
    ],
    sourceRefs: [
      'MDN font-size. https://developer.mozilla.org/en-US/docs/Web/CSS/font-size',
      'MDN line-height. https://developer.mozilla.org/en-US/docs/Web/CSS/line-height',
      'MDN font-variant-numeric. https://developer.mozilla.org/en-US/docs/Web/CSS/font-variant-numeric',
    ],
    steps: [
      [
        '先定义字体角色',
        '排版系统先回答每段文字承担什么任务：正文用于连续阅读，标题用于层级导航，标签用于短操作，指标数字需要等宽对齐，代码需要字符边界清楚。角色确定后再分配 Token，组件不能因为当下视觉偏好新增字号。把页面文本归类后，能发现同类信息使用五六种字号的问题。',
        '先分角色，再定字号',
      ],
      [
        '比例层级保持可解释',
        '常用比例从正文逐步放大，例如 1、1.25、1.5、2，但中文界面和短标题不一定需要夸张跳跃。数值使用 rem 保留用户字号偏好，必要时用有上下界的 clamp；标题间距用 `margin-block` 表达组间关系。每个层级记录用途和最大行数。',
        '层级数量要有限',
      ],
      [
        '行高服从阅读任务',
        '正文行高通常比大标题更宽松，因为长行需要更清晰的换行节奏。无单位 `line-height` 会把倍数传给子元素，适合一般排版；显式像素行高可能在大字号下重叠。`max-inline-size: 68ch` 控制行盒长度，`text-wrap: pretty` 可减少段尾孤字，但不能替代合理宽度。',
        '行高与字号要成对设计',
      ],
      [
        '字体回退需要度量意识',
        '自定义字体加载失败时，fallback 的字宽、x-height 和数字宽度可能差异很大。使用系统字体栈、`font-size-adjust` 可缓和部分差异，给固定高度控件留下增长空间，避免依赖 `height`。用本地阻断字体下载模拟回退，再检查按钮文字是否裁切以及表格数字是否跳动。',
        '回退字体也属于正式排版',
      ],
      [
        '数字与代码单独处理',
        '`font-variant-numeric: tabular-nums` 让表格中的 0 到 9 使用固定宽度，减少刷新数字时列宽抖动；`font-feature-settings` 只在确认字体支持时使用。代码块采用等宽字体并保持可横向滚动，不靠 `letter-spacing` 制造空格。对比加载前后字符宽度与列对齐。',
        '数据稳定优先使用等宽数字',
      ],
    ],
  },
  {
    name: css3Name(c3Stage, '颜色、对比度与状态表达'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能定义 CSS 颜色和变量，并在浏览器中查看文字与背景的计算色值。',
    goal: '能按 WCAG 对比度阈值选择前景与背景，使用语义色表达状态，并确保透明度、暗色主题和色觉差异不会破坏信息传达。',
    guidedPractice: '准备普通正文、大号标题、图标按钮和禁用文字四组样本，分别测量前景与背景对比度。用 `color-mix()` 改动背景透明度，记录叠加到不同表面后的实际颜色，再把状态指示从只变颜色改为颜色加文字或图标。',
    independentPractice: '审计一个表单的默认、悬停、焦点、错误、成功和禁用状态，要求每个状态有非颜色线索，所有可操作文字达到相应对比阈值，并在暗色和强制色彩模式下复核。',
    commonErrors: [
      '只检查设计稿里的纯色背景，忽略半透明层叠加后的真实背景导致对比不足。',
      '只用红色表示错误、绿色表示成功，色觉差异或强制色彩模式下信息完全丢失。',
    ],
    sourceRefs: [
      'WCAG 2.2 Contrast Minimum. https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html',
      'WCAG 2.2 Use of Color. https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html',
      'MDN color-mix. https://developer.mozilla.org/en-US/docs/Web/CSS/color_value/color-mix',
    ],
    steps: [
      [
        '阈值按文字用途区分',
        'WCAG AA 对普通文字要求至少 4.5:1，对大号文字通常要求 3:1，非文本图形和界面边界还需满足对应的非文本对比要求。字号大小与粗细共同影响“大号文字”的判断，不能只因为视觉上觉得醒目就降低要求。逐组合测量实际前景与背景，而不是只看品牌色卡。',
        '对比度要按实际用途判断',
      ],
      [
        '透明度改变真实背景',
        '`rgb(255 255 255 / 0.7)` 叠在亮色与图片上会得到不同结果，`opacity` 还会作用于整个子树，导致文字和图标一起变淡。需要稳定可读性时使用不透明语义表面，或在固定背景上计算 composited color。DevTools 的颜色格式切换可显示实际叠加值，测试图片、渐变和暗色表面三类背景。',
        '半透明值不是最终颜色',
      ],
      [
        '状态至少两个通道',
        '错误状态可以同时使用红色边框、明确错误文字和图标，成功状态使用绿色、完成图标和可读说明。`aria-invalid` 与 `role="alert"` 由语义层负责，CSS 只增强可见性。把页面截图转灰度或开启色觉模拟，确认状态仍可区分；强制色彩模式下还应允许系统颜色接管。',
        '颜色不能独自承担含义',
      ],
      [
        '暗色主题重新配对比',
        '暗色主题不是把白色全部反转成黑色，深色表面的 elevation、边界与状态色都需要重新配比。使用语义 Token 调整 `--color-text-primary`、`--color-border` 与 `--color-danger`，并在真实组件背景上复测。纯黑背景容易产生光晕感，过暗的次级文字也可能低于阈值。',
        '主题切换需要重新审计',
      ],
      [
        '把审计写进组件验收',
        '每个组件列出文本、图标、边界和状态色组合，记录对应背景、计算色与对比值。检查 hover 不只是颜色变化，focus 可见且不被背景吞没，disabled 状态虽然降低对比促销，仍需可读。自动扫描能发现一部分问题，人工复核图片背景和强制色彩模式不可省略。',
        '对比度证据随组件保存',
      ],
    ],
  },
  {
    name: css3Name(c3Stage, '间距、圆角、阴影与视觉层级'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能用 padding、margin、gap 和 border 控制元素之间的距离与边界。',
    goal: '能建立有限的空间与圆角刻度，用表面、边界和阴影表达层级，避免 margin 折叠、阴影穿透和焦点环被裁切。',
    guidedPractice: '使用 4px 基数建立 `--space-1` 到 `--space-8`，在同一卡片中分别用 gap 和 margin 排列标题、正文与按钮，记录垂直间距是否一致。给三个表面叠加不同阴影并调低透明度，观察暗色主题下的层级是否仍明显。',
    independentPractice: '为后台页面的页面区、卡片区、控件区和浮层区定义四级视觉层级，要求每级都由背景、边界、圆角或阴影中的多项共同表达，并在亮暗与高对比模式下截图。',
    commonErrors: [
      '相邻块元素的上下 margin 发生折叠，误以为 CSS 没有应用间距并继续叠加更大数值。',
      '把焦点环放在 `overflow: hidden` 容器内或用过大 `border-radius` 裁切，键盘聚焦时看不见轮廓。',
    ],
    sourceRefs: [
      'MDN CSS Box Model. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_model',
      'MDN box-shadow. https://developer.mozilla.org/en-US/docs/Web/CSS/box-shadow',
      'MDN margin collapsing. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_model/Mastering_margin_collapsing',
    ],
    steps: [
      [
        '空间刻度保持有限',
        '从 4px 或 8px 基数构建少量空间 Token，例如 4、8、12、16、24、32px。组内关系用 gap，组间关系用 margin 或布局轨道，避免每个组件随意写 13px、19px。间距选择应说明相邻元素的语义关系，而不是为了填满当前截图。',
        '间距表达关系而非装饰',
      ],
      [
        '理解外边距折叠',
        '普通块格式化上下文中，相邻块元素的上下 margin 可能合并成较大的一个；父元素与首个子元素的 margin 也可能折叠，浮动或建立 BFC 后可改变结果。Grid、Flex 的 gap 不受这种折叠影响，因此组件内部常优先 gap。用 `display: flow-root` 隔离容器，再用 DevTools 盒模型核对实际位置。',
        'margin 的数值不一定相加',
      ],
      [
        '圆角要服从内容裁切',
        '`border-radius` 会改变背景和边框的绘制形状，但子元素不会自动被圆角裁切；需要裁切图像时配合 `overflow: hidden`，同时检查焦点环和绝对定位徽标。过大的圆角会压缩图标与文字的内部可用空间，嵌套表面还要考虑内外半径差异。',
        '圆角与裁切必须一起判断',
      ],
      [
        '阴影表达高度而非装饰',
        '浮层阴影应使用低透明度、较大模糊和合理偏移，卡片则更适合用边界与轻微背景差。多个阴影可以模拟接触阴影与环境阴影，但暗色主题要让表面亮度与边界承担更多层级信息。把页面放到亮暗背景与图片背景上，检查阴影是否变成灰边。',
        '层级需要多通道表达',
      ],
      [
        '焦点与表面共同验收',
        '任何可交互表面都要检查 `outline-offset`、父级 overflow 和相邻元素遮挡。焦点环可以同时在亮暗背景可见，并在 `forced-colors` 下保持系统轮廓。截图矩阵包含普通、悬停、焦点、打开浮层和错误状态，测量间距与边界，不只比较视觉是否“好看”。',
        '交互状态不能被视觉层级吞掉',
      ],
    ],
  },
  {
    name: css3Name(c3Stage, '焦点、禁用、错误与选中状态'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能使用伪类选择器，并了解按钮、输入框和 ARIA 属性的基本语义。',
    goal: '能用 CSS 状态选择器匹配可见焦点、禁用、错误和选中状态，同时保证键盘可操作、语义属性与视觉状态一致。',
    guidedPractice: '为一个按钮编写 `:hover`、`:active`、`:focus-visible`、`:disabled`、`[aria-pressed="true"]` 五种样式，使用 Tab、Shift+Tab、空格和鼠标分别触发。记录哪些状态由浏览器原生提供，哪些是自定义样式实际命中。',
    independentPractice: '实现一组筛选芯片：未选中、选中、禁用和加载中都必须有清晰样式，键盘可移动与切换状态，错误提示不能只靠边框。用 computed 值、ARIA 属性与截图证明四态一致。',
    commonErrors: [
      '用 `outline: none` 删除默认焦点环，却没有提供足够可见的替代焦点样式。',
      '只写 `[aria-disabled="true"]` 的灰字样式，却忘记阻止点击或让控件仍可被聚焦，视觉与交互语义冲突。',
    ],
    sourceRefs: [
      'WCAG 2.2 Focus Visible. https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html',
      'MDN :focus-visible. https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible',
      'WAI ARIA Authoring Practices. https://www.w3.org/WAI/ARIA/apg/',
    ],
    steps: [
      [
        '焦点可见需要替代样式',
        '`:focus` 匹配任何获得焦点的元素，`:focus-visible` 更倾向在键盘导航等浏览器判断需要显示焦点的场景触发。若移除默认轮廓，必须提供具有足够对比和厚度的 `outline` 或等效可见指示，且不能被 `overflow: hidden` 裁掉。用 Tab、程序聚焦和鼠标点击分别验证，记录命中状态。',
        '移除轮廓就要补回焦点',
      ],
      [
        '禁用不等于视觉变淡',
        '原生 `disabled` 会阻止聚焦和交互，但某些场景需要保留可发现性时使用 `aria-disabled="true"`，并由脚本阻止操作；后者的视觉样式必须说明为何不可用。`pointer-events: none` 会同时影响辅助技术中的指针目标和事件判断，不应作为唯一禁用手段。检查 Tab 顺序与点击结果。',
        '视觉禁用必须匹配交互能力',
      ],
      [
        '错误状态连接语义',
        '输入框写 `aria-invalid="true"` 后可用 `[aria-invalid="true"]` 增强边框与背景，同时提供相邻错误文本和 `aria-describedby` 关联。CSS 不能用边框颜色代替错误原因，`role="alert"` 的更新还需服务端和脚本保证。验证空值、格式错误与已修正三种状态，错误提示不能盖住控件。',
        '错误样式服务于错误语义',
      ],
      [
        '选中状态区分 pressed 与 selected',
        '按钮切换可用 `aria-pressed`，标签页或列表项常用 `aria-selected`，复选控件由原生 checked 状态表达。样式按对应属性选择器增强，不要在多个 ARIA 模式之间混用。用属性面板与键盘操作确认状态更新后，CSS 计算值确实变化。',
        '状态属性必须与组件模式匹配',
      ],
      [
        '强制色彩模式核对轮廓',
        '在 `forced-colors: active` 下，背景与边框可能被系统色替换，低对比的焦点样式也可能消失。使用系统颜色或在需要时通过 `forced-color-adjust` 保留关键轮廓，并实际开启操作系统高对比模式测试。强制色彩不是自动无障碍证明，仍需逐态检查。',
        '极端显示环境也要能定位焦点',
      ],
    ],
  },
  {
    name: css3Name(c3Stage, '暗色与高对比主题验收'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '已完成本阶段前五课，能用 Token 切换主题并验证键盘状态。',
    goal: '能在亮色、暗色、强制色彩和高对比偏好下完成组件验收，处理系统色、图片、阴影和焦点状态的主题差异。',
    guidedPractice: '为一个表单与卡片页面提供 `data-theme="light"`、`data-theme="dark"` 和系统默认三种模式。打开 DevTools 的 prefers-color-scheme、forced-colors 模拟，记录每个模式的背景、文字、边框、焦点轮廓与禁用控件计算值。',
    independentPractice: '建立主题验收表，覆盖亮、暗、高对比、200% 缩放和减少动态效果。修复至少三个只在暗色或高对比下出现的问题，并保留修复前后的截图与对比度数据。',
    commonErrors: [
      '暗色主题只替换页面背景，组件内部仍写死白色卡片和透明边框，导致大块反光。',
      '高对比模式下仍强制自定义色，导致系统背景与文字颜色冲突，焦点不可见。',
    ],
    sourceRefs: [
      'WCAG 2.2 Non-text Contrast. https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html',
      'MDN forced-colors. https://developer.mozilla.org/en-US/docs/Web/CSS/@media/forced-colors',
      'MDN prefers-contrast. https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-contrast',
    ],
    steps: [
      [
        '主题覆盖所有语义面',
        '暗色模式需要同时处理页面背景、卡片表面、浮层、输入框、边框、文字、状态色与阴影。只改 `body` 背景会让白色组件形成刺眼孤立块，只反转文字会让图片和图表失去对比。把所有语义 Token 列成矩阵，逐项确认每个主题都有值。',
        '主题是整套颜色关系',
      ],
      [
        '系统颜色与高对比模式',
        '`forced-colors: active` 下浏览器会强制替换许多颜色，系统颜色如 Canvas、CanvasText、ButtonFace、ButtonText 能表达语义。关键边框和焦点尽量使用 `outline`，必要时用 `forced-color-adjust: none` 只处理确实需要保留的图形。不能假设自定义品牌色仍会显示。',
        '高对比模式优先系统语义',
      ],
      [
        '图片与数据图形单独审计',
        '主题切换不会自动改变位图、图表线和透明 PNG。给图片提供适合背景的容器，给 SVG 使用 `currentColor` 或主题变量，给图表增加纹理和直接标签。用灰度截图与色觉模拟检查信息是否仍可理解。',
        '内容资源不会自动跟随主题',
      ],
      [
        '偏好变化而不是固定快照',
        '使用 `prefers-color-scheme`、`prefers-contrast` 与 `forced-colors` 提供默认，同时保留用户显式选择。监听媒体查询变化或刷新页面时读取系统状态，让操作系统切换后页面不必手动重载。测试系统亮暗切换、用户覆盖和重置三种流程。',
        '系统偏好与用户选择要有优先级',
      ],
      [
        '主题发布保留证据',
        '每个主题保存关键组件的 computed 值、对比度、焦点截图、滚动区与空状态。高对比模式下确认文本仍可读、边界仍可见、焦点轮廓不被 `box-shadow` 取代。200% 缩放与减少动态效果一并测试，最后才允许主题进入共享设计系统。',
        '主题验收不能只看首屏',
      ],
    ],
  },
];

// ── C4 组件样式、动效与隔离 ─────────────────────────────────────────────────
const c4Stage = '组件样式、动效与隔离';

export const HANDWRITTEN_CSS3_C4_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c4Stage, '组件样式作用域与命名策略'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能维护多组件页面，并在浏览器中检查最终命中的 CSS 规则来源。',
    goal: '能比较 BEM、CSS Modules、Scoped CSS、Shadow DOM 与 `@scope` 的隔离方式，为组件选择不易泄漏且可覆盖的命名边界。',
    guidedPractice: '为一个按钮分别建立普通全局类、CSS Modules 哈希类、带 `data-ui="button"` 根属性和 Shadow DOM 示例。逐个在组件外加入同名 `.button` 与 `.button__icon`，记录元素是否受影响以及 DevTools 中最终命中的选择器。',
    independentPractice: '为通知组件编写命名与作用域方案，要求内部结构不被外部选择器按位置依赖，主题可以通过变量覆盖，组件仍支持键盘与高对比模式。提交泄漏测试与打包后类名截图。',
    commonErrors: [
      '只用 BEM 命名就认为样式已经隔离，外部仍可写 `.card .title` 影响内部元素。',
      '使用 CSS Modules 哈希类后把内部类名当作公共 API，组件重构就破坏外部主题。',
    ],
    sourceRefs: [
      'MDN CSS scoping. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_scoping',
      'CSS Modules specification. https://github.com/css-modules/css-modules',
      'MDN Using shadow DOM. https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM',
    ],
    steps: [
      [
        '命名约定不是隔离机制',
        'BEM 通过 `.block__element--modifier` 减少同名冲突，但 CSS 仍作用于整个匹配范围，外部 `.page .block__element` 依然可以覆盖。命名提升可读性，不能阻止深层选择器或后加载样式。把外部规则指向内部元素并观察命中，能认清约定与浏览器隔离的区别。',
        '命名减少冲突，不阻止覆盖',
      ],
      [
        '构建工具生成局部类名',
        'CSS Modules 会把导入的类名编译成哈希名，组件必须通过模块导出的映射使用，因此天然减少全局碰撞；`:global()` 则会重新暴露全局名字。哈希类不适合作为外部稳定接口，主题应通过数据属性或自定义属性。检查构建产物确认类名映射，不用源码中的短名判断线上选择器。',
        '局部类名是构建期契约',
      ],
      [
        '属性根建立稳定边界',
        '组件根使用 `data-ui="dialog"`，内部选择器限定为 `[data-ui="dialog"] .dialog__body`，外部只依赖根属性与公开状态，不依赖中间 DOM。配合 `:where([data-ui="dialog"])` 降低基础层权重，业务层仍能覆盖。用类名重构内部元素后重跑外部主题测试。',
        '把根属性当公开边界',
      ],
      [
        'Scoped 与 Shadow DOM 的差异',
        '某些框架的 scoped CSS 通过编译属性和选择器实现隔离，DOM 仍是同一个可继承样式树；Shadow DOM 建立独立样式树，外部选择器通常不能穿透，但 CSS 自定义属性和部分继承值仍可进入。选择时应考虑主题、表单和可访问性集成成本，而非只看选择器是否加哈希。',
        '隔离强度决定扩展方式',
      ],
      [
        '用泄漏用例验收方案',
        '至少测试外部命中内部类、跨组件同名元素、父级继承色、主题变量覆盖和组件嵌套。每个用例保存选择器、命中截图与 computed 值。通过标准不是“没有任何样式能影响”，而是公开接口能覆盖、内部实现可替换、外部意外选择器不破坏结构。',
        '隔离边界要能被测试',
      ],
    ],
  },
  {
    name: css3Name(c4Stage, '状态变体、数据属性与组合'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '能用类选择器、属性选择器和伪类改变元素外观，并知道组件有默认、交互与业务状态。',
    goal: '能用数据属性与 ARIA 状态驱动样式变体，控制状态组合的优先级，并避免视觉状态与组件逻辑脱节。',
    guidedPractice: '为一个按钮建立 `data-variant="primary|danger|ghost"`、`data-size="sm|md"` 和 `data-state="idle|loading|success"`。分别组合属性，记录选择器命中顺序，再让脚本只改 `aria-pressed` 而不改类名，观察样式是否同步。',
    independentPractice: '为筛选列表实现默认、选中、禁用、加载和错误五种状态，其中变体与尺寸可自由组合。要求状态由属性表达，不使用一个超长类名拼接，并提供组合矩阵截图。',
    commonErrors: [
      '为每种组合复制整段样式，新增一个尺寸后必须改动所有变体。',
      '用 `.is-loading` 改视觉但忘记同步 `aria-busy` 与禁用交互，屏幕阅读器得到错误状态。',
    ],
    sourceRefs: [
      'MDN Attribute selectors. https://developer.mozilla.org/en-US/docs/Web/CSS/Attribute_selectors',
      'MDN CSS custom properties. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascading_variables/Using_CSS_custom_properties',
      'WAI ARIA states and properties. https://www.w3.org/TR/wai-aria-1.2/#states_and_properties',
    ],
    steps: [
      [
        '正交变体分别表达',
        '组件同时拥有类型、尺寸、状态三个正交维度时，分别使用 `data-variant`、`data-size`、`data-state`，选择器按维度读取 Token，而不是为每个组合写一整份规则。这样 `danger + md + loading` 由三层声明组合得到，新增尺寸只扩展一层。',
        '维度分开，样式才能组合',
      ],
      [
        '属性值提供清晰词表',
        '`[data-variant="primary"]` 比随意类名 `.btn-blue` 更能表达语义。属性值应来自稳定词表，组件运行时不得写入任意用户字符串。对默认值可在根上省略属性，由基础规则提供；对非法值可用 `:not([data-variant])` 或回退变量，防止未知主题值让组件无样式。',
        '变体词表也是公共契约',
      ],
      [
        'ARIA 状态参与视觉选择',
        '`button[aria-pressed="true"]`、`[aria-selected="true"]`、`[aria-invalid="true"]` 可以驱动选中和错误样式，使无障碍属性与视觉同步。不要用同一个 `aria-expanded` 同时代表菜单打开与筛选选中。组件逻辑更新属性，CSS 响应属性，测试同时检查功能和外观。',
        '状态属性是视觉与语义的共同来源',
      ],
      [
        '组合冲突按明确顺序解决',
        '尺寸规则放基础层，变体规则放组件层，临时状态规则放状态层；同类选择器不要靠源码随机顺序。使用 `:where()` 降低基础样式权重，危险变体再覆盖primary，加载状态可临时禁用交互视觉但不删除可访问名称。用属性组合表找出双重命中规则。',
        '组合优先级要可解释',
      ],
      [
        '建立组合矩阵回归',
        '矩阵至少覆盖每个变体、每个尺寸和关键状态的交叉，不必穷举所有业务组合，但必须包含最容易冲突的边界。检查背景、边框、文字、图标旋转、焦点环与禁用行为，不只比较颜色。组合矩阵进入截图任务后，新增变体必须同步补测试。',
        '新变体不能只补一条 CSS',
      ],
    ],
  },
  {
    name: css3Name(c4Stage, '过渡、动画与 prefers-reduced-motion'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能写 transition 和 @keyframes，并知道哪些 CSS 属性会触发布局或绘制。',
    goal: '能选择过渡属性与时长，处理离散状态和中断动画，并为减少动态效果偏好提供不丢失信息的替代。',
    guidedPractice: '为菜单开关写 `opacity`、`transform` 与 `grid-template-rows` 三个候选过渡，使用 Performance 面板比较布局、绘制和合成分工。再加入 `@media (prefers-reduced-motion: reduce)`，记录动画关闭后焦点和状态反馈是否仍在。',
    independentPractice: '实现一个可中断的抽屉：打开、关闭、快速反向操作都不能闪烁，减少动效模式下立即可用。提交 transition 参数、合成层变化、焦点位置与两种模式截图。',
    commonErrors: [
      '对 `display: none` 直接写 opacity 过渡，离散属性瞬间切换导致动画没有播放。',
      '只在动画正常结束回调里恢复交互，用户中途关闭或减少动效时界面卡在加载态。',
    ],
    sourceRefs: [
      'MDN Using CSS transitions. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_transitions/Using_CSS_transitions',
      'MDN prefers-reduced-motion. https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion',
      'W3C CSS Transitions Level 2. https://www.w3.org/TR/css-transitions-2/',
    ],
    steps: [
      [
        '过渡只作用于可插值属性',
        '`transition: opacity 160ms ease-out` 会让 opacity 在两个数值间插值，而 `display` 这类离散属性默认没有中间帧。`transform` 和 `opacity` 通常更接近合成阶段，布局属性会引发布局与绘制。用 Performance 面板记录不同候选属性，确认收益来自实际渲染阶段而非属性名字。',
        '先选属性，再谈时长',
      ],
      [
        '缓动和时长表达因果',
        '入场可使用稍长的减速曲线，退场通常更短，交互反馈应足够快但不过分抖动。多个属性需要不同节奏时分别写 `transition-property`、duration 与 delay，不要用一个总时长掩盖所有变化。用慢速动画工具观察起止，确保用户操作后能看到明确响应。',
        '节奏服务于状态变化',
      ],
      [
        '离散状态使用允许过渡的机制',
        '展开/收起若依赖 `display` 或 `content-visibility`，可结合 `@starting-style`、`transition-behavior: allow-discrete` 与对应属性实现，但仍要检查浏览器支持。更复杂的高度变化优先用 Grid `grid-template-rows: 0fr` 到 `1fr`，避免硬编码像素。用键盘快速切换验证中间态。',
        '离散变化需要专门机制',
      ],
      [
        '动画要可中断可重试',
        '动画进行中再次点击时，状态应由最终属性决定，CSS 过渡会从当前计算值继续；`@keyframes` 可能因 `animation-fill-mode` 卡在结束帧。加载动画不应让按钮尺寸跳动，成功反馈不应无限旋转。用双击、快速反向和组件卸载测试清理动画状态。',
        '用户操作可能打断任何动画',
      ],
      [
        '减少动效不等于删除反馈',
        '在 `prefers-reduced-motion: reduce` 下取消大幅位移与循环动画，保留颜色、边框或即时文本反馈。必要时使用 `transition-duration: 0.01ms` 避免依赖 transitionend 的代码永不触发，并同步调整脚本逻辑。记录减少模式下的状态可达与焦点位置。',
        '减少运动仍要保留可理解反馈',
      ],
    ],
  },
  {
    name: css3Name(c4Stage, '对话框、菜单和浮层定位'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '理解 absolute、fixed、z-index 与粘性定位，并能使用按钮交互打开和关闭浮层。',
    goal: '能使用 dialog、popover 和 CSS 定位机制把浮层放入正确层，处理滚动、裁切、焦点与屏幕边缘碰撞，并说明不支持能力的回退。',
    guidedPractice: '用原生 `dialog.showModal()` 创建对话框，检查 `::backdrop`、top layer、Escape 关闭和焦点返回。再做一个 popover 菜单，改变滚动位置、缩窄窗口和放大字体，记录锚点与浮层是否越出视口。',
    independentPractice: '实现带标题、关闭按钮和菜单项的工具浮层，要求不被父级 overflow 裁切、移动端不超出安全区、键盘焦点顺序正确。记录浏览器不支持 popover 时的回退表现。',
    commonErrors: [
      '在普通 absolute 浮层上不断增大 z-index，仍被祖先 transform 创建的层叠上下文困住。',
      '菜单只处理点击关闭，没有 Escape、焦点返回或背景滚动锁定，键盘用户会迷失位置。',
    ],
    sourceRefs: [
      'HTML dialog element. https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element',
      'MDN Popover API. https://developer.mozilla.org/en-US/docs/Web/API/Popover_API',
      'MDN CSS anchor positioning. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning',
    ],
    steps: [
      [
        'top layer 脱离普通层叠',
        '`showModal()` 打开的 dialog 与打开的 popover 会进入 top layer，绘制顺序高于普通文档层，并由浏览器管理背景与部分交互。top layer 不是普通的 z-index 层，不能靠无限叠加 `z-index: 99999` 复制其行为。用 DevTools 查看元素所在层和 `::backdrop`，确认祖先 transform 不再影响其顶层关系。',
        '顶层浮层使用浏览器机制',
      ],
      [
        '定位参照与屏幕边界',
        '固定定位浮层可相对视口放置，但滚动、缩放和虚拟键盘会改变可见区域；未来可用 CSS anchor positioning，但支持矩阵必须先验证。无法使用锚点定位时，用脚本计算按钮和视口矩形，把 left/top 限制在安全边距内。测试窗口四角、滚动一半和移动端键盘弹出。',
        '浮层必须知道可见边界',
      ],
      [
        '对话框建立模态语义',
        '原生 dialog 提供标题、关闭和返回焦点的语义基础，`open` 表示显示，`aria-labelledby` 关联标题更明确。`::backdrop` 只负责视觉遮罩，关闭逻辑与焦点陷阱由 dialog 和脚本共同保证。验证背景是否可点击、Escape 行为、初始焦点和关闭后焦点返回。',
        '视觉遮罩不等于模态行为',
      ],
      [
        '菜单需要完整键盘模式',
        'CSS 可以设置 `[popover]:popover-open` 状态与定位，但方向键移动、Home/End、Escape 与焦点管理必须与所选 ARIA 模式一致。不要把页面导航直接伪装为 menu；普通链接列表使用普通 button 与 list 结构。测试打开、选择、取消与重新打开四条路径。',
        '浮层样式不能补足缺失的键盘逻辑',
      ],
      [
        '裁切、滚动与回退矩阵',
        '组合场景包含父级 `overflow: hidden`、两个浮层同时竞争、页面滚动 500px、窄屏 320px 和 200% 缩放。记录浮层矩形、视口矩形、焦点元素与关闭按钮位置。对缺少 popover 或锚点能力的浏览器，回退为内联面板或固定底部面板，不能留下不可见菜单。',
        '浮层要有可见的降级形态',
      ],
    ],
  },
  {
    name: css3Name(c4Stage, '第三方样式覆盖与隔离层'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能阅读第三方组件生成的 DOM 与 CSS，并理解层叠层和选择器特异性。',
    goal: '能用 vendor 层、低权重属性和变量桥接控制第三方样式，判断何时需要 Shadow DOM 或 iframe，并避免升级时大面积覆盖失效。',
    guidedPractice: '引入一个带默认按钮样式的第三方组件，先直接写 `.modal .btn.btn-primary` 覆盖，再改成 `@layer vendor, app`，在 app 层用根部变量与稳定属性覆盖。记录 DevTools 中的层、特异性、来源文件与升级后选择器变化。',
    independentPractice: '为一个日期选择器和提示框写覆盖清单，区分颜色变量、结构类、状态属性和无法稳定覆盖的部分。要求卸载第三方样式时页面仍可读，并提交依赖版本与回退方案。',
    commonErrors: [
      '依赖 `div > div:nth-child(3)` 命中第三方内部结构，组件小版本升级后选择器悄悄失效。',
      '把第三方样式放在未分层普通规则中，再用 `!important` 与之争夺，后续所有覆盖都失去可维护性。',
    ],
    sourceRefs: [
      'MDN Cascade layers. https://developer.mozilla.org/en-US/docs/Web/CSS/@layer',
      'MDN CSS scoping. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_scoping',
      'web.dev Cascade layers. https://web.dev/articles/cascade-layers',
    ],
    steps: [
      [
        '先盘点第三方样式边界',
        '记录第三方包的版本、CSS 入口、全局变量、公开类名和文档承诺的可定制点。运行 DevTools Coverage 与 Styles 面板，找出实际加载但页面没用的规则。稳定覆盖应优先使用官方变量和明确公开属性，不把内部 DOM 层级当成接口。',
        '覆盖前先确认公开契约',
      ],
      [
        '用层控制供应商权重',
        '把第三方样式导入 `vendor` 层，业务样式放 `app` 层，并在入口声明顺序。普通声明中 app 层高于 vendor 层，可减少选择器竞赛；但浏览器加载进未分层规则时可能高于所有层，必须检查打包结果。升级后复跑计算样式与覆盖用例。',
        '层序让覆盖从权重竞争变成架构',
      ],
      [
        '变量桥接优于结构选择器',
        '第三方组件若暴露 `--calendar-accent` 等变量，应用只映射自己的语义 Token，例如 `--calendar-accent: var(--color-action)`，不要复制整段内部样式。若只暴露类名，则在组件根下限定属性并使用 `:where()` 降权。用主题切换验证桥接变量能继续生效。',
        '优先连接公开变量',
      ],
      [
        '结构性覆盖准备迁移成本',
        '确实需要改内部布局时，保存依赖版本、选择器和截图基线，在升级清单中列为破坏风险。`revert-layer` 可撤销当前层回到前一层，但不能修复不合理的选择器依赖。若第三方无法提供稳定接口，评估隔离容器或替换组件，而不是无限堆补丁。',
        '脆弱覆盖需要版本化',
      ],
      [
        '强隔离与正常覆盖各有代价',
        'Shadow DOM 或 iframe 能阻止外部选择器穿透，但主题、尺寸、焦点与表单协作通过边界需要额外协议。普通 DOM 加层更适合可协作组件。验收应覆盖样式泄漏、焦点、主题、空状态和高对比，并记录方案在浏览器矩阵中的差异。',
        '隔离越强，接口越需要显式',
      ],
    ],
  },
  {
    name: css3Name(c4Stage, '组件视觉回归与交互状态'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '已完成本阶段前五课，能运行浏览器自动化并设计多种组件状态。',
    goal: '能为组件建立默认、变体、交互与主题的视觉回归矩阵，捕获 hover、focus、open 和减少动效状态，并区分真实缺陷与稳定环境差异。',
    guidedPractice: '为按钮、输入框和菜单各生成普通、悬停、焦点、禁用、打开与错误状态截图。用 Playwright 触发 `hover()`、`focus()` 和 `click()`，等待动画结束后对比截图与 DOM 矩形，记录焦点环是否被裁切。',
    independentPractice: '为共享组件库建立状态矩阵，覆盖亮暗主题、320 与 1440px、减少动效和长文案。提交基线截图、溢出断言与审查说明，证明新增变体已被纳入回归。',
    commonErrors: [
      '只测默认态截图，悬停与焦点造成的布局抖动和轮廓裁切长期未被发现。',
      '为了让截图稳定而全局关闭所有动画，导致仅影响动效结束态的真实缺陷无法被发现。',
    ],
    sourceRefs: [
      'Playwright visual comparisons. https://playwright.dev/docs/test-snapshots',
      'MDN :focus-visible. https://developer.mozilla.org/en-US/docs/Web/CSS/:focus-visible',
      'MDN prefers-reduced-motion. https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion',
    ],
    steps: [
      [
        '状态矩阵从接口出发',
        '组件公开的每个 variant、size、state 与主题都应进入测试清单，关键交互再补 hover、focus-visible、active、open 与 disabled。矩阵不必穷举所有笛卡尔积，但要包含每个值及其冲突组合。新增变体必须同步增加基线，否则状态会从设计系统契约中漂移。',
        '测试状态要跟公开接口一致',
      ],
      [
        '真实触发交互状态',
        '截图前通过浏览器自动化的鼠标与键盘操作触发状态，而不是直接添加一个可能永远不由组件逻辑产生的类名。检查属性、焦点元素和 computed 值，再等待过渡完成。使用 `page.keyboard.press("Tab")` 更能验证 `:focus-visible`，也能暴露焦点顺序问题。',
        '自动化应走真实交互路径',
      ],
      [
        '稳定动画而不掩盖动画',
        '可以等待 `animationend`、固定 transition duration 或注入减少动效媒体条件，但必须另外保留一组允许动效的测试，检查最终位置与中断状态。对循环动画截取前先暂停到指定帧。否则截图稳定了，却遗漏按钮在动画结束前不可点击等问题。',
        '稳定与覆盖要同时满足',
      ],
      [
        '几何断言补充像素 diff',
        '像素 diff 能发现颜色与对齐变化，但无法解释原因。同时断言按钮矩形、滚动容器宽、焦点环绘制范围、浮层是否在视口内。元素被 `overflow: hidden` 裁掉但在截图中恰好相同位置时，几何与 DOM 检查能提供更多证据。',
        '截图之外仍需布局断言',
      ],
      [
        '审查状态基线变更',
        '差异报告按阻断、可接受、待确认分类，并附上 DOM、computed 与浏览器版本。基线更新不能由实现者无审查批量接受；至少一位维护者确认状态语义、键盘行为和主题未退化。这样才能让视觉回归成为设计系统门禁。',
        '基线更新也是发布审查',
      ],
    ],
  },
];

// ── C5 性能、工具链与企业设计系统 ───────────────────────────────────────────
const c5Stage = '性能、工具链与企业设计系统';

export const HANDWRITTEN_CSS3_C5_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: css3Name(c5Stage, '选择器、布局、绘制与合成成本'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能使用 DevTools Performance 面板录制交互，并知道 CSS 会经过样式计算、布局、绘制和合成阶段。',
    goal: '能按样式计算、布局、绘制和合成四类成本定位 CSS 性能问题，选择不会引发大面积回流或重复绘制的属性与容器限制。',
    guidedPractice: '分别给 500 个列表项切换 `width`、`background-color` 与 `transform: translateX()`，用 Performance 面板录制每次变化，标记样式重算、布局、绘制和合成耗时。再给列表父级加 `contain: layout paint`，记录滚动性能变化。',
    independentPractice: '优化一个滚动卡顿的卡片流，先用性能轨迹确定主要成本是布局、绘制还是合成，再选择属性、containment 与资源解码策略。提交优化前后的主线程火焰图、帧时长和视觉效果。',
    commonErrors: [
      '看到 `transform` 就认为所有动画都很便宜，忽略大量元素同时创建合成层带来的内存与栅格化成本。',
      '只优化选择器字符串，没有发现真正的成本来自每帧读取布局属性后修改尺寸造成的强制同步布局。',
    ],
    sourceRefs: [
      'web.dev Rendering performance. https://web.dev/learn/performance/rendering',
      'MDN CSS containment. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment',
      'web.dev Animations and performance. https://web.dev/articles/animations-guide',
    ],
    steps: [
      [
        '样式计算不只是匹配选择器',
        '浏览器为每个受影响元素收集声明、处理层叠与继承，再计算样式。选择器匹配通常不是最大瓶颈，但极深的后代选择器配合大规模 DOM 仍会增加工作。优先通过有限层级、`:where()` 降权重、组件根属性减少无效匹配。用 Performance 的 Calcaulate Style 段和 DevTools 强制重算样式观察成本。',
        '先测量样式重算范围',
      ],
      [
        '布局属性会改变几何',
        '修改 width、height、margin、font-size、grid-template 等属性可能让元素及邻居重新排版，成本随受影响子树规模增长。避免在滚动事件中反复写布局属性，读写分离可减少强制同步布局。用 `getBoundingClientRect()` 与写样式交替的正反例对比轨迹。',
        '几何变化需要重排',
      ],
      [
        '绘制与合成各有边界',
        '颜色、阴影、背景和圆角可能触发绘制，`transform` 与 `opacity` 更适合由合成器推进，但首帧仍可能需要栅格化。`will-change` 只能短时提示且会占内存，不应永久贴在所有元素上。通过 Layers 面板与内存观察确认合成层数量。',
        '合成快不意味着免费',
      ],
      [
        '用 containment 限制影响范围',
        '`contain: layout paint` 可以告诉浏览器子树布局与绘制不影响外部，但会引入新的包含关系，可能改变百分比、粘性和定位行为。`content-visibility: auto` 可跳过屏外内容渲染，需要 `contain-intrinsic-size` 提供占位并检查查找与可访问性。先在独立组件验证。',
        '性能优化会改变布局语义',
      ],
      [
        '优化收益用轨迹证明',
        '记录交互前基线、改动后轨迹、帧率与长任务数量，确认优化确实减少目标阶段而不是把成本推到别处。视觉回归保证元素位置与可读性未变，内存面板检查合成层没有暴涨。只报告“使用了 transform”不构成性能证据。',
        '性能结论必须回测',
      ],
    ],
  },
  {
    name: css3Name(c5Stage, '样式体积、重复规则与按需加载'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '能查看构建产物中的 CSS 文件，并使用 DevTools Coverage 观察页面实际使用的样式。',
    goal: '能定位重复规则、未使用样式和阻塞加载路径，使用拆分、压缩、按需加载与缓存策略控制首屏与路由样式体积。',
    guidedPractice: '对一个包含重置、组件库和页面样式的构建产物运行 Coverage，记录每个 CSS 文件的使用率。再把路由样式拆成独立文件，比较首屏请求数、字节数、阻塞时间与页面闪烁情况。',
    independentPractice: '为一个后台系统划分基础、组件、页面和第三方四类 CSS，设置首屏预算与按需加载策略。要求切换路由时不出现短暂无样式，并提交压缩前后大小和请求瀑布。',
    commonErrors: [
      '把所有第三方组件样式和所有页面样式塞进一个全局文件，首屏为了一个弹窗下载整套 CSS。',
      '按路由异步拆 CSS 却没有处理导航期间的加载顺序，页面先渲染无样式内容再闪变。',
    ],
    sourceRefs: [
      'MDN CSS performance optimization. https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Performance/CSS',
      'web.dev CSS optimization. https://web.dev/learn/performance/css',
      'MDN CSS @import. https://developer.mozilla.org/en-US/docs/Web/CSS/@import',
    ],
    steps: [
      [
        '先测首屏实际使用率',
        'Coverage 会显示浏览器加载了哪些 CSS 规则以及首屏是否使用，但它只反映当前交互路径，不能直接删除未命中规则。先固定页面与视口，采集首屏、主要弹窗、表格和空状态的覆盖记录，识别真正共享的基础样式与只在特定路由出现的规则。',
        '未使用不等于可以删除',
      ],
      [
        '拆成稳定边界',
        '基础 Token 与 reset、共享组件、页面样式、第三方样式应分开打包，第三方再按实际组件入口引入。页面样式可随路由按需加载，但关键布局与主题 Token 保持在首屏。拆分的目的不仅是减小文件，也是让缓存失效范围更清晰。',
        '文件边界对应失效边界',
      ],
      [
        '避免串行加载与闪变',
        '大量 `@import` 可能形成串行请求，应交给构建工具合并或预加载关键 CSS。路由拆包要保证组件渲染前样式已插入，或先显示稳定骨架。缓存文件用内容哈希，HTML 不长期缓存。记录慢网下 First Contentful Paint 与布局偏移。',
        '异步样式也要有呈现时序',
      ],
      [
        '压缩并清除无效产物',
        '生产构建压缩空白、合并重复声明、去除不可达选择器与重复 Token，但不要跨层随意合并而改变级联结果。Lightning CSS、PostCSS 等工具能处理前缀和语法降级，目标浏览器由 browserslist 固定。比较 gzip 与 brotli 后大小，同时保留未压缩源映射用于排障。',
        '压缩必须保持层叠语义',
      ],
      [
        '把体积变成发布预算',
        '为首页、组件包和路由包设 KB 预算，构建失败时指出超出项。分析规则数、自定义属性数、重复声明与第三方占比，优先删除重复来源而不是无差别缩短类名。每次发布保存请求瀑布与 Coverage 摘要，避免 CSS 体积在多次小改动中缓慢膨胀。',
        '体积预算要进入 CI',
      ],
    ],
  },
  {
    name: css3Name(c5Stage, 'Stylelint、格式化和设计 Token 构建'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能运行 pnpm 脚本，并理解 CSS 变量、配置文件与 CI 检查的基本流程。',
    goal: '能配置 Stylelint 拦截无效语法和团队规则，把 Token 源构建为 CSS 变量，并让格式化、校验、类型检查和构建在 CI 中按固定顺序执行。',
    guidedPractice: '安装 Stylelint 与共享配置，先运行一次固定检查，再添加 `stylelint --fix` 查看哪些规则可自动修复。写一个错误色值和未知属性触发失败，随后建立 Token JSON 到 `tokens.css` 的构建脚本，并比较源值与生成文件。',
    independentPractice: '为一个新组件包配置 Stylelint、Prettier 与 Token 构建，设置禁止手写原始色值、要求自定义属性命名规范、生成文件只读。把格式检查、lint、Token 构建和产物差异检查接入 CI。',
    commonErrors: [
      'CI 运行 `stylelint --fix`，自动修改工作区却仍以成功退出，真正的规则问题没有阻断合并。',
      '手动维护 Token JSON 与 CSS 变量两份来源，设计师改一处后组件使用另一处，长期出现版本漂移。',
    ],
    sourceRefs: [
      'Stylelint Documentation. https://stylelint.io/',
      'Style Dictionary Documentation. https://styledictionary.com/',
      'Lightning CSS Documentation. https://lightningcss.dev/',
    ],
    steps: [
      [
        '规则从可验证错误开始',
        'Stylelint 基础配置先覆盖无效十六进制、未知属性、重复属性、空规则和意外的 `!important`，再按团队约定增加自定义属性命名与层级限制。规则应能解释触发的源码位置，避免一次开启大量主观格式规则。用最小错误样例验证每条关键规则确实失败。',
        '先拦截确定错误',
      ],
      [
        '自动修复与检查分开',
        '本地可使用 `stylelint --fix` 快速整理可修复项，CI 执行不带 `--fix` 的检查，确保工作区干净且退出码能阻断合并。格式化工具只处理空格与换行，lint 处理语义和约定，两者职责不要混在一个脚本里。保存前与提交时使用同一配置版本。',
        'CI 不替开发者偷偷改文件',
      ],
      [
        'Token 源保持单一',
        'Token 的 JSON 或 YAML 是源，构建脚本输出 CSS 自定义属性、主题文件和文档表格。输出文件带生成标记并禁止手改，CI 重新生成后检查 Git diff 为空。颜色、字号、间距都保留稳定 Token 名，构建失败时定位到源键而不是生成文件。',
        '生成文件不能成为第二真相',
      ],
      [
        '构建链连接层与语法降级',
        'Token 构建先输出语义变量，再由 Lightning CSS 或 PostCSS 处理目标浏览器需要的语法、压缩和前缀。`@layer`、逻辑属性与新颜色语法是否可直出由浏览器矩阵决定，不凭开发者当前浏览器判断。保存源 CSS、构建产物和 diff 便于审查。',
        '工具链要服从兼容目标',
      ],
      [
        '门禁顺序固定且可复现',
        '建议顺序为格式检查、Stylelint、Token 生成一致性、TypeScript 检查、单元与视觉测试、生产构建。每个步骤输出明确文件名和退出码，缓存只作用于下载与编译，不跳过校验。发布包记录依赖锁、Token 版本和构建时间，方便回查样式来源。',
        '同一输入必须得到同一产物',
      ],
    ],
  },
  {
    name: css3Name(c5Stage, '视觉回归、截图矩阵与审查流程'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能使用 Playwright 截图，并理解不同浏览器、字体和视口会改变绘制结果。',
    goal: '能设计跨浏览器、视口、主题和交互状态的视觉回归矩阵，使用掩码与等待策略稳定截图，并通过审查流程处理基线变化。',
    guidedPractice: '为同一组件在 Chromium、Firefox 与 WebKit 中生成亮暗主题截图，记录字体加载、动画结束与图片解码等待。给时间戳和随机头像添加稳定测试数据或掩码，比较未处理与处理后的失败噪声。',
    independentPractice: '为一个页面建立截图矩阵：3 个浏览器、2 个视口、2 个主题、4 个关键交互状态。设置像素阈值与几何断言，编写基线更新审批说明，并分类一次真实回归与一次环境噪声。',
    commonErrors: [
      '不同浏览器共用一个基线文件，渲染差异被误判为 CSS 故障。',
      '截图阈值设得过大，边框消失或文字被裁切仍低于差异比例，真实回归被放过。',
    ],
    sourceRefs: [
      'Playwright visual comparisons. https://playwright.dev/docs/test-snapshots',
      'Playwright browsers. https://playwright.dev/docs/browsers',
      'Chrome DevTools rendering. https://developer.chrome.com/docs/devtools/rendering/overview',
    ],
    steps: [
      [
        '矩阵按风险组合',
        '浏览器决定字体栅格化与 CSS 支持，视口决定布局断点，主题决定 Token 覆盖，交互状态决定焦点与浮层。矩阵要覆盖高风险组合而不是无限笛卡尔积，例如侧栏折叠加暗色、错误表单加 320px、菜单打开加键盘焦点。',
        '用风险选择截图组合',
      ],
      [
        '固定字体与数据夹具',
        '在截图前等待 `document.fonts.ready`，使用同一字体文件或系统字体策略，固定日期、头像、随机数和网络响应。动态内容可通过稳定测试数据、裁剪区域或明确掩码处理。掩码会隐藏缺陷，因此必须记录掩码原因和覆盖范围。',
        '不确定性要显式管理',
      ],
      [
        '交互截图检查行为',
        '截图 `hover`、`:focus-visible`、菜单展开、错误和加载状态时，要先用真实指针、Tab 或点击触发，等待过渡完成，再断言 DOM 属性与矩形。焦点轮廓可能超出元素截图区域，需截取父容器或使用完整页面截图。',
        '状态截图必须绑定行为',
      ],
      [
        '像素差与几何断言并用',
        '像素比较擅长发现颜色、字距和遮挡，几何断言擅长发现隐藏溢出、焦点环裁切和滚动容器边界。按浏览器配置单独阈值，低对比背景变化不能靠大阈值忽略。失败产物保存实际图、期望图、diff 与视口信息，并同时记录元素的边界矩形和滚动尺寸，避免肉眼审查漏掉被裁切区域。',
        '不同缺陷需要不同证据',
      ],
      [
        '基线更新走审查流程',
        '实现者先解释变化来自哪条设计或代码变更，审查者确认所有受影响状态都可接受后再更新基线。批量接受、自动更新与屏蔽全部失败都会让回归机制失去意义。保留基线版本与组件发布版本，回滚时能恢复旧图，并让审查记录对应到具体拉取请求和组件版本。',
        '基线是审批产物',
      ],
    ],
  },
  {
    name: css3Name(c5Stage, '组件库版本、兼容和迁移'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能维护带样式的共享组件包，并理解语义化版本、浏览器支持和依赖锁定。',
    goal: '能为设计系统定义稳定的 CSS 公共接口、浏览器支持范围和废弃策略，使用 `@supports` 与渐进增强完成可控迁移。',
    guidedPractice: '把一组组件的变量、数据属性和内部类分成公开、实验、私有三类，制作一个删除旧变量名的迁移练习。使用新的兼容 Token 别名过渡一个版本，记录旧页面未升级时是否仍正常渲染。',
    independentPractice: '为一个组件库设计 2.0 迁移方案，包含发布说明、浏览器支持、自动 codemod、旧变量兼容期、视觉回归与回滚条件。实际迁移一个页面并提交前后截图。',
    commonErrors: [
      '把 CSS 变量和内部类名视为没有 API 的私人物品，直接删除后所有下游页面同步失效。',
      '只在本机浏览器验证新语法，没有按声明的浏览器矩阵测试回退，旧内核用户看到无样式组件。',
    ],
    sourceRefs: [
      'MDN @supports. https://developer.mozilla.org/en-US/docs/Web/CSS/@supports',
      'MDN Browser compatibility. https://developer.mozilla.org/en-US/docs/Web/API/Window/navigator',
      'web.dev Progressive enhancement. https://web.dev/articles/progressive-enhancement',
    ],
    steps: [
      [
        'CSS 公共接口需要清单',
        '公开接口包括组件根属性、状态属性、自定义属性、可继承 Token 和公开伪元素，内部类名、DOM 层级与偶然计算值不属于稳定契约。为每项标注用途、默认值、兼容期和负责人，删除公共接口要走废弃流程而不是随重构消失。',
        '样式也有版本化 API',
      ],
      [
        '浏览器支持写成构建目标',
        '把支持的浏览器版本写入 browserslist 与文档，再让构建工具决定哪些语法需要降级。使用 `@supports` 为容器查询、新颜色或 popover 提供增强，不把这些能力作为基础功能唯一入口。测试矩阵至少覆盖支持范围和最低版本。',
        '兼容承诺要能被工具读取',
      ],
      [
        '渐进增强保留基础可用',
        '先提供普通类名、媒体查询和可读颜色，再用 `@supports` 增加容器查询布局、锚点定位或离散过渡。可以用 `@supports not (...)` 补普通文档流样式，但更简单的是让基础规则本身完整，支持分支只改善布局。删除旧语法前统计下游使用情况，确保无增强版本仍能完成主要任务。',
        '增强层不能变成单点依赖',
      ],
      [
        '兼容别名支持平滑迁移',
        '发布新变量 `--color-action-strong` 时，可暂时让 `--color-action` 指向它，或在旧变量存在时保留回退映射。注意变量循环与新主题覆盖顺序。记录别名计划删除的版本，Codemod 批量替换后由视觉回归确认。',
        '迁移期需要可观察的旧接口',
      ],
      [
        '发布与回滚都包含样式',
        '发布记录包版本、Token 源、浏览器矩阵、截图基线、兼容别名和已知差异。回滚不仅恢复 JavaScript 包，还要恢复 CSS 与 Token 产物，避免代码回退而样式前进。灰度发布观察布局错误、焦点异常和样式下载失败。',
        '版本回滚必须覆盖 CSS 制品',
      ],
    ],
  },
  {
    name: css3Name(c5Stage, '企业后台设计系统毕业项目'),
    track,
    contentStatus: 'reviewed',
    minutes: 51,
    prerequisite: '完成本课程前五个阶段，能独立实现响应式布局、主题、组件状态和样式质量门禁。',
    goal: '从空目录交付一套支持桌面、平板、手机、亮暗主题与键盘操作的后台设计系统，并提供 Token、组件文档、视觉回归和性能预算证据。',
    guidedPractice: '搭建设计系统骨架：Token 源、CSS 层序、应用壳、按钮、表单、表格、对话框与通知。为每个组件建立状态展示页，运行 Stylelint、Token 生成检查、截图矩阵与首屏 CSS 体积报告，记录第一轮失败项。',
    independentPractice: '完成一个可演示后台页面，覆盖侧栏折叠、表格横向滚动、表单错误、菜单浮层、暗色主题和 320px 手机视图。交付运行说明、迁移说明、性能预算、可访问性检查和一次故障回滚演练。',
    commonErrors: [
      '项目只展示漂亮的首屏，缺少错误、空数据、长文本、键盘焦点和移动端状态。',
      '设计 Token、组件源码与文档各维护一套值，毕业时已经无法说明哪个是权威来源。',
    ],
    sourceRefs: [
      'web.dev Learn CSS. https://web.dev/learn/css',
      'W3C CSS Specifications. https://www.w3.org/TR/CSS/',
      'WCAG 2.2 Quick Reference. https://www.w3.org/WAI/WCAG22/quickref/',
    ],
    steps: [
      [
        '冻结范围与验收矩阵',
        '项目范围固定为一套后台壳层与六类基础组件，验收覆盖 320、768、1024、1440px，亮暗与强制色彩，鼠标与键盘，以及空、长、错误三种内容。交付物包括源码、Token 源、组件状态页、截图基线、体积报告与运行说明。先把不做的组件写入非目标，避免范围失控。',
        '范围小但状态完整',
      ],
      [
        '建立 Token 与层叠架构',
        'Token 采用基础、语义、组件三层，CSS 按 reset、tokens、base、components、utilities 分层，主题只覆盖语义层。每个组件只消费公共变量与根属性，内部 DOM 可被重构。用循环变量、缺失变量、亮暗切换三类实验验证回退。',
        '先固定设计系统契约',
      ],
      [
        '实现壳层与组件状态',
        '主壳用 Grid 固定侧栏与主内容，工具栏用 Flex，表格在自身容器滚动。按钮、输入、表格、对话框、通知和菜单必须包含默认、悬停、焦点、错误、禁用与关键业务状态。浮层使用 dialog 或 popover，粘性表头与安全区在真实滚动中检查。',
        '布局、组件与交互一起验收',
      ],
      [
        '完成可访问与性能门禁',
        '执行键盘全流程、200% 缩放、对比度、非文本边界、减少动效和强制色彩检查。性能端记录首屏 CSS 体积、样式覆盖率、布局与绘制轨迹，并为列表与浮层设置预算。Stylelint、Token 生成一致性、视觉回归与生产构建全部进入 CI。',
        '质量要求必须变成自动门禁',
      ],
      [
        '交付迁移与故障演练',
        '运行另一位学习者按说明从空环境启动、添加一个页面并替换一个 Token。制造一次组件升级与样式回滚，确认旧页面仍可读、焦点可用且可恢复到上一版本。最终报告按验收矩阵列出证据、未解决风险和负责人，不把成功截图当作唯一证明。',
        '能维护和回滚才算交付',
      ],
    ],
  },
];
