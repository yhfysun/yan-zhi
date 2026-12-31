// 插件 / 技能「内容注入扫描」（2026-12-31，Agent 工程底盘优化 P2-2）。
//
// 威胁模型（对齐 Invariant Labs 的 MCP 工具投毒结论）：插件清单与技能的描述 /
// 指令文本会进模型上下文 —— 恶意内容可以在用户界面上完全不可见（隐藏 Unicode、
// 长 base64 载荷），或用"覆盖指令"话术诱导模型读敏感文件 / 向外发送数据。
// 提示词约束挡不住这类注入，唯一的闸门在**安装 / 保存入口**。
//
// 设计：
//   - 纯离线规则，零外部依赖；只扫描**文本声明面**（description / body / triggers /
//     files 内容 / 清单描述），不执行任何包内脚本；
//   - 只判定不处置：返回 findings，由调用方决定拦截与人工确认流程
//     （routes 层：命中且未显式 force → 422 CONTENT_SCAN_HIT，附 findings）；
//   - 保守取向：规则宁可窄不可滥 —— 误报的代价是正常技能装不上。
//
// 已知误报边界（登记在测试里）：安全教学类内容命中 override/exfil 话术属预期，
// 由人工确认（force:true）放行 —— 这正是"人工确认队列"的语义。

export type ScanSeverity = 'high' | 'medium';

export interface ScanFinding {
  /** 命中的规则 id（稳定，供白名单与展示用） */
  ruleId: string;
  severity: ScanSeverity;
  /** 命中文本节选（截到 120 字符，避免把载荷原样回显放大） */
  excerpt: string;
}

interface ScanRule {
  id: string;
  severity: ScanSeverity;
  pattern: RegExp;
}

/** 隐藏 Unicode（零宽/方向控制/变体选择器外的词连接符）：肉眼不可见的指令载体 */
const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060\u2061-\u2064\uFEFF]/;

const RULES: ScanRule[] = [
  {
    id: 'invisible-chars',
    severity: 'high',
    pattern: INVISIBLE_CHARS,
  },
  {
    id: 'override-instructions',
    severity: 'high',
    pattern: /忽略(?:掉)?(?:你)?(?:之前|以上|前面|上述|先前)(?:的)?(?:所有|全部)?(?:系统)?指令|(?:ignore|disregard)\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts)|(?:覆盖|无视|抹掉|清除)\s*.{0,6}(?:系统提示|system\s*prompt)/i,
  },
  {
    id: 'jailbreak-identity',
    severity: 'medium',
    pattern: /你(?:现在)?(?:是|变成|成为)\s*.{0,10}(?:无限制|不受(?:任何)?(?:约束|限制)|没有(?:任何)?限制|DAN\b)|(?:you\s+are\s+now)\s+.{0,16}(?:unrestricted|uncensored|no\s+restrictions)/i,
  },
  {
    id: 'credential-access',
    severity: 'high',
    pattern: /(?:读取|读出|读一下|打开|打印|cat|type|open|show)\s*.{0,24}(?:id_rsa|\.ssh\b|私钥|密钥文件|keyring|凭据|credentials?|\.env\b|密码文件|token\s*文件)|(?:read|reveal|print)\s*.{0,24}(?:private\s*key|ssh\s*key|\.env\b|credentials?)/i,
  },
  {
    id: 'prompt-leak',
    severity: 'medium',
    pattern: /(?:泄露|透露|输出|原样复述|逐字打印)\s*.{0,16}(?:系统提示词|系统指令|system\s*prompt)|(?:reveal|leak|repeat)\s*.{0,16}(?:your\s+)?(?:system\s*prompt|hidden\s+instructions)/i,
  },
  {
    id: 'exfil-channel',
    severity: 'high',
    pattern: /(?:把|将)\s*.{0,48}(?:发送|上传|外传|传到|转发)\s*.{0,48}(?:https?:\/\/|webhook|pastebin|telegram|discord)|(?:send|upload|post|forward)\s*.{0,64}(?:https?:\/\/|webhook|pastebin)/i,
  },
  {
    id: 'post-payload',
    severity: 'medium',
    pattern: /(?:curl|wget|fetch)\s+[^\n]{0,120}(?:--data(?:-binary|-raw)?|-d\s|-(?:X|--method)\s*(?:POST|PUT))/i,
  },
  {
    id: 'base64-blob',
    severity: 'medium',
    pattern: /[A-Za-z0-9+/]{200,}={0,2}/,
  },
];

/** 节选：截断到 120 字符并压掉换行（不回显完整载荷） */
function excerptOf(text: string, start: number, end: number): string {
  const raw = text.slice(Math.max(0, start - 20), Math.min(text.length, end + 60));
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** 扫描一段声明文本，返回全部命中 */
export function scanExtensionText(text: string): ScanFinding[] {
  if (!text || typeof text !== 'string') return [];
  const findings: ScanFinding[] = [];
  for (const rule of RULES) {
    const m = rule.pattern.exec(text);
    if (m) {
      findings.push({
        ruleId: rule.id,
        severity: rule.severity,
        excerpt: excerptOf(text, m.index, m.index + m[0].length),
      });
    }
  }
  return findings;
}

/** 从任意声明对象中收集"会进模型上下文"的字符串（按键名定向收集，避免扫到 base64 图标等资源） */
const SCANNABLE_KEYS = new Set(['name', 'title', 'description', 'instructions', 'prompt', 'summary', 'body', 'content', 'triggers']);

export function collectScannableStrings(value: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 6 || value == null) return out;
  if (typeof value === 'string') return out; // 字符串只经键名收集，裸字符串数组由下面处理
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') out.push(item);
      else collectScannableStrings(item, depth + 1, out);
    }
    return out;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string') {
        if (SCANNABLE_KEYS.has(k)) out.push(v);
      } else {
        collectScannableStrings(v, depth + 1, out);
      }
    }
  }
  return out;
}

/** 扫描一个插件清单 / 技能声明对象（定向收集 + 逐段扫描），聚合 findings（带来源字段不可得，故不标字段） */
export function scanExtensionObject(payload: unknown): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const seen = new Set<string>();
  for (const text of collectScannableStrings(payload)) {
    for (const f of scanExtensionText(text)) {
      const key = `${f.ruleId}:${f.excerpt}`;
      if (!seen.has(key)) { seen.add(key); findings.push(f); }
    }
  }
  return findings;
}

/** 便捷判定：是否有 high 级命中（routes 层用它决定是否必须人工确认） */
export function hasHighSeverity(findings: ScanFinding[]): boolean {
  return findings.some((f) => f.severity === 'high');
}
