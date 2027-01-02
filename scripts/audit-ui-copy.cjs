#!/usr/bin/env node
// UI 文案体检（只读，2027-01-02；口径见 docs/UI文案规范.md）
// 输出：docs/UI文案体检清单-2027-01-02.md
// 规则只报不改；按页分批修复，避免与并行页面重构冲突。
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');
const ROOTS = [
  path.join(REPO, 'packages/ui/src'),
  path.join(REPO, 'apps/web/public/promo'),
];
const RULES = [
  // 空态主文案不得是「暂无XX」孤句；只扫 el-empty / EmptyState 与独立空态块，字段级兜底不算
  {
    id: 'empty-lonely',
    label: '空态孤句',
    re: /(<el-empty[^>]*description="|<EmptyState[^>]*title="|<p[^>]*>|<div[^>]*>)\s*(?:暂无[\u4e00-\u9fa5A-Za-z0-9]{0,12}|队列为空|无输出)(?:["<])/,
    skip: /暂无(?:说明|描述|链接|资源|选择列|额外说明|可选项)/,
  },
  { id: 'vague-error', label: '笼统错误文案', re: /出错了[，,]?\s*请(稍后)?重试|操作失败[，,]?\s*请重试/ },
  { id: 'ai-cliche', label: 'AI 模板句', re: /摘要如下|希望对你有帮助|总而言之|综上所述/ },
  { id: 'term-task', label: '术语违规：任务看板/定时任务叫任务', re: /任务看板.*任务|定时任务.*叫.*任务/ },
  { id: 'term-skill', label: '术语违规：Skill 叫插件', re: /Skill\s*插件|技能插件/ },
  { id: 'promo-placeholder', label: '推广咨询占位文案', re: /输入你的问题/ },
];

function walk(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(p));
    else if (/\.(vue|ts|html)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

const findings = [];
for (const root of ROOTS) {
  if (!fs.existsSync(root)) continue;
  for (const p of walk(root)) {
    const rel = path.relative(REPO, p).split(path.sep).join('/');
    // 清理器自身与规则定义文件必然包含模板句字面量，不计入违规
    if (rel.endsWith('/utils/ai-slop-clean.ts')) continue;
    // 注释不是用户可见文案，剥离块注释与行注释后再扫描
    const stripped = fs.readFileSync(p, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const lines = stripped.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      for (const rule of RULES) {
        if (rule.skip && rule.skip.test(line)) continue;
        if (rule.re.test(line)) {
          findings.push({ rel, line: i + 1, rule: rule.id, label: rule.label, text: line.trim().slice(0, 160) });
        }
      }
    });
  }
}

const byRule = {};
for (const f of findings) byRule[f.label] = (byRule[f.label] || 0) + 1;
const out = [
  '# UI 文案体检清单（2027-01-02）',
  '',
  `> 只读脚本 \`scripts/audit-ui-copy.cjs\` 产出 · 扫描 \`packages/ui/src\` + \`apps/web/public/promo\``,
  `> 命中总数：**${findings.length}**`,
  '',
  '## 分类统计',
  '',
  ...Object.entries(byRule).map(([k, v]) => `- ${k}：${v}`),
  '',
  '## 命中明细（前 120 条）',
  '',
  '| 文件:行 | 规则 | 原文片段 |',
  '|---|---|---|',
  ...findings.slice(0, 120).map((f) => `| ${f.rel}:${f.line} | ${f.label} | ${f.text.replace(/\|/g, '\\|')} |`),
  '',
];
const target = path.join(REPO, 'docs/UI文案体检清单-2027-01-02.md');
fs.writeFileSync(target, out.join('\n'), 'utf8');
console.log(`[audit-ui-copy] findings=${findings.length}, byRule=${JSON.stringify(byRule)}`);
console.log(`[audit-ui-copy] report=${target}`);
