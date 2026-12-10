export type DesignCompass = 'north' | 'south' | 'east' | 'west'
  | 'northeast' | 'northwest' | 'southeast' | 'southwest';
export type DesignClimateZone = 'coldWinter' | 'hotSummerColdWinter' | 'hotHumid' | 'unknown';
export type DesignHemisphere = 'north' | 'south' | 'unknown';
export type DesignSiteContextSeverity = 'pass' | 'warning' | 'preference';
export type DesignSiteContextKind = 'climate' | 'environment' | 'folk-preference';
export type DesignSiteContextSource = 'coordinates' | 'address-label' | 'manual' | 'unresolved';

export interface DesignEnvironmentObservations {
  floodRisk?: 'low' | 'medium' | 'high';
  noisyRoadSide?: DesignCompass;
  pollutionSide?: DesignCompass;
  waterSide?: DesignCompass;
  mountainSide?: DesignCompass;
  adjacentShadingSide?: DesignCompass;
  deadEndSide?: DesignCompass;
  powerLineSide?: DesignCompass;
}

export interface DesignDoorWindowObservations {
  mainEntranceOrientation?: DesignCompass;
  mainDoorFacesKitchen?: boolean;
  mainDoorFacesBathroom?: boolean;
  mainDoorAlignedWithLargeWindow?: boolean;
  toiletDoorFacesKitchenOrDining?: boolean;
  bedAgainstWindow?: boolean;
  bedFacesDoor?: boolean;
  beamAboveBed?: boolean;
}

export interface DesignSiteContextInput {
  latitude?: number;
  longitude?: number;
  address?: string;
  hemisphere?: DesignHemisphere;
  climateZone?: DesignClimateZone;
  environment?: DesignEnvironmentObservations;
  doors?: DesignDoorWindowObservations;
}

export interface DesignSiteContextFinding {
  id: string;
  kind: DesignSiteContextKind;
  severity: DesignSiteContextSeverity;
  message: string;
  recommendation?: string;
}

export interface DesignSiteContext {
  source: DesignSiteContextSource;
  climate: {
    hemisphere: DesignHemisphere;
    zone: DesignClimateZone;
    solarOrientation: DesignCompass | null;
    ventilation: 'crossVentilation' | 'controlledVentilation' | null;
    shading: 'externalShading' | 'winterSolarGain' | null;
  };
  findings: DesignSiteContextFinding[];
}

const ADDRESS_CLIMATE_LABELS: Array<{ pattern: RegExp; zone: DesignClimateZone; hemisphere: DesignHemisphere }> = [
  { pattern: /海南|三亚|海口|西双版纳|湛江/, zone: 'hotHumid', hemisphere: 'north' },
  { pattern: /广东|广州|深圳|东莞|佛山|广西|南宁|福建|福州|厦门|泉州|台湾/, zone: 'hotHumid', hemisphere: 'north' },
  { pattern: /江西|赣州|南昌|湖南|长沙|湖北|武汉|浙江|杭州|江苏|南京|上海|安徽|重庆|四川|成都/, zone: 'hotSummerColdWinter', hemisphere: 'north' },
  { pattern: /云南|昆明|贵州|贵阳/, zone: 'hotSummerColdWinter', hemisphere: 'north' },
  { pattern: /北京|天津|河北|山西|山东|河南|陕西|西安|甘肃|宁夏|新疆|辽宁|吉林|黑龙江|内蒙古/, zone: 'coldWinter', hemisphere: 'north' },
];

function inferClimateFromAddress(address?: string): { zone: DesignClimateZone; hemisphere: DesignHemisphere } | null {
  if (!address?.trim()) return null;
  const label = address.trim();
  const match = ADDRESS_CLIMATE_LABELS.find((item) => item.pattern.test(label));
  return match ? { zone: match.zone, hemisphere: match.hemisphere } : null;
}

