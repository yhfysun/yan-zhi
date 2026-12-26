<template>
  <div class="cdp-scrim" @click.self="emit('close')">
    <section class="cdp-dialog" role="dialog" aria-modal="true" aria-label="数控工作室设备与发送" @keydown.esc="emit('close')">
      <header class="cdp-head">
        <div class="cdp-title">
          <span class="cdp-mark"><Plug :size="18" /></span>
          <div>
            <strong>设备与制造文件</strong>
            <span>上传、启动、暂停和取消分开执行 · 启动必须二次确认</span>
          </div>
        </div>
        <button type="button" class="cdp-close" title="关闭" aria-label="关闭设备面板" @click="emit('close')">
          <X :size="17" />
        </button>
      </header>

      <div class="cdp-layout">
        <aside class="cdp-device-side" aria-label="设备列表">
          <div class="cdp-side-head">
            <div>
              <strong>我的设备</strong>
              <span>{{ devices.length }} 台</span>
            </div>
            <button type="button" class="cdp-add" @click="startAdd">
              <Plus :size="14" />添加
            </button>
          </div>

          <div v-if="loading" class="cdp-empty"><LoaderCircle :size="20" class="is-spin" />读取设备…</div>
          <div v-else-if="!devices.length" class="cdp-empty">
            <Printer :size="24" />
            <strong>还没有设备</strong>
            <span>支持 OctoPrint、Moonraker/Klipper、PrusaLink、GRBL 串口、Bambu Connect 与本地制造包。</span>
          </div>
          <div v-else class="cdp-device-list">
            <button
              v-for="device in devices"
              :key="device.id"
              type="button"
              class="cdp-device-item"
              :class="{ active: selectedId === device.id }"
              @click="selectDevice(device.id)"
            >
              <span class="cdp-device-icon" :class="`is-${device.adapter}`">
                <component :is="adapterIcon(device.adapter)" :size="16" />
              </span>
              <span class="cdp-device-copy">
                <strong :title="device.name">{{ device.name }}</strong>
                <small>{{ adapterLabel(device.adapter) }} · {{ statusLabel(device.lastStatus) }}</small>
              </span>
              <i :class="`is-${device.lastStatus}`" />
            </button>
          </div>

          <div v-if="selectedDevice" class="cdp-selected-card">
            <header>
              <div>
                <span>当前设备</span>
                <strong>{{ selectedDevice.name }}</strong>
              </div>
              <span class="cdp-status-pill" :class="`is-${selectedDevice.lastStatus}`">
                {{ statusLabel(selectedDevice.lastStatus) }}
              </span>
            </header>
            <p>{{ selectedDevice.lastMessage || adapterDescription(selectedDevice.adapter) }}</p>
            <div class="cdp-device-actions">
              <button type="button" :disabled="!!busyAction" @click="testSelected">
                <RefreshCw :size="13" :class="{ 'is-spin': busyAction === 'test' }" />
                {{ busyAction === 'test' ? '测试中' : '测试连接' }}
              </button>
              <button type="button" :disabled="!!busyAction" @click="refreshSelectedStatus">
                <Activity :size="13" />刷新状态
              </button>
              <button type="button" :disabled="!!busyAction" @click="editSelected">
                <Settings2 :size="13" />编辑
              </button>
            </div>
            <div class="cdp-run-controls" aria-label="打印或刀路控制">
              <button type="button" :disabled="!!busyAction" @click="controlSelected('pause')">
                <Pause :size="13" />暂停
              </button>
              <button type="button" :disabled="!!busyAction" @click="controlSelected('resume')">
                <Play :size="13" />恢复
              </button>
              <button type="button" class="is-danger" :disabled="!!busyAction" @click="controlSelected('cancel')">
                <Square :size="13" />取消
              </button>
            </div>
          </div>
        </aside>

        <main class="cdp-main">
          <section v-if="formOpen" class="cdp-form-section" aria-label="设备配置">
            <header class="cdp-section-head">
              <div>
                <span>{{ editingId ? '编辑设备' : '添加设备' }}</span>
                <strong>{{ form.adapter ? adapterLabel(form.adapter) : '选择适配方式' }}</strong>
              </div>
              <button type="button" title="取消编辑" aria-label="取消编辑" @click="formOpen = false">
                <X :size="15" />
              </button>
            </header>

            <div class="cdp-form-grid">
              <label class="cdp-field">
                <span>设备名称</span>
                <input v-model.trim="form.name" maxlength="64" placeholder="例如：工作室 MK4 / 3018 雕刻机" />
              </label>

              <label class="cdp-field">
                <span>接入方式</span>
                <select v-model="form.adapter">
                  <option v-for="item in ADAPTER_OPTIONS" :key="item.key" :value="item.key">{{ item.label }}</option>
                </select>
              </label>

              <template v-if="isHttpAdapter">
                <label class="cdp-field cdp-field-wide">
                  <span>设备地址</span>
                  <input v-model.trim="form.endpoint" :placeholder="adapterMeta(form.adapter).endpointHint" />
                </label>
                <label v-if="form.adapter === 'prusalink'" class="cdp-field">
                  <span>用户名</span>
                  <input v-model.trim="form.username" placeholder="通常为 maker" autocomplete="off" />
                </label>
                <label class="cdp-field" :class="{ 'cdp-field-wide': form.adapter !== 'prusalink' }">
                  <span>{{ adapterMeta(form.adapter).secretLabel }}</span>
                  <input
                    v-model="form.secret"
                    type="password"
                    :placeholder="editingId && selectedDevice?.hasSecret ? '已保存，留空表示不修改' : adapterMeta(form.adapter).secretHint"
                    autocomplete="new-password"
                  />
                </label>
                <label v-if="form.adapter === 'prusalink'" class="cdp-field">
                  <span>存储位置</span>
                  <input v-model.trim="form.storage" placeholder="local" />
                </label>
              </template>

              <template v-else-if="form.adapter === 'grbl'">
                <div class="cdp-field">
                  <span>连接通道</span>
                  <div class="cdp-segment">
                    <button type="button" :class="{ active: grbl.transport === 'serial' }" @click="grbl.transport = 'serial'">USB 串口</button>
                    <button type="button" :class="{ active: grbl.transport === 'tcp' }" @click="grbl.transport = 'tcp'">TCP 转串口</button>
                  </div>
                </div>
                <template v-if="grbl.transport === 'serial'">
                  <label class="cdp-field">
                    <span>COM / tty 端口</span>
                    <input v-model.trim="grbl.port" list="cdp-serial-ports" placeholder="COM3" />
                    <datalist id="cdp-serial-ports">
                      <option v-for="port in serialPorts.ports" :key="port.path" :value="port.path">{{ port.manufacturer || '串口设备' }}</option>
                    </datalist>
                  </label>
                  <label class="cdp-field">
                    <span>波特率</span>
                    <select v-model.number="grbl.baud">
                      <option :value="115200">115200</option>
                      <option :value="57600">57600</option>
                      <option :value="250000">250000</option>
                      <option :value="9600">9600</option>
                    </select>
                  </label>
                </template>
                <template v-else>
                  <label class="cdp-field">
                    <span>主机</span>
                    <input v-model.trim="grbl.host" placeholder="192.168.1.80" />
                  </label>
                  <label class="cdp-field">
                    <span>端口</span>
                    <input v-model.number="grbl.tcpPort" type="number" min="1" max="65535" placeholder="4000" />
                  </label>
                  <label class="cdp-field">
                    <span>桥接 Token（可选）</span>
                    <input v-model="grbl.token" type="password" autocomplete="new-password" placeholder="留空按原始串口流连接" />
                  </label>
                  <label class="cdp-check">
                    <input v-model="grbl.tls" type="checkbox" />
                    <span>使用 TLS</span>
                  </label>
                </template>
                <p v-if="serialPorts.hint" class="cdp-form-hint">{{ serialPorts.hint }}</p>
                <p class="cdp-form-hint">GRBL 按行流式发送并逐条等待 ok；暂停发 !，恢复发 ~，取消发 Ctrl-X。</p>
              </template>

              <template v-else-if="form.adapter === 'bambu-connect'">
                <div class="cdp-wide-note">
                  <strong>官方 Bambu Connect 交接</strong>
                  <span>言智只生成本机已保存文件对应的 <code>bambu-connect://import-file</code> 链接；导入、打印和启动由 Bambu Connect 中的用户确认。无需填写打印机密码。</span>
                </div>
              </template>

              <template v-else>
                <div class="cdp-wide-note">
                  <strong>本地制造包出口</strong>
                  <span>适用于 U 盘、SD 卡、厂家软件或封闭控制器。文件会保存到言智管理的作业目录，不直接操控机器。</span>
                </div>
              </template>
            </div>

            <div v-if="formError" class="cdp-alert is-error" role="alert">{{ formError }}</div>
            <footer class="cdp-form-footer">
              <button v-if="editingId" type="button" class="cdp-danger-text" @click="removeEditing">
                <Trash2 :size="13" />{{ confirmDelete ? '再次点击确认删除' : '删除设备' }}
              </button>
              <span v-else />
              <div>
                <button type="button" class="cdp-secondary" @click="formOpen = false">取消</button>
                <button type="button" class="cdp-primary" :disabled="saving" @click="saveDevice">
                  <LoaderCircle v-if="saving" :size="14" class="is-spin" />
                  <Save v-else :size="14" />
                  {{ saving ? '保存中…' : '保存设备' }}
                </button>
              </div>
            </footer>
          </section>

          <section v-else class="cdp-job-section" aria-label="制造文件与发送">
            <header class="cdp-section-head">
              <div>
                <span>制造文件</span>
                <strong>{{ currentJob ? currentJob.filename : '导入 G-code / 3MF，或用本机切片器切片' }}</strong>
              </div>
              <span v-if="currentJob" class="cdp-job-hash" :title="currentJob.sha256">{{ currentJob.sha256.slice(0, 10) }}</span>
            </header>

            <div class="cdp-file-actions">
              <label class="cdp-file-button">
                <Upload :size="15" />
                <span>{{ importing ? '读取中…' : '导入制造文件' }}</span>
                <input type="file" accept=".gcode,.gco,.g,.nc,.3mf,.stl" :disabled="importing" @change="importFile" />
              </label>

              <div class="cdp-slice-control">
                <div class="cdp-slice-row">
                  <span><Scissors :size="14" />真实切片</span>
                  <select v-model="slicerKey" :disabled="!slicers.length || !stlBase64">
                    <option value="">{{ slicers.length ? '选择切片器' : '未检测到 PrusaSlicer / OrcaSlicer' }}</option>
                    <option v-for="item in slicers" :key="item.id" :value="item.id">{{ item.label }}</option>
                  </select>
                  <button
                    type="button"
                    class="cdp-secondary"
                    :disabled="!slicerKey || !stlBase64 || slicing"
                    @click="sliceCurrentModel"
                  >
                    <LoaderCircle v-if="slicing" :size="14" class="is-spin" />
                    <Scissors v-else :size="14" />
                    {{ slicing ? '切片中…' : '切当前模型' }}
                  </button>
                </div>
                <input
                  v-model.trim="profilePath"
                  class="cdp-profile-input"
                  placeholder="切片配置 profile（可选，.ini / .conf / .json 绝对路径）"
                  :disabled="!slicers.length"
                />
                <small v-if="slicers.length">
                  检测到：{{ slicers.map((item) => item.label).join(' · ') }}。不填配置时使用切片器默认配置。
                </small>
                <small v-else>
                  安装 PrusaSlicer 或 OrcaSlicer 后刷新；未安装时仍可导入已有 G-code。
                  <button type="button" class="cdp-link-button" @click="loadSlicers">重新检测</button>
                </small>
              </div>
            </div>

            <div v-if="currentJob" class="cdp-job-card">
              <div class="cdp-job-icon"><FileCode :size="20" /></div>
              <div class="cdp-job-copy">
                <strong>{{ currentJob.filename }}</strong>
                <span>{{ formatBytes(currentJob.size) }} · {{ jobSourceLabel(currentJob.source) }} · {{ formatTime(currentJob.createdAt) }}</span>
                <code>SHA-256 {{ currentJob.sha256 }}</code>
              </div>
              <button type="button" title="清除当前文件" aria-label="清除当前文件" @click="clearJob"><X :size="15" /></button>
            </div>

            <section v-if="currentJob && isThreeMfJob" class="cdp-threemf-section" aria-label="3MF 网格检查与修复">
              <header class="cdp-threemf-head">
                <div>
                  <span>3MF 网格工具</span>
                  <strong>读取当前作业，修改只生成派生副本</strong>
                </div>
                <div class="cdp-threemf-actions">
                  <select v-if="threeMfObjects.length > 1" v-model.number="threeMfMeshIndex" aria-label="选择 3MF 对象" @change="clearThreeMfHoles">
                    <option v-for="item in threeMfObjects" :key="item.objectId" :value="item.index">
                      #{{ item.index + 1 }} {{ item.name || item.objectId }}
                    </option>
                  </select>
                  <select v-model.number="threeMfAxis" aria-label="孔轴向" @change="clearThreeMfHoles">
                    <option :value="2">Z 轴孔</option>
                    <option :value="1">Y 轴孔</option>
                    <option :value="0">X 轴孔</option>
                  </select>
                  <button type="button" class="cdp-secondary" :disabled="!!threeMfBusy" @click="inspectCurrentThreeMf">
                    <RefreshCw :size="13" :class="{ 'is-spin': threeMfBusy === 'inspect' }" />
                    {{ threeMfBusy === 'inspect' ? '检查中' : '检查网格' }}
                  </button>
                  <button type="button" class="cdp-secondary" :disabled="!!threeMfBusy" @click="repairCurrentThreeMf">
                    <Save :size="13" :class="{ 'is-spin': threeMfBusy === 'repair' }" />
                    {{ threeMfBusy === 'repair' ? '修复中' : '清理网格' }}
                  </button>
                </div>
              </header>

              <p v-if="threeMfMessage" class="cdp-threemf-message" :class="{ 'is-error': threeMfMessageError }">
                <CircleX v-if="threeMfMessageError" :size="14" />
                <CircleCheck v-else :size="14" />
                <span>{{ threeMfMessage }}</span>
              </p>

              <div v-if="threeMfActiveObject" class="cdp-mesh-summary">
                <span><strong>{{ threeMfActiveObject.vertexCount.toLocaleString() }}</strong> 顶点</span>
                <span><strong>{{ threeMfActiveObject.faceCount.toLocaleString() }}</strong> 三角面</span>
                <span><strong>{{ formatMeshNumber(threeMfActiveObject.boundingBox.size[0]) }} × {{ formatMeshNumber(threeMfActiveObject.boundingBox.size[1]) }} × {{ formatMeshNumber(threeMfActiveObject.boundingBox.size[2]) }}</strong> mm</span>
                <span :class="{ 'is-warn': !threeMfActiveObject.watertight }">
                  <strong>{{ meshTopologyLabel(threeMfActiveObject) }}</strong>
                  {{ threeMfActiveObject.watertight ? '拓扑检查通过' : '需进一步检查' }}
                </span>
                <span v-if="threeMfActiveObject.degenerateFaceCount">
                  <strong>{{ threeMfActiveObject.degenerateFaceCount }}</strong> 退化面
                </span>
                <span v-if="threeMfActiveObject.unreferencedVertexCount">
                  <strong>{{ threeMfActiveObject.unreferencedVertexCount }}</strong> 孤立顶点
                </span>
              </div>

              <div v-if="threeMfHoles.length" class="cdp-hole-editor">
                <header>
                  <div>
                    <span>候选孔</span>
                    <strong>{{ threeMfHoles.length }} 个 · 置信度 ≥ 0.70</strong>
                  </div>
                  <small>中心坐标按垂直于所选轴的平面显示</small>
                </header>
                <div class="cdp-hole-list">
                  <label v-for="hole in threeMfHoles" :key="hole.holeId" class="cdp-hole-row">
                    <input v-model="selectedHoleIds" type="checkbox" :value="hole.holeId" />
                    <span class="cdp-hole-id">#{{ hole.holeId + 1 }}</span>
                    <strong>Ø {{ formatMeshNumber(hole.diameterMm) }} mm</strong>
                    <small>中心 {{ formatMeshNumber(hole.centerMm[0]) }}, {{ formatMeshNumber(hole.centerMm[1]) }} · 轴向 {{ formatMeshNumber(hole.axisMinMm) }}–{{ formatMeshNumber(hole.axisMaxMm) }} mm · {{ Math.round(hole.confidence * 100) }}%</small>
                  </label>
                </div>
                <div class="cdp-hole-resize">
                  <label>
                    <span>目标孔径</span>
                    <div>
                      <input v-model.number="threeMfTargetDiameter" type="number" min="0.1" max="1000" step="0.1" aria-label="目标孔径" />
                      <small>mm</small>
                    </div>
                  </label>
                  <button type="button" class="cdp-primary" :disabled="!!threeMfBusy || !selectedHoleIds.length" @click="resizeSelectedThreeMfHoles">
                    <Scissors :size="13" :class="{ 'is-spin': threeMfBusy === 'resize' }" />
                    {{ threeMfBusy === 'resize' ? '调整中' : `调整所选孔（${selectedHoleIds.length}）` }}
                  </button>
                </div>
              </div>

              <p class="cdp-threemf-note">网格统计按对象本地坐标计算，不含组件变换；清理只处理重复顶点、退化面和孤立顶点，不替代法线、壁厚、悬垂或切片器验证。</p>
            </section>

            <div v-if="currentJob && selectedDevice" class="cdp-send-box">
              <div class="cdp-send-target">
                <span>发送到</span>
                <strong>{{ selectedDevice.name }}</strong>
                <small>{{ adapterDescription(selectedDevice.adapter) }}</small>
              </div>

              <div v-if="selectedDevice.adapter === 'bambu-connect'" class="cdp-send-mode">
                <label class="cdp-radio">
                  <input v-model="sendMode" type="radio" value="upload" />
                  <span><strong>交给 Bambu Connect</strong><small>生成官方 URL Scheme，由 Bambu Connect 打开并等待你确认</small></span>
                </label>
              </div>
              <div v-else-if="selectedDevice.adapter === 'local-export'" class="cdp-send-mode">
                <label class="cdp-radio">
                  <input v-model="sendMode" type="radio" value="upload" />
                  <span><strong>保存为本地制造包</strong><small>写入言智作业目录，供 U 盘、SD 卡或厂家软件使用</small></span>
                </label>
              </div>
              <div v-else class="cdp-send-mode">
                <label class="cdp-radio">
                  <input v-model="sendMode" type="radio" value="upload" />
                  <span><strong>{{ selectedDevice.adapter === 'grbl' ? '仅检查刀路，不发送' : '仅上传，不启动' }}</strong><small>{{ selectedDevice.adapter === 'grbl' ? 'GRBL 流式发送前先确认文件和机台' : '只把文件放到设备，机器保持当前状态' }}</small></span>
                </label>
                <label class="cdp-radio is-danger">
                  <input v-model="sendMode" type="radio" value="start" />
                  <span><strong>{{ selectedDevice.adapter === 'grbl' ? '开始流式发送刀路' : '上传并启动打印' }}</strong><small>会触发加热、运动或主轴等高危动作</small></span>
                </label>
              </div>

              <label v-if="sendMode === 'start'" class="cdp-confirm">
                <input v-model="confirmStart" type="checkbox" />
                <span>我已现场确认材料/工件、温度或主轴设置、夹具、门盖和急停，明确同意立即启动。</span>
              </label>

              <div v-if="grblJob" class="cdp-run-progress">
                <div>
                  <strong>GRBL：{{ grblJob.message }}</strong>
                  <span>{{ grblJob.lineSent }} / {{ grblJob.totalLines }} 行 · {{ grblJob.state }}</span>
                </div>
                <progress :value="grblJob.lineSent" :max="Math.max(1, grblJob.totalLines)" />
              </div>

              <button
                type="button"
                class="cdp-send-button"
                :class="{ 'is-danger': sendMode === 'start' }"
                :disabled="sending || (sendMode === 'start' && !confirmStart)"
                @click="sendCurrentJob"
              >
                <LoaderCircle v-if="sending" :size="15" class="is-spin" />
                <component :is="sendButtonIcon" v-else :size="15" />
                {{ sendButtonLabel }}
              </button>
            </div>

            <div v-if="panelMessage" class="cdp-alert" :class="{ 'is-error': panelMessageIsError }" role="status">
              <CircleX v-if="panelMessageIsError" :size="15" />
              <CircleCheck v-else :size="15" />
              <span>{{ panelMessage }}</span>
              <button v-if="bambuUrl" type="button" @click="copyBambuUrl">
                <Copy :size="13" />复制 Bambu 链接
              </button>
            </div>
          </section>
        </main>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  Activity,
  Cable,
  CircleCheck,
  CircleX,
  Copy,
  ExternalLink,
  FileCode,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Pause,
  Play,
  Plug,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Scissors,
  Send,
  Settings2,
  Square,
  Trash2,
  Upload,
  Usb,
  Wifi,
  X,
} from 'lucide-vue-next';
import { api } from '../../api/client';

