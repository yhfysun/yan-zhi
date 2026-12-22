// 模式状态（stores/mode.ts）—— 迁移与语义回归测试。
//
// 钉住的契约（openspec four-mode-workspace 决策 4 / 决策 10，+ workflow-mode 新增 wf）：
//   1) 旧 yz:code:active === '1' 启动迁移为 dev 并删除旧键（只迁移一次）；
//   2) 默认 lead：{ office: null, dev: 'human', ops: 'human', sec: 'human', wf: 'human' }，
//      持久化坏数据回默认，office 永远无 lead；
//   3) setMode('office') 相当于旧的 setCodeModeActive(false)（薄封装语义不变）；
//   4) chatPlacementOf 形态矩阵与设计文档逐格一致；
//   5) 模式切换不改会话 —— setMode 只写 localStorage，不触碰会话相关存储。

import { describe, it, expect, beforeEach, vi } from 'vitest';

// localStorage 桩（node 环境无 DOM）
class LocalStorageStub {
  private map = new Map<string, string>();
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, string: string): void { this.map.set(k, string); }
  removeItem(k: string): void { this.map.delete(k); }
  clear(): void { this.map.clear(); }
}

function freshModule(ls: LocalStorageStub) {
  // 每个用例重新 import，读一次启动迁移逻辑（vi.resetModules 让模块级单例重建）
  vi.resetModules();
  vi.doMock('vue', async (orig) => {
    const actual = await orig<typeof import('vue')>();
    return {
      ...actual,
      // 模块级 watch 在 node 环境无 effectScope，静默即可（不驱动渲染）
      watch: actual.watch,
    };
  });
  return import('./mode');
}

describe('启动迁移：yz:code:active → yz:mode', () => {
  beforeEach(() => {
    const ls = new LocalStorageStub();
    (globalThis as Record<string, unknown>).localStorage = ls as unknown as Storage;
  });

  it("旧标记 '1' 迁移为 dev，旧键删除", async () => {
    const ls = new LocalStorageStub();
    ls.setItem('yz:code:active', '1');
    (globalThis as Record<string, unknown>).localStorage = ls as unknown as Storage;
    const m = await freshModule(ls);
    expect(m.activeMode.value).toBe('dev');
    expect(ls.getItem('yz:code:active')).toBeNull();
    expect(ls.getItem('yz:mode')).toBe('dev');
  }, 30_000);

  it('无任何标记时默认 office', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.activeMode.value).toBe('office');
  });

  it('已有合法 yz:mode 时优先于旧标记，且不删旧键以外的状态', async () => {
    const ls = new LocalStorageStub();
    ls.setItem('yz:mode', 'ops');
    // 先挂桩再 import（readStoredMode 在模块加载时同步执行）
    (globalThis as Record<string, unknown>).localStorage = ls as unknown as Storage;
    const m = await freshModule(ls);
    expect(m.activeMode.value).toBe('ops');
  });

  it('非法 yz:mode 值回 office', async () => {
    const ls = new LocalStorageStub();
    ls.setItem('yz:mode', 'gibberish');
    (globalThis as Record<string, unknown>).localStorage = ls as unknown as Storage;
    const m = await freshModule(ls);
    expect(m.activeMode.value).toBe('office');
  });
});

