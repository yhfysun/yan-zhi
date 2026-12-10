/**
 * 板卡知识库 / 故障案例库 / 原理图视图（§5.3 / §2.4 AI 排障联动 / §4.1 进阶内容）。
 *
 * 纯数据，无 IO；工作台/AI 排障直接查。所有命令模板仍受 toolchain.ts 白名单约束，
 * 这里只放"是什么/为什么/怎么修"的知识，不放可执行逻辑。
 */
import type { EmbeddedBoardProfile } from './contracts.js';
import type { TroubleshootingContext } from './toolchain.js';

/** 原理图节点（简化视图：元件/网络 + 关联引脚 + 说明）。 */
export interface SchematicNode {
  readonly ref: string;
  readonly name: string;
  readonly kind: 'ic' | 'connector' | 'crystal' | 'led' | 'button' | 'regulator' | 'header';
  readonly pins?: readonly string[];
  readonly note?: string;
}

/** 一块板的可展示知识：定位/关键参数/原理图节点/易踩坑。 */
export interface BoardKnowledge {
  readonly boardId: string;
  readonly summary: string;
  readonly keySpecs: Readonly<Record<string, string>>;
  readonly schematicNodes: readonly SchematicNode[];
  readonly pitfalls: readonly string[];
}

export const BOARD_KNOWLEDGE: readonly BoardKnowledge[] = [
  {
    boardId: 'esp32-s3',
    summary: '联网/RTOS/OTA 主力参考板（Arduino-ESP32 路线）。',
    keySpecs: { 内核: 'Xtensa LX7 双核', Flash: '8MB（视模组）', 无线: 'Wi-Fi 802.11 b/g/n + BLE 5', 下载: 'USB-CDC / UART（GPIO0 拉低进下载）' },
    schematicNodes: [
      { ref: 'U1', name: 'ESP32-S3-WROOM', kind: 'ic' },
      { ref: 'U2', name: 'USB-UART 桥 (CP2102/CH343)', kind: 'ic' },
      { ref: 'SW1', name: 'BOOT (GPIO0)', kind: 'button', pins: ['GPIO0'] },
      { ref: 'J1', name: '排针 GPIO', kind: 'header' },
    ],
    pitfalls: ['GPIO 为 3.3V 逻辑，勿直连 5V', 'ADC2 与 Wi-Fi 冲突，优先 ADC1', '自动下载失败时手动按住 BOOT 再复位'],
  },
  {
    boardId: 'esp32-s3-idf',
    summary: '同一 ESP32-S3 的 ESP-IDF 路线，底层可控、FreeRTOS/LwIP 原生。',
    keySpecs: { 构建: 'idf.py set-target/build/flash/monitor', 环境: 'IDF_PATH + export.sh', 分区: '双 OTA 应用分区支持回滚' },
    schematicNodes: [{ ref: 'U1', name: 'ESP32-S3 (idf.py 下载)', kind: 'ic' }],
    pitfalls: ['未 source export.sh 直接跑 idf.py 会 command not found', 'partition_table 不足会 build 报分区溢出'],
  },
  {
    boardId: 'arduino-uno',
    summary: '经典 AVR 入门板，生态成熟、无片上联网。',
    keySpecs: { 内核: 'ATmega328P @16MHz', Flash: '32KB', 逻辑电平: '5V', 下载: 'arduino-cli (AVR core)' },
    schematicNodes: [{ ref: 'U1', name: 'ATmega328P', kind: 'ic' }, { ref: 'X1', name: '16MHz 晶振', kind: 'crystal' }],
    pitfalls: ['无硬件 ADC 高采样/无 WiFi，联网需外接', '5V 逻辑接入 3.3V 传感器需分压'],
  },
  {
    boardId: 'stc89c52',
    summary: '普中 51 学习板（STC89C52RC），Keil C51 编译 + STC-ISP 串口下载，片上无 ADC/WiFi/BLE。',
    keySpecs: { 内核: '8051 (12T)', 晶振: '11.0592MHz', Flash: '8KB', 下载: 'STC-ISP（图形工具，冷启动）', ADC: '片上无（需外部芯片）' },
    schematicNodes: [
      { ref: 'U1', name: 'STC89C52RC', kind: 'ic' },
      { ref: 'X1', name: '11.0592MHz 晶振', kind: 'crystal' },
      { ref: 'J1', name: 'USB-串口 (CH340)', kind: 'connector' },
    ],
    pitfalls: ['下载需 STC-ISP 点 Download 后冷启动上电', '波特率误差：11.0592MHz 才能整除标准波特率', '无片上 ADC，采集需 ADC0832/XPT2046 等外挂'],
  },
  {
    boardId: 'stm32f103-c8t6',
    summary: 'STM32F103C8T6 蓝 pill（Blue Pill），ArduSTM32F1 core via STCFly 串口下载。',
    keySpecs: { 内核: 'Cortex-M3 @72MHz', Flash: '64KB', RAM: '20KB', 逻辑电平: '3.3V', 下载: 'STCFly (serial, BOOT0=1)' },
    schematicNodes: [
      { ref: 'U1', name: 'STM32F103C8T6', kind: 'ic' },
      { ref: 'X2', name: '8MHz HSE 晶振', kind: 'crystal' },
      { ref: 'S1', name: 'BOOT0 跳线', kind: 'button', pins: ['BOOT0'] },
      { ref: 'USB', name: 'Micro-USB (经 CH340 到 USART1)', kind: 'connector' },
    ],
    pitfalls: ['下载要 BOOT0=1 + 复位，完事改回 BOOT0=0 才能跑固件', '山寨 C8T6 可能实为 C6T6（64KB 被标 128KB），编译目标选错会校验失败', '3.3V 且部分 GPIO 非 5V 容忍'],
  },
];

