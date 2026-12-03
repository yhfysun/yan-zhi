import type { StoryChapterStatus, StoryProjectKind } from './index.js';

export interface StoryExampleChapter {
  title: string;
  content: string;
  status: StoryChapterStatus;
}

export interface StoryExampleDefinition {
  id: string;
  title: string;
  kind: StoryProjectKind;
  genre: string;
  logline: string;
  description: string;
  targetChapters: number;
  targetChapterWords: number;
  chapters: StoryExampleChapter[];
}

export const STORY_EXAMPLE_DEFINITIONS: readonly StoryExampleDefinition[] = [
  {
    id: 'tide-letter',
    title: '潮汐来信',
    kind: 'long-novel',
    genre: '悬疑',
    logline: '旧码头每逢退潮都会出现一封没有寄件人的信，而收信人总在七天后失踪。',
    description: '从一封异常来信进入小镇秘密，适合练习悬念铺设、线索回收和多章连载。',
    targetChapters: 24,
    targetChapterWords: 3200,
    chapters: [
      {
        title: '第一章 退潮线',
        status: 'draft',
        content: '凌晨四点十七分，雾隐镇的潮水退到第七码头最外侧的缆桩。\n\n林砚蹲在湿滑的石阶上，用手电照见木缝里卡着一只灰蓝色信封。信封没有邮票，没有寄件人，正面只写着他的名字，墨迹却已经洇成了旧年的形状。\n\n镇上的老人说，退潮线露出来的东西不要捡。可林砚认得信封右下角那道月牙形的折痕，那是母亲失踪前写给他的最后一封信才有的记号。\n\n他拆开信封，里面只有一张从旧船票上撕下来的纸片：七天后，不要让灯塔熄灭。',
      },
      {
        title: '第二章 第七码头',
        status: 'planned',
        content: '',
      },
    ],
  },
  {
    id: 'borrowed-number',
    title: '借来的第七码',
    kind: 'short-story',
    genre: '都市',
    logline: '外卖员捡到一部只会接收明日订单的手机，却被要求配送一件不该存在的东西。',
    description: '单场景、高密度的都市短篇，适合练习人物动机、反转和完整短篇结构。',
    targetChapters: 1,
    targetChapterWords: 6000,
    chapters: [
      {
        title: '第一章 明日订单',
        status: 'draft',
        content: '夜里十一点，周放把最后一单奶茶挂上电动车，才发现车筐里多了一部没有锁屏的手机。\n\n屏幕只停在一个配送页面：取件地址是已经被拆除的旧百货商场，收件人写着他的名字，送达时间却是明天早上八点。备注栏只有一句话——不要打开蓝色盒子。\n\n他本想报警，手机却弹出一条新的消息：今晚迟到一分钟，明早少一个选择。\n\n周放抬头看向商场黑洞洞的正门，忽然想起自己七岁那年，父亲就是从这里提着蓝色礼盒离开的。',
      },
    ],
  },
  {
    id: 'last-night-flight',
    title: '最后一班夜航',
    kind: 'short-story',
    genre: '科幻',
    logline: '一架每天重复坠毁的夜航班机，只有第一次登机的乘客记得每次事故后的清晨。',
    description: '用有限场景建立科幻规则与时间循环，适合练习信息边界、世界观和结尾收束。',
    targetChapters: 1,
    targetChapterWords: 8000,
    chapters: [
      {
        title: '第一章 第三次日出',
        status: 'draft',
        content: '飞机第三次断成两截时，顾栖已经能准确数出右翼起火前会有四秒安静。\n\n引擎停止轰鸣，乘客的尖叫像被玻璃隔在外面。她握住前排座椅，等待海面撞进舷窗的那一下。下一瞬，她又在候机厅的塑料椅上醒来，航班信息牌仍旧显示零点和目的地“临川”。\n\n第一次，她以为那是梦。第二次，她在七号登机口看见昨天被送进急救室的男孩。第三次，男孩递给顾栖一张皱巴巴的登机牌，背面写着：别让飞机起飞。\n\n顾栖翻过自己的票，背面也有字，只是笔迹属于十年后的她。',
      },
    ],
  },
];

export function getStoryExampleDefinition(exampleId: string): StoryExampleDefinition | undefined {
  return STORY_EXAMPLE_DEFINITIONS.find((example) => example.id === exampleId);
}
