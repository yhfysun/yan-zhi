import { describe, it, expect } from 'vitest';
import { validateHostedHttpUrl } from '../src/routes/onlyoffice.js';

describe('OnlyOffice 托管版出站地址校验', () => {
  it('拒绝回环、私网、链路本地和云元数据地址', async () => {
    for (const url of [
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'http://10.0.0.8:8080',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:8080',
    ]) {
      expect(await validateHostedHttpUrl(url, 'serverUrl', 'hosted_network')).toBeTruthy();
    }
  });

  it('拒绝非 HTTP 协议与 URL 内凭证', async () => {
    expect(await validateHostedHttpUrl('file:///etc/passwd', 'serverUrl', 'hosted_network')).toContain('http/https');
    expect(await validateHostedHttpUrl('https://user:pass@example.com', 'serverUrl', 'hosted_network')).toContain('用户名/密码');
  });

  it('本地桌面形态保持原行为', async () => {
    expect(await validateHostedHttpUrl('http://127.0.0.1:8080', 'serverUrl', 'local_desktop')).toBeNull();
  });
});
