/**
 * P1/P2 验收：Skill 作用域与幂等、非破坏式图片派生、图片处理工具接线。
 *
 * 局部修复用例会真实运行本机 Python + OpenCV；没有 Python/OpenCV 的环境仅跳过该条，
 * 参数校验、Skill 与幂等测试不依赖外部运行时。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setPlatformAdapter } from '@yan-zhi/core';
import {
  createSeedDramaProjects,
  type DramaProject,
  type DramaReferenceRole,
} from '@yan-zhi/shared';
import { nodeAdapter } from '../src/node-adapter';

const dataDir = mkdtempSync(join(tmpdir(), 'yz-drama-p1-p2-'));
process.env.DATA_DIR = dataDir;

const seed = createSeedDramaProjects()[0];
const PROJECT_ID = seed.id;
const SHOT_ID = seed.episodes[0].shots[0].id;
const NOW = Date.now();
const SKILL_MAIN = 'p1skill-film-ad';
const SKILL_ALT = 'p1skill-film-alt';
const SKILL_PROJECT = 'p1skill-film-project';
const SKILL_DISABLED = 'p1skill-film-disabled';

const contract = {
  modelKey: 'dynamic-model-x',
  maxDurationSec: 30,
  maxReferences: 4,
  supportedReferenceRoles: ['first-frame', 'character-identity', 'scene'] as DramaReferenceRole[],
  supportsFirstFrame: true,
  nativeAudio: true,
};

let dbMod: typeof import('../src/db.js');
let store: typeof import('../src/services/drama-store.js');
let executor: typeof import('../src/mcp/api-tool-executor.js');
let skillService: typeof import('../src/services/drama-skills.js');
let imageService: typeof import('../src/services/drama-image-process.js');
let gateway: typeof import('../src/services/drama-external-render.js');
let dramaMediaRoute: typeof import('../src/routes/drama-media.js');

const sourceFile = join(dataDir, 'p1-source.png');
let pythonReady = false;

function parse(result: { content?: unknown }): any {
  const content = result.content as Array<{ type: string; text?: string }> | undefined;
  const text = content?.map((item) => item.text || '').join('\n') || '';
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function seedProject(userId: string, mutate?: (project: DramaProject) => void): DramaProject {
  const project = createSeedDramaProjects()[0];
  project.proposals[0].recipe.engineRecipe = {
    engine: 'libtv',
    modelKey: 'recipe-model',
    pricing: { currency: 'CNY', perSecond: 0.6, source: 'provider-live' },
  };
  project.selectedProposalId = project.proposals[0].id;
  mutate?.(project);
  store.saveDramaProjects(userId, [project]);
  return project;
}

function shotOf(userId: string) {
  return store.getDramaProject(userId, PROJECT_ID)!
    .episodes.flatMap((episode) => episode.shots)
    .find((shot) => shot.id === SHOT_ID)!;
}

beforeAll(async () => {
  setPlatformAdapter(nodeAdapter);
  if (!process.env.YZ_PYTHON) process.env.YZ_PYTHON = 'python';
  dbMod = await import('../src/db.js');
  store = await import('../src/services/drama-store.js');
  executor = await import('../src/mcp/api-tool-executor.js');
  skillService = await import('../src/services/drama-skills.js');
  imageService = await import('../src/services/drama-image-process.js');
  gateway = await import('../src/services/drama-external-render.js');
  dramaMediaRoute = await import('../src/routes/drama-media.js');

  dbMod.db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('u-p1-skills', 'p1-skills', '!test', NOW);
  const insertSkill = dbMod.db.prepare(`INSERT OR REPLACE INTO skill
    (id, user_id, name, description, body, category, enabled, is_public, created_at)
    VALUES (?, 'u-p1-skills', ?, ?, '正文', '影视创作', ?, 0, ?)`);
  insertSkill.run(SKILL_MAIN, '产品广告三镜法', '先给产品特写，再给使用场景，最后给出明确购买理由。', 1, NOW);
  insertSkill.run(SKILL_ALT, '门店短片法', '用暖色晨光和真实店员动作建立可信度。', 1, NOW);
  insertSkill.run(SKILL_PROJECT, '品牌统一法', '所有镜头保持同一产品主色与字体规范。', 1, NOW);
  insertSkill.run(SKILL_DISABLED, '已停用 Skill', '不应进入后续生产提示词。', 0, NOW);

  const py = spawnSync(
    process.env.YZ_CLIP_PYTHON || 'python',
    [
      '-c',
      [
        'import sys, cv2, numpy as np',
        'img = np.zeros((96, 96, 3), dtype=np.uint8)',
        'img[:, :] = (40, 120, 200)',
        'cv2.rectangle(img, (34, 34), (64, 64), (240, 240, 240), -1)',
        'sys.exit(0 if cv2.imwrite(sys.argv[1], img) else 1)',
      ].join('; '),
      sourceFile,
    ],
    { encoding: 'utf8' },
  );
  pythonReady = py.status === 0 && existsSync(sourceFile);
  // 不依赖本机 Python/cv2：给只做参数校验的用例准备一个合法 PNG fixture
  if (!existsSync(sourceFile)) {
    writeFileSync(sourceFile, Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ));
  }
});

afterAll(() => {
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // Windows keeps handles briefly after the worker finishes.
  }
});

describe('P1 · Skill 作用域与提示词约束', () => {
  it('resolves only enabled skills and appends bounded production constraints', () => {
    const briefs = skillService.resolveDramaSkillBriefs([
      SKILL_MAIN,
      SKILL_MAIN,
      SKILL_DISABLED,
      'missing-skill',
    ]);
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toMatchObject({
      id: SKILL_MAIN,
      name: '产品广告三镜法',
    });

    const applied = skillService.applyDramaSkillContext('原始镜头提示词', [SKILL_MAIN, SKILL_ALT]);
    expect(applied.skills).toHaveLength(2);
    expect(applied.prompt).toContain('原始镜头提示词');
    expect(applied.prompt).toContain('制作方法约束：产品广告三镜法');
    expect(applied.prompt).toContain('门店短片法');

    expect(skillService.applyDramaSkillContext('无 Skill 提示词', []))
      .toEqual({ prompt: '无 Skill 提示词', skills: [] });
  });

  it('stores skill ids on the task and keeps idempotency after a once binding is consumed', () => {
    const userId = 'u-p1-once';
    seedProject(userId, (project) => {
      project.episodes[0].shots[0].skillBinding = {
        skillIds: [SKILL_MAIN],
        scope: 'once',
        updatedAt: NOW,
      };
    });

    const first = gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
    });
    expect(first.resumed).toBe(false);
    expect(first.task.skillIds).toEqual([SKILL_MAIN]);
    expect(first.task.skillScope).toBe('once');
    expect(first.request.prompt).toContain('产品广告三镜法');
    expect(shotOf(userId).skillBinding).toBeUndefined();

    // 第二次点击没有镜头绑定可读，但仍应命中刚才那笔未完成任务，而不是重新付费。
    const second = gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
    });
    expect(second.resumed).toBe(true);
    expect(second.task.id).toBe(first.task.id);
    expect(second.request.idempotencyKey).toBe(first.task.idempotencyKey);
    expect(second.request.prompt).toContain('产品广告三镜法');
    expect(shotOf(userId).externalTasks).toHaveLength(1);

    // 显式换 Skill 才进入新的任务与幂等键。
    const changed = gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
      skillIds: [SKILL_ALT],
      skillScope: 'session',
    });
    expect(changed.resumed).toBe(false);
    expect(changed.task.id).not.toBe(first.task.id);
    expect(changed.task.skillIds).toEqual([SKILL_ALT]);
    expect(changed.task.skillScope).toBe('session');
    expect(changed.request.idempotencyKey).not.toBe(first.task.idempotencyKey);
  });

  it('falls back to project-scoped skills when the shot has no once binding', () => {
    const userId = 'u-p1-project';
    seedProject(userId, (project) => {
      project.productionSkills = {
        skillIds: [SKILL_PROJECT],
        scope: 'project',
        updatedAt: NOW,
      };
    });
    const submitted = gateway.submitDramaExternalRender({
      userId,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      contract,
    });
    expect(submitted.task.skillIds).toEqual([SKILL_PROJECT]);
    expect(submitted.task.skillScope).toBe('project');
    expect(submitted.request.prompt).toContain('品牌统一法');
  });
});

describe('P1 · 非破坏式图片处理', () => {
  it('preview path guard allows only PNG files inside the derivation root', () => {
    const root = join(tmpdir(), 'yz-drama-image-root');
    expect(dramaMediaRoute.isSafeDramaImagePreviewPath(join(root, 'user', 'img.png'), root)).toBe(true);
    expect(dramaMediaRoute.isSafeDramaImagePreviewPath(join(root, 'user', 'img.jpg'), root)).toBe(false);
    expect(dramaMediaRoute.isSafeDramaImagePreviewPath(`${root}-evil${sep}img.png`, root)).toBe(false);
    expect(dramaMediaRoute.isSafeDramaImagePreviewPath(resolve(root, '..', 'secret.png'), root)).toBe(false);
    expect(dramaMediaRoute.isSafeDramaImagePreviewPath(root, root)).toBe(false);
  });

  it('exposes models and rejects invalid image_process requests before touching files', async () => {
    const models = await executor.dramaProjectTool({ op: 'image_process_models' }, 'u-p1-image');
    const parsedModels = parse(models);
    expect(parsedModels.ok).toBe(true);
    expect(Array.isArray(parsedModels.models)).toBe(true);
    expect(parsedModels.models.length).toBeGreaterThan(0);
    expect(parsedModels.models[0]).toMatchObject({
      id: expect.any(String),
      label: expect.any(String),
      installed: expect.any(Boolean),
      license: expect.any(String),
    });
    expect(imageService.listDramaImageModels().length).toBe(parsedModels.models.length);

    const badOp = parse(await executor.dramaProjectTool({
      op: 'image_process',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      sourceFile,
      operation: 'watermark-remover',
    }, 'u-p1-image'));
    expect(badOp.raw).toContain('operation 必须是');

    const missingRights = parse(await executor.dramaProjectTool({
      op: 'image_process',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      sourceFile,
      operation: 'erase-region',
      rightsConfirmed: false,
    }, 'u-p1-image'));
    expect(missingRights.raw).toContain('确认你拥有处理该素材的权利');

    await expect(imageService.processDramaImage({
      sourceFile: 'relative/path.png',
      operation: 'erase-region',
      rightsConfirmed: true,
    })).rejects.toThrow(/绝对路径/);
    await expect(imageService.processDramaImage({
      sourceFile: join(dataDir, 'missing.png'),
      operation: 'remove-background',
    })).rejects.toThrow(/不存在/);
  });

  it('erase-region produces a non-destructive PNG derivation and records lineage', async (ctx) => {
    if (!pythonReady) {
      ctx.skip();
      return;
    }
    const userId = 'u-p1-image-run';
    seedProject(userId);
    const beforeHash = createHash('sha256').update(readFileSync(sourceFile)).digest('hex');

    const result = parse(await executor.dramaProjectTool({
      op: 'image_process',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      sourceFile,
      operation: 'erase-region',
      region: { x: 0.25, y: 0.25, width: 0.35, height: 0.35 },
      rightsConfirmed: true,
      referenceRole: 'scene',
    }, userId));
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.derivation.operation).toBe('erase-region');
    expect(result.derivation.provider).toBe('local-model');
    expect(result.derivation.rightsConfirmedAt).toBeGreaterThan(0);
    const roles = result.derivation.derivedFiles.map((item: { role: string }) => item.role);
    expect(roles).toEqual(['cleaned', 'mask']);
    for (const item of result.derivation.derivedFiles as Array<{ file: string }>) {
      expect(existsSync(item.file)).toBe(true);
      expect(item.file).not.toBe(sourceFile);
    }
    expect(result.reference).toMatchObject({
      id: `ref-${result.derivation.id}`,
      role: 'scene',
      source: 'generated',
      file: result.derivation.derivedFiles[0].file,
    });

    // 原图字节不变，派生记录与镜头参考已写回项目。
    const afterHash = createHash('sha256').update(readFileSync(sourceFile)).digest('hex');
    expect(afterHash).toBe(beforeHash);
    const saved = store.getDramaProject(userId, PROJECT_ID)!;
    expect(saved.imageDerivations).toHaveLength(1);
    expect(saved.imageDerivations?.[0].id).toBe(result.derivation.id);
    const shot = saved.episodes.flatMap((episode) => episode.shots).find((item) => item.id === SHOT_ID)!;
    expect(shot.references?.some((item) => item.id === result.reference.id)).toBe(true);
  });

  it('ai-region-edit 把圈选区域交给生图模型重绘，再按蒙版贴回原图', async (ctx) => {
    if (!pythonReady) {
      ctx.skip();
      return;
    }
    const userId = 'u-p1-ai-region';
    seedProject(userId);
    const beforeHash = createHash('sha256').update(readFileSync(sourceFile)).digest('hex');
    let captured: Record<string, unknown> = {};
    const patchFile = join(dataDir, 'ai-region-patch.png');
    const result = await imageService.processDramaRegionEdit({
      userId,
      shotId: SHOT_ID,
      sourceFile,
      prompt: '把中间白色方块改成红色',
      region: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
      model: 'test-image-edit',
      rightsConfirmed: true,
      feather: 4,
    }, async (args) => {
      captured = args;
      const dataUrl = String((args.images as string[])?.[0] || '');
      writeFileSync(patchFile, Buffer.from(dataUrl.split(',')[1] || '', 'base64'));
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: true,
            type: 'image',
            file: patchFile,
            model: 'test-image-edit',
          }),
        }],
        isError: false,
      };
    });

    expect(captured).toMatchObject({ model: 'test-image-edit' });
    expect(String(captured.prompt || '')).toContain('把中间白色方块改成红色');
    expect(String(captured.prompt || '')).toContain('只修改这张局部参考图');
    expect(Array.isArray(captured.images)).toBe(true);
    expect(String((captured.images as string[])[0])).toMatch(/^data:image\/png;base64,/);
    expect(result.operation).toBe('ai-region-edit');
    expect(result.provider).toBe('ai-model');
    expect(result.modelKey).toBe('test-image-edit');
    expect(result.rightsConfirmedAt).toBeGreaterThan(0);
    const roles = result.derivedFiles.map((item) => item.role);
    expect(roles).toEqual(['edited', 'mask']);
    for (const item of result.derivedFiles) {
      expect(existsSync(item.file)).toBe(true);
      expect(item.file).not.toBe(sourceFile);
    }
    const afterHash = createHash('sha256').update(readFileSync(sourceFile)).digest('hex');
    expect(afterHash).toBe(beforeHash);
  });

  it('ai-region-edit 缺授权或 prompt 时在调用生图模型前拒绝', async () => {
    const badOp = parse(await executor.dramaProjectTool({
      op: 'image_process',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      sourceFile,
      operation: 'ai-region-edit',
      prompt: '把头发换成锡纸烫',
      rightsConfirmed: false,
    }, 'u-p1-ai-region-guard'));
    expect(badOp.raw).toContain('确认你拥有处理该素材的权利');
    const noPrompt = parse(await executor.dramaProjectTool({
      op: 'image_process',
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      sourceFile,
      operation: 'ai-region-edit',
      prompt: '   ',
      rightsConfirmed: true,
    }, 'u-p1-ai-region-guard'));
    expect(noPrompt.raw).toContain('prompt');
  });
});
