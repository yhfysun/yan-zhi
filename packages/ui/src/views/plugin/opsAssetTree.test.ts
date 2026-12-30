import { describe, expect, it } from 'vitest';
import {
  OPS_UNGROUPED_ID,
  buildOpsAssetTree,
  filterOpsAssetTree,
  flattenOpsAssetTree,
} from './opsAssetTree';
import type { OpsConn } from './OpsConnectionDialog.vue';
import type { OpsGroup } from './opsSession';

const groups: OpsGroup[] = [
  { id: 'prod', name: '生产', createdAt: 1 },
  { id: 'db', name: '数据库', parentId: 'prod', createdAt: 2 },
  { id: 'test', name: '测试', createdAt: 3 },
];

function conn(over: Partial<OpsConn> & Pick<OpsConn, 'id' | 'name'>): OpsConn {
  return {
    host: '10.0.0.1',
    port: 22,
    username: 'root',
    authType: 'password',
    ...over,
  };
}

const connections: OpsConn[] = [
  conn({ id: 'web', name: 'web-1', groupId: 'prod', tag: '生产' }),
  conn({
    id: 'pg', name: 'orders-db', groupId: 'db', type: 'database',
    dbType: 'postgres', host: '10.0.0.8', port: 5432, database: 'orders',
  }),
  conn({ id: 'demo', name: 'demo-docker', groupId: 'test', type: 'docker' }),
  conn({ id: 'loose', name: 'loose-ssh', host: '192.168.1.9' }),
];

describe('运维资产树', () => {
  it('父目录计数包含子目录里的资源', () => {
    const tree = buildOpsAssetTree(groups, connections);
    expect(tree.find((node) => node.id === 'prod')?.count).toBe(2);
    expect(tree.find((node) => node.id === 'test')?.count).toBe(1);
    expect(tree.find((node) => node.id === OPS_UNGROUPED_ID)?.count).toBe(1);
  });

  it('支持按数据库类型、主机、标签和目录搜索', () => {
    const tree = buildOpsAssetTree(groups, connections);
    expect(filterOpsAssetTree(tree, groups, 'postgres').map((node) => node.id)).toEqual(['prod']);
    expect(filterOpsAssetTree(tree, groups, '10.0.0.8')[0].children[0].items[0].name).toBe('orders-db');
    expect(filterOpsAssetTree(tree, groups, '生产')[0].count).toBe(2);
    expect(filterOpsAssetTree(tree, groups, '192.168.1.9')[0].id).toBe(OPS_UNGROUPED_ID);
  });

  it('目录名命中时保留整个目录内容', () => {
    const tree = buildOpsAssetTree(groups, connections);
    const filtered = filterOpsAssetTree(tree, groups, '生产');
    expect(filtered[0].items.map((item) => item.name)).toEqual(['web-1']);
    expect(filtered[0].children[0].items.map((item) => item.name)).toEqual(['orders-db']);
  });

  it('折叠只隐藏子节点，搜索态可由调用方强制保持展开', () => {
    const tree = buildOpsAssetTree(groups, connections);
    const collapsed = flattenOpsAssetTree(tree, () => false);
    expect(collapsed.map((row) => row.name)).toEqual(['生产', '测试', '未分组', 'loose-ssh']);
    const expanded = flattenOpsAssetTree(tree, () => true);
    expect(expanded.some((row) => row.name === 'orders-db')).toBe(true);
  });
});
