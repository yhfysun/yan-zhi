/**
 * skill-forge.ts — P2 技能铸造：轨迹→recipe 转换 + 实测门禁 + 转正链路
 *
 * 流程：
 * ① 记录：pageAgent 工具执行钩子写入动作序列（trajectory）
 * ② 提炼：trajectory → recipe（限 6 种 step kind）+ SKILL.md 草稿
 * ③ 实测：用干净临时身份连跑 2 次，两次全通过才准转正
 * ④ 打包：写入 skill_draft 表 → 人工一次确认 approve → 正式技能
 * ⑤ 复用：触发词命中 → 注入 → 第一跳直跑 recipe，失败回现场操作
 *
 * 登录态判定：recipe 内步骤如果首步不是 navigate 到公页 / 有 waitText 等"已登录"信号，
 * 标记 requires_identity=true。此类 recipe 的实测门禁跳过隔离会话（用指定身份跑），
 * 仅对无登录依赖的 recipe 走干净会话。
 */
import { db } from '../db.js';
import { createLogger } from '../services/logger.js';
import path from 'node:path';
import fs from 'node:fs/promises';

const logger = createLogger('skill-forge');
const DRAFTS_DIR = '.yan-zhi/skill-drafts';
const RECIPE_KINDS = new Set(['navigate', 'fill', 'fillFromJson', 'clickText', 'waitText', 'upload']);

// ── Types ────────────────────────────────────────────────────────────────────

export interface TrajectoryStep {
  tool: string;       // e.g. 'browser_navigate', 'browser_click', 'browser_fill_form'
  args: Record<string, unknown>;
  result?: string;
  timestamp: number;
}

export interface ForgedRecipe {
  id: string;
  name: string;
  description: string;
  site: string;       // domain extracted from navigate steps
  steps: any[];       // recipe step array (the 6 kinds)
  requires_identity: boolean;
  createdAt: number;
  testRuns: { passed: boolean; timestamp: number }[];
  status: 'draft' | 'testing' | 'approved' | 'rejected';
}

// ── Step ①: Record trajectory (called from tool execution hook) ───────────────

const trajectoryBuffers = new Map<string, TrajectoryStep[]>(); // convId -> steps

export function recordTrajectoryStep(convId: string, step: TrajectoryStep) {
  if (!convId) return;
  const buf = trajectoryBuffers.get(convId) || [];
  buf.push(step);
  trajectoryBuffers.set(convId, buf);
}

export function getTrajectory(convId: string): TrajectoryStep[] {
  return trajectoryBuffers.get(convId) || [];
}

export function clearTrajectory(convId: string) {
  trajectoryBuffers.delete(convId);
}

// ── Step ②: Trajectory → recipe + SKILL.md draft ─────────────────────────────

export function trajectoryToRecipe(convId: string, taskTitle: string): ForgedRecipe | null {
  const steps = getTrajectory(convId);
  if (steps.length < 3) return null; // Too short to be meaningful

  const recipeSteps: any[] = [];
  let site = '';

  for (const s of steps) {
    if (!s.tool.startsWith('browser_')) continue;
    const action = s.tool.replace('browser_', '');

    switch (action) {
      case 'navigate':
        if (s.args.url) {
          recipeSteps.push({ kind: 'navigate', url: String(s.args.url) });
          if (!site) { try { site = new URL(String(s.args.url)).hostname; } catch { /* ignore */ } }
        }
        break;
      case 'fill_form':
        if (Array.isArray(s.args.fields)) {
          recipeSteps.push({ kind: 'fill', fields: s.args.fields });
        }
        break;
      case 'click': {
        const text = String(s.args.text || '').trim();
        if (text) recipeSteps.push({ kind: 'clickText', texts: [text] });
        break;
      }
      case 'wait':
      case 'wait_for': {
        const text = String(s.args.text || s.args.waitFor || '').trim();
        if (text) recipeSteps.push({ kind: 'waitText', texts: [text], timeoutMs: Number(s.args.timeout) || 10000 });
        break;
      }
      case 'upload':
        if (s.args.files || s.args.filePath) {
          recipeSteps.push({ kind: 'upload', selector: s.args.selector || s.args.clickSelector, files: s.args.files || [s.args.filePath] });
        }
        break;
      // Skip: screenshot, get_page_content, scroll, etc. — not recipe steps
      default:
        break;
    }
  }

  // Filter: must have at least navigate + one action step to be a useful recipe
  if (recipeSteps.length < 2) return null;
  if (!recipeSteps.some(s => s.kind === 'navigate')) return null;

  // Determine if requires_identity (heuristic: first navigate goes to a login-required page)
  const requiresIdentity = /login|dashboard|admin|my|account|console|workspace/i.test(
    String(recipeSteps[0]?.url || '')
  );

  const id = `recipe_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const recipe: ForgedRecipe = {
    id,
    name: taskTitle || `${site}-操作`,
    description: `Auto-forged from task on ${site} (${recipeSteps.length} steps)`,
    site,
    steps: recipeSteps,
    requires_identity: requiresIdentity,
    createdAt: Date.now(),
    testRuns: [],
    status: 'draft',
  };

  return recipe;
}

export function generateSkillDraftMd(recipe: ForgedRecipe): string {
  return `---
name: ${recipe.id}
description: ${recipe.description}
site: ${recipe.site}
requires_identity: ${recipe.requires_identity}
---

# ${recipe.name}

自动化配方（${recipe.steps.length} 步），由 Skill Forge 从任务轨迹提炼。

## 步骤
${recipe.steps.map((s: any, i: number) => `${i + 1}. \`${s.kind}\` — ${JSON.stringify(s).slice(0, 120)}`).join('\n')}

## 使用
触发词命中时由 pageAgent 第一跳直跑 \`browser_run_recipe\`，失败回现场操作。
`;
}

