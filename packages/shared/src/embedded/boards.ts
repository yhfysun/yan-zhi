/**
 * 嵌入式板卡 profile（数据化，页面不散落板卡信息）。
 *
 * P0：总览展示 + 实验绑定，只提供 upload/monitor 模板，不执行。
 * P1：补 toolchain / build / detect / connect / moduleSupport，配合
 *   `toolchain.ts` 的**命令白名单**执行探测/编译/烧录/监视；真实串口属服务端协调器。
 * 用户拍板：首块参考板 ESP32-S3（自备）；新增 stc89c52 普中 51 学习板作"地基真机"。
 */
import type { EmbeddedBoardProfile } from './contracts.js';

/** ESP32-S3：参考板（方案第七节）。覆盖联网/RTOS/OTA，几乎全模块原生。 */
export const ESP32_S3_PROFILE: EmbeddedBoardProfile = {
  id: 'esp32-s3',
  vendor: 'Espressif',
  chip: 'ESP32-S3',
  frameworks: ['arduino', 'esp-idf'],
  defaultBaud: 115200,
  // 模板仅描述命令形状，P1 由 ToolchainAdapter 在白名单内替换端口/参数后执行。
  uploadCommandTemplate: 'arduino-cli upload --fqbn esp32:esp32:esp32s3 --port {port} {buildDir}',
  monitorCommandTemplate: 'arduino-cli monitor -p {port} -c baud={baud}',
  buildCommandTemplate: 'arduino-cli compile --fqbn esp32:esp32:esp32s3 --output-dir {buildDir} {project}',
  detectCommandTemplate: 'arduino-cli version',
  toolchain: 'arduino-cli',
  connect: 'usb-cdc',
  requirements: ['arduino-cli', 'esp32 core', 'USB 串口驱动 (CP210x/CH343)'],
  docsUrl: 'https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/',
  moduleSupport: {
    1: 'native', 2: 'native', 3: 'native', 4: 'native', 5: 'native',
    6: 'native', 7: 'native', 8: 'external', 9: 'native',
  },
};

/** Arduino Uno：经典入门，AVR。无 WiFi/BLE，RTOS/CAN 不适合。 */
export const UNO_PROFILE: EmbeddedBoardProfile = {
  id: 'arduino-uno',
  vendor: 'Arduino',
  chip: 'ATmega328P',
  frameworks: ['arduino'],
  defaultBaud: 9600,
  uploadCommandTemplate: 'arduino-cli upload --fqbn arduino:avr:uno --port {port} {buildDir}',
  monitorCommandTemplate: 'arduino-cli monitor -p {port} -c baud={baud}',
  buildCommandTemplate: 'arduino-cli compile --fqbn arduino:avr:uno --output-dir {buildDir} {project}',
  detectCommandTemplate: 'arduino-cli version',
  toolchain: 'arduino-cli',
  connect: 'uart-bridge',
  requirements: ['arduino-cli', 'avr core', 'USB 串口驱动 (CH340/ATmega16U2)'],
  docsUrl: 'https://docs.arduino.cc/hardware/uno-rev3/',
  moduleSupport: {
    1: 'native', 2: 'native', 3: 'native', 4: 'native', 5: 'native',
    6: 'external', 7: 'none', 8: 'none', 9: 'external',
  },
};

/**
 * STC89C52（普中 51 学习板）：8051 内核，Keil C51 编译 + STC-ISP 串口下载。
 * 定位「地基真机」：适合课程 1–5（寄存器/GPIO/中断/定时器/UART/串口协议）；
 * ADC 需板载外部芯片（bit-bang/external），I2C/SPI 靠位操作，无 WiFi/BLE/RTOS/CAN。
 * 工具链与 arduino-cli 完全不同：build 走 UV4 -b，下载是 STC-ISP（图形工具，需人工确认）。
 */
export const STC89C52_PROFILE: EmbeddedBoardProfile = {
  id: 'stc89c52',
  vendor: 'STC(普中)',
  chip: 'STC89C52RC',
  frameworks: ['keil-c51'],
  defaultBaud: 9600,
  // STC-ISP 为图形程序，无稳定 CLI；下载需用户在工具内点"Download/冷启动"。模板仅占位，
  // toolchain 适配器会把 flash 标为 manual-confirm（不可自动执行）。
  uploadCommandTemplate: 'STC-ISP（图形工具，手动确认）：串口 {port} @ {baud} 下载 .hex',
  monitorCommandTemplate: '串口助手 / COM {port} @ {baud}',
  buildCommandTemplate: 'UV4 -b {project} -o {buildLog}',
  detectCommandTemplate: 'UV4 -v',
  toolchain: 'keil-c51',
  connect: 'uart-bridge',
  requirements: ['Keil C51 (UV4)', 'STC-ISP 下载工具', 'CH340 串口驱动'],
  docsUrl: 'https://www.stcmicro.com/',
  moduleSupport: {
    1: 'native', 2: 'native', 3: 'external', 4: 'bit-bang', 5: 'native',
    6: 'none', 7: 'none', 8: 'none', 9: 'external',
  },
};

