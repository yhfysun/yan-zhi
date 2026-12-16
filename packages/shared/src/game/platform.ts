export type GamePlatformId = 'wechat' | 'alipay' | 'steam';

export type GamePlatformConnectionStatus =
  | 'connected'
  | 'pending-login'
  | 'needs-verification'
  | 'error'
  | 'disconnected';

export type GamePlatformAuthMode = 'browser-session' | 'official-cli' | 'api-token' | 'manual';

export type GamePlatformResourceType =
  | 'minigame'
  | 'app'
  | 'depot'
  | 'ad-unit'
  | 'subject'
  | 'unknown';

export interface GamePlatformResource {
  id: string;
  connectionId: string;
  platform: GamePlatformId;
  type: GamePlatformResourceType;
  externalId: string;
  name: string;
  status: string;
  metadata: Record<string, unknown>;
  discoveredAt: number;
}

export interface GamePlatformConnection {
  id: string;
  platform: GamePlatformId;
  accountLabel: string;
  externalAccountId?: string;
  status: GamePlatformConnectionStatus;
  authMode: GamePlatformAuthMode;
  hasSecret: boolean;
  metadata: Record<string, unknown>;
  lastVerifiedAt?: number;
  createdAt: number;
  updatedAt: number;
  resources: GamePlatformResource[];
}

export const GAME_PLATFORM_IDS: readonly GamePlatformId[] = ['wechat', 'alipay', 'steam'];

export function isGamePlatformId(value: unknown): value is GamePlatformId {
  return GAME_PLATFORM_IDS.includes(value as GamePlatformId);
}
