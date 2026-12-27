import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  executionProfileForRequest,
  getExecutionProfile,
  hostedRemoteTargetDeniedReason,
  hostedToolHardDenyReason,
  hostedWorkspaceRootForUser,
  isHostedNetworkProfile,
} from '../src/execution-profile.js';
import { checkToolPermission, filterToolsByPermission, normalizePermissionMode } from '../src/tool-permission.js';
import { checkPathAccess } from '../src/services/path-guard.js';
import { FileAutomationAdapter } from '../src/services/automation-file-adapter.js';
import { buildRequestProvenance } from '../src/services/request-provenance.js';
import { runCmd } from '../src/services/exec-cmd.js';

const OLD_PROFILE = process.env.YZ_EXECUTION_PROFILE;
const OLD_DATA_DIR = process.env.DATA_DIR;

afterEach(() => {
  if (OLD_PROFILE === undefined) delete process.env.YZ_EXECUTION_PROFILE;
  else process.env.YZ_EXECUTION_PROFILE = OLD_PROFILE;
  if (OLD_DATA_DIR === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = OLD_DATA_DIR;
});

describe('服务端执行域', () => {
  it('部署形态只认服务端环境，远程请求不能继承桌面宿主能力', () => {
    delete process.env.YZ_EXECUTION_PROFILE;
    expect(getExecutionProfile()).toBe('local_desktop');
    expect(executionProfileForRequest(true)).toBe('local_desktop');
    expect(executionProfileForRequest(false)).toBe('hosted_network');

    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    expect(getExecutionProfile()).toBe('hosted_network');
    expect(executionProfileForRequest(true)).toBe('hosted_network');
  });

  it('请求来源由传输层与反代真实地址生成，不接受客户端自报', () => {
    delete process.env.YZ_EXECUTION_PROFILE;
    const loopback = buildRequestProvenance({
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
    } as any);
    expect(loopback).toMatchObject({
      origin: 'embedded_loopback',
      effectiveProfile: 'local_desktop',
    });

    const proxied = buildRequestProvenance({
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'x-forwarded-for': '203.0.113.9' },
    } as any);
    expect(proxied).toMatchObject({
      origin: 'hosted_http',
      effectiveProfile: 'hosted_network',
    });
  });

  it('网络版提供普通成员可用的受管 Web 工具面，同时保留宿主机危险能力隔离', () => {
    expect(normalizePermissionMode('all', 'hosted_network')).toBe('all');
    expect(normalizePermissionMode('default', 'hosted_network')).toBe('default');
    // 图片 / 文件 / 数据分析是 Web 产品能力，readonly 下也可直接使用。
    expect(checkToolPermission('readonly', 'image_analyze', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'api_tool_ocr', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'file_write', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'file_to_markdown', 'hosted_network').allowed).toBe(true);
    // 共享 Python venv 已装 python-docx/openpyxl/python-pptx，Office 工具也属于 Web 受管能力面。
    expect(checkToolPermission('readonly', 'office_read', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'python_exec', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'py_save_exec', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'data_save', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'api_image_generate', 'hosted_network').allowed).toBe(true);
    // 任意宿主机命令仍不允许由普通 Web 会话直接解禁。
    expect(checkToolPermission('all', 'cmd_exec', 'hosted_network').allowed).toBe(false);
    expect(checkToolPermission('all', 'plugin_ops-shell__ssh_exec', 'hosted_network').allowed).toBe(true);
    expect(hostedToolHardDenyReason('plugin_game-studio__game_project_build', 'hosted_network')).toContain('宿主机');
    expect(hostedToolHardDenyReason('plugin_java-suite__maven_exec', 'hosted_network')).toContain('宿主机');
    expect(hostedToolHardDenyReason('plugin_git-explorer__git_commit', 'hosted_network')).toContain('宿主机');
    expect(hostedToolHardDenyReason('plugin_unknown-local__do_anything', 'hosted_network')).toContain('默认拒绝');
    expect(hostedToolHardDenyReason('plugin_ops-shell__ssh_exec', 'hosted_network')).toBeNull();
    expect(checkToolPermission('readonly', 'js_exec', 'hosted_network').allowed).toBe(false);
    expect(checkToolPermission('readonly', 'install_resource', 'hosted_network').allowed).toBe(false);
    expect(checkToolPermission('readonly', 'http_request', 'hosted_network').allowed).toBe(false);
    expect(checkToolPermission('readonly', 'api_ollama_pull', 'hosted_network').allowed).toBe(false);
    // 已放行插件（novel-studio）的写工具属于正常业务能力，托管 Web 只按工作区边界约束路径。
    expect(checkToolPermission('readonly', 'plugin_novel-studio__novel_write_chapter', 'hosted_network').allowed).toBe(true);
    expect(checkToolPermission('readonly', 'plugin_ops-shell__ssh_exec', 'hosted_network').allowed).toBe(true);
    const bridgeTools = [
      { name: 'file_read' },
      { name: 'cmd_exec' },
      { name: 'plugin_ops-shell__ssh_exec' },
    ];
    expect(filterToolsByPermission('all', bridgeTools, 'hosted_network').map((t) => t.name))
      .toEqual(['file_read', 'plugin_ops-shell__ssh_exec']);
    expect(filterToolsByPermission('all', bridgeTools, 'hosted_network', {
      deviceCapabilities: { filesystem: true, shell: true, git: true },
    }).map((t) => t.name)).toEqual(['file_read', 'cmd_exec', 'plugin_ops-shell__ssh_exec']);
    expect(checkToolPermission('readonly', 'file_read', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    }).allowed).toBe(true);
    expect(checkToolPermission('readonly', 'cmd_exec', 'hosted_network', {
      deviceCapabilities: { shell: true },
    })).toMatchObject({ allowed: false, needsAuthorization: true });
    expect(checkToolPermission('readonly', 'office_create', 'hosted_network', {
      deviceCapabilities: { filesystem: true, shell: true },
    })).toMatchObject({ allowed: false, needsAuthorization: true });
    expect(checkToolPermission('readonly', 'office_read', 'hosted_network', {
      deviceCapabilities: { filesystem: true, shell: true },
    })).toMatchObject({ allowed: true });
    expect(checkToolPermission('readonly', 'diff_paths', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    })).toMatchObject({ allowed: true });
    expect(checkToolPermission('readonly', 'novel_tuiwen', 'hosted_network', {
      deviceCapabilities: { filesystem: true, shell: true },
    })).toMatchObject({ allowed: false, needsAuthorization: true });
    expect(checkToolPermission('all', 'server_host_exec', 'hosted_network', {
      deviceCapabilities: { filesystem: true, shell: true, git: true },
    }).allowed).toBe(false);
    expect(checkToolPermission('readonly', 'api_artifact_save', 'hosted_network')).toMatchObject({
      allowed: false,
    });
    expect(checkToolPermission('readonly', 'api_artifact_save', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    })).toMatchObject({ allowed: false, needsAuthorization: true });
    expect(checkToolPermission('readonly', 'api_scheduled_task_run', 'hosted_network')).toMatchObject({
      allowed: false,
    });
    expect(checkToolPermission('readonly', 'api_task_type_update', 'hosted_network')).toMatchObject({
      allowed: true,
    });
    expect(checkToolPermission('readonly', 'api_peer_register', 'hosted_network')).toMatchObject({
      allowed: true,
    });
    expect(hostedToolHardDenyReason('api_image_generate', 'hosted_network')).toBeNull();
    expect(hostedToolHardDenyReason('api_image_generate', 'hosted_network', {
      deviceCapabilities: { filesystem: true },
    })).toBeNull();
    // 完整版服务端：视频/语音/音乐/代码动画属于 Web 正常业务能力，产物落当前用户受管工作区。
    for (const name of ['api_video_generate', 'api_video_status', 'code_video_render', 'media_compose', 'api_sfx', 'api_tts_speak']) {
      expect(hostedToolHardDenyReason(name, 'hosted_network'), name).toBeNull();
      expect(checkToolPermission('readonly', name, 'hosted_network').allowed, name).toBe(true);
    }
    // 能在服务端直接执行自定义代码的工具仍保持硬拒绝。
    expect(checkToolPermission('all', 'api_custom_tool_execute', 'hosted_network').allowed).toBe(false);
    expect(checkToolPermission('all', 'cmd_exec', 'hosted_network').allowed).toBe(false);
  });

  it('网络版宿主机路径不允许弹授权卡升级', () => {
    const managed = path.resolve('/tmp/yan-zhi-hosted/workspace');
    const verdict = checkPathAccess({
      toolName: 'file_read',
      args: { path: '/etc/passwd' },
      workspaceDir: managed,
      allowedRoots: [managed],
      executionProfile: 'hosted_network',
    });
    expect(verdict.kind).toBe('need-auth');
    if (verdict.kind === 'need-auth') expect(verdict.hostedHardDeny).toBe(true);
  });

  it('网络版工作区固定落到 DATA_DIR 下的用户受管目录', () => {
    process.env.DATA_DIR = path.resolve('/tmp/yan-zhi-data');
    expect(isHostedNetworkProfile('hosted_network')).toBe(true);
    expect(hostedWorkspaceRootForUser('user/a')).toBe(
      path.join(path.resolve('/tmp/yan-zhi-data'), 'hosted-workspaces', 'user_a'),
    );
  });

  it('托管网络版底层 runCmd 也无壳时拒绝启动宿主机子进程', async () => {
    process.env.YZ_EXECUTION_PROFILE = 'hosted_network';
    const r = await runCmd(process.execPath, ['-e', 'process.stdout.write("should-not-run")'], { timeoutMs: 5000 });
    expect(r.ok).toBe(false);
    expect(r.stdout).not.toContain('should-not-run');
    expect(r.error).toContain('网络版禁止');
  });

  it('Web Ops 允许远程服务器，但拒绝回连宿主机与云元数据地址', () => {
    expect(hostedRemoteTargetDeniedReason('10.0.0.8', 'hosted_network')).toBeNull();
    expect(hostedRemoteTargetDeniedReason('prod.example.com', 'hosted_network')).toBeNull();
    expect(hostedRemoteTargetDeniedReason('127.0.0.1', 'hosted_network')).toContain('禁止');
    expect(hostedRemoteTargetDeniedReason('localhost', 'hosted_network')).toContain('禁止');
    expect(hostedRemoteTargetDeniedReason('169.254.169.254', 'hosted_network')).toContain('禁止');
  });

  it('RPA 文件步骤在 hosted 下硬拒绝，不能操作 Web 宿主机文件', async () => {
    const adapter = new FileAutomationAdapter({ allowHostFileOps: false });
    await expect(adapter.execute(
      { id: 's1', type: 'file.exists', path: '/etc/passwd' } as any,
      { runId: 'r1', userId: 'u1', input: {} } as any,
    )).rejects.toThrow(/禁止在 Web 后端宿主机执行 RPA 文件步骤/);
  });
});
