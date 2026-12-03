<template>
  <section class="access-policy" :aria-labelledby="titleId">
    <header class="access-head">
      <span class="access-icon" aria-hidden="true"><el-icon :size="17"><Lock /></el-icon></span>
      <div>
        <h3 :id="titleId">访问控制</h3>
        <p>默认拒绝陌生发送者。只有白名单内的私聊身份或群可以触发任务。</p>
      </div>
      <span class="access-mode">白名单模式</span>
    </header>

    <div class="access-grid">
      <label class="access-field">
        <span>允许的私聊身份</span>
        <el-select
          v-model="policy.allowedUsers"
          multiple
          filterable
          allow-create
          default-first-option
          placeholder="输入 open_id / userid，回车添加"
        />
      </label>
      <label class="access-field">
        <span>允许的群</span>
        <el-select
          v-model="policy.allowedGroups"
          multiple
          filterable
          allow-create
          default-first-option
          placeholder="输入 chat_id / cid，回车添加"
        />
      </label>
      <label class="access-field access-command-field">
        <span>允许的命令</span>
        <el-select
          v-model="policy.allowedCommands"
          multiple
          collapse-tags
          collapse-tags-tooltip
          placeholder="选择可用命令"
        >
          <el-option label="全部命令" value="*" />
          <el-option label="新建会话 /new" value="new" />
          <el-option label="会话切换 /session" value="session" />
          <el-option label="工作区 /workspace" value="workspace" />
          <el-option label="模型列表 /models" value="models" />
          <el-option label="模型切换 /model" value="model" />
          <el-option label="停止任务 /stop" value="stop" />
          <el-option label="追加指令 /steer" value="steer" />
          <el-option label="菜单 /menu" value="menu" />
          <el-option label="帮助 /help" value="help" />
        </el-select>
        <small>命令仍会再次校验资源归属；群聊只展示当前会话信息。</small>
      </label>
      <div class="access-switch-row">
        <div>
          <strong>群聊必须 @ 机器人</strong>
          <span>未 @ 的消息只记录，不触发模型。</span>
        </div>
        <el-switch v-model="policy.groupRequireMention" aria-label="群聊必须 @ 机器人" />
      </div>
    </div>

    <div v-if="attempts.length" class="access-attempts">
      <div class="access-attempts-title">最近被拦截</div>
      <button
        v-for="item in attempts.slice(0, 5)"
        :key="item.id"
        type="button"
        class="access-attempt"
        @click="allowAttempt(item)"
        :aria-label="`允许 ${item.chatId === item.senderId ? item.senderId : item.chatId} 加入白名单`"
      >
        <span>
          <strong>{{ item.chatId === item.senderId ? '私聊' : '群聊' }}</strong>
          <code>{{ item.chatId === item.senderId ? item.senderId : item.chatId }}</code>
        </span>
        <span class="access-attempt-actions">
          <small>{{ reasonLabel(item.reason) }}</small>
          <b>允许</b>
        </span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useId } from 'vue';
import { Lock } from '@element-plus/icons-vue';
import type { ImAccessAttempt, ImAccessPolicyForm } from './execution-profile';

const policy = defineModel<ImAccessPolicyForm>({ required: true });
const titleId = useId();

const props = withDefaults(defineProps<{
  attempts?: ImAccessAttempt[];
}>(), {
  attempts: () => [],
});

function reasonLabel(reason: string): string {
  if (reason === 'mention_required') return '未 @ 机器人';
  if (reason === 'group_not_allowed') return '群未授权';
  if (reason === 'pair_target_mismatch') return '配对目标不符';
  if (reason === 'pair_confirm_required') return '待确认目标群';
  if (reason === 'pair_expired') return '配对码已过期';
  if (reason === 'pair_rate_limited') return '配对尝试过多';
  if (reason.startsWith('pair_')) return '配对未通过';
  if (reason.startsWith('command_denied:')) return '命令未授权';
  return '身份未授权';
}

function allowAttempt(item: ImAccessAttempt): void {
  const isGroup = item.chatId !== item.senderId;
  const target = isGroup ? policy.value.allowedGroups : policy.value.allowedUsers;
  const value = isGroup ? item.chatId : item.senderId;
  if (value && !target.includes(value)) target.push(value);
}
</script>

<style scoped>
.access-policy {
  margin: 0 0 18px 110px;
  padding: 14px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 13%, transparent);
  border-radius: 8px;
  background: var(--skin-panel-bg, var(--glass-bg));
}

.access-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}

.access-icon {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
  color: var(--color-warning);
}

.access-head h3 {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
}

.access-head p {
  margin: 2px 0 0;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 18px;
}

.access-mode {
  margin-left: auto;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--color-warning-soft, #fff5e5);
  color: var(--color-warning, #a65b07);
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}

.access-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.access-field {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.access-field > span {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.access-command-field {
  grid-column: 1 / -1;
}

.access-command-field small {
  color: var(--color-text-secondary);
  font-size: 11px;
  line-height: 16px;
}

.access-switch-row {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
}

.access-switch-row div {
  display: grid;
  gap: 2px;
}

.access-switch-row strong {
  font-size: 12px;
}

.access-switch-row span {
  color: var(--color-text-secondary);
  font-size: 11px;
}

.access-attempts {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 9%, transparent);
  display: grid;
  gap: 6px;
}

.access-attempts-title {
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 650;
}

.access-attempt {
  min-height: 38px;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid color-mix(in srgb, var(--skin-text, var(--color-text)) 10%, transparent);
  border-radius: 6px;
  background: var(--skin-input-bg, var(--color-bg-elevated));
  color: var(--color-text);
  text-align: left;
}

.access-attempt:hover {
  border-color: var(--color-primary);
}

.access-attempt > span {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.access-attempt strong {
  font-size: 11px;
}

.access-attempt code {
  max-width: 330px;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.access-attempt-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.access-attempt small {
  color: var(--color-warning);
  font-size: 10px;
}

.access-attempt-actions b {
  padding: 3px 7px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  color: var(--color-primary);
  font-size: 10px;
  font-weight: 650;
}

@media (max-width: 767px) {
  .access-policy {
    margin-left: 0;
  }

  .access-grid {
    grid-template-columns: 1fr;
  }

  .access-switch-row {
    grid-column: auto;
  }
}
</style>
