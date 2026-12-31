// 后台任务宿主命令守卫（2026-12-27）
//
// ★ 用户口径：后台任务（定时预检等）在 Linux 服务器上执行时，
//   读取系统版本/探测系统信息/破坏性的命令一律不能执行；
//   每个用户的命令只能在自己的沙箱目录里运行。
//
// 本模块只做**纯判定**（无 IO、无 db），调用方拿到命中后决定拒绝并留痕。
import { checkDangerousCommand } from './path-guard.js';
import { checkWorktreeDestruction } from './worktree-guard.js';

export interface HostCommandBlock {
  why: string;
  matched: string;
}

/** 命令起点：行首、shell 分隔符后、引号/括号开头、或常见前缀命令之后 */
const CMD_HEAD = String.raw`(?:^|[;&|()]\s*|["']\s*|\b(?:sudo|nohup|time|exec)\s+)`;

/**
 * 系统探测 / 版本读取 / 进程与服务控制类命令。
 * 只匹配命令位置，避免把 `node -e "process.env"`、构建参数里的文件名误判成系统探测。
 */
const HOST_PROBE_PATTERNS: Array<{ re: RegExp; why: string }> = [
  {
    re: new RegExp(`${CMD_HEAD}(?:uname|lsb_release|hostnamectl|dmidecode|lscpu|lsblk|lspci|lsusb|nproc|getconf|sysctl|dmesg|journalctl)(?:\\s|$)`, 'i'),
    why: '读取系统版本/硬件/内核信息',
  },
  {
    re: /\/etc\/(?:os-release|issue|lsb-release|redhat-release|debian_version|centos-release)/i,
    why: '读取系统发行版信息',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:ps|top|htop|pgrep|pstree|lsof)(?:\\s|$)`, 'i'),
    why: '枚举系统进程',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:ss|netstat|ifconfig)(?:\\s|$)|${CMD_HEAD}ip\\s+(?:addr|a|route|r|link|neigh)(?:\\s|$)`, 'i'),
    why: '探测网络接口/连接',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:systemctl|service|supervisorctl|pm2|docker|podman|kubectl|crontab)(?:\\s|$)`, 'i'),
    why: '查询或控制系统服务/应用',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:kill|pkill|killall|renice)(?:\\s|$)`, 'i'),
    why: '结束或调整系统进程',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:df|du|free|mount|umount|swapon|swapoff|fdisk|parted)(?:\\s|$)`, 'i'),
    why: '探测或修改磁盘/内存状态',
  },
  {
    re: /(?:^|[\s"'=:])\/(?:proc|sys)\//i,
    why: '读取系统内核/进程文件',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:apt|apt-get|yum|dnf|apk|pacman)(?:\\s|$)`, 'i'),
    why: '系统包管理操作',
  },
  {
    re: new RegExp(`${CMD_HEAD}(?:who|whoami|id|last|lastlog|hostname|uptime|env|printenv|w)(?:\\s|$)`, 'i'),
    why: '读取系统/用户环境信息',
  },
  {
    re: /\b(?:curl|wget)\b[^|;&]*\|\s*(?:sudo\s+)?(?:ba|z|k)?sh\b/i,
    why: '远程脚本直接执行',
  },
];

export function checkHostProbeCommand(command: string): HostCommandBlock | null {
  const text = String(command || '');
  if (!text.trim()) return null;
  for (const p of HOST_PROBE_PATTERNS) {
    if (p.re.test(text)) return { why: p.why, matched: p.re.source };
  }
  return null;
}

/** 后台任务命令总守卫：工作区/.git 完整性 + 破坏性命令 + 系统探测/版本读取命令都拒绝 */
export function checkBackgroundTaskCommand(command: string): HostCommandBlock | null {
  const worktree = checkWorktreeDestruction(command);
  if (worktree) return { why: `工作区/.git 完整性保护（${worktree.why}）`, matched: worktree.matched };
  const dangerous = checkDangerousCommand(command);
  if (dangerous) return { why: `破坏性命令（${dangerous.why}）`, matched: dangerous.matched };
  return checkHostProbeCommand(command);
}
