import {
  decodeTextBytes,
  type CareerClaim,
  type CareerExperience,
  type CareerProfile,
} from '@yan-zhi/shared';
import { convertDocumentBytesToMarkdown } from '@yan-zhi/core';
import JSZip from 'jszip';

export interface ParsedResume {
  text: string;
  claims: CareerClaim[];
  profile: Partial<CareerProfile>;
}

export const CAREER_SKILL_CATALOG = [
  'Java', 'Python', 'Go', 'TypeScript', 'JavaScript', 'Spring', 'Spring Boot', 'Node.js',
  'React', 'Vue', 'Agent', 'LLM', 'RAG', '模型路由', '分布式系统', '微服务', 'Kubernetes',
  'Docker', 'MySQL', 'PostgreSQL', 'Redis', 'Kafka', 'Elasticsearch', '可观测性',
  '数据分析', '机器学习', '深度学习', '产品设计', '项目管理', '销售', '运营',
  'SQL', 'C++', 'C#', 'Linux', 'Git', 'AWS', 'Azure', 'GCP', 'Figma', 'Axure',
  'Photoshop', 'Excel', 'Power BI', '用户研究', '新媒体运营', '商务拓展', '招聘', '财务分析',
];

export const CAREER_CITY_CATALOG = [
  '北京', '上海', '广州', '深圳', '杭州', '南京', '苏州', '成都', '重庆', '武汉',
  '西安', '长沙', '合肥', '天津', '青岛', '厦门', '郑州', '济南', '宁波', '无锡',
  '远程',
];

export const CAREER_ROLE_CATALOG = [
  '高级后端工程师', '后端工程师', '后端开发', 'Java 后端开发', '平台工程师',
  'AI 应用工程师', '算法工程师', '前端工程师', '全栈工程师', '数据分析师',
  '产品经理', '项目经理', '运营', '产品运营', '内容运营', '新媒体运营',
  '销售', '销售经理', '客户成功', '设计师', 'UI 设计师', '测试工程师',
  '运维工程师', '实施顾问', '财务', '人力资源', '行政',
];

const DATE_PART_SOURCE = String.raw`(?:19|20)\d{2}(?:[./-]\d{1,2}|年\d{1,2}月?)?`;
const END_DATE_SOURCE = String.raw`(?:${DATE_PART_SOURCE}|至今|现在|present)`;
const EXPERIENCE_PERIOD_SOURCE = String.raw`${DATE_PART_SOURCE}\s*(?:-|–|—|~|～|至|到)\s*${END_DATE_SOURCE}`;
const EXPERIENCE_PERIOD_PATTERN = new RegExp(EXPERIENCE_PERIOD_SOURCE, 'i');
const WORK_SECTION_PATTERN = /^(?:工作|实习|职业|专业|从业|任职)(?:经历|经验|履历)\s*[:：]?$|^(?:(?:work|professional|employment)\s+experience|experience)\s*[:：]?$/i;
const OTHER_SECTION_PATTERN = /^(?:教育|项目|技能|证书|培训|校园|自我评价|个人评价|个人信息|求职意向|联系方式)(?:经历|经验|背景|技能|证书|培训|评价|信息|意向|方式)?\s*[:：]?$|^(?:education|projects?|skills?|certifications?|awards?|summary|profile|contact)\s*[:：]?$/i;
const ROLE_PATTERN = /(?:高级|资深|初级|首席|执行)?\s*(?:Java|Python|Go|TypeScript|JavaScript|前端|后端|全栈|算法|数据|平台|系统|软件|硬件|测试|运维|安全|产品|项目|运营|销售|市场|品牌|设计|财务|人力|招聘|行政)?\s*(?:工程师|开发|架构师|负责人|经理|主管|专员|助理|分析师|设计师|顾问|研究员|总监|运营|销售|产品经理|项目经理)/i;
const COMPANY_SUFFIX_PATTERN = /(?:公司|集团|科技|银行|研究院|工作室|事务所|大学|医院|企业|证券|基金|保险|Corp\.?|Inc\.?|Ltd\.?|LLC|Company)$/i;
const TABLE_HEADER_PATTERN = /^(?:时间|日期|公司|单位|职位|岗位|职责|业绩|period|company|title|role)\b/i;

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
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*(?:[-*•·]|\d+[.)、])\s*/, '')
      .trim())
    .filter((line) => line.length >= 16 && !/^(?:教育经历|工作经历|项目经历|技能|自我评价|个人信息)$/i.test(line))
    .filter((line) => !/^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line))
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

