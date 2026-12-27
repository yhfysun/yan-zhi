import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { runScheduledTask } from '../src/services/scheduled-tasks.js';

const USER = 'u_sched_precheck';

beforeAll(() => {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
  ).run(USER, 'sched_precheck', '!test-no-login', Date.now());
});

function insertTask(id: string, command: string): any {
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO scheduled_task
      (id, user_id, name, prompt, interval_minutes, enabled, task_type, precheck_cmd,
       precheck_timeout_ms, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 60, 1, 'agent_job', ?, 5000, ?, ?, ?)`,
  ).run(id, USER, `预检-${id}`, '不应创建 AI 工作单', command, now, now, now);
  return db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
}

describe('定时任务 · Orca 式 precheck', () => {
  it('探针非零时跳过任务，不创建 AI 工作单，也不消耗模型额度', async () => {
    const command = `${JSON.stringify(process.execPath)} -e "process.exit(3)"`;
    const task = insertTask('st_precheck_fail', command);
    const before = (db.prepare(
      "SELECT COUNT(*) AS n FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
    ).get(task.id) as any).n;
    const result = await runScheduledTask(task);
    expect(result.ok).toBe(true);
    expect(result.error).toContain('预检未通过');
    const after = (db.prepare(
      "SELECT COUNT(*) AS n FROM agent_job WHERE source_kind = 'scheduled_task' AND source_id = ?",
    ).get(task.id) as any).n;
    expect(after).toBe(before);
    const updated = db.prepare('SELECT last_result, last_error FROM scheduled_task WHERE id = ?').get(task.id) as any;
    expect(updated.last_result).toBe('skipped_precheck');
    expect(updated.last_error).toContain('exit=3');
  });

  it('探针成功才继续任务；手动运行明确绕过预检', async () => {
    const okCommand = `${JSON.stringify(process.execPath)} -e "process.exit(0)"`;
    const task = insertTask('st_precheck_pass', okCommand);
    const normal = await runScheduledTask(task);
    expect(normal.ok).toBe(false);
    expect(normal.error).toContain('缺少 agent_id');

    const failCommand = `${JSON.stringify(process.execPath)} -e "process.exit(2)"`;
    const manualTask = insertTask('st_precheck_manual', failCommand);
    const manual = await runScheduledTask(manualTask, undefined, { bypassPrecheck: true });
    expect(manual.ok).toBe(false);
    expect(manual.error).toContain('缺少 agent_id');
  });

  it('系统版本/探测/破坏性预检命令被安全守卫拒绝，不执行命令', async () => {
    const probeTask = insertTask('st_precheck_probe', 'uname -a');
    const probe = await runScheduledTask(probeTask);
    expect(probe.ok).toBe(true);
    expect(probe.error).toContain('安全守卫拒绝');
    const updated = db.prepare('SELECT last_result, last_error FROM scheduled_task WHERE id = ?').get(probeTask.id) as any;
    expect(updated.last_result).toBe('skipped_precheck');
    expect(updated.last_error).toContain('系统版本');

    const dangerTask = insertTask('st_precheck_danger', 'rm -rf /');
    const danger = await runScheduledTask(dangerTask);
    expect(danger.ok).toBe(true);
    expect(danger.error).toContain('安全守卫拒绝');
  });
});
