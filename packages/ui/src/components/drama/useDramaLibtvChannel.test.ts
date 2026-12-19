import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { api } from '../../api/client';
import {
  DramaExternalRenderBlocked,
  useDramaLibtvChannel,
} from './useDramaLibtvChannel';

const post = vi.mocked(api.post);

function envelope(payload: unknown, isError = false) {
  return {
    data: {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      isError,
    },
  };
}

beforeEach(() => {
  post.mockReset();
});

describe('useDramaLibtvChannel', () => {
  it('正确解包 tools/builtin/execute 的 MpcToolExecutionResult 文本', async () => {
    post.mockResolvedValueOnce(envelope({
      ok: true,
      engines: {
        happywan: {
          engine: 'happywan',
          status: 'ready',
          detail: 'HappyWan CLI 0.2.0 已登录',
          guidance: [],
          loggedIn: true,
        },
      },
    }) as never);
    const channel = useDramaLibtvChannel();
    const state = await channel.refreshHappywanStatus();
    expect(state.status).toBe('ready');
    expect(channel.happywan.value.detail).toContain('已登录');
    expect(post).toHaveBeenCalledWith('/tools/builtin/execute', {
      name: 'drama_project',
      args: { op: 'engine_status', engine: 'happywan' },
    });
  });

  it('dispatchExternalRender 返回真实任务 JSON', async () => {
    post.mockResolvedValueOnce(envelope({
      ok: true,
      dispatched: true,
      task: { id: 'ext-1', taskId: 'remote-1', status: 'queued' },
    }) as never);
    const channel = useDramaLibtvChannel();
    const result = await channel.dispatchExternalRender({
      projectId: 'p1',
      shotId: 's1',
      engine: 'happywan',
    });
    expect(result.dispatched).toBe(true);
    expect(result.task?.taskId).toBe('remote-1');
    expect(post).toHaveBeenCalledWith('/tools/builtin/execute', {
      name: 'drama_project',
      args: {
        op: 'external_render_dispatch',
        projectId: 'p1',
        shotId: 's1',
        engine: 'happywan',
      },
    });
  });

  it('契约阻断错误保留 issues 与可移除参考，不由普通 Error 吞掉', async () => {
    post.mockResolvedValueOnce(envelope({
      ok: false,
      blocked: true,
      message: '生成前校验未通过',
      issues: [{ code: 'count-exceeded', message: '参考过多' }],
      removableReferenceIds: ['r2'],
    }, true) as never);
    const channel = useDramaLibtvChannel();
    await expect(channel.dispatchExternalRender({
      projectId: 'p1',
      shotId: 's1',
    })).rejects.toMatchObject({
      name: DramaExternalRenderBlocked.name,
      issues: [{ code: 'count-exceeded' }],
      removableReferenceIds: ['r2'],
    });
  });

  it('上游错误文本转成可展示 Error', async () => {
    post.mockResolvedValueOnce(envelope({
      ok: false,
      error: 'HappyWan CLI 尚未登录',
      code: 'AUTH_REQUIRED',
      paywallUrl: 'https://www.happywan.cn/subscription',
    }, true) as never);
    const channel = useDramaLibtvChannel();
    let error: unknown;
    try {
      await channel.dispatchExternalRender({ projectId: 'p1', shotId: 's1' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('HappyWan CLI 尚未登录');
    expect(error).toMatchObject({
      code: 'AUTH_REQUIRED',
      paywallUrl: 'https://www.happywan.cn/subscription',
    });
  });
});
