import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  locateSelfEvolutionSources,
  normalizeSelfEvolutionSignals,
  resolveSelfEvolutionSourceRoot,
} from '../src/services/self-evolution-locator.js';
import {
  drainRuntimeContextUpdates,
  formatRuntimeContextUpdates,
  pushRuntimeContextUpdate,
  type RuntimeContextUpdate,
} from '../src/services/runtime-context.js';

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-self-evo-'));
  tempDirs.push(root);
  fs.mkdirSync(path.join(root, 'packages', 'ui', 'src', 'components', 'chat'), { recursive: true });
  fs.mkdirSync(path.join(root, 'packages', 'ui', 'src', 'views'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps', 'server', 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'packages', 'ui', 'src', 'components', 'chat', 'ChatSidebar.vue'), [
    '<template>',
    '  <aside data-yz-id="chat-sidebar" aria-label="任务侧栏">',
    '    <button title="新建任务">新建任务</button>',
    '  </aside>',
    '</template>',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'packages', 'ui', 'src', 'views', 'CodeWorkbench.vue'), [
    '<template>',
    '  <div data-yz-id="code-workbench">',
    '    <button aria-label="界面改进">界面改进</button>',
    '  </div>',
    '</template>',
  ].join('\n'));
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('self-evolution locator', () => {
  it('把稳定锚点和可见属性定位到具体源码行', () => {
    const root = makeTempRepo();
    const result = locateSelfEvolutionSources({
      repoRoot: root,
      snapshot: {
        page: { path: '/chat' },
        element: {
          tag: 'aside',
          text: '任务侧栏',
          attributes: {
            'data-yz-id': 'chat-sidebar',
            'aria-label': '任务侧栏',
          },
        },
      },
    });
    expect(result.candidates[0]).toMatchObject({
      file: 'packages/ui/src/components/chat/ChatSidebar.vue',
      line: 2,
      confidence: 'high',
    });
    expect(result.candidates[0].matched).toContain('dataYzId');
  });

  it('路由命中的视图文件获得加成，且敏感信号被剔除', () => {
    const root = makeTempRepo();
    const signals = normalizeSelfEvolutionSignals({
      page: { path: '/code' },
      element: {
        attributes: { 'data-yz-id': 'code-workbench', placeholder: 'api_key=secret' },
        text: '界面改进',
      },
    });
    expect(signals.some((item) => item.kind === 'placeholder')).toBe(false);
    expect(normalizeSelfEvolutionSignals({ element: { text: 'Token 用量' } }).some((item) => item.kind === 'text')).toBe(true);

    const result = locateSelfEvolutionSources({
      repoRoot: root,
      snapshot: {
        page: { path: '/code' },
        element: { attributes: { 'data-yz-id': 'code-workbench' } },
      },
    });
    expect(result.candidates[0].file).toBe('packages/ui/src/views/CodeWorkbench.vue');
    expect(result.candidates[0].score).toBeGreaterThan(120);
  });

  it('只接受显式且真实存在的源码根目录', () => {
    const root = makeTempRepo();
    expect(resolveSelfEvolutionSourceRoot([], { YZ_SELF_EVOLUTION_SOURCE: root } as NodeJS.ProcessEnv)).toBe(root);
    expect(resolveSelfEvolutionSourceRoot([], { YZ_SELF_EVOLUTION_SOURCE: path.join(root, 'missing') } as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('runtime context formatting', () => {
  it('把多条运行中更新合成一个系统上下文块', () => {
    const updates: RuntimeContextUpdate[] = [
      { id: 'c1', kind: 'emphasize-text', label: '接口约束', content: '保持旧 API', createdAt: 1 },
      { id: 'c2', kind: 'append-skill', label: '回归检查', content: '先跑定向测试', createdAt: 2 },
    ];
    const text = formatRuntimeContextUpdates(updates);
    expect(text).toContain('# 运行时上下文更新');
    expect(text).toContain('接口约束');
    expect(text).toContain('运行时 Skill 追加');
    expect(text).toContain('先跑定向测试');
  });

  it('任务内队列支持 clientId 幂等；消费后可再次强调，最多保留 12 条', () => {
    const state = { updates: [] as RuntimeContextUpdate[], keys: new Set<string>() };
    const first = pushRuntimeContextUpdate(state, {
      kind: 'emphasize-text',
      content: '保留旧 API',
      clientId: 'click-1',
    }, { id: 'ctx_1', now: 1 });
    const duplicate = pushRuntimeContextUpdate(state, {
      kind: 'emphasize-text',
      content: '保留旧 API',
      clientId: 'click-1',
    }, { id: 'ctx_2', now: 2 });
    expect(first.result).toMatchObject({ status: 'queued', updateId: 'ctx_1' });
    expect(duplicate.result.duplicate).toBe(true);
    expect(state.updates).toHaveLength(1);

    expect(drainRuntimeContextUpdates(state)).toHaveLength(1);
    expect(state.updates).toHaveLength(0);
    const again = pushRuntimeContextUpdate(state, {
      kind: 'emphasize-text',
      content: '保留旧 API',
    }, { id: 'ctx_3', now: 3 });
    expect(again.result.duplicate).toBeFalsy();

    for (let i = 0; i < 20; i += 1) {
      pushRuntimeContextUpdate(state, {
        kind: 'emphasize-text',
        content: `约束 ${i}`,
      });
    }
    expect(state.updates.length).toBeLessThanOrEqual(12);
  });
});
