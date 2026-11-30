export const PHONE_USE_MODEL_TOOL_NAMES = [
  'phone_status',
  'phone_observe',
  'phone_tap',
  'phone_type',
  'phone_scroll',
  'phone_back',
  'phone_home',
  'phone_open_app',
  'phone_list_apps',
  'phone_background_observe',
  'phone_background_tap',
  'phone_background_type',
  'phone_background_scroll',
  'phone_background_back',
  'phone_background_open_app',
  'phone_background_stop',
  'phone_stop',
] as const;

export type PhoneUseModelToolName = typeof PHONE_USE_MODEL_TOOL_NAMES[number];

const PHONE_USE_MODEL_TOOL_SET = new Set<string>(PHONE_USE_MODEL_TOOL_NAMES);

export function isPhoneUseToolName(name: string): name is PhoneUseModelToolName {
  return PHONE_USE_MODEL_TOOL_SET.has(String(name || ''));
}

export interface PhoneUseBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PhoneUseNode {
  ref: string;
  text: string;
  description: string;
  className: string;
  viewId: string;
  clickable: boolean;
  editable: boolean;
  scrollable: boolean;
  enabled: boolean;
  focused: boolean;
  password: boolean;
  sensitive: boolean;
  bounds: PhoneUseBounds;
  centerX: number;
  centerY: number;
}

export interface PhoneUseSnapshot {
  packageName: string;
  windowTitle: string;
  revision: string;
  capturedAt: number;
  blocked: boolean;
  blockedReason: string;
  nodes: PhoneUseNode[];
  truncated: boolean;
}

export interface PhoneUseStatus {
  supported: boolean;
  connected: boolean;
  paused: boolean;
  packageName: string;
  windowTitle: string;
  reason: string;
}

export interface WirelessDebugStatus {
  supported: boolean;
  stateReadable: boolean;
  developerOptionsEnabled: boolean;
  usbDebuggingEnabled: boolean;
  wirelessDebuggingEnabled: boolean;
  wirelessPort: string;
  androidVersion: string;
  pairingSupported: boolean;
  pairingInProgress: boolean;
  paired: boolean;
  adbConnected: boolean;
  shellUid: string;
  deviceGuid: string;
  wirelessHost: string;
  wirelessConnectPort: string;
  discoveryActive: boolean;
  discoveredServices: WirelessDebugService[];
  helperConnected: boolean;
  helperDisplayId: number;
  backgroundPackage: string;
  reason: string;
}

export interface WirelessDebugService {
  name: string;
  host: string;
  port: number;
  kind: 'pairing' | 'connect';
}

export interface WirelessDebugPairInput {
  host: string;
  port: number;
  code: string;
  connectPort?: number;
}

export interface WirelessDebugConnectInput {
  host?: string;
  port?: number;
}

export interface WirelessDebugActionResult {
  ok: boolean;
  message: string;
  deviceGuid?: string;
  shellUid?: string;
}

export interface WirelessDebugDiscoveryResult {
  ok: boolean;
  services: WirelessDebugService[];
  reason: string;
}

export interface BackgroundDisplayActionResult {
  ok: boolean;
  message: string;
  displayId?: number;
  component?: string;
}
