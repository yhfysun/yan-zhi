export type JiangxiRuleCategory = 'site' | 'layout' | 'room' | 'circulation' | 'ventilation' | 'compliance';
export type JiangxiRuleStatus = 'error' | 'warning' | 'pass';
export type JiangxiRoomKind =
  | 'living'
  | 'bedroom'
  | 'elderBedroom'
  | 'dining'
  | 'kitchen'
  | 'bathroom'
  | 'storage'
  | 'farmTool'
  | 'corridor'
  | 'stair'
  | 'terrace';
export type JiangxiOrientation = 'south' | 'north' | 'east' | 'west'
  | 'southeast' | 'southwest' | 'northeast' | 'northwest';
export type JiangxiHomesteadLandType = 'villageVacant' | 'cultivated' | 'wasteSlope';

export interface JiangxiRuralSiteInput {
  landType: JiangxiHomesteadLandType;
  plotAreaM2: number;
  buildingAreaM2?: number;
}

export interface JiangxiRuralStaircaseInput {
  treadWidthMm: number;
  riserHeightMm: number;
  flightWidthMm: number;
  landingWidthMm: number;
  platformHeadroomMm: number;
  cantilever?: boolean;
  atEndOrCorner?: boolean;
}

export interface JiangxiRuralRoomInput {
  id: string;
  kind: JiangxiRoomKind;
  floor: number;
  areaM2: number;
  widthMm?: number;
  depthMm?: number;
  orientation?: JiangxiOrientation;
  openableWindowAreaM2?: number;
  isSingleSideLight?: boolean;
}

export interface JiangxiRuralPlanInput {
  site: JiangxiRuralSiteInput;
  rooms: JiangxiRuralRoomInput[];
  staircase?: JiangxiRuralStaircaseInput;
  courtyard?: {
    wallHeightMm?: number;
    supportsParking?: boolean;
    supportsFarmEquipment?: boolean;
    supportsDrying?: boolean;
    supportsVegetableGarden?: boolean;
  };
}

export interface JiangxiRuleFinding {
  id: string;
  category: JiangxiRuleCategory;
  status: JiangxiRuleStatus;
  message: string;
  source?: string;
  objectIds?: string[];
}

export interface JiangxiPlanReview {
  region: 'jiangxi';
  findings: JiangxiRuleFinding[];
  summary: {
    passed: number;
    warnings: number;
    errors: number;
    blocked: boolean;
  };
}

const HOMESTEAD_AREA_LIMIT_M2: Record<JiangxiHomesteadLandType, number> = {
  villageVacant: 180,
  cultivated: 120,
  wasteSlope: 240,
};

const HOMESTEAD_AREA_LABEL: Record<JiangxiHomesteadLandType, string> = {
  villageVacant: '宅基地和村内空闲地',
  cultivated: '耕地',
  wasteSlope: '荒山荒坡',
};

const SOUTH_LIKE_ORIENTATIONS = new Set<JiangxiOrientation>(['south', 'southeast', 'southwest']);
const MAIN_ROOM_KINDS = new Set<JiangxiRoomKind>(['living', 'bedroom', 'elderBedroom']);

function floorAreaM2(room: JiangxiRuralRoomInput): number {
  if (room.widthMm && room.depthMm) return (room.widthMm * room.depthMm) / 1_000_000;
  return room.areaM2;
}

function finding(
  id: string,
  category: JiangxiRuleCategory,
  status: JiangxiRuleStatus,
  message: string,
  extra?: Pick<JiangxiRuleFinding, 'source' | 'objectIds'>,
): JiangxiRuleFinding {
  return { id, category, status: status, message, ...extra };
}

function checkSite(site: JiangxiRuralSiteInput): JiangxiRuleFinding {
  const limit = HOMESTEAD_AREA_LIMIT_M2[site.landType];
  const status = site.plotAreaM2 <= limit ? 'pass' : 'error';
  const delta = Math.round((site.plotAreaM2 - limit) * 10) / 10;
  return finding(
    'JX-SITE-AREA-01',
    'site',
    status,
    status === 'pass'
      ? `宅基地面积符合江西${HOMESTEAD_AREA_LABEL[site.landType]} ${limit}㎡ 上限。`
      : `江西${HOMESTEAD_AREA_LABEL[site.landType]}每户不得超过 ${limit}㎡，当前超出 ${delta}㎡。`,
    { source: '江西省农房设计和建设技术导则 1.0.6' },
  );
}

