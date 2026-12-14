// @vitest-environment jsdom
/**
 * DiffHub 集成冒烟（2026-12-14）：
 *   · 文本对：/diff/compare(text) → 右侧渲染 DiffTextPane；「全部接受」→ 确认后
 *     调 /diff/merge，且**带 baseText / incomingText / hunks / baseline**（写回契约）；
 *   · 目录对：/diff/compare(dir) → 中栏 DirDiffTable，自动打开第一条 → /diff/file 带 aRoot/bRoot/rel。
 *
 * 网络全 mock（只 mock api 客户端）；ElMessageBox.confirm 打成直接确认，避免真弹窗。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus, { ElMessageBox } from 'element-plus';
import DiffHub from './DiffHub.vue';
import { api } from '../api/client';

const state = vi.hoisted(() => ({
  compare: null as unknown,
  file: null as unknown,
}));

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(async (p: string) => {
      if (p.startsWith('/diff/stat')) return { data: { path: 'x', exists: true, isDir: false, size: 10 } };
      if (p.startsWith('/diff/raw')) return { data: { ok: true, base64: '' } };
      return { data: {} };
    }),
    post: vi.fn(async (p: string) => {
      if (p === '/diff/compare') return { data: state.compare };
      if (p === '/diff/file') return { data: state.file };
      return {
        data: { ok: true, path: 'C:/a.txt', encoding: 'utf-8', encodingLabel: 'UTF-8', bytes: 1, size: 1, mtime: 1 },
      };
    }),
  },
}));

const post = vi.mocked(api.post);

const TEXT_RESULT = {
  mode: 'text',
  binary: false,
  a: { path: 'C:/a.txt', exists: true, size: 11, mtimeMs: 1, binary: false, text: 'alpha\nbeta\n', encoding: 'utf-8', encodingLabel: 'UTF-8' },
  b: { path: 'C:/b.txt', exists: true, size: 11, mtimeMs: 1, binary: false, text: 'alpha\nBETA\n', encoding: 'utf-8', encodingLabel: 'UTF-8' },
  stat: { added: 1, deleted: 1, truncated: false },
};

const DIR_RESULT = {
  mode: 'dir',
  summary: { added: 0, removed: 0, modified: 2, unchanged: 0, total: 2 },
  entries: [
    { rel: 'a.txt', status: 'modified', aSize: 11, bSize: 11 },
    { rel: 'b.txt', status: 'modified', aSize: 11, bSize: 11 },
  ],
  truncated: false,
  aRoot: 'C:/dir-a',
  bRoot: 'C:/dir-b',
};

const FILE_RESULT = {
  binary: false,
  a: { path: 'C:/dir-a/a.txt', exists: true, size: 11, mtimeMs: 1, binary: false, text: 'one\n' },
  b: { path: 'C:/dir-b/a.txt', exists: true, size: 11, mtimeMs: 1, binary: false, text: 'two\n' },
  stat: { added: 1, deleted: 1, truncated: false },
};

let app: App | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
  post.mockClear();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function mountHub(): HTMLDivElement {
  localStorage.setItem('yz_diff_hub_a', 'C:/a.txt');
  localStorage.setItem('yz_diff_hub_b', 'C:/b.txt');
  localStorage.setItem('yz_diff_hub_threeway', '0');
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({ render: () => h(DiffHub) });
  app.use(createPinia());
  app.use(ElementPlus);
  app.mount(host);
  return host;
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  const btn = Array.from(root.querySelectorAll('button'))
    .find((b) => (b.textContent || '').replace(/\s+/g, '').includes(text));
  if (!btn) throw new Error(`找不到按钮：${text}`);
  return btn as HTMLButtonElement;
}

/** 选项条里的某个 el-checkbox（按标签文字找，点它的原生 input 触发 v-model） */
function checkboxByText(root: ParentNode, text: string): HTMLInputElement {
  const label = Array.from(root.querySelectorAll('.dh-options .el-checkbox'))
    .find((el) => (el.textContent || '').replace(/\s+/g, '').includes(text));
  const input = label?.querySelector('input[type="checkbox"]');
  if (!(input instanceof HTMLInputElement)) throw new Error(`找不到选项：${text}`);
  return input;
}

