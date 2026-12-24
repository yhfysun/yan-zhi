import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('发布中心接线', () => {
  it('保留原发布入口但升级为发布中心文案', () => {
    expect(read('packages/ui/src/router/index.ts')).toContain("path: '/publish-queue'");
    expect(read('packages/ui/src/router/index.ts')).toContain("title: '发布中心'");
    expect(read('packages/ui/src/views/PublishQueue.vue')).toContain('发布中心');
  });

  it('发布面板接入账号连接、官方发布与异步状态查询', () => {
    const src = read('packages/ui/src/components/chat/PublishQueueTab.vue');
    expect(src).toContain("'/publishing/accounts'");
    expect(src).toContain('/publishing/targets/${target.id}/${action}');
    expect(src).toContain('/publishing/oauth/${platform}/start');
    expect(src).toContain('官方发布');
    expect(src).toContain('查询状态');
    expect(src).toContain('官方接口');
    expect(src).toContain('value="douyin"');
    expect(src).toContain('value="wechat"');
    expect(src).toContain('value="weibo"');
  });

  it('服务端注册独立发布路由并保留旧发布队列兼容入口', () => {
    const index = read('apps/server/src/index.ts');
    expect(index).toContain("app.use('/api/publishing', publishingRoutes)");
    expect(index).toContain("app.use('/api/publish-queue', publishQueueRoutes)");
  });
});
