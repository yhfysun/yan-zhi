// 四项目融入方案（NOCA/Filee/MengTo）新增技能种子守门（2026-12-23，言智原创提炼）。
// 守：id 稳定且并入 builtinSkillDefaults；中文索引层齐全；正文 ≤ 运行时注入截断上限（2000），
// 否则尾部红线会被 truncateSkillBody 静默砍掉（本项目反复强调的「读起来生效、实际不生效」）。
import { describe, it, expect } from 'vitest';
import { builtinSkillDefaults } from '../src/db';
import { PROJECT_SKILL_BODY_MAX_CHARS, truncateSkillBody } from '../src/services/project-skills';
import { VISUAL_PERSISTENCE_SKILL_SEEDS } from '../src/skills/visual-persistence-skills';
import { MENGTO_GAME_SKILL_SEEDS } from '../src/skills/mengto-game-skills';
import { NOCA_MULTI_DEVICE_SKILL_SEEDS } from '../src/skills/noca-multi-device-skills';

const ALL = [
  ...VISUAL_PERSISTENCE_SKILL_SEEDS,
  ...MENGTO_GAME_SKILL_SEEDS,
  ...NOCA_MULTI_DEVICE_SKILL_SEEDS,
];
const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));

describe('融入方案新增技能种子', () => {
  it('共 4 条，id 唯一', () => {
    expect(ALL.length).toBe(4);
    const ids = ALL.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每条都已并入 builtinSkillDefaults（否则不入库＝不生效）', () => {
    for (const s of ALL) expect(byId.has(s.id), `未并入: ${s.id}`).toBe(true);
  });

  it('中文索引层齐全（名/述/触发词）', () => {
    for (const s of ALL) {
      expect(/[一-龥]/.test(s.name), s.id).toBe(true);
      expect(s.description.length > 20 && /[一-龥]/.test(s.description), s.id).toBe(true);
      expect(s.triggers.length >= 6, `${s.id} 触发词偏少`).toBe(true);
    }
  });

  it('★ 正文不超运行时注入截断上限，红线不会被静默砍尾', () => {
    for (const s of ALL) {
      // 若 truncate 后与原文不同，说明原文超限、尾部会被截掉
      expect(truncateSkillBody(s.body, PROJECT_SKILL_BODY_MAX_CHARS), `${s.id} 正文超过 ${PROJECT_SKILL_BODY_MAX_CHARS} 会被截断（实际 ${s.body.trim().length}）`).toBe(s.body);
    }
  });

  it('正文只引用言智真实存在的工具/技能名（不写空指针）', () => {
    const vfx = MENGTO_GAME_SKILL_SEEDS.find((s) => s.id === 'skill_game_vfx_rules')!;
    expect(vfx.body.includes('skill_visual_persistence_loop')).toBe(true);
    const noca = NOCA_MULTI_DEVICE_SKILL_SEEDS.find((s) => s.id === 'skill_multi_device_control')!;
    for (const k of ['spawn_subagent', 'computer_control_observe', 'computer_control_act', 'deviceId']) {
      expect(noca.body.includes(k), `NOCA 正文缺 ${k}`).toBe(true);
    }
  });
});
