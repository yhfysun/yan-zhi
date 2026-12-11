// 从 `.claude/skills/{antialgorithm,ui-state-coverage}/SKILL.md`（唯一真相源）
// 同步两份内置 skill 种子：
//   A = packages/core/src/db/schema.ts 的 BUILTIN_SKILLS_SEED[].bodyMd
//   B = apps/server/src/db.ts 的 BUILTIN_SKILLS_SEED[].body
//
// ★ 为什么单独写一个脚本（不复用 sync-novel-skill-seed.cjs）：
//   novel 那个脚本写死了 A 树路径与两个常量名，且带 references/files 数组；
//   本轮两个 Skill 只有正文、无 references，硬塞进那个脚本会引入无关分支。
//   两边共用同一套转义 / 定位 / 回读校验规则，但各自独立，互不影响。
//
// 用法：node scripts/sync-two-skill-seeds.cjs [--check]
//   --check 只校验不一致并返回非零，不写文件（用于 CI 守门）
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BS = String.fromCharCode(92);
const BT = String.fromCharCode(96);

const SPECS = [
  {
    dir: 'antialgorithm',
    id: 'skill_antialgorithm',
    name: '反套路创意',
    description: '反套路创意。产品命名、Slogan、海报、Logo、故事设定时，先说出最平庸的默认答案，再带着项目自身的理由主动离开它，避免千篇一律的流水线答案。',
    triggers: ['起名', '起产品名', '想slogan', '写文案', '设计海报', '设计Logo', '想创意点子', '编故事设定', '反套路'],
    category: '创意设计',
  },
  {
    dir: 'ui-state-coverage',
    id: 'skill_ui_state_coverage',
    name: '界面五态覆盖',
    description: '界面五态覆盖。生成列表/表单/卡片/面板等会获取数据的界面时，强制补齐 Loading/Empty/Error/Populated/Edge 五种状态，避免只画理想态。',
    triggers: ['补空状态', '加载态', '错误态', '五态覆盖', '界面状态', '做个页面'],
    category: '前端',
  },
];

/** 模板字面量转义（逐字保留换行，Windows CRLF 归一成 LF 后入库） */
function escTemplate(s) {
  return s
    .split(BS).join(BS + BS)
    .split(BT).join(BS + BT)
    .split('$' + '{').join(BS + '$' + '{')
    .split('\r\n').join('\n');
}

function toLF(s) { return s.split('\r\n').join('\n'); }

/** 去 YAML frontmatter（name/description 另有种子字段承载） */
function stripFrontmatter(s) {
  const m = s.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  return m ? s.slice(m[0].length) : s;
}

/** 从 from 起找第一个未被转义的反引号 */
function unescapedBacktickFrom(s, from) {
  for (let i = from; i < s.length; i++) {
    if (s[i] !== BT) continue;
    let n = 0;
    while (i - 1 - n >= 0 && s[i - 1 - n] === BS) n++;
    if (n % 2 === 0) return i;
  }
  return -1;
}

/** 定位 `id: '<id>'` 条目里 bodyMd/body 的模板字面量范围 */
function locateTemplate(src, id, key) {
  const ei = src.indexOf(`id: '${id}'`);
  if (ei < 0) throw new Error(`找不到 skill 条目: ${id}`);
  const k = src.indexOf(`${key}: ` + BT, ei);
  if (k < 0) throw new Error(`${id} 找不到 ${key}`);
  const start = k + (`${key}: ` + BT).length;
  const end = unescapedBacktickFrom(src, start);
  // 空模板 `` 时 end === start，这是合法的
  if (end < start) throw new Error(`${id} ${key} 闭引号定位失败`);
  return { start, end };
}

const checkOnly = process.argv.includes('--check');
let dirty = false;

for (const spec of SPECS) {
  const srcPath = path.join(ROOT, '.claude', 'skills', spec.dir, 'SKILL.md');
  const body = stripFrontmatter(toLF(fs.readFileSync(srcPath, 'utf8')));
  const bodyLit = escTemplate(body);

  // A: schema.ts（bodyMd）
  const pA = path.join(ROOT, 'packages', 'core', 'src', 'db', 'schema.ts');
  let srcA = fs.readFileSync(pA, 'utf8');
  const a = locateTemplate(srcA, spec.id, 'bodyMd');
  if (srcA.slice(a.start, a.end) !== bodyLit) {
    dirty = true;
    if (!checkOnly) {
      srcA = srcA.slice(0, a.start) + bodyLit + srcA.slice(a.end);
      fs.writeFileSync(pA, srcA);
    }
    console.log(`${checkOnly ? '✗' : '✓'} schema.ts ${spec.id} bodyMd`);
  }

  // B: db.ts（body）
  const pB = path.join(ROOT, 'apps', 'server', 'src', 'db.ts');
  let srcB = fs.readFileSync(pB, 'utf8');
  const b = locateTemplate(srcB, spec.id, 'body');
  if (srcB.slice(b.start, b.end) !== bodyLit) {
    dirty = true;
    if (!checkOnly) {
      srcB = srcB.slice(0, b.start) + bodyLit + srcB.slice(b.end);
      fs.writeFileSync(pB, srcB);
    }
    console.log(`${checkOnly ? '✗' : '✓'} db.ts ${spec.id} body`);
  }

  // 回读校验：两份解出来必须与真相源逐字一致
  for (const [name, p, key] of [['schema.ts', pA, 'bodyMd'], ['db.ts', pB, 'body']]) {
    const src = fs.readFileSync(p, 'utf8');
    const loc = locateTemplate(src, spec.id, key);
    const evaluated = Function('return ' + BT + src.slice(loc.start, loc.end) + BT)();
    if (evaluated !== body) throw new Error(`${name} ${spec.id} 回读不一致`);
  }
}

if (checkOnly && dirty) {
  console.error('✗ skill 种子与 SKILL.md 真相源不一致（请运行 node scripts/sync-two-skill-seeds.cjs）');
  process.exit(1);
}
console.log(dirty ? '✓ 同步完成并回读校验通过' : '✓ 两份种子均与真相源一致');
