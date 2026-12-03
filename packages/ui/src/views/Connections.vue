<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h2 class="page-title">IM 机器人</h2>
        <div class="page-sub">接入飞书 / 企业微信 / 钉钉 / 个人微信，并绑定执行模式、智能体和工作区</div>
      </div>
      <el-button type="primary" :icon="Plus" @click="openCreate">添加机器人</el-button>
    </header>

    <div v-if="loading" class="connector-grid">
      <div v-for="n in 3" :key="n" class="connector-card skeleton-card">
        <el-skeleton animated :rows="4" />
      </div>
    </div>
    <el-empty v-else-if="connectors.length === 0" description="还没有 IM 机器人，点右上角添加" />
    <div v-else class="connector-grid">
      <el-card v-for="c in connectors" :key="c.id" class="connector-card">
        <div class="connector-head">
          <div :class="['provider-badge', c.provider]">{{ providerLabel(c.provider) }}</div>
          <el-switch v-model="c.enabled" @change="toggleEnabled(c)" />
        </div>
        <div class="connector-name">{{ c.name }}</div>
        <div class="connector-config">{{ configSummary(c) }}</div>
        <div class="execution-summary" aria-label="机器人执行配置">
          <span><b>{{ modeLabel(c.botProfile?.mode) }}</b><em>模式</em></span>
          <span><b>{{ agentLabel(c.botProfile?.agentId) }}</b><em>智能体</em></span>
          <span><b>{{ modelLabel(c.botProfile) }}</b><em>模型</em></span>
          <span><b>{{ spaceLabel(c.botProfile?.spaceId) }}</b><em>工作区</em></span>
          <span><b>{{ accessSummary(c.accessPolicy) }}</b><em>访问</em></span>
          <span><b>{{ c.pendingApprovals || 0 }} 条</b><em>待审批</em></span>
          <span><b>{{ outboxSummary(c.outbox) }}</b><em>消息</em></span>
        </div>
        <div v-if="c.provider === 'feishu'" class="feishu-auth">
          <span class="feishu-auth-state" :class="{ linked: c.feishuUserAuth?.linked }">
            {{ c.feishuUserAuth?.linked
              ? `用户身份已授权${c.feishuUserAuth.name ? '：' + c.feishuUserAuth.name : ''}`
              : '未授权用户身份 · 找人将遍历通讯录' }}
          </span>
          <el-button size="small" @click="startFeishuAuth(c)">
            {{ c.feishuUserAuth?.linked ? '重新授权' : '授权用户身份' }}
          </el-button>
          <el-button v-if="c.feishuUserAuth?.linked" size="small" text @click="disconnectFeishuAuth(c)">
            取消授权
          </el-button>
        </div>
        <div class="connector-actions">
          <el-button size="small" :icon="Bell" @click="openRunState(c)">状态</el-button>
          <el-button size="small" :icon="Connection" @click="testConnector(c)">测试</el-button>
          <el-button size="small" :icon="Promotion" @click="openExport(c)">导出码</el-button>
          <el-button size="small" :icon="Edit" @click="openEdit(c)">编辑</el-button>
          <el-button size="small" type="danger" :icon="Delete" @click="removeConnector(c)">删除</el-button>
        </div>
      </el-card>
    </div>

    <!-- 配置向导 -->
    <el-dialog v-model="showWizard" :title="editingId ? '编辑机器人' : '添加机器人'" width="640px" :close-on-click-modal="false">
      <el-steps :active="step" finish-status="success" align-center class="wizard-steps">
        <el-step title="方式" />
        <el-step title="平台" />
        <el-step title="取参数" />
        <el-step title="填写" />
        <el-step title="测试" />
        <el-step title="完成" />
      </el-steps>

      <div class="wizard-body">
        <!-- 步骤 0：选方式 -->
        <div v-if="step === 0" class="step-choice">
          <button type="button" class="choice-card" @click="step = 1">
            <el-icon :size="26"><EditPen /></el-icon>
            <div class="choice-title">手动配置</div>
            <div class="choice-desc">按向导去官方后台拿参数，逐步填入</div>
          </button>
          <button type="button" class="choice-card" @click="pickImport">
            <el-icon :size="26"><Upload /></el-icon>
            <div class="choice-title">扫码 / 图片导入</div>
            <div class="choice-desc">从已配好的设备导出的二维码图片，一键导入</div>
          </button>
          <input ref="importInput" type="file" accept="image/*" style="display: none" @change="onImportFile" />
        </div>

        <!-- 步骤 1：选平台 -->
        <div v-else-if="step === 1" class="step-choice">
          <button type="button" class="choice-card" @click="chooseProvider('feishu')">
            <span class="choice-badge ok">长连接·免公网</span>
            <div class="choice-title">飞书</div>
            <div class="choice-desc">企业自建应用，收发消息</div>
          </button>
          <button type="button" class="choice-card" @click="chooseProvider('wechat')">
            <span class="choice-badge warn">需公网地址</span>
            <div class="choice-title">企业微信</div>
            <div class="choice-desc">自建应用，收发消息</div>
          </button>
          <button type="button" class="choice-card" @click="chooseProvider('dingtalk')">
            <span class="choice-badge ok">本地·免公网</span>
            <div class="choice-title">钉钉（Stream 模式）</div>
            <div class="choice-desc">企业内部应用机器人，无需公网回调</div>
          </button>
          <button type="button" class="choice-card" @click="chooseProvider('wechat-personal')">
            <span class="choice-badge ok">本地·免公网</span>
            <div class="choice-title">个人微信</div>
            <div class="choice-desc">一键安装 + 扫码登录，AI 自动回复</div>
          </button>
        </div>

        <!-- 步骤 2：取参数引导 -->
        <div v-else-if="step === 2" class="step-guide">
          <template v-if="form.provider === 'feishu'">
            <ol class="guide-list">
              <li>打开 <a href="https://open.feishu.cn/app" target="_blank" rel="noopener">飞书开放平台</a>，创建「企业自建应用」</li>
              <li>在「凭证与基础信息」页拿到 <b>App ID</b>（cli_ 开头）和 <b>App Secret</b></li>
              <li>在「事件与回调」把订阅方式选为<b>「使用长连接接收事件」</b>，添加事件 <code>im.message.receive_v1</code></li>
              <li>在「权限管理」开通 <code>im:message</code> 等权限并发布版本</li>
            </ol>
            <div class="guide-callback">保存后言智自动建立长连接收消息，无需公网回调地址</div>
          </template>
          <template v-else-if="form.provider === 'wechat'">
            <ol class="guide-list">
              <li>登录 <a href="https://work.weixin.qq.com/" target="_blank" rel="noopener">企业微信管理后台</a>，在「应用管理」创建自建应用</li>
              <li>在「我的企业」拿到 <b>Corp ID</b>；应用详情页拿到 <b>Secret</b> 和 <b>Agent ID</b></li>
              <li>在「接收消息 > API 接收」把下方生成的 <b>Token</b> 和 <b>EncodingAESKey</b> 粘贴进去，并填回调地址</li>
            </ol>
            <div class="guide-callback">回调地址：<code>{{ callbackBase }}/api/im/inbound/wechat</code></div>
            <div class="guide-callback">收消息必须公网可达（平台限制）；下方 Token / EncodingAESKey 可一键生成后粘贴进后台</div>
          </template>
          <template v-else-if="form.provider === 'dingtalk'">
            <ol class="guide-list">
              <li>打开 <a href="https://open.dingtalk.com/" target="_blank" rel="noopener">钉钉开放平台</a>（手机钉钉扫码登录），在「应用开发 > 企业内部开发」创建应用</li>
              <li>在「凭证与基础信息」页拿到 <b>Client ID</b>（即 AppKey）和 <b>Client Secret</b>（即 AppSecret）</li>
              <li>在「应用功能 > 机器人与消息推送」打开机器人配置开关，勾选 <b>Stream 模式</b>，然后发布应用</li>
              <li>在「权限管理」开通 <b>企业内机器人发送消息权限</b></li>
            </ol>
            <div class="guide-callback">Stream 模式无需配置回调地址，服务端自动建立长连接收消息</div>
          </template>
          <template v-else>
            <ol class="guide-list">
              <li>全程<b>在本机</b>完成：下一步一键安装 OpenClaw 网关与微信通道插件</li>
              <li>手机微信扫描言智里显示的二维码完成登录（如提示验证码，直接在向导里输入）</li>
              <li>保存后自动装配桥接：微信消息由言智 AI 处理并自动回复</li>
            </ol>
            <div class="guide-callback">无需公网地址；本机 Node 不满足版本要求时向导会自动下载托管运行时</div>
          </template>
        </div>

        <!-- 步骤 3：填表单 -->
        <div v-else-if="step === 3" class="step-form">
          <el-form label-width="110px">
            <el-form-item label="名称">
              <el-input v-model="form.name" placeholder="如：团队通知机器人" />
            </el-form-item>
            <ImExecutionProfileFields
              v-model="executionProfile"
              :agents="executionAgents"
              :models="executionModels"
              :spaces="executionSpaces"
              :platforms="executionPlatforms"
            />
            <ImAccessPolicyFields v-model="accessPolicy" :attempts="accessAttempts" />
            <ImPairingPanel
              v-if="editingId"
              :connector-id="editingId"
            />
            <el-form-item label="目标模板">
              <el-select v-model="form.goalTemplateId" clearable filterable placeholder="不绑定">
                <el-option
                  v-for="template in goalTemplates"
                  :key="template.id"
                  :value="template.id"
                  :label="template.name"
                />
              </el-select>
            </el-form-item>
            <div class="goal-rule-editor">
              <div class="goal-rule-head">
                <span>目标规则</span>
                <el-button size="small" :icon="Plus" @click="addGoalRule">添加规则</el-button>
              </div>
              <div v-for="(rule, index) in form.goalRules" :key="rule.id" class="goal-rule-row">
                <el-input v-model="rule.name" placeholder="规则名称" />
                <el-input v-model="rule.keywordsText" placeholder="关键词，用逗号分隔" />
                <el-select v-model="rule.templateId" filterable placeholder="目标模板">
                  <el-option
                    v-for="template in goalTemplates"
                    :key="template.id"
                    :value="template.id"
                    :label="template.name"
                  />
                </el-select>
                <el-button circle type="danger" :icon="Delete" @click="removeGoalRule(index)" />
              </div>
            </div>
            <template v-if="form.provider === 'feishu'">
              <el-form-item label="App ID">
                <el-input v-model="form.appId" placeholder="cli_xxxxxxxx" />
                <span class="field-help">凭证与基础信息页顶部</span>
              </el-form-item>
              <el-form-item label="App Secret">
                <el-input v-model="form.appSecret" type="password" show-password :placeholder="secretPlaceholder('appSecret')" />
                <span class="field-help">{{ secretHelp('appSecret', '同页，点「显示」复制') }}</span>
              </el-form-item>
              <el-form-item label="Verify Token">
                <el-input v-model="form.verificationToken" :placeholder="secretPlaceholder('verificationToken')" />
                <span class="field-help">{{ secretHelp('verificationToken', '事件与回调页，配回调后生成（收消息必需）') }}</span>
              </el-form-item>
            </template>
            <template v-else-if="form.provider === 'wechat'">
              <el-form-item label="Corp ID">
                <el-input v-model="form.corpId" />
                <span class="field-help">我的企业页的企业ID</span>
              </el-form-item>
              <el-form-item label="Secret">
                <el-input v-model="form.secret" type="password" show-password :placeholder="secretPlaceholder('secret')" />
                <span class="field-help">{{ secretHelp('secret', '应用详情页的 Secret') }}</span>
              </el-form-item>
              <el-form-item label="Agent ID">
                <el-input v-model="form.agentId" />
                <span class="field-help">应用详情页的 AgentId</span>
              </el-form-item>
            <el-form-item label="Token">
              <el-input v-model="form.token" :placeholder="secretPlaceholder('token')">
                <template #append>
                  <el-button @click="genWechatCreds('token')">生成</el-button>
                </template>
              </el-input>
              <span class="field-help">接收消息 > API接收 设置的 Token（收消息必需，可一键生成）</span>
            </el-form-item>
            <el-form-item label="EncodingAESKey">
              <el-input v-model="form.encodingAesKey" :placeholder="secretPlaceholder('encodingAesKey')">
                <template #append>
                  <el-button @click="genWechatCreds('aes')">生成</el-button>
                </template>
              </el-input>
              <span class="field-help">同页 43 位 EncodingAESKey（加密模式收消息必需，可一键生成）</span>
            </el-form-item>
            </template>
            <template v-else-if="form.provider === 'dingtalk'">
              <el-form-item label="Client ID">
                <el-input v-model="form.clientId" placeholder="钉钉应用 AppKey" />
                <span class="field-help">凭证与基础信息页的 Client ID / AppKey</span>
              </el-form-item>
              <el-form-item label="Client Secret">
                <el-input v-model="form.clientSecret" type="password" show-password :placeholder="secretPlaceholder('clientSecret')" />
                <span class="field-help">{{ secretHelp('clientSecret', '同页的 Client Secret / AppSecret') }}</span>
              </el-form-item>
            </template>
            <!-- 个人微信一键面板（与名称同屏） -->
            <div v-if="form.provider === 'wechat-personal'" class="oc-panel">
              <div class="oc-env">
                <template v-if="ocEnv">
                  <span :class="ocEnv.nodeOk ? 'oc-ok' : 'oc-bad'">Node {{ ocEnv.nodeVersion || '缺失' }}</span>
                  <span :class="ocEnv.openclawVersion ? 'oc-ok' : 'oc-bad'">OpenClaw {{ ocEnv.openclawVersion || '未安装' }}</span>
                  <span :class="ocEnv.gatewayRunning ? 'oc-ok' : 'oc-bad'">Gateway {{ ocEnv.gatewayRunning ? '运行中' : '未运行' }}</span>
                </template>
                <span v-else class="oc-bad">环境检测中…</span>
              </div>
              <div v-if="ocLogs.length" class="oc-logs">
                <div v-for="(l, i) in ocLogs" :key="i">{{ l }}</div>
              </div>
              <div class="oc-actions">
                <el-button :loading="ocInstalling" :disabled="ocReady" @click="ocInstall">
                  {{ ocEnv?.openclawVersion ? '已安装' : '一键安装' }}
                </el-button>
                <el-button type="primary" :loading="ocLoginPolling" :disabled="!ocReady || ocLoginDone" @click="ocStartLogin">
                  {{ ocLoginDone ? '已连接' : '扫码连接' }}
                </el-button>
                <el-button v-if="ocLoginPolling" @click="ocCancelLogin">取消</el-button>
              </div>
              <div v-if="ocLoginPolling && ocNeedVerify" class="oc-verify">
                <el-input v-model="ocVerify" placeholder="输入手机微信收到的验证码" size="small" @keyup.enter="ocSendVerify" />
                <el-button size="small" type="primary" @click="ocSendVerify">提交验证码</el-button>
              </div>
              <div v-if="ocQrDataUrl" class="oc-qr">
                <img :src="ocQrDataUrl" alt="微信登录二维码" />
                <div class="oc-qr-tip">手机微信扫码登录；过期会自动刷新</div>
              </div>
              <div v-if="ocStatusText" class="oc-status" :class="{ bad: ocStatusBad }">{{ ocStatusText }}</div>
            </div>
          </el-form>
        </div>

        <!-- 步骤 4：测试并保存 -->
        <div v-else-if="step === 4" class="step-test">
          <el-alert
            v-if="testResult === 'fail'"
            type="error"
            :title="testError || '测试失败'"
            show-icon
            :closable="false"
            class="test-alert"
          />
          <el-alert
            v-else
            type="info"
            title="点「测试并保存」将先保存连接器，再尝试获取 access_token 验证凭据是否正确。"
            show-icon
            :closable="false"
            class="test-alert"
          />
        </div>

        <!-- 步骤 5：完成 -->
        <div v-else-if="step === 5" class="step-done">
          <el-icon :size="40" class="done-icon"><CircleCheckFilled /></el-icon>
          <div class="done-text">机器人已保存并验证通过</div>
          <div class="done-sub">到左侧导航「消息」即可查看会话；调整执行配置后发送 /new 开始新会话</div>
        </div>
      </div>

      <template #footer>
        <el-button @click="showWizard = false">取消</el-button>
        <el-button v-if="step > 0 && step < 4" :icon="ArrowLeft" @click="step--">上一步</el-button>
        <el-button v-if="step === 1" type="primary" disabled>请选择平台</el-button>
        <el-button v-if="step === 2" type="primary" :icon="ArrowRight" @click="step = 3">下一步</el-button>
        <el-button v-if="step === 3" type="primary" :icon="ArrowRight" @click="step = 4" :disabled="!form.name.trim()">下一步</el-button>
        <el-button v-if="step === 4" type="primary" :loading="saving || testing || ocAssembling" @click="testAndSave">测试并保存</el-button>
        <el-button v-if="step === 5" type="primary" @click="finishWizard">完成</el-button>
      </template>
    </el-dialog>

    <!-- 导出二维码 -->
    <el-dialog v-model="showQr" title="导出配置二维码" width="320px">
      <div class="qr-wrap">
        <img v-if="qrDataUrl" :src="qrDataUrl" alt="配置二维码" class="qr-img" />
        <div class="qr-secret-warning" role="alert">
          <el-icon><WarningFilled /></el-icon>
          <span>二维码包含连接器密钥，请仅交给可信设备，使用后及时删除图片。</span>
        </div>
        <div class="qr-tip">在另一台设备「添加连接器 > 扫码导入」识别此图，即可一键填入</div>
        <el-button v-if="qrDataUrl" :icon="Download" @click="downloadQr">保存图片</el-button>
      </div>
    </el-dialog>

    <el-drawer
      v-model="showRunState"
      :with-header="false"
      size="min(480px, 94vw)"
      class="run-state-drawer"
    >
      <div
        v-if="runStateConnector"
        class="run-state"
        @keydown.esc.stop.prevent="showRunState = false"
      >
        <header class="run-state-head">
          <div>
            <span>运行状态</span>
            <h2>{{ runStateConnector.name }}</h2>
          </div>
          <button
            ref="runStateCloseButton"
            type="button"
            aria-label="关闭运行状态"
            @click="showRunState = false"
          >
            <el-icon><Close /></el-icon>
          </button>
        </header>

        <div class="run-state-overview">
          <div><span>待审批</span><b>{{ runStateConnector.pendingApprovals || 0 }}</b></div>
          <div><span>投递中</span><b>{{ runStateConnector.outbox?.pending || 0 }}</b></div>
          <div :class="{ danger: runStateConnector.outbox?.failed }">
            <span>失败</span><b>{{ runStateConnector.outbox?.failed || 0 }}</b>
          </div>
          <div :class="{ warning: runStateConnector.outbox?.uncertain }">
            <span>待确认</span><b>{{ runStateConnector.outbox?.uncertain || 0 }}</b>
          </div>
        </div>

        <div class="run-state-actions">
          <el-button :icon="Refresh" :loading="runStateLoading" @click="refreshRunState()">刷新</el-button>
          <el-button
            type="primary"
            :icon="Promotion"
            :loading="runStateLoading"
            :disabled="runStateConnector.outbox?.uncertain && !runStateConnector.outbox?.failed"
            @click="processRunOutbox"
          >
            {{ runStateConnector.outbox?.uncertain && !runStateConnector.outbox?.failed
              ? '待人工确认'
              : runStateConnector.outbox?.failed
                ? '重试失败并处理'
                : '处理队列' }}
          </el-button>
        </div>

        <section class="run-state-section">
          <div class="run-state-section-head">
            <h3>待审批</h3>
            <span>{{ runApprovals.length }} 条</span>
          </div>
          <div v-if="runStateLoading && !runApprovals.length" class="run-state-empty">正在读取审批…</div>
          <div v-else-if="!runApprovals.length" class="run-state-empty">
            当前没有等待 IM 回复的审批。
          </div>
          <article v-for="approval in runApprovals" :key="approval.id" class="run-state-row">
            <div class="run-state-row-head">
              <b>{{ approvalKindLabel(approval.kind) }}</b>
              <span>{{ formatRunTime(approval.createdAt) }}</span>
            </div>
            <p>{{ approvalSummary(approval) }}</p>
            <small>
              请在对应 IM 会话中回复
              <template v-if="approval.expiresAt"> · {{ formatRunTime(approval.expiresAt) }} 前有效</template>
              · 任务会继续沿用原执行上下文。
            </small>
          </article>
        </section>

        <section class="run-state-section">
          <div class="run-state-section-head">
            <h3>消息投递</h3>
            <span>最近 {{ runOutbox.length }} 条</span>
          </div>
          <div v-if="runStateLoading && !runOutbox.length" class="run-state-empty">正在读取队列…</div>
          <div v-else-if="!runOutbox.length" class="run-state-empty">还没有待投递或历史消息。</div>
          <article v-for="item in runOutbox" :key="item.id" class="run-state-row">
            <div class="run-state-row-head">
              <b :class="['outbox-status', item.status]">{{ outboxStatusLabel(item.status) }}</b>
              <span>{{ formatRunTime(item.createdAt) }}</span>
            </div>
            <p>{{ outboxPreview(item) }}</p>
            <small>
              分片 {{ item.chunkIndex }}/{{ item.chunkTotal }} · 尝试 {{ item.attempts }} 次
              <template v-if="item.lastError"> · {{ item.lastError }}</template>
            </small>
            <div v-if="item.status === 'uncertain'" class="run-state-row-actions">
              <el-button size="small" :icon="CircleCheck" @click="confirmUncertainDelivered(item)">
                确认已送达
              </el-button>
              <el-button size="small" type="warning" plain :icon="Refresh" @click="confirmUncertainRetry(item)">
                确认重发
              </el-button>
            </div>
          </article>
        </section>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Plus, Promotion, Edit, Delete, Upload, EditPen, ArrowLeft, ArrowRight, CircleCheck, CircleCheckFilled, Download, Connection, WarningFilled, Bell, Refresh, Close } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { api, LOCAL_API_BASE } from '../api/client';
