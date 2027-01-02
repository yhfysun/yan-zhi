import { describe, expect, it } from 'vitest';
import { ALL_WORKFORCE_MODES } from './workforce-modes';
import {
  IDLE_AGENT_TASK,
  WORKFORCE_FLOOR_DEFS,
  buildNebulaRequests,
  buildTowerFloors,
  normalizeWorkforceMode,
  workforceActivitySummary,
  workforceRoleLabel,
} from './workforce-runtime';

const noIds = new Set<string>();

describe('workforce-runtime · 大厦/星系与真实任务联动', () => {
  it('7 层覆盖全部 22 个真实模式，且每个模式只归属一层', () => {
    const all = WORKFORCE_FLOOR_DEFS.flatMap((d) => [...d.modeKeys]);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(ALL_WORKFORCE_MODES.map((m) => m.key).sort());
    expect(WORKFORCE_FLOOR_DEFS).toHaveLength(7);
  });

  it('无任务时：全部楼层 gray + 摸鱼喝茶待命，不造假任务', () => {
    const floors = buildTowerFloors([], noIds, noIds);
    expect(floors).toHaveLength(7);
    for (const floor of floors) {
      expect(floor.active).toBe(false);
      expect(floor.running).toBe(0);
      expect(floor.waiting).toBe(0);
      expect(floor.tasks).toEqual([]);
      expect(floor.agents.every((a) => a.status === 'gray')).toBe(true);
      expect(floor.agents.every((a) => a.task === IDLE_AGENT_TASK)).toBe(true);
    }
  });

  it('任意模式运行中任务 → 对应楼层点亮、员工工作中、hover 数据带真实角色与任务名', () => {
    const tasks = [
      { id: 't-dev', title: '修复登录接口', mode: 'dev', agentId: 'a_builtin_code_agent', updatedAt: 100 },
      { id: 't-clip', title: '剪一支口播视频', mode: 'clip', updatedAt: 90 },
      { id: 't-shop', title: '上架新品', mode: 'shop', updatedAt: 80 },
    ];
    const running = new Set(['t-dev', 't-clip', 't-shop']);
    const floors = buildTowerFloors(tasks, running, noIds);
    const devFloor = floors.find((f) => f.no === '7F')!;
    expect(devFloor.active).toBe(true);
    expect(devFloor.running).toBe(1);
    expect(devFloor.tasks?.[0]).toMatchObject({ id: 't-dev', title: '修复登录接口', status: 'green' });
    expect(devFloor.tasks?.[0].agent).toBe('开发主理人');
    expect(devFloor.agents[0]).toMatchObject({ status: 'green', task: '修复登录接口' });
    expect(devFloor.agents[1].status).toBe('gray');
    expect(devFloor.agents[1].task).toBe(IDLE_AGENT_TASK);

    // 同层多模式（4F 媒体与内容）任务归位到同一层
    const media = floors.find((f) => f.no === '4F')!;
    expect(media.tasks?.[0].title).toBe('剪一支口播视频');
    // 商业与运营 2F
    expect(floors.find((f) => f.no === '2F')?.tasks?.[0].title).toBe('上架新品');
    // 其它层仍未激活（摸鱼）
    expect(floors.find((f) => f.no === '6F')?.active).toBe(false);
    expect(floors.find((f) => f.no === '1F')?.active).toBe(false);
  });

  it('等待确认的任务优先显示为 amber，waiting/running 同时存在时以待确认为准', () => {
    const tasks = [
      { id: 't-wait', title: '确认发送邮件', mode: 'office', updatedAt: 10 },
      { id: 't-both', title: '同时运行与等待', mode: 'qa', updatedAt: 20 },
    ];
    const running = new Set(['t-both']);
    const waiting = new Set(['t-wait', 't-both']);
    const floors = buildTowerFloors(tasks, running, waiting);
    const office = floors.find((f) => f.no === '1F')!;
    expect(office.waiting).toBe(1);
    expect(office.running).toBe(0);
    expect(office.agents[0]).toMatchObject({ status: 'amber', task: '确认发送邮件' });
    const eng = floors.find((f) => f.no === '7F')!;
    expect(eng.tasks?.[0]).toMatchObject({ id: 't-both', status: 'amber' });
    expect(eng.waiting).toBe(1);
  });

  it('同层任务超过 2 个：员工只展示 2 位，但 running 计数与 hover 任务列表保留全部', () => {
    const tasks = ['a', 'b', 'c', 'd'].map((id, i) => ({
      id: `t-${id}`, title: `任务${id}`, mode: 'design-studio', updatedAt: 100 - i,
    }));
    const running = new Set(tasks.map((t) => t.id));
    const floor = buildTowerFloors(tasks, running, noIds).find((f) => f.no === '5F')!;
    expect(floor.agents).toHaveLength(2);
    expect(floor.running).toBe(4);
    expect(floor.tasks).toHaveLength(4);
    expect(floor.tasks?.map((t) => t.title)).toEqual(['任务a', '任务b', '任务c', '任务d']);
  });

  it('未知 / 空模式回落到 office，不丢任务', () => {
    expect(normalizeWorkforceMode('not-a-mode')).toBe('office');
    expect(normalizeWorkforceMode(null)).toBe('office');
    const floors = buildTowerFloors([{ id: 'x', title: '老任务', mode: '' }], new Set(['x']), noIds);
    expect(floors.find((f) => f.no === '1F')?.tasks?.[0].title).toBe('老任务');
  });

  it('角色名取自 mode-teams 真实角色，而非硬编码岗位', () => {
    expect(workforceRoleLabel('design-studio', 'a_builtin_design_agent')).toBe('智造设计主理人');
    expect(workforceRoleLabel('dev', 'a_builtin_backend_dev')).toBe('服务端实现');
    expect(workforceRoleLabel('dev')).toBe('开发主理人');
  });

  it('星云 requests：wait > run > queue > done，并携带角色名', () => {
    const tasks = [
      { id: 'r1', title: '跑测试', mode: 'qa', agentId: 'a_builtin_qa_agent' },
      { id: 'r2', title: '等确认', mode: 'qa' },
      { id: 'r3', title: '历史完成', mode: 'qa' },
    ];
    const running = new Set(['r1']);
    const waiting = new Set(['r2']);
    const reqs = buildNebulaRequests(tasks, running, waiting);
    expect(reqs.map((r) => [r.id, r.status])).toEqual([['r1', 'run'], ['r2', 'wait'], ['r3', 'done']]);
    expect(reqs[0].mode).toBe('qa');
    expect(reqs[0].agent).toBeTruthy();
    const summary = workforceActivitySummary(tasks, running, waiting);
    expect(summary.running).toBe(1);
    expect(summary.waiting).toBe(1);
    expect(summary.activeModes).toEqual(['qa']);
  });
});
