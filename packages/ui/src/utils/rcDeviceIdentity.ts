/**
 * 远控中继 · 设备身份（云端中继设备发现 / 同账号直控共用）。
 * 与移动端剪贴板同步共用同一份 deviceId（clip_sync_device_id），没有则生成并持久化到 rc_device_id。
 */
export function rcDeviceIdentity(): { deviceId: string; deviceName: string } {
  const read = (k: string): string => {
    try {
      return localStorage.getItem(k) || '';
    } catch {
      return '';
    }
  };
  const write = (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  };
  let id = read('clip_sync_device_id') || read('rc_device_id');
  if (!id) {
    const bytes = new Uint8Array(8);
    try {
      crypto.getRandomValues(bytes);
    } catch {
      for (let i = 0; i < 8; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    id = 'd_' + Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    write('rc_device_id', id);
  }
  const name = read('clip_sync_device_name') || read('rc_device_name') || defaultDeviceName();
  return { deviceId: id, deviceName: name };
}

/** 未自定义时的默认设备名：同账号设备列表里一眼看出是手机还是电脑（2026-12-27） */
function defaultDeviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'Android 手机';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone';
  if (/Windows/i.test(ua)) return 'Windows 电脑';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac 电脑';
  if (/Linux/i.test(ua)) return 'Linux 电脑';
  return '设备';
}
