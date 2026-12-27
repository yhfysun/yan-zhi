// 设备信号/位置原生桥（Android YzDeviceSignal 插件）→ 暴露给共享 UI 读取基站/信号/电量。
// Web/桌面没有该原生插件时静默不注册，共享 UI 自动退回浏览器 navigator.geolocation。
import { registerPlugin } from '@capacitor/core';

interface YzDeviceSignalBridge {
  requestLocationPermission?: () => Promise<void>;
  getSignal?: () => Promise<{
    carrier?: string;
    networkType?: string;
    signalDbm?: number;
    cellId?: string;
    lat?: number;
    lng?: number;
    accuracy?: number;
    battery?: number;
    permissionDenied?: boolean;
  }>;
}

export function registerDeviceSignalBridge(): void {
  if (typeof window === 'undefined') return;
  try {
    const plugin = registerPlugin<YzDeviceSignalBridge>('YzDeviceSignal');
    (window as unknown as { YzDeviceSignal?: YzDeviceSignalBridge }).YzDeviceSignal = plugin;
  } catch {
    /* 非原生环境：不注册，UI 自动走浏览器定位 */
  }
}
