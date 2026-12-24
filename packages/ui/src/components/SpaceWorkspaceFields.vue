<template>
  <el-form-item label="目录来源">
    <el-radio-group v-model="form.workspaceSource" size="small">
      <el-radio-button value="local">本机目录</el-radio-button>
      <el-radio-button value="remote">服务器目录</el-radio-button>
    </el-radio-group>
  </el-form-item>

  <template v-if="form.workspaceSource === 'remote'">
    <el-form-item label="SSH 连接">
      <el-select
        v-model="form.remoteConnectionId"
        filterable
        placeholder="选择已保存的 SSH 连接"
        style="width: 100%"
      >
        <el-option
          v-for="conn in connections"
          :key="conn.id"
          :label="connectionLabel(conn)"
          :value="conn.id"
        />
      </el-select>
      <div v-if="connections.length === 0" class="remote-space-hint">
        还没有可用的 SSH 连接，请先到「运维 → 连接」保存服务器连接。
      </div>
    </el-form-item>

    <el-form-item label="服务器项目目录">
      <el-input
        v-model="form.remoteRootPath"
        :placeholder="rootPlaceholder"
        clearable
      />
      <div class="remote-space-hint">
        项目代码保留在服务器上，此目录里的文件修改、构建和测试都在远端执行。
      </div>
    </el-form-item>

    <el-form-item label="服务器系统">
      <el-select v-model="form.remotePlatform" style="width: 100%">
        <el-option label="自动检测" value="auto" />
        <el-option label="Linux" value="linux" />
        <el-option label="macOS" value="macos" />
        <el-option label="Windows" value="windows" />
      </el-select>
      <div class="remote-space-hint">
        Linux/macOS 例如 /srv/app；Windows 例如 D:\work\app。保存时会连接服务器验证目录。
      </div>
    </el-form-item>
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue';

interface SpaceWorkspaceForm {
  workspaceSource: 'local' | 'remote';
  remoteConnectionId: string;
  remoteRootPath: string;
  remotePlatform: 'auto' | 'linux' | 'windows' | 'macos';
}

interface ConnectionOption {
  id: string;
  name: string;
  host?: string;
  username?: string;
  port?: number;
}

const props = defineProps<{
  form: SpaceWorkspaceForm;
  connections: ConnectionOption[];
}>();

function connectionLabel(conn: ConnectionOption): string {
  const target = conn.host ? `${conn.username || 'ssh'}@${conn.host}${conn.port && conn.port !== 22 ? `:${conn.port}` : ''}` : '';
  return target ? `${conn.name}（${target}）` : conn.name;
}

const rootPlaceholder = computed(() =>
  props.form.remotePlatform === 'windows' ? '例如 D:\\work\\app' : '例如 /srv/app');
</script>

<style scoped>
.remote-space-hint {
  margin-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;
}
</style>
