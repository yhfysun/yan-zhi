import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.join(here, '..', 'src', 'services', 'web-session-chat.ts'), 'utf8');

describe('网页会话连接测试模型保护', () => {
  it('只用纯文本模型，切换失败时发送前中止并继续尝试其他文本模型', () => {
    expect(source).toContain("config.preset === 'tiancai'");
    expect(source).toContain("'gpt-6.2-instant-wm', 'gpt-5-mini'");
    expect(source).toContain(".filter((modelId) => findTiancaiWebSessionModel(modelId)?.type === 'llm')");
    expect(source).toContain('webSessionModelsForPreset(config.preset)');
    expect(source).toContain('网页会话模型切换失败');
    expect(source).toContain('已取消发送以避免误用图片模型消耗额度');
    expect(source).toContain('if (/模型切换失败|未找到模型|模型分组|模型切换按钮/.test(lastError)) continue;');
  });
});
