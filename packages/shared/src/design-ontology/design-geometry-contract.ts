// 智造设计 · 路径 B：应用侧确定性几何条件与掩膜资产契约。
// 条件坐标与原始平面几何一致（mm）；mask PNG 使用同一 1024×1024 方形画布。

export const DESIGN_GEOMETRY_SCHEMA = 'yanzhi.design.geometry' as const;
export const DESIGN_GEOMETRY_SCHEMA_VERSION = 1 as const;

export type DesignGeometryOpeningKind = 'door' | 'window' | 'opening';
export type DesignGeometryFurnitureKind =
  | 'cabinet'
  | 'appliance'
  | 'seating'
  | 'table'
  | 'bed'
  | 'sanitary'
  | 'tv'
  | 'aircon'
  | 'decor';
export type DesignGeometryFurnitureShape = 'rect' | 'circle';

export interface DesignGeometryRoomCondition {
  id: string;
  roomId: string;
  name: string;
  areaM2: number;
  polygon: Array<[number, number]>;
  center: [number, number];
  /** 与 room_mask_png 中该房间填充色一致。 */
  maskColor: string;
}

export interface DesignGeometryOpeningCondition {
  id: string;
  /** 门窗编号：C1~C6 / M1~M6；无编号的过道洞口为空串。 */
  code: string;
  kind: DesignGeometryOpeningKind;
  wallId: string;
  /** 洞口中心沿所属墙轴线的距离（mm）。 */
  center: number;
  width: number;
  double: boolean;
  swing?: 1 | -1;
  span: { a: [number, number]; b: [number, number] };
}

export interface DesignGeometryFurnitureCondition {
  id: string;
  name: string;
  kind: DesignGeometryFurnitureKind;
  shape: DesignGeometryFurnitureShape;
  /** 包围盒左下角（mm）。 */
  x: number;
  y: number;
  w: number;
  h: number;
  height: number;
  rotation: number;
  roomId: string;
  /** 平面中心坐标（mm）。 */
  center: [number, number];
}

export interface DesignGeometryConditions {
  schema: typeof DESIGN_GEOMETRY_SCHEMA;
  schemaVersion: typeof DESIGN_GEOMETRY_SCHEMA_VERSION;
  floor: string;
  floorLabel: string;
  storey_count: number;
  width_mm: number;
  depth_mm: number;
  rooms: DesignGeometryRoomCondition[];
  openings: DesignGeometryOpeningCondition[];
  furniture: DesignGeometryFurnitureCondition[];
}

export interface DesignGeometryAssetBundle {
  /** 纯墙线/门窗 SVG：无房间底色、无家具、无文字标注与尺寸/轴号。 */
  linework_svg: string;
  /** 模型参考户型的干净线稿：保留房间名、房间底色、家具与墙门窗，去掉轴号/尺寸/门窗编号/面积/图签。 */
  plan_svg?: string;
  wall_mask_png: string;
  opening_mask_png: string;
  room_mask_png: string;
  contour_mask_png?: string;
  furniture_mask_png?: string;
  overlay_png?: string;
  /** 房间颜色到 room 条件的映射，避免网关按位图颜色猜测房间。 */
  room_mask_palette?: Record<string, string>;
}

export interface DesignGeometryPayload {
  schema: typeof DESIGN_GEOMETRY_SCHEMA;
  schemaVersion: typeof DESIGN_GEOMETRY_SCHEMA_VERSION;
  conditions: DesignGeometryConditions;
  assets: DesignGeometryAssetBundle;
}