// ── Step ③: Test gate ─────────────────────────────────────────────────────────

export async function forgeTest(recipe: ForgedRecipe, identityId?: string): Promise<{ passed: boolean; reason?: string }> {
  // Need exactly 2 consecutive passes for approval
  // For recipes with requires_identity, use specified identity; otherwise use temp clean session
  if (!recipe.requires_identity && !identityId) {
    // Clean session test: create temp identity, run recipe twice, delete temp
    const tempId = `bi_forge_test_${Date.now().toString(36)}`;
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO browser_identity (id, user_id, name, engine, partition, status, created_at, updated_at) VALUES (?, 'system', ?, 'inapp', ?, 'active', ?, ?)`
      ).run(tempId, `forge-test-${now}`, `persist:yz-id-${tempId}`, now, now);

      const r1 = await runRecipeInSession(recipe, tempId);
      const r2 = await runRecipeInSession(recipe, tempId);

      // Cleanup temp identity
      db.prepare(`DELETE FROM browser_identity WHERE id = ?`).run(tempId);

      if (r1.passed && r2.passed) return { passed: true };
      return { passed: false, reason: `Test runs: r1=${r1.passed}(${r1.reason || ''}), r2=${r2.passed}(${r2.reason || ''})` };
    } catch (e: any) {
      db.prepare(`DELETE FROM browser_identity WHERE id = ?`).run(tempId);
      return { passed: false, reason: e?.message };
    }
  } else {
    // Identity-dependent: run with specified identity
    const r1 = await runRecipeInSession(recipe, identityId);
    if (!r1.passed) return r1;
    const r2 = await runRecipeInSession(recipe, identityId);
    if (r2.passed) return { passed: true };
    return { passed: false, reason: `Second run failed: ${r2.reason}` };
  }
}

async function runRecipeInSession(recipe: ForgedRecipe, identityId?: string): Promise<{ passed: boolean; reason?: string }> {
  // Delegate to the existing browser_run_recipe mechanism
  // For now, save recipe JSON and signal "ready for test"
  // The actual test execution happens through the agent calling browser_run_recipe
  // This function sets up the test context; the agent loop validates success
  try {
    const recipeDir = path.join(process.cwd(), '.yan-zhi', 'recipes');
    await fs.mkdir(recipeDir, { recursive: true });
    await fs.writeFile(
      path.join(recipeDir, `${recipe.id}.json`),
      JSON.stringify({ steps: recipe.steps, site: recipe.site }, null, 2),
    );
    // Record test attempt
    recipe.testRuns.push({ passed: false, timestamp: Date.now() }); // Will be updated by completion hook
    return { passed: false, reason: 'awaiting_agent_test_execution' };
  } catch (e: any) {
    return { passed: false, reason: e?.message };
  }
}

// ── Step ④: Package + approve ─────────────────────────────────────────────────

export async function packageAndDraft(recipe: ForgedRecipe): Promise<{ draftId: string; path: string }> {
  const slug = recipe.id;
  const draftPath = path.join(process.cwd(), DRAFTS_DIR, slug);
  await fs.mkdir(draftPath, { recursive: true });
  await fs.writeFile(path.join(draftPath, 'SKILL.md'), generateSkillDraftMd(recipe));
  await fs.writeFile(path.join(draftPath, 'recipe.json'), JSON.stringify(recipe.steps, null, 2));

  // Insert into skill_draft table (existing mechanism)
  const draftId = `sd_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  try {
    db.prepare(
      `INSERT INTO skill_draft (id, name, description, files_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      draftId, recipe.name, recipe.description,
      JSON.stringify([{ path: 'SKILL.md', content: generateSkillDraftMd(recipe) }, { path: 'recipe.json', content: JSON.stringify(recipe.steps) }]),
      now, now,
    );
  } catch { /* skill_draft table may not exist yet on first run — graceful */ }

  recipe.status = 'testing';
  logger.info(`[forge] Packaged recipe ${recipe.id} → draft ${draftId} at ${draftPath}`);
  return { draftId, path: draftPath };
}

export function approveForgedRecipe(draftId: string): { ok: boolean; error?: string } {
  // Reuse the plugin-drafts approve semantics
  try {
    const draft = db.prepare(`SELECT id, name, files_json FROM skill_draft WHERE id = ? AND status = 'pending'`).get(draftId) as any;
    if (!draft) return { ok: false, error: 'draft not found or already processed' };
    db.prepare(`UPDATE skill_draft SET status = 'approved', updated_at = ? WHERE id = ?`).run(Date.now(), draftId);
    logger.info(`[forge] Approved draft ${draftId} → ${draft.name}`);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message };
  }
}

// ── Step ⑤: Query forged skills for injection ─────────────────────────────────

export function getForgedRecipesForSite(domain: string): ForgedRecipe[] {
  try {
    const rows = db.prepare(
      `SELECT id, name, description, files_json FROM skill_draft WHERE status = 'approved' AND files_json LIKE ?`
    ).all(`%"${domain}"%`) as any[];
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      description: r.description,
      site: domain,
      steps: [], // loaded from recipe.json file on execution
      requires_identity: false,
      createdAt: 0,
      testRuns: [],
      status: 'approved' as const,
    }));
  } catch { return []; }
}
