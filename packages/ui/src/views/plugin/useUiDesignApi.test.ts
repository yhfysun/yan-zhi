import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

import { api } from '../../api/client';
import {
  addUiDesignViewportCheck,
  auditUiDesignProject,
  deleteUiDesignViewportCheck,
} from './useUiDesignApi';

describe('UI 设计工作台验收与审计 API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('视口验收走项目接口，审计走独立后端只读接口', async () => {
    (api.post as any).mockResolvedValueOnce({ data: { id: 'uidp1' } });
    (api.delete as any).mockResolvedValueOnce({ data: { id: 'uidp1' } });
    (api.post as any).mockResolvedValueOnce({ data: { id: 'uida1', status: 'passed' } });

    await addUiDesignViewportCheck('uidp1', { viewport: 'mobile', width: 390, height: 844, status: 'passed' });
    await deleteUiDesignViewportCheck('uidp1', 'v 1');
    const run = await auditUiDesignProject('uidp1');

    expect(api.post).toHaveBeenNthCalledWith(
      1,
      '/plugin/ui-design-workbench/projects/uidp1/viewport-checks',
      { viewport: 'mobile', width: 390, height: 844, status: 'passed' },
    );
    expect(api.delete).toHaveBeenCalledWith('/plugin/ui-design-workbench/projects/uidp1/viewport-checks/v%201');
    expect(api.post).toHaveBeenLastCalledWith('/plugin/ui-design-workbench/projects/uidp1/audit', {});
    expect(run.id).toBe('uida1');
  });
});
