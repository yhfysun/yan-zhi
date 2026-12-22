// AI 动画创作技能种子守门（2026-12-22 · OiiOii/可灵 Kling 融入方案 §2.2，言智原创）。
//
// 守的是：恰 1 条、已并入 builtinSkillDefaults 且在白名单；正文是索引层（预算内、导向 api_video_generate）；
// 与「代码成片/MG」划清路线；references 不死链；挂载接线（animation agent + motion agent 都带上）。
import { describe, it, expect } from 'vitest';
import { builtinSkillDefaults, db } from '../src/db';
import { AI_ANIMATION_SKILL_SEEDS } from '../src/skills/ai-animation-skills';
import { PROJECT_SKILL_BODY_MAX_CHARS } from '../src/services/project-skills';
import { parseSkillFiles } from '../src/services/skill-files';

const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));
const SEED = AI_ANIMATION_SKILL_SEEDS.find((s) => s.id === 'skill_ai_animation');

describe('AI 动画创作技能种子', () => {
  it('恰有 1 条、id 稳定，且已并入 builtinSkillDefaults', () => {
    expect(AI_ANIMATION_SKILL_SEEDS.length).toBe(1);
    expect(SEED).toBeTruthy();
    expect(byId.has('skill_ai_animation')).toBe(true);
  });

  it('中文索引层齐全，正文在截断预算内且不为空', () => {
    const s = SEED!;
    expect(/[一-龥]/.test(s.name)).toBe(true);
    expect(/[一-龥]/.test(s.description) && s.description.length > 20).toBe(true);
    expect(s.triggers.length).toBeGreaterThan(5);
    expect(s.body.length).toBeGreaterThan(300);
    expect(s.body.length).toBeLessThanOrEqual(PROJECT_SKILL_BODY_MAX_CHARS);
  });

  it('正文执行导向 api_video_generate，并与代码成片路线划界', () => {
    const b = SEED!.body;
    expect(b.includes('api_video_generate')).toBe(true);
    // 明确「AI 视频模型 vs 代码渲染」两条路线对立
    expect(/代码成片|code_video_render/.test(b)).toBe(true);
  });

  it('正文点名的 references/*.md 全部落盘（指针不能死链）', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const present = new Set(files.map((f) => f.path.replace('references/', '')));
    const cited = (SEED!.body.match(/references\/([\w.\-一-龥]+\.md)/g) || [])
      .map((s) => s.replace('references/', ''));
    expect(cited.length).toBeGreaterThan(0);
    for (const c of cited) expect(present.has(c), `正文引用的参考未落盘：${c}`).toBe(true);
  });

  it('提示词参考含首尾帧模式与负面词库；风格参考含 2D/3D/Q版模板', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const p = files.find((f) => f.path.endsWith('动画提示词.md'))!;
    expect(p.content.includes('首尾帧')).toBe(true);
    expect(p.content.includes('负面')).toBe(true);
    expect(p.content.includes('api_video_generate')).toBe(true);
    const s = files.find((f) => f.path.endsWith('风格模板.md'))!;
    for (const k of ['2D', '3D', 'Q版', '真人']) expect(s.content.includes(k), `风格缺 ${k}`).toBe(true);
  });

  it('挂载接线：animation agent 挂 skill + api_video_generate + drama_project，且 is_public', () => {
    const agent = db
      .prepare('SELECT skill_ids, builtin_tool_ids, is_public FROM agent WHERE id = ?')
      .get('a_builtin_animation_agent') as any;
    expect(agent, 'animation agent 未入库').toBeTruthy();
    expect(agent.is_public).toBe(1);
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_ai_animation')).toBe(true);
    for (const t of ['api_video_generate', 'api_video_status', 'api_image_generate', 'api_tts_speak', 'drama_project']) {
      expect(tools.includes(t), `缺工具 ${t}`).toBe(true);
    }
  });

  it('挂载接线：motion agent 也带 skill_ai_animation（跨产线取动画知识）', () => {
    const agent = db
      .prepare('SELECT skill_ids FROM agent WHERE id = ?')
      .get('a_builtin_motion_agent') as any;
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    expect(skills.includes('skill_ai_animation')).toBe(true);
  });
});
