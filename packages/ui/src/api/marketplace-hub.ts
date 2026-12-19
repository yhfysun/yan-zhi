import { api } from './client';

export type MarketItemType = 'agent' | 'skill' | 'tool';

export interface MarketChannel {
  id: string;
  workspaceId: string | null;
  scope: 'official' | 'workspace';
  kind: MarketItemType;
  name: string;
  description: string;
  enabled: boolean;
  listingCount: number;
  hidden: boolean;
  canManage: boolean;
  canSubmit: boolean;
}

export interface MarketListing {
  id: string;
  listingId: string;
  channelId: string;
  itemType: MarketItemType;
  itemId: string;
  ownerUserId: string;
  name: string;
  description: string;
  version: number;
  installs: number;
  hidden: boolean;
  mine: boolean;
  canManage: boolean;
  avatar?: string | null;
  category?: string;
  type?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MarketListingVersion {
  version: number;
  note: string;
  createdBy: string;
  createdAt: number;
}

export const marketplaceHubApi = {
  listChannels(kind?: MarketItemType) {
    return api.get<{ officialMarketplaceEnabled: boolean; items: MarketChannel[] }>(
      `/marketplace-hub/channels${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`,
    );
  },
  createChannel(body: { kind: MarketItemType; name: string; description?: string }) {
    return api.post<MarketChannel>('/marketplace-hub/channels', body);
  },
  updateChannel(id: string, body: { name?: string; description?: string; enabled?: boolean }) {
    return api.patch<MarketChannel>(`/marketplace-hub/channels/${encodeURIComponent(id)}`, body);
  },
  deleteChannel(id: string) {
    return api.delete<{ ok: boolean }>(`/marketplace-hub/channels/${encodeURIComponent(id)}`);
  },
  hideChannel(id: string, hidden: boolean) {
    return api.patch<MarketChannel>(`/marketplace-hub/channels/${encodeURIComponent(id)}/hide`, { hidden });
  },
  listItems(channelId: string) {
    return api.get<MarketListing[]>(`/marketplace-hub/channels/${encodeURIComponent(channelId)}/items`);
  },
  submitItem(channelId: string, itemType: MarketItemType, itemId: string) {
    return api.post<MarketListing>(`/marketplace-hub/channels/${encodeURIComponent(channelId)}/items`, {
      itemType,
      itemId,
    });
  },
  setPublished(listingId: string, published: boolean) {
    return api.patch<MarketListing>(`/marketplace-hub/listings/${encodeURIComponent(listingId)}`, { published });
  },
  hideListing(listingId: string, hidden: boolean) {
    return api.patch<MarketListing>(`/marketplace-hub/listings/${encodeURIComponent(listingId)}/hide`, { hidden });
  },
  listVersions(listingId: string) {
    return api.get<MarketListingVersion[]>(`/marketplace-hub/listings/${encodeURIComponent(listingId)}/versions`);
  },
  restoreVersion(listingId: string, versionNo: number) {
    return api.post<MarketListing>(`/marketplace-hub/listings/${encodeURIComponent(listingId)}/restore`, { versionNo });
  },
  pull(listingId: string) {
    return api.post<{ id: string; itemType: MarketItemType; name: string; version: number }>(
      `/marketplace-hub/listings/${encodeURIComponent(listingId)}/pull`,
      {},
    );
  },
};
