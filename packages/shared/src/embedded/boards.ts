/**
 * 嵌入式板卡 profile（数据化，页面不散落板卡信息）。
 *
 * P0 只给「参考板模板 + 常用板卡」用于总览层展示与实验绑定；真实探测/编译/烧录属 P1，
 * 这里只提供 uploadCommandTemplate / monitorCommandTemplate 的**模板**，不执行。
 * 用户拍板：第一块参考板确定为 ESP32-S3，板卡由用户自备。
 */
import type { EmbeddedBoardProfile } from './contracts.js';

/** ESP32-S3：首块参考板（方案第七节）。 */
export const ESP32_S3_PROFILE: EmbeddedBoardProfile = {
  id: 'esp32-s3',
  vendor: 'Espressif',
  chip: 'ESP32-S3',
  frameworks: ['arduino', 'esp-idf'],
  defaultBaud: 115200,
  // 模板仅描述命令形状，P1 由 ToolchainAdapter 在白名单内替换端口/参数后执行。
  uploadCommandTemplate: 'arduino-cli upload --fqbn esp32:esp32:esp32s3:{port} {buildDir}',
  monitorCommandTemplate: 'arduino-cli monitor -p {port} -c baud={baud}',
  requirements: ['arduino-cli', 'esp32 core', 'USB 串口驱动 (CP210x/CH343)'],
  docsUrl: 'https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/',
};

/** Arduino Uno：经典入门板，仅作为课程与模板示例，P1 支持。 */
export const UNO_PROFILE: EmbeddedBoardProfile = {
  id: 'arduino-uno',
  vendor: 'Arduino',
  chip: 'ATmega328P',
  frameworks: ['arduino'],
  defaultBaud: 9600,
  uploadCommandTemplate: 'arduino-cli upload --fqbn arduino:avr:uno:{port} {buildDir}',
  monitorCommandTemplate: 'arduino-cli monitor -p {port} -c baud={baud}',
  requirements: ['arduino-cli', 'avr core'],
  docsUrl: 'https://docs.arduino.cc/hardware/uno-rev3/',
};

/** 板卡总表：id → profile。实验通过 boardProfileId 绑定。 */
export const EMBEDDED_BOARD_PROFILES: readonly EmbeddedBoardProfile[] = [
  ESP32_S3_PROFILE,
  UNO_PROFILE,
];

const BY_ID = new Map(EMBEDDED_BOARD_PROFILES.map((b) => [b.id, b]));

export function embeddedBoardProfileOf(id?: string): EmbeddedBoardProfile | undefined {
  return id ? BY_ID.get(id) : undefined;
}
