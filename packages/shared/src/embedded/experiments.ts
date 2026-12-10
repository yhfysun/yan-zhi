/**
 * 课程实验定义（学习层与工作层的连接点）。
 *
 * 九个实验对应方案第六节《嵌入式开发》课程主线的九个模块。课程只在此声明
 * 「这个实验要验证什么」（transport + 设备帧 + 应答规则 + 检查项），不持有串口会话；
 * 真实执行发生在嵌入式工作台（用 SerialSession 跑），完成后用 evaluate 回写证据。
 *
 * P0 全部为应用内形态：无硬件、无驱动也能完成（simulated-device / virtual-loopback）。
 */
import type { EmbeddedLessonExperiment } from './contracts.js';
import { assembleFrame } from './serial.js';

/** 课程包 id（编程分类下的第 18 个课程包，产品拍板）。 */
export const EMBEDDED_COURSE_PACKAGE_ID = '嵌入式开发';

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);

/** 各模块的命令字节，集中在此保证 deviceFrames / sendFrames / checks 口径一致。 */
const CMD = {
  boot: 0x10,
  gpioWrite: 0x20,
  gpioState: 0x21,
  adcReport: 0x30,
  adcQuery: 0x31,
  i2cRead: 0x40,
  i2cData: 0x41,
  taskStats: 0x60,
  taskQuery: 0x61,
  otaHandshake: 0x70,
  otaAck: 0x71,
  modbusRead: 0x80,
  modbusData: 0x81,
} as const;