function inferClimate(input: DesignSiteContextInput): Pick<DesignSiteContext, 'source' | 'climate'> {
  if (typeof input.latitude === 'number' && Number.isFinite(input.latitude)) {
    const hemisphere: DesignHemisphere = input.latitude >= 0 ? 'north' : 'south';
    const absolute = Math.abs(input.latitude);
    const zone: DesignClimateZone = absolute >= 35
      ? 'coldWinter'
      : absolute >= 23.5
        ? 'hotSummerColdWinter'
        : 'hotHumid';
    const solarOrientation: DesignCompass = hemisphere === 'north' ? 'south' : 'north';
    return {
      source: 'coordinates',
      climate: {
        hemisphere,
        zone,
        solarOrientation,
        ventilation: zone === 'coldWinter' ? 'controlledVentilation' : 'crossVentilation',
        shading: zone === 'coldWinter' ? 'winterSolarGain' : 'externalShading',
      },
    };
  }

  const manual = inferClimateFromAddress(input.address);
  if (manual || (input.climateZone && input.climateZone !== 'unknown')) {
    const zone = input.climateZone && input.climateZone !== 'unknown'
      ? input.climateZone
      : manual?.zone ?? 'unknown';
    const hemisphere = input.hemisphere && input.hemisphere !== 'unknown'
      ? input.hemisphere
      : manual?.hemisphere ?? 'unknown';
    const solarOrientation = hemisphere === 'north' ? 'south' : hemisphere === 'south' ? 'north' : null;
    return {
      source: manual ? 'address-label' : 'manual',
      climate: {
        hemisphere,
        zone,
        solarOrientation,
        ventilation: zone === 'coldWinter' ? 'controlledVentilation' : zone === 'unknown' ? null : 'crossVentilation',
        shading: zone === 'coldWinter' ? 'winterSolarGain' : zone === 'unknown' ? null : 'externalShading',
      },
    };
  }

  return {
    source: 'unresolved',
    climate: {
      hemisphere: 'unknown',
      zone: 'unknown',
      solarOrientation: null,
      ventilation: null,
      shading: null,
    },
  };
}

function finding(
  id: string,
  kind: DesignSiteContextKind,
  severity: DesignSiteContextSeverity,
  message: string,
  recommendation?: string,
): DesignSiteContextFinding {
  return { id, kind, severity, message, recommendation };
}

function climateFinding(input: DesignSiteContextInput, climate: DesignSiteContext['climate']): DesignSiteContextFinding {
  if (climate.zone === 'unknown') {
    return finding(
      'CTX-CLIMATE-01',
      'climate',
      'warning',
      '未获得可用的气候线索，暂不能自动推荐朝向策略。',
      '输入经纬度，或在地址中写明省市；也可手动选择气候分区。',
    );
  }
  const ventilation = climate.ventilation === 'crossVentilation' ? '组织穿堂通风' : '冬季控风与保温优先';
  const shading = climate.shading === 'externalShading' ? '南窗加外遮阳' : '保留冬季南向日照';
  return finding(
    'CTX-CLIMATE-01',
    'climate',
    'pass',
    `已识别 ${climate.zone} 气候，主要居住空间宜朝${climate.solarOrientation}。`,
    `按 ${ventilation} 与 ${shading} 组织门窗。`,
  );
}

function environmentFindings(input: DesignSiteContextInput, climate: DesignSiteContext['climate']): DesignSiteContextFinding[] {
  const results: DesignSiteContextFinding[] = [];
  const environment = input.environment ?? {};

  if (environment.floodRisk === 'high' || environment.floodRisk === 'medium') {
    results.push(finding(
      'CTX-FLOOD-01',
      'environment',
      'warning',
      `场地洪涝风险为${environment.floodRisk === 'high' ? '高' : '中'}。`,
      '抬高室内外高差，做场地排水和防倒灌措施；选址时应避让行洪通道。',
    ));
  }
  if (environment.pollutionSide) {
    results.push(finding(
      'CTX-POLLUTION-01',
      'environment',
      'warning',
      `识别到污染源位于${environment.pollutionSide}侧。`,
      '卧室和主要生活区避开该侧；厨房排风、油烟和卫生间排气不应再吹向主要生活区。',
    ));
  }
  if (environment.noisyRoadSide) {
    results.push(finding(
      'CTX-NOISE-01',
      'environment',
      'warning',
      `道路噪声来自${environment.noisyRoadSide}侧。`,
      '卧室远离该侧；用前院、廊、储藏间或绿化做缓冲。',
    ));
  }
  if (environment.adjacentShadingSide && environment.adjacentShadingSide === climate.solarOrientation) {
    results.push(finding(
      'CTX-SHADE-01',
      'environment',
      'warning',
      `${climate.solarOrientation}侧有相邻遮挡，主要日照面可能受影响。`,
      '抬高窗台需重新计算；用侧院或天井补充采光。',
    ));
  }
  if (environment.waterSide) {
    results.push(finding(
      'CTX-WATER-01',
      'environment',
      'pass',
      `场地临近水体位于${environment.waterSide}侧。`,
      '注意防潮、防蚊和排涝；卧室避免直接贴水布置。',
    ));
  }
  if (environment.mountainSide && climate.solarOrientation) {
    const isShelter = environment.mountainSide !== climate.solarOrientation;
    results.push(finding(
      'CTX-MOUNTAIN-01',
      'environment',
      isShelter ? 'pass' : 'warning',
      isShelter
        ? `${environment.mountainSide}侧有山体遮挡，可作背靠面。`
        : `${environment.mountainSide}侧山体可能遮挡主要日照面。`,
      isShelter ? '主要房间可结合背山面阳布局。' : '检查日照时段，必要时调整主要房间朝向或开窗高度。',
    ));
  }
  if (environment.powerLineSide) {
    results.push(finding(
      'CTX-POWERLINE-01',
      'environment',
      'warning',
      `识别到高压或架空线路位于${environment.powerLineSide}侧。`,
      '确认安全距离；长期活动空间不贴近该侧。',
    ));
  }
  return results;
}

