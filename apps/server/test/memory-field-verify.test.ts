import { describe, expect, it } from 'vitest';
import { detectFieldIntents, filterByFieldAssertion } from '../src/services/memory-field-verify';

const mk = (id: string, content: string) => ({ id, content });

describe('记忆召回 · 字段级证据核验 ④', () => {
  it('识别 query 索要的字段意图', () => {
    expect(detectFieldIntents('项目负责人的电话是多少')).toContain('phone');
    expect(detectFieldIntents('他的邮箱地址是哪个')).toContain('email');
    expect(detectFieldIntents('日志保留期是多少天')).toContain('quantity');
    expect(detectFieldIntents('今天天气不错')).toEqual([]);
  });

  it('问电话时，剔除不含电话号码的"答非所问"候选', () => {
    const items = [
      mk('a', '项目负责人张三，手机 13800001234'),
      mk('b', '项目签字人是李四'),
    ];
    const kept = filterByFieldAssertion('项目负责人的电话是多少', items).map((x) => x.id);
    expect(kept).toContain('a');
    expect(kept).not.toContain('b');
  });

  it('问邮箱时，只保留含邮箱值的候选', () => {
    const items = [
      mk('a', '对外联系邮箱 ops@example.com'),
      mk('b', '对外联系人是王五'),
    ];
    const kept = filterByFieldAssertion('对接的邮箱是多少', items).map((x) => x.id);
    expect(kept).toEqual(['a']);
  });

  it('query 无字段意图时不过滤（不误伤正常排障）', () => {
    const items = [mk('a', '服务在 03:00 重启过'), mk('b', '数据库连接池打满')];
    expect(filterByFieldAssertion('昨晚服务为什么重启', items)).toHaveLength(2);
  });

  it('候选不含任何被索要字段值时整批弃权（宁空勿错）', () => {
    const items = [mk('a', '报销要走 OA 流程'), mk('b', '审批需要两级签字')];
    expect(filterByFieldAssertion('报销额度上限是多少', items)).toHaveLength(0);
  });
});
