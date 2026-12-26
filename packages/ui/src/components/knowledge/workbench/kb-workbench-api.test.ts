import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();

vi.mock('../../../api/client', () => ({
  api: { get, post, put },
}));

describe('kb-workbench API unwrap', () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    put.mockReset();
  });

  it('executes the request callback and returns the data payload', async () => {
    get.mockResolvedValue({ data: [{ id: 'p1', status: 'awaiting_review' }] });
    const { kbWorkbenchApi } = await import('./kb-workbench-api');
    const rows = await kbWorkbenchApi.listProposals('base-1');
    expect(get).toHaveBeenCalledWith('/kb-workbench/proposals?baseId=base-1');
    expect(rows).toEqual([{ id: 'p1', status: 'awaiting_review' }]);
  });

  it('throws the API error instead of returning the callback', async () => {
    post.mockResolvedValue({ error: '无权操作' });
    const { kbWorkbenchApi } = await import('./kb-workbench-api');
    await expect(kbWorkbenchApi.approve('p1')).rejects.toThrow('无权操作');
  });
});
