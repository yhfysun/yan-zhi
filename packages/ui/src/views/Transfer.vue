<template>
  <div class="tf-page">
    <header class="tf-head">
      <h2>文件互传</h2>
      <p>分片并行传输 · 服务端流式哈希校验（接收端不重读整文件） · 单文件上限 2GB / 分片 4MB</p>
    </header>

    <section class="tf-card">
      <h3>发送</h3>
      <p class="tf-note">
        把文件拖进下面的区域，或点选择文件。先声明传输（文件名 / 大小 / hash），再按 4MB 分片上传；
        临时文件名由服务端生成，发送端不能指定。
      </p>
      <div class="tf-drop" @dragover.prevent @drop.prevent="onDrop">
        <span>把文件拖到这里</span>
        <input type="file" @change="onPick" />
      </div>
      <div v-if="sending" class="tf-progress">
        <el-progress :percentage="sendPercent" />
        <span class="tf-hint">{{ sendHint }}</span>
      </div>
    </section>

    <section class="tf-card">
      <div class="tf-card-head">
        <h3>可接收的传输（{{ sessions.length }}）</h3>
        <el-button @click="refresh">刷新</el-button>
      </div>
      <div v-if="!sessions.length" class="tf-empty">暂无传输 —— 在另一台设备上发送文件后会出现在这里</div>
      <ul v-else class="tf-list">
        <li
          v-for="s in sessions"
          :key="s.id"
          :draggable="!!receivedPaths[s.id]"
          :title="receivedPaths[s.id] ? '已落盘：把这一行拖到其它应用即可发送出去' : ''"
          @dragstart="onDragOut(s, $event)"
        >
          <span class="tf-name">{{ s.fileName }}</span>
          <span class="tf-meta">{{ sizeLabel(s.size) }} · {{ s.chunks }} 片 · {{ s.status }}</span>
          <span class="tf-from">来自 {{ s.deviceName || s.deviceId }}</span>
          <el-button size="small" type="primary" :disabled="receiving === s.id" @click="receive(s)">
            {{ receiving === s.id ? '接收中…' : '接收' }}
          </el-button>
          <el-button size="small" type="danger" plain @click="cancel(s)">取消</el-button>
        </li>
      </ul>
      <div v-if="receiveHint" class="tf-hint">{{ receiveHint }}</div>
    </section>
  </div>
</template>

<script setup lang="ts">
// 跨设备文件互传页（2026-12-11，P1）。
// 独立页而非并进 /remote：远控是「会话独占」语义，互传是长驻能力，混在一起会互相牵制（方案口径）。
// 协议：offer（声明）→ 分片上传 / 分片并行拉取 → accept（服务端流式算 hash 比对）。
// 桌面端：接收落 userData/transfer-received 并支持**条目拖出发送**（startDrag）；
// Web 端回落为浏览器下载（无任意写权限）。
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { API_BASE, buildRequestHeaders } from '../api/client';

interface TransferSession {
  id: string;
  deviceId: string;
  deviceName: string;
  fileName: string;
  size: number;
  chunks: number;
  hash: string;
  status: string;
}

const CHUNK_SIZE = 4 * 1024 * 1024;
/** 接收端并行拉取的分片数（借鉴 fx2 的分片并行拉取） */
const PARALLEL = 4;
/** 浏览器端整读算 hash 的安全上限：超出请走桌面端（后续支持流式哈希） */
const MAX_SEND_BYTES = 256 * 1024 * 1024;

const sessions = ref<TransferSession[]>([]);
const sending = ref(false);
const sendPercent = ref(0);
const sendHint = ref('');
const receiving = ref('');
const receiveHint = ref('');
/** 已接收并落盘的本地路径（桌面端），用于条目拖出发送 */
const receivedPaths = ref<Record<string, string>>({});

function transferApi(): { save: (n: string, b: Uint8Array) => Promise<any>; dragOut: (p: string) => Promise<any> } | null {
  const api = (window as any).electronAPI?.transfer;
  return api || null;
}

