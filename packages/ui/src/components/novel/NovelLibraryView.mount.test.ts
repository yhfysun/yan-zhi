// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createBlankStoryProject, STORY_EXAMPLE_DEFINITIONS } from '@yan-zhi/shared';
import NovelLibraryView from './NovelLibraryView.vue';

let app: App | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

async function mountView(projects = [createBlankStoryProject({ title: '潮汐来信' })]) {
  const onCreate = vi.fn();
  const onOpen = vi.fn();
  const onUseExample = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(NovelLibraryView, {
    projects,
    examples: STORY_EXAMPLE_DEFINITIONS,
    loading: false,
    error: '',
    onCreate,
    onOpen,
    onUseExample,
  });
  app.mount(host);
  await nextTick();
  return { host, onCreate, onOpen, onUseExample };
}

describe('NovelLibraryView', () => {
  it('opens an existing project from the library card', async () => {
    const mounted = await mountView();
    const card = mounted.host.querySelector('.novel-project-card') as HTMLButtonElement;
    expect(card).toBeTruthy();
    card.click();
    expect(mounted.onOpen).toHaveBeenCalledOnce();
  });

  it('creates a project through the dialog form', async () => {
    const mounted = await mountView([]);
    const createButtons = [...mounted.host.querySelectorAll('button')] as HTMLButtonElement[];
    createButtons.find((button) => button.textContent?.includes('创建第一部小说'))?.click();
    await nextTick();

    const input = document.querySelector('.novel-modal-field input') as HTMLInputElement;
    input.value = '雾隐镇的第七码头';
    input.dispatchEvent(new Event('input'));
    await nextTick();
    const submit = [...document.querySelectorAll('.novel-modal-foot button')]
      .find((button) => button.textContent?.includes('创建并开始写作')) as HTMLButtonElement;
    submit.click();

    expect(mounted.onCreate).toHaveBeenCalledWith(expect.objectContaining({
      title: '雾隐镇的第七码头',
      kind: 'long-novel',
    }));
  });

  it('creates an editable project from a bundled default example', async () => {
    const mounted = await mountView([]);
    const example = [...mounted.host.querySelectorAll('.novel-example-card')]
      .find((button) => button.textContent?.includes('潮汐来信')) as HTMLButtonElement;

    expect(example).toBeTruthy();
    example.click();
    expect(mounted.onUseExample).toHaveBeenCalledWith('tide-letter');
  });
});

