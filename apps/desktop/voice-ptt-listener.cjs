'use strict';

const { spawn } = require('child_process');

const PTT_POWERSHELL = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class YzVoicePtt {
  delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint threadId);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [StructLayout(LayoutKind.Sequential)] struct MSG {
    public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y;
  }
  static bool ctrlL = false, ctrlR = false, altL = false, altR = false, held = false;
  static HookProc proc;
  static IntPtr Hook(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      int vk = Marshal.ReadInt32(lParam);
      int msg = wParam.ToInt32();
      bool down = msg == 0x0100 || msg == 0x0104;
      bool up = msg == 0x0101 || msg == 0x0105;
      if (vk == 0xA2) ctrlL = down; else if (vk == 0xA3) ctrlR = down;
      else if (vk == 0xA4) altL = down; else if (vk == 0xA5) altR = down;
      if (vk == 0x47) {
        bool chord = (ctrlL || ctrlR) && (altL || altR);
        if (down && chord && !held) {
          held = true;
          Console.Out.WriteLine("down");
          Console.Out.Flush();
        } else if (up && held) {
          held = false;
          Console.Out.WriteLine("up");
          Console.Out.Flush();
        }
      }
    }
    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
  }
  public static int Run() {
    proc = Hook;
    IntPtr hook = SetWindowsHookEx(13, proc, GetModuleHandle(null), 0);
    if (hook == IntPtr.Zero) return 2;
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
    UnhookWindowsHookEx(hook);
    return 0;
  }
}
'@
exit ([YzVoicePtt]::Run())`;

const DRIVE_WATCH_POWERSHELL = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class YzVoiceDriveWatch {
  delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint threadId);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] static extern int GetMessage(out MSG msg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] static extern void PostQuitMessage(int code);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [StructLayout(LayoutKind.Sequential)] struct MSG {
    public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y;
  }
  [StructLayout(LayoutKind.Sequential)] struct KBDLLHOOKSTRUCT {
    public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] struct MSLLHOOKSTRUCT {
    public int x; public int y; public uint mouseData; public uint flags; public uint time; public IntPtr dwExtraInfo;
  }
  static HookProc kbProc;
  static HookProc mouseProc;
  static bool triggered = false;
  static void Trigger(string source) {
    if (triggered) return;
    triggered = true;
    Console.Out.WriteLine(source);
    Console.Out.Flush();
    PostQuitMessage(0);
  }
  static IntPtr KbHook(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      KBDLLHOOKSTRUCT data = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
      if ((data.flags & 0x10) == 0) Trigger("user-input-keyboard");
    }
    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
  }
  static IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0) {
      MSLLHOOKSTRUCT data = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
      if ((data.flags & 0x01) == 0) Trigger("user-input-mouse");
    }
    return CallNextHookEx(IntPtr.Zero, nCode, wParam, lParam);
  }
  public static int Run() {
    kbProc = KbHook;
    mouseProc = MouseHook;
    IntPtr kb = SetWindowsHookEx(13, kbProc, GetModuleHandle(null), 0);
    IntPtr mouse = SetWindowsHookEx(14, mouseProc, GetModuleHandle(null), 0);
    if (kb == IntPtr.Zero || mouse == IntPtr.Zero) {
      if (kb != IntPtr.Zero) UnhookWindowsHookEx(kb);
      if (mouse != IntPtr.Zero) UnhookWindowsHookEx(mouse);
      return 2;
    }
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) { }
    UnhookWindowsHookEx(kb);
    UnhookWindowsHookEx(mouse);
    return 0;
  }
}
'@
exit ([YzVoiceDriveWatch]::Run())`;

function startVoicePttListener(options = {}) {
  if (process.platform !== 'win32' && !options.allowNonWindows) return null;
  const spawnFn = options.spawnFn || spawn;
  const onDown = options.onDown || (() => {});
  const onUp = options.onUp || (() => {});
  const onExit = options.onExit || (() => {});
  const logger = options.logger || console;
  const encoded = Buffer.from(PTT_POWERSHELL, 'utf16le').toString('base64');
  let stopping = false;
  let buffer = '';
  let stderrTail = '';
  let child;
  try {
    child = spawnFn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      encoded,
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    logger.warn?.('[voice-ptt] listener spawn failed:', err && err.message ? err.message : err);
    return null;
  }

  child.stdout?.on('data', (chunk) => {
    buffer += String(chunk || '');
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r/g, '').trim().toLowerCase();
      buffer = buffer.slice(newline + 1);
      if (line === 'down') {
        try { onDown(); } catch (err) { logger.warn?.('[voice-ptt] onDown failed:', err); }
      } else if (line === 'up') {
        try { onUp(); } catch (err) { logger.warn?.('[voice-ptt] onUp failed:', err); }
      }
    }
  });
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + String(chunk || '')).slice(-4_000);
  });
  child.on('error', (err) => {
    logger.warn?.('[voice-ptt] listener error:', err && err.message ? err.message : err);
    if (!stopping) onExit(String(err && err.message ? err.message : err));
  });
  child.on('exit', (code) => {
    if (!stopping) onExit(`exit ${code == null ? 'unknown' : code}${stderrTail ? ': ' + stderrTail.trim() : ''}`);
  });
  return {
    stop() {
      stopping = true;
      try { child.kill(); } catch { /* already gone */ }
    },
    isRunning: () => !stopping && child.exitCode == null,
  };
}

function startVoiceDriveWatch(options = {}) {
  if (process.platform !== 'win32' && !options.allowNonWindows) return null;
  const spawnFn = options.spawnFn || spawn;
  const onTakeover = options.onTakeover || (() => {});
  const onExit = options.onExit || (() => {});
  const logger = options.logger || console;
  const encoded = Buffer.from(DRIVE_WATCH_POWERSHELL, 'utf16le').toString('base64');
  let stopping = false;
  let notified = false;
  let buffer = '';
  let stderrTail = '';
  let child;
  try {
    child = spawnFn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      encoded,
    ], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    logger.warn?.('[voice-drive-watch] listener spawn failed:', err && err.message ? err.message : err);
    return null;
  }

  child.stdout?.on('data', (chunk) => {
    buffer += String(chunk || '');
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r/g, '').trim().toLowerCase();
      buffer = buffer.slice(newline + 1);
      if (!notified && line.startsWith('user-input')) {
        notified = true;
        try { onTakeover(line); } catch (err) { logger.warn?.('[voice-drive-watch] onTakeover failed:', err); }
      }
    }
  });
  child.stderr?.on('data', (chunk) => {
    stderrTail = (stderrTail + String(chunk || '')).slice(-4_000);
  });
  child.on('error', (err) => {
    logger.warn?.('[voice-drive-watch] listener error:', err && err.message ? err.message : err);
    if (!stopping && !notified) onExit(String(err && err.message ? err.message : err));
  });
  child.on('exit', (code) => {
    if (!stopping && !notified) onExit(`exit ${code == null ? 'unknown' : code}${stderrTail ? ': ' + stderrTail.trim() : ''}`);
  });
  return {
    stop() {
      stopping = true;
      try { child.kill(); } catch { /* already gone */ }
    },
    isRunning: () => !stopping && child.exitCode == null,
  };
}

module.exports = {
  startVoicePttListener,
  startVoiceDriveWatch,
  PTT_POWERSHELL,
  DRIVE_WATCH_POWERSHELL,
};