import ImExecutionProfileFields from '../components/im/ImExecutionProfileFields.vue';
import ImAccessPolicyFields from '../components/im/ImAccessPolicyFields.vue';
import ImPairingPanel from '../components/im/ImPairingPanel.vue';
import {
  defaultImAccessPolicy,
  defaultImExecutionProfile,
  type ImAccessAttempt,
  type ImAccessPolicyForm,
  type ImExecutionAgentOption,
  type ImExecutionModelOption,
  type ImExecutionPlatformOption,
  type ImExecutionProfileForm,
  type ImExecutionSpaceOption,
} from '../components/im/execution-profile';

const connectors = ref<any[]>([]);
const loading = ref(false);
const showWizard = ref(false);
const showQr = ref(false);
const qrDataUrl = ref('');
const showRunState = ref(false);
const runStateConnector = ref<any>(null);
const runStateCloseButton = ref<HTMLButtonElement | null>(null);
const runStateLoading = ref(false);
const runApprovals = ref<any[]>([]);
const runOutbox = ref<any[]>([]);
const step = ref(0);
const editingId = ref('');
const saving = ref(false);
const testing = ref(false);
const testResult = ref<'' | 'ok' | 'fail'>('');
const testError = ref('');
const importInput = ref<HTMLInputElement | null>(null);

