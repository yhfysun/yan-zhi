import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, 'Gateway.vue'), 'utf8');
const router = readFileSync(path.resolve(here, '../../router/index.ts'), 'utf8');
const topbar = readFileSync(path.resolve(here, '../../components/WebTopBar.vue'), 'utf8');

describe('管理端模型网关页面', () => {
  it('同时提供 API 客户、独立令牌和双账本价格管理', () => {
    expect(source).toContain('API 客户与令牌');
    expect(source).toContain('模型价格');
    expect(source).toContain('客户售价');
    expect(source).toContain('上游成本');
    expect(source).toContain('同步官方价');
    expect(source).toContain('models.dev');
    expect(source).toContain('perImage');
    expect(source).toContain('perVideoSecond');
    expect(source).toContain('allowedIps');
    expect(source).toContain('totalCostLimitCny');
  });

  it('API 令牌明文只展示一次', () => {
    expect(source).toContain('明文只显示这一次');
    expect(source).not.toContain('localStorage');
  });

  it('已接入管理路由和超级管理员菜单', () => {
    expect(router).toContain("path: '/admin/gateway'");
    expect(topbar).toContain("path: '/admin/gateway'");
  });
});
