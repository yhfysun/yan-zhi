/**
 * 几何内核（ygeo）工具的**双注册守门**。
 *
 * ★ 为什么必须钉住（clip-prompt-capabilities 的既有教训）：
 *   只在执行器白名单 / registry 里注册 = 「能按名调用但模型看不到」，等于没上。
 *   所以每个内核工具必须同时出现在：
 *     ① packages/core 的内置工具注册表（registry）
 *     ② 需要它的智能体的 builtin_tool_ids 种子
 *   另外写盘的工具必须登记进 WRITE_TOOLS，否则只读会话里会**静默可写**（项目已犯过两次）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMON_MODEL_TOOLS } from '../src/builtin-task-tool-sets';
import { LEARNING_MODEL_TOOL_IDS, SUBJECT_COACH_AGENT_ID } from '../src/builtin-learning-agents';

const REPO = path.resolve(__dirname, '../../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(REPO, rel), 'utf-8');
}

/** 只取 WRITE_TOOLS 集合本身的正文（到下一个顶层常量为止） */
function writeToolsBody(): string {
  const raw = read('apps/server/src/tool-permission.ts');
  const start = raw.indexOf('const WRITE_TOOLS');
  expect(start, '★ 找不到 WRITE_TOOLS 定义').toBeGreaterThan(-1);
  const end = raw.indexOf('\n]);', start);
  expect(end, '★ 找不到 WRITE_TOOLS 结尾').toBeGreaterThan(start);
  return raw.slice(start, end);
}

const MODEL_TOOLS = ['model_eval', 'model_inspect', 'model_tx', 'model_spec'];

describe('几何内核工具：公共集合', () => {
  it('公共集合就是四个工具', () => {
    expect(COMMON_MODEL_TOOLS).toEqual(MODEL_TOOLS);
  });

  it('学习侧集合与公共集合一致（避免两处漂移）', () => {
    expect(LEARNING_MODEL_TOOL_IDS).toEqual(MODEL_TOOLS);
  });
});

describe('几何内核工具：registry 注册', () => {
  const index = read('packages/core/src/tool/builtin/index.ts');

  it.each(MODEL_TOOLS)('%s 在内置工具注册表里被 import 并 register', (tool) => {
    expect(index).toMatch(new RegExp(`import \\{ \\w+Tool \\} from '\\./${tool.replace('_', '-')}'`));
    expect(index).toContain(`new ${tool.split('_').map((s) => s[0].toUpperCase() + s.slice(1)).join('')}Tool()`);
  });

  it('四个工具类各自存在（不是只在 index 里写了名字）', () => {
    for (const tool of MODEL_TOOLS) {
      const file = read(`packages/core/src/tool/builtin/${tool.replace('_', '-')}.ts`);
      expect(file, `${tool}.ts 里应声明 name = '${tool}'`).toContain(`name = '${tool}'`);
    }
  });
});

describe('几何内核工具：智能体 builtin_tool_ids 种子', () => {
  it('智造设计（design-studio 的兜底智能体 a_builtin_design_agent）挂载了四个工具', () => {
    const db = read('apps/server/src/db.ts');
    const start = db.indexOf('const DESIGN_AGENT_BUILTIN_TOOLS');
    expect(start, '找不到 DESIGN_AGENT_BUILTIN_TOOLS').toBeGreaterThan(-1);
    const end = db.indexOf('];', start);
    const body = db.slice(start, end);
    for (const tool of MODEL_TOOLS) expect(body, `设计助手缺 ${tool}`).toContain(`'${tool}'`);
  });

  it('短剧/剪辑（a_builtin_clip_agent）挂载了四个工具', () => {
    const seed = read('apps/server/src/plugins/clip-mode/seed.ts');
    expect(seed).toContain('...COMMON_MODEL_TOOLS');
    const start = seed.indexOf('export const CLIP_AGENT_BUILTIN_TOOLS');
    const end = seed.indexOf('];', start);
    expect(seed.slice(start, end)).toContain('...COMMON_MODEL_TOOLS');
  });

  it('游戏（a_builtin_game_designer）挂载了四个工具', () => {
    const seed = read('apps/server/src/plugins/game-studio/seed.ts');
    const start = seed.indexOf('export const GAME_DESIGNER_BUILTIN_TOOLS');
    const end = seed.indexOf('];', start);
    expect(seed.slice(start, end)).toContain('...COMMON_MODEL_TOOLS');
  });

  it('视觉学习（全科陪练）挂载了四个工具，且没挂给语言类陪练', () => {
    const agents = read('apps/server/src/builtin-learning-agents.ts');
    expect(agents).toContain('...LEARNING_MODEL_TOOL_IDS');
    // 英语陪练等语言类陪练的清单里不应出现建模工具
    const start = agents.indexOf('export const LEARNING_AGENT_BUILTIN_TOOLS');
    const end = agents.indexOf('];', start);
    const base = agents.slice(start, end);
    for (const tool of MODEL_TOOLS) {
      expect(base, `语言类陪练不该挂 ${tool}`).not.toContain(`'${tool}'`);
    }
    expect(SUBJECT_COACH_AGENT_ID).toBe('a_builtin_learning_subject_coach');
  });
});