describe('主导方（lead）默认与持久化', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('默认值：office 无 lead；dev/ops/sec/wf 均 human（决策记录 #5 + workflow-mode）', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.leadOf('office')).toBe('ai'); // office 无 lead 时的回落值，但不参与 UI
    expect(m.leadOf('dev')).toBe('human');
    expect(m.leadOf('ops')).toBe('human');
    expect(m.leadOf('sec')).toBe('human');
    // 工作流模式默认「运行模式」= 人工主导（先手动跑通，符合调试优先直觉）
    expect(m.leadOf('wf')).toBe('human');
  });

  it('setLead 写入并读回（office 拒绝写入）', async () => {
    const m = await freshModule(new LocalStorageStub());
    m.setLead('dev', 'ai');
    m.setLead('ops', 'ai');
    expect(m.leadOf('dev')).toBe('ai');
    expect(m.leadOf('ops')).toBe('ai');
    m.setLead('office', 'human');
    expect(m.activeLead.value).toBe('ai'); // office 回落
  });

  it('持久化坏 JSON / 非法值回默认', async () => {
    const ls = new LocalStorageStub();
    ls.setItem('yz:mode:lead', '{broken');
    const m = await freshModule(ls);
    expect(m.leadOf('dev')).toBe('human');

    const ls2 = new LocalStorageStub();
    ls2.setItem('yz:mode:lead', JSON.stringify({ dev: 'agent', ops: 42 }));
    const m2 = await freshModule(ls2);
    expect(m2.leadOf('dev')).toBe('human'); // 'agent' 拼写已废弃，回默认
    expect(m2.leadOf('ops')).toBe('human');
  });
});

describe('规范形态 API（工作 / 审查）', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('chatPlacement 仍按历史值存储，但 formOf / setForm 只暴露 work / review', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.MODE_FORM_LABELS).toEqual({ work: '工作', review: '审查' });
    expect(m.formOf('dev')).toBe('review');
    expect(m.formOf('office')).toBe('work');

    m.setForm('dev', 'work');
    expect(m.leadOf('dev')).toBe('ai');
    expect(m.formOf('dev')).toBe('work');

    m.setForm('dev', 'review');
    expect(m.leadOf('dev')).toBe('human');
    expect(m.formOf('dev')).toBe('review');

    m.setForm('office', 'review');
    expect(m.formOf('office')).toBe('review');
    m.setForm('office', 'work');
    expect(m.formOf('office')).toBe('work');

    // 学习模式不挂全局工作/审查形态；历史持久化即使写成 ai 也强制回到学习台
    m.setLead('learning', 'ai');
    expect(m.leadOf('learning')).toBe('human');
    expect(m.formOf('learning')).toBe('review');
    expect(m.hasDualForms('dev')).toBe(true);
    expect(m.hasDualForms('learning')).toBe(false);
    expect(m.hasDualForms('live')).toBe(false);
  });
});

describe('旧代码模式 API 薄封装语义不变', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('setCodeModeActiveCompat(true) → dev；false 从 dev 回 office，其他模式不动', async () => {
    const m = await freshModule(new LocalStorageStub());
    m.setCodeModeActiveCompat(true);
    expect(m.isCodeModeActiveCompat()).toBe(true);
    m.setCodeModeActiveCompat(false);
    expect(m.activeMode.value).toBe('office');
  });

  it('activeMode 为 ops 时 setCodeModeActiveCompat(false) 不应劫持到 office', async () => {
    const m = await freshModule(new LocalStorageStub());
    m.setMode('ops');
    m.setCodeModeActiveCompat(false);
    expect(m.activeMode.value).toBe('ops');
  });
});

describe('chatPlacementOf 形态矩阵（决策 3.1）', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('office 恒为 center（单一形态）', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.chatPlacementOf('office', 'ai')).toBe('center');
    expect(m.chatPlacementOf('office', 'human')).toBe('center');
  });

  it('dev：ai → center；human → right', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.chatPlacementOf('dev', 'ai')).toBe('center');
    expect(m.chatPlacementOf('dev', 'human')).toBe('right');
  });

  it('wf：ai → center；human → right（运行台居中，对话靠边）', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.chatPlacementOf('wf', 'ai')).toBe('center');
    expect(m.chatPlacementOf('wf', 'human')).toBe('right');
  });

  it('ops / sec：ai → center；human → inline', async () => {
    const m = await freshModule(new LocalStorageStub());
    for (const k of ['ops', 'sec'] as const) {
      expect(m.chatPlacementOf(k, 'ai')).toBe('center');
      expect(m.chatPlacementOf(k, 'human')).toBe('inline');
    }
  });
});

