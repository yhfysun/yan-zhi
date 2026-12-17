export type CareerSourceCategory = 'public' | 'graduate' | 'state' | 'civil' | 'market' | 'remote' | 'company';
export type CareerSourceAccess = 'public' | 'login' | 'portal';

export interface CareerJobSource {
  id: string;
  name: string;
  category: CareerSourceCategory;
  access: CareerSourceAccess;
  feed?: boolean;
  description: string;
  url: string;
  tags: string[];
}

export const CAREER_SOURCE_CATEGORIES: Array<{ key: CareerSourceCategory | 'all'; label: string }> = [
  { key: 'all', label: '全部渠道' },
  { key: 'public', label: '公共就业' },
  { key: 'graduate', label: '毕业生' },
  { key: 'state', label: '国企央企' },
  { key: 'civil', label: '公务员/事业' },
  { key: 'market', label: '市场化平台' },
  { key: 'remote', label: '远程/出海' },
  { key: 'company', label: '公司官网/ATS' },
];

export const CAREER_JOB_SOURCES: CareerJobSource[] = [
  {
    id: 'ncss',
    name: '国家大学生就业服务平台',
    category: 'graduate',
    access: 'public',
    feed: true,
    description: '教育部 24365 就业平台，覆盖校招、实习和重点企业岗位。',
    url: 'https://job.ncss.cn/student/jobs/index.html',
    tags: ['24365', '校园招聘', '实习'],
  },
  {
    id: 'mohrss-public',
    name: '中国公共招聘网',
    category: 'public',
    access: 'public',
    feed: true,
    description: '人社部公共就业服务入口，适合查询公共岗位与地方招聘活动。',
    url: 'http://job.mohrss.gov.cn/',
    tags: ['人社部', '公共就业', '地方招聘'],
  },
  {
    id: 'iguopin',
    name: '国聘',
    category: 'state',
    access: 'public',
    description: '国资央企招聘平台，覆盖央企、国企校园招聘和社会招聘。',
    url: 'https://www.iguopin.com/',
    tags: ['央企', '国企', '校招'],
  },
  {
    id: 'newjobs',
    name: '中国国家人才网',
    category: 'public',
    access: 'public',
    description: '全国人才流动与公开招聘信息入口，可检索事业单位和公共服务岗位。',
    url: 'http://www.newjobs.com.cn/',
    tags: ['人才服务', '事业单位'],
  },
  {
    id: 'scs',
    name: '国家公务员局',
    category: 'civil',
    access: 'portal',
    description: '国家公务员考试、招录公告和专题信息官方入口。',
    url: 'http://www.scs.gov.cn/',
    tags: ['国考', '公务员', '官方公告'],
  },
  {
    id: 'yingjiesheng',
    name: '应届生求职网',
    category: 'graduate',
    access: 'public',
    description: '校招信息和宣讲会聚合渠道，部分申请操作仍需登录原站。',
    url: 'https://www.yingjiesheng.com/',
    tags: ['校招', '宣讲会', '应届生'],
  },
  {
    id: 'zhipin',
    name: 'BOSS 直聘',
    category: 'market',
    access: 'login',
    description: '岗位动态和在线沟通需要账号登录；登录态只保存在应用浏览器。',
    url: 'https://www.zhipin.com/web/geek/job',
    tags: ['直聊', '岗位动态', '需登录'],
  },
  {
    id: 'zhaopin',
    name: '智联招聘',
    category: 'market',
    access: 'login',
    description: '企业职位与申请状态需要登录后查看；支持应用内浏览器记住登录态。',
    url: 'https://sou.zhaopin.com/',
    tags: ['企业职位', '申请动态', '需登录'],
  },
  {
    id: 'remotive',
    name: 'Remotive',
    category: 'remote',
    access: 'public',
    feed: true,
    description: '公开远程岗位 API，覆盖软件、设计、市场、客服、财务等远程职位。',
    url: 'https://remotive.com/',
    tags: ['远程', '海外', '公开 API'],
  },
  {
    id: 'jobicy',
    name: 'Jobicy',
    category: 'remote',
    access: 'public',
    feed: true,
    description: '公开远程岗位 API，覆盖技术、销售、市场、设计、医疗与运营等方向。',
    url: 'https://jobicy.com/',
    tags: ['远程', '多行业', '公开 API'],
  },
  {
    id: 'himalayas',
    name: 'Himalayas',
    category: 'remote',
    access: 'public',
    feed: true,
    description: '公开远程岗位 API，聚合全球远程公司与多行业职位。',
    url: 'https://himalayas.app/jobs',
    tags: ['远程', '全球', '公开 API'],
  },
  {
    id: 'liepin',
    name: '猎聘',
    category: 'market',
    access: 'login',
    description: '中高端职位与猎头机会，登录后可读取当前岗位页面。',
    url: 'https://www.liepin.com/zhaopin/',
    tags: ['中高端', '猎头', '需登录'],
  },
  {
    id: 'company',
    name: '公司官网 / 公开 ATS',
    category: 'company',
    access: 'portal',
    description: '适用于公司招聘官网、Greenhouse、Lever、Workday 等公开职位页。',
    url: '',
    tags: ['官网', 'ATS', '自定义链接'],
  },
];

export function careerSourceSearchUrl(source: CareerJobSource, query = ''): string {
  const keyword = encodeURIComponent(query.trim());
  if (source.id === 'zhipin') {
    return `https://www.zhipin.com/web/geek/job${keyword ? `?query=${keyword}` : ''}`;
  }
  if (source.id === 'zhaopin') {
    return `https://sou.zhaopin.com/${keyword ? `?kw=${keyword}` : ''}`;
  }
  if (source.id === 'liepin') {
    return `https://www.liepin.com/zhaopin/${keyword ? `?key=${keyword}` : ''}`;
  }
  return source.url;
}
