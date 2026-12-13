<template>
  <MobilePageShell title="文件互传" back>
    <div class="tfm-page">
      <section class="tfm-hero">
        <h2>发送到电脑</h2>
        <p>按 4MB 分片上传；接收的文件落在应用数据目录</p>
        <input type="file" @change="onPick" />
        <div v-if="sending" class="tfm-progress">
          <el-progress :percentage="percent" />
        </div>
      </section>

      <section class="tfm-section">
        <div class="tfm-head">
          <h3>可接收（{{ sessions.length }}）</h3>
          <el-button size="small" @click="refresh">刷新</el-button>
        </div>
        <div v-if="!sessions.length" class="tfm-empty">暂无传输 —— 在电脑上发送文件后会出现在这里</div>
        <ul v-else class="tfm-list">
          <li v-for="s in sessions" :key="s.id">
            <div class="tfm-name">{{ s.fileName }}</div>
            <div class="tfm-meta">{{ sizeLabel(s.size) }} · 来自 {{ s.deviceName || s.deviceId }}</div>
            <div class="tfm-actions">
              <el-button size="small" type="primary" :disabled="busy === s.id" @click="receive(s)">
                {{ busy === s.id ? '接收中…' : '接收' }}
              </el-button>
              <el-button size="small" type="danger" plain @click="cancel(s)">取消</el-button>
            </div>
          </li>
        </ul>
        <p v-if="hint" class="tfm-hint">{{ hint }}</p>
      </section>
    </div>
  </MobilePageShell>
</template>

<script setup lang="ts">
// 移动版文件互传（2026-12-11，P1）。
// 能力经 PlatformAdapter.transfer 注入（core 类型），本组件不依赖 @capacitor/*。
// 协议与桌面互传页同一套：offer → 分片 → accept（服务端流式校验）。
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import MobilePageShell from '../components/common/MobilePageShell.vue';
import type { TransferAdapter } from '@yan-zhi/core';

interface Session {
  id: string;
  deviceId: string;
  deviceName: string;
  fileName: string;
  size: number;
  chunks: number;
  hash: string;
  status: string;
}

const sessions = ref<Session[]>([]);
const sending = ref(false);
const percent = ref(0);
const busy = ref('');
const hint = ref('');

async function transferAdapter(): Promise<TransferAdapter | null> {
  const mod = await import('@yan-zhi/core');
  return mod.getPlatformAdapter().transfer ?? null;
}

function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function refresh() {
  const a = await transferAdapter();
  if (!a) return;
  sessions.value = await a.list();
}

async function onPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const a = await transferAdapter();
  if (!a) { ElMessage.error('当前环境不支持文件互传'); input.value = ''; return; }
  sending.value = true;
  percent.value = 10;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    percent.value = 40;
    const r = await a.send(file.name, bytes);
    percent.value = 100;
    if (r.ok) ElMessage.success('已发送到电脑，等待对方接收');
    else ElMessage.error(r.reason || '发送失败');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '发送失败');
  } finally {
    sending.value = false;
    percent.value = 0;
    input.value = '';
  }
}

async function receive(s: Session) {
  const a = await transferAdapter();
  if (!a) return;
  busy.value = s.id;
  hint.value = '';
  try {
    const r = await a.receive(s);
    if (r.ok) {
      hint.value = `已接收 ${s.fileName}（${sizeLabel(r.bytes || 0)}，hash 校验通过）→ ${r.path}`;
      ElMessage.success('接收完成');
    } else {
      ElMessage.error(r.reason || '接收失败');
    }
    await refresh();
  } finally {
    busy.value = '';
  }
}

async function cancel(s: Session) {
  const a = await transferAdapter();
  if (!a) return;
  await a.cancel(s.id);
  await refresh();
}

onMounted(() => { void refresh(); });
</script>

<style scoped>
.tfm-page { padding: 12px; }
.tfm-hero h2 { margin: 0 0 4px; font-size: 16px; }
.tfm-hero p { margin: 0 0 12px; font-size: 12px; color: var(--el-text-color-secondary); }
.tfm-progress { margin-top: 12px; }
.tfm-section { margin-top: 20px; }
.tfm-head { display: flex; align-items: center; justify-content: space-between; }
.tfm-head h3 { margin: 0; font-size: 14px; }
.tfm-empty { font-size: 12px; color: var(--el-text-color-secondary); padding: 12px 0; }
.tfm-list { list-style: none; margin: 8px 0 0; padding: 0; }
.tfm-list li { padding: 10px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.tfm-name { font-size: 14px; font-weight: 600; }
.tfm-meta { font-size: 12px; color: var(--el-text-color-secondary); margin: 2px 0 8px; }
.tfm-actions { display: flex; gap: 8px; }
.tfm-hint { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 10px; }
</style>
