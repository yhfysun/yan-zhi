// 智造设计 · 免费设计素材站点清单（单一数据源）
// core 的 design_asset_sites 工具与 UI 的「素材」面板都从这里取，避免清单两处漂移。
// 说明：这些是**外部公开站点**；下载动作由浏览器打开或（Openverse）经服务端代理拉取。

export type DesignAssetKind = '图标' | '插画' | '照片' | '音效' | '聚合';

export interface DesignAssetSite {
  /** 展示名 */
  name: string;
  /** 站点地址（可点击） */
  url: string;
  /** 素材类型（用于过滤） */
  kind: DesignAssetKind;
  /** 许可口径（务必向用户如实展示） */
  license: string;
  /** 怎么用（登录 / API / 下载方式） */
  how: string;
  /** 最适合的场景 */
  bestFor: string;
  /** 是否可经服务端免鉴权 API 直接检索（目前仅 Openverse） */
  apiSearchable?: boolean;
}

export const DESIGN_ASSET_SITES: DesignAssetSite[] = [
  {
    name: '阿里 iconfont',
    url: 'https://www.iconfont.cn',
    kind: '图标',
    license: '各图标作者授权，大部分可商用（逐个看标注）',
    how: '需登录；搜索关键词 → 选图标 → 下载 SVG/PNG 或复制代码。中文图标最全的首选。',
    bestFor: '界面图标、流程节点图标、中文语境图标',
  },
  {
    name: '字节 IconPark',
    url: 'https://iconpark.oceanengine.com',
    kind: '图标',
    license: 'Apache 2.0（可商用）',
    how: '免登录；在线调颜色/线宽/尺寸 → 导出 SVG/PNG。风格统一（一套图标系）。',
    bestFor: '成套统一风格的图标、需要自定义颜色的图标',
  },
  {
    name: 'Remix Icon',
    url: 'https://remixicon.com',
    kind: '图标',
    license: 'Apache 2.0（可商用）',
    how: '免登录；搜索 → 下载 SVG/PNG。线面两套风格。',
    bestFor: '简洁线条图标',
  },
  {
    name: 'unDraw',
    url: 'https://undraw.co/illustrations',
    kind: '插画',
    license: '自定义许可（可商用、免署名）',
    how: '免登录；选主题色 → 下载 SVG/PNG。扁平人物插画。',
    bestFor: '封面配图、概念场景插画',
  },
  {
    name: 'Openverse',
    url: 'https://openverse.org',
    kind: '聚合',
    license: 'CC 各类授权（按图标注）',
    how: '免鉴权 API 直拉（本工作台已内置检索）：按英文关键词返回缩略图与许可。',
    bestFor: '程序化批量找图、真实照片素材',
    apiSearchable: true,
  },
  {
    name: 'Pixabay',
    url: 'https://pixabay.com',
    kind: '照片',
    license: 'Pixabay 许可（可商用免署名）',
    how: '需登录下载；也有 API（需免费申请 key）。',
    bestFor: '高质量真实照片、背景图',
  },
  {
    name: 'Pexels',
    url: 'https://www.pexels.com',
    kind: '照片',
    license: 'Pexels 许可（可商用免署名）',
    how: '需登录下载；API 需免费 key。',
    bestFor: '高质量人像/场景照片、视频素材',
  },
  {
    name: 'Freepik',
    url: 'https://www.freepik.com',
    kind: '插画',
    license: '免费需署名（或订阅免署名）',
    how: '需登录；下载注明出处。',
    bestFor: '精美插画与设计模板',
  },
];

/** 按类型过滤；'全部' / 空 → 返回全部。类型词做包含匹配（如 '照片' 命中 '照片'）。 */
export function filterDesignAssetSites(kind?: string): DesignAssetSite[] {
  const value = (kind ?? '').trim();
  if (!value || value === '全部') return [...DESIGN_ASSET_SITES];
  return DESIGN_ASSET_SITES.filter((site) => site.kind.includes(value) || value.includes(site.kind));
}

export const DESIGN_ASSET_KIND_FILTERS = ['全部', '图标', '插画', '照片', '聚合'] as const;
