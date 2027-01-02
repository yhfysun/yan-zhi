<template>
  <MobilePageShell title="文件互传" back>
    <div class="tfm-page">
      <section class="tfm-card tfm-send-card">
        <div class="tfm-card-head">
          <div>
            <h3>发送到电脑</h3>
            <p>按 4MB 分片上传，接收文件保存在应用数据目录</p>
          </div>
          <el-icon :size="20" class="tfm-card-icon"><UploadFilled /></el-icon>
        </div>
        <input ref="fileInputRef" type="file" class="tfm-file-input" @change="onPick" />
        <button type="button" class="tfm-pick-btn" :disabled="sending" @click="fileInputRef?.click()">
          <el-icon><UploadFilled /></el-icon>
          <span>{{ sending ? '发送中…' : '选择文件并发送' }}</span>
        </button>
        <div v-if="sending" class="tfm-progress">
          <el-progress :percentage="percent" :stroke-width="8" />
        </div>
      </section>

      <section class="tfm-card tfm-receive-card">
        <div class="tfm-head">
          <div>
            <h3>可接收（{{ sessions.length }}）</h3>
            <p class="tfm-sub">电脑发来的文件会出现在这里</p>
          </div>
          <el-button class="tfm-refresh-btn" :loading="false" @click="refresh">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
        </div>
        <div v-if="!sessions.length" class="tfm-empty">还没有传输记录，从电脑发送文件后会显示在这里</div>
        <ul v-else class="tfm-list">
          <li v-for="s in sessions" :key="s.id">
            <div class="tfm-file-row">
              <span class="tfm-file-icon"><el-icon><Document /></el-icon></span>
              <div class="tfm-file-main">
                <div class="tfm-name">{{ s.fileName }}</div>
                <div class="tfm-meta">{{ sizeLabel(s.size) }} · 来自 {{ s.deviceName || s.deviceId }}</div>
              </div>
            </div>
            <div class="tfm-actions">
              <el-button type="primary" :disabled="busy === s.id" @click="receive(s)">
                {{ busy === s.id ? '接收中…' : '接收' }}
              </el-button>
              <el-button type="danger" plain @click="cancel(s)">取消</el-button>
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
import { UploadFilled, Refresh, Document } from '@element-plus/icons-vue';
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
const fileInputRef = ref<HTMLInputElement | null>(null);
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
.tfm-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px calc(24px + env(safe-area-inset-bottom, 0px));
}
.tfm-card {
  padding: 14px;
  border: 1px solid var(--glass-border, var(--el-border-color-lighter));
  border-radius: 16px;
  background: var(--glass-bg, var(--el-bg-color));
  box-shadow: var(--shadow-sm);
}
.tfm-card-head,
.tfm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.tfm-card-head h3,
.tfm-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--el-text-color-primary);
}
.tfm-card-head p,
.tfm-sub {
  margin: 4px 0 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--el-text-color-secondary);
}
.tfm-card-icon {
  flex: none;
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 11%, transparent);
}
.tfm-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.tfm-pick-btn {
  width: 100%;
  min-height: 48px;
  margin-top: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 1px dashed color-mix(in srgb, var(--el-color-primary) 55%, var(--el-border-color));
  border-radius: 12px;
  background: color-mix(in srgb, var(--el-color-primary) 7%, transparent);
  color: var(--el-color-primary);
  font: inherit;
  font-size: 14.5px;
  font-weight: 600;
  cursor: pointer;
}
.tfm-pick-btn:active { opacity: 0.82; }
.tfm-pick-btn:disabled { opacity: 0.55; }
.tfm-progress { margin-top: 12px; }
.tfm-refresh-btn { flex: none; min-height: 44px; margin: 0; border-radius: 11px; font-size: 13px; }
.tfm-refresh-btn .el-icon { margin-right: 4px; }
.tfm-empty {
  margin-top: 12px;
  padding: 24px 12px;
  border-radius: 13px;
  background: color-mix(in srgb, var(--el-text-color-primary) 4%, transparent);
  text-align: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.tfm-list { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.tfm-list li {
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 14px;
  background: var(--el-bg-color);
}
.tfm-file-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
.tfm-file-icon {
  flex: none;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 10%, transparent);
}
.tfm-file-main { flex: 1; min-width: 0; }
.tfm-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfm-meta { margin-top: 3px; font-size: 12px; color: var(--el-text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfm-actions { display: flex; gap: 8px; margin-top: 12px; }
.tfm-actions .el-button { flex: 1; min-height: 44px; margin: 0; border-radius: 11px; font-size: 14px; }
.tfm-hint { margin-top: 10px; font-size: 12.5px; line-height: 1.55; color: var(--el-color-success); word-break: break-all; }
</style>
