import { describe, expect, it } from 'vitest';
import { buildRemoteEditableSnapshot } from './designStudioRemoteEditable';

const FLOOR = [
  '/house/Size,12000,11100,55',
  '/house/HInterPoint1,55,0,55,0',
  '/house/HInterPoint2,1255,12000,55,12000',
  '/house/HInterPoint3,1255,12000,1055,12000',
  '/house/HInterPoint4,55,0,1055,0',
  '/house/HWall11,1,2,24,Top,Wall',
  '/house/HWall12,2,3,24,Left,Wall',
  '/house/HWall13,3,4,24,Bottom,Wall',
  '/house/HWall14,4,1,24,Left,Wall',
  '/house/HWin21,11,0.5,2100',
  '/house/HDoor31,13,0.5,1800,Gate,Bottom',
  '/house/HText41,630,500,680,520,20:客厅 20㎡ ,True',
  '/house/HSafa51,100,100,200,200,Left,,1,False',
  '/house/HTable52,300,300,400,420,Bottom,,1',
].join('\r\r\n');

const FLOOR_WITH_UNLABELLED_STRIP = [
  '/house/Size,12000,10000,55',
  '/house/HInterPoint1,55,0,55,0',
  '/house/HInterPoint2,1255,12000,55,12000',
  '/house/HInterPoint3,1255,12000,1055,12000',
  '/house/HInterPoint4,55,0,1055,0',
  '/house/HInterPoint5,55,0,555,0',
  '/house/HInterPoint6,1255,12000,555,12000',
  '/house/HWall11,1,2,24,Top,Wall',
  '/house/HWall12,2,3,24,Left,Wall',
  '/house/HWall13,3,4,24,Bottom,Wall',
  '/house/HWall14,4,1,24,Left,Wall',
  '/house/HWall15,5,6,24,Top,Wall',
  '/house/HText41,630,430,680,450,0:客厅 50㎡ ,True',
].join('\r\r\n');

describe('图库原始可编辑户型解析', () => {
  it('直接解析墙体、门窗和楼层，不经过图片识别', () => {
    const result = buildRemoteEditableSnapshot({ floorCount: 1, floors: [FLOOR] });
    const floor = result.snapshot.floors?.floor1;
    expect(result.widthMm).toBe(12000);
    expect(result.depthMm).toBe(10000);
    expect(floor?.walls).toHaveLength(4);
    expect(floor?.walls.every((wall) => wall.kind === 'external')).toBe(true);
    expect(floor?.openings).toHaveLength(2);
    expect(floor?.openings.find((item) => item.kind === 'window')).toMatchObject({
      center: 6000,
      width: 2100,
      code: 'C1',
    });
    expect(floor?.openings.find((item) => item.kind === 'door')).toMatchObject({
      center: 6000,
      width: 1800,
      double: true,
      code: 'M1',
    });
    expect(result.snapshot.customRooms?.floor1?.[0]?.name).toBe('客厅');
    expect(result.furnitureSnapshot.floor1.map((item) => item.name)).toEqual(['沙发', '餐桌']);
    expect(result.furnitureSnapshot.floor1[0]).toMatchObject({
      kind: 'seating',
      x: 450,
      y: 8575,
      w: 1000,
      h: 950,
    });
  });

  it('同一空间标签只分配一次，未标注的底层狭长区域不会被复制成第二个客厅', () => {
    const result = buildRemoteEditableSnapshot({ floorCount: 1, floors: [FLOOR_WITH_UNLABELLED_STRIP] });
    const rooms = result.snapshot.customRooms?.floor1 || [];
    expect(rooms).toHaveLength(2);
    expect(rooms.filter((room) => room.name === '客厅')).toHaveLength(1);
    expect(rooms.some((room) => room.name.startsWith('房间 '))).toBe(true);
  });
});
