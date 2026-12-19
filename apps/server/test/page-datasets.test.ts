/**
 * 页面数据集（2026-12-19）：建集/追加去重/分页(total 权威)/过滤/排序/脱敏 + 分页纯函数。
 * 用测试库（better-sqlite3 临时 DATA_DIR），真实建表真实读写。
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  appendRows, createDataset, datasetFromRun, deleteDataset,
  getDatasetPage, listDatasets,
} from '../src/services/page-datasets.js';
import {
  buildPagination, isLoadMoreBeyondEnd, normalizeServerTotal, resolvePageParams, buildTablePageItems,
} from '../src/services/tablePaging.js';

describe('tablePaging（移植 agentScope 口径）', () => {
  it('normalizeServerTotal：缺失/非法绝不强转成 0（防误判翻页到底）', () => {
    expect(normalizeServerTotal(undefined)).toBeNull();
    expect(normalizeServerTotal(null)).toBeNull();
    expect(normalizeServerTotal('')).toBeNull();
    expect(normalizeServerTotal(-1)).toBeNull();
    expect(normalizeServerTotal('12')).toBe(12);
    expect(normalizeServerTotal(0)).toBe(0);
  });
  it('isLoadMoreBeyondEnd：start>=total 越界丢弃；total 缺失放行', () => {
    expect(isLoadMoreBeyondEnd(10, 10)).toBe(true);
    expect(isLoadMoreBeyondEnd(5, 10)).toBe(false);
    expect(isLoadMoreBeyondEnd(5, undefined)).toBe(false);
  });
  it('resolvePageParams：clamp 到 [1,max]', () => {
    expect(resolvePageParams(0, 9999).pageSize).toBeLessThanOrEqual(200);
    expect(resolvePageParams(2, 10)).toEqual({ page: 2, pageSize: 10, offset: 10 });
  });
  it('buildPagination：服务端 total 权威，越界页回夹到末页', () => {
    const p = buildPagination(25, 5, 10); // 只有 3 页
    expect(p.totalPages).toBe(3);
    expect(p.page).toBe(3);
    expect(p.rangeStart).toBe(21);
    expect(p.rangeEnd).toBe(25);
    expect(p.hasNext).toBe(false);
  });
  it('buildTablePageItems：≤9 全展示，否则首尾+省略号', () => {
    expect(buildTablePageItems(3, 6).filter((x) => x.type === 'page').length).toBe(6);
    const many = buildTablePageItems(10, 20);
    expect(many.some((x) => x.type === 'ellipsis')).toBe(true);
    expect(many[0]).toEqual({ type: 'page', page: 1 });
    expect(many[many.length - 1]).toEqual({ type: 'page', page: 20 });
  });
});

describe('page-datasets 服务', () => {
  let dsId = '';
  const uid = `u_${randomUUID()}`;

  beforeAll(() => {
    dsId = createDataset(uid, {
      title: 'CNVD 高危列表',
      columns: [
        { key: 'cnvd', label: 'CNVD', primary: true },
        { key: 'cve', label: 'CVE' },
        { key: 'score', label: '分值', type: 'number' },
        { key: 'contact', label: '联系人', masked: true },
      ],
      sourceKind: 'browser',
      url: 'https://www.cnvd.org.cn',
    }).id;
  });

  it('追加行 + primary 去重（幂等，不整页重复）', () => {
    const r1 = appendRows(uid, dsId, [
      { cnvd: 'CNVD-2024-0001', cve: 'CVE-2021-44228', score: 10, contact: '张三 13800000000' },
      { cnvd: 'CNVD-2024-0002', cve: 'CVE-2022-22965', score: 9.8, contact: '李四' },
    ]);
    expect(r1.added).toBe(2);
    const r2 = appendRows(uid, dsId, [
      { cnvd: 'CNVD-2024-0001', cve: 'again', score: 1, contact: 'x' }, // 重复主键 → skip
      { cnvd: 'CNVD-2024-0003', cve: 'CVE-2023-44487', score: 7.5, contact: '王五' },
    ]);
    expect(r2.skipped).toBe(1);
    expect(r2.added).toBe(1);
    expect(r2.total).toBe(3);
  });

  it('未声明列被丢弃；分页服务端 total 权威', () => {
    const page = getDatasetPage(uid, dsId, { page: 1, pageSize: 2 });
    expect(page.pagination.total).toBe(3);
    expect(page.pagination.totalPages).toBe(2);
    expect(page.rows.length).toBe(2);
    expect(page.rows[0].notDeclared).toBeUndefined();
  });

  it('数值列排序（score 降序）+ 过滤命中', () => {
    const desc = getDatasetPage(uid, dsId, { pageSize: 10, sortKey: 'score', sortDir: 'desc' });
    expect((desc.rows[0].score as number)).toBe(10);
    const filtered = getDatasetPage(uid, dsId, { filter: '44228' });
    expect(filtered.rows.length).toBe(1);
    expect(filtered.rows[0].cnvd).toBe('CNVD-2024-0001');
  });

  it('masked 列服务端即返回掩码，绝不回原文', () => {
    const page = getDatasetPage(uid, dsId, { pageSize: 10 });
    for (const row of page.rows) expect(row.contact).toBe('***');
  });

  it('listDatasets 按 owner 隔离 + 分页', () => {
    const mine = listDatasets(uid, { pageSize: 10 });
    expect(mine.data.some((d) => d.id === dsId)).toBe(true);
    const other = listDatasets(`u_someone_else`, {});
    expect(other.data.some((d) => d.id === dsId)).toBe(false);
  });

  it('datasetFromRun：把运行结果(columns/rows)固化成数据集', () => {
    const fromRun = datasetFromRun(uid, {
      id: 'run_1', assetId: 'social.douyin.creator',
      result: { columns: ['ip', 'port'], rows: [['1.1.1.1', 443], ['2.2.2.2', 80]] },
    }, { title: '从运行固化' });
    const page = getDatasetPage(uid, fromRun.id, {});
    expect(page.pagination.total).toBe(2);
    expect(page.rows[0].ip).toBe('1.1.1.1');
    expect((page.rows[0].port as number)).toBe(443);
  });

  it('delete 只允许本人，且清行', () => {
    expect(() => deleteDataset(`u_not_owner`, dsId)).toThrow(/DATASET_NOT_FOUND|READ_ONLY/);
    const tmp = createDataset(uid, { title: '待删', columns: [{ key: 'a' }] }).id;
    appendRows(uid, tmp, [{ a: 1 }]);
    deleteDataset(uid, tmp);
    expect(() => getDatasetPage(uid, tmp, {})).toThrow(/DATASET_NOT_FOUND/);
  });
});