export function extractResumeExperiences(value: string): CareerExperience[] {
  const lines = normalizeText(value)
    .split('\n')
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .trim())
    .map((line) => (
      /^\s*(?:19|20)\d{2}[./-]/.test(line)
        ? line
        : line.replace(/^\s*(?:[-*•·]|\d{1,3}[.)、])\s*/, '').trim()
    ))
    .filter((line) => line && !/^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line));
  const result: CareerExperience[] = [];
  const seen = new Set<string>();
  const hasWorkHeader = lines.some((line) => WORK_SECTION_PATTERN.test(line));
  let inWorkSection = !hasWorkHeader;

  const add = (company: string, role: string, period: string, description: string): void => {
    const cleanedCompany = company.trim().slice(0, 120);
    const cleanedRole = role.trim().slice(0, 120);
    if (!cleanedCompany || !cleanedRole) return;
    const normalizedPeriod = normalizePeriod(period).slice(0, 60);
    const key = `${cleanedCompany}|${cleanedRole}|${normalizedPeriod}`.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push({
      id: `resume-exp-${hash(key)}`,
      company: cleanedCompany,
      role: cleanedRole,
      period: normalizedPeriod,
      description: description.trim().slice(0, 600),
    });
  };

  const collectDescription = (start: number): { text: string; endIndex: number } => {
    const descriptionLines: string[] = [];
    let cursor = start;
    while (cursor < lines.length) {
      const next = lines[cursor];
      if (WORK_SECTION_PATTERN.test(next) || OTHER_SECTION_PATTERN.test(next) || EXPERIENCE_PERIOD_PATTERN.test(next)) {
        break;
      }
      if (
        cursor + 1 < lines.length
        && isPeriodOnlyLine(lines[cursor + 1])
        && parseCompanyRole(next)
      ) {
        break;
      }
      descriptionLines.push(next.replace(/^[•·\-*]\s*/, '').trim());
      cursor += 1;
    }
    return {
      text: descriptionLines.filter(Boolean).join('；'),
      endIndex: cursor - 1,
    };
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (WORK_SECTION_PATTERN.test(line)) {
      inWorkSection = true;
      index += 1;
      continue;
    }
    if (OTHER_SECTION_PATTERN.test(line)) {
      inWorkSection = false;
      index += 1;
      continue;
    }
    if (!inWorkSection || TABLE_HEADER_PATTERN.test(line)) {
      index += 1;
      continue;
    }

    const periodMatch = line.match(EXPERIENCE_PERIOD_PATTERN);
    if (periodMatch) {
      const period = periodMatch[0];
      const remainder = line.replace(periodMatch[0], ' ').trim();
      const parsed = parseCompanyRoleFromLines(remainder, lines, index + 1);
      if (!parsed) {
        index += 1;
        continue;
      }
      const description = collectDescription(parsed.nextIndex);
      add(parsed.company, parsed.role, period, description.text);
      index = Math.max(index + 1, description.endIndex + 1);
      continue;
    }

    // 常见双行版式：公司/岗位一行，时间区间紧跟在下一行。
    const direct = parseCompanyRole(line);
    if (direct && index + 1 < lines.length && isPeriodOnlyLine(lines[index + 1])) {
      const period = lines[index + 1].match(EXPERIENCE_PERIOD_PATTERN)?.[0] || '';
      const description = collectDescription(index + 2);
      add(direct.company, direct.role, period, description.text);
      index = Math.max(index + 1, description.endIndex + 1);
      continue;
    }
    if (
      index + 2 < lines.length
      && isPeriodOnlyLine(lines[index + 2])
      && !isMetaExperienceField(line)
      && !isMetaExperienceField(lines[index + 1])
    ) {
      const separated = parseCompanyRole(`${line} | ${lines[index + 1]}`);
      if (separated) {
        const period = lines[index + 2].match(EXPERIENCE_PERIOD_PATTERN)?.[0] || '';
        const description = collectDescription(index + 3);
        add(separated.company, separated.role, period, description.text);
        index = Math.max(index + 1, description.endIndex + 1);
        continue;
      }
    }
    index += 1;
  }
  return result.slice(0, 12);
}

