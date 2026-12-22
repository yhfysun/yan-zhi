import { describe, expect, it } from 'vitest';
import {
  CHAT_READING_WIDTH_DEFAULT,
  CHAT_READING_WIDTH_MAX,
  CHAT_READING_WIDTH_MIN,
  CHAT_READING_WIDTH_STORAGE_KEY,
  chatReadingMaxForColumn,
  clampChatReadingWidth,
  readStoredChatReadingWidth,
} from './useChatReadingWidth';

describe('chat reading column width', () => {
  it('clamps persisted and dragged values to the supported range', () => {
    expect(clampChatReadingWidth(200)).toBe(CHAT_READING_WIDTH_MIN);
    expect(clampChatReadingWidth(900.4)).toBe(900);
    expect(clampChatReadingWidth(9999)).toBe(CHAT_READING_WIDTH_MAX);
    expect(clampChatReadingWidth(Number.NaN)).toBe(CHAT_READING_WIDTH_DEFAULT);
  });

  it('reads only a valid saved width and falls back to 760', () => {
    const get = (value: string | null) => ({ getItem: (key: string) => key === CHAT_READING_WIDTH_STORAGE_KEY ? value : null });
    expect(readStoredChatReadingWidth(get('920'))).toBe(920);
    expect(readStoredChatReadingWidth(get(null))).toBe(760);
    expect(readStoredChatReadingWidth(get('100'))).toBe(760);
    expect(readStoredChatReadingWidth(get('5000'))).toBe(760);
    expect(readStoredChatReadingWidth({ getItem: () => { throw new Error('blocked'); } })).toBe(760);
  });

  it('caps the effective width so both side handles remain reachable', () => {
    expect(chatReadingMaxForColumn(1260)).toBe(CHAT_READING_WIDTH_MAX);
    expect(chatReadingMaxForColumn(1000)).toBe(952);
    expect(chatReadingMaxForColumn(500)).toBe(CHAT_READING_WIDTH_MIN);
  });
});