function checkFloors(rooms: JiangxiRuralRoomInput[]): JiangxiRuleFinding | null {
  const maxFloor = Math.max(1, ...rooms.map((room) => room.floor));
  if (maxFloor < 3) return null;
  return finding(
    'JX-STORY-01',
    'compliance',
    'warning',
    `当前最高 ${maxFloor} 层。江西农房导则覆盖三层及以下；三层以上必须委托有资质单位设计并履行审批。`,
    { source: '江西省农房设计和建设技术导则 1.0.2' },
  );
}

function checkRoomSize(rooms: JiangxiRuralRoomInput[]): JiangxiRuleFinding | null {
  const bad = rooms.filter((room) => (room.widthMm ?? 0) > 6000 || (room.isSingleSideLight && (room.depthMm ?? 0) > 6000));
  if (!bad.length) return null;
  return finding(
    'JX-ROOM-SIZE-01',
    'room',
    'error',
    '开间不应大于 6m，单面采光房间进深不宜超过 6m。',
    { source: '江西省农房设计和建设技术导则 4.2.6', objectIds: bad.map((room) => room.id) },
  );
}

function checkSouthLight(rooms: JiangxiRuralRoomInput[]): JiangxiRuleFinding {
  const main = rooms.filter((room) => MAIN_ROOM_KINDS.has(room.kind));
  const south = main.filter((room) => room.orientation && SOUTH_LIKE_ORIENTATIONS.has(room.orientation));
  if (main.length && south.length) {
    return finding('JX-ORIENTATION-01', 'layout', 'pass', '主要居住空间已有南向布置。');
  }
  return finding(
    'JX-ORIENTATION-01',
    'layout',
    'warning',
    '宜将客厅、卧室或老人房布置在南向；地形受限时应说明替代采光通风措施。',
    { source: '江西省农房设计和建设技术导则 4.2.3', objectIds: main.map((room) => room.id) },
  );
}

function checkDirtyCleanSeparation(rooms: JiangxiRuralRoomInput[]): JiangxiRuleFinding | null {
  const kitchen = rooms.find((room) => room.kind === 'kitchen');
  const bedrooms = rooms.filter((room) => room.kind === 'bedroom' || room.kind === 'elderBedroom');
  if (!kitchen || !bedrooms.length) return null;

  const sameFloor = bedrooms.filter((room) => room.floor === kitchen.floor);
  if (!sameFloor.length) return null;
  const isSeparated = kitchen.orientation === 'north' || kitchen.orientation === 'west';
  if (isSeparated) {
    return finding('JX-LAYOUT-DIRTY-CLEAN-01', 'layout', 'pass', '厨房与卧室功能分区基本分离。');
  }
  return finding(
    'JX-LAYOUT-DIRTY-CLEAN-01',
    'layout',
    'warning',
    '餐厨、卧室应分离；辅助房间宜靠北向或外墙侧布置。',
    { source: '江西省农房设计和建设技术导则 4.2.3', objectIds: [kitchen.id, ...sameFloor.map((room) => room.id)] },
  );
}

function checkStaircase(staircase?: JiangxiRuralStaircaseInput): JiangxiRuleFinding | null {
  if (!staircase) return null;
  const problems = [
    staircase.treadWidthMm < 220 ? '踏步宽不足 220mm' : null,
    staircase.riserHeightMm > 200 ? '踏步高超过 200mm' : null,
    staircase.flightWidthMm < 1000 ? '梯段净宽不足 1000mm' : null,
    staircase.landingWidthMm < 1200 ? '平台净宽不足 1200mm' : null,
    staircase.platformHeadroomMm < 2000 ? '平台净高不足 2000mm' : null,
    staircase.cantilever ? '不应采用悬挑楼梯' : null,
  ].filter(Boolean) as string[];

  if (!problems.length) {
    return finding('JX-STAIR-SIZE-01', 'circulation', 'pass', '楼梯尺寸符合江西农房导则。');
  }
  return finding(
    'JX-STAIR-SIZE-01',
    'circulation',
    'error',
    problems.join('；') + '。',
    { source: '江西省农房设计和建设技术导则 4.2.12', objectIds: ['staircase'] },
  );
}

