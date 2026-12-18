import type { CareerExperience, CareerProfile } from '@yan-zhi/shared';
import {
  CAREER_CITY_CATALOG,
  CAREER_ROLE_CATALOG,
  CAREER_SKILL_CATALOG,
} from './career-resume-parser';

export interface CareerChatHints {
  targetRoles?: string[];
  locations?: string[];
  workModes?: string[];
  industries?: string[];
  salaryFloor?: number | null;
  experienceYears?: number | null;
  educationLevel?: string;
  skills?: string[];
  exclusions?: string[];
  experiences?: CareerExperience[];
}

export interface CareerChatExtraction {
  hints: CareerChatHints;
  labels: string[];
}

export interface CareerChatExtractOptions {
  /** 上下文已确认在聊求职（例如上一条是 AI 的职业澄清问题）时，允许解析简短回答。 */
  forceCareerContext?: boolean;
}

export interface CareerChatMergeResult {
  profile: CareerProfile;
  changed: boolean;
  changedFields: string[];
  summary: string;
}

const ROLE_HINT_PATTERN = /工程师|开发|程序|架构|平台|产品|经理|主管|专员|助理|运营|销售|设计|分析|算法|数据|测试|运维|实施|顾问|财务|会计|人事|人力|行政|教师|老师|编辑|策划|研发|客户|市场|品牌|采购|供应链|法务|医生|护士|客服|后端|前端|全栈/;
const INVALID_ROLE_PHRASE_PATTERN = /我的|这份|简历|履历|帮我|看看|分析下|分析一下|评估|怎么样|是否|能不能|可不可以|请问|一下|这个|那个|[？?]/;
const JOB_INTENT_PATTERN = /求职|找工作|找.{0,18}(?:工作|岗位|职位)|目标(?:岗位|职位|地点|城市|薪资)|期望(?:岗位|职位|地点|城市|薪资|月薪|年薪)|应聘|想从事|职业方向|换工作|跳槽|工作地点|意向城市|工作年限|工作经验|职业经历|履历/;
const EXCLUSION_PATTERN = /(?:不考虑|不接受|不做|不想做|不找|排除|避开|不要)\s*([^。\n；;]+)/g;
const SYNTHETIC_PROMPT_PATTERN = /请先核验岗位|请对照主简历证据账本|请基于已核验的真实履历|请根据岗位风险和证据缺口|请评估我刚粘贴|先核验来源、硬门槛|当前还没有选中岗位/;
const DATE_PART_SOURCE = String.raw`(?:19|20)\d{2}(?:[./-]\d{1,2}|年\d{1,2}月?)?`;
const END_DATE_SOURCE = String.raw`(?:${DATE_PART_SOURCE}|至今|现在|present)`;
const PERIOD_PATTERN = new RegExp(
  String.raw`${DATE_PART_SOURCE}\s*(?:-|–|—|~|～|至|到)\s*${END_DATE_SOURCE}`,
  'gi',
);
const PERIOD_CHECK = new RegExp(
  String.raw`${DATE_PART_SOURCE}\s*(?:-|–|—|~|～|至|到)\s*${END_DATE_SOURCE}`,
  'i',
);

const INDUSTRY_RULES: Array<[string, RegExp]> = [
  ['人工智能', /人工智能|AI行业|大模型|LLM|Agent|机器学习/i],
  ['企业软件', /SaaS|企业软件|企业服务|平台工程|B端/i],
  ['金融科技', /金融科技|互金|银行|证券|支付|风控/],
  ['电商零售', /电商|零售|供应链|交易平台/],
  ['游戏', /游戏行业|游戏公司|Unity|Unreal|玩法/],
  ['教育', /教育行业|在线教育|课程|教研/],
  ['汽车', /汽车行业|新能源|智能驾驶|车联网/],
];

function uniqueStrings(values: readonly string[], max = 30): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const cleaned = String(value || '').trim().slice(0, 80);
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= max) break;
  }
  return result;
}

function withoutExclusionClauses(value: string): string {
  return value.replace(EXCLUSION_PATTERN, ' ');
}