async function getJson(path: string): Promise<any> {
  const r = await fetch(`${API_BASE}${path}`, { headers: buildRequestHeaders() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

async function sendJson(path: string, method: string, body?: unknown): Promise<any> {
  const r = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { ...buildRequestHeaders(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function sha1Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function onPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await sendFile(file);
  input.value = '';
}

/** 拖入窗接收：把拖进来的文件直接发送 */
async function onDrop(ev: DragEvent) {
  const file = ev.dataTransfer?.files?.[0];
  if (!file) return;
  await sendFile(file);
}

async function sendFile(file: File) {
  if (file.size > MAX_SEND_BYTES) {
    ElMessage.error(`浏览器端发送上限 ${sizeLabel(MAX_SEND_BYTES)}（整读算 hash）；更大文件请用桌面端互传`);
    return;
  }
  sending.value = true;
  sendPercent.value = 0;
  sendHint.value = '正在计算文件指纹…';
  try {
    const buf = await file.arrayBuffer();
    const hash = await sha1Hex(buf);
    const offer = await sendJson('/transfer/offer', 'POST', {
      deviceId: localStorage.getItem('yz_transfer_device_id') || 'web',
      deviceName: '桌面',
      fileName: file.name,
      size: file.size,
      hash,
    });
    const session = offer?.data?.session as TransferSession;
    const chunkSize = Number(offer?.data?.chunkSize) || CHUNK_SIZE;
    for (let i = 0; i < session.chunks; i++) {
      const part = buf.slice(i * chunkSize, Math.min((i + 1) * chunkSize, buf.byteLength));
      const r = await fetch(`${API_BASE}/transfer/${session.id}/chunk/${i}`, {
        method: 'PUT',
        headers: buildRequestHeaders(),
        body: part,
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j?.error || `分片 ${i} 上传失败（HTTP ${r.status}）`);
      }
      sendPercent.value = Math.round(((i + 1) / session.chunks) * 100);
      sendHint.value = `上传分片 ${i + 1}/${session.chunks}`;
    }
    ElMessage.success('发送完成，等待对方接收');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '发送失败');
  } finally {
    sending.value = false;
    sendHint.value = '';
  }
}

async function refresh() {
  try {
    sessions.value = (await getJson('/transfer'))?.data || [];
  } catch {
    sessions.value = [];
  }
}

async function receive(s: TransferSession) {
  receiving.value = s.id;
  receiveHint.value = '';
  try {
    const parts: ArrayBuffer[] = new Array(s.chunks);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= s.chunks) return;
        const r = await fetch(`${API_BASE}/transfer/${s.id}/chunk?i=${i}`, { headers: buildRequestHeaders() });
        if (!r.ok) throw new Error(`分片 ${i} 拉取失败（HTTP ${r.status}）`);
        parts[i] = await r.arrayBuffer();
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, s.chunks) }, () => worker()));

    const res = await sendJson(`/transfer/${s.id}/accept`, 'POST', {});
    const data = res?.data;
    if (!data?.verified) {
      ElMessage.error('哈希校验未通过（服务端流式比对），文件可能损坏，请让对方重发');
      return;
    }

    // 桌面端：落盘 + 支持条目拖出发送；Web 端回落为浏览器下载
    const api = transferApi();
    let savedPath = '';
    if (api) {
      const total = parts.reduce((n, p) => n + (p ? p.byteLength : 0), 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        if (!p) continue;
        merged.set(new Uint8Array(p), off);
        off += p.byteLength;
      }
      const saved = await api.save(s.fileName, merged);
      if (saved?.ok) savedPath = String(saved.path || '');
      else ElMessage.error(saved?.error || '落盘失败');
    }
    if (savedPath) {
      receivedPaths.value = { ...receivedPaths.value, [s.id]: savedPath };
    } else {
      const blob = new Blob(parts, { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = s.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    receiveHint.value = `已接收 ${s.fileName}（${sizeLabel(data.bytes)}，hash 校验通过）${savedPath ? ' · 可把该行拖到其它应用' : ''}`;
    ElMessage.success('接收完成');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '接收失败');
  } finally {
    receiving.value = '';
  }
}

/** 条目拖出发送（Electron startDrag；Web 端无此能力） */
async function onDragOut(s: TransferSession, ev: DragEvent) {
  const p = receivedPaths.value[s.id];
  if (!p) return;
  ev.preventDefault();
  const api = transferApi();
  if (api) await api.dragOut(p);
}

async function cancel(s: TransferSession) {
  try {
    await sendJson(`/transfer/${s.id}`, 'DELETE');
    ElMessage.success('已取消');
    await refresh();
  } catch (e: any) {
    ElMessage.error(e?.message || '取消失败');
  }
}

onMounted(() => { void refresh(); });
</script>

<style scoped>
.tf-page { padding: 20px 24px; max-width: 900px; margin: 0 auto; }
.tf-head h2 { margin: 0 0 4px; font-size: 20px; }
.tf-head p { margin: 0 0 16px; color: var(--el-text-color-secondary); font-size: 13px; }
.tf-card { border: 1px solid var(--el-border-color); border-radius: 8px; padding: 16px; margin-bottom: 16px; }
.tf-card h3 { margin: 0 0 12px; font-size: 15px; }
.tf-card-head { display: flex; align-items: center; justify-content: space-between; }
.tf-note { color: var(--el-text-color-secondary); font-size: 13px; margin: 0 0 12px; line-height: 1.6; }
.tf-drop { display: flex; align-items: center; gap: 12px; padding: 20px; border: 1px dashed var(--el-border-color); border-radius: 8px; font-size: 13px; color: var(--el-text-color-secondary); }
.tf-empty { color: var(--el-text-color-secondary); font-size: 13px; padding: 12px 0; }
.tf-list { list-style: none; margin: 0; padding: 0; }
.tf-list li { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); font-size: 13px; }
.tf-list li[draggable='true'] { cursor: grab; }
.tf-name { font-weight: 600; }
.tf-meta, .tf-from { color: var(--el-text-color-secondary); }
.tf-progress { margin-top: 12px; }
.tf-hint { display: block; margin-top: 6px; color: var(--el-text-color-secondary); font-size: 12px; }
</style>
