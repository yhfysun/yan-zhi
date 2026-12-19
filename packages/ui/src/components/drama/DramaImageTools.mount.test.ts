// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createSeedDramaProjects, type DramaProject } from '@yan-zhi/shared';
import DramaImageTools from './DramaImageTools.vue';
import type { DramaLibtvChannel } from './useDramaLibtvChannel';

vi.mock('../../api/client', () => ({
  API_BASE: '/api',
  withMediaAuthQuery: (url: string) => url,
}));

let app: App | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
});

function mount() {
  const project = createSeedDramaProjects()[0];
  const shot = project.episodes[0].shots[0];
  project.imageDerivations = [{
    id: 'imgd-old',
    shotId: shot.id,
    sourceFile: 'C:/assets/shop.png',
    operation: 'remove-background',
    provider: 'local-model',
    parameters: {},
    derivedFiles: [{
      id: 'imgd-old-fg',
      role: 'foreground',
      label: '透明前景',
      file: 'C:/artifacts/foreground.png',
      mimeType: 'image/png',
    }],
    createdAt: Date.now(),
  }];
  const callDramaProject = vi.fn(async (args: Record<string, unknown>) => {
    if (args.op === 'image_process_models') return { models: [] };
    if (args.op === 'image_process') {
      return {
        derivation: {
          id: 'imgd-new',
          shotId: shot.id,
          sourceFile: args.sourceFile,
          operation: args.operation,
          provider: 'local-model',
          parameters: args.region ? { region: args.region } : {},
          derivedFiles: [{
            id: 'imgd-new-cleaned',
            role: 'cleaned',
            label: '局部修复图',
            file: 'C:/artifacts/cleaned.png',
            mimeType: 'image/png',
          }],
          createdAt: Date.now(),
        },
        reference: {
          id: 'ref-imgd-new',
          role: args.referenceRole || 'scene',
          file: 'C:/artifacts/cleaned.png',
          label: '局部修复',
          required: false,
          source: 'generated',
        },
      };
    }
    return {};
  });
  const libtv = { callDramaProject } as unknown as DramaLibtvChannel;
  const onDerived = vi.fn();
  const onNotify = vi.fn();
  app = createApp(DramaImageTools, {
    project: project as DramaProject,
    shot,
    libtv,
    onDerived,
    onNotify,
  });
  app.mount(host!);
  return { project, callDramaProject, onDerived, onNotify };
}

describe('DramaImageTools', () => {
  it('requires rights confirmation for erase-region and calls image_process with region', async () => {
    const { callDramaProject, onDerived, onNotify } = mount();
    await nextTick();
    const manual = host!.querySelector('input[placeholder="本机图片绝对路径"]') as HTMLInputElement;
    expect(manual).toBeTruthy();
    manual.value = 'C:/assets/shop.png';
    manual.dispatchEvent(new Event('input', { bubbles: true }));

    const selects = [...host!.querySelectorAll('select')] as HTMLSelectElement[];
    const operationSelect = selects.find((select) => [...select.options].some((option) => option.value === 'erase-region'))!;
    operationSelect.value = 'erase-region';
    operationSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();

    const run = () => [...host!.querySelectorAll('button')]
      .find((item) => item.textContent?.includes('开始处理')) as HTMLButtonElement;

    run().click();
    await nextTick();
    expect(callDramaProject).not.toHaveBeenCalledWith(expect.objectContaining({ op: 'image_process' }));
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('拥有处理该素材的权利'));

    const rights = host!.querySelector('.dit-rights input') as HTMLInputElement;
    rights.checked = true;
    rights.dispatchEvent(new Event('change', { bubbles: true }));
    await nextTick();
    run().click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();

    expect(callDramaProject).toHaveBeenCalledWith(expect.objectContaining({
      op: 'image_process',
      sourceFile: 'C:/assets/shop.png',
      operation: 'erase-region',
      rightsConfirmed: true,
      region: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
      referenceRole: 'scene',
    }));
    expect(onDerived).toHaveBeenCalledWith(expect.objectContaining({
      derivation: expect.objectContaining({ id: 'imgd-new' }),
      reference: expect.objectContaining({ id: 'ref-imgd-new' }),
    }));
  });

  it('previews recent derivations through the drama media route', async () => {
    mount();
    await nextTick();
    const img = host!.querySelector('.dit-recent img') as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.getAttribute('src')).toContain('/api/drama/image?path=');
    expect(img.getAttribute('src')).toContain(encodeURIComponent('C:/artifacts/foreground.png'));
  });
});
