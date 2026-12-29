import { describe, expect, it } from 'vitest';
import {
  connectSchematicPins,
  createSchematicComponent,
  createSchematicDocument,
  extractSchematicNets,
  normalizeSchematicDocument,
  schematicNetlistText,
  schematicPinNet,
  schematicToBoardProject,
  validateSchematic,
} from './electronicsSchematicModel';

describe('electronics schematic model', () => {
  it('默认低电压开关原理图的全部引脚成网', () => {
    const document = createSchematicDocument('switch');
    const nets = extractSchematicNets(document);
    expect(nets.some((net) => net.label === '5V')).toBe(true);
    expect(nets.some((net) => net.label === 'GND')).toBe(true);
    const checks = validateSchematic(document);
    expect(checks.filter((item) => item.status === 'error')).toEqual([]);
    expect(schematicNetlistText(document)).toContain('U1\tESP32-C3 Mini');
  });

  it('新增器件后先报悬空，连到现有网络后恢复', () => {
    const document = createSchematicDocument('switch');
    const extra = createSchematicComponent(document, 'resistor', { x: 250, y: 450 });
    const withExtra = { ...document, components: [...document.components, extra] };
    expect(validateSchematic(withExtra).some((item) => item.id === 'sch_connectivity' && item.status === 'error')).toBe(true);
    const connected = connectSchematicPins(withExtra, { componentId: extra.id, pinId: 'A' }, { componentId: 'mcu', pinId: 'GND' });
    const connectedAgain = connectSchematicPins(connected, { componentId: extra.id, pinId: 'B' }, { componentId: 'sw1', pinId: 'B' });
    expect(validateSchematic(connectedAgain).some((item) => item.id === 'sch_connectivity' && item.status === 'error')).toBe(false);
    expect(schematicPinNet(extractSchematicNets(connectedAgain), extra.id, 'A')?.label).toBe('GND');
  });

  it('检测 5V 进入仅耐压 3.3V 的引脚和 LED 缺少限流电阻', () => {
    const document = createSchematicDocument('blank');
    const power = { ...createSchematicComponent(document, 'power-5v', { x: 50, y: 50 }), id: 'p5', ref: 'J1' };
    const sensor = { ...createSchematicComponent(document, 'i2c-sensor', { x: 300, y: 50 }), id: 'sensor', ref: 'J2' };
    const led = { ...createSchematicComponent(document, 'led', { x: 600, y: 50 }), id: 'led', ref: 'D1' };
    const ground = { ...createSchematicComponent(document, 'ground', { x: 600, y: 300 }), id: 'gnd', ref: 'GND' };
    let next = { ...document, components: [power, sensor, led, ground] };
    next = connectSchematicPins(next, { componentId: 'p5', pinId: 'OUT' }, { componentId: 'sensor', pinId: 'VCC' });
    next = connectSchematicPins(next, { componentId: 'sensor', pinId: 'GND' }, { componentId: 'gnd', pinId: 'IN' });
    next = connectSchematicPins(next, { componentId: 'sensor', pinId: 'SDA' }, { componentId: 'led', pinId: 'A' });
    next = connectSchematicPins(next, { componentId: 'led', pinId: 'K' }, { componentId: 'gnd', pinId: 'IN' });
    const checks = validateSchematic(next);
    expect(checks.find((item) => item.id === 'sch_voltage')?.status).toBe('error');
    expect(checks.find((item) => item.id === 'sch_led')?.status).toBe('error');
  });

  it('可转换到现有 PCB 原型文档并归一化恢复', () => {
    const document = createSchematicDocument('switch');
    const board = schematicToBoardProject(document);
    expect(board.parts.length).toBe(document.components.length);
    expect(board.nets.length).toBeGreaterThanOrEqual(3);
    expect(normalizeSchematicDocument(JSON.parse(JSON.stringify(document)))?.wires.length).toBe(document.wires.length);
    expect(normalizeSchematicDocument({ format: 'wrong', version: 1 })).toBeNull();
  });
});
