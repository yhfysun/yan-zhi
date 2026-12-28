// 熟词僻义小词表（2026-12-27 英语线 P0）。
// 只收常见词的「熟悉含义 + 不常见含义」事实性短释义，供单词卡与学习包提示使用；
// 后续可扩充为独立内容包，不依赖闭源 APK 数据。
export const RARE_MEANINGS: Record<string, { common: string; rare: string }> = {
  address: { common: 'n. 地址', rare: 'v. 演讲；处理，解决' },
  book: { common: 'n. 书', rare: 'v. 预订' },
  desert: { common: 'n. 沙漠', rare: 'v. 抛弃；遗弃' },
  present: { common: 'adj. 现在的；出席的', rare: 'v. 呈现；赠送；n. 礼物' },
  company: { common: 'n. 公司', rare: 'n. 陪伴；同伴' },
  run: { common: 'v. 跑', rare: 'v. 经营；运转；n. 连续演出' },
  bank: { common: 'n. 银行', rare: 'n. 河岸' },
  spring: { common: 'n. 春天', rare: 'n. 泉；弹簧；v. 跳跃' },
  light: { common: 'n. 光；adj. 明亮的', rare: 'adj. 轻的；v. 点燃' },
  mean: { common: 'v. 意思是', rare: 'adj. 吝啬的；刻薄的' },
  plant: { common: 'n. 植物', rare: 'n. 工厂；v. 种植' },
  well: { common: 'adv. 好', rare: 'n. 井；adj. 健康的' },
  kind: { common: 'n. 种类', rare: 'adj. 友善的' },
  lie: { common: 'v. 躺', rare: 'v. 说谎；n. 谎言' },
  fair: { common: 'adj. 公平的', rare: 'n. 集市；展览会' },
};
