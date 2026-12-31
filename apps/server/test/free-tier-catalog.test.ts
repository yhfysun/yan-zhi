// 官方免费额度标记守门（2026-12-31 多渠道接入方案 P0）。
//
// ★ 守门点：
//   ① freeTier 只允许出现在官方免费 API 预设上（订阅/网页渠道不标）；
//   ② 每条 freeTier 必须带非空 note 与 verifiedAt（UI 免责口径的数据来源）；
//   ③ FREE_TIER_PROVIDER_KEYS 与预设数据严格同步。

import { describe, it, expect } from 'vitest';
import {
  MODEL_PROVIDER_PRESETS,
  FREE_TIER_PROVIDER_KEYS,
  FREE_TIER_DISCLAIMER,
  findProviderPreset,
} from '@yan-zhi/shared';

describe('free-tier provider catalog', () => {
  it('六家官方免费 API 渠道已标记', () => {
    expect([...FREE_TIER_PROVIDER_KEYS].sort()).toEqual(
      ['aliyun-bailian', 'hunyuan-cloud', 'modelscope', 'volces-ark', 'xfyun-maas', 'zhipu-bigmodel'].sort(),
    );
  });

  it('每条 freeTier 均带非空 note 与 YYYY-MM 核验日期', () => {
    for (const p of MODEL_PROVIDER_PRESETS) {
      if (!p.freeTier) continue;
      expect(p.freeTier.note.trim(), `${p.key} 的 freeTier.note 不能为空`).not.toBe('');
      expect(p.freeTier.verifiedAt, `${p.key} 的 verifiedAt 格式`).toMatch(/^\d{4}-\d{2}$/);
    }
  });

  it('FREE_TIER_PROVIDER_KEYS 与预设数据严格同步', () => {
    const fromPresets = MODEL_PROVIDER_PRESETS.filter((p) => p.freeTier).map((p) => p.key);
    expect(fromPresets.length).toBe(FREE_TIER_PROVIDER_KEYS.size);
    for (const key of fromPresets) expect(FREE_TIER_PROVIDER_KEYS.has(key)).toBe(true);
  });

  it('标记渠道必须是可填 Key 的 API 协议（订阅/网页不标）', () => {
    for (const key of FREE_TIER_PROVIDER_KEYS) {
      const preset = findProviderPreset(key);
      expect(preset, key).toBeDefined();
      expect(['openai', 'anthropic', 'openai-responses', 'gemini']).toContain(preset!.protocol);
    }
  });

  it('免责口径存在且非空', () => {
    expect(FREE_TIER_DISCLAIMER.length).toBeGreaterThan(10);
  });
});
