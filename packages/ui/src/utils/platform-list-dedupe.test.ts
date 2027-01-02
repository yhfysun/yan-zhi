import { describe, it, expect } from 'vitest';
import { dedupePlatformList } from './platform-list-dedupe';

const base = {
  id: 'sub_gen_codebuddy',
  name: '腾讯订阅',
  protocol: 'subscription',
  api_url: 'https://copilot.tencent.com',
  headers_json: '{"provider":"tencent"}',
};

describe('平台清单重复副本去重', () => {
  it('相同协议/地址/名称/凭证头的重复订阅卡片只保留一条', () => {
    const rows = [
      { ...base, id: 'workbuddy' },
      { ...base, id: 'codebuddy' },
    ];
    expect(dedupePlatformList(rows).map((r) => r.id)).toEqual(['workbuddy']);
  });

  it('不同凭证头或不同名称的真实账号不被误合并', () => {
    const rows = [
      { ...base, id: 'a' },
      { ...base, id: 'b', headers_json: '{"provider":"other"}' },
      { ...base, id: 'c', name: '腾讯订阅-2' },
      { ...base, id: 'd', api_url: 'https://other.example.com' },
    ];
    expect(dedupePlatformList(rows).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