/**
 * ESP32-S3（ESP-IDF 路线）：与 arduino-cli 版同芯片，但走原生 idf.py 工具链。
 * 用于方案 §2.1「ESP-IDF 真实适配器」——set-target/build/flash/monitor 全链，
 * 覆盖 FreeRTOS/LWIFI/OTA 底层，适合进阶课。环境探测先 `idf.py --version`。
 */
export const ESP32_S3_IDF_PROFILE: EmbeddedBoardProfile = {
  id: 'esp32-s3-idf',
  vendor: 'Espressif',
  chip: 'ESP32-S3 (ESP-IDF)',
  frameworks: ['esp-idf'],
  defaultBaud: 115200,
  // idf.py 需先 source $IDF_PATH/export.sh 进入环境；服务端适配器把
  // set-target 作为 build/flash 前置注入（见 toolchain.ts espIdfPrelude）。
  uploadCommandTemplate: 'idf.py -p {port} flash',
  monitorCommandTemplate: 'idf.py -p {port} monitor',
  buildCommandTemplate: 'idf.py -DIDF_TARGET=esp32s3 build',
  detectCommandTemplate: 'idf.py --version',
  toolchain: 'esp-idf',
  connect: 'usb-cdc',
  requirements: ['ESP-IDF v5.x（idf.py + export.sh）', 'USB 串口驱动 (CP210x/CH343)'],
  docsUrl: 'https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/',
  moduleSupport: {
    1: 'native', 2: 'native', 3: 'native', 4: 'native', 5: 'native',
    6: 'native', 7: 'native', 8: 'external', 9: 'native',
  },
};

/**
 * STM32F103C8T6（Blue Pill 蓝 pill）：ARM Cortex-M3，走 arduino-cli 的 stm32duino core，
 * FQBN `STM32:stm32:Generic_F103C8`。烧录经串口 STCFly（板载 USART1 + BOOT0 拉高进串口
 * bootloader，CH340 转 USB），与「烧录=串口下载」的普中 51 同属 uart-bridge 路线，可直接
 * 复用 arduino-cli 执行/白名单路径。片上原生 ADC(12b)/I2C/SPI/USART/bxCAN，无 WiFi/BLE。
 * 定位第二块「完整真机」板：探测→编译→烧录→监视四步全走通。
 */
export const STM32F103_BLUEPILL_PROFILE: EmbeddedBoardProfile = {
  id: 'stm32f103-c8t6',
  vendor: 'ST',
  chip: 'STM32F103C8T6 (Cortex-M3)',
  frameworks: ['arduino', 'stm32cube'],
  defaultBaud: 115200,
  // STCFly 是 arduino-cli(stm32duino) 在 F1 串口 bootloader 下的上传方式，输出 "Performing STCFly..."。
  uploadCommandTemplate: 'arduino-cli upload --fqbn STM32:stm32:Generic_F103C8 --port {port} {buildDir}',
  monitorCommandTemplate: 'arduino-cli monitor -p {port} -c baud={baud}',
  buildCommandTemplate: 'arduino-cli compile --fqbn STM32:stm32:Generic_F103C8 --output-dir {buildDir} {project}',
  detectCommandTemplate: 'arduino-cli version',
  toolchain: 'arduino-cli',
  connect: 'uart-bridge',
  requirements: ['arduino-cli', 'STM32 core (stm32duino)', 'CH340 串口驱动', '上电时 BOOT0=1 进串口下载模式'],
  docsUrl: 'https://github.com/stm32duino/Arduino_Core_STM32',
  moduleSupport: {
    1: 'native', 2: 'native', 3: 'native', 4: 'native', 5: 'native',
    6: 'external', 7: 'external', 8: 'native', 9: 'native',
  },
};

/** 板卡总表：id → profile。实验通过 boardProfileId 绑定。 */
export const EMBEDDED_BOARD_PROFILES: readonly EmbeddedBoardProfile[] = [
  ESP32_S3_PROFILE,
  ESP32_S3_IDF_PROFILE,
  UNO_PROFILE,
  STC89C52_PROFILE,
  STM32F103_BLUEPILL_PROFILE,
];

const BY_ID = new Map(EMBEDDED_BOARD_PROFILES.map((b) => [b.id, b]));

export function embeddedBoardProfileOf(id?: string): EmbeddedBoardProfile | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** 某课程模块（1–9）上"原生支持"该模块的板卡，用于"这块板适合做哪几课"。 */
export function embeddedBoardsForModule(module: number): EmbeddedBoardProfile[] {
  return EMBEDDED_BOARD_PROFILES.filter(
    (b) => (b.moduleSupport?.[module] ?? 'none') === 'native',
  );
}

/** 板卡是否覆盖某模块（native/bit-bang/external 视为可做，none 视为不可）。 */
export function embeddedBoardSupportsModule(board: EmbeddedBoardProfile, module: number): boolean {
  return (board.moduleSupport?.[module] ?? 'none') !== 'none';
}