type AdapterKey = 'octoprint' | 'moonraker' | 'prusalink' | 'grbl' | 'bambu-connect' | 'local-export';
type SlicerKey = 'prusa' | 'orca';

interface DevicePublic {
  id: string;
  name: string;
  adapter: AdapterKey;
  endpoint: string;
  config: Record<string, unknown>;
  hasSecret: boolean;
  createdAt: number;
  updatedAt: number;
  lastStatus: 'unknown' | 'online' | 'offline' | 'attention';
  lastSeenAt: number | null;
  lastMessage: string;
}

interface JobPublic {
  id: string;
  filename: string;
  extension?: string;
  size: number;
  sha256: string;
  source: 'upload' | 'sliced' | 'processed';
  createdAt: number;
}

interface SlicerInfo {
  id: SlicerKey;
  label: string;
  executable: string;
}

interface ThreeMfObject {
  index: number;
  objectId: string;
  name: string;
  vertexCount: number;
  faceCount: number;
  boundingBox: { min: number[]; max: number[]; size: number[] };
  watertight: boolean;
  edgeManifold: boolean;
  windingConsistent: boolean;
  volumeMm3: number | null;
  surfaceAreaMm2: number;
  degenerateFaceCount: number;
  unreferencedVertexCount: number;
}

interface ThreeMfHole {
  holeId: number;
  centerMm: [number, number];
  diameterMm: number;
  axisMinMm: number;
  axisMaxMm: number;
  axis: 0 | 1 | 2;
  confidence: number;
  vertexCount: number;
}

