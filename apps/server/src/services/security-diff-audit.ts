export type SecurityDiffSeverity = 'high' | 'medium' | 'low';

export interface SecurityDiffFinding {
  ruleId: string;
  severity: SecurityDiffSeverity;
  file: string;
  line: number;
  title: string;
  evidence: string;
  fix: string;
}

export interface SecurityDiffAuditResult {
  changedFiles: number;
  addedLines: number;
  findings: SecurityDiffFinding[];
  summary: string;
}

const RULES: Array<{
  id: string;
  severity: SecurityDiffSeverity;
  title: string;
  pattern: RegExp;
  fix: string;
}> = [
  {
    id: 'command-shell-true',
    severity: 'high',
    title: '命令执行开启 shell',
    pattern: /\b(?:exec|spawn|execFile)\s*\([^\n]*shell\s*:\s*true/i,
    fix: '使用参数数组且保持 shell:false；不要拼接用户输入进命令字符串。',
  },
  {
    id: 'dynamic-code-execution',
    severity: 'high',
    title: '动态执行字符串代码',
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/i,
    fix: '移除 eval/new Function；改用固定分支、结构化解析或受控脚本沙箱。',
  },
  {
    id: 'tls-verification-disabled',
    severity: 'high',
    title: '关闭 TLS 证书校验',
    pattern: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/i,
    fix: '保持证书校验开启；私有 CA 通过显式信任链配置，不要全局关闭验证。',
  },
  {
    id: 'hardcoded-secret',
    severity: 'high',
    title: '疑似硬编码密钥',
    pattern: /\b(?:api[_-]?key|client[_-]?secret|password|token|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*['"][^'"\n]{8,}['"]/i,
    fix: '移出仓库并改用密钥保险库/环境变量；轮换已经提交的真实凭据。',
  },
  {
    id: 'sql-template-interpolation',
    severity: 'high',
    title: 'SQL 语句拼接插值',
    pattern: /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n]*\$\{[^}]+\}/i,
    fix: '改用参数化查询；表名和列名使用白名单映射，不直接拼输入。',
  },
  {
    id: 'dangerous-html-sink',
    severity: 'high',
    title: '危险 HTML 注入出口',
    pattern: /\bdangerouslySetInnerHTML\b|\bv-html\s*=/i,
    fix: '优先使用文本节点；确需富文本时先经过白名单清洗并限制协议。',
  },
  {
    id: 'jwt-without-verify',
    severity: 'medium',
    title: '只解码未校验 JWT',
    pattern: /\bjwt\.decode\s*\(|jsonwebtoken[^\n]*decode\s*\(/i,
    fix: '鉴权必须使用 verify 并固定允许算法、签发者和受众；decode 只能用于非信任展示。',
  },
  {
    id: 'recursive-force-delete',
    severity: 'medium',
    title: '递归强制删除',
    pattern: /\b(?:rmSync|rm|removeSync)\s*\([^\n]*recursive\s*:\s*true|\brm\s+-rf\b/i,
    fix: '限定明确子目录并在删除前校验解析后的绝对路径；优先移入回收目录。',
  },
];

function changedPath(raw: string): string {
  const value = raw.trim().split('\t')[0] || '';
  if (value === '/dev/null') return value;
  return value.replace(/^[ab]\//, '');
}

export function scanUnifiedDiff(diff: string, maxFindings = 80): SecurityDiffAuditResult {
  const files = new Set<string>();
  let file = '';
  let newLine = 0;
  let addedLines = 0;
  const findings: SecurityDiffFinding[] = [];
  const safeLimit = Math.min(300, Math.max(1, Math.floor(maxFindings)));

  for (const raw of String(diff || '').split(/\r?\n/)) {
    if (raw.startsWith('+++ ')) {
      file = changedPath(raw.slice(4));
      if (file && file !== '/dev/null') files.add(file);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]) || 1;
      continue;
    }
    if (!file || raw.startsWith('--- ') || raw.startsWith('diff --git ')) continue;
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      addedLines += 1;
      const added = raw.slice(1);
      for (const rule of RULES) {
        if (findings.length >= safeLimit) break;
        if (!rule.pattern.test(added)) continue;
        findings.push({
          ruleId: rule.id,
          severity: rule.severity,
          file,
          line: newLine,
          title: rule.title,
          evidence: added.trim().slice(0, 260),
          fix: rule.fix,
        });
      }
      newLine += 1;
      continue;
    }
    if (raw.startsWith(' ')) newLine += 1;
  }

  const high = findings.filter((item) => item.severity === 'high').length;
  const medium = findings.filter((item) => item.severity === 'medium').length;
  const summary = findings.length
    ? `扫描 ${files.size} 个文件、${addedLines} 行新增内容，发现 ${findings.length} 项：高危 ${high}、中危 ${medium}。`
    : `扫描 ${files.size} 个文件、${addedLines} 行新增内容，未命中内置变更风险规则。`;
  return { changedFiles: files.size, addedLines, findings, summary };
}