const form = ref({
  provider: 'feishu',
  name: '',
  goalTemplateId: '',
  goalRules: [] as Array<{ id: string; name: string; keywordsText: string; templateId: string }>,
  appId: '',
  appSecret: '',
  verificationToken: '',
  corpId: '',
  secret: '',
  agentId: '',
  token: '',
  encodingAesKey: '',
  botName: '',
  clientId: '',
  clientSecret: '',
});
const goalTemplates = ref<Array<{ id: string; name: string }>>([]);
const executionProfile = ref<ImExecutionProfileForm>(defaultImExecutionProfile());
const executionAgents = ref<ImExecutionAgentOption[]>([]);
const executionModels = ref<ImExecutionModelOption[]>([]);
const executionSpaces = ref<ImExecutionSpaceOption[]>([]);
const executionPlatforms = ref<ImExecutionPlatformOption[]>([]);
const accessPolicy = ref<ImAccessPolicyForm>(defaultImAccessPolicy());
const accessAttempts = ref<ImAccessAttempt[]>([]);
const secretConfigured = ref<Record<string, boolean>>({});

const callbackBase = computed(() => {
  if (typeof window !== 'undefined' && window.location && window.location.origin && !window.location.origin.startsWith('file')) {
    return window.location.origin;
  }
  // file:// (Electron) 下没有可用 origin → 用本实例后端基址（端口随实例，不写死 3001）
  return LOCAL_API_BASE.replace(/\/api$/, '');
});