interface GrblJob {
  jobId: string;
  state: string;
  totalLines: number;
  lineSent: number;
  message: string;
}

const props = withDefaults(defineProps<{
  modelName?: string;
  stlBase64?: string;
}>(), {
  modelName: 'cnc-model',
  stlBase64: '',
});

const emit = defineEmits<{
  close: [];
  notice: [message: string];
}>();

const ADAPTER_OPTIONS: Array<{
  key: AdapterKey;
  label: string;
  endpointHint: string;
  secretLabel: string;
  secretHint: string;
}> = [
  { key: 'octoprint', label: 'OctoPrint', endpointHint: 'http://192.168.1.50:5000', secretLabel: 'API Key', secretHint: 'OctoPrint → Settings → API' },
  { key: 'moonraker', label: 'Moonraker / Klipper', endpointHint: 'http://192.168.1.60:7125', secretLabel: 'API Key（可选）', secretHint: '未启用鉴权时留空' },
  { key: 'prusalink', label: 'PrusaLink', endpointHint: 'http://192.168.1.70', secretLabel: '密码', secretHint: 'PrusaLink 本地密码' },
  { key: 'grbl', label: 'GRBL CNC', endpointHint: '', secretLabel: '桥接 Token（可选）', secretHint: 'TCP 串口桥鉴权；未启用留空' },
  { key: 'bambu-connect', label: 'Bambu Connect', endpointHint: '', secretLabel: '无需密钥', secretHint: '' },
  { key: 'local-export', label: '本地制造包', endpointHint: '', secretLabel: '无需密钥', secretHint: '' },
];

