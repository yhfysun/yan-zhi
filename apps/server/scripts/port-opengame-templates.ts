// OpenGame 模板移植脚本（plan.md Task 4.3，ADR-0002 Apache-2.0 合规移植）
//
// 用法（在 apps/server 下）：
//   DATA_DIR=<数据目录> npx tsx scripts/port-opengame-templates.ts [slug ...]
// 不带 slug 时移植当前默认 16 个（2026-12-16 增补 10 个精品）。重复执行安全：模板 id 由来源 slug 哈希生成，upsert 收敛。
//
// 来源：build/game-studio/git-source/templates/games/<slug>/（commit ef39c566，Apache-2.0）。
// 移植策略：工程文件原样复制（未修改），provenance 完整记录来源与许可；
// 每个模板入库后应通过 validateGameProject（无外链/无缺资源）。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { listTemplateFiles, readTemplateFile } from '../src/services/game-template-store.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { validateGameProject } from '../src/services/game-validator.js';
import { manifestJson } from '../src/plugins/game-studio/scaffold.js';

const REPO_ROOT = path.resolve(process.cwd(), '..', '..');
const SOURCE_ROOT = path.join(REPO_ROOT, 'build', 'game-studio', 'git-source', 'templates', 'games');
const SOURCE_COMMIT = 'ef39c566145004f53c7d2c0d407d59f562cd9827';

const FIRST_BATCH = [
  'lantern-hop',   // 横屏 2D 平台跳跃（示例看板模板）
  'comet-guard',   // 横屏 2D 射击
  'stack-the-moon',// 横屏 2D 休闲
  'drift-dash',    // 竖屏 2D 竞速
  'sort-stack',    // 竖屏 2D 休闲
  'neon-drift',    // 横屏 3D 竞速（自包含 vendored 实现）
  // 2026-12-16 增补：OpenGame 同仓库内带完整源码与真实素材的精品模板（Apache-2.0）。
  // 仅选 `templates/games/<slug>/index.html` 真实存在且素材已还原（非 LFS 指针）的条目。
  'slime-swell',   // 竖屏 2D 吞噬成长
  'sky-runner',    // 竖屏 2D 霓虹跑酷
  'pin-rescue',    // 竖屏 2D 物理拔针解谜
  'fruit-gym',     // 竖屏 2D 模拟经营
  'tidebreaker',   // 横屏 3D 快艇闯关
  'jingyang-ridge',// 横屏水墨动作（武松打虎）
  'merge-bakery',  // 竖屏 2D 合成经营
  'tilt-temple',   // 竖屏 3D 倾斜迷宫
  'castle-crush',  // 竖屏 2D 弹弓物理
  'periscope-depth', // 横屏 2D 潜望镜海战
] as const;

const TEXT_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.md', '.csv', '.txt', '.svg', '.glsl']);

/** 确定性模板 id：gt_ + sha256("opengame:<slug>") 前 32 hex —— 同一来源永远同一 id */
function deterministicTemplateId(slug: string): string {
  return `gt_${createHash('sha256').update(`opengame:${slug}`).digest('hex').slice(0, 32)}`;
}

function collectFiles(dir: string, rel = ''): Array<{ path: string; content: string | Buffer }> {
  const out: Array<{ path: string; content: string | Buffer }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...collectFiles(full, relPath));
    else if (entry.isFile()) {
      if (TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) {
        out.push({ path: relPath, content: fs.readFileSync(full, 'utf8') });
      } else {
        out.push({ path: relPath, content: fs.readFileSync(full) });
      }
    }
  }
  return out;
}

/** 移植质量门槛：把模板复制为临时 probe 工程 → 静态校验 → 删除，不留痕迹 */
function probeValidate(templateId: string): { ok: boolean; errorCount: number; diagnostics: string[] } {
  const manifest = createGameProject({ title: `probe-${templateId}`, runtime: 'canvas2d', userId: 'guest' });
  try {
    const files = listTemplateFiles(templateId)
      .filter((f) => f.path !== 'game.json')
      .map((f) => ({ path: f.path, content: readTemplateFile(templateId, f.path) }));
    writeProjectRevision({
      projectId: manifest.id,
      expectedRevision: 0,
      summary: 'probe',
      files: [{ path: 'game.json', content: manifestJson({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt }) }, ...files],
    });
    const result = validateGameProject(manifest.id);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    return {
      ok: result.ok,
      errorCount: errors.length,
      diagnostics: errors.map((d) => `${d.file ?? '?'}${d.line ? ':' + d.line : ''} [${d.code}] ${d.message}`),
    };
  } finally {
    deleteGameProject(manifest.id);
  }
}

function main(): void {
  const slugs = process.argv.slice(2).length ? process.argv.slice(2) : [...FIRST_BATCH];
  const results: Array<{ slug: string; id: string; ok: boolean; diagnostics: number }> = [];

  for (const slug of slugs) {
    const dir = path.join(SOURCE_ROOT, slug);
    if (!fs.existsSync(path.join(dir, 'game.json'))) {
      console.error(`✗ 跳过 ${slug}：源目录或 game.json 不存在`);
      continue;
    }
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8')) as {
      title?: string; description?: string; orientation?: string; style?: string;
      entry?: string; i18n?: { 'zh-CN'?: { title?: string; description?: string } };
    };
    const zh = meta.i18n?.['zh-CN'];
    const id = deterministicTemplateId(slug);
    const record = installGameTemplate({
      id,
      title: zh?.title || meta.title || slug,
      description: zh?.description || meta.description || '',
      runtime: meta.style === '3d' ? 'three3d' : 'canvas2d',
      orientation: meta.orientation === 'portrait' ? 'portrait' : 'landscape',
      entry: meta.entry || 'index.html',
      provenance: {
        source: `opengame@${SOURCE_COMMIT.slice(0, 8)}:templates/games/${slug}`,
        license: 'Apache-2.0',
        author: 'OpenGame (nexu-io)',
        modifications: '言智移植：工程文件原样复制未修改，来源与许可逐字保留（见 build/game-studio/NOTICE.md）',
      },
      files: collectFiles(dir),
    });

    // 移植质量门槛：入库即做 Remix 校验（无外链/无缺资源/语法通过）
    const probe = probeValidate(record.id, record.entry);
    results.push({ slug, id: record.id, ok: probe.ok, diagnostics: probe.errorCount });
    console.log(`${probe.ok ? '✓' : '⚠'} ${slug} → ${record.id}（${record.title}）校验${probe.ok ? '通过' : `失败 ${probe.errorCount} 个 error`}`);
    for (const line of probe.diagnostics) console.log(`    ${line}`);
  }

  console.log(`\n完成：${results.length}/${slugs.length} 个模板入库，其中 ${results.filter((r) => r.ok).length} 个通过校验。`);
}

main();
