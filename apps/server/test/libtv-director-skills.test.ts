/**
 * LibTV / HappyWan 视频创作融合（2026-12-08）—— 影视 Skill 接线守门。
 *
 * 复刻方案第八节：五个影视创作 Skill 必须「定义 → 挂载导演 → 提示词有流程」三段齐全。
 * 这类接线失效是静默的（skill 定义了却没挂到智能体 / 提示词没引导），跑起来只是「模型不会用」
 * 而不报错，所以逐条断言（与 media-fetch-tools.test.ts 同一套判据）。
 *
 * 判据一律「读源码剥注释后再断言」——注释里出现同一个词会让 .not.toMatch 假红。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtinSkillDefaults } from '../src/db';
import { PROJECT_SKILL_BODY_MAX_CHARS } from '../src/services/project-skills';

const SERVER_SRC = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(SERVER_SRC, p), 'utf8');
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}
const DB = stripComments(read('src/db.ts'));

const LIBTV_SKILL_IDS = [
  'skill_video_long_take',
  'skill_video_performance',
  'skill_video_action_director',
  'skill_video_product_ad',
  'skill_video_shot_review',
];

describe('五个影视 Skill 定义', () => {
  it('都在 builtinSkillDefaults 内、分类为「影视创作」、正文不超预算', () => {
    for (const id of LIBTV_SKILL_IDS) {
      const def = builtinSkillDefaults.find((s) => s.id === id);
      expect(def, `${id} 未定义`).toBeTruthy();
      expect(def!.category, `${id} 分类应为影视创作`).toBe('影视创作');
      expect((def!.body || '').length, `${id} 正文超预算会被静默截断`)
        .toBeLessThanOrEqual(PROJECT_SKILL_BODY_MAX_CHARS);
    }
  });

  it('都进了 body 刷新白名单（老库也能拿到新正文）', () => {
    const start = DB.indexOf('const SKILL_BODY_REFRESH_IDS');
    expect(start).toBeGreaterThan(-1);
    const body = DB.slice(start, DB.indexOf(';', start));
    for (const id of LIBTV_SKILL_IDS) {
      expect(body, `${id} 不在刷新白名单`).toContain(`'${id}'`);
    }
  });

  it('Skill 正文指向真实已实现的 op（不空承诺）', () => {
    const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));
    // 生产前确认 / 提交 / 完成 / 验收 / 成本，都是 api-tool-executor 里落地的 drama_project op
    expect(byId.get('skill_video_long_take')!.body).toContain('external_render_submit');
    expect(byId.get('skill_video_long_take')!.body).toContain('production_confirm');
    expect(byId.get('skill_video_performance')!.body).toContain('external_render_submit');
    expect(byId.get('skill_video_action_director')!.body).toContain('production_confirm');
    expect(byId.get('skill_video_product_ad')!.body).toContain('batch_plan');
    expect(byId.get('skill_video_shot_review')!.body).toContain('review_evidence');
    expect(byId.get('skill_video_shot_review')!.body).toContain('cost_report');
  });
});

describe('导演挂载与提示词引导', () => {
  it('五个 Skill 全部挂到 STORYBOARD_AGENT_SKILL_IDS（定义了却没挂 = 模型看不到）', () => {
    const start = DB.indexOf('const STORYBOARD_AGENT_SKILL_IDS');
    expect(start, '找不到 STORYBOARD_AGENT_SKILL_IDS').toBeGreaterThan(-1);
    const body = DB.slice(start, DB.indexOf('];', start));
    for (const id of LIBTV_SKILL_IDS) {
      expect(body, `${id} 未挂到短剧导演`).toContain(`'${id}'`);
    }
  });

  it('导演提示词含外部引擎小节与关键护栏（动态发现 / 确认付费 / 不重复提交）', () => {
    const start = DB.indexOf('const STORYBOARD_AGENT_SYSTEM_PROMPT');
    expect(start).toBeGreaterThan(-1);
    const body = DB.slice(start);
    expect(body).toContain('LibTV');
    // 不硬编码模型 / 时长：动态发现
    expect(body).toMatch(/search_models|get_model|不硬编码/);
    // 幂等：断线不重复发起付费生成
    expect(body).toContain('idempotencyKey');
    expect(body).toMatch(/不重复发起付费|绝不重复/);
  });
});