onMounted(() => {
  void load();
  void loadGoalTemplates();
  void loadExecutionOptions();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
});

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && showRunState.value) {
    showRunState.value = false;
  }
}

watch(showRunState, (open) => {
  if (open) window.addEventListener('keydown', onGlobalKeydown, true);
  else window.removeEventListener('keydown', onGlobalKeydown, true);
});

async function loadGoalTemplates() {
  const res = await api.get<any>('/llm/goal-templates');
  if (!('error' in res)) goalTemplates.value = res.data || [];
}

async function loadExecutionOptions() {
  const [agentsRes, modelsRes, spacesRes, platformsRes] = await Promise.all([
    api.get<any[]>('/agents'),
    api.get<any[]>('/platforms/all-models'),
    api.get<any[]>('/spaces'),
    api.get<any[]>('/platforms'),
  ]);
  if (!('error' in agentsRes)) {
    executionAgents.value = (agentsRes.data || []).filter((agent: any) => {
      const kind = agent.agent_kind ?? agent.agentKind ?? 'main';
      return kind !== 'sub' && agent.type !== 'workflow';
    });
  }
  if (!('error' in modelsRes)) {
    executionModels.value = (modelsRes.data || []).map((model: any) => ({
      id: model.id,
      platformId: model.platform_id,
      modelId: model.model_id,
      alias: model.alias,
      type: model.type,
      enabled: !!model.enabled,
      visible: model.visible === undefined || model.visible === null ? true : !!model.visible,
    }));
  }
  if (!('error' in spacesRes)) {
    executionSpaces.value = (spacesRes.data || []).map((space: any) => ({
      id: space.id,
      name: space.name,
      dirPath: space.dirPath || space.dir_path || '',
    }));
  }
  if (!('error' in platformsRes)) {
    executionPlatforms.value = (platformsRes.data || []).map((platform: any) => ({
      id: platform.id,
      name: platform.name,
    }));
  }
}

function addGoalRule() {
  form.value.goalRules.push({
    id: crypto.randomUUID(),
    name: '',
    keywordsText: '',
    templateId: '',
  });
}

function removeGoalRule(index: number) {
  form.value.goalRules.splice(index, 1);
}

async function load() {
  loading.value = true;
  const res = await api.get<any[]>('/im/connectors');
  loading.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  connectors.value = res.data || [];
}

function configFrom(f: typeof form.value) {
  const goalRules = f.goalRules
    .map((rule, index) => ({
      id: rule.id || `rule_${index + 1}`,
      name: rule.name.trim(),
      keywords: rule.keywordsText.split(/[,，\n]+/).map((item) => item.trim()).filter(Boolean),
      templateId: rule.templateId,
    }))
    .filter((rule) => rule.templateId && rule.keywords.length);
  if (f.provider === 'feishu') {
    return {
      appId: f.appId,
      appSecret: f.appSecret,
      verificationToken: f.verificationToken,
      goalTemplateId: f.goalTemplateId || null,
      goalRules,
    };
  }
  if (f.provider === 'wechat-personal') {
    // bridgeToken 由后端在创建/更新时生成并保留，前端不回传
    return { goalTemplateId: f.goalTemplateId || null, goalRules };
  }
  if (f.provider === 'dingtalk') {
    return {
      clientId: f.clientId,
      clientSecret: f.clientSecret,
      goalTemplateId: f.goalTemplateId || null,
      goalRules,
    };
  }
  return {
    corpId: f.corpId,
    secret: f.secret,
    agentId: f.agentId,
    token: f.token,
    encodingAesKey: f.encodingAesKey,
    goalTemplateId: f.goalTemplateId || null,
    goalRules,
  };
}

/** 企微 Token(3-32 位字母数字) / EncodingAESKey(43 位字母数字) 一键生成，用户只需粘贴进后台 */
function genWechatCreds(kind: 'token' | 'aes') {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const len = kind === 'token' ? 24 : 43;
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[buf[i] % alphabet.length];
  if (kind === 'token') form.value.token = out;
  else form.value.encodingAesKey = out;
}

// ===== 个人微信一键面板 =====
const ocEnv = ref<any>(null);
const ocInstalling = ref(false);
const ocJob = ref<any>(null);
const ocLoginPolling = ref(false);
const ocLogin = ref<any>(null);
const ocQrDataUrl = ref('');
const ocVerify = ref('');
const ocAssembling = ref(false);
let ocInstallTimer: ReturnType<typeof setTimeout> | null = null;
let ocLoginTimer: ReturnType<typeof setTimeout> | null = null;
let ocLastQrUrl = '';

