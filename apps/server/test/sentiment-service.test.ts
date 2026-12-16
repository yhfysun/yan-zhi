// 舆情服务回归：规则分类的置信度边界 + 表结构幂等 + 企业 CRUD 幂等。
// 注意：sentiment-service 顶层会拉起 SQLite（与 agens-platform.test.ts 同款），仅本仓库内可跑。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyByRule,
  createCompany,
  listCompanies,
  deleteCompany,
  sentimentCounts,
} from '../src/services/sentiment-service';

describe('舆情 · 规则分类', () => {
  it('单一正向词 → 积极且高置信', () => {
    const r = classifyByRule('某公司中标大额项目', '');
    expect(r.sentiment).toBe('positive');
    expect(r.confident).toBe(true);
  });

  it('单一负向词 → 消极且高置信', () => {
    const r = classifyByRule('某公司被处罚款', '公司收到监管警示');
    expect(r.sentiment).toBe('negative');
    expect(r.confident).toBe(true);
  });

  it('多空词混合 → 置信度低，交 LLM 精判', () => {
    const r = classifyByRule('利好出尽股价大跌', '签约增长但遭遇减持');
    expect(r.confident).toBe(false);
  });

  it('无情感词 → 中性且高置信', () => {
    const r = classifyByRule('某公司发布公告', '常规信息披露');
    expect(r.sentiment).toBe('neutral');
    expect(r.confident).toBe(true);
  });
});

describe('舆情 · 企业档案 CRUD', () => {
  it('重名创建返回已有企业（幂等）', async () => {
    const a = await createCompany({ name: '__测试企业甲__' });
    const b = await createCompany({ name: '__测试企业甲__' });
    expect(b.id).toBe(a.id);
    expect(deleteCompany(a.id)).toBe(true);
  });

  it('无效股票代码创建应抛错', async () => {
    await expect(createCompany({ name: '__测试企业乙__', stockCode: 'zz999999' })).rejects.toThrow();
  });

  it('列表包含新建企业', async () => {
    const c = await createCompany({ name: '__测试企业丙__', aliases: ['测试丙'] });
    const names = listCompanies().map((x) => x.name);
    expect(names).toContain('__测试企业丙__');
    expect(deleteCompany(c.id)).toBe(true);
  });

  it('★ 关联计数 JOIN 两表同名列必须限定表名（回归：ambiguous column name: sentiment）', async () => {
    const c = await createCompany({ name: '__测试企业丁__' });
    // sentimentCounts(c.id) 走 sentiment_record × sentiment_news JOIN（两表都有 sentiment 列）。
    // 空表同样经过 SQL 解析 —— 旧写法（裸 SELECT sentiment）在这里直接抛 ambiguous column name，
    // 正是「添加企业」报错的根因。
    const counts = sentimentCounts(c.id);
    expect(counts).toEqual({ positive: 0, neutral: 0, negative: 0 });
    expect(deleteCompany(c.id)).toBe(true);
  });
});

describe('舆情 · SQL 列/值数一致（防「13 values for 12 columns」整条采集崩）', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/services/sentiment-service.ts'), 'utf8');
  // 取每个 INSERT INTO <table> ( ... ) VALUES ( ... ) 的列段与值段，按顶层逗号计数
  const insertRe = /INSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/gi;
  let m: RegExpExecArray | null;
  let checked = 0;
  while ((m = insertRe.exec(src))) {
    const table = m[1];
    const cols = m[2].split(',').map((s) => s.trim()).filter(Boolean).length;
    const vals = m[3].split(',').map((s) => s.trim()).filter(Boolean).length;
    it(`${table}：列数(${cols}) == 值数(${vals})`, () => {
      expect(vals).toBe(cols);
    });
    checked += 1;
  }
  it('至少校验到 sentiment_news 等插入语句', () => {
    expect(checked).toBeGreaterThanOrEqual(4);
  });
});
