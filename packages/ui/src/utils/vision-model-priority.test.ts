import { describe, expect, it } from 'vitest';
import type { Model, Platform } from '@yan-zhi/shared';
import {
  isHomeLocalVisionModel,
  isLikelyVisionModel,
  orderVisionCandidates,
} from './vision-model-priority';

function model(partial: Partial<Model> & Pick<Model, 'id' | 'platformId' | 'modelId'>): Model {
  return {
    type: 'llm',
    enabled: true,
    visible: true,
    ...partial,
  } as Model;
}

describe('vision-model-priority', () => {
  it('capabilities 为空但名称/描述明确可看图的模型也识别为视觉模型', () => {
    expect(isLikelyVisionModel(model({
      id: 'vlm', platformId: 'home', modelId: 'qwen3.5-4b-vlm',
      description: '本机 Q8 量化，支持视觉与编码', capabilities: [],
    }))).toBe(true);
    expect(isLikelyVisionModel(model({
      id: 'text', platformId: 'cloud', modelId: 'spark-x2.6-1.7b',
      capabilities: ['reasoning'],
    }))).toBe(false);
  });

  it('本机 VLM 候选排在云端视觉模型和当前文本模型之前', () => {
    const platforms = [
      { id: 'home', name: '本机模型（llm）', apiUrl: 'https://vigorduovex.xyz/local-llm/v1' },
      { id: 'cloud', name: '天材 AI', apiUrl: 'https://vip.tiancaiai.cn' },
      { id: 'xf', name: '讯飞星辰', apiUrl: 'https://maas.xfyun.cn/v2' },
    ] as Platform[];
    const homeVlm = model({
      id: 'home-vlm', platformId: 'home', modelId: 'qwen3.5-4b-vlm',
      description: '本机 Q8 量化，支持视觉与编码', capabilities: [],
    });
    const cloudVision = model({
      id: 'cloud-vision', platformId: 'cloud', modelId: 'gpt-4o-mini',
      capabilities: ['vision'],
    });
    const currentText = model({
      id: 'current', platformId: 'xf', modelId: 'spark-x2.6-1.7b',
      capabilities: ['reasoning'],
    });
    expect(isHomeLocalVisionModel(homeVlm, platforms[0])).toBe(true);
    expect(orderVisionCandidates(
      [currentText, cloudVision, homeVlm],
      platforms,
      currentText,
    ).map((m) => m.id)).toEqual(['home-vlm', 'cloud-vision']);
  });
});
