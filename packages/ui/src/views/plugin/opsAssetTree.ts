import type { OpsConn } from './OpsConnectionDialog.vue';
import type { OpsGroup } from './opsSession';
import { opsDbTypeLabel } from './opsConnectionMeta';

export const OPS_UNGROUPED_ID = '__ungrouped__';

export interface OpsAssetGroupNode {
  id: string;
  name: string;
  real: boolean;
  parentId: string;
  items: OpsConn[];
  children: OpsAssetGroupNode[];
  count: number;
}

export interface OpsAssetTreeRow {
  kind: 'group' | 'conn';
  id: string;
  name: string;
  depth: number;
  group?: OpsAssetGroupNode;
  conn?: OpsConn;
}

function countNode(node: Omit<OpsAssetGroupNode, 'count'>): number {
  return node.items.length + node.children.reduce((sum, child) => sum + child.count, 0);
}

export function buildOpsAssetTree(groups: OpsGroup[], connections: OpsConn[]): OpsAssetGroupNode[] {
  const build = (parentId: string): OpsAssetGroupNode[] =>
    groups
      .filter((group) => (group.parentId || '') === parentId)
      .map((group) => {
        const children = build(group.id);
        const node: OpsAssetGroupNode = {
          id: group.id,
          name: group.name,
          real: true,
          parentId,
          items: connections.filter((conn) => conn.groupId === group.id),
          children,
          count: 0,
        };
        node.count = countNode(node);
        return node;
      });

  const roots = build('');
  const knownGroups = new Set(groups.map((group) => group.id));
  const loose = connections.filter((conn) => !conn.groupId || !knownGroups.has(conn.groupId));
  if (loose.length || !roots.length) {
    roots.push({
      id: OPS_UNGROUPED_ID,
      name: '未分组',
      real: false,
      parentId: '',
      items: loose,
      children: [],
      count: loose.length,
    });
  }
  return roots;
}

export function opsAssetGroupPath(node: OpsAssetGroupNode, groups: OpsGroup[]): string {
  const parts = [node.name];
  const seen = new Set<string>([node.id]);
  let parentId = node.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = groups.find((group) => group.id === parentId);
    if (!parent) break;
    parts.unshift(parent.name);
    parentId = parent.parentId || '';
  }
  return parts.join(' / ');
}

export function opsAssetConnMatches(conn: OpsConn, query: string, groupPath = ''): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const type = conn.type === 'docker' || conn.type === 'database' ? conn.type : 'ssh';
  const typeLabel = type === 'database' ? opsDbTypeLabel(conn.dbType) : type === 'docker' ? 'Docker' : 'SSH';
  return [
    conn.name,
    type,
    typeLabel,
    conn.dbType,
    conn.host,
    conn.port ? String(conn.port) : '',
    conn.username,
    conn.database,
    conn.tag,
    conn.note,
    conn.defaultCommand,
    conn.sftpPath,
    groupPath,
  ].some((value) => String(value || '').toLowerCase().includes(q));
}

export function filterOpsAssetTree(
  nodes: OpsAssetGroupNode[],
  groups: OpsGroup[],
  query: string,
): OpsAssetGroupNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const filterNode = (node: OpsAssetGroupNode): OpsAssetGroupNode | null => {
    const path = opsAssetGroupPath(node, groups);
    const groupMatches = path.toLowerCase().includes(q);
    const items = groupMatches ? node.items : node.items.filter((conn) => opsAssetConnMatches(conn, q, path));
    const children = groupMatches
      ? node.children
      : node.children.map(filterNode).filter((child): child is OpsAssetGroupNode => child !== null);
    if (!groupMatches && !items.length && !children.length) return null;
    const out: OpsAssetGroupNode = {
      ...node,
      items,
      children,
      count: 0,
    };
    out.count = countNode(out);
    return out;
  };

  return nodes.map(filterNode).filter((node): node is OpsAssetGroupNode => node !== null);
}

export function flattenOpsAssetTree(
  nodes: OpsAssetGroupNode[],
  isExpanded: (id: string) => boolean,
): OpsAssetTreeRow[] {
  const rows: OpsAssetTreeRow[] = [];
  const walk = (items: OpsAssetGroupNode[], depth: number) => {
    for (const node of items) {
      rows.push({ kind: 'group', id: node.id, name: node.name, depth, group: node });
      if (node.id !== OPS_UNGROUPED_ID && !isExpanded(node.id)) continue;
      walk(node.children, depth + 1);
      for (const conn of node.items) {
        rows.push({ kind: 'conn', id: conn.id, name: conn.name, depth: depth + 1, conn });
      }
    }
  };
  walk(nodes, 0);
  return rows;
}