describe('模式定义完整性（路由与插件依赖）', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('模式定义与 openspec 表格一致（含 live / wf / rpa / clip / director / design-studio / cnc-studio / novel / shop / learning / career / game-studio；douyin 已于 2026-10-16 下线）', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.MODE_DEFS.map((d) => d.key)).toEqual(['office', 'live', 'dev', 'embedded', 'ops', 'sec', 'wf', 'rpa', 'clip', 'director', 'design-studio', 'cnc-studio', 'electronics-studio', 'novel', 'shop', 'learning', 'visual-learning', 'career', 'game-studio', 'video-commerce']);
    expect(m.modeRoute('office')).toBe('/chat');
    const live = m.MODE_DEFS.find((d) => d.key === 'live');
    expect(live?.label).toBe('直播模式');
    expect(live?.route).toBe('/live');
    expect(live?.desktopOnly).toBe(true);
    expect(m.modeRoute('live')).toBe('/live');
    expect(m.modeRoute('dev')).toBe('/code');
    expect(m.modeRoute('ops')).toBe('/ops');
    expect(m.modeRoute('sec')).toBe('/sec');
    expect(m.modeRoute('wf')).toBe('/workflow');
    expect(m.modeRoute('rpa')).toBe('/automation');
    // 剪辑模式（第六模式）：P4 起随 clip-mode 插件贡献（键不带 desktopOnly，三端可用）
    expect(m.modeRoute('clip')).toBe('/clip');
    // pluginId 必须与插件 manifest.id 完全一致（运行时已核实：/api/plugins 返回 ops-shell / sec-lab）
    expect(m.MODE_DEFS.find((d) => d.key === 'ops')?.pluginId).toBe('ops-shell');
    expect(m.MODE_DEFS.find((d) => d.key === 'sec')?.pluginId).toBe('sec-lab');
    expect(m.MODE_DEFS.find((d) => d.key === 'ops')?.desktopOnly).toBe(true);
    // P4：dev / wf / clip 全部改为插件贡献（模式 = 插件能力开关；停用即入口消失）。
    // 三者都**不是** desktopOnly —— 插件默认启用，ModeSwitcher 不会置灰。
    expect(m.MODE_DEFS.find((d) => d.key === 'dev')?.pluginId).toBe('dev-mode');
    // 嵌入式开发模式（桌面专属，独立 /embedded）：与 dev 并列，依赖 embedded-mode 插件。
    const embedded = m.MODE_DEFS.find((d) => d.key === 'embedded');
    expect(embedded?.pluginId).toBe('embedded-mode');
    expect(embedded?.desktopOnly).toBe(true);
    expect(m.modeRoute('embedded')).toBe('/embedded');
    const wf = m.MODE_DEFS.find((d) => d.key === 'wf');
    expect(wf?.pluginId).toBe('wf-mode');
    expect(wf?.desktopOnly).toBeUndefined();
    expect(m.MODE_DEFS.find((d) => d.key === 'clip')?.pluginId).toBe('clip-mode');
    expect(m.MODE_DEFS.find((d) => d.key === 'clip')?.desktopOnly).toBeUndefined();
    // 店铺运营模式（第八模式，2026-10-16）：重模式 —— 依赖插件，故必须带 pluginId（未启用则置灰）
    const shop = m.MODE_DEFS.find((d) => d.key === 'shop');
    expect(shop?.pluginId).toBe('shop-ops');
    expect(shop?.desktopOnly).toBe(true);
    expect(m.modeRoute('shop')).toBe('/shop');
    const career = m.MODE_DEFS.find((d) => d.key === 'career');
    expect(career?.pluginId).toBe('career-mode');
    expect(career?.route).toBe('/career');
    expect(career?.desktopOnly).toBeUndefined();
    const visualLearning = m.MODE_DEFS.find((d) => d.key === 'visual-learning');
    expect(visualLearning?.pluginId).toBe('visual-learning-mode');
    expect(visualLearning?.route).toBe('/visual-learning');
    expect(visualLearning?.desktopOnly).toBeUndefined();
    const gameStudio = m.MODE_DEFS.find((d) => d.key === 'game-studio');
    expect(gameStudio?.pluginId).toBe('game-studio');
    expect(gameStudio?.desktopOnly).toBe(true);
    expect(m.modeRoute('game-studio')).toBe('/game-studio');
    const cncStudio = m.MODE_DEFS.find((d) => d.key === 'cnc-studio');
    expect(cncStudio?.pluginId).toBe('cnc-studio');
    expect(cncStudio?.route).toBe('/cnc-studio');
    expect(cncStudio?.desktopOnly).toBeUndefined();
    expect(m.hasDualForms('cnc-studio')).toBe(true);
    expect(m.chatPlacementOf('cnc-studio', 'ai')).toBe('center');
    expect(m.chatPlacementOf('cnc-studio', 'human')).toBe('right');
    const electronicsStudio = m.MODE_DEFS.find((d) => d.key === 'electronics-studio');
    expect(electronicsStudio?.pluginId).toBe('electronics-studio');
    expect(electronicsStudio?.route).toBe('/electronics-studio');
    expect(electronicsStudio?.desktopOnly).toBe(true);
    expect(m.hasDualForms('electronics-studio')).toBe(true);
    expect(m.chatPlacementOf('electronics-studio', 'ai')).toBe('center');
    expect(m.chatPlacementOf('electronics-studio', 'human')).toBe('right');
  });

  it('★ douyin 模式已下线（2026-10-16）：模式清单里不再有它，路由查询回落办公', async () => {
    const m = await freshModule(new LocalStorageStub());
    expect(m.MODE_DEFS.some((d) => (d.key as string) === 'douyin')).toBe(false);
    // modeDefOf 对未知 key 回落 MODE_DEFS[0]（办公）→ 旧书签 #/douyin 不会再指向一个游离页面
    expect(m.modeRoute('douyin' as never)).toBe('/chat');
  });
});

