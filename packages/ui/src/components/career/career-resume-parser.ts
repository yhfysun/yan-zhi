import type { CareerClaim, CareerProfile } from '@yan-zhi/shared';
import JSZip from 'jszip';

export interface ParsedResume {
  text: string;
  claims: CareerClaim[];
  profile: Partial<CareerProfile>;
}

function hash(value: string): string {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return (result >>> 0).toString(16);
}

function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseResumeText(raw: string, source = '主简历导入'): ParsedResume {
  const text = normalizeText(raw).slice(0, 200000);
  const now = Date.now();
  const candidates = text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•·]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length >= 16 && !/^(?:教育经历|工作经历|项目经历|技能|自我评价|个人信息)$/i.test(line))
    .slice(0, 100);
  const claims = candidates.map((detail, index) => ({
    id: `claim-import-${hash(`${source}:${detail}:${index}`)}`,
    title: detail.slice(0, 56),
    detail,
    source,
    strength: /\d/.test(detail) ? 'strong' as const : 'partial' as const,
    verifiedAt: now,
    allowedIn: ['resume', 'cover', 'email', 'interview'] as CareerClaim['allowedIn'],
    createdAt: now,
    updatedAt: now,
  }));
  return { text, claims, profile: extractResumeProfileHints(text) };
}

export function extractResumeProfileHints(value: string): Partial<CareerProfile> {
  const text = String(value || '').slice(0, 200000);
  const skillsCatalog = [
    'Java', 'Python', 'Go', 'TypeScript', 'JavaScript', 'Spring', 'Spring Boot', 'Node.js',
    'React', 'Vue', 'Agent', 'LLM', 'RAG', '模型路由', '分布式系统', '微服务', 'Kubernetes',
    'Docker', 'MySQL', 'PostgreSQL', 'Redis', 'Kafka', 'Elasticsearch', '可观测性',
    '数据分析', '机器学习', '深度学习', '产品设计', '项目管理', '销售', '运营',
  ];
  const skills = skillsCatalog.filter((skill) => text.toLowerCase().includes(skill.toLowerCase()));
  const cityCatalog = [
    '北京', '上海', '广州', '深圳', '杭州', '南京', '苏州', '成都', '重庆', '武汉',
    '西安', '长沙', '合肥', '天津', '青岛', '厦门', '郑州', '济南', '宁波', '无锡',
  ];
  const locations = cityCatalog.filter((city) => text.includes(city));
  const industryRules: Array<[string, RegExp]> = [
    ['人工智能', /人工智能|AI|大模型|LLM|Agent|机器学习/i],
    ['企业软件', /SaaS|企业服务|平台工程|中台|B端/i],
    ['金融科技', /金融|银行|证券|支付|风控/],
    ['电商零售', /电商|零售|供应链|交易平台/],
    ['游戏', /游戏|Unity|Unreal|玩法/],
    ['教育', /教育|课程|教研/],
    ['汽车', /汽车|新能源|智能驾驶|车联网/],
  ];
  const industries = industryRules.filter(([, regex]) => regex.test(text)).map(([name]) => name);
  const titleMatches = [...text.matchAll(
    /(?:求职意向|目标岗位|期望职位|应聘岗位)[:：\s]+([^\n]{2,80})/g,
  )].flatMap((match) => match[1].split(/[、,，/|]/));
  const detectedTitles = [
    '高级后端工程师', '后端工程师', '平台工程师', 'AI 应用工程师', '算法工程师',
    '前端工程师', '全栈工程师', '数据分析师', '产品经理', '项目经理',
  ].filter((title) => text.includes(title));
  const targetRoles = [...new Set([...titleMatches, ...detectedTitles]
    .map((item) => item.trim())
    .filter((item) => item.length >= 2 && item.length <= 40))]
    .slice(0, 8);
  const experienceMatch = text.match(/(?:工作年限|工作经验|相关经验)[:：\s]*(\d{1,2})\s*年/)
    || text.match(/(\d{1,2})\s*年(?:以上)?(?:工作|研发|相关|平台|后端|前端|产品|运营)经验/);
  const salaryMatches = [...text.matchAll(/(\d{1,3})(?:\.\d+)?\s*[kK]\s*(?:-|~|至)?\s*(\d{1,3})?\s*[kK]?/g)];
  const salaryFloor = salaryMatches.length
    ? Math.min(...salaryMatches.map((match) => Number(match[1])).filter((number) => number > 0))
    : null;
  const educationLevel = /博士/.test(text)
    ? '博士'
    : /硕士|研究生/.test(text)
      ? '硕士'
      : /本科|学士/.test(text)
        ? '本科'
        : /大专|专科/.test(text)
          ? '大专'
          : '';
  return {
    targetRoles,
    locations: locations.slice(0, 6),
    skills: skills.slice(0, 30),
    industries: industries.slice(0, 6),
    experienceYears: experienceMatch ? Number(experienceMatch[1]) : null,
    educationLevel,
    salaryFloor: Number.isFinite(salaryFloor) ? salaryFloor : null,
  };
}

async function docxText(file: File): Promise<string> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('DOCX 中未找到正文');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return [...doc.getElementsByTagNameNS('*', 't')].map((node) => node.textContent || '').join('\n');
}

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 80); pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => 'str' in item ? item.str : '').join(' '));
  }
  return pages.join('\n');
}

export async function extractResumeText(file: File): Promise<string> {
  if (file.size > 15 * 1024 * 1024) throw new Error('简历文件不能超过 15MB');
  const name = file.name.toLowerCase();
  if (name.endsWith('.docx')) return docxText(file);
  if (name.endsWith('.pdf')) return pdfText(file);
  if (name.endsWith('.md') || name.endsWith('.markdown') || name.endsWith('.txt')) return file.text();
  throw new Error('仅支持 PDF、DOCX、Markdown 和 TXT');
}
