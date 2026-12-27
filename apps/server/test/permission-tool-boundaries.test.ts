// 权限与工具边界（2026-12-27）：
//   ① 任务页权限控制用户本机数据的读/改写/新增；网络客户端经壳端读写本机文件同受控。
//   ② 运维模式只允许操作已连接的远程服务器，禁止作用于应用运行的服务器。
//   ③ 后台任务宿主命令守卫：系统版本/探测/破坏性命令不执行；命令落在每用户沙箱目录。
//   ④ 每个用户有独立目录。
import { afterEach, describe, expect, it } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import {
  checkToolPermission,
  opsModeToolDenyReason,
  isUserLocalDataWriteTool,
} from '../src/tool-permission.js';
import { checkBackgroundTaskCommand, checkHostProbeCommand } from '../src/services/host-command-guard.js';
import {
  ensureUserSandboxRoot,
  localUserWorkspaceRootForUser,
  hostedWorkspaceRootForUser,
  userSandboxRootFor,
} from '../src/execution-profile.js';

const OLD_DATA_DIR = process.env.DATA_DIR;
afterEach(() => {
  if (OLD_DATA_DIR === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = OLD_DATA_DIR;
});

describe('① 权限控制用户本机数据', () => {
  it('本机文件/办公/数据写入在默认安全档需授权；读取放行', () => {
    expect(checkToolPermission('readonly', 'file_read').allowed).toBe(true);
    for (const name of ['file_write', 'file_edit', 'file_transcode', 'office_write', 'data_save', 'api_git_commit']) {
      expect(isUserLocalDataWriteTool(name), name).toBe(true);
      expect(checkToolPermission('readonly', name), name).toMatchObject({ allowed: false, needsAuthorization: true });
    }
  });

  it('标准档与 All 档放行本机写入（个人版同机可控）', () => {
    expect(checkToolPermission('default', 'file_write').allowed).toBe(true);
    expect(checkToolPermission('all', 'file_write').allowed).toBe(true);
  });

  it('网络客户端经壳端读写本机文件同受权限控制；纯 Web 受管工作区写入不弹本机权限', () => {
    expect(checkToolPermission('readonly', 'file_write', 'hosted_network')).toMatchObject({ allowed: true });
    expect(checkToolPermission('readonly', 'file_write', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    })).toMatchObject({ allowed: false, needsAuthorization: true });
    expect(checkToolPermission('readonly', 'file_read', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    })).toMatchObject({ allowed: true });
  });
});

describe('② 运维模式只针对已连接的远程服务器', () => {
  it('连接型运维工具与交互工具允许', () => {
    for (const name of ['plugin_ops-shell__ssh_exec', 'plugin_ops-shell__docker_restart', 'plugin_ops-shell__sftp_delete', 'ask_user']) {
      expect(opsModeToolDenyReason(name), name).toBeNull();
    }
  });

  it('宿主命令/脚本、本机文件、系统监控一律拒绝', () => {
    for (const name of ['python_exec', 'cmd_exec', 'file_write', 'file_read', 'system_monitor_overview', 'api_plugin_enable', 'computer_open_app']) {
      expect(opsModeToolDenyReason(name), name).toContain('运维模式只能操作已连接的远程服务器');
    }
  });
});

describe('③ 后台任务宿主命令守卫', () => {
  it('拒绝系统版本/探测/服务/进程类命令', () => {
    for (const cmd of [
      'uname -a',
      'cat /etc/os-release',
      'lsb_release -a',
      'ps aux',
      'top -b -n 1',
      'ss -lntp',
      'systemctl status yan-zhi-server',
      'docker ps',
      'cat /proc/1/cmdline',
      'whoami',
    ]) {
      expect(checkHostProbeCommand(cmd), cmd).not.toBeNull();
    }
  });

  it('拒绝破坏性命令', () => {
    expect(checkBackgroundTaskCommand('rm -rf /')).not.toBeNull();
    expect(checkBackgroundTaskCommand('shutdown -h now')).not.toBeNull();
  });

  it('正常任务命令放行（不误伤构建/测试）', () => {
    for (const cmd of [
      'node -e "process.exit(0)"',
      'npm test',
      'pnpm --filter @yan-zhi/server build',
      'git status',
    ]) {
      expect(checkBackgroundTaskCommand(cmd), cmd).toBeNull();
    }
  });
});

describe('④ 每用户独立沙箱目录', () => {
  it('不同用户得到不同目录；网络版落在 hosted-workspaces', () => {
    const dataDir = path.join(os.tmpdir(), `yz-sandbox-test-${Date.now()}`);
    process.env.DATA_DIR = dataDir;
    try {
      expect(localUserWorkspaceRootForUser('alice')).not.toBe(localUserWorkspaceRootForUser('bob'));
      expect(userSandboxRootFor('alice', 'hosted_network')).toBe(hostedWorkspaceRootForUser('alice'));
      const dir = ensureUserSandboxRoot('alice', 'local_desktop');
      expect(dir).toBe(localUserWorkspaceRootForUser('alice'));
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
