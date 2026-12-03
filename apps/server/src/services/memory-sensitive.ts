export type SensitiveMemoryCategory = 'credential' | 'identity' | 'financial' | 'none';

export interface SensitiveMemoryClassification {
  sensitive: boolean;
  category: SensitiveMemoryCategory;
  label: string;
  reason: string;
}

const CATEGORY_LABELS: Record<Exclude<SensitiveMemoryCategory, 'none'>, string> = {
  credential: '凭证或验证码',
  identity: '身份信息',
  financial: '财务账户信息',
};

function result(category: Exclude<SensitiveMemoryCategory, 'none'>, reason: string): SensitiveMemoryClassification {
  return {
    sensitive: true,
    category,
    label: CATEGORY_LABELS[category],
    reason,
  };
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

function luhnValid(value: string): boolean {
  const digits = digitsOnly(value);
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

function chineseIdValid(value: string): boolean {
  const id = value.toUpperCase();
  if (!/^\d{17}[\dX]$/.test(id)) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checks = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * weights[i];
  return checks[sum % 11] === id[17];
}

function findChineseId(text: string): string | null {
  const candidates = text.match(/\b\d{17}[\dXx]\b/g) || [];
  return candidates.find(chineseIdValid) || null;
}

function hasCredentialValue(text: string): boolean {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(text)) return true;
  if (/\b(?:AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16})\b/.test(text)) return true;
  if (/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/.test(text)) return true;
  if (/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9_-]{8,}\b/i.test(text)) return true;
  if (/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(text)) return true;
  return /(?:密码|口令|pass(?:word|phrase)?|pwd|api[_ -]?key|access[_ -]?key|secret|token|验证码|otp|种子短语|恢复码)\s*(?:是|为|[:=：]|is)\s*[^\s，。；,;]{3,}/i.test(text);
}

function hasIdentityValue(text: string): boolean {
  if (findChineseId(text)) return true;
  if (/(?:护照(?:号码|号)?|护照)\s*[:：=]?\s*[EGP]\d{8}\b/i.test(text)) return true;
  if (/(?:社保(?:号码|号)?|社会保障号)\s*[:：=]?\s*\d{12,18}\b/.test(text)) return true;
  if (/(?:手机号|手机号码|电话|联系方式)\s*(?:是|为|[:：=])?\s*1[3-9]\d{9}\b/.test(text)) return true;
  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(text)) return true;
  return false;
}

function hasFinancialValue(text: string): boolean {
  if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(text)) return true;
  if (/(?:CVV|CVC|安全码)\s*(?:是|为|[:：=])?\s*\d{3,4}\b/i.test(text)) return true;
  if (/(?:银行卡|信用卡|借记卡|银行账号|银行账户|卡号|支付宝账号|微信支付账号)[^。；;\n]{0,24}\d(?:[\s-]?\d){7,18}/.test(text)) return true;
  const cardCandidates = text.match(/\b(?:\d[\s-]?){13,19}\b/g) || [];
  return cardCandidates.some(luhnValid);
}

/**
 * 记忆写入前的敏感信息分类器。
 *
 * 目标不是“出现敏感词就拒绝”，而是识别真实凭证值、身份标识和财务账户值。
 * 这样既能拦住 `密码是 xxx`，又不会把“密码重置流程”“银行卡余额提醒”这类
 * 正常知识或产品讨论误杀。返回值不得包含命中的原始敏感值。
 */
export function classifySensitiveMemoryContent(content: string): SensitiveMemoryClassification {
  const text = String(content || '').trim();
  if (!text) {
    return { sensitive: false, category: 'none', label: '', reason: '' };
  }
  if (hasCredentialValue(text)) {
    return result('credential', '检测到密码、密钥、令牌、恢复码或验证码等凭证值');
  }
  if (hasFinancialValue(text)) {
    return result('financial', '检测到银行卡、银行账户、支付账户或安全码等财务信息');
  }
  if (hasIdentityValue(text)) {
    return result('identity', '检测到身份证件、联系方式或其他个人身份标识');
  }
  return { sensitive: false, category: 'none', label: '', reason: '' };
}

/**
 * 递归过滤候选来源/证据中的敏感字符串。模型给出的 evidence、reason 或 metadata
 * 也可能复述原始密码，不能只检查最终 content。
 */
export function redactSensitiveMemoryData<T>(value: T, depth = 0): T {
  if (depth > 6 || value == null) return value;
  if (typeof value === 'string') {
    return (classifySensitiveMemoryContent(value).sensitive ? '[已过滤敏感信息]' : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveMemoryData(item, depth + 1)) as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactSensitiveMemoryData(item, depth + 1);
    }
    return out as T;
  }
  return value;
}
