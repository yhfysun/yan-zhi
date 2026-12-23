// 模型候选池解析测试（model-candidate-pools P0）。
//
// 钉住的契约（都是真实会踩的错法，不是凑数）：
//   1) 三层回退顺序：agent → agentPlatform（智能体平台）→ global → autoPool，按**槽位粒度**回退
//      （agent 只配 llm 没配 vision 时，vision 必须落到下一层，而不是整池放弃）
//   2) 槽位匹配：媒体模型（image/video cap）不能进 llm 池；vision 池只收带 vision 能力的 llm
//   3) 生效过滤：停用 / 隐藏（visible=0）/ 平台关闭（llm_enabled=0）的模型不进池，
//      且失效项**不阻断回退**（该层视为空，继续往下走）
//   4) ★ L2 是「智能体平台」层（所有智能体的默认池，存 app_config，**跨供应商可选**）。
//      「模型平台」（platform 表 = 百炼/agnes 这类大模型供应商）**不是**候选池的一层 ——
//      2026-10-13 按用户指正改（旧实现以 platform 表为 L2，逼用户按供应商拆配置）。
//   5) 兜底 autoPool：三层全空 = 全部生效模型按类型筛，is_default 优先（等价现状行为）
//   6) 去重保序 + 损坏 JSON 宽容 + user_id 隔离
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { openSqlite, type YzSqliteDb } from '../src/services/sqlite-driver.js';
import {
  matchesSlot,
  parsePoolsJson,
  sanitizeIds,
  resolvePool,
  readGlobalPools,
  readAgentPlatformPools,
  validateModelPools,
  selectSubAgentModelIdPriority,
} from '../src/services/model-pools.js';
import type { ModelPools } from '@yan-zhi/shared';

