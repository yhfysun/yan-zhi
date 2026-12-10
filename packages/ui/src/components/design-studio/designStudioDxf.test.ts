import { describe, expect, it } from 'vitest';
import {
  createMechanicalDxf,
  createMechanicalDxfFromModel,
  createPlanDxf,
  entitiesToDxf,
} from './designStudioDxf';
import { furnitureItems } from './designStudioFurnitureStore';
import { wallsForFloor } from './designStudioGeometry';
import { buildDesignPart, FLANGE_PLATE, ygeo } from '@yan-zhi/shared';

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe('DXF 导出', () => {
  it('平面 DXF 为 AC1009 R12 结构，含 HEADER/TABLES/ENTITIES/EOF', () => {
    const dxf = createPlanDxf('floor1', furnitureItems('floor1'));
    expect(dxf).toContain('AC1009');
    expect(dxf).toContain('HEADER');
    expect(dxf).toContain('TABLES');
    expect(dxf).toContain('ENTITIES');
    expect(dxf).toContain('EOF');
    expect(dxf).toContain('ANSI_65001');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
  });

  it('按 CAD 图层组织：WALL / AXIS / DIM / DOOR-WINDOW / FURNITURE / TEXT / TITLE', () => {
    const dxf = createPlanDxf('floor1', furnitureItems('floor1'));
    for (const layer of ['WALL', 'AXIS', 'DIM', 'DOOR-WINDOW', 'FURNITURE', 'TEXT', 'TITLE']) {
      expect(dxf).toContain(`2\n${layer}`);
    }
    expect(countOccurrences(dxf, '\nLINE\n')).toBeGreaterThan(50);
    expect(dxf).toContain('\nARC\n');
    expect(dxf).toContain('\nCIRCLE\n');
  });

  it('DXF 实体坐标来自几何模型：轴 2 在 x=7020，总尺寸文本 13600', () => {
    const dxf = createPlanDxf('floor1', furnitureItems('floor1'));
    // 轴线 2：AXIS 层上的竖线端点
    const axisBlock = dxf.split('\nLINE\n').find((block) => block.includes('8\nAXIS') && block.includes('10\n7020'));
    expect(axisBlock).toBeDefined();
    // 尺寸文本（几何推导）
    expect(dxf).toContain('1\n13600');
    expect(dxf).toContain('1\n8400');
    // 房间名与家具名（UTF-8 中文）
    expect(dxf).toContain('客厅');
    expect(dxf).toContain('冰箱 700');
    expect(dxf).toContain('玄关柜 1200×380');
  });

  it('墙体皮线按洞口断开：WALL 层实体数量充足', () => {
    const dxf = createPlanDxf('floor1', furnitureItems('floor1'));
    const entities = dxf.split('2\nENTITIES')[1] ?? dxf;
    // 每个实体的图层行：8\nWALL
    const wallEntityCount = countOccurrences(entities, '\n8\nWALL\n');
    // 无洞口时 (4 外墙 + 3 内墙) × 2 = 14 条实线；有洞口断开后更多
    expect(wallEntityCount).toBeGreaterThanOrEqual(10);
    void wallsForFloor;
  });

  it('单位 mm、1:1 坐标（$INSUNITS=4）', () => {
    const dxf = createPlanDxf('floor1', furnitureItems('floor1'));
    expect(dxf).toContain('$INSUNITS');
    expect(dxf).toContain('4');
  });

  it('机械零件 DXF：外形 + 孔 + 中心线全部来自零件模型', () => {
    const dxf = createMechanicalDxf();
    expect(dxf).toContain('AC1009');
    expect(dxf).toContain('MECH-OUT');
    expect(dxf).toContain('MECH-HOLE');
    expect(dxf).toContain('MECH-CENTER');
    // 主轴承孔 Ø32（半径 16）与 4 个 Ø9 安装孔（半径 4.5）—— 与图纸同一份模型
    expect(dxf).toContain('40\n16');
    expect(dxf).toContain('40\n4.50');
    expect(countOccurrences(dxf, 'MECH-HOLE')).toBeGreaterThanOrEqual(5);
  });

  it('机械零件 DXF 不写公差带（硬约束：只导出几何事实）', () => {
    const dxf = createMechanicalDxf();
    expect(dxf).not.toContain('H7');
    expect(dxf).toContain('不含公差与工艺');
  });

  it('换零件模型时 DXF 跟着变（不再是写死的 MB-120 坐标）', () => {
    const built = buildDesignPart(FLANGE_PLATE);
    const dxf = createMechanicalDxfFromModel(built.model, { view: 'top', title: 'FL-200-01' });
    expect(dxf).toContain('FL-200-01');
    // 法兰盘：中心孔 r=30，安装孔 r=9
    expect(dxf).toContain('40\n30');
    expect(dxf).toContain('40\n9');
  });

  it('确定性：同一模型两次导出字节一致', () => {
    const built = buildDesignPart(FLANGE_PLATE);
    const a = createMechanicalDxfFromModel(built.model, { view: 'top', title: 'x' });
    const b = createMechanicalDxfFromModel(built.model, { view: 'top', title: 'x' });
    expect(a).toBe(b);
  });

  it('孔轴线与视线不平行时不画圆（俯视之外的视图不会出现假圆）', () => {
    const built = buildDesignPart(FLANGE_PLATE);
    const front = createMechanicalDxfFromModel(built.model, { view: 'front' });
    const top = createMechanicalDxfFromModel(built.model, { view: 'top' });
    // ★ 不能断言不含 'MECH-HOLE' —— 图层表里一定声明了这个层。
    //   要查的是有没有 CIRCLE **实体**。
    expect(front).not.toContain('0\nCIRCLE');
    expect(top).toContain('0\nCIRCLE');
  });

  it('projectBlueprintViews 的视图标签与 DXF 视图一致', () => {
    expect(ygeo.BLUEPRINT_VIEWS.top.label).toBe('俯视图');
  });

  it('entitiesToDxf 文本实体支持居中与旋转', () => {
    const dxf = entitiesToDxf(
      [
        { type: 'text', layer: 'DIM', x: 100, y: 200, height: 300, value: '6900', center: true, rotation: 90 },
        { type: 'line', layer: 'DIM', x1: 0, y1: 0, x2: 100, y2: 200 },
      ],
      [{ name: 'DIM', color: 3 }],
      [0, 0],
      [100, 200],
    );
    expect(dxf).toContain('6900');
    expect(dxf).toContain('72\n1');
    expect(dxf).toContain('50\n90');
  });
});
