<template>
  <div class="assist-page">
    <div class="header">
      <h2>{{ title }}</h2>
      <span v-if="expired" class="status err">链接已过期</span>
      <span v-else-if="!wsConnected" class="status warn">连接中...</span>
      <span v-else class="status ok">已连接</span>
    </div>

    <!-- Scope: view / confirm — show screenshot stream -->
    <div v-if="scope !== 'code'" class="screen">
      <img v-if="frameSrc" :src="frameSrc" class="frame" alt="Browser" />
      <div v-else class="placeholder">等待画面...</div>
    </div>

    <!-- Scope: code — show input box for verification code -->
    <div v-if="scope === 'code'" class="code-section">
      <p>请输入收到的验证码：</p>
      <input v-model="codeInput" maxlength="12" placeholder="6 位验证码" autofocus class="code-input" />
      <button @click="sendCode" :disabled="!codeInput.trim()" class="btn-primary">发送</button>
      <p v-if="codeSent" class="ok">已发送 ✓</p>
    </div>

    <!-- Scope: confirm / view — done button -->
    <div v-if="scope === 'confirm' || scope === 'view'" class="actions">
      <button @click="sendDone" :disabled="doneSent" class="btn-primary btn-big">
        {{ doneSent ? '已确认 ✓' : '我操作完了，继续' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const token = route.params.token as string;

const title = ref('手机接力');
const scope = ref<'view' | 'code' | 'confirm'>('confirm');
const wsConnected = ref(false);
const expired = ref(false);
const frameSrc = ref('');
const codeInput = ref('');
const codeSent = ref(false);
const doneSent = ref(false);

let ws: WebSocket | null = null;

onMounted(async () => {
  // Fetch ticket status to get scope
  try {
    const res = await fetch(`/api/browser/assist/tickets/${token}/status`);
    if (res.status === 404 || res.status === 410) { expired.value = true; return; }
    const body = await res.json();
    scope.value = body.data?.scope || 'confirm';
    if (scope.value === 'code') title.value = '输入验证码';
    else if (scope.value === 'view') title.value = '查看画面';
    else title.value = '确认完成';
  } catch { expired.value = true; return; }

  // Connect WS
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${location.host}/api/browser/assist/ws?token=${token}`;
  ws = new WebSocket(wsUrl);
  ws.onopen = () => { wsConnected.value = true; };
  ws.onclose = () => { wsConnected.value = false; };
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'frame' && msg.data) {
        frameSrc.value = `data:image/jpeg;base64,${msg.data}`;
      }
    } catch { /* ignore */ }
  };
});

onUnmounted(() => {
  if (ws) { ws.close(); ws = null; }
});

function sendCode() {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'code', value: codeInput.value.trim() }));
  codeSent.value = true;
}

function sendDone() {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'done' }));
  doneSent.value = true;
}
</script>

<style scoped>
.assist-page { max-width: 420px; margin: 0 auto; padding: 12px; font-family: system-ui; }
.header { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.header h2 { margin: 0; font-size: 18px; }
.status { font-size: 12px; padding: 2px 6px; border-radius: 4px; }
.ok { color: #155724; } .warn { color: #856404; } .err { color: #721c24; }
.screen { background: #111; border-radius: 8px; overflow: hidden; aspect-ratio: 16/10; display: flex; align-items: center; justify-content: center; }
.frame { width: 100%; height: 100%; object-fit: contain; }
.placeholder { color: #666; }
.code-section { margin: 16px 0; }
.code-input { width: 100%; font-size: 24px; text-align: center; padding: 12px; border: 2px solid #ddd; border-radius: 8px; margin: 8px 0; }
.btn-primary { background: #0d6efd; color: #fff; border: none; padding: 10px 20px; border-radius: 6px; font-size: 16px; cursor: pointer; }
.btn-primary:disabled { opacity: 0.5; }
.btn-big { width: 100%; padding: 14px; font-size: 18px; margin-top: 16px; }
.actions { margin-top: 16px; }
</style>
