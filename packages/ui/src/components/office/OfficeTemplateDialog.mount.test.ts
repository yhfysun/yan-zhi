// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, type App } from 'vue';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const mobile = ref(false);
const rootDir = ref('/workspace');
const createFromTemplate = vi.fn(async () => ({ ok: true, path: '/workspace/安全检查通知.docx', name: '安全检查通知.docx' }));
const listTemplates = vi.fn(async () => ({
  items: [
    {
      id: 'doc-gov-notice',
      kind: 'doc',
      name: '通知',
      category: '公文',
      summary: '适用于发布工作安排和内部执行要求。',
      tags: ['通知', '公文'],
      accent: '#9F1239',
      source: 'builtin',
      fields: [{ key: 'title', label: '通知标题', type: 'text', required: true }],
    },
    {
      id: 'workspace:report.docx',
      kind: 'doc',
      name: '部门周报',
      category: '工作区模板',
      summary: '工作区里的现成版式。',
      tags: ['工作区', '周报'],
      accent: '#2563EB',
      source: 'workspace',
      fields: [],
    },
  ],
  categories: ['公文', '工作区模板'],
}));

vi.mock('../../composables/useMobileShell', () => ({
  useMobileShell: () => mobile,
}));

vi.mock('../../composables/office/useWorkspaceFiles', () => ({
  useWorkspaceFiles: () => ({
    rootDir,
    listTemplates,
    createFromTemplate,
    targetDir: () => '/workspace/项目',
  }),
}));

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import OfficeTemplateDialog from './OfficeTemplateDialog.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function mountDialog() {
  host = document.createElement('div');
  document.body.appendChild(host);
  const visible = ref(false);
  const created = vi.fn();
  const aiGenerate = vi.fn();
  const Root = defineComponent({
    setup() {
      return () => h(OfficeTemplateDialog, {
        modelValue: visible.value,
        'onUpdate:modelValue': (value: boolean) => { visible.value = value; },
        onCreated: created,
        onAiGenerate: aiGenerate,
      });
    },
  });
  app = createApp(Root);
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    emits: ['update:modelValue', 'closed'],
    template: '<div v-if="modelValue" class="el-dialog-stub"><slot /></div>',
  }));
  app.component('ElIcon', defineComponent({
    template: '<span class="el-icon-stub"><slot /></span>',
  }));
  app.mount(host);
  return { visible, created, aiGenerate };
}

function setInput(el: Element | null, value: string): void {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) throw new Error('input not found');
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

afterEach(() => {
  app?.unmount();
  app = null;
  host?.remove();
  host = null;
  document.body.innerHTML = '';
  mobile.value = false;
  createFromTemplate.mockClear();
  listTemplates.mockClear();
});

describe('OfficeTemplateDialog', () => {
  it('打开后展示模板库，并可选择模板走直接填写生成', async () => {
    const { visible, created } = mountDialog();
    visible.value = true;
    await flush();
    await nextTick();

    expect(listTemplates).toHaveBeenCalledTimes(1);
    expect(host?.querySelectorAll('.otp-card')).toHaveLength(2);
    expect(host?.textContent).toContain('通知');
    expect(host?.textContent).toContain('工作区');

    (host?.querySelector('.otp-card') as HTMLButtonElement).click();
    await nextTick();
    expect(host?.textContent).toContain('AI 帮我写');
    expect(host?.textContent).toContain('直接填写');

    const directTab = [...(host?.querySelectorAll('.otp-mode-tabs button') || [])]
      .find((button) => button.textContent?.includes('直接填写')) as HTMLButtonElement;
    directTab.click();
    await nextTick();

    setInput(host?.querySelector('.otp-name-input input') || null, '安全检查通知');
    setInput(host?.querySelector('.otp-fields input') || null, '关于开展安全检查的通知');
    (host?.querySelector('.otp-foot .otp-btn.primary') as HTMLButtonElement).click();
    await flush();
    await nextTick();

    expect(createFromTemplate).toHaveBeenCalledWith(
      'doc-gov-notice',
      '安全检查通知',
      { title: '关于开展安全检查的通知' },
    );
    expect(created).toHaveBeenCalledWith('/workspace/安全检查通知.docx');
  });

  it('AI 模式会生成携带模板 ID 和执行规则的聊天需求', async () => {
    const { visible, aiGenerate } = mountDialog();
    visible.value = true;
    await flush();
    await nextTick();
    (host?.querySelector('.otp-card') as HTMLButtonElement).click();
    await nextTick();

    setInput(host?.querySelector('.otp-ai-use textarea') || null, '写一份下周安全检查通知，重点写时间和责任部门');
    await nextTick();
    (host?.querySelector('.otp-foot .otp-btn.primary') as HTMLButtonElement).click();

    expect(aiGenerate).toHaveBeenCalledTimes(1);
    const prompt = aiGenerate.mock.calls[0][0] as string;
    expect(prompt).toContain('doc-gov-notice');
    expect(prompt).toContain('office_template_list');
    expect(prompt).toContain('office_template_render');
    expect(prompt).toContain('写一份下周安全检查通知');
  });

  it('移动端使用全屏壳、触控尺寸和安全区底栏', async () => {
    mobile.value = true;
    const { visible } = mountDialog();
    visible.value = true;
    await flush();
    await nextTick();

    expect(host?.querySelector('.otp-shell.is-mobile')).toBeTruthy();
    expect(host?.querySelector('.otp-mobile-head')).toBeTruthy();
    const source = readFileSync(resolve(__dirname, 'OfficeTemplateDialog.vue'), 'utf8');
    expect(source).toContain(':fullscreen="mobileShell"');
    expect(source).toMatch(/@media \(max-width: 900px\)[\s\S]*\.otp-btn\s*\{[^}]*min-height:\s*44px/);
    expect(source).toContain('env(safe-area-inset-bottom');
    expect(source).toMatch(/\.otp-table-scroll\s*\{[^}]*overflow-x:\s*auto/);
    expect(source).toMatch(/@media \(max-width: 900px\)[\s\S]*\.otp-table-row\s*\{[^}]*min-width:/);
  });
});
