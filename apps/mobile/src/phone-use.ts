import { Capacitor, registerPlugin } from '@capacitor/core';
import { registerPhoneUseDriver } from '@yan-zhi/ui';
import type {
  BackgroundDisplayActionResult,
  PhoneUseSnapshot,
  PhoneUseStatus,
  WirelessDebugActionResult,
  WirelessDebugConnectInput,
  WirelessDebugDiscoveryResult,
  WirelessDebugPairInput,
  WirelessDebugStatus,
} from '@yan-zhi/shared';
import type { PhoneUseAppInfo } from '@yan-zhi/ui';

interface NativeActionResult {
  ok: boolean;
  message: string;
}

interface PhoneUsePluginApi {
  status(): Promise<PhoneUseStatus>;
  openSettings(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  observe(options: { maxNodes?: number }): Promise<PhoneUseSnapshot>;
  tap(input: { ref?: string; x?: number; y?: number }): Promise<NativeActionResult>;
  doubleTap(input: { x: number; y: number }): Promise<NativeActionResult>;
  longPress(input: { x: number; y: number }): Promise<NativeActionResult>;
  swipe(input: { x1: number; y1: number; x2: number; y2: number; duration?: number }): Promise<NativeActionResult>;
  unlock(input?: { pin?: string; pattern?: string }): Promise<NativeActionResult>;
  lockState(): Promise<{ locked: boolean; secure: boolean; interactive: boolean }>;
  remoteInput(input: {
    op: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number;
    duration?: number; text?: string; key?: string;
  }): Promise<NativeActionResult>;
  typeText(input: { ref?: string; text: string }): Promise<NativeActionResult>;
  scroll(input: { ref?: string; direction: 'up' | 'down' | 'left' | 'right' }): Promise<NativeActionResult>;
  back(): Promise<NativeActionResult>;
  home(): Promise<NativeActionResult>;
  openApp(input: { packageName: string }): Promise<NativeActionResult>;
  listApps(): Promise<{ apps: PhoneUseAppInfo[] }>;
  wirelessDebugStatus(): Promise<WirelessDebugStatus>;
  openDeveloperOptions(): Promise<void>;
  openWirelessDebugging(): Promise<void>;
  startWirelessDebugDiscovery(): Promise<WirelessDebugDiscoveryResult>;
  stopWirelessDebugDiscovery(): Promise<WirelessDebugDiscoveryResult>;
  pairWirelessDebug(input: WirelessDebugPairInput): Promise<WirelessDebugActionResult>;
  connectWirelessDebug(input?: WirelessDebugConnectInput): Promise<WirelessDebugActionResult>;
  forgetWirelessDebugPairing(): Promise<void>;
  startBackgroundDisplay(input?: WirelessDebugConnectInput): Promise<BackgroundDisplayActionResult>;
  openBackgroundApp(input: { packageName: string }): Promise<BackgroundDisplayActionResult>;
  observeBackgroundDisplay(input: { maxNodes?: number }): Promise<PhoneUseSnapshot>;
  tapBackgroundDisplay(input: { ref?: string; x?: number; y?: number }): Promise<BackgroundDisplayActionResult>;
  typeBackgroundDisplay(input: { ref?: string; text: string }): Promise<BackgroundDisplayActionResult>;
  scrollBackgroundDisplay(input: { ref?: string; direction: 'up' | 'down' | 'left' | 'right' }): Promise<BackgroundDisplayActionResult>;
  backBackgroundDisplay(): Promise<BackgroundDisplayActionResult>;
  stopBackgroundDisplay(): Promise<void>;
}

const PhoneUse = registerPlugin<PhoneUsePluginApi>('PhoneUse');

export function isPhoneUseSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function registerAndroidPhoneUseDriver(): void {
  if (!isPhoneUseSupported()) return;
  registerPhoneUseDriver({
    isSupported: isPhoneUseSupported,
    status: () => PhoneUse.status(),
    openSettings: () => PhoneUse.openSettings(),
    resume: () => PhoneUse.resume(),
    stop: () => PhoneUse.stop(),
    observe: (options) => PhoneUse.observe(options || {}),
    tap: (input) => PhoneUse.tap(input),
    doubleTap: (input) => PhoneUse.doubleTap(input),
    longPress: (input) => PhoneUse.longPress(input),
    swipe: (input) => PhoneUse.swipe(input),
    unlock: (input) => PhoneUse.unlock(input || {}),
    lockState: () => PhoneUse.lockState(),
    remoteInput: (input) => PhoneUse.remoteInput(input),
    typeText: (input) => PhoneUse.typeText(input),
    scroll: (input) => PhoneUse.scroll(input),
    back: () => PhoneUse.back(),
    home: () => PhoneUse.home(),
    openApp: (packageName) => PhoneUse.openApp({ packageName }),
    listApps: async () => (await PhoneUse.listApps()).apps || [],
    wirelessDebugStatus: () => PhoneUse.wirelessDebugStatus(),
    openDeveloperOptions: () => PhoneUse.openDeveloperOptions(),
    openWirelessDebugging: () => PhoneUse.openWirelessDebugging(),
    startWirelessDebugDiscovery: () => PhoneUse.startWirelessDebugDiscovery(),
    stopWirelessDebugDiscovery: () => PhoneUse.stopWirelessDebugDiscovery(),
    pairWirelessDebug: (input) => PhoneUse.pairWirelessDebug(input),
    connectWirelessDebug: (input) => PhoneUse.connectWirelessDebug(input),
    forgetWirelessDebugPairing: () => PhoneUse.forgetWirelessDebugPairing(),
    startBackgroundDisplay: (input) => PhoneUse.startBackgroundDisplay(input),
    openBackgroundApp: (packageName) => PhoneUse.openBackgroundApp({ packageName }),
    observeBackgroundDisplay: (input) => PhoneUse.observeBackgroundDisplay(input || {}),
    tapBackgroundDisplay: (input) => PhoneUse.tapBackgroundDisplay(input),
    typeBackgroundDisplay: (input) => PhoneUse.typeBackgroundDisplay(input),
    scrollBackgroundDisplay: (input) => PhoneUse.scrollBackgroundDisplay(input),
    backBackgroundDisplay: () => PhoneUse.backBackgroundDisplay(),
    stopBackgroundDisplay: () => PhoneUse.stopBackgroundDisplay(),
  });
}
