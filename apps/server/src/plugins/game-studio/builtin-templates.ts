// 内置游戏模板的“开机自动装配”。
//
// 背景：弹幕 / OpenGame 模板此前只能靠 `apps/server/scripts/install-*.ts` 手动灌库，
//   新装环境里 game_template_list 默认看不到。本模块把“代码自带的内置模板”收敛成一处，
//   在 game-studio 插件 activate() 时**幂等装配**：
//   - 模板 id 由 slug 确定性生成（sha256），registerGameTemplate 为 ON CONFLICT(id) DO UPDATE，
//     故每次启动安全、不产生重复；
//   - 已存在的模板跳过，避免每轮重写文件、且尊重用户在库里把模板禁用的选择（enabled 不被覆盖）；
//   - 全程 try/catch：任一内置模板装配失败都不得阻断插件激活。
//
// 新增内置模板：往 BUILTIN_TEMPLATES 里加一项即可。
import { createHash } from 'node:crypto';
import { installGameTemplate } from '../../services/game-template-store.js';
import { getGameTemplate } from '../../services/game-project-store.js';
import {
  VOCAB_QUEST_DEFAULT,
  buildVocabQuestFiles,
  type VocabQuestSpec,
} from './vocab-quest-template.js';

function deterministicTemplateId(namespace: string, slug: string): string {
  return `gt_${createHash('sha256').update(`${namespace}:${slug}`).digest('hex').slice(0, 32)}`;
}

interface BuiltinTemplateDef {
  namespace: string;
  spec: VocabQuestSpec;
  files: () => Array<{ path: string; content: string }>;
}

// 代码自带的内置模板清单（单词闯关：源自公众号「书呆不呆」教程，风格参考不背单词 / 百词斩 / 多邻国）
const BUILTIN_TEMPLATES: BuiltinTemplateDef[] = [
  {
    namespace: 'yanzhi-vocab-quest',
    spec: VOCAB_QUEST_DEFAULT,
    files: () => buildVocabQuestFiles(VOCAB_QUEST_DEFAULT),
  },
];

/**
 * 幂等装配内置游戏模板。返回已安装 / 已跳过的模板 id，供调用方按需记录。
 * 绝不抛错：失败信息收集进返回值，由调用方决定是否打印。
 */
export function ensureBuiltinGameTemplates(): { installed: string[]; skipped: string[]; errors: string[] } {
  const installed: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  for (const def of BUILTIN_TEMPLATES) {
    const id = deterministicTemplateId(def.namespace, def.spec.slug);
    try {
      if (getGameTemplate(id)) {
        skipped.push(id);
        continue;
      }
      installGameTemplate({
        id,
        title: def.spec.title,
        description: def.spec.description,
        runtime: 'canvas2d',
        orientation: 'portrait',
        entry: 'index.html',
        builtin: true,
        provenance: {
          source: `${def.namespace}:${def.spec.slug}`,
          license: 'UNLICENSED',
          author: '言智游戏工作室',
          modifications:
            '依据公众号「书呆不呆」背单词闯关教程固化为本仓库自研可 Remix 游戏工程，内置自动装配；' +
            '6 题型（认词卡/听音选词/看义选词/拼写挑战/例句填空/错题复习）、词根拆解 + 视觉联想 + 真实例句反馈、' +
            '连击/爱心/关卡地图表现层（多邻国风格），含 design/knowledge.json 与 __yzGameTestHooks 以支持 groundTruth / 六道验收',
        },
        files: def.files(),
      });
      installed.push(id);
    } catch (error) {
      errors.push(`${def.spec.slug}: ${(error as Error)?.message || String(error)}`);
    }
  }
  return { installed, skipped, errors };
}
