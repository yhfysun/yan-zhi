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

const OPEN_PLAN_FLOOR = [
  '/house/Size,12000,10000,55',
  '/house/HInterPoint1,55,0,55,0',
  '/house/HInterPoint2,1255,12000,55,0',
  '/house/HInterPoint3,1255,12000,1055,0',
  '/house/HInterPoint4,55,0,1055,0',
  '/house/HWall11,1,2,24,Top,Wall',
  '/house/HWall12,2,3,24,Right,Wall',
  '/house/HWall13,3,4,24,Bottom,Wall',
  '/house/HWall14,4,1,24,Left,Wall',
  '/house/HText41,250,450,360,480,0:客厅 50㎡ ,True',
  '/house/HText42,900,450,1010,480,1:餐厅 30㎡ ,True',
  '/house/HStaircase51,467,67,843,377,Top,,U,1000,1760,1000,250,8,7,8,156.5,3600,True',
  '/house/HElevator52,567,167,743,348,Top,,NoWall',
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
      y: 8550,
      w: 1000,
      h: 1000,
    });
  });

  it('同一开放空间内的多个源站标签分别生成房间，并保留楼梯、电梯与完整楼层', () => {
    const result = buildRemoteEditableSnapshot({
      floorCount: 3,
      floors: [
        OPEN_PLAN_FLOOR,
        OPEN_PLAN_FLOOR.replace('0:客厅', '2:主卧').replace('1:餐厅', '3:书房'),
        OPEN_PLAN_FLOOR.replace('0:客厅', '4:娱乐室').replace('1:餐厅', '5:露台'),
      ],
    });
    expect(Object.keys(result.snapshot.floors || {})).toEqual(['floor1', 'floor2', 'floor3']);
    expect(result.snapshot.customRooms?.floor1?.map((room) => room.name)).toEqual(['客厅', '餐厅']);
    expect(result.snapshot.customRooms?.floor2?.map((room) => room.name)).toEqual(['主卧', '书房']);
    expect(result.snapshot.customRooms?.floor3?.map((room) => room.name)).toEqual(['娱乐室', '露台']);
    expect(result.furnitureSnapshot.floor1.map((item) => item.name)).toEqual(['楼梯', '电梯']);
    expect(result.furnitureSnapshot.floor1.find((item) => item.name === '楼梯')).toMatchObject({
      x: 4120,
      y: 6780,
      w: 3760,
      h: 3100,
    });
  });

  it('未标注的残余连通域不会被凭空生成为房间', () => {
    const result = buildRemoteEditableSnapshot({ floorCount: 1, floors: [FLOOR_WITH_UNLABELLED_STRIP] });
    const rooms = result.snapshot.customRooms?.floor1 || [];
    expect(rooms).toHaveLength(1);
    expect(rooms[0]?.name).toBe('客厅');
    expect(rooms.some((room) => room.name.startsWith('房间 '))).toBe(false);
  });
});