const ocLogs = computed(() => ocJob.value?.logs || []);
const ocReady = computed(() => !!ocEnv.value?.openclawVersion);
const ocLoginDone = computed(() => ocLogin.value?.state?.phase === 'success' || !!ocEnv.value?.gatewayRunning);
const ocNeedVerify = computed(() => !!(ocLogin.value?.logs || []).some((l: string) => l.includes('验证码')));
const ocStatusText = computed(() => {
  const ls = ocLogin.value;
  if (ocAssembling.value) return '正在装配桥接并重启网关…';
  if (!ls) return '';
  const phase = ls.state?.phase;
  if (phase === 'success') return `✅ ${ls.state?.message || '微信连接成功'}`;
  if (phase === 'error') return `⛔ ${ls.state?.message || '登录失败'}`;
  if (phase === 'verifying') return '已扫码，正在验证…';
  if (phase === 'waiting_scan') return ocQrDataUrl.value ? '等待手机微信扫码…' : '正在获取二维码…';
  if (ls.active) return '登录进行中…';
  if (ls.exitCode != null && ls.exitCode !== 0) return `登录进程退出（code ${ls.exitCode}）`;
  return ls.state?.message || '';
});
const ocStatusBad = computed(() => {
  const phase = ocLogin.value?.state?.phase;
  return phase === 'error' || (!!ocLogin.value && !ocLogin.value.active && ocLogin.value.exitCode !== 0 && phase !== 'success');
});

async function refreshOcEnv() {
  const res = await api.get<any>('/im/openclaw/status');
  if (!('error' in res)) ocEnv.value = res.data;
}

function stopOcPolling() {
  if (ocInstallTimer) { clearTimeout(ocInstallTimer); ocInstallTimer = null; }
  if (ocLoginTimer) { clearTimeout(ocLoginTimer); ocLoginTimer = null; }
  ocInstalling.value = false;
  ocLoginPolling.value = false;
}

async function ocInstall() {
  ocInstalling.value = true;
  const r = await api.post<any>('/im/openclaw/install');
  if ('error' in r) {
    ocInstalling.value = false;
    ElMessage.error(r.error);
    return;
  }
  const poll = async () => {
    const jr = await api.get<any>('/im/openclaw/install-job');
    if (!('error' in jr) && jr.data) {
      ocJob.value = jr.data;
      if (jr.data.finishedAt || jr.data.step === 'error') {
        ocInstalling.value = false;
        if (jr.data.step === 'error') ElMessage.error(`安装失败：${jr.data.error}`);
        else ElMessage.success('安装完成');
        await refreshOcEnv();
        return;
      }
    }
    ocInstallTimer = setTimeout(poll, 2000);
  };
  void poll();
}

async function ocStartLogin() {
  const r = await api.post<any>('/im/openclaw/login/start');
  if ('error' in r) {
    ElMessage.error(r.error);
    return;
  }
  ocLogin.value = null;
  ocQrDataUrl.value = '';
  ocLastQrUrl = '';
  ocLoginPolling.value = true;
  const poll = async () => {
    const sr = await api.get<any>('/im/openclaw/login/status');
    if (!('error' in sr) && sr.data) {
      ocLogin.value = sr.data;
      const url = sr.data.state?.qrUrl || '';
      if (url && url !== ocLastQrUrl) {
        ocLastQrUrl = url;
        ocQrDataUrl.value = await QRCode.toDataURL(url, { width: 220, margin: 1 });
      }
      if (sr.data.state?.phase === 'success') {
        ocLoginPolling.value = false;
        ElMessage.success('微信连接成功');
        await refreshOcEnv();
        return;
      }
      if (sr.data.state?.phase === 'error' || (!sr.data.active && sr.data.exitCode !== 0)) {
        ocLoginPolling.value = false;
        return;
      }
    }
    ocLoginTimer = setTimeout(poll, 2000);
  };
  void poll();
}

async function ocCancelLogin() {
  await api.post('/im/openclaw/login/cancel');
  ocLoginPolling.value = false;
  if (ocLoginTimer) { clearTimeout(ocLoginTimer); ocLoginTimer = null; }
}

async function ocSendVerify() {
  const code = ocVerify.value.trim();
  if (!code) return;
  await api.post('/im/openclaw/login/verify', { code });
  ocVerify.value = '';
}

function resetForm() {
  editingId.value = '';
  testResult.value = '';
  testError.value = '';
  form.value = { provider: 'feishu', name: '', goalTemplateId: '', goalRules: [], appId: '', appSecret: '', verificationToken: '', corpId: '', secret: '', agentId: '', token: '', encodingAesKey: '', botName: '', clientId: '', clientSecret: '' };
  executionProfile.value = defaultImExecutionProfile();
  accessPolicy.value = defaultImAccessPolicy();
  accessAttempts.value = [];
  secretConfigured.value = {};
}

function openCreate() {
  resetForm();
  step.value = 0;
  showWizard.value = true;
}

function openEdit(c: any) {
  const config = c.config || {};
  const botProfile = c.botProfile || {};
  form.value = {
    provider: c.provider,
    name: c.name,
    goalTemplateId: config.goalTemplateId || '',
    goalRules: (Array.isArray(config.goalRules) ? config.goalRules : []).map((rule: any, index: number) => ({
      id: String(rule.id || `rule_${index + 1}`),
      name: String(rule.name || ''),
      keywordsText: (Array.isArray(rule.keywords) ? rule.keywords : []).join(', '),
      templateId: String(rule.templateId || ''),
    })),
    appId: config.appId || '',
    appSecret: config.appSecret || '',
    verificationToken: config.verificationToken || '',
    corpId: config.corpId || '',
    secret: config.secret || '',
    agentId: config.agentId || '',
    token: config.token || '',
    encodingAesKey: config.encodingAesKey || '',
    botName: config.botName || '',
    clientId: config.clientId || '',
    clientSecret: config.clientSecret || '',
  };
  executionProfile.value = {
    mode: botProfile.mode || 'office',
    agentId: botProfile.agentId || 'a_default_assistant',
    platformId: botProfile.platformId || null,
    modelId: botProfile.modelId || null,
    reasoningEffort: botProfile.reasoningEffort || 'auto',
    spaceId: botProfile.spaceId || null,
    permissionMode: botProfile.permissionMode || 'readonly',
    pathGuard: botProfile.pathGuard || 'ask',
    taskType: botProfile.taskType || null,
    messagePolicy: botProfile.messagePolicy === 'steer' ? 'steer' : 'queue',
  };
  accessPolicy.value = {
    allowedUsers: Array.isArray(c.accessPolicy?.allowedUsers) ? [...c.accessPolicy.allowedUsers] : [],
    allowedGroups: Array.isArray(c.accessPolicy?.allowedGroups) ? [...c.accessPolicy.allowedGroups] : [],
    allowedCommands: Array.isArray(c.accessPolicy?.allowedCommands) && c.accessPolicy.allowedCommands.length
      ? [...c.accessPolicy.allowedCommands]
      : ['*'],
    groupRequireMention: c.accessPolicy?.groupRequireMention !== false,
  };
  accessAttempts.value = [];
  secretConfigured.value = c.secretConfigured || {};
  void loadAccessPolicy(c.id);
  editingId.value = c.id;
  testResult.value = '';
  testError.value = '';
  step.value = 3;
  showWizard.value = true;
}

function chooseProvider(p: 'feishu' | 'wechat' | 'wechat-personal' | 'dingtalk') {
  form.value.provider = p;
  step.value = 2;
  if (p === 'wechat-personal') void refreshOcEnv();
}

