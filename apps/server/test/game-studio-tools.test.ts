// 游戏制作人工具面测试（plan.md Task 5.1 验收）
// 验证：工具全部注册、读写走真实服务、乐观锁冲突以 isError 返回结构化错误、
//       validate 产出证据、Remix 与删除链路完整。
// playtest/simulate/cover/trailer 的编排逻辑已在 game-qa-service.test.ts 用 mock launcher 覆盖，
// 此处不重复（工具层只验证注册与参数透传契约）。
import { describe, expect, it, beforeEach } from 'vitest';
import { registerGameProjectTools } from '../src/plugins/game-studio/tools.js';
import { gameDesignerAgentDefs } from '../src/plugins/game-studio/seed.js';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { deleteGameProject, getGameProject, listGameEvidence } from '../src/services/game-project-store.js';
import type { BuiltInTool } from '@yan-zhi/core';

const registered = new Map<string, BuiltInTool>();

beforeEach(() => {
  registered.clear();
  registerGameProjectTools({
    registerTool: (def: BuiltInTool) => {
      registered.set(def.name, def);
      return { dispose: () => registered.delete(def.name) };
    },
  } as never);
});

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ isError?: boolean; payload: any }> {
  const def = registered.get(name);
  expect(def, `工具 ${name} 应已注册`).toBeTruthy();
  const result = await def!.execute(args);
  const payload = JSON.parse(result.content[0].text);
  return { isError: result.isError, payload };
}

const TEMPLATE_FILES = [
  { path: 'index.html', content: '<!DOCTYPE html><html><body><canvas id="game"></canvas><script src="./main.js"></script></body></html>' },
  { path: 'main.js', content: 'console.log("tpl");' },
];