const devices = ref<DevicePublic[]>([]);
const selectedId = ref('');
const loading = ref(true);
const formOpen = ref(false);
const editingId = ref('');
const saving = ref(false);
const formError = ref('');
const confirmDelete = ref(false);
const busyAction = ref('');
const panelMessage = ref('');
const panelMessageIsError = ref(false);
const importing = ref(false);
const slicing = ref(false);
const sending = ref(false);
const threeMfBusy = ref<'' | 'inspect' | 'repair' | 'resize'>('');
const threeMfMessage = ref('');
const threeMfMessageError = ref(false);
const threeMfObjects = ref<ThreeMfObject[]>([]);
const threeMfHoles = ref<ThreeMfHole[]>([]);
const threeMfMeshIndex = ref(0);
const threeMfAxis = ref<0 | 1 | 2>(2);
const selectedHoleIds = ref<number[]>([]);
const threeMfTargetDiameter = ref(3);
const bambuUrl = ref('');
const currentJob = ref<JobPublic | null>(null);
const grblJob = ref<GrblJob | null>(null);
const slicers = ref<SlicerInfo[]>([]);
const slicerKey = ref<SlicerKey | ''>('');
const profilePath = ref('');
const sendMode = ref<'upload' | 'start'>('upload');
const confirmStart = ref(false);
const serialPorts = ref<{ available: boolean; ports: Array<{ path: string; manufacturer?: string }>; hint?: string }>({
  available: false,
  ports: [],
});

const form = reactive({
  name: '',
  adapter: 'octoprint' as AdapterKey,
  endpoint: '',
  secret: '',
  username: '',
  storage: 'local',
});

const grbl = reactive({
  transport: 'serial' as 'serial' | 'tcp',
  port: '',
  baud: 115200,
  host: '',
  tcpPort: 4000,
  token: '',
  tls: false,
});

let grblPollTimer: ReturnType<typeof setTimeout> | null = null;

const selectedDevice = computed(() => devices.value.find((item) => item.id === selectedId.value) || null);
const isThreeMfJob = computed(() => {
  const job = currentJob.value;
  if (!job) return false;
  return String(job.extension || '').toLowerCase() === '.3mf' || job.filename.toLowerCase().endsWith('.3mf');
});
const threeMfActiveObject = computed(() => (
  threeMfObjects.value.find((item) => item.index === threeMfMeshIndex.value) || null
));
const isHttpAdapter = computed(() => ['octoprint', 'moonraker', 'prusalink'].includes(form.adapter));
const sendButtonLabel = computed(() => {
  const adapter = selectedDevice.value?.adapter;
  if (adapter === 'bambu-connect') return '交给 Bambu Connect';
  if (adapter === 'local-export') return '保存到本地作业目录';
  if (sendMode.value !== 'start') return adapter === 'grbl' ? '确认刀路文件' : '仅上传到设备';
  return adapter === 'grbl' ? '确认并开始流式发送' : '确认并启动打印';
});
const sendButtonIcon = computed(() => {
  if (selectedDevice.value?.adapter === 'bambu-connect') return ExternalLink;
  if (selectedDevice.value?.adapter === 'local-export') return FolderOpen;
  return sendMode.value === 'start' ? Play : Send;
});

function adapterMeta(adapter: AdapterKey) {
  return ADAPTER_OPTIONS.find((item) => item.key === adapter) || ADAPTER_OPTIONS[0];
}

function adapterLabel(adapter: AdapterKey): string {
  return adapterMeta(adapter).label;
}

function adapterDescription(adapter: AdapterKey): string {
  if (adapter === 'octoprint') return 'REST API 本地连接，可上传、启动、暂停与取消';
  if (adapter === 'moonraker') return 'Klipper/Moonraker 本地 HTTP API';
  if (adapter === 'prusalink') return 'Original Prusa 打印机本地 HTTP API';
  if (adapter === 'grbl') return 'USB 串口或 TCP 转串口，逐行等待 GRBL ok';
  if (adapter === 'bambu-connect') return '官方 bambu-connect:// URL Scheme 交接，不绕过授权';
  return '保存到言智管理的作业目录，供 U 盘或厂家软件使用';
}

function adapterIcon(adapter: AdapterKey) {
  if (adapter === 'grbl') return Cable;
  if (adapter === 'local-export') return HardDrive;
  if (adapter === 'bambu-connect') return FolderOpen;
  if (adapter === 'prusalink') return Printer;
  if (adapter === 'moonraker') return Usb;
  return Wifi;
}

function statusLabel(status: DevicePublic['lastStatus']): string {
  if (status === 'online') return '在线';
  if (status === 'offline') return '离线';
  if (status === 'attention') return '需人工';
  return '未测试';
}

function unwrap<T>(response: any): T {
  if (response?.error) {
    const err = response.error;
    throw new Error(typeof err === 'string' ? err : (err.message || '请求失败'));
  }
  return (response?.data ?? response) as T;
}

function setMessage(message: string, isError = false): void {
  panelMessage.value = message;
  panelMessageIsError.value = isError;
  emit('notice', message);
}

function setThreeMfMessage(message: string, isError = false): void {
  threeMfMessage.value = message;
  threeMfMessageError.value = isError;
}

function resetThreeMfResults(): void {
  threeMfObjects.value = [];
  threeMfHoles.value = [];
  selectedHoleIds.value = [];
  setThreeMfMessage('');
}

function clearThreeMfHoles(): void {
  threeMfHoles.value = [];
  selectedHoleIds.value = [];
  setThreeMfMessage('');
}

function formatMeshNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Math.abs(value) >= 100 ? value.toFixed(1).replace(/\.0$/, '') : value.toFixed(2).replace(/\.?0+$/, '');
}

function meshTopologyLabel(object: ThreeMfObject): string {
  if (object.watertight) return '水密闭合';
  if (object.edgeManifold && !object.windingConsistent) return '绕序/法线不一致';
  return '非闭合或非流形';
}

function jobSourceLabel(source: JobPublic['source']): string {
  if (source === 'sliced') return '真实切片输出';
  if (source === 'processed') return '3MF 派生副本';
  return '用户导入';
}

async function loadDevices(): Promise<void> {
  loading.value = true;
  try {
    const payload = unwrap<{ devices: DevicePublic[] }>(await api.get('/plugin/cnc-studio/devices'));
    devices.value = payload.devices || [];
    if (selectedId.value && !devices.value.some((item) => item.id === selectedId.value)) selectedId.value = '';
    if (!selectedId.value && devices.value.length) selectedId.value = devices.value[0].id;
  } catch (error) {
    setMessage(`读取设备失败：${(error as Error).message}`, true);
  } finally {
    loading.value = false;
  }
}

async function loadSlicers(): Promise<void> {
  try {
    const payload = unwrap<{ slicers: SlicerInfo[] }>(await api.get('/plugin/cnc-studio/slicers'));
    slicers.value = payload.slicers || [];
    if (!slicerKey.value && slicers.value.length) slicerKey.value = slicers.value[0].id;
  } catch {
    slicers.value = [];
  }
}

async function loadSerialPorts(): Promise<void> {
  try {
    serialPorts.value = unwrap(await api.get('/plugin/cnc-studio/serial-ports'));
  } catch {
    serialPorts.value = { available: false, ports: [], hint: '串口枚举失败，请检查后端状态' };
  }
}