export const EMBEDDED_EXPERIMENTS: readonly EmbeddedLessonExperiment[] = [
  {
    experimentId: 'embedded-l1-board-toolchain',
    title: '认板与工具链：读懂上电横幅',
    brief: '打开模拟设备，观察它通过 UART 上报的启动横幅，确认板卡与波特率。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceFrames: [assembleFrame(CMD.boot, ascii('BOOT'))],
    sendFrames: [],
    checks: [
      { id: 'l1-boot', title: '收到设备上报的 BOOT 横幅', kind: 'frame-received', expect: '42 4F 4F 54', note: 'ASCII “BOOT” 的字节' },
      { id: 'l1-band', title: '确认默认波特率 115200（ESP32-S3）', kind: 'manual', note: '对照右侧板卡模板核对' },
    ],
  },
  {
    experimentId: 'embedded-l2-gpio-minimal',
    title: 'GPIO 与最小工程：点亮一盏 LED',
    brief: '向模拟设备发送“置高引脚 1”的命令帧，确认设备回读引脚状态为高。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.gpioWrite, Uint8Array.from([0x01])), reply: assembleFrame(CMD.gpioState, Uint8Array.from([0x01])) }],
    sendFrames: [{ label: '置高 LED（引脚 1）', payload: assembleFrame(CMD.gpioWrite, Uint8Array.from([0x01])) }],
    checks: [
      { id: 'l2-send', title: '发出 GPIO 写命令', kind: 'frame-sent', expect: '20 01' },
      { id: 'l2-echo', title: '设备回读引脚状态为高', kind: 'frame-received', expect: '21 01' },
    ],
  },
  {
    experimentId: 'embedded-l3-timer-adc',
    title: '定时器 / ADC：采样一个通道',
    brief: '查询模拟设备的 ADC，读取通道 1 的原始采样值（0x0190 = 400）。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.adcQuery), reply: assembleFrame(CMD.adcReport, Uint8Array.from([0x01, 0x90])) }],
    sendFrames: [{ label: '查询 ADC', payload: assembleFrame(CMD.adcQuery) }],
    checks: [
      { id: 'l3-query', title: '发出 ADC 查询', kind: 'frame-sent', expect: '31' },
      { id: 'l3-report', title: '收到通道 1 采样值 0x0190', kind: 'frame-received', expect: '30 01 90' },
    ],
  },
  {
    experimentId: 'embedded-l4-i2c-sensor',
    title: 'I2C：读取传感器寄存器',
    brief: '向地址 0x68 的传感器发起读请求，取回温度寄存器值 0x2C。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.i2cRead, Uint8Array.from([0x68])), reply: assembleFrame(CMD.i2cData, Uint8Array.from([0x2C])) }],
    sendFrames: [{ label: '读 0x68 传感器', payload: assembleFrame(CMD.i2cRead, Uint8Array.from([0x68])) }],
    checks: [
      { id: 'l4-req', title: '发出 I2C 读请求（地址 0x68）', kind: 'frame-sent', expect: '40 68' },
      { id: 'l4-data', title: '取回寄存器数据 0x2C', kind: 'frame-received', expect: '41 2C' },
    ],
  },
  {
    experimentId: 'embedded-l5-protocol-crc',
    title: '串口协议：好帧与坏帧',
    brief: '在回环串口里分别发一帧校验正确的和一帧校验错误的报文，观察解析器对坏帧的标注。',
    transport: 'virtual-loopback',
    sendFrames: [
      { label: '正确帧（sum8 校验）', payload: assembleFrame(0x50, Uint8Array.from([0x07])) },
      { label: '坏帧（故意校验错误）', payload: 'AA 03 50 07 00' },
    ],
    checks: [
      { id: 'l5-good', title: '正确帧被回环收到且解析通过', kind: 'frame-received', expect: '50 07' },
      { id: 'l5-bad', title: '坏帧未被静默丢弃（界面标注校验不符）', kind: 'manual', note: '确认第二帧显示为坏帧并带偏移量/校验值' },
    ],
  },
  {
    experimentId: 'embedded-l6-rtos',
    title: 'RTOS：查看任务统计',
    brief: '查询模拟设备的任务表，确认当前有 2 个就绪任务。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.taskQuery), reply: assembleFrame(CMD.taskStats, Uint8Array.from([0x02])) }],
    sendFrames: [{ label: '查询任务表', payload: assembleFrame(CMD.taskQuery) }],
    checks: [
      { id: 'l6-stats', title: '收到任务数 = 2 的统计帧', kind: 'frame-received', expect: '60 02' },
    ],
  },
  {
    experimentId: 'embedded-l7-ota',
    title: '联网与 OTA：握手一次',
    brief: '向模拟设备发起 OTA 握手（携带魔数），确认设备返回 ACK。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.otaHandshake, ascii('OTA')), reply: assembleFrame(CMD.otaAck) }],
    sendFrames: [{ label: 'OTA 握手', payload: assembleFrame(CMD.otaHandshake, ascii('OTA')) }],
    checks: [
      { id: 'l7-hs', title: '发出 OTA 握手', kind: 'frame-sent', expect: '70' },
      { id: 'l7-ack', title: '收到设备 ACK', kind: 'frame-received', expect: '71' },
    ],
  },
  {
    experimentId: 'embedded-l8-industrial',
    title: '工业通信：读保持寄存器',
    brief: '用类 Modbus 帧读取保持寄存器 0x01，取回数值 0x01F4（= 500）。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceReplies: [{ match: assembleFrame(CMD.modbusRead, Uint8Array.from([0x01])), reply: assembleFrame(CMD.modbusData, Uint8Array.from([0x01, 0xF4])) }],
    sendFrames: [{ label: '读保持寄存器 0x01', payload: assembleFrame(CMD.modbusRead, Uint8Array.from([0x01])) }],
    checks: [
      { id: 'l8-req', title: '发出读寄存器请求', kind: 'frame-sent', expect: '80 01' },
      { id: 'l8-data', title: '收到寄存器值 0x01F4', kind: 'frame-received', expect: '81 01 F4' },
    ],
  },
  {
    experimentId: 'embedded-l9-capstone',
    title: '综合：采集设备与断线恢复',
    brief: '串联前序能力：确认上电横幅、读取传感器、发起 OTA，形成一次完整采集闭环。',
    transport: 'simulated-device',
    boardProfileId: 'esp32-s3',
    deviceFrames: [assembleFrame(CMD.boot, ascii('BOOT'))],
    deviceReplies: [
      { match: assembleFrame(CMD.i2cRead, Uint8Array.from([0x68])), reply: assembleFrame(CMD.i2cData, Uint8Array.from([0x2C])) },
      { match: assembleFrame(CMD.otaHandshake, ascii('OTA')), reply: assembleFrame(CMD.otaAck) },
    ],
    sendFrames: [
      { label: '读传感器', payload: assembleFrame(CMD.i2cRead, Uint8Array.from([0x68])) },
      { label: 'OTA 握手', payload: assembleFrame(CMD.otaHandshake, ascii('OTA')) },
    ],
    checks: [
      { id: 'l9-boot', title: '上电横幅出现', kind: 'frame-received', expect: '42 4F 4F 54' },
      { id: 'l9-sensor', title: '传感器数据读回', kind: 'frame-received', expect: '41 2C' },
      { id: 'l9-ota', title: 'OTA 完成 ACK', kind: 'frame-received', expect: '71' },
      { id: 'l9-report', title: '生成验收报告摘要（手动确认）', kind: 'manual', note: '把串口摘要与检查结论写进报告' },
    ],
  },
];

