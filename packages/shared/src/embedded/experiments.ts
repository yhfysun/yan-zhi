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
