import { describe, expect, it } from 'vitest';
import {
  BOARD_TEMPLATES,
  SMART_SWITCH_PRESETS,
  boardBom,
  boardBomCsv,
  boardPinNet,
  connectBoardPinToNet,
  createBoardProject,
  createRobotConfig,
  createSmartSwitchState,
  defaultSmartSwitchConfig,
  generateBoardGerber,
  generateEspHomeYaml,
  generateRobotFirmware,
  powerCycleSmartSwitch,
  pressSmartSwitch,
  routeBoardNet,
  simulateRobotProgram,
  smartSwitchSafetyChecks,
  toggleSmartSwitchFromRemote,
  validateBoard,
} from './electronicsStudioModel';

describe('电子工坊 · 电路打板', () => {
  it('三个板型默认布局均无 DRC 阻断项，并生成 BOM 与 Gerber 原型包', () => {
    for (const meta of BOARD_TEMPLATES) {
      const project = createBoardProject(meta.key);
      const checks = validateBoard(project);
      expect(checks.filter((item) => item.status === 'error'), meta.label).toEqual([]);
      expect(boardBom(project).length, meta.label).toBeGreaterThan(2);
      expect(boardBomCsv(project)).toContain('位号');
      const files = generateBoardGerber(project);
      expect(files.outline, meta.label).toContain('%FSLAX46Y46*%');
      expect(files.topCopper, meta.label).toContain('F.Cu prototype copper');
      expect(files.drill, meta.label).toContain('M48');
      expect(files.drill, meta.label).toContain('M30');
      expect(files.readme, meta.label).toContain('必须在 KiCad Gerber Viewer');
      const route = routeBoardNet(project, project.nets.find((net) => net.pins.length >= 2)!);
      expect(route.length).toBeGreaterThan(0);
      for (let i = 1; i < route[0].length; i++) {
        const a = route[0][i - 1];
        const b = route[0][i];
        expect(a.x === b.x || a.y === b.y).toBe(true);
      }
    }
  });

  it('继电器隔离区被占用时 DRC 会阻断，移开后恢复', () => {
    const project = createBoardProject('smart-switch-board');
    const relay = project.parts.find((item) => item.ref === 'K1')!;
    project.parts.push({
      id: 'bad',
      ref: 'U9',
      name: '侵入器件',
      kind: 'sensor',
      x: relay.x + relay.w + 1,
      y: relay.y + 4,
      w: 6,
      h: 6,
      pins: [],
    });
    expect(validateBoard(project).find((item) => item.id === 'isolation')?.status).toBe('error');
    project.parts = project.parts.filter((item) => item.id !== 'bad');
    expect(validateBoard(project).find((item) => item.id === 'isolation')?.status).toBe('pass');
  });

  it('新增器件先触发未连接 DRC，分配现有网络或新建网络后恢复', () => {
    const project = createBoardProject('smart-switch-board');
    project.parts.push({
      id: 'extra',
      ref: 'J9',
      name: '3 针排针',
      kind: 'header',
      x: 5,
      y: 25,
      w: 9,
      h: 10,
      pins: [
        { id: '1', label: 'VCC', x: 3, y: 2 },
        { id: '2', label: 'GND', x: 3, y: 5 },
        { id: '3', label: 'SIG', x: 3, y: 8 },
      ],
    });
    expect(validateBoard(project).find((item) => item.id === 'connectivity')?.status).toBe('error');
    connectBoardPinToNet(project, 'J9', '1', '5v');
    connectBoardPinToNet(project, 'J9', '2', 'gnd');
    connectBoardPinToNet(project, 'J9', '3', '__new__');
    const created = boardPinNet(project, 'J9', '3');
    expect(created?.id).toMatch(/^net_/);
    expect(validateBoard(project).find((item) => item.id === 'connectivity')?.status).toBe('error');
    connectBoardPinToNet(project, 'J2', 'SIG', created!.id);
    connectBoardPinToNet(project, 'U1', 'GPIO7', created!.id);
    expect(boardPinNet(project, 'J2', 'SIG')?.id).toBe(created!.id);
    expect(validateBoard(project).find((item) => item.id === 'connectivity')?.status).toBe('pass');
  });
});

