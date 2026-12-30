import { describe, expect, it } from 'vitest';

import {
  buildBilibiliPlayerUrl,
  detectVideoPlatform,
  extractBilibiliBvid,
  extractVideoUrl,
  formatVideoClock,
  isDirectVideoUrl,
  parseVideoLessonInput,
} from './video-source';

describe('video-source 链接识别', () => {
  it('extractVideoUrl 从一句话里抠出链接并去掉尾部标点', () => {
    expect(extractVideoUrl('帮我学这个 https://www.bilibili.com/video/BV1xx411c7mD。')).toBe(
      'https://www.bilibili.com/video/BV1xx411c7mD',
    );
    expect(extractVideoUrl('https://higher.smartedu.cn/course/123)')).toBe('https://higher.smartedu.cn/course/123');
  });

  it('识别国内外主要学习平台', () => {
    expect(detectVideoPlatform('https://www.bilibili.com/video/BV1xx411c7mD')).toBe('bilibili');
    expect(detectVideoPlatform('https://b23.tv/abcdef')).toBe('bilibili');
    expect(detectVideoPlatform('https://higher.smartedu.cn/course/700233')).toBe('smartedu-higher');
    expect(detectVideoPlatform('https://basic.smartedu.cn/tchMaterial/detail?id=1')).toBe('smartedu-primary');
    expect(detectVideoPlatform('https://vocational.smartedu.cn/')).toBe('smartedu-vocational');
    expect(detectVideoPlatform('https://www.icourse163.org/course/PKU-123')).toBe('icourse163');
    expect(detectVideoPlatform('https://www.xuetangx.com/course/foo')).toBe('xuetangx');
    expect(detectVideoPlatform('https://zh.khanacademy.org/math/algebra')).toBe('khan');
    expect(detectVideoPlatform('https://ocw.mit.edu/courses/res-6-001')).toBe('ocw');
    expect(detectVideoPlatform('https://www.ouchn.cn/')).toBe('smartedu-lifelong');
    expect(detectVideoPlatform('https://example.com/video')).toBe('other');
  });

  it('BV 号提取与顶层播放器地址', () => {
    expect(extractBilibiliBvid('https://www.bilibili.com/video/BV1xx411c7mD?p=3')).toBe('BV1xx411c7mD');
    expect(extractBilibiliBvid('https://www.bilibili.com/av123456')).toBeNull();
    expect(buildBilibiliPlayerUrl('BV1xx411c7mD', '3')).toContain('player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=3');
  });

  it('直链/本地文件判定', () => {
    expect(isDirectVideoUrl('https://cdn.example.com/lesson.mp4?sign=1')).toBe(true);
    expect(isDirectVideoUrl('C:\\videos\\lecture-01.mkv')).toBe(true);
    expect(isDirectVideoUrl('https://www.bilibili.com/video/BV1xx411c7mD')).toBe(false);
  });

  it('parseVideoLessonInput：所有网站一律从平台首页进入（#31 不锁死单个视频），仍记录分 P', () => {
    const ref = parseVideoLessonInput('帮我学这个课 https://www.bilibili.com/video/BV1xx411c7mD?p=2');
    expect(ref).not.toBeNull();
    expect(ref?.channel).toBe('browser');
    expect(ref?.platform).toBe('bilibili');
    expect(ref?.url).toBe('https://www.bilibili.com');
    expect(ref?.url).not.toContain('player.bilibili.com');
    expect(ref?.part).toBe('2');
    // 未知站点回退到 origin 首页
    expect(parseVideoLessonInput('https://example.com/watch/42')?.url).toBe('https://example.com/');
  });

  it('parseVideoLessonInput：智慧高教走 webview 首页并带登录提示', () => {
    const ref = parseVideoLessonInput('https://higher.smartedu.cn/course/700233');
    expect(ref?.platform).toBe('smartedu-higher');
    expect(ref?.url).toBe('https://higher.smartedu.cn');
    expect(ref?.entryHint).toContain('登录');
  });

  it('parseVideoLessonInput：mp4 直链归入 local 通道', () => {
    const ref = parseVideoLessonInput('https://media.ocw.mit.edu/lecture-01.mp4');
    expect(ref?.channel).toBe('local');
    expect(ref?.platform).toBe('local');
  });

  it('parseVideoLessonInput：无链接返回 null', () => {
    expect(parseVideoLessonInput('我想学机器学习')).toBeNull();
  });

  it('formatVideoClock 时间戳格式化', () => {
    expect(formatVideoClock(0)).toBe('0:00');
    expect(formatVideoClock(95)).toBe('1:35');
    expect(formatVideoClock(3725)).toBe('1:02:05');
    expect(formatVideoClock(-3)).toBe('0:00');
    expect(formatVideoClock(Number.NaN)).toBe('0:00');
  });
});