async function testAndSave() {
  if (!form.value.name.trim()) {
    ElMessage.warning('请输入名称');
    return;
  }
  saving.value = true;
  const body = { provider: form.value.provider, name: form.value.name, config: configFrom(form.value), enabled: true };
  const res = editingId.value
    ? await api.patch<any>(`/im/connectors/${editingId.value}`, body)
    : await api.post<any>('/im/connectors', body);
  saving.value = false;
  if ('error' in res) {
    testResult.value = 'fail';
    testError.value = res.error;
    return;
  }
  if (!editingId.value) editingId.value = res.data.id;
  const profileRes = await api.patch<any>(
    `/im/connectors/${editingId.value}/profile`,
    executionProfile.value,
  );
  if ('error' in profileRes) {
    testResult.value = 'fail';
    testError.value = profileRes.error;
    return;
  }
  const accessRes = await api.patch<any>(
    `/im/connectors/${editingId.value}/access`,
    accessPolicy.value,
  );
  if ('error' in accessRes) {
    testResult.value = 'fail';
    testError.value = accessRes.error;
    return;
  }
  // 个人微信：保存后自动装配桥接插件并拉起网关（失败给出可行动错误，不再假装通过）
  if (form.value.provider === 'wechat-personal') {
    ocAssembling.value = true;
    const ar = await api.post<any>('/im/openclaw/bridge/assemble', { connectorId: editingId.value });
    ocAssembling.value = false;
    if ('error' in ar) {
      testResult.value = 'fail';
      testError.value = ar.error;
      return;
    }
  }
  testing.value = true;
  const tr = await api.post<any>(`/im/connectors/${editingId.value}/test`);
  testing.value = false;
  if ('error' in tr) {
    testResult.value = 'fail';
    testError.value = tr.error;
    return;
  }
  testResult.value = 'ok';
  step.value = 5;
}

async function finishWizard() {
  stopOcPolling();
  showWizard.value = false;
  await load();
}

async function toggleEnabled(c: any) {
  const res = await api.patch<any>(`/im/connectors/${c.id}`, { enabled: c.enabled });
  if ('error' in res) {
    ElMessage.error(res.error);
    c.enabled = !c.enabled;
  }
}

async function removeConnector(c: any) {
  try {
    await ElMessageBox.confirm(`确认删除连接器「${c.name}」？`, '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
  } catch {
    return;
  }
  const res = await api.delete<any>(`/im/connectors/${c.id}`);
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  ElMessage.success('已删除');
  await load();
}

async function testConnector(c: any) {
  const res = await api.post<any>(`/im/connectors/${c.id}/test`);
  if ('error' in res) ElMessage.error(`测试失败：${res.error}`);
  else ElMessage.success('连接正常');
}

async function startFeishuAuth(c: any) {
  const res = await api.post<any>(`/im/connectors/${c.id}/feishu/oauth/start`, {});
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  const url = res.data?.url;
  if (!url) {
    ElMessage.error('未返回授权地址');
    return;
  }
  window.open(url, '_blank', 'noopener');
  ElMessage.info('已打开飞书授权页，完成后回到本页会自动刷新状态');
  void pollFeishuAuth(c);
}

async function pollFeishuAuth(c: any) {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const res = await api.get<any>(`/im/connectors/${c.id}/feishu/oauth/status`);
    if ('error' in res) return;
    if (res.data?.linked) {
      c.feishuUserAuth = { linked: true, name: res.data.name };
      ElMessage.success('飞书用户身份已授权');
      return;
    }
  }
}

async function disconnectFeishuAuth(c: any) {
  const res = await api.post<any>(`/im/connectors/${c.id}/feishu/oauth/disconnect`, {});
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  c.feishuUserAuth = { linked: false };
  ElMessage.success('已取消飞书用户授权');
}

function providerLabel(p: string) {
  if (p === 'feishu') return '飞书';
  if (p === 'wechat-personal') return '个人微信';
  if (p === 'dingtalk') return '钉钉';
  return '企业微信';
}

function configSummary(c: any) {
  const config = c.config || {};
  const templateName = config.goalTemplateId
    ? goalTemplates.value.find((item) => item.id === config.goalTemplateId)?.name
    : '';
  const goalSuffix = templateName ? ` · 目标模板 ${templateName}` : '';
  if (c.provider === 'feishu') return (config.appId ? `App ID ${config.appId}` : '未配置凭据') + goalSuffix;
  if (c.provider === 'wechat-personal') return (c.secretConfigured?.bridgeToken ? '本机 OpenClaw 桥接' : '未连接') + goalSuffix;
  if (c.provider === 'dingtalk') return (config.clientId ? `Client ID ${config.clientId}` : '未配置凭据') + goalSuffix;
  return (config.corpId ? `Corp ID ${config.corpId}` : '未配置凭据') + goalSuffix;
}

function modeLabel(mode?: string) {
  return ({
    office: '办公模式',
    dev: '开发模式',
    ops: '运维模式',
    sec: '安全模式',
    wf: '工作流模式',
    rpa: '自动化模式',
    clip: '剪辑模式',
    shop: '店铺运营模式',
    learning: '学习模式',
  } as Record<string, string>)[mode || ''] || mode || '办公模式';
}

function agentLabel(agentId?: string) {
  return executionAgents.value.find((agent) => agent.id === agentId)?.name || '默认助手';
}

function modelLabel(profile?: any) {
  if (!profile?.modelId) return '跟随默认';
  return executionModels.value.find((model) => model.id === profile.modelId)?.alias
    || executionModels.value.find((model) => model.id === profile.modelId)?.modelId
    || '模型不可用';
}

function spaceLabel(spaceId?: string | null) {
  if (!spaceId) return '未绑定';
  return executionSpaces.value.find((space) => space.id === spaceId)?.name || '工作区不可用';
}

function accessSummary(policy?: ImAccessPolicyForm) {
  if (!policy) return '白名单';
  const users = Array.isArray(policy.allowedUsers) ? policy.allowedUsers.length : 0;
  const groups = Array.isArray(policy.allowedGroups) ? policy.allowedGroups.length : 0;
  return `${users} 人 / ${groups} 群`;
}

function outboxSummary(outbox?: { pending?: number; failed?: number; uncertain?: number }) {
  if (outbox?.uncertain) return `${outbox.uncertain} 条待确认`;
  if (outbox?.failed) return `${outbox.failed} 条失败`;
  return `${outbox?.pending || 0} 条投递中`;
}

function secretPlaceholder(key: string): string {
  return secretConfigured.value[key] ? '已加密保存，留空保持不变' : '';
}

function secretHelp(key: string, fallback: string): string {
  return secretConfigured.value[key]
    ? '密钥已保存在本机加密存储中；如不轮换请留空。'
    : fallback;
}

async function loadAccessPolicy(connectorId: string) {
  const res = await api.get<any>(`/im/connectors/${connectorId}/access`);
  if ('error' in res || !res.data) return;
  const policy = res.data.policy || {};
  accessPolicy.value = {
    allowedUsers: Array.isArray(policy.allowedUsers) ? [...policy.allowedUsers] : [],
    allowedGroups: Array.isArray(policy.allowedGroups) ? [...policy.allowedGroups] : [],
    allowedCommands: Array.isArray(policy.allowedCommands) && policy.allowedCommands.length
      ? [...policy.allowedCommands]
      : ['*'],
    groupRequireMention: policy.groupRequireMention !== false,
  };
  accessAttempts.value = Array.isArray(res.data.attempts) ? res.data.attempts : [];
}

async function openRunState(connector: any) {
  runStateConnector.value = connector;
  showRunState.value = true;
  await refreshRunState();
  await nextTick();
  if (showRunState.value) runStateCloseButton.value?.focus();
}

