// 游戏工作室融入的 gamedev 技能种子守门（来源 awesome-gamedev-agent-skills，Apache-2.0，见 build/game-studio/NOTICE.md §5）。
//
// ★ 为什么需要：
//   1) 生成物（gamedev-skills.generated.ts）由 scripts/sync-gamedev-skills-seed.cjs 产出，
//      手改或忘了重跑脚本 → 库里正文与上游漂移，且没有任何报错（同 jianying 种子踩过的坑）。
//   2) 挂载是**两处接线**（db.ts 种子 + 插件 seed.ts 的 skill_ids）。写错一个 id，
//      提示词里岗位描述说得很好、实际一个技能都没注入 —— 「读起来生效、实际不生效」比报错更难查。
//   3) 移植范围是刻意收窄的（只取引擎无关 + Web/three.js）；哪天有人顺手把 Godot/Unity 技能
//      加进来，构建与验收链路根本不驱动那些工具链，等于给模型发假能力。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { builtinSkillDefaults, db } from '../src/db';
import { GAMEDEV_SKILL_SEEDS, GAMEDEV_SKILLS_SOURCE_COMMIT } from '../src/skills/gamedev-skills.generated';
import { PROJECT_SKILL_BODY_MAX_CHARS } from '../src/services/project-skills';
import { buildSystemPromptForBackend } from '../src/llm-task-manager';
import { parseSkillFiles } from '../src/services/skill-files';
import { createBlankCanvas2DScaffold, createBlankGodot2DScaffold, createBlankUnityScaffold, createBlankUnrealScaffold } from '../src/plugins/game-studio/scaffold';
import { GAMEDEV_SKILLS_CATALOG_MD } from '../src/skills/gamedev-skills.generated';
import {
  GAME_ART_UI_AGENT_ID, GAME_DESIGNER_AGENT_ID, GAME_DESIGN_EXPERT_AGENT_ID,
  GAME_ENGINEER_AGENT_ID, GAME_QA_AGENT_ID, GAME_RELEASE_AGENT_ID,
  gameDesignerAgentDefs,
} from '../src/plugins/game-studio/seed';

/** 引擎收口句的判据片段：正文必须声明 Web 路线，禁止照抄上游其它引擎语法 */
const FOOTER_MARKER = 'HTML5 + three.js / Canvas 2D';

const byId = new Map(builtinSkillDefaults.map((s) => [s.id, s]));

describe('gamedev 技能种子完整性', () => {
  it('种子非空且 id 唯一、命名空间统一为 skill_gd_', () => {
    expect(GAMEDEV_SKILL_SEEDS.length).toBeGreaterThan(0);
    const ids = GAMEDEV_SKILL_SEEDS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^skill_gd_[a-z0-9_]+$/);
  });

  it('每条都有中文索引层（名称/描述/触发词），且正文在截断预算内', () => {
    for (const s of GAMEDEV_SKILL_SEEDS) {
      expect(/[一-龥]/.test(s.name), `${s.id} 名称应为中文`).toBe(true);
      expect(s.description.length, `${s.id} 缺描述`).toBeGreaterThan(20);
      expect(/[一-龥]/.test(s.description), `${s.id} 描述应为中文`).toBe(true);
      expect(s.triggers.length, `${s.id} 缺触发词`).toBeGreaterThan(2);
      expect(s.body.length, `${s.id} 正文过长会被静默截断`).toBeLessThanOrEqual(PROJECT_SKILL_BODY_MAX_CHARS);
      expect(s.body.length, `${s.id} 正文异常短`).toBeGreaterThan(300);
    }
  });

  it('正文带 Web 路线收口句（否则模型会照抄上游 Godot/Unity 语法进我们的工程）', () => {
    const missing = GAMEDEV_SKILL_SEEDS.filter((s) => !s.body.includes(FOOTER_MARKER)).map((s) => s.id);
    expect(missing, `缺收口句：${missing.join(', ')}`).toEqual([]);
  });

  it('正文出现「完整流程见全文参考」指针的技能真的带上了该文件（指针不能是死链）', () => {
    // 注意不能用「全文参考」四字判据：收口句里也含它，会对所有条目误判。
    const POINTER = '完整流程见随本技能落盘的全文参考';
    const claimers = GAMEDEV_SKILL_SEEDS.filter((s) => s.body.includes(POINTER));
    expect(claimers.length).toBeGreaterThan(0);
    for (const s of claimers) {
      const files = parseSkillFiles(s.filesJson);
      const full = files.filter((f) => /^references\/.+\.md$/.test(f.path));
      expect(full.length, `${s.id} 说有全文参考但 filesJson 为空`).toBeGreaterThan(0);
      expect(full[0].content.length, `${s.id} 全文参考内容异常短`).toBeGreaterThan(1000);
    }
    // 反向：没带全文参考的技能，正文不得出现该指针
    const liars = GAMEDEV_SKILL_SEEDS.filter((s) => !s.filesJson && s.body.includes(POINTER)).map((s) => s.id);
    expect(liars, `无全文参考却指向它：${liars.join(', ')}`).toEqual([]);
  });

  it('不移植原生引擎专项技能（我们的构建/验收链路不驱动 Godot/Unity/Unreal/Roblox）', () => {
    const banned = /godot|unity|unreal|roblox|ebitengine|bevy|pygame|love2d|defold|steam|itch/i;
    const leaked = GAMEDEV_SKILL_SEEDS.filter(
      (s) => banned.test(s.id) || banned.test(s.upstream) || banned.test(s.name),
    ).map((s) => s.id);
    expect(leaked, `不该出现的引擎技能：${leaked.join(', ')}`).toEqual([]);
  });
});

