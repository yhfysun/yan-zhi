import { describe, expect, it } from 'vitest';
import {
  PHONE_USE_MODEL_TOOL_NAMES,
  isPhoneUseToolName,
} from './phone-use';

describe('手机操作工具契约', () => {
  it('模型工具覆盖观察、动作、导航和急停', () => {
    expect(PHONE_USE_MODEL_TOOL_NAMES).toEqual(expect.arrayContaining([
      'phone_status',
      'phone_observe',
      'phone_tap',
      'phone_type',
      'phone_scroll',
      'phone_back',
      'phone_home',
      'phone_open_app',
      'phone_list_apps',
      'phone_background_observe',
      'phone_background_tap',
      'phone_background_type',
      'phone_background_scroll',
      'phone_background_back',
      'phone_background_open_app',
      'phone_background_stop',
      'phone_stop',
    ]));
  });

  it('模型工具不含恢复入口，避免智能体自行解除急停', () => {
    expect(PHONE_USE_MODEL_TOOL_NAMES).not.toContain('phone_resume');
    expect(isPhoneUseToolName('phone_resume')).toBe(false);
    expect(isPhoneUseToolName('phone_tap')).toBe(true);
    expect(isPhoneUseToolName('phone_background_tap')).toBe(true);
  });
});
