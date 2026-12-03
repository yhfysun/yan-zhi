import { describe, expect, it } from 'vitest';
import { assertSafePublicUrl, isPrivateAddress } from '../src/career/url-import.js';

describe('求职岗位 URL 安全读取', () => {
  it('rejects private, loopback, link-local and cloud metadata addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1']) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '2001:4860:4860::8888']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it('rejects unsupported protocols and credentials', async () => {
    await expect(assertSafePublicUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(assertSafePublicUrl('https://user:pass@example.com/job')).rejects.toThrow();
  });
});
