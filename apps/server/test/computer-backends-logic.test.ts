import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  combineVerifyStatuses,
  evaluateElementPredicate,
  evaluateFilePredicate,
  evaluateProcessPredicate,
} from '../src/plugins/computer-backends/verify.js';
import {
  BackendError,
  normalizeBackendChoice,
  type BackendObservation,
  type BackendWindowHandle,
  type NativeDelegate,
} from '../src/plugins/computer-backends/types.js';
import { ComputerActionTrace } from '../src/plugins/computer-backends/trace.js';
import type { UiNode } from '../src/plugins/computer-ui.js';

function node(over: Partial<UiNode>): UiNode {
  return {
    ref: '', runtimeId: '', name: '', automationId: '', controlType: '', className: '',
    value: '', depth: 0, enabled: true, offscreen: false, keyboardFocusable: false,
    focused: false, x: 0, y: 0, width: 0, height: 0, ...over,
  } as UiNode;
}

function obs(over: Partial<BackendObservation>): BackendObservation {
  return {
    nodes: [], screenshot: null, elementsComplete: true, containsUntrustedRegion: false,
    truncated: false, coordinateFrame: 'window', createdAt: Date.now(), source: 'native', ...over,
  } as BackendObservation;
}

const handle: BackendWindowHandle = { window: { id: 'w1', app: 'app.exe', pid: 1234, title: 'T' }, pid: 1234 };

describe('normalizeBackendChoice', () => {
  it('maps aliases and falls back to native', () => {
    expect(normalizeBackendChoice('cua')).toBe('cua-driver');
    expect(normalizeBackendChoice('cua-driver')).toBe('cua-driver');
    expect(normalizeBackendChoice('AUTO')).toBe('auto');
    expect(normalizeBackendChoice('native')).toBe('native');
    expect(normalizeBackendChoice(undefined)).toBe('native');
    expect(normalizeBackendChoice('garbage')).toBe('native');
  });
});

describe('combineVerifyStatuses', () => {
  it('unknown dominates, then satisfied only when all pass', () => {
    const s = (status: 'satisfied' | 'unsatisfied' | 'unknown') => ({ index: 0, status, observed: {} });
    expect(combineVerifyStatuses([s('satisfied'), s('satisfied')])).toBe('satisfied');
    expect(combineVerifyStatuses([s('satisfied'), s('unknown')])).toBe('unknown');
    expect(combineVerifyStatuses([s('satisfied'), s('unsatisfied')])).toBe('unsatisfied');
  });
});

describe('evaluateElementPredicate', () => {
  it('satisfied when a matching ref exists', () => {
    const o = obs({ nodes: [node({ ref: 'tok-1', name: '保存', controlType: 'Button' })] });
    const r = evaluateElementPredicate({ kind: 'element', ref: 'tok-1', exists: true }, o);
    expect(r.status).toBe('satisfied');
  });

  it('absence over an incomplete walk is unknown, not satisfied', () => {
    const o = obs({ nodes: [], elementsComplete: false });
    const r = evaluateElementPredicate({ kind: 'element', nameContains: '缺失', exists: false }, o);
    expect(r.status).toBe('unknown');
    expect(r.unknownReason).toBe('incomplete_walk');
  });

  it('untrusted region makes absence unknown', () => {
    const o = obs({ nodes: [], containsUntrustedRegion: true });
    const r = evaluateElementPredicate({ kind: 'element', nameContains: 'x', exists: false }, o);
    expect(r.status).toBe('unknown');
    expect(r.unknownReason).toBe('untrusted_source');
  });
});

describe('evaluateFilePredicate', () => {
  it('satisfied for existing non-empty file inside allowed root', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-verify-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'hello');
    try {
      const r = await evaluateFilePredicate({ kind: 'file', path: file, exists: true, nonEmpty: true }, [dir]);
      expect(r.status).toBe('satisfied');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('path outside allowed roots is unknown', async () => {
    const r = await evaluateFilePredicate({ kind: 'file', path: '/etc/hosts', exists: true }, [os.tmpdir()]);
    expect(r.status).toBe('unknown');
    expect(r.unknownReason).toBe('path_outside_allowed_roots');
  });
});

describe('evaluateProcessPredicate', () => {
  const delegate: NativeDelegate = {
    listWindows: async () => [],
    screenshot: async () => null,
    uiTree: async () => ({ revision: '', nodes: [] }),
    act: async () => { throw new BackendError('unsupported_action', 'unused'); },
    processRunning: async () => true,
  };

  it('satisfied when running matches expectation', async () => {
    const r = await evaluateProcessPredicate(delegate, { kind: 'process', name: 'app', running: true });
    expect(r.status).toBe('satisfied');
    const r2 = await evaluateProcessPredicate(delegate, { kind: 'process', pid: 1, running: false });
    expect(r2.status).toBe('unsatisfied');
  });
});

describe('ComputerActionTrace.toDraft', () => {
  it('collapses a successful operation into rerunnable desktop steps and flags high-risk', () => {
    const trace = new ComputerActionTrace();
    const base = {
      handle,
      observation: obs({ nodes: [node({ ref: 'tok-1', name: '确定', controlType: 'Button' })] }),
      backend: 'cua-driver',
    };
    // step 1: element click
    trace.record('s1', {
      request: { kind: 'click', handle, effect: 'local_write', delivery: 'background', observation: base.observation, ref: 'tok-1', x: 10, y: 20 },
      result: { status: 'ok', delivery: 'background', route: 'uia-invoke', evidence: [] },
      observation: base.observation, backend: 'cua-driver', actionLabel: 'click',
    });
    // step 2: type text
    trace.record('s1', {
      request: { kind: 'type', handle, effect: 'local_write', delivery: 'background', observation: base.observation, text: 'hello' },
      result: { status: 'ok', delivery: 'background', evidence: [] },
      observation: base.observation, backend: 'cua-driver', actionLabel: 'type',
    });
    // step 3: a high-risk send that failed -> should be dropped, but risk still flagged
    trace.record('s1', {
      request: { kind: 'hotkey', handle, effect: 'external_send', delivery: 'foreground', observation: base.observation, keys: ['ctrl', 's'] },
      result: { status: 'failed', delivery: 'foreground', evidence: [] },
      observation: base.observation, backend: 'cua-driver', actionLabel: 'hotkey',
    });

    const { draft, notes } = trace.toDraft('s1', { name: '自动保存流程' });
    expect(draft.kind).toBe('desktop');
    const types = draft.steps.map((s) => s.type);
    // binds window, upgrades click to UIA, keeps the successful type
    expect(types).toContain('desktop.activateWindow');
    expect(types).toContain('desktop.click');
    expect(types).toContain('desktop.type');
    // failed action excluded
    expect(draft.steps.some((s) => s.type === 'desktop.press')).toBe(false);
    const click = draft.steps.find((s) => s.type === 'desktop.click') as { target?: { by?: string } };
    expect(click?.target?.by).toBe('uia');
    // high-risk note is produced
    expect(notes.join('\n')).toContain('高危');
  });

  it('empty trace yields no steps and a note', () => {
    const trace = new ComputerActionTrace();
    const { draft, notes } = trace.toDraft('none', { name: '空' });
    expect(draft.steps.length).toBe(0);
    expect(notes.join('\n')).toContain('没有可重跑');
  });
});
