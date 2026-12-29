import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  diffModelingProjectDocuments,
  summarizeModelingProjectDocument,
} from '../src/services/modeling-project-diff.js';

const REPO = path.resolve(__dirname, '../../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO, rel), 'utf-8');
}

const ROUTES = read('apps/server/src/routes/modeling-projects.ts');
const STORE = read('apps/server/src/services/modeling-project-store.ts');
const SEED = read('apps/server/src/plugins/modeling-studio/seed.ts');

function handlerBody(source: string, route: string): string {
  const start = source.indexOf(`router.post('/:projectId/${route}'`);
  expect(start, `找不到路由 ${route}`).toBeGreaterThan(-1);
  const next = source.indexOf('\nrouter.', start + 1);
  return source.slice(start, next < 0 ? source.length : next);
}

describe('建模项目服务端契约', () => {
  it('提案路由只创建 proposal，不写 modeling_project revision', () => {
    const body = handlerBody(ROUTES, 'propose');
    expect(body).toContain('createModelingProjectProposal');
    expect(body).not.toContain('commitModelingProjectRevision');
    expect(body).not.toContain('createModelingProjectRevision');
    expect(body).not.toContain('INSERT INTO modeling_project');
    expect(body).toContain('diffModelingProjectDocuments');
  });

  it('accept 必须 confirmed=true，且存储层在事务里校验基准 revision', () => {
    const body = handlerBody(ROUTES, 'accept');
    expect(body).toContain('body.confirmed !== true');
    expect(body).toContain('需要用户明确确认');
    expect(body).toContain('acceptModelingProjectProposal');
    expect(body).toContain('pending.projectId !== projectId');
    expect(STORE).toContain('CREATE TABLE IF NOT EXISTS modeling_project_proposal');
    expect(STORE).toContain('db.transaction');
    expect(STORE).toContain('基准 revision 已变');
    expect(STORE).toContain('不能重复接受');
  });

  it('手动 revision 保存要求 expectedRevision，且不复用 AI proposal 路径', () => {
    const body = handlerBody(ROUTES, 'revisions');
    expect(body).toContain('expectedRevision');
    expect(body).toContain('commitModelingProjectRevision');
    expect(body).not.toContain('createModelingProjectProposal');
    expect(STORE).toContain('AI 变更不得调用本函数');
  });

  it('场景提示词写明 propose/confirmed accept、约束诊断和工程图派生', () => {
    expect(SEED).toContain('/api/modeling/projects/:projectId/propose');
    expect(SEED).toContain('confirmed=true');
    expect(SEED).toContain('欠约束、完全约束、过约束和冲突');
    expect(SEED).toContain('工程图必须从三维模型边线投影派生');
  });
});

describe('建模项目差异摘要（纯函数）', () => {
  const before = {
    name: '底座',
    format: 'yanzhi.modeling.project',
    version: 2,
    configurations: [{ id: 'default' }],
    sketches: [],
    parts: [{
      id: 'part_main',
      cad: {
        features: [
          { id: 'f1', kind: 'extrude', depthMm: 8 },
          { id: 'f2', kind: 'fillet', radiusMm: 2 },
        ],
      },
    }],
    assemblies: [],
    drawings: [],
    freeModel: null,
  };

  it('汇总结构数量并检测不同章节变化', () => {
    const summary = summarizeModelingProjectDocument(before);
    expect(summary.partCount).toBe(1);
    expect(summary.featureCount).toBe(2);
    expect(summary.bytes).toBeGreaterThan(100);
  });

  it('列出新增、移除、修改特征及变化摘要', () => {
    const after = JSON.parse(JSON.stringify(before));
    after.parts[0].cad.features[0].depthMm = 12;
    after.parts[0].cad.features.pop();
    after.parts[0].cad.features.push({ id: 'f3', kind: 'loft' });
    const diff = diffModelingProjectDocuments(before, after);
    expect(diff.hasChanges).toBe(true);
    expect(diff.changedSections).toContain('parts');
    expect(diff.featureIdsAdded).toContain('f3');
    expect(diff.featureIdsRemoved).toContain('f2');
    expect(diff.featureIdsModified).toContain('f1');
    expect(diff.summary.join('\n')).toContain('新增特征 f3');
  });
});