describe('几何内核工具：写权限登记', () => {
  const body = writeToolsBody();

  it('写盘的工具登记进 WRITE_TOOLS（否则只读会话静默可写）', () => {
    expect(body).toContain("'model_eval'");
    expect(body).toContain("'model_tx'");
  });

  it('只读工具不进 WRITE_TOOLS（声明与实现一致）', () => {
    expect(body).not.toContain("'model_inspect'");
    expect(body).not.toContain("'model_spec'");
  });
});

describe('几何内核 Skill', () => {
  it('skill_ygeo_modeling 在内置 skill 种子表里', () => {
    const db = read('apps/server/src/db.ts');
    expect(db).toContain("id: 'skill_ygeo_modeling'");
  });

  it('Skill 正文讲清四个工具的分工与红线', () => {
    const db = read('apps/server/src/db.ts');
    const start = db.indexOf("id: 'skill_ygeo_modeling'");
    expect(start).toBeGreaterThan(-1);
    const end = db.indexOf('\n  },', start);
    const body = db.slice(start, end);
    for (const tool of MODEL_TOOLS) expect(body, `Skill 正文缺 ${tool}`).toContain(tool);
    expect(body).toContain('不允许出现面或顶点编号');
    expect(body).toContain('不做通用 CSG 布尔');
    expect(body).toContain('不得把结果说成可制造');
  });

  it('智造设计助手挂载了该 Skill', () => {
    const db = read('apps/server/src/db.ts');
    const start = db.indexOf('const DESIGN_AGENT_SKILL_IDS');
    const end = db.indexOf('];', start);
    expect(db.slice(start, end)).toContain("'skill_ygeo_modeling'");
  });
});

describe('几何内核：产物文案不宣称工程能力', () => {
  /**
   * 只禁**肯定式**断言。
   * 免责说明里必然会出现「不得声称可制造 / 不可作为工程图使用」这类否定式，
   * 一刀切 not.toContain 会把正确的免责说明判成违规。
   */
  const FORBIDDEN = ['可制造', '可施工', '已通过结构复核', '结构复核通过'];
  const NEGATIONS = ['不得', '不可', '不是', '不能', '不构成', '不含', '未', '非', '无'];

  function assertNoAffirmativeClaim(rel: string, text: string): void {
    for (const word of FORBIDDEN) {
      let from = 0;
      for (;;) {
        const at = text.indexOf(word, from);
        if (at < 0) break;
        from = at + word.length;
        const before = text.slice(Math.max(0, at - 24), at);
        const negated = NEGATIONS.some((n) => before.includes(n));
        expect(negated, `${rel} 出现了肯定式断言「${word}」：…${text.slice(Math.max(0, at - 12), at + word.length)}…`)
          .toBe(true);
      }
    }
  }

  it('内核与工具的文案里不出现肯定式的可制造/可施工/结构复核断言', () => {
    const files = [
      'packages/shared/src/geometry/blueprint.ts',
      'packages/core/src/tool/builtin/model-eval.ts',
      'packages/core/src/tool/builtin/model-inspect.ts',
      'packages/core/src/tool/builtin/model-tx.ts',
      'packages/ui/src/components/chat/PartFileCard.vue',
    ];
    for (const rel of files) assertNoAffirmativeClaim(rel, read(rel));
  });

  it('蓝图与卡片都写明「仅表达几何事实」', () => {
    expect(read('packages/shared/src/geometry/blueprint.ts')).toContain('仅表达几何事实');
    expect(read('packages/ui/src/components/chat/PartFileCard.vue')).toContain('仅表达几何事实');
  });
});
