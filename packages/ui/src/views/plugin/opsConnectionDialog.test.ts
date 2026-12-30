import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OPS_DB_TYPES,
  defaultOpsDbPort,
  isFileDatabase,
  opsDbTypeLabel,
  opsTablePreviewSql,
} from './opsConnectionMeta';

const DLG = readFileSync(resolve(__dirname, 'OpsConnectionDialog.vue'), 'utf8');
const CONSOLE = readFileSync(resolve(__dirname, 'OpsConsole.vue'), 'utf8');
const TASK_LIST = readFileSync(resolve(__dirname, '../../components/workbench/TaskListSection.vue'), 'utf8');

describe('运维资产 · 数据库类型与紧凑配置', () => {
  it('提供真实可执行的 6 类数据库元数据', () => {
    expect(OPS_DB_TYPES.map((item) => item.value)).toEqual([
      'mysql', 'mariadb', 'postgres', 'oracle', 'dm', 'sqlite',
    ]);
    expect(defaultOpsDbPort('mariadb')).toBe(3306);
    expect(defaultOpsDbPort('oracle')).toBe(1521);
    expect(defaultOpsDbPort('dm')).toBe(5236);
    expect(isFileDatabase('sqlite')).toBe(true);
    expect(opsDbTypeLabel('dm')).toBe('达梦 DM');
    expect(opsTablePreviewSql('mysql', 'order item')).toBe('SELECT * FROM `order item` LIMIT 20');
    expect(opsTablePreviewSql('postgres', 'user')).toBe('SELECT * FROM "user" LIMIT 20');
    expect(opsTablePreviewSql('oracle', 'USER')).toBe('SELECT * FROM "USER" FETCH FIRST 20 ROWS ONLY');
  });

  it('配置弹窗采用紧凑双列和常规/高级分层', () => {
    expect(DLG).toContain('class="compact-dialog ops-conn-dialog"');
    expect(DLG).toContain('width="680px"');
    expect(DLG).toContain('class="ops-form-grid"');
    expect(DLG).toContain('<el-tab-pane label="常规" name="basic">');
    expect(DLG).toContain('<el-tab-pane label="高级" name="advanced">');
  });

  it('SQLite 使用文件路径，不再要求主机、用户名和密码', () => {
    expect(DLG).toContain('v-if="isSqlite"');
    expect(DLG).toContain('isSqlite.value ? \'\' : f.host.trim()');
    expect(DLG).toContain('isSqlite.value ? 0 : f.port');
    expect(DLG).toContain('isSqlite.value ? \'\' : f.username.trim()');
  });

  it('资产栏新增入口直接列出数据库类型', () => {
    expect(CONSOLE).toContain('v-model:visible="addMenuOpen"');
    expect(CONSOLE).toContain('v-for="item in OPS_DB_TYPES"');
    expect(CONSOLE).toContain('ops-conn-db-kind');
    expect(CONSOLE).toContain('openAddFromMenu(\'database\', item.value)');
  });

  it('表单改动后清掉旧测试结果，避免成功/失败提示过期', () => {
    expect(DLG).toContain('watch(form, () => {');
    expect(DLG).toContain('if (testResult.value) testResult.value = null;');
  });

  it('数据库窗口不建立 SSH 终端，并在首次打开时预载表或容器', () => {
    expect(CONSOLE).toContain('if (connType(c) !== \'database\') void openTerminal(w);');
    expect(CONSOLE).toContain('if (w.view === \'container\') void loadContainers(w);');
    expect(CONSOLE).toContain('else if (w.view === \'db\') void loadDbTables(w);');
  });

  it('资产树支持搜索过滤，空工作台直接列出可打开的资产', () => {
    expect(CONSOLE).toContain('title="搜索资源"');
    expect(CONSOLE).toContain('v-model="treeQuery"');
    expect(CONSOLE).toContain('filterOpsAssetTree');
    expect(CONSOLE).toContain('class="ops-human-list"');
    expect(CONSOLE).toContain('v-for="c in connections.slice(0, 8)"');
  });

  it('无任务时左栏任务段收为紧凑空态，把空间让给资产树', () => {
    expect(CONSOLE).toContain('conversationVisibleInMode(conv, activeMode.value)');
    expect(CONSOLE).toContain(':compact-empty="opsTaskCount === 0"');
    expect(CONSOLE).toContain('.ops-side-tasks.is-empty');
    expect(TASK_LIST).toContain(':compact="compactEmpty"');
  });

  it('左栏任务区与发布项目区均可上下拖动或键盘调高并持久化', () => {
    expect(CONSOLE).toContain('aria-label="上下拖动调整任务区高度"');
    expect(CONSOLE).toContain('aria-label="上下拖动调整发布项目区高度"');
    expect(CONSOLE).toContain("startAsideResize('task', $event)");
    expect(CONSOLE).toContain("startAsideResize('release', $event)");
    expect(CONSOLE).toContain('class="ops-aside-resize"');
    expect(CONSOLE).toContain("const TASK_PANEL_KEY = 'ops_aside_task_height'");
    expect(CONSOLE).toContain('localStorage.setItem(TASK_PANEL_KEY');
    expect(CONSOLE).toContain("if (stored === null || stored.trim() === '') return null;");
    expect(CONSOLE).toContain("resetAsidePanel('task')");
    expect(CONSOLE).toContain("resetAsidePanel('release')");
  });
});
