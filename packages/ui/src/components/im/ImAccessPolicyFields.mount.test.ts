// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import ElementPlus from 'element-plus';
import ImAccessPolicyFields from './ImAccessPolicyFields.vue';
import { defaultImAccessPolicy, type ImAccessPolicyForm } from './execution-profile';

const tick = async () => {
  for (let i = 0; i < 4; i++) await nextTick();
};

function mount(): {
  host: HTMLElement;
  app: App;
  policy: { value: ImAccessPolicyForm };
} {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const policy = ref(defaultImAccessPolicy());
  const app = createApp({
    render: () => h(ImAccessPolicyFields as never, {
      modelValue: policy.value,
      'onUpdate:modelValue': (next: ImAccessPolicyForm) => { policy.value = next; },
      attempts: [{
        id: 'a1',
        senderId: 'ou_blocked',
        chatId: 'ou_blocked',
        reason: 'user_not_allowed',
        createdAt: Date.now(),
      }],
    }),
  });
  app.use(ElementPlus);
  app.mount(host);
  return { host, app, policy };
}

describe('ImAccessPolicyFields', () => {
  it('★ 默认展示白名单模式和群聊 @ 要求', async () => {
    const { host, app, policy } = mount();
    await tick();
    expect(host.textContent).toContain('访问控制');
    expect(host.textContent).toContain('白名单模式');
    expect(host.textContent).toContain('群聊必须 @ 机器人');
    expect(host.textContent).toContain('允许的命令');
    const section = host.querySelector('.access-policy') as HTMLElement;
    const heading = host.querySelector('.access-head h3') as HTMLElement;
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(policy.value.groupRequireMention).toBe(true);
    expect(policy.value.allowedCommands).toEqual(['*']);
    app.unmount();
  });

  it('★ 点击最近被拦截身份可直接加入对应白名单', async () => {
    const { host, app, policy } = mount();
    await tick();
    const button = host.querySelector('.access-attempt') as HTMLButtonElement;
    expect(button).toBeTruthy();
    button.click();
    await tick();
    expect(policy.value.allowedUsers).toContain('ou_blocked');
    app.unmount();
  });

  it('★ 使用皮肤变量而不是写死颜色', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = resolve(fileURLToPath(import.meta.url), '..');
    const source = readFileSync(resolve(here, 'ImAccessPolicyFields.vue'), 'utf8');
    expect(source).toContain('var(--skin-panel-bg');
    expect(source).toContain('var(--skin-input-bg');
    expect(source).toContain('var(--color-warning)');
    expect(source).toContain('v-model="policy.allowedCommands"');
  });
});
