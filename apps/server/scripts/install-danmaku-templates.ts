// 弹幕玩法模板安装（game-studio · 直播互动）
//
// 用法（在 apps/server 下）：
//   DATA_DIR=<数据目录> npx tsx scripts/install-danmaku-templates.ts
// 重复执行安全：模板 id 由 slug 确定性生成，upsert 收敛。
//
// 模板来源为本仓库自研（apps/server/src/plugins/game-studio/danmaku-templates.ts），
// 玩法移植自 packages/ui/src/components/live/danmaku/，许可随仓库（UNLICENSED）。
import { createHash } from 'node:crypto';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { DANMAKU_PLAY_SPECS, buildDanmakuPlayFiles } from '../src/plugins/game-studio/danmaku-templates.js';

function deterministicTemplateId(slug: string): string {
  return `gt_${createHash('sha256').update(`yanzhi-danmaku:${slug}`).digest('hex').slice(0, 32)}`;
}

function main(): void {
  let ok = 0;
  for (const spec of DANMAKU_PLAY_SPECS) {
    const id = deterministicTemplateId(spec.slug);
    const record = installGameTemplate({
      id,
      title: spec.title,
      description: spec.description,
      runtime: 'canvas2d',
      orientation: 'portrait',
      entry: 'index.html',
      builtin: true,
      provenance: {
        source: `yanzhi@danmaku:${spec.key}`,
        license: 'UNLICENSED',
        author: '言智游戏工作室',
        modifications: '由直播模块玩法移植为独立可编辑工程：视觉重做、接入 __yzDanmakuHandler 弹幕桥、增加确定性仿真钩子',
      },
      files: buildDanmakuPlayFiles(spec),
    });
    console.log(`✓ ${spec.key} → ${record.id}（${record.title}）`);
    ok++;
  }
  console.log(`\n完成：${ok}/${DANMAKU_PLAY_SPECS.length} 个弹幕玩法模板入库。`);
}

main();
