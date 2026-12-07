// 静态校验器测试（plan.md Task 6.1 验收）
// 覆盖：健康工程通过、缺资源/外链/语法错误/坏清单逐类拦截（带 file+line+fix）、
//      可重复性（同内容两次结果一致）、结果作为 validate 证据入库并绑定 revision。
import { describe, expect, it } from 'vitest';
import { validateGameProject } from '../src/services/game-validator.js';
import { insertGameEvidence, listGameEvidence } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { createGameProject, deleteGameProject, getGameProject } from '../src/services/game-project-store.js';

function bootstrapProject(title: string, files: Array<{ path: string; content: string | Buffer }>): string {
  const project = createGameProject({ title, runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({ projectId: project.id, expectedRevision: 0, summary: 'test', files });
  return project.id;
}

const HEALTHY_FILES = [
  { path: 'game.json', content: JSON.stringify({ schemaVersion: 1, id: 'x', title: 't', runtime: 'canvas2d', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 }) },
  { path: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><canvas id="game"></canvas><script src="./main.js"></script></body></html>' },
  { path: 'style.css', content: 'body { background: url("./bg.png"); }' },
  { path: 'main.js', content: 'const c = document.getElementById("game");\nconsole.log(c);' },
  { path: 'bg.png', content: Buffer.from([0x89, 0x50]) },
];

describe('game-validator（Task 6.1）', () => {
  it('健康工程：ok=true，无 error 级诊断', () => {
    const projectId = bootstrapProject('健康工程', HEALTHY_FILES);
    const result = validateGameProject(projectId);
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(errors, JSON.stringify(errors)).toHaveLength(0);
    expect(result.ok).toBe(true);
    expect(result.checkedFiles).toBe(5);
    deleteGameProject(projectId);
  });

  it('缺失资源：MISSING_RESOURCE 带 file+line+fix（HTML 与 CSS 两路）', () => {
    const projectId = bootstrapProject('缺资源', [
      ...HEALTHY_FILES.filter((f) => f.path !== 'bg.png'),
      { path: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./style.css"></head><body><img src="./bg.png"><script src="./main.js"></script></body></html>' },
      { path: 'style.css', content: 'body { background: url("./missing.png"); }' },
    ]);
    const result = validateGameProject(projectId);
    const missing = result.diagnostics.filter((d) => d.code === 'MISSING_RESOURCE');
    expect(missing.length).toBe(2); // HTML 的 bg.png + CSS 的 missing.png
    for (const d of missing) {
      expect(d.file).toBeTruthy();
      expect(d.line).toBeGreaterThan(0);
      expect(d.fix).toBeTruthy();
    }
    expect(result.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('外链拦截：HTML src / CSS url / JS 字符串三种形态都报 EXTERNAL_LINK', () => {
    const projectId = bootstrapProject('外链工程', [
      ...HEALTHY_FILES,
      { path: 'index.html', content: '<html><body><img src="https://cdn.example.com/a.png"><script src="./main.js"></script></body></html>' },
      { path: 'style.css', content: 'body { background: url("http://evil.example/x.png"); }' },
      { path: 'tracker.js', content: 'fetch("https://telemetry.example/ping");\nconst url = "https://ads.example/x";\n' },
    ]);
    const result = validateGameProject(projectId);
    const external = result.diagnostics.filter((d) => d.code === 'EXTERNAL_LINK');
    // html 1 + css 1 + tracker.js 两个 http 字面量 = 4
    expect(external.length).toBe(4);
    expect(external.every((d) => d.severity === 'error' && d.file && d.line! > 0));
    expect(result.ok).toBe(false);
    deleteGameProject(projectId);
  });

  it('JS 语法错误：SYNTAX_ERROR 定位行号；data:/blob:/锚点不算外链', () => {
    const projectId = bootstrapProject('语法错误', [
      ...HEALTHY_FILES,
      { path: 'broken.js', content: 'function go( {\n  return 1;\n}\n' },
      { path: 'ok.js', content: 'const a = "data:image/png;base64,AAA";\nlocation.hash = "#top";\n' },
    ]);
    const result = validateGameProject(projectId);
    const syntax = result.diagnostics.find((d) => d.code === 'SYNTAX_ERROR');
    expect(syntax).toBeTruthy();
    // V8 把编译错误定位到出错 token 所在行：'function go( {' 缺右括号，实际报在第 2 行的 '1'
    expect(syntax!.line).toBe(2);
    expect(result.diagnostics.some((d) => d.code === 'EXTERNAL_LINK' && d.file === 'ok.js')).toBe(false);
    deleteGameProject(projectId);
  });

  it('坏清单：非法 JSON / 缺字段 / 入口不存在分别报错', () => {
    const projectId = bootstrapProject('坏清单', [
      { path: 'game.json', content: '{ broken json' },
      { path: 'index.html', content: '<html></html>' },
    ]);
    const result = validateGameProject(projectId);
    expect(result.diagnostics.some((d) => d.code === 'MANIFEST_INVALID_JSON')).toBe(true);
    deleteGameProject(projectId);

    const projectId2 = bootstrapProject('缺字段', [
      { path: 'game.json', content: JSON.stringify({ title: 'x' }) },
      { path: 'index.html', content: '<html></html>' },
    ]);
    const result2 = validateGameProject(projectId2);
    expect(result2.diagnostics.filter((d) => d.code === 'MANIFEST_FIELD_MISSING').length).toBeGreaterThanOrEqual(5);
    deleteGameProject(projectId2);
  });

  it('可重复性：同一份文件两次校验结果完全一致', () => {
    const projectId = bootstrapProject('可重复', HEALTHY_FILES);
    const r1 = validateGameProject(projectId);
    const r2 = validateGameProject(projectId);
    expect(r1.diagnostics).toEqual(r2.diagnostics);
    expect(r1.inputHash).toBe(r2.inputHash);
    expect(r1.ok).toBe(r2.ok);
    deleteGameProject(projectId);
  });

  it('可选知识规则：缺失不报错，存在但 schema 无效时以稳定诊断阻止继续', () => {
    const absent = bootstrapProject('未声明知识规则', HEALTHY_FILES);
    expect(validateGameProject(absent).ok).toBe(true);
    deleteGameProject(absent);

    const invalid = bootstrapProject('坏知识规则', [
      ...HEALTHY_FILES,
      {
        path: 'design/knowledge.json',
        content: JSON.stringify({
          version: 1,
          goal: '',
          rules: [{ id: 'rule-1', kind: 'skill', source: '', boundary: 'simplified' }],
        }),
      },
    ]);
    const result = validateGameProject(invalid);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
      'KNOWLEDGE_GOAL_REQUIRED',
      'RULE_ID_INVALID',
      'RULE_SOURCE_REQUIRED',
      'RULE_BOUNDARY_NOTE_REQUIRED',
      'RULE_MISCONCEPTION_REQUIRED',
    ]));
    deleteGameProject(invalid);
  });

  it('validate 路由结果入库为证据并绑定 revision；源码推进后旧证据过期', async () => {
    const projectId = bootstrapProject('证据绑定', [
      ...HEALTHY_FILES,
      { path: 'index.html', content: '<html><body><img src="./missing.png"></body></html>' },
    ]);
    const before = getGameProject(projectId)!.currentRevision;
    const result = validateGameProject(projectId);
    const evidence = insertGameEvidence({
      projectId, revision: result.revision, kind: 'validate',
      status: result.ok ? 'passed' : 'failed', inputHash: result.inputHash,
      diagnostics: result.diagnostics,
    });
    expect(evidence.status).toBe('failed');
    expect(listGameEvidence(projectId, { kind: 'validate' })).toHaveLength(1);

    // 源码推进（修好 missing.png）→ revision 前进，旧证据按契约过期
    writeProjectRevision({
      projectId, expectedRevision: before, summary: '修复缺图',
      files: [{ path: 'missing.png', content: Buffer.from([0x89, 0x50]) }],
    });
    expect(getGameProject(projectId)!.currentRevision).toBe(before + 1);
    expect(evidence.revision).toBeLessThan(getGameProject(projectId)!.currentRevision);

    const after = validateGameProject(projectId);
    expect(after.ok).toBe(true);
    deleteGameProject(projectId);
  });
});