function normalizePeriod(value: string): string {
  return value
    .replace(/\s*(?:-|–|—|~|～)\s*/g, ' - ')
    .replace(/(\d)\s*(?:至|到)\s*(?=(?:19|20)\d{2})/g, '$1 - ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPeriodOnlyLine(line: string): boolean {
  const match = line.match(EXPERIENCE_PERIOD_PATTERN);
  if (!match) return false;
  return line.replace(match[0], '').replace(/[\s|｜,，;；:：()（）-]+/g, '').length === 0;
}

function cleanExperienceField(value: string): string {
  return value
    .replace(/^(?:公司|单位|雇主|company|organization)\s*[:：]\s*/i, '')
    .replace(/^(?:职位|岗位|职务|role|title|position)\s*[:：]\s*/i, '')
    .replace(/^[·•\-—,，、;；|｜\s]+|[·•\-—,，、;；|｜\s]+$/g, '')
    .trim();
}

function isMetaExperienceField(value: string): boolean {
  const field = cleanExperienceField(value);
  if (!field) return true;
  if (field.length > 100) return true;
  if (EXPERIENCE_PERIOD_PATTERN.test(field) || TABLE_HEADER_PATTERN.test(field)) return true;
  if (WORK_SECTION_PATTERN.test(field) || OTHER_SECTION_PATTERN.test(field)) return true;
  if (CAREER_CITY_CATALOG.includes(field)) return true;
  return /^(?:远程|现场办公|混合办公|全职|兼职|实习|本科|硕士|博士|大专|专科)$/i.test(field);
}

function splitExperienceFields(value: string): string[] {
  const cleaned = cleanExperienceField(value);
  if (!cleaned) return [];
  const primary = cleaned
    .split(/\s{2,}|\t|[|｜]/)
    .map(cleanExperienceField)
    .filter((item) => item && !isMetaExperienceField(item));
  if (primary.length > 1) return primary;
  const single = primary[0] || '';
  if (!single) return [];
  const companyMatch = single.match(
    /[\u4e00-\u9fa5A-Za-z0-9（）()·&.\-]{2,50}(?:公司|集团|科技|银行|研究院|工作室|事务所|大学|医院|企业|证券|基金|保险|Corp\.?|Inc\.?|Ltd\.?|LLC|Company)/i,
  );
  if (companyMatch) {
    const company = companyMatch[0].replace(/[\s·&.\-]+$/g, '').trim();
    const role = single.replace(companyMatch[0], ' ').replace(/^[|｜\s·\-]+/, '').trim();
    if (company && role) return [company, role];
  }
  if (ROLE_PATTERN.test(single) && !COMPANY_SUFFIX_PATTERN.test(single)) {
    const roleMatch = single.match(ROLE_PATTERN);
    if (roleMatch) {
      let role = roleMatch[0].trim();
      const rawBefore = single.slice(0, roleMatch.index || 0).trim();
      const rolePrefix = rawBefore.match(
        /((?:AI|人工智能|大模型|LLM|Agent|Java|Python|Go|TypeScript|前端|后端|全栈|平台|应用|研发|技术)\s*)+$/i,
      );
      if (rolePrefix) role = `${rolePrefix[1].trim()}${role}`;
      const before = rolePrefix
        ? rawBefore.slice(0, rawBefore.length - rolePrefix[0].length).trim()
        : rawBefore;
      const after = single.slice((roleMatch.index || 0) + roleMatch[0].length).trim();
      const company = before || after;
      if (company) return [company, role];
    }
  }
  const whitespaceParts = single.split(/\s+/).filter(Boolean);
  if (whitespaceParts.length >= 2) return [whitespaceParts[0], whitespaceParts.slice(1).join(' ')];
  return [single];
}

function parseCompanyRole(value: string): { company: string; role: string } | null {
  const fields = splitExperienceFields(value);
  if (fields.length < 2) return null;
  const company = fields.find((field) => COMPANY_SUFFIX_PATTERN.test(field))
    || fields.find((field) => !ROLE_PATTERN.test(field))
    || '';
  const role = fields.find((field) => ROLE_PATTERN.test(field))
    || fields.find((field) => field !== company)
    || '';
  const cleanedCompany = cleanExperienceField(company).slice(0, 120);
  const cleanedRole = cleanExperienceField(role).slice(0, 120);
  if (!cleanedCompany || !cleanedRole || cleanedCompany === cleanedRole) return null;
  return { company: cleanedCompany, role: cleanedRole };
}

function parseCompanyRoleFromLines(
  prefix: string,
  lines: readonly string[],
  start: number,
): { company: string; role: string; nextIndex: number } | null {
  const first = cleanExperienceField(prefix);
  if (first) {
    const direct = parseCompanyRole(first);
    if (direct) return { ...direct, nextIndex: start };
    if (start < lines.length && !isMetaExperienceField(lines[start])) {
      const combined = parseCompanyRole(`${first} | ${lines[start]}`);
      if (combined) return { ...combined, nextIndex: start + 1 };
    }
  }

  const lookahead: string[] = [];
  let cursor = start;
  while (
    cursor < lines.length
    && lookahead.length < 3
    && cursor < start + 3
    && !isMetaExperienceField(lines[cursor])
  ) {
    lookahead.push(lines[cursor]);
    cursor += 1;
  }
  if (lookahead.length === 1) {
    const direct = parseCompanyRole(lookahead[0]);
    if (direct) return { ...direct, nextIndex: start + 1 };
  }
  if (lookahead.length >= 2) {
    const firstLine = parseCompanyRole(lookahead[0]);
    if (firstLine) return { ...firstLine, nextIndex: start + 1 };
    const combined = parseCompanyRole(`${lookahead[0]} | ${lookahead[1]}`);
    if (combined) return { ...combined, nextIndex: start + 2 };
  }
  return null;
}

export function extractResumeProfileHints(value: string): Partial<CareerProfile> {
  const text = String(value || '').slice(0, 200000);
  const skills = CAREER_SKILL_CATALOG.filter((skill) => text.toLowerCase().includes(skill.toLowerCase()));
  const locations = CAREER_CITY_CATALOG.filter((city) => text.includes(city));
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
  // 没有明确“目标岗位”字段时，只从工作经历之前的标题区识别，不把历史岗位全当求职目标。
  const headlineRegion = text.split(
    /(?:^|\n)\s*(?:#{1,6}\s*)?(?:工作|实习|职业|专业|从业|任职)(?:经历|经验|履历)\s*[:：]?\s*(?:\n|$)/i,
  )[0].slice(0, 1200);
  const detectedTitleMatches = CAREER_ROLE_CATALOG.filter((title) => headlineRegion.includes(title));
  const detectedTitles = detectedTitleMatches.filter((title) => (
    !detectedTitleMatches.some((other) => other !== title && other.includes(title))
  ));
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
  const profile: Partial<CareerProfile> = {};
  if (targetRoles.length) profile.targetRoles = targetRoles;
  if (locations.length) profile.locations = locations.slice(0, 6);
  if (skills.length) profile.skills = skills.slice(0, 30);
  if (industries.length) profile.industries = industries.slice(0, 6);
  if (experienceMatch) profile.experienceYears = Number(experienceMatch[1]);
  const experiences = extractResumeExperiences(text);
  if (experiences.length) profile.experiences = experiences;
  if (educationLevel) profile.educationLevel = educationLevel;
  if (typeof salaryFloor === 'number' && Number.isFinite(salaryFloor)) profile.salaryFloor = salaryFloor;
  return profile;
}

function xmlLocalName(node: Node): string {
  const element = node as Element;
  return element.localName || node.nodeName.split(':').pop()?.toLowerCase() || '';
}

function xmlElementChildren(node: Node, localName?: string): Element[] {
  const out: Element[] = [];
  for (let cursor = node.firstChild; cursor; cursor = cursor.nextSibling) {
    if (cursor.nodeType !== 1) continue;
    const element = cursor as Element;
    if (!localName || xmlLocalName(element) === localName) out.push(element);
  }
  return out;
}

function docxParagraphText(node: Node): string {
  let output = '';
  const walk = (current: Node): void => {
    if (current.nodeType === 1) {
      const name = xmlLocalName(current);
      if (name === 't') {
        output += current.textContent || '';
        return;
      }
      if (name === 'tab') {
        output += '\t';
        return;
      }
      if (name === 'br' || name === 'cr') {
        output += '\n';
        return;
      }
      if (name === 'instrtext' || name === 'deltext') return;
    }
    for (let cursor = current.firstChild; cursor; cursor = cursor.nextSibling) walk(cursor);
  };
  walk(node);
  return output.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
}

function docxTableLines(table: Element): string[] {
  const rows: string[] = [];
  for (const row of xmlElementChildren(table, 'tr')) {
    const cells = xmlElementChildren(row, 'tc').map((cell) => {
      const parts: string[] = [];
      for (const child of xmlElementChildren(cell)) {
        const name = xmlLocalName(child);
        if (name === 'p') {
          const text = docxParagraphText(child);
          if (text) parts.push(text);
        } else if (name === 'tbl') {
          parts.push(...docxTableLines(child));
        }
      }
      return parts.join(' ').trim();
    }).filter(Boolean);
    if (cells.length) rows.push(cells.join(' | '));
  }
  return rows;
}

function docxDocumentBlocks(doc: Document): string[] {
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return [];
  const lines: string[] = [];
  const visit = (node: Node): void => {
    for (const child of xmlElementChildren(node)) {
      const name = xmlLocalName(child);
      if (name === 'p') {
        const text = docxParagraphText(child);
        if (text) lines.push(text);
      } else if (name === 'tbl') {
        lines.push(...docxTableLines(child));
      } else if (name === 'sdt' || name === 'sdtcontent' || name === 'body') {
        visit(child);
      }
    }
  };
  visit(body);
  return lines;
}

async function docxText(data: Uint8Array): Promise<string> {
  let sharedError = '';
  try {
    const markdown = await convertDocumentBytesToMarkdown(bytesToBase64(data), 'docx');
    if (markdown.trim()) return markdown;
  } catch (error) {
    sharedError = error instanceof Error ? error.message : String(error);
  }

  // Core 的 mammoth 转换是主链路；极简/非标准 DOCX 若转换失败，再用 XML 块级解析兜底。
  try {
    const zip = await JSZip.loadAsync(data);
    const xml = await zip.file('word/document.xml')?.async('string');
    if (!xml) throw new Error('DOCX 中未找到正文');
    if (typeof DOMParser === 'undefined') throw new Error('当前环境缺少 XML 解析器');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const text = docxDocumentBlocks(doc).join('\n');
    if (text.trim()) return text;
  } catch (error) {
    const fallbackError = error instanceof Error ? error.message : String(error);
    throw new Error(sharedError ? `DOCX 解析失败：${sharedError}` : fallbackError);
  }
  throw new Error('DOCX 中没有可提取文本，可能是图片版；请使用 OCR 或上传可复制文字的 Word');
}

async function pdfText(data: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, 80); pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const positioned = content.items
      .filter((item): item is typeof item & { str: string; transform: number[] } => (
        'str' in item && typeof item.str === 'string' && Array.isArray((item as { transform?: unknown }).transform)
      ))
      .map((item, index) => ({
        text: item.str,
        x: Number(item.transform[4]) || 0,
        y: Number(item.transform[5]) || 0,
        index,
      }))
      .sort((a, b) => b.y - a.y || a.x - b.x || a.index - b.index);
    const lines: string[] = [];
    let currentY = Number.NaN;
    let current: typeof positioned = [];
    const flush = (): void => {
      if (!current.length) return;
      const text = current
        .sort((a, b) => a.x - b.x || a.index - b.index)
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) lines.push(text);
      current = [];
    };
    for (const item of positioned) {
      if (!Number.isNaN(currentY) && Math.abs(item.y - currentY) > 2.5) flush();
      if (!current.length) currentY = item.y;
      current.push(item);
    }
    flush();
    pages.push(lines.join('\n'));
  }
  const text = pages.join('\n').trim();
  if (!text) {
    throw new Error('PDF 未提取到可用文本，可能是扫描件；请使用 OCR 或上传可复制文字的 PDF/Word');
  }
  return text;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function isResumeAttachmentCandidate(name: string, context = ''): boolean {
  const lower = name.toLowerCase();
  const ext = lower.split('.').pop() || '';
  if (!['docx', 'doc', 'pdf', 'md', 'markdown', 'txt'].includes(ext)) return false;
  const cues = `${name} ${context}`;
  if (/简历|履历|resume|curriculum\s+vitae|\bcv\b/i.test(cues)) return true;
  return !/(?:岗位|职位|招聘|job\s*description|\bjd\b)/i.test(cues) && ['docx', 'doc', 'pdf'].includes(ext);
}

export async function extractResumeTextFromBytes(data: Uint8Array, fileName: string): Promise<string> {
  if (data.byteLength > 15 * 1024 * 1024) throw new Error('简历文件不能超过 15MB');
  const name = fileName.toLowerCase();
  const ext = name.split('.').pop() || '';
  if (!['docx', 'pdf', 'md', 'markdown', 'txt', 'doc'].includes(ext)) {
    throw new Error('仅支持 PDF、DOCX、Markdown 和 TXT');
  }
  let text = '';
  if (ext === 'docx') text = await docxText(data);
  else if (ext === 'pdf') text = await pdfText(data);
  else if (['md', 'markdown', 'txt'].includes(ext)) {
    text = decodeTextBytes(data).text;
  }
  if (ext === 'doc') throw new Error('旧版 .doc 暂不支持，请另存为 .docx 后重试');
  if (text.trim()) return text;
  throw new Error('文件内容为空或无法提取');
}

export async function extractResumeText(file: File): Promise<string> {
  return extractResumeTextFromBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}
