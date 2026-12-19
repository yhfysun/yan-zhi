import { describe, expect, it } from 'vitest';
import { userAvatarLabel, userDisplayName, userIdentityTitle } from './userIdentity';

describe('账号头像与身份标识', () => {
  it('体验账号使用 y·1/y·2/y·3，而不是全部显示 y', () => {
    expect(userAvatarLabel({ username: 'yanzhi_demo1', displayName: '体验账号 1' })).toBe('y·1');
    expect(userAvatarLabel({ username: 'yanzhi_demo2', displayName: '体验账号 2' })).toBe('y·2');
    expect(userAvatarLabel({ username: 'yanzhi_demo3', displayName: '体验账号 3' })).toBe('y·3');
  });

  it('yanZhiPower 显示“超管”，其他账号优先使用显示名首字', () => {
    expect(userAvatarLabel({ username: 'yanZhiPower', displayName: 'yanZhiPower' })).toBe('超管');
    expect(userAvatarLabel({ username: 'zhangsan', displayName: '张三' })).toBe('张');
    expect(userDisplayName({ username: 'zhangsan', displayName: '张三' })).toBe('张三');
    expect(userIdentityTitle({ username: 'yanzhi_demo1', displayName: '体验账号 1' })).toBe('体验账号 1（yanzhi_demo1）');
  });
});
