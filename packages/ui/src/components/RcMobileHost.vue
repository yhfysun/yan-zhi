<template>
  <div class="rcm-root">
    <!-- 远控进行中的常驻状态条（护栏：被控必须有前台提示与撤销入口） -->
    <div v-if="signaling.activeSession.value" class="rcm-bar" role="status">
      <span class="rcm-dot"></span>
      <span class="rcm-bar-text">
        {{ signaling.activeSession.value.device }} 正在远程控制本机{{ signaling.mobileCapturing.value ? ' · 屏幕采集中' : '' }}
      </span>
      <button type="button" class="rcm-bar-btn" @click="disconnectAll">断开</button>
    </div>

    <!-- 配对确认：允许观看 / 允许并授予操作 / 拒绝（缺省即拒绝） -->
    <el-dialog
      v-model="pairOpen"
      title="远程控制请求"
      width="92%"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
      append-to-body
    >
      <div v-if="pairReq" class="rcm-confirm">
        <p class="rcm-confirm-main">
          <strong>{{ pairReq.device }}</strong> 请求远程控制本机（观看屏幕{{ pairReq.device ? '' : '' }}）。
        </p>
        <p class="rcm-confirm-note">
          允许操作后，对方可手动操作本机屏幕（含系统设置与输入框）；开启无障碍/ADB 双通道采集时通常不再弹系统投屏授权。请只授权可信设备。
        </p>
        <el-checkbox v-model="pairTrust" class="rcm-trust">记住此设备（下次免确认，沿用本次观看/操控权限）</el-checkbox>
      </div>
      <template #footer>
        <div class="rcm-actions">
          <el-button @click="answerPair(false, false, false)">拒绝</el-button>
          <el-button @click="answerPair(true, false, true)">仅允许观看</el-button>
          <el-button type="primary" @click="answerPair(true, false, false)">允许操作</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 只读会话中对方请求操作权限：同样必须本人当场确认 -->
    <el-dialog
      v-model="inputOpen"
      title="操作权限请求"
      width="92%"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
      append-to-body
    >
      <p v-if="inputReq" class="rcm-confirm-main">{{ inputReq.device }} 请求操作本机屏幕，是否允许？</p>
      <template #footer>
        <div class="rcm-actions">
          <el-button @click="answerInput(false)">拒绝</el-button>
          <el-button type="primary" @click="answerInput(true)">允许操作</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
/**
 * 手机被控端伴生组件（2026-12-26 手机控手机）。
 * ------------------------------------------------------------------
 * 桌面被控端的信令跑在独立隐藏采集窗（capture-main），手机只有一条 WebView，
 * 所以这里在主窗直接挂 useRcHostSignaling：原生桥（ScreenHost 投屏 + PhoneUse
 * 触控）出帧/注入，本组件负责确认弹窗与「远控中」状态条。
 * 仅在注册了手机被控桥的平台挂载（App.vue 按 hostMobile 槽选择），桌面零影响。
 */
import { reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { useRcHostSignaling } from '../composables/useRcHostSignaling';
import type { RcConfirmRequest, RcConfirmResult } from '../composables/useRcHostSignaling';
import { isRcMobileHostSupported } from '../native/rc-host';

const pairOpen = ref(false);
const pairReq = ref<RcConfirmRequest | null>(null);
const pairTrust = ref(false);
let answerPairCb: ((r: RcConfirmResult) => void) | null = null;

const inputOpen = ref(false);
const inputReq = ref<RcConfirmRequest | null>(null);
let answerInputCb: ((r: RcConfirmResult) => void) | null = null;

const signaling = useRcHostSignaling({
  enabled: isRcMobileHostSupported(),
  requestConfirm(req: RcConfirmRequest): Promise<RcConfirmResult> {
    return new Promise((resolve) => {
      if (req.kind === 'pair') {
        pairReq.value = req;
        pairTrust.value = false;
        pairOpen.value = true;
        answerPairCb = resolve;
      } else {
        inputReq.value = req;
        inputOpen.value = true;
        answerInputCb = resolve;
      }
    });
  },
  cancelConfirm(confirmId: string) {
    if (pairOpen.value && pairReq.value?.confirmId === confirmId) {
      pairOpen.value = false;
      answerPairCb?.({ allow: false, reason: 'cancelled' });
      answerPairCb = null;
    }
  },
  notify(level, text) {
    if (level === 'warning') ElMessage.warning(text);
    else if (level === 'success') ElMessage.success(text);
    else ElMessage.info(text);
  },
});

function answerPair(allow: boolean, _unused: boolean, readOnly: boolean): void {
  pairOpen.value = false;
  answerPairCb?.({ allow, readOnly, trust: pairTrust.value });
  answerPairCb = null;
}

function answerInput(allow: boolean): void {
  inputOpen.value = false;
  answerInputCb?.({ allow });
  answerInputCb = null;
}

function disconnectAll(): void {
  signaling.stopAll();
}
</script>

<style scoped>
.rcm-root {
  position: fixed;
  inset: auto 0 0 0;
  z-index: 3000;
  pointer-events: none;
}
.rcm-bar {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 12px calc(env(safe-area-inset-bottom, 0px) + 12px);
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--yz-elevated-bg, #1f2430);
  color: var(--yz-text-primary, #e8ebf2);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28);
}
.rcm-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #e6a23c;
  flex: none;
}
.rcm-bar-text {
  flex: 1;
  font-size: 13px;
  line-height: 1.4;
}
.rcm-bar-btn {
  flex: none;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: transparent;
  color: inherit;
  border-radius: 8px;
  padding: 6px 14px;
  font-size: 13px;
  min-height: 40px;
}
.rcm-confirm-main {
  margin: 0 0 8px;
  font-size: 15px;
  line-height: 1.6;
}
.rcm-confirm-note {
  margin: 0;
  font-size: 12px;
  color: var(--yz-text-secondary, #98a1b3);
  line-height: 1.6;
}
.rcm-trust {
  margin-top: 10px;
}
.rcm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