describe('game 工具面（Task 5.1）', () => {
  it('游戏制作人声明完整的模式子团队，子专家只作为 sub 被调度', () => {
    const defs = new Map(gameDesignerAgentDefs.map((item) => [String(item.id), item]));
    const primary = defs.get('a_builtin_game_designer');
    expect(primary).toBeTruthy();
    const declared = JSON.parse(String(primary!.sub_agent_ids || '[]')) as string[];
    expect(declared).toEqual(expect.arrayContaining([
      'a_builtin_game_design_expert',
      'a_builtin_game_engineer',
      'a_builtin_game_art_ui',
      'a_builtin_game_qa',
      'a_builtin_game_release',
    ]));
    for (const id of declared.filter((item) => item.startsWith('a_builtin_game_'))) {
      expect(defs.get(id)?.agent_kind).toBe('sub');
    }
  });

  it('31 个工具全部注册', () => {
    const expected = [
      'game_project_list', 'game_project_get', 'game_project_read_file',
      'game_project_create', 'game_project_import', 'game_project_write_files',
      'game_template_list', 'game_template_remix',
      'game_project_validate', 'game_project_ground_truth', 'game_project_verify', 'game_project_arena', 'game_project_playtest', 'game_project_simulate',
      'game_project_capture_cover', 'game_project_record_trailer', 'game_project_export', 'game_steam_build_check', 'game_project_build', 'external_engines_detect', 'game_project_delete',
      'game_asset_register', 'game_asset_audit',
      'game_toolchain_detect', 'game_target_list', 'game_target_configure',
      'game_target_upload', 'game_platform_connection_list', 'game_platform_resource_sync', 'game_target_auto_configure',
      'game_ad_mock_test',
    ];
    for (const name of expected) {
      expect(registered.has(name), `缺少工具 ${name}`).toBe(true);
    }
    expect(registered.size).toBe(expected.length); // 31 个工具
  });

  it('创建 → 读取 → 写版本 → 冲突 → 修复 → 删除 全链路', async () => {
    const created = await call('game_project_create', { title: '工具链测试', orientation: 'portrait', requestId: 'tool-req-1' });
    expect(created.isError).toBeFalsy();
    const projectId = created.payload.project.id;
    const rev0 = created.payload.project.currentRevision;
    expect(created.payload.project.orientation).toBe('portrait');

    // 读文件
    const file = await call('game_project_read_file', { projectId, path: 'src/main.js' });
    expect(file.payload.content).toContain('requestAnimationFrame');

    // 乐观锁：错误 revision → isError + 结构化错误
    const conflict = await call('game_project_write_files', {
      projectId,
      expectedRevision: rev0 + 5,
      files: [{ path: 'src/main.js', content: 'console.log(2);' }],
    });
    expect(conflict.isError).toBe(true);
    expect(conflict.payload.error.code).toBe('VERSION_CONFLICT');
    expect(conflict.payload.error.details).toMatchObject({ expected: rev0 + 5, actual: rev0 });

    // 正确 revision → 版本提交；requestId 幂等重试返回已有版本
    const write = await call('game_project_write_files', {
      projectId,
      expectedRevision: rev0,
      summary: '改玩法',
      requestId: 'tool-write-1',
      files: [{ path: 'src/main.js', content: 'console.log(2);' }],
    });
    expect(write.isError).toBeFalsy();
    expect(write.payload.created).toBe(true);
    expect(write.payload.reminder).toContain('不等于游戏可玩');

    const retry = await call('game_project_write_files', {
      projectId,
      expectedRevision: rev0,
      summary: '重试',
      requestId: 'tool-write-1',
      files: [{ path: 'src/main.js', content: 'console.log(3);' }],
    });
    expect(retry.payload.created).toBe(false);
    expect(retry.payload.revision.revision).toBe(write.payload.revision.revision);

    // validate 工具产出证据
    const validated = await call('game_project_validate', { projectId });
    expect(validated.isError).toBeFalsy();
    expect(validated.payload.ok).toBe(true);
    expect(listGameEvidence(projectId, { kind: 'validate' })).toHaveLength(1);

    const groundTruth = await call('game_project_ground_truth', { projectId, seed: 42 });
    expect(groundTruth.isError).toBeFalsy();
    expect(groundTruth.payload.kind).toBe('groundTruth');
    expect(groundTruth.payload.status).toBe('failed');
    expect(groundTruth.payload.diagnostics[0].code).toBe('GROUND_TRUTH_KNOWLEDGE_MISSING');
    expect(listGameEvidence(projectId, { kind: 'groundTruth' })).toHaveLength(1);

    // 删除
    const removed = await call('game_project_delete', { projectId });
    expect(removed.payload.removed).toBe(true);
    expect(getGameProject(projectId)).toBeNull();
  });

  it('模板安装 → game_template_list → remix 工具（provenance 随工程）', async () => {
    const tpl = installGameTemplate({
      title: '工具面模板',
      runtime: 'canvas2d',
      orientation: 'portrait',
      provenance: { source: 'opengame@ef39c566:templates/games/test', license: 'Apache-2.0', author: 'nexu-io' },
      files: TEMPLATE_FILES,
    });

    const list = await call('game_template_list');
    expect(list.payload.templates.some((t: { id: string }) => t.id === tpl.id)).toBe(true);

    const remixed = await call('game_template_remix', { templateId: tpl.id, title: '工具 Remix' });
    expect(remixed.isError).toBeFalsy();
    expect(remixed.payload.project.templateId).toBe(tpl.id);
    expect(remixed.payload.project.provenance.license).toBe('Apache-2.0');
    expect(remixed.payload.project.currentRevision).toBe(1);

    await call('game_project_delete', { projectId: remixed.payload.project.id });
  });

  it('不存在工程返回 NOT_FOUND 结构化错误', async () => {
    const res = await call('game_project_get', { projectId: 'gp_00000000000000000000000000000000' });
    expect(res.isError).toBe(true);
    expect(res.payload.error.code).toBe('NOT_FOUND');
  });

  it('素材登记/审计：拦空路径与未披露 AI 素材，登记后审计口径一致', async () => {
    const created = await call('game_project_create', { title: '素材台账测试', orientation: 'portrait', requestId: 'asset-req-1' });
    const projectId = created.payload.project.id;
    const rev = created.payload.project.currentRevision;

    // 先落一个真实文件（登记必须对应工程内真实存在的文件）
    const write = await call('game_project_write_files', {
      projectId,
      expectedRevision: rev,
      summary: '加素材',
      requestId: 'asset-write-1',
      files: [{ path: 'assets/player.png', content: 'PNG-STUB' }],
    });
    expect(write.isError).toBeFalsy();

    // 未落盘的路径 → 拒绝，并给出下一步
    const ghost = await call('game_asset_register', {
      projectId,
      assets: [{ path: 'assets/none.png', source: '自制', license: 'CC0', author: 'me' }],
    });
    expect(ghost.payload.ok).toBe(false);
    expect(ghost.payload.rejected[0].reason).toContain('不存在');

    // AI 素材不给披露 → 拒绝（Steam AI 披露纪律不能靠事后自觉）
    const undisclosed = await call('game_asset_register', {
      projectId,
      assets: [{ path: 'assets/player.png', aiGenerated: true }],
    });
    expect(undisclosed.payload.ok).toBe(false);
    expect(undisclosed.payload.rejected[0].reason).toContain('aiDisclosure');

    // 完整登记 → 通过，且审计里不再有缺项
    const ok = await call('game_asset_register', {
      projectId,
      assets: [{
        path: 'assets/player.png', kind: 'image', source: '自制', license: 'CC0', author: 'me',
        aiGenerated: true, aiDisclosure: '用即梦预生成，人工修图；玩家可见',
      }],
    });
    expect(ok.payload.ok).toBe(true);
    expect(ok.payload.registered[0]).toMatchObject({ path: 'assets/player.png', aiGenerated: true });
    expect(ok.payload.remaining.missingAiDisclosure).toEqual([]);

    const audit = await call('game_asset_audit', { projectId });
    expect(audit.payload.db.registered).toBeGreaterThanOrEqual(1);
    expect(audit.payload.db.missingProvenance).not.toContain('assets/player.png');
    expect(audit.payload.csv).toHaveProperty('diagnostics');

    // 只登记路径、不填来源/许可 → 不能被占位值骗过发布审计，必须仍列为缺项
    const bare = await call('game_asset_register', { projectId, assets: [{ path: 'assets/player.png' }] });
    expect(bare.payload.ok).toBe(true);
    expect(bare.payload.remaining.missingProvenance).toContain('assets/player.png');
    const audit2 = await call('game_asset_audit', { projectId });
    expect(audit2.payload.db.missingProvenance).toContain('assets/player.png');

    await call('game_project_delete', { projectId });
  });
});