const BY_ID = new Map(EMBEDDED_EXPERIMENTS.map((e) => [e.experimentId, e]));

export function embeddedExperimentOf(id: string): EmbeddedLessonExperiment | undefined {
  return BY_ID.get(id);
}

/** 第 N 课（1 起）对应的实验 id，课程目录用它生成“在嵌入式模式打开实验”的跳转。 */
export function embeddedExperimentIdForLesson(lessonNumber: number): string | undefined {
  return EMBEDDED_EXPERIMENTS[lessonNumber - 1]?.experimentId;
}

// ───────────────────────────── 第 6–9 模块「真机内容与实验」（§4.1，依赖硬件） ─────────────────────────────

/**
 * 真机实验：把模拟实验换成真实传输（real-serial / TCP 远程桥），绑推荐板卡。
 * **不并进 EMBEDDED_EXPERIMENTS**，避免破坏「九门课 ↔ 九个 id」课程一一对应不变量；
 * 课程侧仍走上面九个，工作台在检测到真机环境时按 module 追加这些可选实验。
 */
export interface RealHardwareExperiment {
  readonly experimentId: string;
  readonly module: number;
  readonly title: string;
  readonly brief: string;
  readonly transport: 'real-serial';
  readonly boards: readonly string[];
  readonly requires: readonly string[];
  readonly steps: readonly string[];
}

export const REAL_HARDWARE_EXPERIMENTS: readonly RealHardwareExperiment[] = [
  {
    experimentId: 'embedded-r6-rtos', module: 6, title: 'RTOS（真机）：任务与堆栈水线',
    brief: '在 ESP32-S3 上跑双任务，串口打印各自计数与 uxTaskGetStackHighWaterMark。',
    transport: 'real-serial', boards: ['esp32-s3', 'esp32-s3-idf'],
    requires: ['烧录 RTOS 示例固件', '115200 连接'],
    steps: ['探测/编译/烧录 → BOOT 复位', '连接真机串口', '观察两任务交错输出 + 水线值', '同步证据（real-pass）'],
  },
  {
    experimentId: 'embedded-r7-ota', module: 7, title: '联网与 OTA（真机）：握手 + 回滚',
    brief: 'ESP32-S3 连 Wi-Fi，发 OTA 握手收 ACK；断电模拟一次失败触发回滚。',
    transport: 'real-serial', boards: ['esp32-s3', 'esp32-s3-idf'],
    requires: ['配网完成', '双分区固件'],
    steps: ['连真机串口看连接日志', '触发 OTA 握手（帧 0x70→ACK 0x71）', '断电重上电观察回滚横幅', '证据回写'],
  },
  {
    experimentId: 'embedded-r8-modbus', module: 8, title: '工业通信（真机）：Modbus RTU 读寄存器',
    brief: '蓝 pill / Uno 经 RS-485 与从站通信，读保持寄存器并用 protocols.ts 校验 CRC-16。',
    transport: 'real-serial', boards: ['stm32f103-c8t6', 'arduino-uno'],
    requires: ['RS-485 收发器 + 终端电阻', '从站地址/寄存器规划'],
    steps: ['发 modbusRequestHex(1,3,0,2)', '收帧并 decodeModbusRtu 校验 CRC', '展开字段级视图核对寄存器', '证据回写'],
  },
  {
    experimentId: 'embedded-r9-capstone', module: 9, title: '综合采集（真机）：曲线 + 断线恢复 + 报告',
    brief: '多通道采样绘制曲线，断线（TCP 桥 reconnectable）显式重连不丢数据，导出 CSV 并生成掌握度报告。',
    transport: 'real-serial', boards: ['esp32-s3', 'stm32f103-c8t6'],
    requires: ['ChannelSpec 定义', '（可选）远程实验台 TCP 桥'],
    steps: ['连接采集', '曲线暂停/缩放/游标读数', '断开后点「重连」复用端点', '增量 CSV 导出 + 证据→报告'],
  },
];

/** 某模块（6–9）的真机实验。 */
export function realHardwareExperimentsForModule(module: number): RealHardwareExperiment[] {
  return REAL_HARDWARE_EXPERIMENTS.filter((e) => e.module === module);
}