function checkStairLocation(staircase?: JiangxiRuralStaircaseInput): JiangxiRuleFinding | null {
  if (!staircase) return null;
  if (!staircase.atEndOrCorner) {
    return finding('JX-STAIR-LOCATION-01', 'circulation', 'pass', '楼梯间未放在房屋尽端或转角。');
  }
  return finding(
    'JX-STAIR-LOCATION-01',
    'circulation',
    'warning',
    '楼梯间不宜设在房屋尽端和转角处。',
    { source: '江西省农房设计和建设技术导则 5.1.6', objectIds: ['staircase'] },
  );
}

function checkVentilation(rooms: JiangxiRuralRoomInput[]): JiangxiRuleFinding | null {
  const bad = rooms
    .filter((room) => ['living', 'bedroom', 'elderBedroom', 'kitchen'].includes(room.kind))
    .filter((room) => {
      if (room.openableWindowAreaM2 == null) return false;
      const floorArea = floorAreaM2(room);
      const min = room.kind === 'kitchen' ? Math.max(floorArea * 0.1, 0.6) : floorArea * 0.08;
      return room.openableWindowAreaM2 + 1e-9 < min;
    });
  if (!bad.length) return null;
  return finding(
    'JX-VENTILATION-01',
    'ventilation',
    'warning',
    '外窗可开启面积偏低，不利于夏季通风和采光。',
    { source: '江西省农房设计和建设技术导则 4.5.4', objectIds: bad.map((room) => room.id) },
  );
}

function checkCourtyard(courtyard?: NonNullable<JiangxiRuralPlanInput['courtyard']>): JiangxiRuleFinding | null {
  if (!courtyard) return null;
  const badUses = !courtyard.supportsParking || !courtyard.supportsFarmEquipment || !courtyard.supportsDrying || !courtyard.supportsVegetableGarden;
  const tooTall = (courtyard.wallHeightMm ?? 0) > 2000;
  if (!badUses && !tooTall) {
    return finding('JX-COURTYARD-01', 'site', 'pass', '庭院功能分区和围墙高度符合江西农村使用习惯。');
  }
  return finding(
    'JX-COURTYARD-01',
    'site',
    'warning',
    `庭院应兼顾停车、农机放置、晾晒和蔬果种植；围墙高度不宜大于 2m。${tooTall ? '当前围墙超高。' : '当前功能安排不完整。'}`,
    { source: '江西省农房设计和建设技术导则 3.3.4、3.3.5', objectIds: ['courtyard'] },
  );
}

export function validateJiangxiRuralPlan(input: JiangxiRuralPlanInput): JiangxiPlanReview {
  const findings: JiangxiRuleFinding[] = [];

  findings.push(checkSite(input.site));
  const storyFinding = checkFloors(input.rooms);
  if (storyFinding) findings.push(storyFinding);

  const roomSize = checkRoomSize(input.rooms);
  if (roomSize) findings.push(roomSize);
  findings.push(checkSouthLight(input.rooms));

  const dirtyClean = checkDirtyCleanSeparation(input.rooms);
  if (dirtyClean) findings.push(dirtyClean);

  const stairSize = checkStaircase(input.staircase);
  if (stairSize) findings.push(stairSize);
  const stairLocation = checkStairLocation(input.staircase);
  if (stairLocation) findings.push(stairLocation);

  const ventilation = checkVentilation(input.rooms);
  if (ventilation) findings.push(ventilation);
  const courtyard = checkCourtyard(input.courtyard);
  if (courtyard) findings.push(courtyard);

  const errors = findings.filter((item) => item.status === 'error').length;
  const warnings = findings.filter((item) => item.status === 'warning').length;
  return {
    region: 'jiangxi',
    findings,
    summary: {
      passed: findings.filter((item) => item.status === 'pass').length,
      warnings,
      errors,
      blocked: errors > 0,
    },
  };
}

