// OpenGame 模板移植回归（plan.md Task 4.3 验收，ADR-0002 合规移植）
// 从 build/game-studio/git-source 真实移植 lantern-hop → 安装 → Remix → 静态校验通过。
// 同时保证：确定性 id（重复安装 upsert 收敛）、中文标题、provenance 完整。
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { validateGameProject } from '../src/services/game-validator.js';
import { createGameProject, deleteGameProject, getGameTemplate } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { manifestJson } from '../src/plugins/game-studio/scaffold.js';

const SOURCE_ROOT = path.resolve(process.cwd(), '..', '..', 'build', 'game-studio', 'git-source', 'templates', 'games');
const SLUG = 'lantern-hop';
// ★ 第三方参考库不入库（build/game-studio/NOTICE.md §1：git-source 仅供阅读与移植，
//   打包配置不得引用）⇒ CI 的 fresh checkout 里没有这份源。
//   缺源时**跳过**而不是红：否则这个验收用例会让每次 CI 必红。
//   有源的机器（克隆 OpenGame 到 git-source 后）仍会真跑全链路。
const SOURCE_AVAILABLE = fs.existsSync(path.join(SOURCE_ROOT, SLUG, 'game.json'));

describe('opengame 模板移植（Task 4.3）', () => {
  it.skipIf(!SOURCE_AVAILABLE)('lantern-hop：安装 → Remix → validate 全链路通过', () => {
    const dir = path.join(SOURCE_ROOT, SLUG);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'game.json'), 'utf8')) as {
      title?: string; orientation?: string; style?: string; i18n?: { 'zh-CN'?: { title?: string } };
    };

    const files: Array<{ path: string; content: string | Buffer }> = [];
    const collect = (cur: string, rel: string): void => {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(cur, entry.name);
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) collect(full, relPath);
        else files.push({ path: relPath, content: ['.webp'].includes(path.extname(entry.name)) ? fs.readFileSync(full) : fs.readFileSync(full, 'utf8') });
      }
    };
    collect(dir, '');

    // 确定性 id：同一来源永远同一 id（重复执行 upsert 收敛，不重复入库）
    const id = `gt_${createHash('sha256').update(`opengame:${SLUG}`).digest('hex').slice(0, 32)}`;
    const record = installGameTemplate({
      id,
      title: meta.i18n?.['zh-CN']?.title || meta.title || SLUG,
      runtime: meta.style === '3d' ? 'three3d' : 'canvas2d',
      orientation: meta.orientation === 'portrait' ? 'portrait' : 'landscape',
      entry: meta.entry || 'index.html',
      provenance: {
        source: `opengame@ef39c566:templates/games/${SLUG}`,
        license: 'Apache-2.0',
        author: 'OpenGame (nexu-io)',
        modifications: '言智移植：工程文件原样复制未修改',
      },
      files,
    });
    expect(record.title).toBe('灯笼跳跃');
    expect(getGameTemplate(id)).not.toBeNull();

    // Remix 为独立工程并校验（自包含、无外链、无缺资源、语法通过）
    const manifest = createGameProject({
      title: `${record.title} Remix`,
      runtime: record.runtime,
      orientation: record.orientation,
      entry: record.entry,
      templateId: record.id,
      provenance: { source: `template:${record.id}`, license: record.provenance.license, author: record.provenance.author },
      userId: 'guest',
    });
    try {
      const remixFiles = [
        { path: 'game.json', content: manifestJson({ ...manifest, currentRevision: 1, updatedAt: manifest.createdAt }) },
        ...files.filter((f) => f.path !== 'game.json').map((f) => ({ path: f.path, content: f.content })),
      ];
      writeProjectRevision({
        projectId: manifest.id,
        expectedRevision: 0,
        summary: 'Remix 测试',
        files: remixFiles,
      });
      const result = validateGameProject(manifest.id);
      const errors = result.diagnostics.filter((d) => d.severity === 'error');
      expect(errors, errors.map((d) => `${d.file}:${d.line} ${d.message}`).join('\n')).toHaveLength(0);
      expect(result.ok).toBe(true);
    } finally {
      deleteGameProject(manifest.id);
    }
  });
});
