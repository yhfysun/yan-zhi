// 智造设计 · 本地模板库记录。
// 模板目录和图片都来自本机静态资源，不依赖任何外部域名。

export interface DesignTemplateFloorplan {
  id: string;
  sourceKey: string;
  name: string;
  widthMm: number;
  depthMm: number;
  floors: number;
  bedrooms: number;
  hasTerrace: boolean;
  style: string;
  /** 相对于模板根目录的本地资源路径（不是 HTTP 地址） */
  planImageUrls: string[];
  exteriorImageUrls: string[];
  /** 管理员预生成的 Banana 平面效果图；按楼层索引保存，空字符串表示该层尚未生成。 */
  generatedPlanImageUrls?: string[];
  attribution: string;
  license: string;
}

/** 本机模板根目录中的 index.json 条目 */
export interface DesignTemplateIndexEntry {
  w?: number;
  h?: number;
  idx?: number;
  key?: string;
  plan?: string;
  d3?: string;
}
