// 成长守护 · Android 原生能力桥（零新增依赖，读取 Capacitor 注入的 Guardian 插件）。
// Web / 桌面端统一降级为 L0 应用内守护，不把「未授权」伪装成「已锁定」。
export interface GuardianNativeStatus {
  usageAccess: boolean;
  overlay: boolean;
  deviceAdmin: boolean;
  serviceRunning: boolean;
  capabilityLevel: 0 | 1 | 2;
  foregroundPackage: string;
  lastEvent: string;
  lastEventAt: number;
  blockedPackage: string;
  eyeCareMin: number;
  lockUntil: number;
}

export interface GuardianPolicy {
  whitelist: string[];
  eyeCareMin: number;
  lockUntil: number;
}

interface GuardianPluginLike {
  status(): Promise<GuardianNativeStatus>;
  requestUsageAccess(): Promise<void>;
  requestOverlay(): Promise<void>;
  requestDeviceAdmin(): Promise<void>;
  lockScreen(): Promise<void>;
  setPolicy(options: { whitelist: string; eyeCareMin: number; lockUntil: number }): Promise<void>;
  startGuardian(options: { whitelist: string; eyeCareMin: number; lockUntil: number }): Promise<void>;
  stopGuardian(): Promise<void>;
}

const UNSUPPORTED_STATUS: GuardianNativeStatus = {
  usageAccess: false, overlay: false, deviceAdmin: false, serviceRunning: false,
  capabilityLevel: 0, foregroundPackage: '', lastEvent: '', lastEventAt: 0,
  blockedPackage: '', eyeCareMin: 0, lockUntil: 0,
};

function plugin(): GuardianPluginLike | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as any).Capacitor;
  return cap?.Plugins?.Guardian ?? null;
}

export const guardianNative = {
  isSupported(): boolean {
    return !!plugin();
  },
  async status(): Promise<GuardianNativeStatus> {
    const p = plugin();
    return p ? await p.status() : { ...UNSUPPORTED_STATUS };
  },
  async requestUsageAccess(): Promise<void> {
    await plugin()?.requestUsageAccess();
  },
  async requestOverlay(): Promise<void> {
    await plugin()?.requestOverlay();
  },
  async requestDeviceAdmin(): Promise<void> {
    await plugin()?.requestDeviceAdmin();
  },
  async lockScreen(): Promise<void> {
    await plugin()?.lockScreen();
  },
  async startGuardian(policy: GuardianPolicy): Promise<void> {
    await plugin()?.startGuardian({
      whitelist: JSON.stringify(policy.whitelist),
      eyeCareMin: policy.eyeCareMin,
      lockUntil: policy.lockUntil,
    });
  },
  async setPolicy(policy: GuardianPolicy): Promise<void> {
    await plugin()?.setPolicy({
      whitelist: JSON.stringify(policy.whitelist),
      eyeCareMin: policy.eyeCareMin,
      lockUntil: policy.lockUntil,
    });
  },
  async stopGuardian(): Promise<void> {
    await plugin()?.stopGuardian();
  },
};
