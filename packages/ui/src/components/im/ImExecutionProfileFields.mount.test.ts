// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import ElementPlus from 'element-plus';
import ImExecutionProfileFields from './ImExecutionProfileFields.vue';
import { defaultImExecutionProfile, type ImExecutionProfileForm } from './execution-profile';

const tick = async () => {
  for (let i = 0; i < 4; i++) await nextTick();
};

function mount(): {
  host: HTMLElement;
  app: App;
  profile: { value: ImExecutionProfileForm };
} {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const profile = ref(defaultImExecutionProfile());
  const app = createApp({
    render: () => h(ImExecutionProfileFields as never, {
      modelValue: profile.value,
      'onUpdate:modelValue': (next: ImExecutionProfileForm) => { profile.value = next; },
      agents: [
        { id: 'a_default_assistant', name: '默认助手', type: 'harness', agent_kind: 'main' },
        { id: 'a_dev', name: '研发助手', type: 'harness', agent_kind: 'main' },
        { id: 'a_sub', name: '子智能体', type: 'harness', agent_kind: 'sub' },
        { id: 'a_flow', name: '工作流智能体', type: 'workflow', agent_kind: 'main' },
      ],
      models: [
        { id: 'm1', platformId: 'p1', modelId: 'deepseek-chat', alias: 'DeepSeek Chat', type: 'llm' },
      ],
      spaces: [{ id: 's1', name: 'ai-assistant', dirPath: 'D:/work/ai-assistant' }],
      platforms: [{ id: 'p1', name: 'DeepSeek' }],
    }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app, profile };
}

describe('ImExecutionProfileFields', () => {
  it('★ 展示执行的五个核心事实并解释新会话生效', async () => {
    const { host, app } = mount();
    await tick();
    expect(host.textContent).toContain('机器人执行配置');
    expect(host.textContent).toContain('执行模式');
    expect(host.textContent).toContain('智能体');
    expect(host.textContent).toContain('默认模型');
    expect(host.textContent).toContain('工作区');
    expect(host.textContent).toContain('工具权限');
    expect(host.textContent).toContain('/new');
    app.unmount();
  });

  it('★ 排队/插话是可选互斥状态，点击插话会回写配置', async () => {
    const { host, app, profile } = mount();
    await tick();
    const buttons = [...host.querySelectorAll('.execution-segment button')] as HTMLButtonElement[];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('aria-checked')).toBe('true');
    buttons[1].click();
    await tick();
    expect(profile.value.messagePolicy).toBe('steer');
    app.unmount();
  });

  it('★ 样式走应用主题/皮肤变量，不写死紫色皮肤', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = resolve(fileURLToPath(import.meta.url), '..');
    const source = readFileSync(resolve(here, 'ImExecutionProfileFields.vue'), 'utf8');
    expect(source).toContain('var(--skin-panel-bg');
    expect(source).toContain('var(--skin-input-bg');
    expect(source).toContain('var(--color-primary)');
    expect(source).not.toContain('#7c3aed');
  });
});
