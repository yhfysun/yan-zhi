import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../src/db.js';
import { compileVisualPlan } from '../src/services/visual-prompt-compiler.js';
import { getVisualTemplate } from '../src/services/visual-template-catalog.js';
import {
  __resetVisualProjectSchemaForTest, createVisualProject, deleteVisualProject,
  getVisualAsset, getVisualPlan, getVisualPlanCalls, getVisualPlanStatus,
  getVisualProject, listVisualAssets, listVisualProjects, saveVisualPlan,
  saveVisualPlanCalls, updateVisualProject,
} from '../src/services/visual-project-store.js';
import { deriveVisualAsset, recordVisualAsset, rejectVisualAsset, selectVisualAsset } from '../src/services/visual-assets.js';

const USER = 'u_visual_project_test';
let tmpDir = '';

function cleanup() {
  __resetVisualProjectSchemaForTest();
  db.prepare('DELETE FROM conversation_file WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM visual_asset WHERE project_id IN (SELECT id FROM visual_project WHERE user_id = ?)').run(USER);
  db.prepare('DELETE FROM visual_plan WHERE project_id IN (SELECT id FROM visual_project WHERE user_id = ?)').run(USER);
  db.prepare('DELETE FROM visual_project WHERE user_id = ?').run(USER);
  db.prepare('DELETE FROM conversation WHERE user_id = ?').run(USER);
}

describe('视觉项目存储与资产血缘', () => {
  beforeAll(async () => {
    __resetVisualProjectSchemaForTest();
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(USER, USER, 'x', Date.now());
    cleanup();
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'yz-visual-test-'));
  });

  afterAll(async () => {
    cleanup();
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('项目绑定稳定主会话，切换/恢复后项目与方案不丢', () => {
    const project = createVisualProject({
      userId: USER,
      name: '咖啡详情页',
      brief: { productName: '速溶咖啡', sellingPoints: ['3 秒冷溶'] },
    });
    expect(project.projectConversationId).toBeTruthy();
    const conv = db.prepare('SELECT id, mode FROM conversation WHERE id = ?').get(project.projectConversationId) as any;
    expect(conv?.mode).toBe('director');
    expect(listVisualProjects(USER).some((p) => p.id === project.id)).toBe(true);

    const template = getVisualTemplate('tpl_visual_detail')!;
    const compiled = compileVisualPlan({
      projectId: project.id,
      template,
      modules: template.modules,
      brief: project.brief,
      capabilities: { hasImageModel: true, supportsImageToImage: false },
    });
    saveVisualPlan(project.id, compiled.plan, 'draft');
    saveVisualPlanCalls(compiled.plan.id, compiled.calls);
    expect(getVisualPlanStatus(compiled.plan.id)).toBe('draft');
    expect(getVisualPlanCalls(compiled.plan.id).length).toBe(compiled.calls.length);

    updateVisualProject(project.id, USER, { currentPlanId: compiled.plan.id, selectedAssetIds: ['va_1'] });
    const restored = getVisualProject(project.id, USER)!;
    expect(restored.projectConversationId).toBe(project.projectConversationId);
    expect(restored.currentPlanId).toBe(compiled.plan.id);
    expect(restored.selectedAssetIds).toEqual(['va_1']);
    expect(getVisualPlan(compiled.plan.id, project.id)?.templateVersion).toBe(template.version);
  });

  it('成功资产写入 conversation_file 并回填关联；失败资产不登记为成功', async () => {
    const project = createVisualProject({
      userId: USER,
      name: '血缘测试',
      brief: { productName: '咖啡', sellingPoints: [] },
    });
    const sourceFile = path.join(tmpDir, 'source.png');
    await fsp.writeFile(sourceFile, Buffer.from('fake-png-source'));
    const source = await recordVisualAsset({
      projectId: project.id, userId: USER,
      kind: 'source', role: 'product', operation: 'upload',
      filePath: sourceFile, name: '原图.png',
    });
    expect(source.status).toBe('ready');
    expect(source.conversationFileId).toBeTruthy();
    const cf = db.prepare('SELECT id, path FROM conversation_file WHERE id = ?').get(source.conversationFileId) as any;
    expect(cf?.path).toBe(sourceFile);

    const derivedFile = path.join(tmpDir, 'derived.png');
    await fsp.writeFile(derivedFile, Buffer.from('fake-png-derived'));
    const derived = await deriveVisualAsset(source, {
      userId: USER, kind: 'derived', role: 'module-image',
      operation: 'region-edit', filePath: derivedFile, name: '局部改稿.png',
      params: { region: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } },
    });
    expect(derived.parentAssetIds).toEqual([source.id]);
    expect(derived.status).toBe('ready');
    expect(await fsp.readFile(sourceFile, 'utf8')).toBe('fake-png-source');

    const failed = await recordVisualAsset({
      projectId: project.id, userId: USER,
      kind: 'generated', role: 'module-image', operation: 'text-to-image',
      status: 'failed', error: '生图平台返回 503',
    });
    expect(failed.status).toBe('failed');
    expect(failed.conversationFileId).toBeUndefined();
    expect(listVisualAssets(project.id).some((a) => a.id === failed.id)).toBe(true);

    expect(selectVisualAsset(source.id, project.id)?.status).toBe('selected');
    expect(rejectVisualAsset(failed.id, project.id, '质量不合格')?.rejectionReason).toBe('质量不合格');
    expect(deleteVisualProject(project.id, USER)).toBe(true);
    expect(getVisualProject(project.id, USER)).toBeNull();
  });
});