const KNOWLEDGE_INDEX = new Map(BOARD_KNOWLEDGE.map((k) => [k.boardId, k]));

export function boardKnowledgeOf(boardId: string): BoardKnowledge | undefined {
  return KNOWLEDGE_INDEX.get(boardId);
}

/** 板卡 → 课程模块 6–9 的进阶内容映射（真机：RTOS/联网/工业/综合采集）。 */
export const ADVANCED_MODULE_CONTENT: Readonly<Record<number, { title: string; boards: readonly string[]; notes: readonly string[] }>> = {
  6: { title: 'RTOS 入门：任务与队列', boards: ['esp32-s3', 'esp32-s3-idf'], notes: ['ESP-IDF 自带 FreeRTOS；arduino-ESP32 亦可用 Task', '观察 uxTaskGetStackHighWaterMark 校栈，串口打印任务态'] },
  7: { title: '联网与 OTA', boards: ['esp32-s3', 'esp32-s3-idf'], notes: ['HTTP/MQTT 客户端；双分区 OTA 失败回滚', '下载用 USB-CDC，OTA 走 Wi-Fi，两条路径都验证'] },
  8: { title: '工业通信：Modbus RTU', boards: ['stm32f103-c8t6', 'arduino-uno'], notes: ['RS-485 + Modbus RTU（CRC-16），用 protocols.ts 的编解码验证', '注意半双工方向控制与终端电阻'] },
  9: { title: '综合数据采集', boards: ['esp32-s3', 'stm32f103-c8t6'], notes: ['多通道曲线（ChannelSpec）+ CSV 增量导出 + 证据回写', '断线重连（TCP 桥 reconnectable）不丢已采数据'] },
};

/** 故障案例库：从排障上下文匹配可操作修复建议。 */
export interface FaultCase {
  readonly id: string;
  readonly keywords: readonly string[];
  readonly cause: string;
  readonly fix: string;
}

export const FAULT_CASES: readonly FaultCase[] = [
  { id: 'fc-toolchain', keywords: ['toolchain-missing', 'not found', 'ENOENT'], cause: '工具链不在 PATH 或未安装', fix: '安装 arduino-cli/Keil/ESP-IDF 并加入 PATH；idf.py 先 source export.sh' },
  { id: 'fc-driver', keywords: ['driver-missing', 'ch340', 'cp210', '无法打开'], cause: 'USB 串口驱动缺失/COM 口不存在', fix: '装 CH340/CP210x 驱动，设备管理器确认 COM 号' },
  { id: 'fc-busy', keywords: ['port-occupied', 'busy', 'access denied', '拒绝访问'], cause: '串口被其它程序占用', fix: '关闭串口助手/监视器/IDE 后重试' },
  { id: 'fc-espboot', keywords: ['sync', 'esp', 'bootloader', 'flash-failed'], cause: 'ESP32 未进下载模式', fix: '按住 BOOT(GPIO0) 再点复位，或选 auto-program' },
  { id: 'fc-bluepill', keywords: ['stcfly', 'stm32', 'boot0'], cause: '蓝 pill 未进串口下载', fix: 'BOOT0=1 上电/复位完成 STCFly 下载，再 BOOT0=0 复位运行' },
  { id: 'fc-stc', keywords: ['manual-required', 'stc-isp', 'stc89'], cause: 'STC89C52 下载是图形流程', fix: 'STC-ISP 选 .hex、设 COM/波特率、点 Download 后冷启动上电' },
  { id: 'fc-build', keywords: ['build-error', 'fqbn', 'undefined reference'], cause: 'FQBN/目标型号或依赖不匹配', fix: '核对 --fqbn 与芯片型号；缺核先跑 core 安装引导' },
];

/** 按排障上下文/关键词匹配故障案例（AI 联动与工作台"为什么失败"面板共用）。 */
export function matchFaultCases(input: TroubleshootingContext | { kind: string; digest?: string }, limit = 3): FaultCase[] {
  const kind = 'kind' in input ? input.kind : '';
  const digest = 'digest' in input ? String(input.digest ?? '') : '';
  const hay = `${kind} ${digest}`.toLowerCase();
  return FAULT_CASES
    .map((fc) => ({ fc, score: fc.keywords.reduce((n, kw) => n + (hay.includes(kw.toLowerCase()) ? 1 : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.fc);
}

/** 板卡是否支持某进阶模块（据 moduleSupport + 知识库综合）。 */
export function advancedBoardsForModule(module: number, profiles: readonly EmbeddedBoardProfile[]): EmbeddedBoardProfile[] {
  const ids = ADVANCED_MODULE_CONTENT[module]?.boards ?? [];
  return profiles.filter((p) => ids.includes(p.id));
}