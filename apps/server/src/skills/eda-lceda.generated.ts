// 2026-12-23：嘉立创EDA硬件设计自动化技能（手工提炼版，来源：嘉立创官方 CLI 文档
// https://prodocs.lceda.cn/cn/api/guide/cli.html + 2026-12 实测文章两篇）。
// 融入方案要点：lceda-pro CLI 随专业版客户端（≥4.1.70）自带、半离线免登录，
// agent 用现有 shell/cmd 工具即可驱动全流程；本技能只教范式与红线，不新增工具。
// 用途：db.ts 并入 builtinSkillDefaults + SKILL_BODY_REFRESH_IDS（带 references 一并刷）。

export interface EdaLcedaSkillSeed {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  body: string;
  filesJson?: string;
}

export const EDA_LCEDA_SKILL_SEEDS: EdaLcedaSkillSeed[] = [
  {
    id: 'skill_eda_lceda',
    name: '嘉立创EDA画电路板',
    category: '硬件',
    description: '用户要做硬件、画电路板、PCB 打样、做小键盘/开关板/传感器板等实体电子设备时触发：通过嘉立创EDA专业版客户端内置官方命令行 lceda-pro，从建工程、选器件、画原理图、PCB 布局布线、DRC 到导出 Gerber/BOM 打样包全流程自动完成。',
    triggers: [
      '画电路板', '画PCB', '做硬件', '打样', '电路设计', '电路板', 'PCB',
      '嘉立创', '立创EDA', 'lceda', '原理图', '面包板转正式板', '焊接板',
      '做一块板', '硬件项目', '打板',
    ],
    body: `用嘉立创EDA专业版（桌面客户端 ≥4.1.70）内置的官方 CLI \`lceda-pro\`，把用户的硬件需求一路做到「可打样」。完整命令序列、提示词模板与踩坑清单在 references/cli-guide.md，动手前先读。

## 前置检查（先探后动，不凭记忆猜）

1. 客户端通道：跑 \`lceda-pro doctor\` 确认端点连接。失败不要瞎试，按「失败归因」引导用户。
2. 用户没装客户端（报 lceda-pro 不存在）：给引导卡，不要只报错——去嘉立创EDA官网 pro.lceda.cn 下载**专业版桌面客户端 V4.1.70 及以上**（网页版不支持 CLI）；安装后 CLI 自带，默认半离线、**无需登录**；装完重跑 doctor。
3. 工作目录必须**纯英文、无空格**（如 C:\\\\eda-work\\\\<project>），混中文/空格保存设计文件会出错；不合规就主动换合规路径并说明原因。

## 标准流程（两步式）

第一步·就绪确认：读 references/cli-guide.md → \`lceda-pro doctor\` → 与用户确认工程名、功能需求、主控倾向、板子尺寸、是否导出打样文件。
第二步·设计与自检：工程创建 → 原理图 → 器件选型（**每颗料都要立创编号，只选嘉立创贴片库有货的基础/扩展库常用料**）→ 原理图布局布线 → ERC → PCB 创建 → 导入变更 → PCB 布局布线 → **DRC 清零** → 导出 Gerber/BOM/坐标文件。

## 硬性规则

- **每阶段完成后必须自检**：返回值 ok 字段 + 磁盘产物真实存在，才算通过。发现设计错误（保险丝电流不匹配负载、信号接错引脚、地网络漏连）当场修；越改越乱就果断推倒重画新版本，不要在坏版本上缝补。
- **DRC 不清零不许进入导出**；导出后逐项核验 Gerber 包、BOM（含立创编号）、坐标文件落盘且非空。
- **下单必须用户确认**：agent 只干到「导出打样包 + 汇报推荐下单参数（板层/颜色/数量）」，把压缩包路径给用户，**绝不代替用户提交订单**。电气关键项（耐压、大电流路径、接口定义）下单前提醒用户复核——CLI 自检只能筛漏连和规则错误，筛不了电气风险。
- 任务结束汇报：工程目录、各阶段产物路径、DRC 结果、遗留风险清单。

## 失败归因（引导用户而不是甩报错）

- lceda-pro 不存在 → 未装专业版客户端或版本 <4.1.70 → 引导去官网下载。
- doctor 连接失败 → 客户端未启动或被安全软件拦截 → 请用户启动客户端后重试。
- 保存设计文件失败 → 工作路径含中文/空格 → 换纯英文路径。
- 器件库搜不到料 → 缩短关键词或改用封装名，选型必须落到有货立创编号。

→ 命令细节与实测案例：references/cli-guide.md`,
    filesJson: JSON.stringify([
      {
        path: 'references/cli-guide.md',
        content: `# lceda-pro CLI 详细操作手册

> 来源整理自嘉立创EDA官方 CLI 文档（https://prodocs.lceda.cn/cn/api/guide/cli.html）与 2026-12 实测文章，
> 其中「§1.5 本仓 2026-12-23 实测」为在言智开发机（Windows，专业版 4.1.128）真机验证的结果。
> 具体命令参数以 lceda-pro --help 与官方文档为准。

## 0. 环境要求

- 嘉立创EDA **专业版桌面客户端 ≥ V4.1.70**（网页版不支持 CLI）。
- CLI 随客户端自带，默认**半离线模式**，可免登录使用。
- 工作目录：**纯英文、无空格**，例如 C:\\\\eda-work\\\\ai-macropad-4k。
- 所有操作在**新开的嘉立创EDA窗口**后台完成，不抢占用户前台焦点。

## 0.5 CLI 命令地图（--help 实录，比文章里写的更全）

- \`doctor\`：探测端点与身份。
- \`open [--path <工程.eprj3>] [--headless]\`：打开工程并返回 sessionId；带 --path 的工程与编辑器**双向同步**（磁盘改动自动重载、编辑器保存自动落盘）；\`--headless\` 后台渲染不弹窗。
- \`invoke --session <id> --ext <extUuid> --name <函数>\`：调用编辑器扩展函数（ok:true 只代表代码执行了，不代表业务成功——**必须再核产物**）。
- \`functions --session <id>\`：列出会话已知扩展。
- \`doc api\`：渐进查询 eda 命名空间静态 API（\`--class-name <类> [--method-name <方法>]\`，\`--search <关键词>\`）；\`doc external\` 查扩展注入 API；\`doc format\` 查 eprj3 格式。
- \`format validate <文件>\`：写完 .esch2/.epcb2/.epan2 源文件后**打开前必跑**，提前暴露结构/字段缺陷。
- \`session list|close|abort\`：会话管理（优先 close，abort 是强杀会丢未保存改动）。
- \`mode switch|query\`：离线/半离线切换（全局生效，持久化到 config.json）。
- \`--mcp stdio|http [--port 3030]\`：**内置 MCP server**——后续应用侧接入可直接走 MCP，不必 shell 包装。

## 1.5 本仓 2026-12-23 实测（Windows，专业版 4.1.128）

- 客户端安装：官方源 \`https://image.lceda.cn/files/lceda-pro-windows-x64-<版本>.exe\`（注意下载页 \`data-url\` 是相对路径 \`/files/...\`，**直链要换成 image.lceda.cn 域名**，lceda.cn 域名下 /files/ 会 404）。安装包约 227MB，NSIS 静默安装 \`/S\` 可用，装到 \`C:\\Program Files\\lceda-pro\`。
- ⚠️ **stdout 大坑（Windows）**：\`& lceda-pro.exe xxx > out.txt\` 拿到的是**空文件**；必须用管道（PowerShell 里 \`... | Out-String\`）或 \`Start-Process -Wait -RedirectStandardOutput\`，否则读到的全是空——所有脚本/工具包装都要按这个写。
- \`doctor\` 两态：客户端未启动时返回 \`connected:false\`（ok 仍为 true，别误判成功）；启动客户端后变 \`connected:true, versionMatch:true\`。**agent 必须检查 connected 字段**。
- \`open --path <新建路径> --headless\` 实测成功返回 sessionId（508ms）；\`functions\` 能列出内置扩展（eext-common 等）；\`doc api\` 可用，\`doc api --search "英文短语"\` 搜索面较窄（实测 0 命中），**按 \`doc api\` 顶层类型列表（DMT_Board / DMT_Pcb / DMT_EditorControl / ILIB_* 等）逐类下钻更可靠**。
- \`session close --session <id>\` 实测正常关闭。
- 设计全流程走 \`invoke\` 驱动 eda 命名空间函数；具体函数名以 \`doc api --class-name <类>\` 实时查询为准，不要凭文章记忆硬编码。

## 1. 就绪检查

lceda-pro doctor 确认端点连接（ok=true）。随后与用户确认：工程名称、功能需求、主控倾向、板子尺寸、是否导出打样文件。

## 2. 设计需求提示词模板（按需替换占位）

用嘉立创EDA专业版的命令行 lceda-pro，从零做一块「<产品名>」：
1. 主控用 <型号，如 CH552G 内置USB、免外接晶振>，<接口，如 USB-C 供电兼HID通信，配5.1kΩ CC下拉电阻和0.5A自恢复保险丝>
2. <外设描述：按键/LED/传感器数量与接法>
3. <电源与去耦：每颗 LED 配0.1uF去耦电容，主控电源端 4.7uF+0.1uF 滤波电容>
4. 两层板 <宽> × <高> mm：<顶层放什么，底层放什么>
5. 每颗料都要有立创编号，选嘉立创贴片库有货的基础库/扩展库常用料
6. 大体流程：工程创建 → 原理图创建 → 器件选型 → 原理图布局布线 → PCB创建 → 导入变更 → PCB布局布线 → DRC 清零 → 导出 Gerber、BOM、坐标文件 → 汇报下单参数（不代下单）

## 3. 全流程阶段与自检点

| 阶段 | 动作 | 通过判据 |
|---|---|---|
| 建工程 | 创建工程与原理图页 | ok=true，工程目录落盘 |
| 器件选型 | 库内搜索，确认有货 + 立创编号 | 每颗料均有编号；搜不到就换关键词/封装名 |
| 原理图 | 放置器件、连线、分模块布局 | ERC 通过；重点自查供电/保险丝电流与负载匹配、保护/信号脚位 |
| PCB 前置 | 创建 PCB、导入变更 | 变更全部导入（逐条核对数量） |
| PCB 布线 | 画板框、分区布局、自动布线 | 布线完成、穿孔合理 |
| DRC | 跑规则检查 | **0 违规才放行**；有违规逐条修复或重画 |
| 导出 | Gerber / BOM / 坐标 / 3D | 逐文件确认落盘且非空 |

## 3.5 调用时序纪律（本仓 2026-12-23 画布级实测，违者静默失败）

1. **createProject 后必须 openProject**：createProject 只建工程树条目，不打开；不 openProject 直接调 dmt_Board/dmt_Schematic 会**静默返回 undefined**（waitForReady 也救不了）。openProject 返回 true 后再 waitForReady。
2. **异步树要「等+重试」**：createBoard/openDocument 等写操作可能因树未同步返回 undefined——标准写法是失败后延时 1.5s（\`eda.sys_Timer.setTimeoutTimer\`）再重试一次，再失败才报错。实测 createBoard 首调 undefined、重试成功；整个工程初始化耗时可到 50s，invoke 的 --timeout 要给足（建议 120s+）。
3. **画布 API 双前置**：\`openDocument(documentUuid)\` 拿到 tabId 后，必须 \`waitForDocumentReady(tabId)\` 才能调 sch_/pcb_ 命名空间的图元/网表/DRC 接口，否则无效。
4. **命名空间小写驼峰**：类名 DMT_Board → 代码里 \`eda.dmt_Board\`，SCH_PrimitiveComponent → \`eda.sch_PrimitiveComponent\`（首段小写）。
5. **doc api --search 按类型名搜**：搜 \`SCH_PrimitiveComponent\` 命中，搜英文短语（"create schematic document"）为 0 命中。找不到先看 \`doc api\` 顶层类型列表逐类下钻。
6. **createProject 不初始化任何文档**：新建工程要显式 createBoard（无参自动建一对原理图/PCB 并关联），再 \`dmt_Schematic.getAllSchematicPagesInfo()\` 拿图页。
## 4. 已知坑与纠错范式（实测案例）

- **保险丝选型错**：10W 加热 @5V ≈ 2A，250mA 保险丝一通电即熔断 → 换 3A。教训：任何供电保护元件都要按实际电流核算。
- **过热保护信号接错引脚 + 地网络只连 6 个引脚**：第一版修复失败后**推倒重画第二版**反而更快更干净。教训：越改越乱就重开版本，并把上一版踩的坑列成检查清单带入第二版。
- **自检能筛什么**：漏连、规则错误（DRC/ERC 层）；**筛不了**电气与实物层风险（耐压、散热、大电流路径、连接器定义）——下单前提醒用户复核。
- 布线效率参考：692 段连线 + 54 个穿孔自动布线约 6.7 秒，布线不是瓶颈，选型和自查才是。
- 效果依赖模型能力：设计类子智能体应选用推理较强的模型。

## 5. 导出与下单

- 导出全套：**Gerber 打样包 + BOM（含立创编号）+ 坐标文件 + 3D 模型**，汇总成一个压缩包。
- 向用户汇报推荐下单参数（板层数、板材、颜色 7 选 1、数量、SMT 是否贴片），并给出压缩包路径。
- **红线：订单提交由用户在嘉立创官网手动完成**，agent 不代点。软件内导出菜单连着「元件下单 / SMT 备料 / PCB 一键打样 / 3D 外壳」，一律只指路、不代操作。

## 6. 与言智其他机制的衔接

- 设计过程截图查看：可用 computer-use 截图工具观察嘉立创EDA窗口（含 3D 视图核对外观）。
- 硬件项目规划上下文：docs/电子工坊-打板机器人与智能开关方案-2026-12-19.md，本技能是其「打板执行器」环节。
- 配置引导规范：用户未装客户端/路径不合规时，给分步引导卡（去哪下、装哪个版本、路径为何要纯英文），不许只报原始报错。
`,
      },
    ]),
  },
];