function folkFindings(input: DesignSiteContextInput, climate: DesignSiteContext['climate']): DesignSiteContextFinding[] {
  const results: DesignSiteContextFinding[] = [];
  const doors = input.doors ?? {};
  const environment = input.environment ?? {};

  if (doors.mainDoorFacesKitchen) {
    results.push(finding(
      'CTX-FOLK-DOOR-KITCHEN-01',
      'folk-preference',
      'preference',
      '入户门直接对着厨房，属传统宅法中不喜的门厨相对。',
      '用玄关、屏风或错位开口缓冲；兼顾排烟方向。',
    ));
  }
  if (doors.mainDoorFacesBathroom) {
    results.push(finding(
      'CTX-FOLK-DOOR-BATH-01',
      'folk-preference',
      'preference',
      '入户门直接对着卫生间，属传统宅法中不喜的门卫相对。',
      '调整卫生间开门方向或增加过渡空间。',
    ));
  }
  if (doors.mainDoorAlignedWithLargeWindow) {
    results.push(finding(
      'CTX-FOLK-THROUGH-01',
      'folk-preference',
      'preference',
      '入户门与大面积窗正对，传统说法称穿堂。',
      '设置玄关或视线遮挡；同时检查冬季保温。',
    ));
  }
  if (doors.toiletDoorFacesKitchenOrDining) {
    results.push(finding(
      'CTX-FOLK-TOILET-01',
      'folk-preference',
      'preference',
      '卫生间门正对厨房或餐厅，与洁净分区相悖。',
      '改门向、错位开门或做过渡墙面。',
    ));
  }
  if (doors.bedAgainstWindow) {
    results.push(finding(
      'CTX-FOLK-BED-WINDOW-01',
      'folk-preference',
      'preference',
      '床头贴窗，传统宅法中认为缺乏稳定依靠。',
      '优先床头靠实墙；窗侧做窗帘、遮光和防潮。',
    ));
  }
  if (doors.bedFacesDoor) {
    results.push(finding(
      'CTX-FOLK-BED-DOOR-01',
      'folk-preference',
      'preference',
      '床头或床身正对房门，传统宅法中不喜门冲床。',
      '调整床向或加入衣柜/屏风视线缓冲。',
    ));
  }
  if (doors.beamAboveBed) {
    results.push(finding(
      'CTX-FOLK-BED-BEAM-01',
      'folk-preference',
      'preference',
      '床上方有梁，传统宅法中称梁压床。',
      '调整床位；结构梁下避免布置睡眠区。',
    ));
  }
  if (environment.deadEndSide && doors.mainEntranceOrientation && environment.deadEndSide === doors.mainEntranceOrientation) {
    results.push(finding(
      'CTX-FOLK-ROAD-01',
      'folk-preference',
      'preference',
      '大门正对尽端路，传统说法称路冲。',
      '用前院、绿化、照壁或抬高入户平台形成缓冲。',
    ));
  }
  if (climate.solarOrientation) {
    results.push(finding(
      'CTX-FOLK-MAIN-ORIENT-01',
      'folk-preference',
      'preference',
      `传统阳宅常取${climate.solarOrientation}向为主要采光纳气面。`,
      '结合当地气候实测确定，不作为唯一判断依据。',
    ));
  }
  return results;
}

export function deriveDesignSiteContext(input: DesignSiteContextInput): DesignSiteContext {
  const climate = inferClimate(input);
  const findings = [
    climateFinding(input, climate.climate),
    ...environmentFindings(input, climate.climate),
    ...folkFindings(input, climate.climate),
  ];
  return { ...climate, findings };
}