function resetForm(adapter: AdapterKey = 'octoprint'): void {
  form.name = '';
  form.adapter = adapter;
  form.endpoint = '';
  form.secret = '';
  form.username = '';
  form.storage = 'local';
  grbl.transport = 'serial';
  grbl.port = '';
  grbl.baud = 115200;
  grbl.host = '';
  grbl.tcpPort = 4000;
  grbl.token = '';
  grbl.tls = false;
}

function startAdd(): void {
  editingId.value = '';
  confirmDelete.value = false;
  resetForm();
  formOpen.value = true;
  formError.value = '';
}

function editSelected(): void {
  const device = selectedDevice.value;
  if (!device) return;
  editingId.value = device.id;
  confirmDelete.value = false;
  form.name = device.name;
  form.adapter = device.adapter;
  form.endpoint = device.endpoint;
  form.secret = '';
  form.username = String(device.config.username || '');
  form.storage = String(device.config.storage || 'local');
  if (device.adapter === 'grbl') {
    const serial = /^serial:(.+)$/i.exec(device.endpoint);
    const tcp = /^tcp:([^:]+):(\d+)$/i.exec(device.endpoint);
    grbl.transport = tcp ? 'tcp' : 'serial';
    grbl.port = serial?.[1] || '';
    grbl.baud = Number(device.config.baud || 115200);
    grbl.host = tcp?.[1] || '';
    grbl.tcpPort = Number(tcp?.[2] || 4000);
    grbl.token = '';
    grbl.tls = device.config.tls === true || device.config.tls === 'true';
  }
  formOpen.value = true;
  formError.value = '';
  void loadSerialPorts();
}

function buildDevicePayload(): { payload: Record<string, unknown> } | { error: string } {
  if (!form.name.trim()) return { error: '请填写设备名称' };
  let endpoint = form.endpoint.trim();
  let config: Record<string, unknown> = {};
  let secret = form.secret;
  if (isHttpAdapter.value) {
    if (!endpoint) return { error: '请填写设备地址' };
    if (form.adapter === 'prusalink') {
      config = { username: form.username.trim(), storage: form.storage.trim() || 'local' };
    }
  } else if (form.adapter === 'grbl') {
    if (grbl.transport === 'serial') {
      if (!grbl.port.trim()) return { error: '请选择或填写串口端口' };
      endpoint = `serial:${grbl.port.trim()}`;
      config = { baud: grbl.baud };
    } else {
      if (!grbl.host.trim()) return { error: '请填写 TCP 主机' };
      if (!Number.isInteger(grbl.tcpPort) || grbl.tcpPort < 1 || grbl.tcpPort > 65535) return { error: 'TCP 端口无效' };
      endpoint = `tcp:${grbl.host.trim()}:${grbl.tcpPort}`;
      config = { tls: grbl.tls };
      secret = grbl.token;
    }
  } else if (form.adapter === 'bambu-connect') {
    endpoint = 'bambu-connect://import-file';
  } else {
    endpoint = 'local';
  }
  return {
    payload: {
      name: form.name.trim(),
      adapter: form.adapter,
      endpoint,
      config,
      ...(secret ? { secret } : {}),
    },
  };
}