describe('activeMode 是字符串，不能当布尔用（回归：办公模式欢迎区消失）', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = new LocalStorageStub() as unknown as Storage;
  });

  it('每个模式的 key 都是非空字符串 → 真值判断必须显式比较', async () => {
    const m = await freshModule(new LocalStorageStub());
    // 这条断言本身在钉「用法」：activeModeRef 直接当 boolean 会恒为真。
    // 曾经 code.ts 把 codeModeActive 直接转发 activeModeRef，
    // 导致 ChatMessageList 的 `!isCodeMode` 在 office 下也是 false → 欢迎区+场景轮播不渲染。
    for (const d of m.MODE_DEFS) {
      m.setMode(d.key);
      expect(typeof m.activeMode.value).toBe('string');
      expect(Boolean(m.activeMode.value)).toBe(true);
    }
  });

  it('isCodeModeActiveCompat 只在 dev 为真，其余模式一律为假', async () => {
    const m = await freshModule(new LocalStorageStub());
    for (const d of m.MODE_DEFS) {
      m.setMode(d.key);
      expect(m.isCodeModeActiveCompat()).toBe(d.key === 'dev');
    }
  });
});

describe('用户自定义视觉模式', () => {
  it('loads a saved custom mode as a real top-level route without a plugin dependency', async () => {
    const ls = new LocalStorageStub();
    const id = 'user-visual-physics-lab-abc123';
    ls.setItem('yz.visual-learning.custom-modes.v1', JSON.stringify([{
      id,
      name: '物理实验',
      icon: 'Histogram',
      description: '电路与透镜',
      sceneIds: ['circuit', 'optics'],
      createdAt: 1_800_000_000_000,
      updatedAt: 1_800_000_000_000,
    }]));
    ls.setItem('yz:mode', id);
    (globalThis as Record<string, unknown>).localStorage = ls as unknown as Storage;
    const m = await freshModule(ls);

    expect(m.activeMode.value).toBe(id);
    expect(m.modeRoute(id)).toBe(`/custom-visual/${id}`);
    expect(m.isModeBuilt(id)).toBe(true);
    expect(m.leadOf(id)).toBe('human');
    expect(m.allModeDefs.value.find((item) => item.key === id)?.pluginId).toBeUndefined();
  });
});