async function mkDb() {
  const { db } = await openSqlite(':memory:');
  db.exec(`
    CREATE TABLE platform (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT,
      protocol TEXT NOT NULL DEFAULT 'openai',
      llm_enabled INTEGER DEFAULT 1,
      model_pools_json TEXT,
      is_public INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE model (
      id TEXT PRIMARY KEY,
      platform_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      alias TEXT,
      type TEXT,
      context_window INTEGER,
      capabilities_json TEXT,
      description TEXT,
      enabled INTEGER DEFAULT 1,
      visible INTEGER DEFAULT 1,
      is_default INTEGER DEFAULT 0,
      priority INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER,
      is_public INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE agent (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      is_public INTEGER DEFAULT 0,
      model_pools_json TEXT
    );
    CREATE TABLE IF NOT EXISTS platform_api_key (id TEXT PRIMARY KEY, platform_id TEXT, user_id TEXT, api_key TEXT, label TEXT, fail_count INTEGER DEFAULT 0, last_fail_at INTEGER, enabled INTEGER DEFAULT 1, created_at INTEGER);
    CREATE TABLE model_health (
      user_id TEXT NOT NULL, model_id TEXT NOT NULL, platform_id TEXT NOT NULL,
      fail_count INTEGER NOT NULL DEFAULT 0, last_fail_at INTEGER, last_success_at INTEGER,
      cooldown_until INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, model_id)
    );
    CREATE TABLE app_config (key TEXT PRIMARY KEY, value TEXT);
  `);
  const insP = db.prepare('INSERT INTO platform (id, user_id, name, llm_enabled) VALUES (?, ?, ?, ?)');
  insP.run('agens-guest', 'guest', 'agnes', 1);
  insP.run('bailian', 'guest', '百炼', 1);
  insP.run('closed', 'guest', '已关平台', 0); // llm_enabled=0：整平台模型不可用
  insP.run('tokendead', 'guest', 'Token全停用平台', 1); // llm_enabled=1，但 Token 池全停用 → 候选面剔除
  const insKey = db.prepare(
    'INSERT INTO platform_api_key (id, platform_id, user_id, api_key, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  insKey.run('pak-dead', 'tokendead', 'guest', 'sk-expired', 0, 1); // 建过池但 enabled=0
  insKey.run('pak-alive', 'agens-guest', 'guest', 'sk-alive', 1, 1); // agnes 池有活 Token，不受影响
  const insM = db.prepare(
    'INSERT INTO model (id, platform_id, user_id, model_id, alias, type, capabilities_json, enabled, visible, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  // agnes 平台：2 个对话模型（flash 为默认）+ 1 个 vision + 1 个生图
  insM.run('agens-guest-agnes-3.0-flash', 'agens-guest', 'guest', 'agnes-3.0-flash', 'agnes 3.0 Flash', 'llm', '[]', 1, 1, 1, 100);
  insM.run('agens-guest-agnes-2.5-pro', 'agens-guest', 'guest', 'agnes-2.5-pro', 'agnes 2.5 Pro', 'llm', '[]', 1, 1, 0, 200);
  insM.run('agens-guest-agnes-vision', 'agens-guest', 'guest', 'agnes-vision', 'agnes Vision', 'llm', '["vision"]', 1, 1, 0, 300);
  insM.run('agens-guest-agnes-image-2.5', 'agens-guest', 'guest', 'agnes-image-2.5-flash', 'agnes Image', 'image', '["image"]', 1, 1, 0, 400);
  // 百炼平台：1 个对话模型（可与 agnes 的同 API 名，主键不同）
  insM.run('bailian-qwen-max', 'bailian', 'guest', 'qwen-max', 'Qwen Max', 'llm', '[]', 1, 1, 0, 500);
  // 失效样例：停用 / 隐藏 / 平台已关 / 别的用户
  insM.run('agens-guest-agnes-disabled', 'agens-guest', 'guest', 'agnes-disabled', '已停用', 'llm', '[]', 0, 1, 0, 600);
  insM.run('agens-guest-agnes-hidden', 'agens-guest', 'guest', 'agnes-hidden', '已隐藏', 'llm', '[]', 1, 0, 0, 700);
  insM.run('closed-ghost', 'closed', 'guest', 'ghost', '平台关闭', 'llm', '[]', 1, 1, 0, 800);
  insM.run('tokendead-m1', 'tokendead', 'guest', 'token-dead-m1', 'Token死了', 'llm', '[]', 1, 1, 0, 850);
  insM.run('other-model', 'agens-guest', 'other', 'other', '别人的', 'llm', '[]', 1, 1, 0, 900);
  return db;
}

function setAgentPools(db: YzSqliteDb, id: string, pools: ModelPools, userId = 'guest') {
  db.prepare('INSERT OR REPLACE INTO agent (id, user_id, is_public, model_pools_json) VALUES (?, ?, 0, ?)').run(
    id, userId, JSON.stringify(pools),
  );
}

function setAgentPlatformPools(db: YzSqliteDb, pools: ModelPools) {
  // ★ L2 是「智能体平台」层（所有智能体的默认池），存 app_config 单例，
  //   不是「模型平台」（platform 表）—— 后者是大模型供应商，语义不同（见 services/model-pools.ts 头注）。
  db.prepare("INSERT OR REPLACE INTO app_config (key, value) VALUES ('agent_platform_model_pools', ?)").run(JSON.stringify(pools));
}

function setGlobalPools(db: YzSqliteDb, pools: ModelPools) {
  db.prepare("INSERT OR REPLACE INTO app_config (key, value) VALUES ('model_pools', ?)").run(JSON.stringify(pools));
}

describe('matchesSlot · 槽位匹配判据', () => {
  it('llm：type=llm 且不带媒体能力', () => {
    expect(matchesSlot('llm', [], 'llm')).toBe(true);
    // 视觉对话模型（vision cap）也是对话模型，可进 llm 池（带图任务才需要切 vision 池）
    expect(matchesSlot('llm', ['vision', 'reasoning'], 'llm')).toBe(true);
    expect(matchesSlot('llm', ['image'], 'llm')).toBe(false);   // 带生图能力 → 专用模型，不进 llm 池
    expect(matchesSlot('llm', ['video'], 'llm')).toBe(false);
    expect(matchesSlot('image', ['image'], 'llm')).toBe(false);
  });

  it('vision：只收带 vision 能力的 llm', () => {
    expect(matchesSlot('llm', ['vision'], 'vision')).toBe(true);
    expect(matchesSlot('llm', [], 'vision')).toBe(false);
    expect(matchesSlot('image', ['image', 'vision'], 'vision')).toBe(false); // 生图模型不算视觉理解
  });

  it('image / video：type 命中或能力命中任一即可', () => {
    expect(matchesSlot('image', [], 'image')).toBe(true);
    expect(matchesSlot('llm', ['image'], 'image')).toBe(true);
    expect(matchesSlot('video', [], 'video')).toBe(true);
    expect(matchesSlot('llm', ['video'], 'video')).toBe(true);
    expect(matchesSlot('llm', [], 'image')).toBe(false);
    expect(matchesSlot('image', ['image'], 'video')).toBe(false);
  });

  it('type 为空按 llm 处理（存量数据宽容）', () => {
    expect(matchesSlot(null, [], 'llm')).toBe(true);
    expect(matchesSlot(null, ['image'], 'llm')).toBe(false);
  });
});

describe('parsePoolsJson / sanitizeIds · 容错与清洗', () => {
  it('损坏 JSON → {}，绝不抛错', () => {
    expect(parsePoolsJson('{不是 JSON')).toEqual({});
    expect(parsePoolsJson(null)).toEqual({});
    expect(parsePoolsJson('[]')).toEqual({}); // 数组不是合法池结构
  });

  it('去重保序，非字符串项丢弃', () => {
    expect(sanitizeIds(['b', 'a', 'b', '', 123, 'a ', 'c'])).toEqual(['b', 'a', 'c']);
  });

  it('未知槽位字段忽略，已知槽位保留', () => {
    const pools = parsePoolsJson('{"llm":["m1"],"bogus":["x"],"vision":["m2"]}');
    expect(pools.llm).toEqual(['m1']);
    expect(pools.vision).toEqual(['m2']);
    expect((pools as Record<string, unknown>).bogus).toBeUndefined();
  });
});

describe('resolvePool · 三层回退', () => {
  let db: YzSqliteDb;
  beforeEach(async () => { db = await mkDb(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); });

  // ★ 候选池三层与模型供应商无关：ctx 只需要 userId + agentId（L2 是应用级单例）
  const ctx = { userId: 'guest', agentId: 'a1' };

  it('三层全空 → autoPool 兜底：llm 池 = 全部生效对话模型，is_default 优先', () => {
    const pool = resolvePool(db, ctx, 'llm');
    // closed 平台 / 停用 / 隐藏 / 别人的 全部被生效过滤挡住；
    // vision 对话模型也是 llm（matchesSlot llm 只排除媒体能力），按 created_at DESC 排在后面
    expect(pool.map((e) => e.model.id)).toEqual([
      'agens-guest-agnes-3.0-flash', // is_default=1 优先
      'bailian-qwen-max',
      'agens-guest-agnes-vision',
      'agens-guest-agnes-2.5-pro',
    ]);
    expect(pool[0].source).toBe('auto');
  });

  it('autoPool vision 槽位只含 vision 模型；image 槽位只含生图模型', () => {
    expect(resolvePool(db, ctx, 'vision').map((e) => e.model.id)).toEqual(['agens-guest-agnes-vision']);
    expect(resolvePool(db, ctx, 'image').map((e) => e.model.id)).toEqual(['agens-guest-agnes-image-2.5']);
  });

  it('★ Token 池全停用的平台整平台从候选池剔除（候选面过滤，选了必失败不如不选）', () => {
    const ids = resolvePool(db, ctx, 'llm').map((e) => e.model.id);
    expect(ids).not.toContain('tokendead-m1');       // 建过池但全停用 → 大模型根本选不到
    expect(ids).toContain('agens-guest-agnes-3.0-flash'); // 有活 Token 的平台不受影响
    // 显式点名也一样被剔除（池配置里塞了也白塞）
    setAgentPools(db, 'a1', { llm: ['tokendead-m1', 'agens-guest-agnes-3.0-flash'] });
    expect(resolvePool(db, ctx, 'llm').map((e) => e.model.id)).toEqual(['agens-guest-agnes-3.0-flash']);
  });

  it('agent 层命中 → 直接用，保池内顺序', () => {
    setAgentPools(db, 'a1', { llm: ['bailian-qwen-max', 'agens-guest-agnes-3.0-flash'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['bailian-qwen-max', 'agens-guest-agnes-3.0-flash']);
    expect(pool.every((e) => e.source === 'agent')).toBe(true);
  });

  it('★ 健康优先：首选不变；其余候选把冷却/近期失败模型排到后面', () => {
    setAgentPools(db, 'a1', {
      llm: ['bailian-qwen-max', 'agens-guest-agnes-2.5-pro', 'agens-guest-agnes-3.0-flash'],
      routing: 'health',
    });
    const now = Date.now();
    const ins = db.prepare(
      `INSERT INTO model_health
        (user_id, model_id, platform_id, fail_count, last_fail_at, last_success_at, cooldown_until, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run('guest', 'bailian-qwen-max', 'bailian', 0, null, now, 0, null, now);
    ins.run('guest', 'agens-guest-agnes-2.5-pro', 'agens-guest', 2, now, now - 1, now + 60_000, '429', now);
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual([
      'bailian-qwen-max',
      'agens-guest-agnes-3.0-flash', // 未知健康分数高于冷却中的模型
      'agens-guest-agnes-2.5-pro',
    ]);
  });

  it('顺序优先不受健康表影响，严格保持用户配置', () => {
    setAgentPools(db, 'a1', {
      llm: ['agens-guest-agnes-2.5-pro', 'bailian-qwen-max'],
      routing: 'priority',
    });
    const now = Date.now();
    db.prepare(
      `INSERT INTO model_health
        (user_id, model_id, platform_id, fail_count, last_fail_at, last_success_at, cooldown_until, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('guest', 'agens-guest-agnes-2.5-pro', 'agens-guest', 3, now, null, now + 60_000, '429', now);
    expect(resolvePool(db, ctx, 'llm').map((e) => e.model.id))
      .toEqual(['agens-guest-agnes-2.5-pro', 'bailian-qwen-max']);
  });

  it('★ 自动兜底先看模型优先级，再保持默认模型顺序', () => {
    db.prepare('UPDATE model SET priority = 80 WHERE id = ?').run('bailian-qwen-max');
    const pool = resolvePool(db, { userId: 'guest' }, 'llm');
    expect(pool[0].model.id).toBe('bailian-qwen-max');
    expect(pool[0].source).toBe('auto');
    expect(pool.slice(1).map((e) => e.model.id)).toContain('agens-guest-agnes-3.0-flash');
  });

  it('★ 模型优先级路由：冷却沉底，再按 priority 降序，同级时稳定模型优先', () => {
    setAgentPools(db, 'a1', {
      llm: [
        'agens-guest-agnes-vision',
        'agens-guest-agnes-2.5-pro',
        'bailian-qwen-max',
        'agens-guest-agnes-3.0-flash',
      ],
      routing: 'modelPriority',
    });
    db.prepare('UPDATE model SET priority = 50 WHERE id = ?').run('agens-guest-agnes-2.5-pro');
    db.prepare('UPDATE model SET priority = 50 WHERE id = ?').run('agens-guest-agnes-3.0-flash');
    db.prepare('UPDATE model SET priority = -10 WHERE id = ?').run('bailian-qwen-max');
    db.prepare('UPDATE model SET priority = 100 WHERE id = ?').run('agens-guest-agnes-vision');
    const now = Date.now();
    const ins = db.prepare(
      `INSERT INTO model_health
        (user_id, model_id, platform_id, fail_count, last_fail_at, last_success_at,
         cooldown_until, last_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run('guest', 'agens-guest-agnes-3.0-flash', 'agens-guest', 0, null, now, 0, null, now);
    ins.run('guest', 'agens-guest-agnes-vision', 'agens-guest', 2, now, now - 1, now + 60_000, '429', now);
    expect(resolvePool(db, ctx, 'llm').map((e) => e.model.id)).toEqual([
      'agens-guest-agnes-3.0-flash',
      'agens-guest-agnes-2.5-pro',
      'bailian-qwen-max',
      'agens-guest-agnes-vision',
    ]);
  });

  it('★ 按槽位粒度回退：agent 只配 llm，vision 落到 autoPool（不整池放弃）', () => {
    setAgentPools(db, 'a1', { llm: ['bailian-qwen-max'] });
    const llmPool = resolvePool(db, ctx, 'llm');
    expect(llmPool.map((e) => e.model.id)).toEqual(['bailian-qwen-max']);
    const visionPool = resolvePool(db, ctx, 'vision');
    expect(visionPool.map((e) => e.model.id)).toEqual(['agens-guest-agnes-vision']);
    expect(visionPool[0].source).toBe('auto');
  });

  it('agent 层全失效（引用已停用模型）→ 回落智能体平台层', () => {
    setAgentPools(db, 'a1', { llm: ['agens-guest-agnes-disabled'] });
    setAgentPlatformPools(db, { llm: ['agens-guest-agnes-2.5-pro'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['agens-guest-agnes-2.5-pro']);
    expect(pool[0].source).toBe('agentPlatform');
  });

  it('★ 智能体平台层跨供应商可选：不同平台的模型都能进（不再限定单平台）', () => {
    // 旧实现以 platform 表为 L2，会把这个池里"不属于本平台"的条目当失效项剔掉；
    // 新语义下 L2 是"所有智能体的默认池"，跨供应商正是它的用途。
    setAgentPlatformPools(db, { llm: ['bailian-qwen-max', 'agens-guest-agnes-2.5-pro'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['bailian-qwen-max', 'agens-guest-agnes-2.5-pro']);
    expect(pool.every((e) => e.source === 'agentPlatform')).toBe(true);
  });

  it('agent 与智能体平台都空 → 落全局层', () => {
    setGlobalPools(db, { llm: ['agens-guest-agnes-2.5-pro', 'bailian-qwen-max'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['agens-guest-agnes-2.5-pro', 'bailian-qwen-max']);
    expect(pool[0].source).toBe('global');
  });

  it('智能体平台层配置了但该槽位为空 → 跳过该层落全局（槽位粒度）', () => {
    setAgentPlatformPools(db, { image: ['agens-guest-agnes-image-2.5'] }); // 只配了 image
    setGlobalPools(db, { llm: ['bailian-qwen-max'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['bailian-qwen-max']);
    expect(pool[0].source).toBe('global');
  });

  it('agent 配了错槽位模型（image 进 llm 池）→ 剔除后该层视为空，继续回退', () => {
    setAgentPools(db, 'a1', { llm: ['agens-guest-agnes-image-2.5'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool[0].source).toBe('auto');
  });

  it('去重保序：agent 池里同一模型出现两次只留首个', () => {
    setAgentPools(db, 'a1', { llm: ['bailian-qwen-max', 'bailian-qwen-max', 'agens-guest-agnes-3.0-flash'] });
    expect(resolvePool(db, ctx, 'llm').map((e) => e.model.id)).toEqual(['bailian-qwen-max', 'agens-guest-agnes-3.0-flash']);
  });

  it('user_id 隔离：池里引用别的用户的模型被剔除', () => {
    setAgentPools(db, 'a1', { llm: ['other-model'] });
    const pool = resolvePool(db, ctx, 'llm');
    expect(pool.map((e) => e.model.id)).not.toContain('other-model');
    expect(pool[0].source).toBe('auto');
  });

  it('agentId 指向不存在的智能体 → 跳过 L1（不报错）', () => {
    const pool = resolvePool(db, { userId: 'guest', agentId: 'ghost-agent' }, 'llm');
    expect(pool[0].source).toBe('auto');
  });

  it('无 agentId 上下文时跳过 L1（媒体生成等无 agent 场景）', () => {
    setAgentPools(db, 'a1', { llm: ['bailian-qwen-max'] });
    const pool = resolvePool(db, { userId: 'guest' }, 'llm');
    expect(pool[0].source).toBe('auto');
  });

  it('★ 无 agentId 时 L2 智能体平台层**仍生效**（它对所有智能体生效，本就不需要 agent 上下文）', () => {
    setAgentPools(db, 'a1', { llm: ['bailian-qwen-max'] }); // L1 只在有 agentId 时才读
    setAgentPlatformPools(db, { llm: ['agens-guest-agnes-2.5-pro'] });
    const pool = resolvePool(db, { userId: 'guest' }, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['agens-guest-agnes-2.5-pro']);
    expect(pool[0].source).toBe('agentPlatform');
  });

  it('公开智能体（is_public=1）的池对其他用户生效', () => {
    db.prepare('INSERT INTO agent (id, user_id, is_public, model_pools_json) VALUES (?, ?, 1, ?)').run(
      'pub-agent', 'other', JSON.stringify({ llm: ['bailian-qwen-max'] }),
    );
    const pool = resolvePool(db, { userId: 'guest', agentId: 'pub-agent' }, 'llm');
    expect(pool.map((e) => e.model.id)).toEqual(['bailian-qwen-max']);
  });
});

describe('L2 语义 = 智能体平台（不是模型平台）', () => {
  let db: YzSqliteDb;
  beforeEach(async () => { db = await mkDb(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); });

  it('★ source 只取 agent / agentPlatform / global / auto —— 不得出现旧名 platform', () => {
    // 旧实现 L2 叫 'platform'（读 platform 表）；改名后若残留旧名，前端按 source 展示会错位。
    // 这里从**实际返回值**里收 source（比读类型定义更实：类型退化了函数仍会照跑）。
    const rows = [
      ...resolvePool(db, { userId: 'guest', agentId: 'a1' }, 'llm'),
      ...resolvePool(db, { userId: 'guest' }, 'image'),
    ];
    const sources = new Set(rows.map((e) => e.source));
    expect(sources.has('platform' as any), 'source 仍是旧名 platform（L2 没改干净）').toBe(false);
    for (const s of sources) {
      expect(['agent', 'agentPlatform', 'global', 'auto']).toContain(s);
    }
  });

  it('★ L2 存储键必须是 agent_platform_model_pools（不是 platform 表那套）', () => {
    setAgentPlatformPools(db, { llm: ['agens-guest-agnes-2.5-pro'] });
    const pool = resolvePool(db, { userId: 'guest', agentId: 'a1' }, 'llm');
    expect(pool[0].source).toBe('agentPlatform');
    // 同时断言：platform 表里写池**不生效**（证明确实不再读那一层）
    db.prepare("UPDATE platform SET model_pools_json = ? WHERE id = 'agens-guest'")
      .run(JSON.stringify({ image: ['agens-guest-agnes-image-2.5'] }));
    const img = resolvePool(db, { userId: 'guest', agentId: 'a1' }, 'image');
    expect(img.every((e) => e.source !== ('platform' as any)), 'platform 表的池仍被当成一层读了').toBe(true);
  });
});

describe('readGlobalPools / readAgentPlatformPools · 应用级两层读取', () => {
  let db: YzSqliteDb;
  beforeEach(async () => { db = await mkDb(); });
  afterEach(() => db.close());

  it('全局层：未配置 → {}；损坏 → {}', () => {
    expect(readGlobalPools(db)).toEqual({});
    db.prepare("INSERT INTO app_config (key, value) VALUES ('model_pools', '垃圾')").run();
    expect(readGlobalPools(db)).toEqual({});
  });

  it('★ 智能体平台层：未配置 → {}；损坏 → {}', () => {
    expect(readAgentPlatformPools(db)).toEqual({});
    db.prepare("INSERT INTO app_config (key, value) VALUES ('agent_platform_model_pools', '垃圾')").run();
    expect(readAgentPlatformPools(db)).toEqual({});
  });

  it('★ 两层互相独立：写其中一层不影响另一层（key 不同）', () => {
    db.prepare("INSERT INTO app_config (key, value) VALUES ('agent_platform_model_pools', ?)").run(
      JSON.stringify({ llm: ['bailian-qwen-max'] }),
    );
    expect(readAgentPlatformPools(db).llm).toEqual(['bailian-qwen-max']);
    expect(readGlobalPools(db)).toEqual({}); // 全局层仍是空
  });
});

describe('validateModelPools · 写入口校验（读宽容、写必须挡住错配）', () => {
  let db: YzSqliteDb;
  beforeEach(async () => { db = await mkDb(); });
  afterEach(() => db.close());

  it('合法池通过并规范化（去空项/非字符串项）', () => {
    const v = validateModelPools(db, 'guest', {
      llm: ['bailian-qwen-max', '', 'agens-guest-agnes-3.0-flash'],
      image: ['agens-guest-agnes-image-2.5'],
    });
    expect(v.ok).toBe(true);
    expect(v.pools!.llm).toEqual(['bailian-qwen-max', 'agens-guest-agnes-3.0-flash']);
  });

  it('合法 routing 原样保存，未知 routing 在写入口拒绝', () => {
    const health = validateModelPools(db, 'guest', { llm: ['bailian-qwen-max'], routing: 'health' });
    expect(health.ok).toBe(true);
    expect(health.pools?.routing).toBe('health');
    const modelPriority = validateModelPools(db, 'guest', {
      llm: ['bailian-qwen-max'], routing: 'modelPriority',
    });
    expect(modelPriority.ok).toBe(true);
    expect(modelPriority.pools?.routing).toBe('modelPriority');
    expect(validateModelPools(db, 'guest', { routing: 'random' }).ok).toBe(false);
  });

  it('★ 错槽位拒绝：image 模型进 llm 池 → 明确错误（不能到运行时才爆）', () => {
    const v = validateModelPools(db, 'guest', { llm: ['agens-guest-agnes-image-2.5'] });
    expect(v.ok).toBe(false);
    expect(v.error).toContain('agnes Image');
    expect(v.error).toContain('llm');
  });

  it('vision 池收普通 llm → 拒绝（缺 vision 能力）', () => {
    const v = validateModelPools(db, 'guest', { vision: ['bailian-qwen-max'] });
    expect(v.ok).toBe(false);
  });

  it('★ 拒绝文案必须点出「真正缺什么」，不能只说「类型是 llm」（用户实报困惑）', () => {
    // 真实场景：agnes 3.0 Flash 是 llm 类型，用户以为该能进 vision 池；缺的是 vision 能力。
    // 旧文案「模型「agnes 3.0 Flash」类型是 llm，不能加入 vision 候选池」自相矛盾（llm 正是 vision 池要求的类型）。
    const v = validateModelPools(db, 'guest', { vision: ['bailian-qwen-max'] });
    expect(v.ok).toBe(false);
    const err = (v as any).error as string;
    expect(err).toContain('能力');          // 点出缺的是能力
    expect(err).toMatch(/类型=/);           // 回显当前值，便于自查
    expect(err).toMatch(/能力=/);
  });

  it('越权引用（别的用户的模型）拒绝', () => {
    const v = validateModelPools(db, 'guest', { llm: ['other-model'] });
    expect(v.ok).toBe(false);
    expect(v.error).toContain('不存在或不属于当前用户');
  });

  it('不存在的模型 id 拒绝', () => {
    expect(validateModelPools(db, 'guest', { llm: ['ghost-id'] }).ok).toBe(false);
  });

  it('非对象 / 槽位值非数组拒绝；未知槽位字段忽略', () => {
    expect(validateModelPools(db, 'guest', []).ok).toBe(false);
    expect(validateModelPools(db, 'guest', 'llm').ok).toBe(false);
    expect(validateModelPools(db, 'guest', { llm: 'not-array' }).ok).toBe(false);
    const v = validateModelPools(db, 'guest', { llm: ['bailian-qwen-max'], bogus: ['x'] });
    expect(v.ok).toBe(true);
    expect((v.pools as Record<string, unknown>).bogus).toBeUndefined();
  });

  it('空对象通过（清空池 = 合法操作）', () => {
    const v = validateModelPools(db, 'guest', {});
    expect(v.ok).toBe(true);
    expect(v.pools).toEqual({});
  });
});

// ===== 子智能体模型选型优先级（model-candidate-pools，2026-10-15 用户规则）=====
// 钉死的契约：调用方指定 > 子智能体单模型绑定 > 父任务当前模型（对话模型）> 候选池首选。
// ★ 核心防回归：父任务模型（task.modelId）必须排在候选池（poolFirstId）之前。
//   旧的 bug 把池放父模型前 —— 一配池就无视父任务已验证可用的模型，子智能体挑到
//   通道不可用的模型而 401/503；这条测试就是保证「对话的模型用不了才用候选」不丢。
describe('selectSubAgentModelIdPriority · 子智能体选型优先级（父模型优先于候选池）', () => {
  it('调用方指定模型优先于一切', () => {
    expect(selectSubAgentModelIdPriority({
      callerModelId: 'caller', agentModelId: 'agent', parentModelId: 'parent', poolFirstId: 'pool',
    })).toBe('caller');
  });

  it('调用方没指定时，子智能体单模型绑定优先', () => {
    expect(selectSubAgentModelIdPriority({
      callerModelId: null, agentModelId: 'agent', parentModelId: 'parent', poolFirstId: 'pool',
    })).toBe('agent');
  });

  it('★ 父任务当前模型优先于候选池（这正是 401 bug 的反例）', () => {
    // 旧逻辑：... || poolFirst?.model.id || task.modelId → 配池就抢走父模型。
    // 新逻辑：父模型在池之前。
    expect(selectSubAgentModelIdPriority({
      callerModelId: null, agentModelId: null, parentModelId: 'parent', poolFirstId: 'pool',
    })).toBe('parent');
  });

  it('前三者都缺失才回退候选池首选', () => {
    expect(selectSubAgentModelIdPriority({
      callerModelId: null, agentModelId: null, parentModelId: null, poolFirstId: 'pool',
    })).toBe('pool');
  });

  it('全空返回 null（调用方需自行报错，而不是静默用错模型）', () => {
    expect(selectSubAgentModelIdPriority({
      callerModelId: null, agentModelId: null, parentModelId: null, poolFirstId: null,
    })).toBeNull();
  });

  it('空字符串视为缺失（与 `a || b` 短路语义一致）', () => {
    expect(selectSubAgentModelIdPriority({
      callerModelId: '', agentModelId: '', parentModelId: 'parent', poolFirstId: 'pool',
    })).toBe('parent');
  });
});