async function saveDevice(): Promise<void> {
  const built = buildDevicePayload();
  if ('error' in built) {
    formError.value = built.error;
    return;
  }
  saving.value = true;
  formError.value = '';
  try {
    const response = editingId.value
      ? await api.put(`/plugin/cnc-studio/devices/${editingId.value}`, built.payload)
      : await api.post('/plugin/cnc-studio/devices', built.payload);
    const data = unwrap<{ device: DevicePublic }>(response);
    await loadDevices();
    selectedId.value = data.device.id;
    sendMode.value = 'upload';
    confirmStart.value = false;
    grblJob.value = null;
    formOpen.value = false;
    setMessage(editingId.value ? '设备配置已更新' : '设备已保存');
    await testSelected();
  } catch (error) {
    formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}

function selectDevice(id: string): void {
  selectedId.value = id;
  panelMessage.value = '';
  bambuUrl.value = '';
  if (selectedDevice.value?.adapter !== 'grbl' && sendMode.value === 'start') {
    sendMode.value = 'upload';
    confirmStart.value = false;
  }
}

async function testSelected(): Promise<void> {
  const device = selectedDevice.value;
  if (!device) return;
  busyAction.value = 'test';
  try {
    const data = unwrap<{ ok: boolean; result: { message: string } }>(
      await api.post(`/plugin/cnc-studio/devices/${device.id}/test`, {}),
    );
    await loadDevices();
    setMessage(data.result.message, !data.ok);
  } catch (error) {
    setMessage(`测试失败：${(error as Error).message}`, true);
  } finally {
    busyAction.value = '';
  }
}

async function refreshSelectedStatus(): Promise<void> {
  const device = selectedDevice.value;
  if (!device) return;
  busyAction.value = 'status';
  try {
    const data = unwrap<{ status: { message: string; online: boolean } }>(
      await api.get(`/plugin/cnc-studio/devices/${device.id}/status`),
    );
    await loadDevices();
    setMessage(data.status.message, !data.status.online);
  } catch (error) {
    setMessage(`状态刷新失败：${(error as Error).message}`, true);
  } finally {
    busyAction.value = '';
  }
}

async function controlSelected(action: 'pause' | 'resume' | 'cancel'): Promise<void> {
  const device = selectedDevice.value;
  if (!device) return;
  busyAction.value = action;
  try {
    const data = unwrap<{ ok: boolean; message: string; job?: GrblJob }>(
      await api.post(`/plugin/cnc-studio/devices/${device.id}/control`, { action }),
    );
    setMessage(data.message, !data.ok);
    if (data.job) grblJob.value = data.job;
    if (action === 'cancel' && grblPollTimer) {
      clearTimeout(grblPollTimer);
      grblPollTimer = null;
    }
    await loadDevices();
  } catch (error) {
    setMessage(`控制失败：${(error as Error).message}`, true);
  } finally {
    busyAction.value = '';
  }
}

async function removeEditing(): Promise<void> {
  if (!editingId.value) return;
  if (!confirmDelete.value) {
    confirmDelete.value = true;
    return;
  }
  confirmDelete.value = false;
  saving.value = true;
  formError.value = '';
  try {
    unwrap(await api.delete(`/plugin/cnc-studio/devices/${editingId.value}`));
    formOpen.value = false;
    editingId.value = '';
    selectedId.value = '';
    await loadDevices();
    setMessage('设备已删除');
  } catch (error) {
    formError.value = (error as Error).message;
  } finally {
    saving.value = false;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function jobFromPayload(raw: any): JobPublic {
  const job = raw?.job || raw;
  if (!job?.id || !job?.filename || !job?.sha256) throw new Error('后端没有返回有效作业信息');
  return {
    id: String(job.id),
    filename: String(job.filename),
    extension: job.extension ? String(job.extension) : undefined,
    size: Number(job.size || 0),
    sha256: String(job.sha256),
    source: job.source === 'sliced' || job.source === 'processed' ? job.source : 'upload',
    createdAt: Number(job.createdAt || Date.now()),
  };
}

async function importFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > 32 * 1024 * 1024) {
    setMessage('制造文件超过 32MB 上限，请先拆分', true);
    return;
  }
  importing.value = true;
  bambuUrl.value = '';
  try {
    const contentBase64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
    const data = unwrap<any>(await api.post('/plugin/cnc-studio/jobs', {
      filename: file.name,
      contentBase64,
    }));
    currentJob.value = jobFromPayload(data);
    threeMfMeshIndex.value = 0;
    resetThreeMfResults();
    grblJob.value = null;
    confirmStart.value = false;
    setMessage(`已准备 ${currentJob.value.filename}`);
  } catch (error) {
    setMessage(`导入失败：${(error as Error).message}`, true);
  } finally {
    importing.value = false;
  }
}

async function inspectCurrentThreeMf(): Promise<void> {
  const job = currentJob.value;
  if (!job) return;
  threeMfBusy.value = 'inspect';
  setThreeMfMessage('');
  try {
    const data = unwrap<any>(await api.post('/plugin/cnc-studio/threemf/inspect', {
      jobId: job.id,
      meshIndex: threeMfMeshIndex.value,
      axis: threeMfAxis.value,
      planes: 20,
      minDiameterMm: 0.5,
      minConfidence: 0.7,
    }));
    threeMfObjects.value = data.inspection?.objects || [];
    threeMfHoles.value = data.holeInspection?.holes || [];
    selectedHoleIds.value = [];
    if (threeMfHoles.value.length) {
      threeMfTargetDiameter.value = Number(threeMfHoles.value[0].diameterMm.toFixed(2));
    }
    const objectCount = threeMfObjects.value.length;
    const holeCount = threeMfHoles.value.length;
    const unitNote = data.inspection?.file?.unitKnown === false ? '；模型单位未识别，数值按毫米处理' : '';
    setThreeMfMessage(
      holeCount
        ? `已检查 ${objectCount} 个对象，发现 ${holeCount} 个候选孔${unitNote}`
        : `已检查 ${objectCount} 个对象；当前轴向未发现达到阈值的圆柱孔${unitNote}`,
    );
  } catch (error) {
    resetThreeMfResults();
    setThreeMfMessage(`检查失败：${(error as Error).message}`, true);
  } finally {
    threeMfBusy.value = '';
  }
}

async function repairCurrentThreeMf(): Promise<void> {
  const job = currentJob.value;
  if (!job) return;
  threeMfBusy.value = 'repair';
  try {
    const data = unwrap<any>(await api.post('/plugin/cnc-studio/threemf/repair', {
      jobId: job.id,
      meshIndex: threeMfMeshIndex.value,
    }));
    currentJob.value = jobFromPayload(data);
    threeMfMeshIndex.value = 0;
    resetThreeMfResults();
    const report = data.report || {};
    setThreeMfMessage(
      `已生成 ${currentJob.value.filename}：合并 ${report.verticesMerged || 0} 个顶点，移除 ${report.degenerateFacesRemoved || 0} 个退化面`,
    );
    setMessage(`3MF 派生副本已生成：${currentJob.value.filename}`);
  } catch (error) {
    setThreeMfMessage(`修复失败：${(error as Error).message}`, true);
  } finally {
    threeMfBusy.value = '';
  }
}

async function resizeSelectedThreeMfHoles(): Promise<void> {
  const job = currentJob.value;
  if (!job) return;
  if (!selectedHoleIds.value.length) {
    setThreeMfMessage('先勾选至少一个候选孔', true);
    return;
  }
  if (!Number.isFinite(threeMfTargetDiameter.value) || threeMfTargetDiameter.value <= 0) {
    setThreeMfMessage('目标孔径必须大于 0', true);
    return;
  }
  const changedCount = selectedHoleIds.value.length;
  threeMfBusy.value = 'resize';
  try {
    const data = unwrap<any>(await api.post('/plugin/cnc-studio/threemf/resize-holes', {
      jobId: job.id,
      meshIndex: threeMfMeshIndex.value,
      holeIds: selectedHoleIds.value,
      targetDiameterMm: threeMfTargetDiameter.value,
      axis: threeMfAxis.value,
      planes: 20,
      minDiameterMm: 0.5,
      minConfidence: 0.7,
    }));
    currentJob.value = jobFromPayload(data);
    threeMfMeshIndex.value = 0;
    resetThreeMfResults();
    const moved = Array.isArray(data.changes)
      ? data.changes.reduce((sum: number, item: any) => sum + Number(item.verticesMoved || 0), 0)
      : 0;
    setThreeMfMessage(`已生成 ${currentJob.value.filename}：调整 ${changedCount} 个孔，移动 ${moved} 个壁面顶点`);
    setMessage(`3MF 孔径派生副本已生成：${currentJob.value.filename}`);
  } catch (error) {
    setThreeMfMessage(`孔径调整失败：${(error as Error).message}`, true);
  } finally {
    threeMfBusy.value = '';
  }
}

async function sliceCurrentModel(): Promise<void> {
  if (!slicerKey.value || !props.stlBase64) return;
  slicing.value = true;
  bambuUrl.value = '';
  try {
    localStorage.setItem('yz.cnc-studio.slicer-profile.v1', profilePath.value);
    const data = unwrap<any>(await api.post('/plugin/cnc-studio/slicers/slice', {
      slicer: slicerKey.value,
      filename: `${props.modelName || 'cnc-model'}.stl`,
      stlBase64: props.stlBase64,
      profilePath: profilePath.value || undefined,
    }));
    currentJob.value = jobFromPayload(data);
    threeMfMeshIndex.value = 0;
    resetThreeMfResults();
    grblJob.value = null;
    confirmStart.value = false;
    setMessage(`真实切片完成：${currentJob.value.filename}`);
  } catch (error) {
    setMessage(`切片失败：${(error as Error).message}`, true);
  } finally {
    slicing.value = false;
  }
}

function clearJob(): void {
  currentJob.value = null;
  threeMfMeshIndex.value = 0;
  resetThreeMfResults();
  grblJob.value = null;
  confirmStart.value = false;
  bambuUrl.value = '';
  if (grblPollTimer) {
    clearTimeout(grblPollTimer);
    grblPollTimer = null;
  }
}

async function pollGrbl(jobId: string): Promise<void> {
  if (grblPollTimer) clearTimeout(grblPollTimer);
  grblPollTimer = null;
  try {
    const data = unwrap<{ grbl: GrblJob | null }>(await api.get(`/plugin/cnc-studio/jobs/${jobId}/state`));
    if (data.grbl) grblJob.value = data.grbl;
    if (data.grbl && ['running', 'paused'].includes(data.grbl.state)) {
      grblPollTimer = setTimeout(() => { void pollGrbl(jobId); }, 750);
    } else if (data.grbl) {
      setMessage(data.grbl.message, data.grbl.state === 'error');
    }
  } catch {
    grblPollTimer = setTimeout(() => { void pollGrbl(jobId); }, 1500);
  }
}

function openBambuUrl(url: string): void {
  bambuUrl.value = url;
  const electronShell = (window as any).electronAPI?.shell;
  if (electronShell?.openExternal) {
    electronShell.openExternal(url);
    setMessage('已交给 Bambu Connect；请在 Bambu Connect 内确认导入和打印');
    return;
  }
  void navigator.clipboard?.writeText(url).catch(() => undefined);
  setMessage('已复制 Bambu Connect 链接；请在已安装 Bambu Connect 的本机打开');
}

async function copyBambuUrl(): Promise<void> {
  if (!bambuUrl.value) return;
  try {
    await navigator.clipboard.writeText(bambuUrl.value);
    setMessage('Bambu Connect 链接已复制');
  } catch {
    setMessage('复制失败，请检查剪贴板权限', true);
  }
}

async function sendCurrentJob(): Promise<void> {
  if (!currentJob.value || !selectedDevice.value) return;
  if (sendMode.value === 'start' && !confirmStart.value) {
    setMessage('启动前必须勾选现场确认', true);
    return;
  }
  sending.value = true;
  bambuUrl.value = '';
  try {
    const data = unwrap<any>(await api.post(`/plugin/cnc-studio/jobs/${currentJob.value.id}/send`, {
      deviceId: selectedDevice.value.id,
      start: sendMode.value === 'start',
      confirm: sendMode.value === 'start' && confirmStart.value,
    }));
    const message = String(data.message || '设备已响应');
    setMessage(message, data.ok === false);
    if (data.launchUrl) openBambuUrl(String(data.launchUrl));
    if (data.job?.jobId) {
      grblJob.value = data.job as GrblJob;
      void pollGrbl(currentJob.value.id);
    }
    await loadDevices();
  } catch (error) {
    setMessage(`发送失败：${(error as Error).message}`, true);
  } finally {
    sending.value = false;
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

onMounted(() => {
  profilePath.value = localStorage.getItem('yz.cnc-studio.slicer-profile.v1') || '';
  void Promise.all([loadDevices(), loadSlicers(), loadSerialPorts()]);
});

onBeforeUnmount(() => {
  if (grblPollTimer) clearTimeout(grblPollTimer);
});
</script>

<style scoped>
.cdp-scrim {
  position: fixed;
  z-index: 80;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgba(13, 18, 22, 0.48);
  backdrop-filter: blur(5px);
}

.cdp-dialog {
  width: min(1040px, 100%);
  height: min(720px, calc(100vh - 36px));
  min-height: 540px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: 0 24px 80px rgba(4, 11, 16, 0.34);
}

.cdp-head {
  flex: none;
  min-height: 58px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px 8px 16px;
  border-bottom: 1px solid var(--color-border);
}

.cdp-title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.cdp-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.cdp-title strong,
.cdp-title span {
  display: block;
}

.cdp-title strong {
  font-size: var(--font-size-sm);
}

.cdp-title span {
  margin-top: 1px;
  color: var(--color-text-tertiary);
  font-size: 10px;
}

.cdp-close,
.cdp-section-head > button,
.cdp-job-card > button {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: transparent;
  cursor: pointer;
}

.cdp-close:hover,
.cdp-close:focus-visible,
.cdp-section-head > button:hover,
.cdp-job-card > button:hover {
  color: var(--color-primary);
  border-color: var(--color-border);
  outline: none;
}

.cdp-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  overflow: hidden;
}

.cdp-device-side {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-right: 1px solid var(--color-border);
  background: var(--color-bg);
}

.cdp-side-head {
  flex: none;
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 9px 6px 13px;
  border-bottom: 1px solid var(--color-border);
}

.cdp-side-head strong,
.cdp-side-head span {
  display: block;
}

.cdp-side-head strong {
  font-size: var(--font-size-xs);
}

.cdp-side-head span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cdp-add,
.cdp-primary,
.cdp-secondary,
.cdp-send-button,
.cdp-device-actions button,
.cdp-run-controls button {
  min-height: 31px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: var(--radius-sm);
  font-size: 10px;
  cursor: pointer;
}

.cdp-add,
.cdp-secondary,
.cdp-device-actions button,
.cdp-run-controls button {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  background: var(--color-surface);
}

.cdp-add {
  padding: 0 8px;
}

.cdp-add:hover,
.cdp-add:focus-visible,
.cdp-secondary:hover:not(:disabled),
.cdp-device-actions button:hover:not(:disabled),
.cdp-run-controls button:hover:not(:disabled) {
  color: var(--color-primary);
  border-color: var(--color-primary);
  outline: none;
}

.cdp-primary,
.cdp-send-button {
  padding: 0 12px;
  border: 1px solid var(--color-primary);
  color: #fff;
  background: var(--color-primary);
}

.cdp-danger-text {
  min-height: 31px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  color: var(--color-danger);
  background: transparent;
  font-size: 10px;
  cursor: pointer;
}

.cdp-empty {
  flex: 1;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 6px;
  padding: 24px;
  color: var(--color-text-tertiary);
  text-align: center;
  font-size: 10px;
  line-height: 1.55;
}

.cdp-empty strong {
  color: var(--color-text);
  font-size: var(--font-size-xs);
}

.cdp-device-list {
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  padding: 6px;
  scrollbar-width: thin;
}

.cdp-device-item {
  width: 100%;
  min-height: 52px;
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 8px;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.cdp-device-item:hover,
.cdp-device-item:focus-visible {
  background: var(--color-surface-hover);
  outline: none;
}

.cdp-device-item.active {
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.cdp-device-icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 74%, var(--color-surface) 26%);
}

.cdp-device-icon.is-grbl { color: #b2672f; background: #f5e5d7; }
.cdp-device-icon.is-bambu-connect { color: #267a63; background: #dff1e9; }
.cdp-device-icon.is-local-export { color: #5b6270; background: #e8eaee; }

.cdp-device-copy {
  min-width: 0;
}

.cdp-device-copy strong,
.cdp-device-copy small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdp-device-copy strong {
  color: var(--color-text);
  font-size: 11px;
}

.cdp-device-copy small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cdp-device-item > i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-border);
}

.cdp-device-item > i.is-online { background: var(--color-success); }
.cdp-device-item > i.is-offline { background: var(--color-danger); }
.cdp-device-item > i.is-attention { background: var(--color-warning); }

.cdp-selected-card {
  flex: none;
  padding: 10px;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface);
}

.cdp-selected-card > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cdp-selected-card span,
.cdp-selected-card strong {
  display: block;
}

.cdp-selected-card span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cdp-selected-card strong {
  margin-top: 1px;
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdp-status-pill {
  padding: 2px 6px;
  border-radius: var(--radius-xs);
  background: var(--color-bg);
}

.cdp-status-pill.is-online { color: var(--color-success) !important; }
.cdp-status-pill.is-offline { color: var(--color-danger) !important; }
.cdp-status-pill.is-attention { color: var(--color-warning) !important; }

.cdp-selected-card > p {
  display: -webkit-box;
  margin: 6px 0 8px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 9px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.cdp-device-actions,
.cdp-run-controls {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.cdp-run-controls {
  margin-top: 5px;
}

.cdp-run-controls .is-danger {
  color: var(--color-danger);
}

.cdp-main {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  scrollbar-width: thin;
}

.cdp-form-section,
.cdp-job-section {
  display: grid;
  gap: 12px;
}

.cdp-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.cdp-section-head span,
.cdp-section-head strong {
  display: block;
}

.cdp-section-head span {
  color: var(--color-text-tertiary);
  font-size: 9px;
}

.cdp-section-head strong {
  margin-top: 2px;
  font-size: var(--font-size-sm);
}

.cdp-job-hash {
  padding: 3px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  font-family: var(--font-mono);
}

.cdp-form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.cdp-field {
  min-width: 0;
  display: grid;
  gap: 5px;
}

.cdp-field-wide,
.cdp-wide-note {
  grid-column: 1 / -1;
}

.cdp-field > span {
  color: var(--color-text-secondary);
  font-size: 10px;
}

.cdp-field input,
.cdp-field select,
.cdp-profile-input,
.cdp-slice-row select {
  min-height: 34px;
  min-width: 0;
  padding: 0 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  outline: none;
  color: var(--color-text);
  background: var(--color-bg);
  font: inherit;
  font-size: var(--font-size-xs);
}

.cdp-field input:focus,
.cdp-field select:focus,
.cdp-profile-input:focus,
.cdp-slice-row select:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}

.cdp-wide-note {
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-wide-note strong,
.cdp-wide-note span {
  display: block;
}

.cdp-wide-note strong {
  font-size: var(--font-size-xs);
}

.cdp-wide-note span {
  margin-top: 4px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.65;
}

.cdp-wide-note code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--color-surface);
  font-family: var(--font-mono);
}

.cdp-segment {
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-segment button {
  flex: 1;
  min-height: 28px;
  border: 0;
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: transparent;
  font-size: 10px;
  cursor: pointer;
}

.cdp-segment button.active {
  color: var(--color-primary);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.cdp-check,
.cdp-confirm,
.cdp-radio {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--color-text-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.cdp-check,
.cdp-confirm {
  padding: 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-form-hint {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 9px;
  line-height: 1.55;
}

.cdp-form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 4px;
}

.cdp-form-footer > div {
  display: flex;
  gap: 6px;
}

.cdp-alert {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-success) 34%, var(--color-border));
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-success) 9%, var(--color-surface));
  font-size: 10px;
  line-height: 1.5;
}

.cdp-alert.is-error {
  border-color: color-mix(in srgb, var(--color-danger) 34%, var(--color-border));
  background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface));
}

