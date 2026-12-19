<template>
  <div class="skills-host" :class="{ 'is-local': route.params.id === 'local', 'is-hub': String(route.params.id || '').startsWith('hub-') }">
    <!-- 无 id → 商城首页；有 id → 子页面 -->
    <MarketplaceCards v-if="!route.params.id" />
    <LocalSkillMarket v-else-if="route.params.id === 'local'" />
    <HubSkillMarket v-else-if="String(route.params.id || '').startsWith('hub-')" :channel-id="String(route.params.id).replace(/^hub-/, '')" />
    <RemoteSkillMarket v-else-if="isRemoteId(route.params.id)" :source-id="parseRemoteId(route.params.id as string)" />
    <div v-else class="invalid-page">
      <el-empty description="找不到该商城"><el-button @click="$router.push('/skills')">返回商城首页</el-button></el-empty>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import MarketplaceCards from './skill-market/MarketplaceCards.vue';
import LocalSkillMarket from './skill-market/LocalSkillMarket.vue';
import HubSkillMarket from './skill-market/HubSkillMarket.vue';
import RemoteSkillMarket from './skill-market/RemoteSkillMarket.vue';

const route = useRoute();

function isRemoteId(id: string | string[]): boolean {
  const v = Array.isArray(id) ? id[0] : id;
  return typeof v === 'string' && v.startsWith('remote-');
}

function parseRemoteId(id: string): string {
  return id.replace('remote-', '');
}
</script>

<style scoped>
/* 本地商城内部由 PageFrame 自管滚动与留白；其余子页沿用整页滚动（等价原 .page） */
.skills-host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.skills-host:not(.is-local):not(.is-hub) { overflow-y: auto; padding: 28px 36px; }
.skills-host.is-local > *, .skills-host.is-hub > * { flex: 1; min-height: 0; }
.invalid-page { padding: 80px 0; text-align: center; }
@media (max-width: 767px) {
  .skills-host:not(.is-local):not(.is-hub) { padding: 16px; }
}
</style>
