// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, type App } from 'vue';
import ElementPlus, { ElMessage, ElMessageBox } from 'element-plus';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('../../api/client', () => ({ api: apiMock }));
vi.mock('../../composables/chat/useChat', () => ({
  useChat: () => ({ input: { value: '' } }),
}));

import GameReleaseCenter from './GameReleaseCenter.vue';

const PROJECT = {
  id: 'gp_release',
  title: '灯笼跳跃',
  runtime: 'external-godot',
  engine: 'godot',
  orientation: 'landscape' as const,
  currentRevision: 5,
};

const CONNECTION = {
  id: 'c_steam',
  platform: 'steam',
  accountLabel: 'Steam · builder',
  status: 'connected',
  hasSecret: true,
  metadata: { username: 'builder' },
  resources: [
    { id: 'r_app', type: 'app', externalId: '123456', name: '灯笼跳跃' },
    { id: 'r_depot', type: 'depot', externalId: '123457', name: 'Windows 内容' },
  ],
};

const READY_TOOLCHAINS = {
  engines: { godot: [{ version: '4.3' }] },
  platformTools: [{ id: 'steamcmd', label: 'SteamCMD', installed: true }],
};

const CLEAN_ASSET_AUDIT = {
  ok: true,
  blocking: [],
  warnings: [],
  db: { registered: 0, missingProvenance: [], missingAiDisclosure: [] },
  csv: { exists: false, diagnostics: [] },
};

let app: App | null = null;
let host: HTMLElement | null = null;

async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await nextTick();
  }
}

function createReleaseHarness(
  toolchains: any = READY_TOOLCHAINS,
  overrides: { target?: Record<string, any>; builds?: any[]; connections?: any[]; assetAudit?: any } = {},
) {
  let target = {
    id: 'steam-windows',
    label: 'Steam Windows',
    status: 'not-configured',
    support: 'supported',
    note: 'Godot --export-release 后接 SteamPipe',
    profile: {} as Record<string, string>,
    lastBuildId: undefined as string | undefined,
    ...(overrides.target || {}),
  };
  let builds: any[] = overrides.builds || [];
  const connections = overrides.connections || [CONNECTION];
  const assetAudit = overrides.assetAudit || CLEAN_ASSET_AUDIT;

  apiMock.get.mockImplementation(async (path: string) => {
    if (path.endsWith('/targets')) return { data: { targets: [target] } };
    if (path.endsWith('/releases')) return { data: { builds, operations: [] } };
    if (path.endsWith('/toolchains')) return { data: toolchains };
    if (path.endsWith('/platform/connections')) return { data: { connections } };
    if (path.endsWith('/asset-audit')) return { data: assetAudit };
    return { data: {} };
  });

  apiMock.post.mockImplementation(async (path: string, body: any) => {
    if (path.endsWith('/targets/steam-windows/auto-configure')) {
      target = {
        ...target,
        status: 'configured',
        profile: { steamAppId: '123456', steamDepotId: '123457', steamBranch: 'qa' },
      };
      return {
        data: {
          targets: { targets: [target] },
          matchedResources: CONNECTION.resources,
        },
      };
    }
    if (path.endsWith('/build')) {
      target = { ...target, status: 'built', lastBuildId: 'gb_5' };
      builds = [{
        id: 'gb_5',
        revision: PROJECT.currentRevision,
        target: 'steam-windows',
        status: 'passed',
        artifacts: ['build/game.exe'],
        createdAt: 100,
      }];
      return { data: { buildId: 'gb_5', status: 'passed', artifacts: ['build/game.exe'], targetId: 'steam-windows' } };
    }
    if (path.endsWith('/targets/steam-windows/upload')) {
      target = { ...target, status: 'uploaded-dev' };
      return {
        data: {
          operationId: 'op_upload',
          targetId: 'steam-windows',
          buildId: body?.buildId,
          status: 'succeeded',
          stage: 'uploaded-dev',
          logPath: 'evidence/releases/upload.log',
        },
      };
    }
    return { data: {} };
  });

  apiMock.patch.mockImplementation(async (path: string, body: any) => {
    if (path.endsWith('/targets/steam-windows')) {
      target = {
        ...target,
        ...(body?.status ? { status: body.status } : {}),
        profile: { ...target.profile, ...(body?.profile || {}) },
      };
      return { data: { targets: [target] } };
    }
    return { data: {} };
  });
}