.cdp-alert > svg {
  flex: none;
}

.cdp-alert > span {
  flex: 1;
}

.cdp-alert > button,
.cdp-link-button {
  min-height: 27px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-primary);
  background: var(--color-surface);
  font-size: 9px;
  cursor: pointer;
}

.cdp-link-button {
  min-height: 22px;
  margin-left: 4px;
  padding: 0 5px;
}

.cdp-file-actions {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 10px;
}

.cdp-file-button {
  min-height: 84px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 6px;
  border: 1px dashed var(--color-primary-ring);
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.cdp-file-button input {
  display: none;
}

.cdp-slice-control {
  min-width: 0;
  display: grid;
  gap: 5px;
  padding: 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-slice-row {
  display: grid;
  grid-template-columns: auto minmax(120px, 1fr) auto;
  align-items: center;
  gap: 7px;
}

.cdp-slice-row > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 600;
}

.cdp-slice-control small {
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.4;
}

.cdp-profile-input {
  width: 100%;
  min-height: 29px;
  font-family: var(--font-mono);
  font-size: 9px;
}

.cdp-job-card {
  display: grid;
  grid-template-columns: 39px minmax(0, 1fr) 30px;
  align-items: center;
  gap: 9px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-job-icon {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

.cdp-job-copy {
  min-width: 0;
}

.cdp-job-copy strong,
.cdp-job-copy span,
.cdp-job-copy code {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdp-job-copy strong {
  font-size: var(--font-size-xs);
}

.cdp-job-copy span {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cdp-job-copy code {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 8px;
}

.cdp-threemf-section {
  display: grid;
  gap: 9px;
  padding: 11px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-threemf-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.cdp-threemf-head span,
.cdp-threemf-head strong {
  display: block;
}

.cdp-threemf-head span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cdp-threemf-head strong {
  margin-top: 2px;
  font-size: var(--font-size-xs);
}

.cdp-threemf-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 5px;
}

.cdp-threemf-actions select {
  min-height: 31px;
  padding: 0 7px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text);
  background: var(--color-surface);
  font: inherit;
  font-size: 9px;
}

.cdp-threemf-message {
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--color-success) 34%, var(--color-border));
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  background: color-mix(in srgb, var(--color-success) 8%, var(--color-surface));
  font-size: 9px;
  line-height: 1.45;
}

.cdp-threemf-message.is-error {
  border-color: color-mix(in srgb, var(--color-danger) 34%, var(--color-border));
  background: color-mix(in srgb, var(--color-danger) 8%, var(--color-surface));
}

.cdp-threemf-message svg {
  flex: none;
}

.cdp-mesh-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(118px, 1fr));
  gap: 5px;
}

