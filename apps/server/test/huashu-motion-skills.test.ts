// AI 动画融入 huashu-art-motion 的技能种子守门（来源 MIT，见 build/ai-motion/NOTICE.md）。
//
// ★ 为什么需要（对齐 gamedev-skills.test.ts 的精神）：
//   1) 生成物 huashu-motion-skills.generated.ts 由 sync-huashu-motion-seed.cjs 产出，手改/忘重跑 → 漂移无报错。
//   2) 挂载是两处接线（db.ts 的 builtinSkillDefaults 种子 + storyboard agent 的 skill_ids 与 builtin_tool_ids）。
//      写错一个 id → 岗位描述说得很好、实际一个技能都没注入，或注入了却没有 code_video_render 可调用。
//   3) 移植刻意不收 Python 渲染农场为默认路径：正文必须把模型导向 code_video_render + renderAt 契约，
//      且随技能落盘的参考（正文里点名的 references/*.md）不能是死指针。
import { describe, it, expect } from 'vitest';
import { builtinSkillDefaults, db } from '../src/db';
import {
  HUASHU_MOTION_SKILL_SEEDS,
  HUASHU_MOTION_SOURCE_COMMIT,
  HUASHU_MOTION_SOURCE_VERSION,
} from '../src/skills/huashu-motion-skills.generated';
import { PROJECT_SKILL_BODY_MAX_CHARS } from '../src/services/project-skills';
import { parseSkillFiles } from '../src/services/skill-files';
import { expandToolAccess } from '../src/services/agent-tool-access';
import { loadAgentToolAccess } from '../src/services/agent-tool-access-store';

const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));
const SEED = HUASHU_MOTION_SKILL_SEEDS.find((s) => s.id === 'skill_huashu_motion');

describe('huashu 代码艺术动画技能种子', () => {
  it('恰有 1 条、id 稳定，且已并入 builtinSkillDefaults', () => {
    expect(HUASHU_MOTION_SKILL_SEEDS.length).toBe(1);
    expect(SEED).toBeTruthy();
    expect(byId.has('skill_huashu_motion')).toBe(true);
  });

  it('中文索引层齐全，正文在截断预算内且不为空', () => {
    const s = SEED!;
    expect(/[一-龥]/.test(s.name)).toBe(true);
    expect(/[一-龥]/.test(s.description) && s.description.length > 20).toBe(true);
    expect(s.triggers.length).toBeGreaterThan(5);
    expect(s.body.length).toBeGreaterThan(300);
    expect(s.body.length).toBeLessThanOrEqual(PROJECT_SKILL_BODY_MAX_CHARS);
  });

  it('正文把渲染导向 code_video_render + renderAt，且不默认搬 render.py（核心融入立场）', () => {
    const b = SEED!.body;
    expect(b.includes('code_video_render')).toBe(true);
    expect(b.includes('renderAt')).toBe(true);
    // 明确「不搬 render.py / Python 渲染农场」为默认路径的立场句
    expect(/不要搬|不作为默认|非常驻/.test(b)).toBe(true);
  });

  it('正文点名的 references/*.md 全部随技能落盘（指针不能死链）', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const present = new Set(files.map((f) => f.path.replace('references/', '')));
    const cited = (SEED!.body.match(/references\/([\w.\-一-龥]+\.md)/g) || [])
      .map((s) => s.replace('references/', ''));
    for (const c of cited) expect(present.has(c), `正文引用的参考未落盘：${c}`).toBe(true);
    // 桥接文档必须在，且带可照抄的 renderAt 契约
    expect(present.has('言智落地.md')).toBe(true);
    const bridge = files.find((f) => f.path.endsWith('言智落地.md'))!;
    expect(bridge.content.includes('window.renderAt')).toBe(true);
    expect(bridge.content.includes('code_video_render')).toBe(true);
    expect(bridge.content.includes('"schemaVersion"') || bridge.content.includes('schemaVersion')).toBe(true);
  });

  it('讲解类有「解说语法」参考：旁白(api_tts) + 字幕(api_srt) + 合成，不是只摆图', () => {
    const files = parseSkillFiles(SEED!.filesJson);
    const nar = files.find((f) => f.path.endsWith('解说语法.md'));
    expect(nar, '缺 解说语法.md 参考').toBeTruthy();
    const c = nar!.content;
    for (const k of ['api_tts_speak', 'api_srt_generate', 'media_compose', '旁白', '字幕']) {
      expect(c.includes(k), `解说语法缺 ${k}`).toBe(true);
    }
  });

  it('挂载接线：storyboard agent 既挂 skill 又带 code_video_render 工具（否则技能无腿可用）', () => {
    const agent = db
      .prepare("SELECT skill_ids, builtin_tool_ids FROM agent WHERE id = ?")
      .get('a_builtin_storyboard_agent') as any;
    expect(agent, 'storyboard agent 行不存在').toBeTruthy();
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_huashu_motion')).toBe(true);
    expect(tools.includes('code_video_render')).toBe(true);
  });

  it('挂载接线：设计创意助手也带上 huashu skill + code_video_render（品牌动效/kinetic）', () => {
    const agent = db
      .prepare("SELECT skill_ids, builtin_tool_ids FROM agent WHERE id = ?")
      .get('a_builtin_design_agent') as any;
    expect(agent, 'design agent 行不存在').toBeTruthy();
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_huashu_motion')).toBe(true);
    expect(tools.includes('code_video_render')).toBe(true);
  });

  it('新建「代码动画导演」内置 agent：已入库、公开、挂 skill + code_video_render + 边界产线', () => {
    const agent = db
      .prepare("SELECT id,name,is_builtin,is_public,skill_ids,builtin_tool_ids,config_json FROM agent WHERE id = ?")
      .get('a_builtin_motion_agent') as any;
    expect(agent, 'motion agent 未入库').toBeTruthy();
    expect(agent.is_builtin).toBe(1);
    expect(agent.is_public).toBe(1);
    expect(agent.name).toBe('代码动画导演');
    const skills: string[] = JSON.parse(agent.skill_ids || '[]');
    const tools: string[] = JSON.parse(agent.builtin_tool_ids || '[]');
    expect(skills.includes('skill_huashu_motion')).toBe(true);
    expect(skills.includes('skill_video_shot_review')).toBe(true);
    // 常驻最小工具面 ≤16；其余能力经分类授权按需激活，同样保证「技能有腿可用」
    expect(tools.length).toBeLessThanOrEqual(16);
    let config: Record<string, unknown> = {};
    try { config = JSON.parse(agent.config_json || '{}'); } catch { /* ignore */ }
    const authorized = expandToolAccess(loadAgentToolAccess('guest', 'a_builtin_motion_agent'), tools);
    for (const t of ['code_video_render', 'api_video_generate', 'media_compose', 'api_tts_speak', 'music_sing']) {
      expect(tools.includes(t) || authorized.has(t), `缺工具 ${t}`).toBe(true);
    }
    expect(config.toolAccess).toBeTruthy();
  });

  it('生成物带真实上游版本/commit（非 unknown，证明真相源存在）', () => {
    expect(HUASHU_MOTION_SOURCE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(HUASHU_MOTION_SOURCE_COMMIT).toMatch(/^[0-9a-f]{7,40}$/);
  });
});
