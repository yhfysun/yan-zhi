import { describe, expect, it } from 'vitest';

import {
  BUILTIN_VIDEO_PLATFORMS,
  allVideoPlatforms,
  capabilityLabel,
  makeUserPlatform,
  platformToVideoRef,
} from './video-platforms';

describe('video-platforms 平台档案', () => {
  it('内置平台覆盖学习向与泛学习向，且 id 唯一', () => {
    const ids = BUILTIN_VIDEO_PLATFORMS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const expectId of ['bilibili', 'smartedu-higher', 'icourse163', 'khan', 'douyin', 'iqiyi', 'youku', 'tencent-video']) {
      expect(ids).toContain(expectId);
    }
  });

  it('能力等级如实：B站/抖音/可汗 full，视频站 view', () => {
    const byId = Object.fromEntries(BUILTIN_VIDEO_PLATFORMS.map((p) => [p.id, p]));
    expect(byId.bilibili.capability).toBe('full');
    expect(byId.douyin.capability).toBe('full');
    expect(byId.iqiyi.capability).toBe('view');
    expect(byId['smartedu-higher'].capability).toBe('view');
    expect(capabilityLabel('view')).toContain('手动');
  });

  it('makeUserPlatform：合法名址生成 view 档案，非法输入拒绝', () => {
    const ok = makeUserPlatform('得到', 'https://www.dedao.cn');
    expect(ok?.id).toBe('u-www-dedao-cn');
    expect(ok?.builtin).toBe(false);
    expect(ok?.capability).toBe('view');
    expect(makeUserPlatform('', 'https://x.com')).toBeNull();
    expect(makeUserPlatform('x', 'javascript:alert(1)')).toBeNull();
    expect(makeUserPlatform('x', 'notaurl')).toBeNull();
  });

  it('allVideoPlatforms：内置在前，用户同名 id 不重复', () => {
    const custom = [makeUserPlatform('我的B站', 'https://www.bilibili.com')!];
    const merged = allVideoPlatforms(custom);
    const biliEntries = merged.filter((p) => p.url.includes('bilibili.com'));
    expect(biliEntries.length).toBe(1);
    expect(biliEntries[0].builtin).toBe(true);
    expect(merged.length).toBe(BUILTIN_VIDEO_PLATFORMS.length);
  });

  it('platformToVideoRef：默认开首页，startUrl 合法时优先', () => {
    const profile = BUILTIN_VIDEO_PLATFORMS[0];
    expect(platformToVideoRef(profile).url).toBe(profile.url);
    expect(platformToVideoRef(profile, 'https://www.bilibili.com/video/BV1xx411c7mD').url)
      .toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    expect(platformToVideoRef(profile, 'javascript:alert(1)').url).toBe(profile.url);
  });
});
