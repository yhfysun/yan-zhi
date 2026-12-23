// 手维护（言智原创提炼）—— 多设备并行操控（NVIDIA NOCA 融入）编排纪律技能种子。
// 来源判断见仓库根 `四项目融入方案-NOCA-Filee-MengTo-MobiInfer-2026-12-23.md` §3。
// 关键判断：言智**已有**多机并行的全部原语，本技能**不新增工具、不在他人正在改的热文件里
// 另造编排代码**，只把既有零件正确组合起来：
//   - 会话隔离：ComputerControlCoordinator 按 deviceId 键控，同设备互斥、**跨设备天然并行**
//     （apps/server/src/plugins/computer-control-session.ts:144）；
//   - 多机寻址：computer_control_* 全部接受 deviceId（默认 local；远端用配对的 deviceId，
//     computer-use.ts:3407/3426、remote-control 的 deviceId 白名单）；
//   - 每设备独立授权：computer-control-policy 按 (deviceId, app) 记录；
//   - 并行扇出：spawn_subagent 一次派多个子任务、各自只开需要工具、自包含 instruction
//     （services/subagent-spec.ts:357），多路并发即 lanes；
//   - 验证闭环：computer_control_observe/act 的 VerifyPredicate + `skill_visual_persistence_loop`。
// 命中 triggers 才注入正文。

export interface NocaMultiDeviceSkillSeed {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  body: string;
  filesJson?: string;
}

export const NOCA_MULTI_DEVICE_SKILL_SEEDS: NocaMultiDeviceSkillSeed[] = [
  {
    id: 'skill_multi_device_control',
    name: '多设备并行操控',
    category: '自动化',
    description:
      '同时操控多台电脑/设备（本机 + 已配对远端机 / 虚拟机），把一项任务扇出成每机一个独立会话并行执行、各自闭环验证、汇总结果。核心：复用既有原语（按 deviceId 隔离的控制会话 + spawn_subagent 并行 + VerifyPredicate 验证），不另造编排引擎。当用户说「同时操作几台电脑 / 多台机器并行 / 分别在 A、B 上做 / 批量对每台设备 / 群控 / 同时跑 / 各台机器分别验证」等，或需要跨多台目标并行执行同类桌面操作时使用。',
    triggers: [
      '多台电脑',
      '多台机器',
      '几台电脑',
      '同时操控',
      '并行操控',
      '群控',
      '分别在这几台',
      '每台设备',
      '批量设备',
      '跨设备并行',
      '多台并行',
      'multi machine',
      'multiple devices',
    ],
    body: [
      '# 多设备并行操控（复用既有原语，别自己造并发）',
      '',
      '★ 言智已经具备多机并行操控的全部零件——会话按设备隔离、工具按 deviceId 寻址、子任务可并行派发、',
      '操作后能回看校验。你要做的是**把它们组合成"每机一路、并行推进、各自验收、最后汇总"**，',
      '而不是写新的并发调度器，也不要串行地一台做完再做下一台（那既慢又失去并行意义）。',
      '',
      '## 一、先确认"有几台、能不能碰"',
      '- 目标设备用 `deviceId` 表示：本机是 `local`；远端机器/虚拟机用其在**远程控制里配对好的 deviceId**',
      '  （见远程控制设备清单）。拿不准有哪些设备时，先向用户确认设备清单与用途，**不要凭空编 deviceId**。',
      '- 每台设备的**每个待控应用**首次都要各自授权：`computer_control_app_approval` 是按',
      '  `(deviceId, app)` 记录许可的——A 机批过不代表 B 机能控。先 `computer_control_start(deviceId=…)`，',
      '  若返回 `APP_APPROVAL_REQUIRED`，**逐台向用户确认**再批，绝不为省事一次性默认放开。',
      '',
      '## 二、扇出：每台设备一个并行子任务（关键）',
      '- 用 `spawn_subagent` 为**每台目标设备派一个子任务**，并行推进（多条 lanes 天然并发）。',
      '- 每个子任务的 `instruction` **必须自包含**（它看不到主对话）：讲清①目标设备 `deviceId`',
      '  ②要在哪台/哪个窗口做什么（用 pid/title/processName 唯一指定）③**什么算成功**（可判定判据）',
      '  ④产物/回报格式。',
      '- `tools` 只开这一路需要的工具子集（`computer_control_*`、必要时 `computer_screenshot`），',
      '  别把无关工具塞进去。**把 deviceId 写死进 instruction**，防止子任务误操作到别的机器。',
      '- 单一设备内的操作由协调器自动串行（同 deviceId 同时只允许一个活动会话），**跨设备并行是安全的**',
      '  ——这正是 NOCA「多桌面任务隔离」的等价能力，无需额外加锁。',
      '',
      '## 三、每一路都走"观测→动作→验证"闭环（别只发指令就交差）',
      '- 每路：`computer_control_observe`（取当前窗口证据）→ `computer_control_act`（带 VerifyPredicate',
      '  写清"做完应看到什么"）→ 回看是否达标；不达标按差异定位再改。',
      '- 这套收敛与停止规则统一走 `skill_visual_persistence_loop`：每路都有客观判据、有限轮次、',
      '  发散即停——**绝不用"指令已发出/文件已生成"冒充"该设备上真的生效了"**。',
      '- 一路失败或需要人工接管，**不影响其它路**（隔离）：失败的如实报告是哪台、卡在哪，其余继续。',
      '',
      '## 四、汇总与红线',
      '- 全部子任务回来后，给一张**按设备聚合的结果表**：设备 | 做了什么 | 判据是否达标 | 产物/异常。',
      '  有未达标的就点名，不要因为"多数成功"而粉饰。',
      '- **不越权**：只在用户明确要并行操控、且逐台完成授权的前提下操作；对生产/财务/安全类窗口',
      '  一律确认后再动（`actionRequiresConfirmation`：external_send/destructive/financial/security 需确认）。',
      '- **不空跑**：拿不到设备清单、没配对、没授权时，先把前置条件讲清楚再执行，不假装已群控。',
      '- 会话有 idle 超时会自动结束；长任务要在每路里分段 observe/act 保持活动，结束后清理会话。',
      '',
      '## 相关',
      '- `skill_visual_persistence_loop`：每一路的视觉一致性验证循环（客观判据、有限轮次、发散即停）。',
      '- 远程控制相关：远端设备的配对与 deviceId 由远程控制模块提供，本技能只负责并行编排纪律。',
    ].join('\n'),
  },
];
