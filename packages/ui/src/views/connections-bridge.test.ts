/**
 * 连接器向导本地化（2026-10-17 P0/P1）—— 源码锚点守门。
 *
 * 钉四类退化点：
 *   ① 平台卡片徽标（本地·免公网 / 需公网地址）不许消失；
 *   ② 飞书引导必须改成长连接口径（老的「填回调地址拿 Verify Token」步骤必须删干净，
 *      否则用户被引去配公网回调 = 本地化改造白做）；
 *   ③ 个人微信一键面板（安装 job 轮询 / 扫码状态轮询 / QR 渲染 / 保存后装配）全链在位；
 *   ④ 企微 Token/AESKey 一键生成（43 位 AESKey 长度是平台硬规定，写错必配不上）。
 * 锚点用足够长的固定语句，避免被注释文本骗过（同日 server 测试 m2 教训）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(fileURLToPath(import.meta.url), '..');
const SRC = readFileSync(resolve(here, 'Connections.vue'), 'utf8');

describe('① 平台卡片徽标', () => {
  it('★ 飞书/钉钉/个人微信标「免公网」，企业微信标「需公网地址」', () => {
    expect(SRC).toContain('<span class="choice-badge ok">长连接·免公网</span>');
    expect(SRC).toContain('<span class="choice-badge ok">本地·免公网</span>');
    expect(SRC).toContain('<span class="choice-badge warn">需公网地址</span>');
    // 个人微信卡片必须紧跟免公网徽标（badge 与卡片的对应关系不许错位）
    expect(SRC).toMatch(/choice-badge ok">本地·免公网<\/span>\s*<div class="choice-title">个人微信<\/div>/);
  });
});

describe('② 飞书引导：长连接口径', () => {
  it('★ 必须引导「使用长连接接收事件」并订阅 receive_v1', () => {
    expect(SRC).toContain('使用长连接接收事件');
    expect(SRC).toContain('im.message.receive_v1');
    expect(SRC).toContain('保存后言智自动建立长连接收消息，无需公网回调地址');
  });

  it('★★ 老的 webhook 引导必须删干净（留着就会把用户引去配公网回调）', () => {
    expect(SRC).not.toContain('/api/im/inbound/feishu');
    expect(SRC).not.toContain('拿到 <b>Verification Token</b>');
  });
});

describe('③ 个人微信一键面板', () => {
  it('★ 安装 / 登录 / 装配三组端点调用齐全', () => {
    expect(SRC).toContain("'/im/openclaw/status'");
    expect(SRC).toContain("'/im/openclaw/install'");
    expect(SRC).toContain("'/im/openclaw/install-job'");
    expect(SRC).toContain("'/im/openclaw/login/start'");
    expect(SRC).toContain("'/im/openclaw/login/status'");
    expect(SRC).toContain("'/im/openclaw/bridge/assemble'");
  });

  it('★ 扫码状态轮询里渲染 QR（用插件打印的备用链接 URL 生成），保存后自动装配', () => {
    expect(SRC).toContain('ocQrDataUrl.value = await QRCode.toDataURL(url,');
    expect(SRC).toMatch(/provider === 'wechat-personal'[\s\S]{0,200}bridge\/assemble/);
  });

  it('★ 老的「在服务器安装 ClawBot」误导文案必须不存在', () => {
    expect(SRC).not.toContain('在服务器安装');
    expect(SRC).not.toContain('/api/im/inbound/wechat-personal'); // 回调地址已改为服务端内聚的桥接路由
  });
});

describe('④ 企微凭据一键生成', () => {
  it('★ Token 24 位 / EncodingAESKey 43 位（平台硬规定）', () => {
    expect(SRC).toContain("const len = kind === 'token' ? 24 : 43;");
    expect(SRC).toContain("genWechatCreds('token')");
    expect(SRC).toContain("genWechatCreds('aes')");
  });
});

describe('⑤ IM 目标模板绑定', () => {
  it('★ 连接器表单加载目标模板并把选择写回连接器配置', () => {
    expect(SRC).toContain('/llm/goal-templates');
    expect(SRC).toContain('v-model="form.goalTemplateId"');
    expect(SRC).toContain('goalTemplateId: f.goalTemplateId || null');
    expect(SRC).toContain('goalTemplateId: config.goalTemplateId ||');
  });

  it('★ 支持多条关键词到不同目标模板的有序规则', () => {
    expect(SRC).toContain('v-for="(rule, index) in form.goalRules"');
    expect(SRC).toContain('keywordsText.split(/[,，\\n]+/)');
    expect(SRC).toContain('goalRules,');
    expect(SRC).toContain('addGoalRule');
  });
});

describe('⑥ 机器人执行配置', () => {
  it('★ 连接器卡片展示模式、智能体、模型和工作区', () => {
    expect(SRC).toContain('class="execution-summary" aria-label="机器人执行配置"');
    expect(SRC).toContain('modeLabel(c.botProfile?.mode)');
    expect(SRC).toContain('agentLabel(c.botProfile?.agentId)');
    expect(SRC).toContain('modelLabel(c.botProfile)');
    expect(SRC).toContain('spaceLabel(c.botProfile?.spaceId)');
  });

  it('★ 向导加载智能体/模型/空间并复用主题皮肤变量组件', () => {
    expect(SRC).toContain('<ImExecutionProfileFields');
    expect(SRC).toContain("api.get<any[]>('/agents')");
    expect(SRC).toContain("api.get<any[]>('/platforms/all-models')");
    expect(SRC).toContain("api.get<any[]>('/spaces')");
    expect(SRC).toContain('/im/connectors/${editingId.value}/profile');
  });
});

describe('⑦ 凭据加密与入站 ACL', () => {
  it('★ 编辑已有机器人时密钥只显示已配置状态', () => {
    expect(SRC).toContain("secretPlaceholder('appSecret')");
    expect(SRC).toContain("secretPlaceholder('verificationToken')");
    expect(SRC).toContain("secretHelp('clientSecret'");
    expect(SRC).toContain('留空保持不变');
  });

  it('★ 向导接入白名单策略并显示最近拦截身份', () => {
    expect(SRC).toContain('<ImAccessPolicyFields');
    expect(SRC).toContain('<ImPairingPanel');
    expect(SRC).toContain('/im/connectors/${connectorId}/access');
    expect(SRC).toContain('accessSummary(c.accessPolicy)');
    expect(SRC).toContain('c.pendingApprovals');
    expect(SRC).toContain('allowedCommands');
  });

  it('★ 完整配置二维码走显式导出端点，不再从脱敏列表拼配置', () => {
    expect(SRC).toContain('/im/connectors/${c.id}/export');
    expect(SRC).not.toContain("JSON.stringify({ provider: c.provider, name: c.name, config: c.config })");
  });

  it('★ 运行状态面板可查看待审批、投递队列并显式重试失败消息', () => {
    expect(SRC).toContain('openRunState(c)');
    expect(SRC).toContain('/im/approvals?connectorId=');
    expect(SRC).toContain('/im/connectors/${connector.id}/outbox?limit=50');
    expect(SRC).toContain("'/im/outbox/retry'");
    expect(SRC).toContain("'/im/outbox/flush'");
    expect(SRC).toContain('重试失败并处理');
  });

  it('★ 运行状态抽屉避开顶栏，并支持 Esc 与初始焦点', () => {
    expect(SRC).toContain(':global(.el-drawer.run-state-drawer)');
    expect(SRC).toContain('top: 56px !important');
    expect(SRC).toContain('ref="runStateCloseButton"');
    expect(SRC).toContain('@keydown.esc.stop.prevent="showRunState = false"');
    expect(SRC).toContain("window.addEventListener('keydown', onGlobalKeydown, true)");
  });

  it('★ 待确认投递提供送达确认与二次确认重发，不静默重试', () => {
    expect(SRC).toContain("item.status === 'uncertain'");
    expect(SRC).toContain('确认已送达');
    expect(SRC).toContain('确认重发');
    expect(SRC).toContain('/im/outbox/${encodeURIComponent(item.id)}/resolve');
    expect(SRC).toContain("action: 'mark_sent'");
    expect(SRC).toContain('confirmDuplicate: true');
  });
});