async function refreshRunState() {
  const connector = runStateConnector.value;
  if (!connector) return;
  runStateLoading.value = true;
  const [approvalsRes, outboxRes] = await Promise.all([
    api.get<any[]>(`/im/approvals?connectorId=${encodeURIComponent(connector.id)}&status=pending&limit=50`),
    api.get<any[]>(`/im/connectors/${connector.id}/outbox?limit=50`),
  ]);
  if ('error' in approvalsRes) {
    ElMessage.error(approvalsRes.error);
  } else {
    runApprovals.value = approvalsRes.data || [];
  }
  if ('error' in outboxRes) {
    ElMessage.error(outboxRes.error);
  } else {
    runOutbox.value = outboxRes.data || [];
  }
  runStateLoading.value = false;
}

async function processRunOutbox() {
  const connector = runStateConnector.value;
  if (!connector) return;
  if (Number(connector.outbox?.uncertain || 0) && !Number(connector.outbox?.failed || 0)) {
    ElMessage.warning('存在发送结果未知的消息，为避免重复投递不会自动重发');
    return;
  }
  runStateLoading.value = true;
  const hasFailed = Number(connector.outbox?.failed || 0) > 0;
  const res = hasFailed
    ? await api.post<any>('/im/outbox/retry', { connectorId: connector.id, limit: 50 })
    : await api.post<any>('/im/outbox/flush', { limit: 50 });
  runStateLoading.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  ElMessage.success(hasFailed ? '失败消息已重新排队并处理' : '投递队列已处理');
  await load();
  runStateConnector.value = connectors.value.find((item) => item.id === connector.id) || connector;
  await refreshRunState();
}

async function resolveUncertainOutbox(item: any, payload: Record<string, any>): Promise<void> {
  runStateLoading.value = true;
  const res = await api.post<any>(`/im/outbox/${encodeURIComponent(item.id)}/resolve`, payload);
  runStateLoading.value = false;
  if ('error' in res) {
    ElMessage.error(res.error);
    return;
  }
  ElMessage.success(payload.action === 'mark_sent' ? '已确认送达' : '已重新排队发送');
  await load();
  const connector = runStateConnector.value;
  if (connector) {
    runStateConnector.value = connectors.value.find((entry) => entry.id === connector.id) || connector;
  }
  await refreshRunState();
}

async function confirmUncertainDelivered(item: any): Promise<void> {
  try {
    const result = await ElMessageBox.prompt(
      '请先到 IM 平台确认该分片已经送达。可填写平台消息 ID，留空也可以。',
      '确认已送达',
      {
        inputPlaceholder: '平台消息 ID（可选）',
        confirmButtonText: '确认已送达',
        cancelButtonText: '取消',
      },
    );
    await resolveUncertainOutbox(item, {
      action: 'mark_sent',
      externalMessageId: result.value || '',
    });
  } catch {
    // 用户取消。
  }
}

async function confirmUncertainRetry(item: any): Promise<void> {
  try {
    await ElMessageBox.confirm(
      '平台可能已经收到这条消息，重发可能造成重复。只有确认平台未送达时才应继续。',
      '确认重发',
      {
        type: 'warning',
        confirmButtonText: '确认重发',
        cancelButtonText: '取消',
        confirmButtonClass: 'yz-confirm-danger',
      },
    );
    await resolveUncertainOutbox(item, {
      action: 'retry',
      confirmDuplicate: true,
    });
  } catch {
    // 用户取消。
  }
}

function approvalKindLabel(kind: string): string {
  return {
    tool_auth: '工具授权',
    path_auth: '路径访问确认',
    ask_user: '等待补充信息',
    confirm_user: '任务确认',
  }[kind] || '任务审批';
}

function approvalSummary(approval: any): string {
  const payload = approval.payload || {};
  if (approval.kind === 'tool_auth') return `工具：${String(payload.toolName || '未知工具')}`;
  if (approval.kind === 'path_auth') return `工具：${String(payload.toolName || '未知工具')}`;
  if (approval.kind === 'ask_user') return String(payload.question || '等待你补充信息');
  return String(payload.title || '等待你确认任务操作');
}

function outboxStatusLabel(status: string): string {
  return {
    pending: '待发送',
    sending: '发送中',
    retry: '等待重试',
    failed: '发送失败',
    uncertain: '待人工确认',
    sent: '已发送',
  }[status] || status;
}

function outboxPreview(item: { content?: string; file?: { name?: string } | null }): string {
  if (item.file) return `附件：${item.file.name || '未命名文件'}`;
  const value = String(item.content || '').replace(/\s+/g, ' ').trim();
  return value.length > 90 ? `${value.slice(0, 90)}...` : value;
}

function formatRunTime(value: number): string {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

async function openExport(c: any) {
  const exported = await api.post<any>(`/im/connectors/${c.id}/export`, {});
  if ('error' in exported) {
    ElMessage.error(exported.error);
    return;
  }
  const text = JSON.stringify(exported.data);
  qrDataUrl.value = await QRCode.toDataURL(text, { width: 240, margin: 1 });
  showQr.value = true;
}

function downloadQr() {
  if (!qrDataUrl.value) return;
  const a = document.createElement('a');
  a.href = qrDataUrl.value;
  a.download = 'im-connector-qr.png';
  a.click();
}

function pickImport() {
  importInput.value?.click();
}

async function onImportFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (importInput.value) importInput.value.value = '';
  if (!file) return;
  const text = await decodeQrImage(file);
  if (!text) {
    ElMessage.error('未识别到二维码');
    return;
  }
  let obj: any;
  try {
    obj = JSON.parse(text);
  } catch {
    ElMessage.error('二维码内容不是有效配置');
    return;
  }
  const config = obj.config || {};
  const provider = ['feishu', 'wechat', 'wechat-personal', 'dingtalk'].includes(obj.provider) ? obj.provider : 'feishu';
  form.value = {
    provider,
    name: obj.name || '导入的连接',
    goalTemplateId: config.goalTemplateId || '',
    goalRules: (Array.isArray(config.goalRules) ? config.goalRules : []).map((rule: any, index: number) => ({
      id: String(rule.id || `rule_${index + 1}`),
      name: String(rule.name || ''),
      keywordsText: (Array.isArray(rule.keywords) ? rule.keywords : []).join(', '),
      templateId: String(rule.templateId || ''),
    })),
    appId: config.appId || '',
    appSecret: config.appSecret || '',
    verificationToken: config.verificationToken || '',
    corpId: config.corpId || '',
    secret: config.secret || '',
    agentId: config.agentId || '',
    token: config.token || '',
    encodingAesKey: config.encodingAesKey || '',
    botName: config.botName || '',
    clientId: config.clientId || '',
    clientSecret: config.clientSecret || '',
  };
  executionProfile.value = defaultImExecutionProfile();
  accessPolicy.value = defaultImAccessPolicy();
  accessAttempts.value = [];
  secretConfigured.value = {};
  editingId.value = '';
  testResult.value = '';
  testError.value = '';
  step.value = 4;
  showWizard.value = true;
  ElMessage.success('已从二维码导入，请测试并保存');
}

async function decodeQrImage(file: File): Promise<string | null> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = reject;
    img.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, img.width, img.height);
  const code = jsQR(imageData.data, imageData.width, imageData.height);
  return code ? code.data : null;
}
</script>

<style scoped>
.goal-rule-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 0 18px 110px;
}

.goal-rule-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.goal-rule-row {
  display: grid;
  grid-template-columns: minmax(110px, 0.8fr) minmax(180px, 1.4fr) minmax(150px, 1fr) 32px;
  align-items: center;
  gap: 8px;
}