async function mountReleaseCenter(project: Record<string, any> = PROJECT): Promise<HTMLElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({
    render: () => h(GameReleaseCenter as never, { project }),
  });
  app.use(ElementPlus);
  app.mount(host);
  await settle();
  return host;
}

beforeEach(() => {
  document.body.innerHTML = '';
  apiMock.get.mockReset();
  apiMock.post.mockReset();
  apiMock.patch.mockReset();
  apiMock.put.mockReset();
  apiMock.delete.mockReset();
});

afterEach(() => {
  app?.unmount();
  host?.remove();
  document.body.innerHTML = '';
  app = null;
  host = null;
  vi.restoreAllMocks();
});

describe('GameReleaseCenter 发布自动化', () => {
  it('主动作自动完成匹配与构建，确认一次后上传开发版且不冒充提审上线', async () => {
    createReleaseHarness();
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never);
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    expect(el.textContent).toContain('自动匹配、构建并准备上传');

    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '自动匹配并构建') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(10);

    expect(apiMock.post.mock.calls.map((call) => call[0])).toEqual([
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/auto-configure`,
      `/plugin/game-studio/projects/${PROJECT.id}/build`,
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/upload`,
    ]);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    const confirmMessage = String(confirmSpy.mock.calls[0]?.[0] || '');
    expect(confirmMessage).toContain('这不会提交审核或正式上线');
    expect(confirmMessage).toContain('AppID 123456');
    expect(confirmMessage).toContain('Depot 123457');
    expect(confirmMessage).toContain('分支 qa');
    expect(apiMock.post).toHaveBeenLastCalledWith(
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/upload`,
      {
        confirm: true,
        buildId: 'gb_5',
        version: '0.1.5',
        steamUsername: 'builder',
      },
    );
    expect(successSpy).toHaveBeenCalledWith('开发版上传完成，尚未提交审核或上线');
    expect(el.textContent).toContain('开发版已就绪');
    expect(el.textContent).toContain('等待后续提审与上线');
  });

  it('取消上传确认时停在已构建状态，不发起上传请求', async () => {
    createReleaseHarness();
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue(new Error('cancel'));
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '自动匹配并构建') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(10);

    expect(apiMock.post.mock.calls.map((call) => call[0])).toEqual([
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/auto-configure`,
      `/plugin/game-studio/projects/${PROJECT.id}/build`,
    ]);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('上传到Steamworks开发版');
    const uploadButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '上传开发版') as HTMLButtonElement | undefined;
    expect(uploadButton).toBeTruthy();
  });

  it('缺少上传工具链时提前停在上传前置，不执行自动构建', async () => {
    createReleaseHarness({
      engines: { godot: [{ version: '4.3' }] },
      platformTools: [{ id: 'steamcmd', label: 'SteamCMD', installed: false }],
    });
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    expect(el.textContent).toContain('未检测到SteamCMD');
    expect(Array.from(el.querySelectorAll('button')).some((button) => button.textContent?.trim() === '自动匹配并构建')).toBe(false);
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('账号存在多个同名候选时列出清单，点选后填入目标配置', async () => {
    createReleaseHarness();
    apiMock.post.mockResolvedValue({
      error: '发现 2 个 Steam App，请选择要发布的 AppID',
      status: 409,
      details: {
        candidates: [
          { externalId: '111111', name: '灯笼跳跃' },
          { externalId: '222222', name: '彗星守卫' },
        ],
      },
    });
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    const matchButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '从账号自动匹配') as HTMLButtonElement | undefined;
    expect(matchButton).toBeTruthy();
    matchButton!.click();
    await settle();

    const panel = el.querySelector('.gr-candidates');
    expect(panel).toBeTruthy();
    expect(panel?.textContent).toContain('灯笼跳跃');
    expect(panel?.textContent).toContain('111111');
    expect(panel?.textContent).toContain('彗星守卫');

    const pick = Array.from(el.querySelectorAll('.gr-candidate-list button'))
      .find((button) => button.textContent?.includes('灯笼跳跃')) as HTMLButtonElement | undefined;
    expect(pick).toBeTruthy();
    pick!.click();
    await settle(2);

    const appIdInput = el.querySelector('.gr-field input') as HTMLInputElement | null;
    expect(appIdInput?.value).toBe('111111');
    expect(el.querySelector('.gr-candidates')).toBeNull();
  });

  it('配置变更后即使存在同 revision 旧构建，也先重建再上传', async () => {
    createReleaseHarness(READY_TOOLCHAINS, {
      target: {
        status: 'configured',
        profile: { steamAppId: '123456', steamDepotId: '123457', steamBranch: 'qa' },
        lastBuildId: 'gb_old',
      },
      builds: [{
        id: 'gb_old',
        revision: PROJECT.currentRevision,
        target: 'steam-windows',
        status: 'passed',
        artifacts: ['build/old.exe'],
        createdAt: 50,
      }],
    });
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm' as never);
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    expect(el.textContent).toContain('构建当前 revision 并准备上传');
    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '自动构建并准备上传') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(10);

    expect(apiMock.post.mock.calls.map((call) => call[0])).toEqual([
      `/plugin/game-studio/projects/${PROJECT.id}/build`,
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/upload`,
    ]);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(apiMock.post).toHaveBeenLastCalledWith(
      `/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows/upload`,
      expect.objectContaining({ confirm: true, buildId: 'gb_5' }),
    );
  });

  it('只改 Steam 测试分支时保留当前构建，不强迫重新构建', async () => {
    createReleaseHarness(READY_TOOLCHAINS, {
      target: {
        status: 'built',
        profile: { steamAppId: '123456', steamDepotId: '123457', steamBranch: 'default' },
        lastBuildId: 'gb_old',
      },
      builds: [{
        id: 'gb_old',
        revision: PROJECT.currentRevision,
        target: 'steam-windows',
        status: 'passed',
        artifacts: ['build/game.exe'],
        createdAt: 60,
      }],
    });
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    expect(el.textContent).toContain('设置非 default 测试分支');

    const branchField = Array.from(el.querySelectorAll('.gr-field'))
      .find((field) => field.textContent?.includes('测试分支')) as HTMLElement | undefined;
    const branchInput = branchField?.querySelector('input') as HTMLInputElement | null;
    expect(branchInput).toBeTruthy();
    branchInput!.value = 'qa';
    branchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await settle(2);

    const saveButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '保存配置') as HTMLButtonElement | undefined;
    expect(saveButton).toBeTruthy();
    saveButton!.click();
    await settle(4);

    expect(apiMock.patch).toHaveBeenCalledTimes(1);
    const [patchPath, patchBody] = apiMock.patch.mock.calls[0] as [string, any];
    expect(patchPath).toBe(`/plugin/game-studio/projects/${PROJECT.id}/targets/steam-windows`);
    expect(patchBody).not.toHaveProperty('status');
    expect(patchBody.profile).toMatchObject({ steamBranch: 'qa' });
    expect(el.textContent).toContain('上传到Steamworks开发版');
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('内置 Canvas 工程在发布中心一键验收并导出独立包', async () => {
    const canvasProject = {
      id: 'gp_canvas',
      title: '灯笼跳跃',
      runtime: 'canvas2d',
      engine: 'canvas',
      orientation: 'landscape' as const,
      currentRevision: 5,
    };
    let exported = false;
    const webTarget = {
      id: 'web',
      label: 'Web',
      status: 'configured',
      support: 'supported',
      note: '言智内置 Canvas 2D 运行器',
      profile: {},
    };
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.endsWith('/targets')) return { data: { targets: [webTarget] } };
      if (path.endsWith('/releases')) {
        return {
          data: {
            builds: exported
              ? [{ id: 'gb_zip', revision: 5, status: 'passed', artifacts: ['/exports/canvas.zip'], createdAt: 100 }]
              : [],
            operations: [],
          },
        };
      }
      if (path.endsWith('/toolchains')) return { data: READY_TOOLCHAINS };
      if (path.endsWith('/platform/connections')) return { data: { connections: [] } };
      if (path.endsWith('/asset-audit')) return { data: CLEAN_ASSET_AUDIT };
      return { data: {} };
    });
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);
    apiMock.post.mockImplementation(async (path: string) => {
      if (path.endsWith('/verify')) {
        return {
          data: {
            ok: true,
            checks: [{ id: 'playable', label: '能打开、能玩', status: 'passed', gate: true, diagnostics: [] }],
          },
        };
      }
      if (path.endsWith('/export')) {
        exported = true;
        return {
          data: {
            buildId: 'gb_zip',
            zipPath: '/exports/canvas.zip',
            sha256: '1234567890abcdef',
            files: 5,
            bytes: 100,
            revision: 5,
          },
        };
      }
      return { data: {} };
    });

    const el = await mountReleaseCenter(canvasProject);
    expect(el.textContent).toContain('一键验收并导出独立游戏包');
    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '一键验收并导出') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(10);

    expect(apiMock.post.mock.calls.map((call) => call[0])).toEqual([
      `/plugin/game-studio/projects/${canvasProject.id}/verify`,
      `/plugin/game-studio/projects/${canvasProject.id}/export`,
    ]);
    expect(successSpy).toHaveBeenCalledWith('验收通过，独立游戏包已导出：/exports/canvas.zip');
    expect(el.textContent).toContain('当前 revision 已验收并导出');
  });

  it('内置工程验收硬门失败时停在报告，不导出 ZIP', async () => {
    const canvasProject = {
      id: 'gp_canvas_fail',
      title: '黑屏游戏',
      runtime: 'canvas2d',
      engine: 'canvas',
      orientation: 'landscape' as const,
      currentRevision: 5,
    };
    const webTarget = {
      id: 'web',
      label: 'Web',
      status: 'configured',
      support: 'supported',
      note: '言智内置 Canvas 2D 运行器',
      profile: {},
    };
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.endsWith('/targets')) return { data: { targets: [webTarget] } };
      if (path.endsWith('/releases')) return { data: { builds: [], operations: [] } };
      if (path.endsWith('/toolchains')) return { data: READY_TOOLCHAINS };
      if (path.endsWith('/platform/connections')) return { data: { connections: [] } };
      if (path.endsWith('/asset-audit')) return { data: CLEAN_ASSET_AUDIT };
      return { data: {} };
    });
    const warningSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);
    apiMock.post.mockResolvedValue({
      data: {
        ok: false,
        checks: [{
          id: 'playable',
          label: '能打开、能玩',
          status: 'failed',
          gate: true,
          diagnostics: [{ code: 'PLAYTEST_FAILED', message: '首屏黑屏' }],
        }],
      },
    });

    const el = await mountReleaseCenter(canvasProject);
    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '一键验收并导出') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(8);

    expect(apiMock.post.mock.calls.map((call) => call[0])).toEqual([
      `/plugin/game-studio/projects/${canvasProject.id}/verify`,
    ]);
    expect(warningSpy).toHaveBeenCalledWith(
      '验收未通过：1 道硬门未通过，已停止导出（PLAYTEST_FAILED: 首屏黑屏）',
    );
    expect(el.textContent).toContain('验收未通过：硬门 1 项待处理，尚未导出');
    expect(el.textContent).toContain('PLAYTEST_FAILED');
    expect(el.textContent).toContain('去制作页修复');
  });

  it('发布前素材审计阻断时，主动作停在检查清单且不开始构建', async () => {
    createReleaseHarness(READY_TOOLCHAINS, {
      assetAudit: {
        ok: false,
        blocking: [{
          code: 'ASSET_PROVENANCE_MISSING',
          severity: 'error',
          message: '素材缺少来源/许可/作者：assets/hero.png',
          file: 'assets/hero.png',
          source: 'db',
        }],
        warnings: [],
        db: { registered: 1, missingProvenance: ['assets/hero.png'], missingAiDisclosure: [] },
        csv: { exists: false, diagnostics: [] },
      },
    });
    const errorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'success').mockImplementation(() => ({ close: () => {} }) as any);
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: () => {} }) as any);

    const el = await mountReleaseCenter();
    expect(el.textContent).toContain('素材与 AI 披露');
    expect(el.textContent).toContain('ASSET_PROVENANCE_MISSING');
    expect(el.textContent).toContain('让制作人处理');

    const actionButton = Array.from(el.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === '自动匹配并构建') as HTMLButtonElement | undefined;
    expect(actionButton).toBeTruthy();
    actionButton!.click();
    await settle(8);

    expect(apiMock.post).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      '发布前素材审计未通过：ASSET_PROVENANCE_MISSING 素材缺少来源/许可/作者：assets/hero.png',
    );
  });
});
