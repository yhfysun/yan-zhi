/**
 * mobile-dispatch.ts — 移动端指挥台「自动派活」：按任务内容自动选择模式与主智能体
 * 规则确定性优先（不发请求、毫秒级），命中关键词计分最高者；歧义/空文本回落办公助手。
 */
import { ALL_WORKFORCE_MODES } from './workforce-modes';

const MODE_KEYWORDS: Record<string, string[]> = {
  dev: ['代码', '编程', 'bug', '报错', '接口', '前端', '后端', '函数', '重构', '脚本', 'python', 'java', 'vue', 'ts', 'git', '修复'],
  embedded: ['嵌入式', '板卡', '烧录', '串口', '单片机固件', 'stm32', 'esp32'],
  ops: ['运维', 'docker', '服务器', '数据库', '部署', 'nginx', 'k8s', '日志'],
  sec: ['安全', '漏洞', '渗透', '扫描', '审计', '加固'],
  qa: ['测试', '用例', '压测', '接口测试', '自动化测试', '回归'],
  wf: ['工作流', '流程编排', '节点', 'dag'],
  rpa: ['rpa', '自动化操作', '批量操作', '定时任务', '录制'],
  clip: ['剪辑', '剪视频', '剪一条', '剪个', '口播视频', '字幕', '成片', '转场', '配音剪辑'],
  director: ['短剧', '漫剧', '分镜', '口播', '导演', '剧本'],
  'design-studio': ['设计', '海报', 'logo', '户型', '平面图', '装修', '效果图', '看房', '线稿'],
  'modeling-studio': ['建模', '3d模型', '网格', 'stl', 'glb', 'uv', '贴图'],
  'cnc-studio': ['数控', 'cnc', '加工', '切片', '3d打印', '刀路'],
  'electronics-studio': ['电路', '原理图', 'pcb', '电子', '元器件', 'erc'],
  novel: ['小说', '章节', '写作', '故事', '网文', '续写'],
  shop: ['店铺', '商品', 'listing', '电商', '上架', '选品', '利润'],
  'video-commerce': ['带货', '带货视频', '商品图', '卖货', '短视频带货'],
  live: ['直播', '直播间', '互动玩法'],
  'game-studio': ['游戏', '关卡', '玩法', 'remix'],
  learning: ['学习', '背单词', '刷题', '课程', '单词', '考试', '复习'],
  'visual-learning': ['可视化学习', '几何', '物理图像', '函数图像', '三维图鉴'],
  career: ['求职', '简历', '面试', '岗位', '招聘'],
  office: ['文档', '表格', 'ppt', '总结', '会议', '邮件', '计划', '整理资料', '汇报'],
};

const MODE_SET = new Set(ALL_WORKFORCE_MODES.map((m) => m.key));

export interface MobileDispatchPick {
  modeKey: string;
  modeShort: string;
  agentRole: string;
  score: number;
}

/** 按任务文本自动选模式；无命中或空文本回落 office */
export function inferMobileTaskMode(text: string): string {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return 'office';
  let best = 'office';
  let bestScore = MODE_KEYWORDS.office.filter((k) => raw.includes(k)).length > 0 ? 0.5 : 0;
  for (const [mode, words] of Object.entries(MODE_KEYWORDS)) {
    if (!MODE_SET.has(mode)) continue;
    let score = 0;
    for (const kw of words) {
      if (raw.includes(kw.toLowerCase())) score += kw.length > 2 ? 2 : 1;
    }
    if (score > bestScore) {
      best = mode;
      bestScore = score;
    }
  }
  return best;
}

export function isWorkforceModeKey(modeKey: string): boolean {
  return MODE_SET.has(modeKey);
}

/** 自动派活预览：模式 + 主智能体角色名 */
export function previewMobileDispatch(text: string, roleLabelOf: (modeKey: string) => string): MobileDispatchPick {
  const modeKey = inferMobileTaskMode(text);
  const meta = ALL_WORKFORCE_MODES.find((m) => m.key === modeKey) || ALL_WORKFORCE_MODES.find((m) => m.key === 'office');
  return {
    modeKey,
    modeShort: meta?.short || '办公模式',
    agentRole: roleLabelOf(modeKey),
    score: 0,
  };
}
