// 信息类 MG 解说模板技能种子守门（2026-12-22 · Fotor「代码成片」融入方案 §2.4，言智原创）。
//
// 守的是四件事（对齐 huashu-motion-skills.test.ts 的精神）：
//   1) 恰 1 条、id 稳定、已并入 builtinSkillDefaults 且在 body 白名单里（老库能刷到新 body）。
//   2) 正文是「索引层」：中文、triggers 够、body 在 PROJECT_SKILL_BODY_MAX_CHARS 预算内。
//   3) 融入立场：正文必须把渲染导向 code_video_render + renderAt 契约、强调确定性（禁 Date.now/Math.random）。
//   4) 挂载接线：motion / knowledge 内置 agent 都挂 skill_mg_explainer 且带 code_video_render（否则技能无腿可用）。
//   5) 正文点名的 references/*.md 全部落盘（指针不能死链），且模板参考含可照抄的 renderAt 片段。
import { describe, it, expect } from 'vitest';
import { builtinSkillDefaults, db } from '../src/db';
import { MG_EXPLAINER_SKILL_SEEDS } from '../src/skills/mg-explainer-skills';
import { PROJECT_SKILL_BODY_MAX_CHARS } from '../src/services/project-skills';
import { parseSkillFiles } from '../src/services/skill-files';

const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));
const SEED = MG_EXPLAINER_SKILL_SEEDS.find((s) => s.id === 'skill_mg_explainer');

describe('信息类 MG 解说模板技能种子', () => {
  it('恰有 1 条、id 稳定，且已并入 builtinSkillDefaults', () => {
    expect(MG_EXPLAINER_SKILL_SEEDS.length).toBe(1);
    expect(SEED).toBeTruthy();
    expect(byId.has('skill_mg_explainer')).toBe(true);
  });

  it('中文索引层齐全，正文在截断预算内且不为空', () => {
    const s = SEED!;
    expect(/[一-龥]/.test(s.name)).toBe(true);
    expect(/[一-龥]/.test(s.description) && s.description.length > 20).toBe(true);
    expect(s.triggers.length).toBeGreaterThan(5);
    expect(s.body.length).toBeGreaterThan(300);
    expect(s.body.length).toBeLessThanOrEqual(PROJECT_SKILL_BODY_MAX_CHARS);
  });

  it('正文把渲染导向 code_video_render + renderAt + 确定性（核心融入立场）', () => {
    const b = SEED!.body;
    expect(b.includes('code_video_render')).toBe(true);
    expect(b.includes('renderAt')).toBe(true);
    expect(/确定性|Math\.random|Date\.now/.test(b)).toBe(true);
  });

  it('正文点名的 references/*.md 全部随技能落盘（指针不能死链）', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const present = new Set(files.map((f) => f.path.replace('references/', '')));
    const cited = (SEED!.body.match(/references\/([\w.\-一-龥]+\.md)/g) || [])
      .map((s) => s.replace('references/', ''));
    expect(cited.length).toBeGreaterThan(0);
    for (const c of cited) expect(present.has(c), `正文引用的参考未落盘：${c}`).toBe(true);
  });

  it('模板参考含可照抄的 renderAt 片段与关键 MG 版式（不是空壳）', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const tpl = files.find((f) => f.path.endsWith('MG模板语法.md'));
    expect(tpl, '缺 MG模板语法.md').toBeTruthy();
    const c = tpl!.content;
    expect(c.includes('window.renderAt')).toBe(true);
    expect(c.includes('window.TOTAL')).toBe(true);
    expect(c.includes('schemaVersion')).toBe(true);
    // 至少覆盖 Fotor 主打的几类信息版式
    for (const k of ['数字卡片', '对比', '时间轴', '饼图']) {
      expect(c.includes(k), `模板缺版式：${k}`).toBe(true);
    }
  });

  it('装配参考指向旁白/字幕/合成闭环（讲解要讲出来，不是只摆图）', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const asm = files.find((f) => f.path.endsWith('项目装配.md'));
    expect(asm, '缺 项目装配.md').toBeTruthy();
    for (const k of ['api_tts_speak', 'api_srt_generate', 'media_compose', 'code_video_render']) {
      expect(asm!.content.includes(k), `装配参考缺 ${k}`).toBe(true);
    }
  });

  it('挂载接线：motion agent 既挂 skill 又带 code_video_render', () => {
    const agent = db
      .prepare('SELECT skill_ids, builtin_tool_ids FROM agent WHERE id = ?')
      .get('a_builtin_motion_agent') as any;
    expect(agent, 'motion agent 行不存在').toBeTruthy();
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_mg_explainer')).toBe(true);
    expect(tools.includes('code_video_render')).toBe(true);
  });

  it('挂载接线：knowledge agent 也挂 skill_mg_explainer + code_video_render', () => {
    const agent = db
      .prepare('SELECT skill_ids, builtin_tool_ids FROM agent WHERE id = ?')
      .get('a_builtin_knowledge_awards_agent') as any;
    expect(agent, 'knowledge agent 行不存在').toBeTruthy();
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_mg_explainer')).toBe(true);
    expect(tools.includes('code_video_render')).toBe(true);
  });
});