@media (max-width: 767px) {
  .goal-rule-editor {
    margin-left: 0;
  }

  .goal-rule-row {
    grid-template-columns: 1fr;
  }
}

.connector-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
}

.connector-card {
  border-radius: var(--radius-md);
}

.connector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.provider-badge {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}

.provider-badge.feishu {
  color: #0b7a75;
  background: rgba(20, 184, 166, 0.12);
}

.provider-badge.wechat {
  color: #1f9d55;
  background: rgba(34, 197, 94, 0.12);
}

.provider-badge.wechat-personal {
  color: #7c3aed;
  background: rgba(124, 58, 237, 0.12);
}

.provider-badge.dingtalk {
  color: #1e6fff;
  background: rgba(30, 102, 255, 0.12);
}

.connector-name {
  margin: 14px 0 4px;
  font-size: 17px;
  font-weight: 700;
}

.connector-config {
  min-height: 20px;
  font-size: 12px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.execution-summary {
  margin-top: 12px;
  padding: 10px 0 2px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  border-top: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
}

.execution-summary span {
  min-width: 0;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.execution-summary b {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text);
  font-size: 11px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.execution-summary em {
  flex: none;
  color: var(--color-text-secondary);
  font-size: 10px;
  font-style: normal;
}

.feishu-auth {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}

.feishu-auth-state {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.feishu-auth-state.linked {
  color: #12a150;
}

.connector-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 16px;
}

.skeleton-card {
  padding: 18px;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
}

.wizard-steps {
  margin-bottom: 22px;
}

.wizard-body {
  min-height: 200px;
}

.step-choice {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.choice-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 16px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease;
}

.choice-card:hover {
  border-color: var(--color-primary);
  background: rgba(124, 58, 237, 0.06);
}

.choice-title {
  font-size: 16px;
  font-weight: 700;
}

.choice-desc {
  font-size: 12px;
  color: var(--color-text-secondary);
  text-align: center;
}

.step-guide {
  color: var(--color-text);
  line-height: 1.9;
}

.guide-list {
  margin: 0;
  padding-left: 20px;
}

.guide-list li {
  margin-bottom: 8px;
}

.guide-list a {
  color: var(--color-primary);
}

.guide-list code {
  padding: 1px 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-text) 6%, transparent);
  font-size: 12px;
}

.guide-callback {
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-text) 5%, transparent);
  font-size: 13px;
}

.guide-callback code {
  user-select: all;
  color: var(--color-primary);
  word-break: break-all; /* 企微回调 URL 长串：92vw 弹窗内也会溢出 */
}

.step-form .field-help {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--color-text-secondary);
}

.test-alert {
  margin-top: 8px;
}

.step-done {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 0;
}

.done-icon {
  color: #22c55e;
}

.done-text {
  font-size: 16px;
  font-weight: 700;
}

.done-sub {
  font-size: 13px;
  color: var(--color-text-secondary);
}

.qr-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.qr-img {
  width: 240px;
  height: 240px;
  border-radius: 8px;
}

.qr-tip {
  font-size: 12px;
  color: var(--color-text-secondary);
  text-align: center;
}

.qr-secret-warning {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 24%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-warning) 8%, var(--skin-panel-bg, var(--glass-bg)));
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 17px;
}

.qr-secret-warning .el-icon {
  flex: none;
  margin-top: 2px;
  color: var(--color-warning);
}

.run-state {
  display: grid;
  gap: 18px;
}

:global(.el-drawer.run-state-drawer) {
  top: 56px !important;
  height: calc(100% - 56px) !important;
}

:global(.run-state-drawer .el-drawer__body) {
  min-height: 0;
  padding: 16px 20px;
  overflow-y: auto;
}

.run-state-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.run-state-head > div {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.run-state-head span {
  color: var(--color-text-secondary);
  font-size: 10px;
  font-weight: 650;
}

.run-state-head h2 {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 16px;
  line-height: 22px;
}

.run-state-head button {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 12%, transparent);
  border-radius: 6px;
  background: var(--skin-input-bg, var(--color-bg-elevated));
  color: var(--color-text-secondary);
  cursor: pointer;
}

.run-state-head button:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.run-state-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.run-state-overview > div {
  min-width: 0;
  padding: 10px;
  display: grid;
  gap: 3px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 10%, transparent);
  border-radius: 7px;
  background: var(--skin-panel-bg, var(--glass-bg));
}

.run-state-overview span {
  color: var(--color-text-secondary);
  font-size: 11px;
}

.run-state-overview b {
  color: var(--color-text);
  font-size: 20px;
  line-height: 24px;
}

.run-state-overview .danger b {
  color: var(--color-danger);
}

.run-state-overview .warning b {
  color: var(--color-warning);
}

.run-state-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.run-state-section {
  display: grid;
  gap: 8px;
}

.run-state-section-head,
.run-state-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.run-state-section-head h3 {
  margin: 0;
  font-size: 13px;
}

.run-state-section-head > span,
.run-state-row-head > span {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.run-state-empty {
  padding: 18px 12px;
  border: 1px dashed color-mix(in srgb, var(--skin-text, var(--color-text)) 12%, transparent);
  border-radius: 7px;
  color: var(--color-text-secondary);
  font-size: 12px;
  text-align: center;
}

.run-state-row {
  padding: 10px;
  display: grid;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 10%, transparent);
  border-radius: 7px;
  background: var(--skin-panel-bg, var(--glass-bg));
}

.run-state-row-head b {
  font-size: 12px;
}

.run-state-row p {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 18px;
}

.run-state-row small {
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 16px;
}

.run-state-row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.outbox-status {
  color: var(--color-text-secondary);
}

.outbox-status.sending,
.outbox-status.retry {
  color: var(--color-warning);
}

.outbox-status.failed {
  color: var(--color-danger);
}

.outbox-status.uncertain {
  color: var(--color-warning);
}

.outbox-status.sent {
  color: var(--color-success);
}

@media (max-width: 767px) {
  .connector-grid {
    grid-template-columns: 1fr;
  }
  .step-choice {
    grid-template-columns: 1fr;
  }

  .run-state-overview {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .execution-summary {
    grid-template-columns: 1fr;
  }
}

/* 平台卡片徽标：本地·免公网 / 需公网地址 */
.choice-badge {
  position: absolute;
  top: 10px;
  right: 10px;
  font-size: 11px;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 999px;
}
.choice-badge.ok {
  color: #1f9d55;
  background: rgba(34, 197, 94, 0.12);
}
.choice-badge.warn {
  color: #b45309;
  background: rgba(245, 158, 11, 0.14);
}

/* 个人微信一键面板 */
.oc-panel {
  border: 1px solid var(--color-border, #e5e7eb);
  border-radius: 8px;
  padding: 12px 14px;
  margin-top: 4px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.oc-env {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
}
.oc-ok {
  color: #1f9d55;
}
.oc-bad {
  color: #b45309;
}
.oc-logs {
  max-height: 140px;
  overflow-y: auto;
  background: var(--color-bg-secondary, #f7f7f8);
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.6;
  font-family: var(--font-mono, monospace);
  word-break: break-all;
  white-space: pre-wrap;
}
.oc-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.oc-verify {
  display: flex;
  gap: 8px;
  align-items: center;
}
.oc-qr {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.oc-qr img {
  width: 220px;
  height: 220px;
  border-radius: 8px;
}
.oc-qr-tip {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.oc-status {
  font-size: 13px;
}
.oc-status.bad {
  color: #dc2626;
}
</style>
