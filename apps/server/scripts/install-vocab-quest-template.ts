// 单词闯关模板安装（game-studio · 学习教育）
//
// 用法（在 apps/server 下）：
//   DATA_DIR=<数据目录> npx tsx scripts/install-vocab-quest-template.ts
// 重复执行安全：模板 id 由 slug 确定性生成，upsert 收敛。
//
// 模板来源为本仓库自研（apps/server/src/plugins/game-studio/vocab-quest-template.ts），
// 玩法移植自公众号「书呆不呆」《让学生主动背单词，老师看这篇就够了！》的单词闯关教程，许可随仓库（UNLICENSED）。
import { createHash } from 'node:crypto';
import { installGameTemplate } from '../src/services/game-template-store.js';
import { VOCAB_QUEST_DEFAULT, buildVocabQuestFiles } from '../src/plugins/game-studio/vocab-quest-template.js';

function deterministicTemplateId(slug: string): string {
  return `gt_${createHash('sha256').update(`yanzhi-vocab-quest:${slug}`).digest('hex').slice(0, 32)}`;
}

function main(): void {
  const spec = VOCAB_QUEST_DEFAULT;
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
      source: `yanzhi@vocab-quest:${spec.slug}`,
      license: 'UNLICENSED',
      author: '言智游戏工作室',
      modifications:
        '依据公众号「书呆不呆」背单词闯关教程，固化为本仓库自研可 Remix 游戏工程：6 题型（认词卡/听音选词/看义选词/拼写挑战/例句填空/错题复习）、Web Speech 发音、错题收集，并补齐 design/knowledge.json 与 __yzGameTestHooks 以支持 groundTruth / 六道验收',
    },
    files: buildVocabQuestFiles(spec),
  });
  console.log(`✓ ${spec.slug} → ${record.id}（${record.title}）`);
  console.log('\n完成：单词闯关模板入库。在 game_template_list 可查到，Remix 后即可用。');
}

main();
