import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = 'http://154.201.65.81/';
const api = new URL('api.php', source).toString();
const project = 'xiangjiao';
const groupKeys = ['interior', 'architecture', 'landscape', 'group_6y2csa'];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(root, 'apps/web/public/design-studio/prompt-studio');
const configPath = resolve(root, 'packages/ui/src/components/design-studio/promptStudioConfig.json');

async function snapshot(group) {
  const response = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'snapshot', project, group, revision: '' }),
  });
  if (!response.ok) throw new Error(`配置读取失败：${group} ${response.status}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`${group}: ${payload.error}`);
  return payload;
}

function imageName(url) {
  const ext = extname(new URL(url, source).pathname).toLowerCase() || '.jpg';
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 16);
  return `${hash}${ext}`;
}

async function cacheImage(url) {
  if (!url) return '';
  const absolute = new URL(url, source).toString();
  const filename = imageName(absolute);
  const target = resolve(publicDir, filename);
  const response = await fetch(absolute);
  if (!response.ok) throw new Error(`图片下载失败：${absolute} ${response.status}`);
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
  return filename;
}

await mkdir(publicDir, { recursive: true });
const groups = [];
for (const groupKey of groupKeys) {
  const payload = await snapshot(groupKey);
  const data = payload.data || {};
  const presets = [];
  for (const preset of data.presets || []) {
    const preview = preset.preview || {};
    const items = [];
    for (const item of preview.items || []) {
      const original = item.originalImage ? await cacheImage(item.originalImage) : '';
      const result = item.resultImage ? await cacheImage(item.resultImage) : '';
      items.push({
        id: String(item.id || ''),
        caption: String(item.caption || ''),
        status: String(item.status || 'reference'),
        width: Number(item.width) || 0,
        height: Number(item.height) || 0,
        originalImage: original,
        resultImage: result,
      });
    }
    presets.push({
      key: String(preset.key || ''),
      name: String(preset.name || preset.key || '未命名预设'),
      sections: preset.sections && Object.keys(preset.sections).length ? preset.sections : undefined,
      preview: {
        defaultItemId: String(preview.defaultItemId || items[0]?.id || ''),
        items,
      },
    });
  }
  groups.push({
    key: groupKey,
    name: String(data.name || groupKey),
    icon: String(data.icon || ''),
    sections: data.sections || {},
    presets,
  });
}

const output = {
  source,
  project,
  fetchedAt: new Date().toISOString(),
  groups,
};
await writeFile(configPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Synced ${groups.length} groups, ${groups.reduce((sum, group) => sum + group.presets.length, 0)} presets`);