function splitRoleChunk(value: string): string[] {
  const primary = value
    .split(/[、,，/|]|以及|或者|或/)
    .map((item) => item.trim())
    .filter(Boolean);
  const result: string[] = [];
  for (const part of primary) {
    const nested = part.split(/和|及/).map((item) => item.trim()).filter(Boolean);
    if (nested.length > 1 && nested.every((item) => ROLE_HINT_PATTERN.test(item))) {
      result.push(...nested);
    } else {
      result.push(part);
    }
  }
  return result;
}

function normalizeRole(value: string): string {
  const cityPattern = new RegExp(CAREER_CITY_CATALOG.join('|'), 'g');
  return value
    .replace(/^(?:我)?(?:想|要|打算|准备|正在)?(?:找|应聘|从事|做|当)?\s*[:：]?\s*/, '')
    .replace(/(?:的)?(?:工作|岗位|职位|机会)(?:方向)?$/g, '')
    .replace(cityPattern, ' ')
    .replace(/\d{1,2}\s*年(?:以上)?(?:工作|研发|开发|相关)?经验/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:k|K|千|万|w|W)(?:\s*[-~至到]\s*\d+(?:\.\d+)?\s*(?:k|K|千|万|w|W)?)?/g, ' ')
    .replace(/博士|硕士|研究生|本科|学士|大专|专科/g, ' ')
    .replace(/^(?:一个|一份|的|找|做|当)\s*/g, '')
    .replace(/[。；;，,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function isPlausibleTargetRole(value: string): boolean {
  const role = String(value || '').trim();
  if (role.length < 2 || role.length > 20) return false;
  if (!ROLE_HINT_PATTERN.test(role)) return false;
  if (INVALID_ROLE_PHRASE_PATTERN.test(role)) return false;
  return !/^(?:工作|岗位|职位|机会|方向)$/.test(role);
}

function extractTargetRoles(text: string, careerContext: boolean): string[] {
  if (!careerContext) return [];
  const source = withoutExclusionClauses(text);
  const chunks: string[] = [];
  for (const match of source.matchAll(
    /(?:目标岗位|期望岗位|期望职位|求职方向|应聘岗位|想找的工作)\s*[:：]?\s*([^。\n；;]+)/g,
  )) {
    chunks.push(...splitRoleChunk(match[1]));
  }
  for (const match of source.matchAll(
    /(?:我想找|我要找|想找|打算找|准备找|正在找|想从事|打算从事|应聘)\s*([^，。；;\n]+)/g,
  )) {
    chunks.push(...splitRoleChunk(match[1]));
  }
  const imperative = source.match(
    /(?:我想找|我要找|想找|打算找|准备找|正在找)\s*(.+?)(?:的)?(?:工作|岗位|职位|机会)/,
  );
  if (imperative?.[1]) chunks.push(...splitRoleChunk(imperative[1]));
  for (const role of CAREER_ROLE_CATALOG) {
    if (source.includes(role)) chunks.push(role);
  }
  if (!chunks.length && careerContext) {
    for (const segment of source.split(/[、,，/|。；;\n]/)) {
      const cleaned = normalizeRole(segment);
      if (isPlausibleTargetRole(cleaned)) {
        chunks.push(cleaned);
      }
    }
  }
  return uniqueStrings(
    chunks
      .map(normalizeRole)
      .filter(isPlausibleTargetRole),
    12,
  );
}

function normalizeLocation(value: string): string {
  return value
    .replace(/^(?:地点|城市|在|去|到|留在|选择)\s*/g, '')
    .replace(/(?:发展|工作|上班|找|都可以|也行|优先)$/g, '')
    .replace(/[。；;，,\s]+$/g, '')
    .trim()
    .slice(0, 20);
}

function extractLocations(text: string, careerContext: boolean): string[] {
  if (!careerContext) return [];
  const source = withoutExclusionClauses(text);
  const values: string[] = [];
  for (const city of CAREER_CITY_CATALOG) {
    if (source.includes(city)) values.push(city);
  }
  for (const match of source.matchAll(
    /(?:目标地点|期望城市|意向城市|工作地点|期望地点|地点)\s*[:：]\s*([^。\n；;]+)/g,
  )) {
    values.push(...match[1].split(/[、,，/|]|以及|或者|或|和|及/));
  }
  return uniqueStrings(
    values
      .map(normalizeLocation)
      .filter((item) => item.length >= 2 && !ROLE_HINT_PATTERN.test(item) && !/不限|都可以/.test(item)),
    12,
  );
}

function salaryInK(amount: number, unit: string, annual: boolean): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const normalizedUnit = unit.toLowerCase();
  let monthly = /万|w/.test(normalizedUnit) ? amount * 10 : amount;
  if (annual) monthly /= 12;
  if (!Number.isFinite(monthly) || monthly <= 0) return null;
  return Math.max(1, Math.min(500, Math.round(monthly)));
}

function extractSalaryFloor(text: string, careerContext: boolean): number | undefined {
  const prefixed = text.match(
    /(?:期望(?:薪资|月薪|年薪)?|目标(?:薪资|月薪|年薪)|薪资(?:要求|底线)?|月薪|年薪|工资|底线|至少|不低于)\s*[:：]?\s*(?:人民币)?\s*(\d+(?:\.\d+)?)(?:\s*[-–—~～至到]\s*(\d+(?:\.\d+)?))?\s*(k|千|万|w)?/i,
  );
  const match = prefixed || (careerContext
    ? text.match(/(\d+(?:\.\d+)?)\s*(k|千|万|w)\s*(?:[-–—~～至到]\s*(\d+(?:\.\d+)?)\s*(?:k|千|万|w)?)?/i)
    : null);
  if (!match) return undefined;
  const amount = prefixed
    ? Math.min(Number(match[1]), Number(match[2]) || Number(match[1]))
    : Number(match[1]);
  const unit = prefixed ? (match[3] || 'k') : (match[2] || 'k');
  const index = match.index || 0;
  const context = text.slice(Math.max(0, index - 8), index + match[0].length + 8);
  const annual = /年薪|每年|一年|\/\s*年/.test(context);
  return salaryInK(amount, unit, annual) ?? undefined;
}

function extractExperienceYears(text: string): number | undefined {
  const direct = text.match(/(?:我有|本人有|目前有|已经工作|工作了)\s*(\d{1,2})\s*年/);
  if (direct) return Math.max(0, Math.min(60, Number(direct[1])));
  const labeled = text.match(/(?:工作年限|工作经验|从业经验|相关经验)\s*[:：]?\s*(\d{1,2})\s*年/);
  if (labeled) return Math.max(0, Math.min(60, Number(labeled[1])));
  const bare = text.match(/^\s*(?:大概|约|差不多)?\s*(\d{1,2})\s*年(?:左右)?\s*$/);
  if (bare) return Math.max(0, Math.min(60, Number(bare[1])));
  const general = text.match(
    /(\d{1,2})\s*年(?:以上)?(?:的)?(?:(?:工作|研发|开发|后端|前端|产品|运营|销售|设计|测试|算法|项目管理|相关)经验|经验)/,
  );
  if (general) {
    const prefix = text.slice(Math.max(0, (general.index || 0) - 8), general.index || 0);
    if (!/要求|需要|招聘/.test(prefix)) return Math.max(0, Math.min(60, Number(general[1])));
  }
  return /应届生|应届毕业/.test(text) ? 0 : undefined;
}

function extractEducationLevel(text: string): string | undefined {
  const rules: Array<[string, RegExp]> = [
    ['博士', /博士/],
    ['硕士', /硕士|研究生/],
    ['本科', /本科|学士/],
    ['大专', /大专|专科/],
  ];
  for (const [level, pattern] of rules) {
    const match = pattern.exec(text);
    if (!match) continue;
    const prefix = text.slice(Math.max(0, (match.index || 0) - 8), match.index || 0);
    if (/要求|需要|招聘|门槛/.test(prefix)) continue;
    return level;
  }
  return undefined;
}

function extractSkills(text: string, careerContext: boolean): string[] {
  if (!careerContext) return [];
  const source = withoutExclusionClauses(text);
  const values = CAREER_SKILL_CATALOG.filter((skill) => (
    source.toLowerCase().includes(skill.toLowerCase())
  ));
  for (const match of source.matchAll(
    /(?:技能|技术栈|擅长|掌握|会用)\s*[:：]?\s*([^，。；;\n]+)/g,
  )) {
    for (const item of match[1].split(/[、,/|]|和|及|\s+/)) {
      const cleaned = item.replace(/(?:等|方向|相关)$/g, '').trim();
      if (cleaned.length < 2 || cleaned.length > 24) continue;
      if (/^(?:这个|那个|一下|相关|岗位|工作|业务|流程)$/.test(cleaned)) continue;
      values.push(cleaned);
    }
  }
  return uniqueStrings(values, 30);
}

function extractWorkModes(text: string, careerContext: boolean): string[] {
  if (!careerContext) return [];
  const source = withoutExclusionClauses(text);
  const values: string[] = [];
  if (/远程(?:办公|工作)?|居家办公|在家办公/.test(source)) values.push('远程');
  if (/混合办公|混合远程|每周.*到岗/.test(source)) values.push('混合办公');
  if (/现场办公|线下办公|坐班|必须到岗/.test(source)) values.push('现场办公');
  return uniqueStrings(values, 3);
}

function extractIndustries(text: string, careerContext: boolean): string[] {
  if (!careerContext) return [];
  const source = withoutExclusionClauses(text);
  return INDUSTRY_RULES.filter(([, pattern]) => pattern.test(source)).map(([label]) => label);
}

function extractExclusions(text: string): string[] {
  const values: string[] = [];
  for (const match of text.matchAll(EXCLUSION_PATTERN)) {
    for (const item of match[1].split(/[、,，/|]|以及|或者/)) {
      const cleaned = item
        .replace(/^(?:去|做|找|长期|经常)\s*/g, (prefix) => prefix === '长期' || prefix === '经常' ? prefix : '')
        .replace(/[。；;，,]+$/g, '')
        .trim();
      if (cleaned.length >= 2 && cleaned.length <= 30) values.push(cleaned);
    }
  }
  return uniqueStrings(values, 12);
}

function normalizePeriod(value: string): string {
  return value
    .replace(/\s*(?:-|–|—|~|～)\s*/g, ' - ')
    .replace(/(\d)\s*(?:至|到)\s*(?=(?:19|20)\d{2})/g, '$1 - ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanRole(value: string): string {
  return value
    .replace(/(?:的)?(?:工作|岗位|职位|经历|经验).*$/g, '')
    .replace(/[，。；;（(].*$/g, '')
    .replace(/了?\s*\d+\s*年.*$/g, '')
    .trim()
    .slice(0, 60);
}

function isPlaceholderCompany(value: string): boolean {
  return !value || CAREER_CITY_CATALOG.includes(value) || /^(?:这里|那里|现在|目前|公司|单位|企业)$/.test(value);
}

function extractCompanyRole(clause: string): { company: string; role: string } | null {
  const patterns = [
    /[在于]\s*((?:[^，。；,;\s]{2,24}?(?:公司|集团|科技|银行|研究院|工作室|事务所|大学|医院|企业))|[^，。；,;\s]{2,24}?)\s*(?:担任|做|任|从事|负责|工作)\s*([^，。；,;\n]{2,30})/,
    /([^，。；,;\s]{2,24}(?:公司|集团|科技|银行|研究院|工作室|事务所|大学|医院|企业))\s*(?:担任|做|任|从事|负责)?\s*([^，。；,;\n]{0,30})/,
  ];
  for (const pattern of patterns) {
    const match = clause.match(pattern);
    if (!match) continue;
    const company = match[1].replace(/^(?:在|于)/, '').trim().slice(0, 120);
    const role = cleanRole(match[2] || '').slice(0, 120);
    if (isPlaceholderCompany(company) || !role) continue;
    return { company, role };
  }
  return null;
}

function extractChatExperiences(text: string): CareerExperience[] {
  const result: CareerExperience[] = [];
  const seen = new Set<string>();
  const add = (company: string, role: string, period: string, description: string): void => {
    const cleanedCompany = company.trim().slice(0, 120);
    const cleanedRole = cleanRole(role).slice(0, 120);
    if (isPlaceholderCompany(cleanedCompany) || !cleanedRole) return;
    const key = `${cleanedCompany}|${cleanedRole}|${period}`.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push({
      id: `chat-exp-${result.length + 1}`,
      company: cleanedCompany,
      role: cleanedRole,
      period: period.slice(0, 60),
      description: description.trim().slice(0, 600),
    });
  };

  for (const match of text.matchAll(PERIOD_PATTERN)) {
    const start = match.index || 0;
    const end = start + match[0].length;
    const leftBoundary = Math.max(
      text.lastIndexOf('。', start),
      text.lastIndexOf('\n', start),
      text.lastIndexOf('；', start),
      text.lastIndexOf(';', start),
      text.lastIndexOf('，', start),
      text.lastIndexOf(',', start),
    ) + 1;
    const punctuationAfter = ['.', '。', '\n', '；', ';', '，', ',']
      .map((char) => text.indexOf(char, end))
      .filter((index) => index >= 0);
    const rightBoundary = punctuationAfter.length ? Math.min(...punctuationAfter) : text.length;
    const before = text.slice(leftBoundary, start).trim();
    const after = text.slice(end, rightBoundary).trim();
    const clause = `${before} ${after}`.trim();
    const period = normalizePeriod(match[0]);
    const parsed = extractCompanyRole(clause);
    if (parsed) {
      add(parsed.company, parsed.role, period, clause.replace(parsed.company, '').replace(parsed.role, ''));
      continue;
    }
    const parts = clause
      .split(/\s{2,}|\t|[|｜]|\s+/)
      .map((item) => item.replace(/^[·•\-—\s]+|[·•\-—\s]+$/g, '').trim())
      .filter(Boolean)
      .filter((item) => !/^(?:担任|任|做|负责|在|于|到)$/.test(item));
    if (parts.length >= 2) {
      const company = parts[0];
      const role = parts.slice(1).join(' ');
      add(company, role, period, '');
    }
  }

  for (const clause of text.split(/[。\n；;，,]|然后|后来|之后|再到|接着/).map((item) => item.trim()).filter(Boolean)) {
    if (PERIOD_CHECK.test(clause)) continue;
    const parsed = extractCompanyRole(clause);
    if (!parsed) continue;
    const cleanedClause = clause.replace(parsed.company, '').replace(parsed.role, '');
    add(parsed.company, parsed.role, '', cleanedClause);
  }

  return result.slice(0, 12);
}

export function isCareerSyntheticPrompt(text: string): boolean {
  const value = String(text || '').trim();
  return value.length > 1400 || SYNTHETIC_PROMPT_PATTERN.test(value);
}

export function isCareerChatMessage(text: string): boolean {
  const value = String(text || '').trim();
  if (!value || isCareerSyntheticPrompt(value)) return false;
  if (JOB_INTENT_PATTERN.test(value)) return true;
  const hasExperience = /[在于][^，。；,\s]{2,24}?(?:公司|集团|科技|银行|研究院|工作室)?(?:担任|做|任|从事|负责|工作)/.test(value);
  const hasSalaryCue = /(?:期望|目标|薪资|月薪|年薪|工资|底线|至少|不低于).{0,8}\d/.test(value);
  const hasSalaryAmount = /\d+(?:\.\d+)?\s*(?:k|K|万|w)\s*(?:[-~至到]\s*\d+(?:\.\d+)?\s*(?:k|K|万|w)?)?/.test(value);
  const hasYears = /\d{1,2}\s*年(?:以上)?(?:的)?(?:(?:工作|研发|开发|后端|前端|产品|运营|销售|设计|测试|算法|项目管理|相关)经验|经验)/.test(value);
  const hasCareerExclusion = /(?:不考虑|不接受|不做|不找|不要).{0,18}(?:外包|出差|驻场|销售|单休|加班|坐班|远程|现场)/.test(value);
  return hasExperience
    || hasCareerExclusion
    || (hasSalaryCue && hasYears)
    || (hasSalaryAmount && hasYears)
    || (hasYears && CAREER_CITY_CATALOG.some((city) => value.includes(city)));
}

function hasCareerProfileSignal(text: string): boolean {
  const value = String(text || '').trim();
  if (!value || isCareerSyntheticPrompt(value)) return false;
  if (isCareerChatMessage(value)) return true;
  if (ROLE_HINT_PATTERN.test(value)) return true;
  if (CAREER_CITY_CATALOG.some((city) => value.includes(city))) return true;
  if (/\d+(?:\.\d+)?\s*(?:k|K|千|万|w|W)/.test(value)) return true;
  if (/\d{1,2}\s*年|应届生|应届毕业/.test(value)) return true;
  if (/博士|硕士|研究生|本科|学士|大专|专科/.test(value)) return true;
  if (CAREER_SKILL_CATALOG.some((skill) => value.toLowerCase().includes(skill.toLowerCase()))) return true;
  if (/远程|混合办公|现场办公|坐班|外包|出差|驻场/.test(value)) return true;
  return /[在于][^，。；,\s]{2,24}?(?:公司|集团|科技|银行|研究院|工作室)?(?:担任|做|任|从事|负责|工作)/.test(value);
}

export function extractCareerChatHints(
  text: string,
  options: CareerChatExtractOptions = {},
): CareerChatExtraction {
  const value = String(text || '').trim().slice(0, 8000);
  const careerContext = options.forceCareerContext
    ? Boolean(value && !isCareerSyntheticPrompt(value) && hasCareerProfileSignal(value))
    : isCareerChatMessage(value);
  if (!careerContext) return { hints: {}, labels: [] };
  const targetRoles = extractTargetRoles(value, careerContext);
  const locations = extractLocations(value, careerContext);
  const workModes = extractWorkModes(value, careerContext);
  const industries = extractIndustries(value, careerContext);
  const skills = extractSkills(value, careerContext);
  const exclusions = extractExclusions(value);
  const experiences = extractChatExperiences(value);
  const salaryFloor = extractSalaryFloor(value, careerContext);
  const experienceYears = extractExperienceYears(value);
  const educationLevel = extractEducationLevel(value);
  const hints: CareerChatHints = {};
  if (targetRoles.length) hints.targetRoles = targetRoles;
  if (locations.length) hints.locations = locations;
  if (workModes.length) hints.workModes = workModes;
  if (industries.length) hints.industries = industries;
  if (skills.length) hints.skills = skills;
  if (exclusions.length) hints.exclusions = exclusions;
  if (experiences.length) hints.experiences = experiences;
  if (salaryFloor !== undefined) hints.salaryFloor = salaryFloor;
  if (experienceYears !== undefined) hints.experienceYears = experienceYears;
  if (educationLevel) hints.educationLevel = educationLevel;
  const labels: string[] = [];
  if (targetRoles.length) labels.push(`目标岗位 ${targetRoles.join('、')}`);
  if (locations.length) labels.push(`目标地点 ${locations.join('、')}`);
  if (salaryFloor !== undefined) labels.push(`薪资 ${salaryFloor}K`);
  if (experienceYears !== undefined) labels.push(`经验 ${experienceYears} 年`);
  if (educationLevel) labels.push(`学历 ${educationLevel}`);
  if (experiences.length) labels.push(`${experiences.length} 段职业经历`);
  return { hints, labels };
}

function mergeStrings(current: readonly string[] | undefined, incoming: readonly string[] | undefined): string[] {
  return uniqueStrings([...(current || []), ...(incoming || [])]);
}

function mergeExperiences(
  current: readonly CareerExperience[] | undefined,
  incoming: readonly CareerExperience[] | undefined,
): CareerExperience[] {
  const result = (current || []).map((item) => ({ ...item }));
  const seen = new Set(result.map((item) => (
    `${item.company}|${item.role}|${item.period}`.toLowerCase()
  )));
  for (const item of incoming || []) {
    const company = String(item.company || '').trim().slice(0, 120);
    const role = String(item.role || '').trim().slice(0, 120);
    if (!company || !role) continue;
    const period = String(item.period || '').trim().slice(0, 60);
    const key = `${company}|${role}|${period}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      id: item.id || `career-exp-chat-${Date.now()}-${result.length + 1}`,
      company,
      role,
      period,
      description: String(item.description || '').trim().slice(0, 600),
    });
  }
  return result.slice(0, 12);
}

export function mergeCareerProfileFromChat(
  current: CareerProfile,
  hints: CareerChatHints,
  now = Date.now(),
): CareerChatMergeResult {
  const changedFields: string[] = [];
  const summaryParts: string[] = [];
  const cleanedTargetRoles = (current.targetRoles || []).filter(isPlausibleTargetRole);
  if (JSON.stringify(cleanedTargetRoles) !== JSON.stringify(current.targetRoles || [])) {
    changedFields.push('targetRoles');
  }
  const next: CareerProfile = {
    ...current,
    targetRoles: cleanedTargetRoles,
    locations: current.locations || [],
    workModes: current.workModes || [],
    industries: [...(current.industries || [])],
    skills: [...(current.skills || [])],
    exclusions: [...(current.exclusions || [])],
    preferredCompanies: [...(current.preferredCompanies || [])],
    preferredSources: [...(current.preferredSources || [])],
    experiences: [...(current.experiences || [])],
  };
  const applyList = (
    field: 'targetRoles' | 'locations' | 'workModes' | 'industries' | 'skills' | 'exclusions',
    incoming: readonly string[] | undefined,
    summaryLabel: string,
  ): void => {
    if (!incoming?.length) return;
    const merged = mergeStrings(next[field], incoming);
    if (JSON.stringify(merged) !== JSON.stringify(next[field])) {
      next[field] = merged;
      changedFields.push(field);
      summaryParts.push(`${summaryLabel} ${incoming.slice(0, 3).join('、')}${incoming.length > 3 ? ' 等' : ''}`);
    }
  };
  applyList('targetRoles', hints.targetRoles, '岗位');
  applyList('locations', hints.locations, '地点');
  applyList('workModes', hints.workModes, '工作方式');
  applyList('industries', hints.industries, '行业');
  applyList('skills', hints.skills, '能力');
  applyList('exclusions', hints.exclusions, '排除');
  if (typeof hints.salaryFloor === 'number' && hints.salaryFloor !== next.salaryFloor) {
    next.salaryFloor = hints.salaryFloor;
    changedFields.push('salaryFloor');
    summaryParts.push(`${hints.salaryFloor}K`);
  }
  if (typeof hints.experienceYears === 'number' && hints.experienceYears !== next.experienceYears) {
    next.experienceYears = hints.experienceYears;
    changedFields.push('experienceYears');
    summaryParts.push(`${hints.experienceYears} 年经验`);
  }
  if (hints.educationLevel && hints.educationLevel !== next.educationLevel) {
    next.educationLevel = hints.educationLevel;
    changedFields.push('educationLevel');
    summaryParts.push(hints.educationLevel);
  }
  if (hints.experiences?.length) {
    const merged = mergeExperiences(next.experiences, hints.experiences);
    if (JSON.stringify(merged) !== JSON.stringify(next.experiences)) {
      next.experiences = merged;
      changedFields.push('experiences');
      const added = Math.max(1, merged.length - (current.experiences?.length || 0));
      summaryParts.push(`${added} 段经历`);
    }
  }
  const changed = changedFields.length > 0;
  if (changed) next.updatedAt = now;
  return {
    profile: next,
    changed,
    changedFields,
    summary: uniqueStrings(summaryParts, 8).join('、'),
  };
}

export function careerProfilePatchFromChat(
  previous: CareerProfile,
  next: CareerProfile,
  fields: readonly string[],
): Partial<CareerProfile> {
  const patch: Partial<CareerProfile> = {};
  for (const field of fields) {
    if (field in next && JSON.stringify(previous[field as keyof CareerProfile]) !== JSON.stringify(next[field as keyof CareerProfile])) {
      (patch as Record<string, unknown>)[field] = next[field as keyof CareerProfile];
    }
  }
  return patch;
}
