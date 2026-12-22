import { describe, expect, it } from 'vitest';
import {
  apiResponseError,
  layoutCodeGraph,
  pendingChangeSummary,
  pendingChangeText,
  type CodeGraphPayload,
} from './codeGraphPanelModel';

describe('CodeGraph 面板模型', () => {
  it('全 0 pendingChanges 不生成待同步提示', () => {
    expect(pendingChangeSummary({ added: 0, modified: 0, removed: 0 }).total).toBe(0);
    expect(pendingChangeText({ added: 0, modified: 0, removed: 0 })).toBe('');
    expect(pendingChangeSummary(null).total).toBe(0);
  });

  it('有改动时展示新增、修改、删除明细', () => {
    expect(pendingChangeSummary({ added: 2, modified: 5, removed: 1 })).toEqual({
      added: 2,
      modified: 5,
      removed: 1,
      total: 8,
    });
    expect(pendingChangeText({ added: 2, modified: 5, removed: 1 }))
      .toBe('待同步：新增 2 · 修改 5 · 删除 1');
  });

  it('同步接口返回错误时优先透出真实原因', () => {
    expect(apiResponseError({ error: '权限不足', status: 400 }, '同步失败')).toBe('权限不足');
    expect(apiResponseError({ data: { ok: false, error: 'codegraph 超时' } }, '同步失败'))
      .toBe('codegraph 超时');
    expect(apiResponseError({ data: { ok: true } }, '同步失败')).toBe('');
  });

  it('符号图谱生成调用方、中心、被调用方三组位置和边', () => {
    const graph: CodeGraphPayload = {
      mode: 'symbol',
      focusLabel: 'doSync',
      focusFilePath: 'src/panel.ts',
      totalNodes: 3,
      totalEdges: 2,
      truncated: false,
      nodes: [
        { id: 'caller', label: 'buttonClick', kind: 'function', filePath: 'src/a.ts', line: 1, role: 'caller' },
        { id: 'focus', label: 'doSync', kind: 'function', filePath: 'src/panel.ts', line: 2, role: 'focus' },
        { id: 'callee', label: 'apiPost', kind: 'function', filePath: 'src/api.ts', line: 3, role: 'callee' },
      ],
      edges: [
        { id: 'e1', source: 'caller', target: 'focus', kind: 'calls', label: '调用' },
        { id: 'e2', source: 'focus', target: 'callee', kind: 'calls', label: '调用' },
        { id: 'missing', source: 'focus', target: 'not-in-list', kind: 'calls', label: '调用' },
      ],
    };
    const layout = layoutCodeGraph(graph);
    expect(layout.nodes).toHaveLength(3);
    expect(layout.edges).toHaveLength(2);
    const byId = Object.fromEntries(layout.nodes.map((node) => [node.id, node]));
    expect(byId.caller.position.x).toBeLessThan(byId.focus.position.x);
    expect(byId.callee.position.x).toBeGreaterThan(byId.focus.position.x);
    expect(byId.focus.position.y).toBeLessThan(byId.caller.position.y);
  });
});
