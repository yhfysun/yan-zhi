// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createBlankStoryProject } from '@yan-zhi/shared';
import NovelPublishDialog from './NovelPublishDialog.vue';

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = '';
});

async function mountDialog(project = createBlankStoryProject({ title: '潮汐来信' })) {
  const onPublish = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp(NovelPublishDialog, {
    open: true,
    project,
    publishing: false,
    error: '',
    onPublish,
  });
  app.mount(host);
  await nextTick();
  return { host, onPublish };
}

describe('NovelPublishDialog', () => {
  it('requires an explicit rights confirmation before publishing', async () => {
    const { onPublish } = await mountDialog();
    const synopsis = document.querySelector('.novel-publish-sheet textarea') as HTMLTextAreaElement;
    synopsis.value = '一封来自退潮线的信，把两个人重新拉回旧码头。';
    synopsis.dispatchEvent(new Event('input'));
    await nextTick();

    const submit = [...document.querySelectorAll('.novel-publish-sheet button')]
      .find((button) => button.textContent?.includes('发布当前版本')) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    const confirm = document.querySelector('.novel-check-field input') as HTMLInputElement;
    confirm.checked = true;
    confirm.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    expect(submit.disabled).toBe(false);

    submit.click();
    expect(onPublish).toHaveBeenCalledWith(expect.objectContaining({
      title: '潮汐来信',
      visibility: 'private',
      rightsDeclaration: expect.objectContaining({
        confirmedByUser: true,
        basis: 'original',
      }),
    }));
  });

  it('defaults adapted projects to a licensed adaptation basis instead of original', async () => {
    const project = createBlankStoryProject({ title: '聊斋新编' });
    project.sources = [{
      id: 'source-1',
      libraryBookId: 'classics-liaozhai',
      usageMode: 'fulltext-import',
      title: '聊斋志异',
      author: '蒲松龄',
      sourceName: '内置公版全文',
      license: '公版',
      access: 'public-domain',
      importedChapterIds: [project.chapters[0].id],
      createdAt: Date.now(),
    }];
    await mountDialog(project);

    const original = [...document.querySelectorAll('.novel-rights-choices input')]
      .find((input) => (input as HTMLInputElement).value === 'original') as HTMLInputElement;
    const publicDomain = [...document.querySelectorAll('.novel-rights-choices input')]
      .find((input) => (input as HTMLInputElement).value === 'public-domain') as HTMLInputElement;
    expect(original.disabled).toBe(true);
    expect(publicDomain.checked).toBe(true);
  });
});
