// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import { createSeedDramaProjects } from '@yan-zhi/shared';
import DramaSkillPicker from './DramaSkillPicker.vue';

const mockSkills = vi.hoisted(() => [
  {
    id: 'skill-ad',
    name: '产品广告三镜法',
    description: '产品特写 + 使用场景 + 购买理由',
    source: 'local',
    frontmatter: { name: '产品广告三镜法' },
    bodyMd: '',
    enabled: true,
    category: '影视创作',
  },
  {
    id: 'skill-code',
    name: '代码审查',
    description: '只做代码审查',
    source: 'local',
    frontmatter: { name: '代码审查' },
    bodyMd: '',
    enabled: true,
    category: '编程',
  },
  {
    id: 'skill-off',
    name: '停用导演法',
    description: '停用',
    source: 'local',
    frontmatter: { name: '停用导演法' },
    bodyMd: '',
    enabled: false,
    category: '影视创作',
  },
]);

vi.mock('../../stores/skill', () => ({
  useSkillStore: () => ({
    skills: mockSkills,
    loading: false,
    loadSkills: vi.fn(),
  }),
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
  const onSetShotSkill = vi.fn();
  const onSetProjectSkill = vi.fn();
  const onSetSessionSkills = vi.fn();
  app = createApp(DramaSkillPicker, {
    project,
    shot,
    onSetShotSkill,
    onSetProjectSkill,
    onSetSessionSkills,
  });
  app.mount(host!);
  return { onSetShotSkill, onSetProjectSkill, onSetSessionSkills };
}

const findButton = (label: string) => [...host!.querySelectorAll('button')]
  .find((item) => item.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe('DramaSkillPicker', () => {
  it('lists only enabled film skills and emits once-scoped selection', async () => {
    const { onSetShotSkill, onSetProjectSkill, onSetSessionSkills } = mount();
    expect(host!.textContent).toContain('产品广告三镜法');
    expect(host!.textContent).not.toContain('代码审查');
    expect(host!.textContent).not.toContain('停用导演法');

    findButton('产品广告三镜法')!.click();
    await nextTick();
    expect(onSetShotSkill).toHaveBeenCalledWith(expect.objectContaining({
      skillIds: ['skill-ad'],
      scope: 'once',
    }));
    expect(onSetProjectSkill).toHaveBeenCalledWith(undefined);
    expect(onSetSessionSkills).toHaveBeenCalledWith([]);
  });

  it('switches scope to project/session and filters by query', async () => {
    const { onSetShotSkill, onSetProjectSkill, onSetSessionSkills } = mount();
    findButton('产品广告三镜法')!.click();
    await nextTick();

    findButton('本会话')!.click();
    await nextTick();
    expect(onSetSessionSkills).toHaveBeenLastCalledWith(['skill-ad']);
    expect(onSetShotSkill).toHaveBeenLastCalledWith(undefined);
    expect(onSetProjectSkill).toHaveBeenLastCalledWith(undefined);

    findButton('本项目')!.click();
    await nextTick();
    expect(onSetProjectSkill).toHaveBeenLastCalledWith(expect.objectContaining({
      skillIds: ['skill-ad'],
      scope: 'project',
    }));
    expect(onSetSessionSkills).toHaveBeenLastCalledWith([]);

    const search = host!.querySelector('.dsp-search input') as HTMLInputElement;
    search.value = '不存在的关键词';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(host!.textContent).toContain('没有匹配的影视 Skill');
  });
});
