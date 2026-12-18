/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { resolveWorkspaceAssetUrl } from './workspace';

describe('企业品牌资源地址', () => {
  it('外部图片与 data URL 原样使用', () => {
    expect(resolveWorkspaceAssetUrl('https://cdn.example.com/logo.png')).toBe('https://cdn.example.com/logo.png');
    expect(resolveWorkspaceAssetUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('后端上传的 Logo 地址在 Web 端保持同源可访问', () => {
    expect(resolveWorkspaceAssetUrl('/api/public/workspaces/tianting/logo?v=1'))
      .toBe('/api/public/workspaces/tianting/logo?v=1');
  });

  it('桌面端 file:// 下解析为内嵌后端的绝对地址', () => {
    expect(resolveWorkspaceAssetUrl(
      '/api/public/workspaces/tianting/logo?v=1',
      'http://127.0.0.1:3002/api',
    )).toBe('http://127.0.0.1:3002/api/public/workspaces/tianting/logo?v=1');
  });

  it('空值返回空串，由界面回落到默认 Logo', () => {
    expect(resolveWorkspaceAssetUrl('')).toBe('');
    expect(resolveWorkspaceAssetUrl(undefined)).toBe('');
  });
});
