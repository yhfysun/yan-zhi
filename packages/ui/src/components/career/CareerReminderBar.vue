<template>
  <section v-if="reminders.length" class="career-reminder-bar" aria-live="polite" aria-label="求职到期提醒">
    <span class="career-reminder-icon"><BellRing :size="18" /></span>
    <div class="career-reminder-copy">
      <strong>{{ reminders.length }} 个求职跟进已到期</strong>
      <p>
        {{ reminders[0].company }} · {{ reminders[0].jobTitle }}：
        {{ reminders[0].note }}
      </p>
    </div>
    <div class="career-reminder-actions">
      <button type="button" @click="emit('view', reminders[0].jobId)">查看岗位</button>
      <button type="button" class="ghost" @click="emit('acknowledge', reminders.map((item) => item.id))">
        全部知道了
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { BellRing } from 'lucide-vue-next';
import type { CareerReminder } from '@yan-zhi/shared';

defineProps<{ reminders: readonly CareerReminder[] }>();
const emit = defineEmits<{
  view: [jobId: string];
  acknowledge: [ids: string[]];
}>();
</script>
