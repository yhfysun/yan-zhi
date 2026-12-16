export interface GameTemplateLike {
  id: string;
  title: string;
  description: string;
  runtime: string;
  orientation: 'landscape' | 'portrait';
  provenance?: { source: string; license: string; author: string };
}

const COVERS: Record<string, string> = {
  chibi3d: new URL('../../assets/game-templates/chibi-3d.webp', import.meta.url).href,
  chibi: new URL('../../assets/game-templates/chibi.webp', import.meta.url).href,
  stars: new URL('../../assets/game-templates/stars.webp', import.meta.url).href,
  debate: new URL('../../assets/game-templates/debate.webp', import.meta.url).href,
  surname: new URL('../../assets/game-templates/surname.webp', import.meta.url).href,
  mbti: new URL('../../assets/game-templates/mbti.webp', import.meta.url).href,
};

// OpenGame 移植模板自带封面，随 UI 资源打包，不依赖后端重启即可直接显示。
const OPEN_GAME_COVERS = import.meta.glob('../../assets/game-templates/opengame/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

function openGameCover(slug: string): string {
  if (!slug) return '';
  const hit = Object.entries(OPEN_GAME_COVERS).find(([file]) => file.endsWith(`/${slug}.webp`));
  return hit?.[1] || '';
}

export function gameTemplateKey(tpl: GameTemplateLike): string {
  const source = String(tpl.provenance?.source || '');
  const match = /^yanzhi@danmaku3d:([^:]+)$/.exec(source) || /^yanzhi@danmaku:([^:]+)$/.exec(source);
  return match?.[1] || '';
}

export function isLiveDanmakuTemplate(tpl: GameTemplateLike): boolean {
  return !!gameTemplateKey(tpl);
}

export function isThreeDTemplate(tpl: GameTemplateLike): boolean {
  return tpl.runtime === 'three3d' || String(tpl.provenance?.source || '').includes('danmaku3d');
}

export function liveTemplateRank(tpl: GameTemplateLike): number {
  const order = ['chibi3d', 'stars', 'debate', 'surname', 'mbti', 'chibi'];
  const index = order.indexOf(gameTemplateKey(tpl));
  return index < 0 ? order.length : index;
}

export function templateCover(tpl: GameTemplateLike): string {
  const key = gameTemplateKey(tpl);
  if (COVERS[key]) return COVERS[key];
  const source = String(tpl.provenance?.source || '');
  const match = /^opengame@[^:]+:templates\/games\/([^/]+)$/.exec(source);
  if (match) {
    const bundled = openGameCover(match[1]);
    if (bundled) return bundled;
    return `/api/plugin/game-studio/templates/${encodeURIComponent(tpl.id)}/cover`;
  }
  return '';
}

export function templateAudienceHint(tpl: GameTemplateLike): string {
  const key = gameTemplateKey(tpl);
  const hints: Record<string, string> = {
    chibi: '发「风 / 火」推进火攻，发「守 / 稳」守住结局；1 / 2 可直接选边。',
    chibi3d: '发「东风 / 火」点燃长江火攻，礼物触发火雨；1 / 2 可直接选边。',
    stars: '发「点灯 / 观星」聚星力，发「守心」压回天命。',
    debate: '发「甜」或「咸」投票，礼物加速本阵营，50% 是中线。',
    surname: '发自己的姓加入笔画阵营，礼物和连发都会抬升榜单。',
    mbti: '发四字母人格（如 INFP）点亮矩阵，I / E 两方实时抢榜。',
  };
  return hints[key] || '评论触发玩法关键词，礼物提供更高权重的战局反馈。';
}

export function templateBadges(tpl: GameTemplateLike): string[] {
  const key = gameTemplateKey(tpl);
  if (!key) return [tpl.runtime === 'three3d' ? '3D 场景' : 'Canvas 2D', tpl.orientation === 'portrait' ? '竖屏' : '横屏'];
  const mode = isThreeDTemplate(tpl) ? '3D 直播' : '直播互动';
  const extra: Record<string, string> = {
    chibi: '阵营对战',
    chibi3d: '实时战场',
    stars: '进度争夺',
    debate: '投票',
    surname: '榜单',
    mbti: '人格矩阵',
  };
  return [mode, extra[key] || '弹幕驱动'];
}