.cdp-mesh-summary > span {
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-tertiary);
  background: var(--color-surface);
  font-size: 8px;
  line-height: 1.45;
}

.cdp-mesh-summary strong {
  display: block;
  overflow: hidden;
  color: var(--color-text);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdp-mesh-summary > span.is-warn {
  border-color: color-mix(in srgb, var(--color-warning) 36%, var(--color-border));
  background: color-mix(in srgb, var(--color-warning) 7%, var(--color-surface));
}

.cdp-hole-editor {
  display: grid;
  gap: 8px;
  padding-top: 9px;
  border-top: 1px solid var(--color-border);
}

.cdp-hole-editor > header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}

.cdp-hole-editor > header span,
.cdp-hole-editor > header strong {
  display: block;
}

.cdp-hole-editor > header span,
.cdp-hole-editor > header small {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cdp-hole-editor > header strong {
  margin-top: 1px;
  font-size: 10px;
}

.cdp-hole-list {
  display: grid;
  gap: 4px;
}

.cdp-hole-row {
  display: grid;
  grid-template-columns: 18px 34px minmax(86px, auto) minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  padding: 7px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  background: var(--color-surface);
  cursor: pointer;
}

.cdp-hole-row:has(input:checked) {
  border-color: var(--color-primary-ring);
  background: var(--color-primary-soft);
}

.cdp-hole-row strong {
  font-size: 10px;
}

.cdp-hole-row small,
.cdp-hole-id {
  overflow: hidden;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cdp-hole-resize {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
}

.cdp-hole-resize label {
  display: grid;
  gap: 4px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cdp-hole-resize label > div {
  display: flex;
  align-items: center;
  gap: 5px;
}

.cdp-hole-resize input {
  width: 110px;
  min-height: 31px;
  padding: 0 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  outline: none;
  color: var(--color-text);
  background: var(--color-surface);
  font: inherit;
}

.cdp-hole-resize input:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--color-primary-ring);
}

.cdp-threemf-note {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.5;
}

.cdp-send-box {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.cdp-send-target span,
.cdp-send-target strong,
.cdp-send-target small {
  display: block;
}

.cdp-send-target span {
  color: var(--color-text-tertiary);
  font-size: 8px;
}

.cdp-send-target strong {
  margin-top: 2px;
  font-size: 13px;
}

.cdp-send-target small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cdp-send-mode {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.cdp-radio {
  padding: 9px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  cursor: pointer;
}

.cdp-radio strong,
.cdp-radio small {
  display: block;
}

.cdp-radio strong {
  color: var(--color-text);
  font-size: 10px;
}

.cdp-radio small {
  margin-top: 2px;
  color: var(--color-text-tertiary);
  font-size: 8px;
  line-height: 1.45;
}

.cdp-radio.is-danger {
  border-color: color-mix(in srgb, var(--color-danger) 28%, var(--color-border));
}

.cdp-confirm {
  border-color: color-mix(in srgb, var(--color-danger) 28%, var(--color-border));
  background: color-mix(in srgb, var(--color-danger) 6%, var(--color-surface));
}

.cdp-run-progress {
  display: grid;
  gap: 5px;
}

.cdp-run-progress strong,
.cdp-run-progress span {
  display: block;
}

.cdp-run-progress strong {
  font-size: 10px;
}

.cdp-run-progress span {
  color: var(--color-text-secondary);
  font-size: 9px;
}

.cdp-run-progress progress {
  width: 100%;
  height: 6px;
  accent-color: var(--color-primary);
}

.cdp-send-button {
  min-height: 38px;
  font-weight: 650;
}

.cdp-send-button.is-danger {
  border-color: var(--color-danger);
  background: var(--color-danger);
}

.cdp-primary:disabled,
.cdp-secondary:disabled,
.cdp-send-button:disabled,
.cdp-device-actions button:disabled,
.cdp-run-controls button:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.is-spin {
  animation: cdp-spin 0.9s linear infinite;
}

@keyframes cdp-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 820px) {
  .cdp-scrim {
    padding: 0;
  }

  .cdp-dialog {
    width: 100%;
    height: 100%;
    min-height: 0;
    border-radius: 0;
  }

  .cdp-layout {
    grid-template-columns: 1fr;
    grid-template-rows: 220px minmax(0, 1fr);
  }

  .cdp-device-side {
    border-right: 0;
    border-bottom: 1px solid var(--color-border);
  }

  .cdp-selected-card {
    display: none;
  }

  .cdp-file-actions,
  .cdp-send-mode,
  .cdp-form-grid {
    grid-template-columns: 1fr;
  }

  .cdp-wide-note,
  .cdp-field-wide,
  .cdp-form-hint {
    grid-column: auto;
  }

  .cdp-slice-row {
    grid-template-columns: 1fr;
  }

  .cdp-threemf-head,
  .cdp-hole-editor > header,
  .cdp-hole-resize {
    align-items: stretch;
    flex-direction: column;
  }

  .cdp-threemf-actions {
    justify-content: flex-start;
  }

  .cdp-hole-row {
    grid-template-columns: 18px 34px minmax(0, 1fr);
  }

  .cdp-hole-row small {
    grid-column: 2 / -1;
    white-space: normal;
  }

  .cdp-hole-resize button {
    width: 100%;
  }
}
</style>
