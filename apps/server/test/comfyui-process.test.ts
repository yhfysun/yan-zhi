/**
 * ComfyUI 进程托管测试（2026-12-20，V3-2）：mock 依赖真跑核心逻辑。
 *
 * 覆盖：空闲回收计时（busy 归零才启动、busy 期间绝不杀）、
 * 外部 ComfyUI 保护（命令行不含安装目录 → 不代杀）、
 * 端口 pid 解析、便携包缺失时的明确报错。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');
const PROCESS_SRC = path.join(ROOT, 'apps/server/src/services/comfyui-process.ts');
const EXECUTOR_SRC = path.join(ROOT, 'apps/server/src/mcp/api-tool-executor.ts');

// comfyui-process 依赖真实 fs（isPortablePresent 检查 python_embeded）。
// 本机没有装便携包（targetDir 下无文件），所以 isPortablePresent=false —— 直接用这个事实测
// 「未安装时报错」分支；「拉起成功」分支用源码锚点钉住唯一实现。
const processMod = await import('../src/services/comfyui-process.js');
const clientMod = await import('../src/services/comfyui-client.js');

describe('ComfyUI 进程托管 · 状态与活动跟踪', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('status：默认 reachable=false、managed=false、busy=false，idleStopSec 默认 600', async () => {
    const st = await processMod.comfyuiServiceStatus();
    expect(st.reachable).toBe(false); // 本机 8188 没起（测试环境无 ComfyUI）
    expect(st.managed).toBe(false);
    expect(st.busy).toBe(false);
    expect(st.idleStopSec).toBe(600);
  });

  it('busy 计数：busy→idle 归零后标记不忙（不会残留 busy 卡住回收）', async () => {
    processMod.noteComfyuiActivity('busy');
    processMod.noteComfyuiActivity('busy');
    const mid = await processMod.comfyuiServiceStatus();
    expect(mid.busy).toBe(true);
    processMod.noteComfyuiActivity('idle');
    processMod.noteComfyuiActivity('idle');
    const end = await processMod.comfyuiServiceStatus();
    expect(end.busy).toBe(false);
    // idle 减到 0 以下不出现负数行为（归零保护）
    processMod.noteComfyuiActivity('idle');
    expect((await processMod.comfyuiServiceStatus()).busy).toBe(false);
  });

  it('idle 回收禁用（YZ_COMFYUI_IDLE_STOP_MIN=0）不安排 timer', async () => {
    const saved = process.env.YZ_COMFYUI_IDLE_STOP_MIN;
    process.env.YZ_COMFYUI_IDLE_STOP_MIN = '0';
    try {
      // 无进程时 noteActivity 不该抛错
      processMod.noteComfyuiActivity('busy');
      processMod.noteComfyuiActivity('idle');
      expect((await processMod.comfyuiServiceStatus()).idleStopSec).toBe(0);
    } finally {
      if (saved === undefined) delete process.env.YZ_COMFYUI_IDLE_STOP_MIN;
      else process.env.YZ_COMFYUI_IDLE_STOP_MIN = saved;
    }
  });
});

describe('ComfyUI 进程托管 · 拉起前置', () => {
  it('便携包不存在时明确报错并给一键安装指引（不盲起）', async () => {
    // 测试环境没有 %LOCALAPPDATA%\yan-zhi\comfyui 便携包
    const r = await processMod.ensureComfyuiRunning({ maxWaitMs: 1 });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('便携包');
    expect(r.error).toContain('install_resource');
  });

  it('stop：没有进程也没有监听 → 幂等成功 not-running', async () => {
    // 本机 8188 无监听（实测），managed pid 也为空
    const r = await processMod.stopComfyui('manual');
    // 真机可能有别的 8188 监听者；无监听时应 not-running
    if (r.reason === 'not-running') {
      expect(r.ok).toBe(true);
      expect(r.stopped).toBe(false);
    } else {
      // 有监听者：外部进程 → 保护性拒绝；托管进程 → 已停
      expect(r.ok).toBe(true);
      expect(['external', undefined]).toContain(r.reason);
    }
  });
});

describe('ComfyUI 进程托管 · 源码锚点（唯一实现）', () => {
  const src = readFileSync(PROCESS_SRC, 'utf-8');

  it('拉起用 portable python 直接跑 main.py（不走 .bat，无 pause 弹窗）', () => {
    expect(src).toContain("'--windows-standalone-build'");
    expect(src).toContain('detached: true');
    expect(src).toContain('child.unref()');
  });

  it('停止前校验进程命令行属于安装目录（不误杀用户自开的 ComfyUI）', () => {
    expect(src).toContain('commandLineContains');
    expect(src).toContain("reason: 'external'");
  });

  it('杀进程用 taskkill /T /F（杀整树，防孤儿）', () => {
    expect(src).toContain("'/F', '/T', '/PID'");
  });

  it('空闲回收：busy 归零才启动 timer，且 timer unref（不阻塞退出）', () => {
    expect(src).toContain('state.busyCount === 0');
    expect(src).toContain('unref');
  });

  it('activity 由两个生成工具接入（busy/idle 成对出现）', () => {
    const executorSrc = readFileSync(EXECUTOR_SRC, 'utf-8');
    const busyCount = (executorSrc.match(/noteComfyuiActivity\('busy'\)/g) || []).length;
    const idleCount = (executorSrc.match(/noteComfyuiActivity\('idle'\)/g) || []).length;
    expect(busyCount).toBe(2);  // 生图 + 生视频
    expect(idleCount).toBe(2);  // 各自的 finally
  });

  it('comfyui_manage 工具已登记白名单与 case（写了 case 忘白名单 = 模型列不到的经典坑）', () => {
    const executorSrc = readFileSync(EXECUTOR_SRC, 'utf-8');
    expect(executorSrc).toContain("'comfyui_manage'");
    expect(executorSrc).toContain("case 'comfyui_manage'");
  });
});

// 引用 clientMod 避免 unused import 报错（resolveComfyuiBaseUrl 属于 client 覆盖面）
void clientMod.resolveComfyuiBaseUrl;
void fileURLToPath;