describe('DiffHub：文本对比与写回契约', () => {
  it('★ 文本对 → DiffTextPane；全部接受 → /diff/merge 带 baseline 与 hunks', async () => {
    state.compare = TEXT_RESULT;
    const root = mountHub();
    await flush();

    buttonByText(root, '开始对比').click();
    await flush();

    expect(post).toHaveBeenCalledWith('/diff/compare', expect.objectContaining({
      a: { path: 'C:/a.txt' },
      b: { path: 'C:/b.txt' },
      mode: 'auto',
    }));
    expect(document.querySelector('.cm-mergeView'), 'DiffTextPane 未渲染出 MergeView').toBeTruthy();

    // 确认框直接放行
    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never);

    buttonByText(root, '全部接受').click();
    await flush();

    const mergeCall = post.mock.calls.find(([p]) => p === '/diff/merge');
    expect(mergeCall, '未调用 /diff/merge').toBeTruthy();
    const body = mergeCall![1] as {
      baseText: string;
      incomingText: string;
      hunks: Array<{ newStart: number; newEnd: number }>;
      path: string;
      baseline: string;
    };
    expect(body.baseText).toBe('alpha\nbeta\n');
    expect(body.incomingText).toBe('alpha\nBETA\n');
    expect(body.path).toBe('C:/a.txt');
    // 覆盖写回必须带基线（后端据此判 409）
    expect(body.baseline).toBe('alpha\nbeta\n');
    expect(Array.isArray(body.hunks) && body.hunks.length).toBe(1);
    expect(body.hunks[0].newStart).toBe(2);
  });

  it('★ 目录对 → DirDiffTable；自动打开第一条要带 aRoot/bRoot/rel', async () => {
    state.compare = DIR_RESULT;
    state.file = FILE_RESULT;
    const root = mountHub();
    await flush();

    buttonByText(root, '开始对比').click();
    await flush();

    expect(document.querySelector('.ddt'), 'DirDiffTable 未渲染').toBeTruthy();
    expect(document.querySelectorAll('.ddt-row').length, '应渲染两条条目').toBe(2);
    const fileCall = post.mock.calls.find(([p]) => p === '/diff/file');
    expect(fileCall, '目录模式应自动打开第一条（/diff/file）').toBeTruthy();
    expect(fileCall![1]).toEqual({ aRoot: 'C:/dir-a', bRoot: 'C:/dir-b', rel: 'a.txt' });
  });
});

describe('DiffHub：体验契约（键盘 / 选项 / 写回刷新）', () => {
  it('Ctrl/⌘ + Enter 触发对比，并记住最近来源（只存 {ref, at}）', async () => {
    state.compare = TEXT_RESULT;
    mountHub();
    await flush();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await flush();

    expect(post).toHaveBeenCalledWith('/diff/compare', expect.objectContaining({
      a: { path: 'C:/a.txt' },
      b: { path: 'C:/b.txt' },
    }));

    const recent = JSON.parse(localStorage.getItem('yz_diff_hub_recent_a') || '[]') as Array<{
      ref: { path?: string };
      at?: number;
    }>;
    expect(recent[0]?.ref?.path).toBe('C:/a.txt');
    expect(typeof recent[0]?.at).toBe('number');
    // 正文不入 localStorage：最近记录里不该出现 text 正文
    expect(JSON.stringify(recent)).not.toContain('alpha');
  });

  it('文本模式改选项不自动重跑，但给出「选项已改」提示', async () => {
    state.compare = TEXT_RESULT;
    const root = mountHub();
    await flush();

    buttonByText(root, '开始对比').click();
    await flush();
    expect(post.mock.calls.filter(([p]) => p === '/diff/compare').length).toBe(1);

    checkboxByText(root, '忽略空白').click();
    await flush();
    await sleep(400);
    await flush();

    expect(post.mock.calls.filter(([p]) => p === '/diff/compare').length, '文本模式不应自动重跑').toBe(1);
    expect(root.textContent).toContain('选项已改');
  });

  it('目录模式改选项 300ms 后自动重跑（保留来源与选项）', async () => {
    state.compare = DIR_RESULT;
    state.file = FILE_RESULT;
    const root = mountHub();
    await flush();

    buttonByText(root, '开始对比').click();
    await flush();
    expect(post.mock.calls.filter(([p]) => p === '/diff/compare').length).toBe(1);

    checkboxByText(root, '忽略空白').click();
    await flush();
    await sleep(420);
    await flush();

    const compareCalls = post.mock.calls.filter(([p]) => p === '/diff/compare');
    expect(compareCalls.length, '目录模式应自动重跑一次').toBe(2);
    expect((compareCalls[1][1] as { options: { ignoreWhitespace: boolean } }).options.ignoreWhitespace).toBe(true);
  });

  it('目录里写回后自动刷新，并停在写回的那条条目（不被甩回第一条）', async () => {
    state.compare = DIR_RESULT;
    state.file = FILE_RESULT;
    const root = mountHub();
    await flush();

    buttonByText(root, '开始对比').click();
    await flush();

    // 选中第二条（b.txt）——回车/双击它的行
    const rows = root.querySelectorAll('.ddt-row');
    expect(rows.length).toBe(2);
    rows[1].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();
    expect((post.mock.calls.filter(([p]) => p === '/diff/file').pop()![1] as { rel: string }).rel).toBe('b.txt');

    vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never);
    buttonByText(root, '全部接受').click();
    await flush();
    await flush();

    const compareCalls = post.mock.calls.filter(([p]) => p === '/diff/compare');
    expect(compareCalls.length, '写回后应自动重跑对比').toBeGreaterThanOrEqual(2);
    const lastFileCall = post.mock.calls.filter(([p]) => p === '/diff/file').pop();
    expect(lastFileCall, '刷新后应重新打开条目').toBeTruthy();
    expect((lastFileCall![1] as { rel: string }).rel, '刷新后应停在写回的那条').toBe('b.txt');
  });
});