describe('电子工坊 · 机器人', () => {
  it('避障小车程序可仿真并生成带停机与超声保护固件', () => {
    const config = createRobotConfig('rover');
    const result = simulateRobotProgram(config);
    expect(result.trace.length).toBeGreaterThan(2);
    expect(result.events.length).toBeGreaterThan(2);
    const firmware = generateRobotFirmware(config);
    expect(firmware).toContain('void stopMotors()');
    expect(firmware).toContain('OBSTACLE_STOP_CM = 20.0');
    expect(firmware).toContain('readDistanceCm() < OBSTACLE_STOP_CM');
    expect(firmware.indexOf('stopMotors();')).toBeLessThan(firmware.indexOf('void loop()'));
  });

  it('三轴舵机模板输出角度序列并使用独立 PWM 引脚', () => {
    const config = createRobotConfig('servo-arm');
    const result = simulateRobotProgram(config);
    expect(result.servoAngles).toEqual([45, 110, 70]);
    const firmware = generateRobotFirmware(config);
    expect(firmware).toContain('#include <ESP32Servo.h>');
    expect(firmware).toContain('servo[1].write(110)');
    expect(firmware).toContain('while (true)');
  });
});

describe('电子工坊 · 懒人开关', () => {
  it('生成安全默认的 ESPHome YAML，不包含真实 Wi-Fi 密码', () => {
    const config = defaultSmartSwitchConfig();
    const yaml = generateEspHomeYaml(config);
    expect(yaml).toContain('restore_mode: ALWAYS_OFF');
    expect(yaml).toContain('switch.toggle: relay');
    expect(yaml).toContain('delayed_on_off: 25ms');
    expect(yaml).toContain('ssid: !secret wifi_ssid');
    expect(yaml).not.toContain('your-wifi-password');
    expect(generateEspHomeYaml({ ...config, sensor: 'DHT22', autoHeatOn: true })).toContain('platform: dht');
  });

  it('离线时物理按键仍能切换，断电恢复遵循配置，远端离线命令不执行', () => {
    const config = defaultSmartSwitchConfig();
    let state = createSmartSwitchState();
    state = pressSmartSwitch(state, true);
    expect(state.relayOn).toBe(true);
    expect(state.online).toBe(false);
    state = pressSmartSwitch(state);
    expect(state.relayOn).toBe(false);
    expect(state.online).toBe(false);
    state = pressSmartSwitch(state, true);
    expect(state.relayOn).toBe(true);
    expect(toggleSmartSwitchFromRemote(state).relayOn).toBe(true);
    state = powerCycleSmartSwitch(state, config);
    expect(state.relayOn).toBe(false);
    expect(state.powerCycles).toBe(1);
    const danger = { ...config, restoreMode: 'RESTORE_DEFAULT_ON' as const };
    expect(powerCycleSmartSwitch(state, danger).relayOn).toBe(true);
    expect(smartSwitchSafetyChecks(danger).find((item) => item.id === 'restore')?.status).toBe('warn');
    expect(SMART_SWITCH_PRESETS.length).toBeGreaterThanOrEqual(2);
  });

  it('智能开关会阻止重复 GPIO 分配导出危险 YAML', () => {
    const config = { ...defaultSmartSwitchConfig(), buttonPin: 5 };
    const gpio = smartSwitchSafetyChecks(config).find((item) => item.id === 'gpio');
    expect(gpio?.status).toBe('error');
    expect(gpio?.detail).toContain('GPIO5');
    const outOfRange = smartSwitchSafetyChecks({ ...config, buttonPin: 4, relayPin: 30 }).find((item) => item.id === 'gpio');
    expect(outOfRange?.status).toBe('error');
  });
});