describe('生成物与真相源一致（防止改了上游/精选集忘了重跑脚本）', () => {
  const SOURCE = path.resolve(__dirname, '../../..', 'build/game-studio/gamedev-skills-source');

  it('上游克隆存在时：全文参考与上游 SKILL.md 逐字一致，摘要确有上游出处', () => {
    const present = GAMEDEV_SKILL_SEEDS.filter((s) => existsSync(path.join(SOURCE, s.upstream, 'SKILL.md')));
    if (!present.length) return; // 发行/CI 环境没有调研克隆 —— 只跑上面的结构不变量
    for (const s of present) {
      const md = readFileSync(path.join(SOURCE, s.upstream, 'SKILL.md'), 'utf8').split('\r\n').join('\n');
      const withoutFm = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim() + '\n';
      const full = parseSkillFiles(s.filesJson).find((f) => /^references\//.test(f.path));
      if (full) {
        expect(full.content, `${s.id} 全文参考与上游 SKILL.md 不一致（重跑 sync-gamedev-skills-seed.cjs）`).toBe(withoutFm);
      }
      // 摘要里保留的小节标题应能在上游原文找到（抽取规则失配的粗筛）
      const firstHeading = /^#\s+(.+)$/m.exec(s.body)?.[1]?.trim();
      if (firstHeading) {
        expect(withoutFm.includes(firstHeading), `${s.id} 摘要标题在上游找不到：${firstHeading}`).toBe(true);
      }
    }
    expect(GAMEDEV_SKILLS_SOURCE_COMMIT).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('岗位挂载接线（种子已入库 + 智能体真的挂上）', () => {
  const seedIds = GAMEDEV_SKILL_SEEDS.map((s) => s.id);

  it('每条种子都进了 builtinSkillDefaults（插件岗位挂的 id 不能指向空位）', () => {
    const missing = seedIds.filter((id) => !byId.has(id));
    expect(missing, `未入内置技能表：${missing.join(', ')}`).toEqual([]);
    for (const id of seedIds) expect(byId.get(id)!.category).toBe('游戏');
  });

  it('游戏工作室各岗位挂的都是已存在的技能，且按岗位分流（不是全员全挂）', () => {
    const mounted = new Map<string, string[]>();
    for (const def of gameDesignerAgentDefs) {
      const ids = JSON.parse(String(def.skill_ids || '[]')) as string[];
      mounted.set(String(def.id), ids);
    }
    for (const [agentId, ids] of mounted) {
      for (const id of ids) {
        expect(seedIds, `${agentId} 挂了不在种子表里的技能：${id}`).toContain(id);
        expect(byId.has(id), `${agentId} 的技能未入库（假挂载）`).toBe(true);
      }
    }
    // 制作人走立项/节奏，工程师走 three.js，美术走资产 —— 岗位确实不同
    expect(mounted.get(GAME_DESIGNER_AGENT_ID)).toContain('skill_gd_game_loop');
    expect(mounted.get(GAME_DESIGN_EXPERT_AGENT_ID)).toContain('skill_gd_rpg');
    expect(mounted.get(GAME_ENGINEER_AGENT_ID)).toContain('skill_gd_threejs_scene');
    expect(mounted.get(GAME_ART_UI_AGENT_ID)).toContain('skill_gd_assets');
    expect(mounted.get(GAME_QA_AGENT_ID)).toContain('skill_gd_web_playtest');
    // 发布岗刻意不挂（上游只有 steamcmd/butler 流程，我们不驱动）
    expect(mounted.get(GAME_RELEASE_AGENT_ID)).toEqual([]);
    // 没有把 32 条一股脑塞给某个岗位（索引本身也吃上下文）
    for (const [agentId, ids] of mounted) {
      expect(ids.length, `${agentId} 挂载过多`).toBeLessThanOrEqual(20);
    }
  });

  it('六个岗位合计覆盖到全部种子的多数（精选集不是写了没人用）', () => {
    const used = new Set(gameDesignerAgentDefs.flatMap((d) => JSON.parse(String(d.skill_ids || '[]')) as string[]));
    const orphan = seedIds.filter((id) => !used.has(id));
    // 允许少量刻意留白的条目，但不允许成片孤儿
    expect(orphan.length, `未被任何岗位挂载的技能过多：${orphan.join(', ')}`).toBeLessThan(4);
  });
});

// ★ 端到端接线：只验「数组里写了 id」是不够的 —— 真链条是
//   agent.skill_ids → skill 表（user_id='guest'）→ triggers 命中 → 正文进系统提示词。
//   任何一环断了（技能没入库、触发词写得匹配不上、岗位挂错 id）都只有跑一次才知道，
//   而这个仓库已经栽过两次「提示词推荐了却没挂」的假生效（见 db.ts 下发白名单注释）。
describe('端到端注入（真实提示词构建）', () => {
  const AGENT_ID = 'a_test_gamedev_wiring';
  const CONV_ID = 'conv_test_gamedev_wiring';
  // ★ 刻意用**非 guest** 的 uid：登录用户才是真实运行身份。
  //   曾因批量种子写成 guest + is_public=0，而注入查询要求 (user_id=我 OR user_id IS NULL OR is_public=1)，
  //   三条全不匹配 → 技能在库里、岗位也挂了，提示词里却一条都不出现（用 guest 测不出来）。
  const USER_ID = 'u-gamedev-realuser';

  const engineerDef = gameDesignerAgentDefs.find((d) => d.id === GAME_ENGINEER_AGENT_ID)!;

  beforeAll(() => {
    db.prepare('DELETE FROM conversation WHERE id = ?').run(CONV_ID);
    db.prepare('DELETE FROM agent WHERE id = ?').run(AGENT_ID);
    // conversation.user_id 有外键 → 先落下这个「登录用户」（用户名唯一，用固定后缀避免撞真实账号）
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(USER_ID, 'gamedev-wiring-test-user', '!not-a-real-credential', Date.now(), Date.now());
    db.prepare(
      'INSERT INTO agent (id, user_id, name, type, system_prompt, skill_ids, is_public, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(AGENT_ID, USER_ID, '测试·玩法实现工程师', 'harness', '你是测试用的玩法实现工程师。', String(engineerDef.skill_ids), Date.now(), Date.now());
    db.prepare(
      'INSERT INTO conversation (id, user_id, title, agent_id, mode, skill_ids_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(CONV_ID, USER_ID, '测试接线', AGENT_ID, 'game-studio', '[]', Date.now(), Date.now());
  });

  afterAll(() => {
    try { db.prepare('DELETE FROM conversation WHERE id = ?').run(CONV_ID); } catch { /* 忽略 */ }
    try { db.prepare('DELETE FROM agent WHERE id = ?').run(AGENT_ID); } catch { /* 忽略 */ }
    try { db.prepare("DELETE FROM user WHERE id = ? AND username = 'gamedev-wiring-test-user'").run(USER_ID); } catch { /* 忽略 */ }
  });

  it('技能行已入库、启用，且对登录用户可见（注入查询的 WHERE 真的命中）', () => {
    const rows = GAMEDEV_SKILL_SEEDS.map(
      (s) => db.prepare('SELECT id, enabled, source, user_id, is_public FROM skill WHERE id = ?').get(s.id) as any,
    );
    const missing = rows.filter((r) => !r).length;
    expect(missing, `${missing} 条技能没有真的写进 skill 表`).toBe(0);
    for (const r of rows) {
      expect(r.enabled, '技能未启用则永不注入').toBe(1);
      expect(r.source).toBe('builtin');
    }
    // 与 llm-task-manager 注入处同一条 WHERE（登录用户身份）
    const visible = db.prepare(
      'SELECT id FROM skill WHERE id IN (' + GAMEDEV_SKILL_SEEDS.map(() => '?').join(',') + ') AND (user_id = ? OR user_id IS NULL OR is_public = 1)',
    ).all(...GAMEDEV_SKILL_SEEDS.map((s) => s.id), USER_ID) as Array<{ id: string }>;
    expect(
      visible.length,
      `登录用户只能看到 ${visible.length}/${GAMEDEV_SKILL_SEEDS.length} 条内置技能（guest+私有 = 死种子）`,
    ).toBe(GAMEDEV_SKILL_SEEDS.length);
  });

  it('用户问「three.js 场景一片黑」时，按相关性召回对应技能名称与一句话描述（正文不常驻）', () => {
    // ★ 2026-12-29 上下文瘦身后：Skills 只召回「名称 + 一句话描述」，
    //   流程正文改由模型按需调用 `api_skill_get(id)` 读取，不再全量注入系统提示词。
    const prompt = buildSystemPromptForBackend(AGENT_ID, USER_ID, undefined, {
      conversationId: CONV_ID,
      userContent: 'three.js 场景一片黑，什么也不动，帮我查',
    });
    expect(prompt).toContain('可用 Skills');
    expect(prompt).toContain('three.js 场景与渲染循环');
    expect(prompt).toContain('api_skill_get');
    expect(prompt).not.toContain('Skill 流程指引：three.js 场景与渲染循环');
    // 正文里的收口句不常驻（按需 api_skill_get 才拿到，种子完整性由上方用例守门）
    expect(prompt).not.toContain(FOOTER_MARKER);
  });

  it('未命中触发词时不占召回位（省上下文预算）', () => {
    const prompt = buildSystemPromptForBackend(AGENT_ID, USER_ID, undefined, {
      conversationId: CONV_ID,
      userContent: '帮我把封面图换一张',
    });
    expect(prompt).toContain('可用 Skills');
    expect(prompt).not.toContain('three.js 场景与渲染循环');
    expect(prompt).not.toContain('Skill 流程指引：three.js 场景与渲染循环');
  });
});

// ── P1：融入 catalog 落进工程脚手架（design/skills.md + assets.csv 新列）──
describe('工程脚手架接进 gamedev catalog（P1）', () => {
  const manifest = {
    schemaVersion: 1, id: 'gp_catalog', title: 'catalog 工程', runtime: 'canvas2d',
    orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1,
  } as any;
  it('新建工程落 design/skills.md，且与生成物 catalog 同源', () => {
    const files = createBlankCanvas2DScaffold({ manifest });
    const skills = files.find((f) => f.path === 'design/skills.md');
    expect(skills, '脚手架应生成 design/skills.md').toBeTruthy();
    expect(skills!.content).toBe(GAMEDEV_SKILLS_CATALOG_MD);
    expect(skills!.content).toContain('gamedev');
    // catalog 里应能看到三大类（方法论/玩法模板/Web 引擎），不是空壳
    expect(GAMEDEV_SKILL_SEEDS.length).toBeGreaterThan(0);
  });
  it('assets.csv 带 AI 披露 / 透明列（呼应台账校验码）', () => {
    const files = createBlankCanvas2DScaffold({ manifest });
    const csv = files.find((f) => f.path === 'design/assets.csv');
    expect(csv!.content).toContain('ai_generated');
    expect(csv!.content).toContain('disclosed');
    expect(csv!.content).toContain('transparent');
  });
});

// ── #2/#4：外部引擎脚手架 + 引擎专项技能按需落盘（零污染）──
describe('外部引擎脚手架与按需引擎技能（#2/#4 方案A）', () => {
  const c2 = createBlankCanvas2DScaffold, gd = createBlankGodot2DScaffold, un = createBlankUnityScaffold, ue = createBlankUnrealScaffold;
  const base = { schemaVersion: 1, id: 'gp_x', title: '引擎工程', runtime: 'canvas2d', engine: 'canvas', orientation: 'landscape', entry: 'index.html', status: 'draft', currentRevision: 1 } as any;
  const paths = (files: any[]) => files.map((f) => f.path);
  it('Web(canvas) 工程不含任何 design/gamedev-skills（零污染）', () => {
    const f = c2({ manifest: base });
    expect(paths(f).filter((p) => p.startsWith('design/gamedev-skills/'))).toHaveLength(0);
    expect(f.find((x: any) => x.path === 'design/skills.md')!.content).not.toContain('本引擎专项技能');
  });
  it('Unity 工程落 unity 引擎专项 + skills.md 追加本引擎段', () => {
    const f = un({ manifest: { ...base, runtime: 'external-unity', engine: 'unity' } });
    const eng = paths(f).filter((p) => p.startsWith('design/gamedev-skills/'));
    expect(eng.length).toBeGreaterThan(0);
    expect(paths(f)).toContain('ProjectSettings/ProjectVersion.txt');
    expect(paths(f)).toContain('Assets/Scripts/GameMain.cs');
    expect(f.find((x: any) => x.path === 'design/skills.md')!.content).toContain('本引擎专项技能（unity）');
    expect(f.find((x: any) => x.path === 'design/skills.md')!.content).not.toContain('（godot）');
  });
  it('Godot 工程落 godot 专项（数量远多于 unity），与 unity 互不串', () => {
    const g = gd({ manifest: { ...base, runtime: 'external-godot', engine: 'godot' } });
    const u = un({ manifest: { ...base, runtime: 'external-unity', engine: 'unity' } });
    const ng = paths(g).filter((p) => p.startsWith('design/gamedev-skills/')).length;
    const nu = paths(u).filter((p) => p.startsWith('design/gamedev-skills/')).length;
    expect(ng).toBeGreaterThan(nu);
    expect(paths(g).some((p) => p.includes('unity-'))).toBe(false);
  });
  it('Unreal 工程有 .uproject 与 unreal 专项', () => {
    const f = ue({ manifest: { ...base, runtime: 'external-unreal', engine: 'unreal' } });
    expect(paths(f).some((p) => p.endsWith('.uproject'))).toBe(true);
    expect(paths(f).filter((p) => p.startsWith('design/gamedev-skills/')).length).toBeGreaterThan(0);
  });
});

describe('岗位工具面白名单对账（防「加了工具没人能用」）', () => {
  const toolsSrc = readFileSync(path.resolve(__dirname, '../src/plugins/game-studio/tools.ts'), 'utf8');
  const seedSrc = readFileSync(path.resolve(__dirname, '../src/plugins/game-studio/seed.ts'), 'utf8');
  const registered = new Set([...toolsSrc.matchAll(/name:\s*'([a-z0-9_]+)'/g)].map((m) => m[1]));
  const bound = new Set([...seedSrc.matchAll(/gameTool\('([a-z0-9_]+)'\)/g)].map((m) => m[1]));

  it('seed 里绑的每个工具都真实注册过（拼错 id = 岗位永远调不到）', () => {
    expect([...bound].filter((n) => !registered.has(n))).toEqual([]);
  });
  it('注册的每个工具都至少被一个岗位绑定（否则是死接口）', () => {
    expect([...registered].filter((n) => !bound.has(n))).toEqual([]);
  });
  it('素材登记/审计/Steam 预检三个新接口已接线', () => {
    for (const n of ['game_asset_register', 'game_asset_audit', 'game_steam_build_check']) {
      expect(registered.has(n)).toBe(true);
      expect(bound.has(n)).toBe(true);
    }
  });
  it('DB 侧 AI 披露审计有写入口（registerGameAsset 被工具调用，否则闸门永为空）', () => {
    expect(toolsSrc).toContain('registerGameAsset(');
    expect(toolsSrc).toContain('listGameAssetsMissingAiDisclosure(');
  });
});