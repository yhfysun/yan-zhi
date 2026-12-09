// 游戏工作室项目存储测试（plan.md Task 1.1 验收）
// 覆盖：表迁移可重复执行（幂等）、约束、版本乐观锁与 request_id 幂等、
//       外键级联删除、模板许可门槛、素材许可审计。
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  commitGameRevision,
  createGameProject,
  deleteGameAsset,
  deleteGameProject,
  findGameProjectByRef,
  GameStoreError,
  getGameBuild,
  getGameProject,
  insertGameBuild,
  insertGameEvidence,
  insertGamePublication,
  isGameEvidenceStale,
  listGameAssets,
  listGameAssetsMissingProvenance,
  listGameEvidence,
  listGameProjects,
  listGamePublications,
  listGameRevisions,
  registerGameAsset,
  registerGameTemplate,
  updateGameProject,
} from '../src/services/game-project-store.js';
import { validateGameTemplateProvenance } from '@yan-zhi/shared';

const USER = 'u_game_store';

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'u_game_store', '!test-no-login', 0);
});

describe('game-project-store：迁移幂等', () => {
  it('game_* 表全部存在且建表可重复执行（重复启动不报错、不重复）', () => {
    const tables = [
      'game_project',
      'game_project_revision',
      'game_template',
      'game_evidence',
      'game_asset',
      'game_build',
      'game_publication',
    ];
    for (const table of tables) {
      const row = db.prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
      ).get(table);
      expect(row, `缺少表 ${table}`).toBeTruthy();
    }
    // 记录迁移前的行数 → 重放 DDL → 行数不变（幂等，不产生重复数据）
    const countBefore = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM game_project').get() as { n: number }).n,
    );
    db.exec(`
      CREATE TABLE IF NOT EXISTS game_project (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT 'guest',
        title TEXT NOT NULL,
        runtime TEXT NOT NULL CHECK (runtime IN ('canvas2d','three3d','external-unity','external-unreal')),
        orientation TEXT NOT NULL DEFAULT 'landscape' CHECK (orientation IN ('landscape','portrait')),
        entry TEXT NOT NULL DEFAULT 'index.html',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','building','verified','published','failed')),
        template_id TEXT REFERENCES game_template(id) ON DELETE SET NULL,
        provenance_json TEXT,
        current_revision INTEGER NOT NULL DEFAULT 0 CHECK (current_revision >= 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    const countAfter = Number(
      (db.prepare('SELECT COUNT(*) AS n FROM game_project').get() as { n: number }).n,
    );
    expect(countAfter).toBe(countBefore);
  });
});

describe('game-project-store：工程 CRUD 与约束', () => {
  it('创建工程写入合法 manifest，可读取、列表、更新，非法字段被收敛', () => {
    const project = createGameProject({
      title: '灯笼跳跃',
      runtime: 'canvas2d',
      orientation: 'portrait',
      userId: USER,
    });
    expect(project.id).toMatch(/^gp_/);
    expect(project.status).toBe('draft');
    expect(project.currentRevision).toBe(0);
    expect(project.entry).toBe('index.html');

    const fetched = getGameProject(project.id);
    expect(fetched?.title).toBe('灯笼跳跃');
    expect(fetched?.userId).toBe(USER);
    expect(listGameProjects(USER).some((p) => p.id === project.id)).toBe(true);

    updateGameProject(project.id, { title: '赛博猫跑酷', status: 'verified' });
    expect(getGameProject(project.id)?.title).toBe('赛博猫跑酷');
    expect(getGameProject(project.id)?.status).toBe('verified');

    // 清理
    expect(deleteGameProject(project.id)).toBe(true);
    expect(getGameProject(project.id)).toBeNull();
  });

  it('空标题拒绝创建；指向不存在的模板拒绝', () => {
    expect(() => createGameProject({ title: '  ', runtime: 'canvas2d', userId: USER }))
      .toThrowError(GameStoreError);
    try {
      createGameProject({ title: 'x', runtime: 'canvas2d', templateId: 'gt_missing', userId: USER });
      expect.unreachable('应该抛出 NOT_FOUND');
    } catch (e) {
      expect((e as GameStoreError).code).toBe('NOT_FOUND');
    }
  });

  it('非法 runtime 被 CHECK 约束拒绝', () => {
    expect(() => db.prepare(
      `INSERT INTO game_project (id, user_id, title, runtime, orientation, entry, status, current_revision, created_at, updated_at)
       VALUES ('gp_bad', 'guest', 'bad', 'nes', 'landscape', 'index.html', 'draft', 0, 0, 0)`,
    ).run()).toThrowError();
  });
});

describe('game-project-store：版本与乐观锁', () => {
  it('expectedRevision 不匹配抛 409 VERSION_CONFLICT；匹配时推进游标', () => {
    const project = createGameProject({ title: '版本测试', runtime: 'three3d', userId: USER });

    try {
      commitGameRevision({ projectId: project.id, expectedRevision: 2, summary: '太新', filesHash: 'h0' });
      expect.unreachable('应该抛出 VERSION_CONFLICT');
    } catch (e) {
      const err = e as GameStoreError;
      expect(err.code).toBe('VERSION_CONFLICT');
      expect(err.details).toMatchObject({ expected: 2, actual: 0 });
    }

    const r1 = commitGameRevision({ projectId: project.id, expectedRevision: 0, summary: '初版', filesHash: 'h1' });
    expect(r1.created).toBe(true);
    expect(r1.revision.revision).toBe(1);
    expect(r1.revision.parentRevision).toBeNull();

    const r2 = commitGameRevision({ projectId: project.id, expectedRevision: 1, summary: '改手感', filesHash: 'h2' });
    expect(r2.revision.revision).toBe(2);
    expect(r2.revision.parentRevision).toBe(1);

    expect(getGameProject(project.id)?.currentRevision).toBe(2);
    expect(listGameRevisions(project.id).map((r) => r.revision)).toEqual([2, 1]);

    // 历史版本不可变：重复提交同一 revision 被主键拦截
    expect(() => db.prepare(
      'INSERT INTO game_project_revision (project_id, revision, files_hash, created_at) VALUES (?, ?, ?, ?)',
    ).run(project.id, 1, 'h-dup', Date.now())).toThrowError();

    deleteGameProject(project.id);
  });

  it('同一 request_id 重试幂等：不产生重复版本', () => {
    const project = createGameProject({ title: '请求幂等', runtime: 'canvas2d', userId: USER });
    const first = commitGameRevision({
      projectId: project.id, expectedRevision: 0, summary: '改一次', filesHash: 'h1', requestId: 'req-1',
    });
    expect(first.created).toBe(true);

    const retry = commitGameRevision({
      projectId: project.id, expectedRevision: 0, summary: '网络重试', filesHash: 'h2', requestId: 'req-1',
    });
    expect(retry.created).toBe(false);
    expect(retry.revision.revision).toBe(1);
    expect(retry.revision.filesHash).toBe('h1'); // 保留首次内容
    expect(getGameProject(project.id)?.currentRevision).toBe(1);
    expect(listGameRevisions(project.id)).toHaveLength(1);

    deleteGameProject(project.id);
  });
});

describe('game-project-store：证据链', () => {
  it('证据写入/查询/状态更新；源码推进后旧证据过期', () => {
    const project = createGameProject({ title: '证据测试', runtime: 'canvas2d', userId: USER });
    const evidence = insertGameEvidence({
      projectId: project.id,
      revision: 1,
      kind: 'validate',
      status: 'passed',
      inputHash: 'hash-a',
      artifacts: ['evidence/validate/a.json'],
      diagnostics: [{ code: 'W001', message: '警告', file: 'src/main.js', line: 12 }],
    });
    expect(evidence.id).toMatch(/^ge_/);
    expect(evidence.diagnostics[0]).toMatchObject({ code: 'W001', line: 12 });

    expect(listGameEvidence(project.id, { kind: 'validate' })).toHaveLength(1);
    expect(listGameEvidence(project.id, { kind: 'playtest' })).toHaveLength(0);

    insertGameEvidence({ projectId: project.id, revision: 1, kind: 'validate', status: 'failed', diagnostics: [] });
    expect(listGameEvidence(project.id, { kind: 'validate' })).toHaveLength(2);

    // 证据绑定产生它的版本：revision 1 的证据在工程推进到 revision 2 后过期
    commitGameRevision({ projectId: project.id, expectedRevision: 0, summary: 'v1', filesHash: 'h1' });
    commitGameRevision({ projectId: project.id, expectedRevision: 1, summary: 'v2', filesHash: 'h2' });
    const current = getGameProject(project.id)!.currentRevision;
    expect(current).toBe(2);
    expect(isGameEvidenceStale(evidence, current)).toBe(true);
    expect(listGameEvidence(project.id).every((e) => e.revision < current)).toBe(true);

    // 级联删除：工程删除后证据消失
    deleteGameProject(project.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM game_evidence WHERE project_id = ?').get(evidence.projectId)).toMatchObject({ n: 0 });
  });
});

describe('game-project-store：素材许可审计', () => {
  it('无 provenance 的资产被审计拦下；登记后通过；删除生效', () => {
    const project = createGameProject({ title: '素材审计', runtime: 'canvas2d', userId: USER });
    registerGameAsset({ projectId: project.id, path: 'assets/no-license.png', kind: 'image', size: 100 });
    registerGameAsset({
      projectId: project.id,
      path: 'assets/ok.png',
      kind: 'image',
      size: 200,
      provenance: { source: 'opengame@ef39c56:templates/games/x', license: 'Apache-2.0', author: 'nexu-io' },
    });

    expect(listGameAssets(project.id)).toHaveLength(2);
    const missing = listGameAssetsMissingProvenance(project.id);
    expect(missing.map((a) => a.path)).toEqual(['assets/no-license.png']);

    // upsert 同路径补上许可 → 审计通过
    registerGameAsset({
      projectId: project.id,
      path: 'assets/no-license.png',
      provenance: { source: 'original', license: 'CC0', author: '言智' },
    });
    expect(listGameAssetsMissingProvenance(project.id)).toHaveLength(0);

    expect(deleteGameAsset(project.id, 'assets/ok.png')).toBe(true);
    expect(listGameAssets(project.id)).toHaveLength(1);

    // 路径穿越拒绝
    expect(() => registerGameAsset({ projectId: project.id, path: '../escape.png' })).toThrowError(GameStoreError);

    deleteGameProject(project.id);
  });
});

describe('game-project-store：模板许可门槛', () => {
  it('provenance 三要素缺失拒绝注册（Task 0.2 验收）', () => {
    expect(validateGameTemplateProvenance({ source: 's', license: '', author: 'a' })).toMatchObject({ ok: false });
    expect(validateGameTemplateProvenance(null)).toMatchObject({ ok: false, reason: '缺少 provenance' });

    try {
      registerGameTemplate({
        title: '无许可模板',
        runtime: 'canvas2d',
        provenance: { source: 'opengame', license: '', author: '' },
      });
      expect.unreachable('应该抛出 FORBIDDEN_PROVENANCE');
    } catch (e) {
      expect((e as GameStoreError).code).toBe('FORBIDDEN_PROVENANCE');
    }
  });

  it('完整 provenance 注册成功，同 id upsert 收敛（重复启动不重复）', () => {
    const first = registerGameTemplate({
      id: 'gt_test_lantern',
      title: '灯笼跳跃',
      runtime: 'canvas2d',
      orientation: 'portrait',
      provenance: { source: 'opengame@ef39c56:templates/games/lantern-hop', license: 'Apache-2.0', author: 'nexu-io', modifications: '言智适配' },
    });
    expect(first.id).toBe('gt_test_lantern');
    expect(first.provenance.license).toBe('Apache-2.0');

    const again = registerGameTemplate({
      id: 'gt_test_lantern',
      title: '灯笼跳跃 v2',
      runtime: 'canvas2d',
      provenance: { source: 'opengame@ef39c56:templates/games/lantern-hop', license: 'Apache-2.0', author: 'nexu-io' },
    });
    expect(again.title).toBe('灯笼跳跃 v2');
    expect(db.prepare('SELECT COUNT(*) AS n FROM game_template WHERE id = ?').get('gt_test_lantern')).toMatchObject({ n: 1 });

    db.prepare('DELETE FROM game_template WHERE id = ?').run('gt_test_lantern');
  });
});

describe('game-project-store：构建与发布', () => {
  it('发布必须绑定同工程、同 revision 的构建；级联删除', () => {
    const project = createGameProject({ title: '发布测试', runtime: 'canvas2d', userId: USER });
    commitGameRevision({ projectId: project.id, expectedRevision: 0, summary: '', filesHash: 'h1' });
    const build = insertGameBuild({ projectId: project.id, revision: 1, status: 'passed', artifacts: ['build/game.zip'], manifestHash: 'mh1' });
    const pub = insertGamePublication({ projectId: project.id, revision: 1, buildId: build.id, target: 'local', status: 'published' });
    expect(listGamePublications(project.id)).toHaveLength(1);

    // 其它工程的构建不能发布到这个工程
    const other = createGameProject({ title: '别的工程', runtime: 'canvas2d', userId: USER });
    try {
      insertGamePublication({ projectId: other.id, revision: 0, buildId: build.id, target: 'local' });
      expect.unreachable('应该抛出 INVALID_INPUT');
    } catch (e) {
      expect((e as GameStoreError).code).toBe('INVALID_INPUT');
    }

    deleteGameProject(project.id);
    expect(getGameBuild(build.id)).toBeNull();
    deleteGameProject(other.id);
  });
});

describe('game-project-store：gameRef 稳定绑定', () => {
  it('创建时带 gameRef 可按 ref 查回，未绑定为 null', () => {
    const p = createGameProject({ title: '排序调度台', runtime: 'canvas2d', gameRef: 'game.sorting-dispatch.v1', userId: USER });
    try {
      expect(p.gameRef).toBe('game.sorting-dispatch.v1');
      const byRef = findGameProjectByRef('game.sorting-dispatch.v1');
      expect(byRef?.id).toBe(p.id);
      expect(findGameProjectByRef('game.unknown.v9')).toBeNull();
      expect(findGameProjectByRef('')).toBeNull();
      const plain = createGameProject({ title: '无绑定工程', runtime: 'canvas2d', userId: USER });
      try {
        expect(plain.gameRef).toBeNull();
      } finally {
        deleteGameProject(plain.id);
      }
    } finally {
      deleteGameProject(p.id);
    }
  });

  it('重复绑定同一 gameRef 被拒绝（创建与更新两条路径）', () => {
    const a = createGameProject({ title: 'A', runtime: 'canvas2d', gameRef: 'game.dup.v1', userId: USER });
    const b = createGameProject({ title: 'B', runtime: 'canvas2d', userId: USER });
    try {
      expect(() => createGameProject({ title: 'C', runtime: 'canvas2d', gameRef: 'game.dup.v1', userId: USER }))
        .toThrowError(expect.objectContaining({ code: 'DUPLICATE_GAME_REF' }));
      expect(() => updateGameProject(b.id, { gameRef: 'game.dup.v1' }))
        .toThrowError(expect.objectContaining({ code: 'DUPLICATE_GAME_REF' }));
      // 自己重新绑定自己不报错
      updateGameProject(a.id, { gameRef: 'game.dup.v1' });
    } finally {
      deleteGameProject(a.id);
      deleteGameProject(b.id);
    }
  });

  it('gameRef 格式非法拒绝；传空解绑', () => {
    const p = createGameProject({ title: '格式', runtime: 'canvas2d', gameRef: 'game.valid.v1', userId: USER });
    try {
      expect(() => updateGameProject(p.id, { gameRef: 'BAD REF!' }))
        .toThrowError(expect.objectContaining({ code: 'INVALID_INPUT' }));
      expect(() => createGameProject({ title: 'x', runtime: 'canvas2d', gameRef: 'UPPER.v1', userId: USER }))
        .toThrowError(expect.objectContaining({ code: 'INVALID_INPUT' }));
      updateGameProject(p.id, { gameRef: null });
      expect(getGameProject(p.id)?.gameRef).toBeNull();
      expect(findGameProjectByRef('game.valid.v1')).toBeNull();
    } finally {
      deleteGameProject(p.id);
    }
  });

  it('删除工程后 gameRef 可被新工程重新绑定', () => {
    const a = createGameProject({ title: '旧', runtime: 'canvas2d', gameRef: 'game.recycle.v1', userId: USER });
    deleteGameProject(a.id);
    const b = createGameProject({ title: '新', runtime: 'canvas2d', gameRef: 'game.recycle.v1', userId: USER });
    expect(findGameProjectByRef('game.recycle.v1')?.id).toBe(b.id);
    deleteGameProject(b.id);
  });
});
