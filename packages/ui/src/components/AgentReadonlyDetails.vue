<template>
  <div class="ard-root">
    <div class="ard-hero">
      <div class="ard-avatar">
        <AgentAvatar :id="agent.id" :name="agent.name" :avatar="agent.avatar" :icon-size="26" />
      </div>
      <div class="ard-heading">
        <div class="ard-name">{{ agent.name }}</div>
        <div class="ard-desc">{{ agent.description || '暂无描述' }}</div>
      </div>
    </div>

    <div class="ard-tags">
      <el-tag v-if="agent.isDefault" size="small" type="primary">默认</el-tag>
      <el-tag v-else-if="agent.isBuiltin" size="small" type="warning">内置</el-tag>
      <el-tag v-if="agent.shared" size="small" type="success">共享</el-tag>
      <el-tag size="small" :type="agent.agentKind === 'sub' ? 'warning' : 'success'">
        {{ agent.agentKind === 'sub' ? '子智能体' : '主智能体' }}
      </el-tag>
      <el-tag v-if="agent.category" size="small" type="info">{{ agent.category }}</el-tag>
      <el-tag size="small" type="info">{{ agent.type === 'workflow' ? 'Workflow' : 'Harness' }}</el-tag>
    </div>

    <div class="ard-grid">
      <div class="ard-metric">
        <span>内置工具</span>
        <strong>{{ agent.builtinToolIds?.length || 0 }}</strong>
      </div>
      <div class="ard-metric">
        <span>Skill</span>
        <strong>{{ agent.skillIds?.length || 0 }}</strong>
      </div>
      <div class="ard-metric">
        <span>子智能体</span>
        <strong>{{ agent.subAgentIds?.length || 0 }}</strong>
      </div>
      <div class="ard-metric">
        <span>{{ agent.type === 'workflow' ? '节点' : '知识库' }}</span>
        <strong>{{ agent.type === 'workflow' ? agent.workflow.nodes.length : agent.knowledgeBaseIds?.length || 0 }}</strong>
      </div>
    </div>

    <section v-if="agent.systemPrompt" class="ard-section">
      <div class="ard-section-title">系统提示词</div>
      <pre class="ard-prompt">{{ agent.systemPrompt }}</pre>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { Agent } from '@yan-zhi/shared';
import AgentAvatar from './AgentAvatar.vue';

defineProps<{ agent: Agent }>();
</script>

<style scoped>
.ard-root {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.ard-hero { display: flex; align-items: flex-start; gap: 12px; }
.ard-avatar {
  width: 52px; height: 52px; flex: 0 0 auto;
  display: flex; align-items: center; justify-content: center;
  border-radius: 13px; color: #fff;
  background: linear-gradient(135deg, #8b5cf6, #6366f1);
}
.ard-heading { min-width: 0; }
.ard-name { font-size: 17px; font-weight: 700; color: var(--color-text); }
.ard-desc { margin-top: 4px; font-size: 13px; line-height: 1.55; color: var(--color-text-secondary); }
.ard-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
.ard-grid {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
  margin-top: 14px;
}
.ard-metric {
  display: flex; flex-direction: column; gap: 3px;
  padding: 9px 10px; border: 1px solid var(--color-border-light); border-radius: 8px;
  background: var(--glass-bg);
}
.ard-metric span { font-size: 11px; color: var(--color-text-secondary); white-space: nowrap; }
.ard-metric strong { font-size: 16px; color: var(--color-text); }
.ard-section { margin-top: 16px; }
.ard-section-title { margin-bottom: 7px; font-size: 13px; font-weight: 600; color: var(--color-text); }
.ard-prompt {
  margin: 0; padding: 12px; max-height: 280px; overflow: auto;
  border: 1px solid var(--color-border-light); border-radius: 8px;
  background: var(--color-bg-secondary); color: var(--color-text-secondary);
  font-family: inherit; font-size: 12px; line-height: 1.65; white-space: pre-wrap; word-break: break-word;
}
@media (max-width: 767px) {
  .ard-root { padding: 12px; }
  .ard-avatar { width: 44px; height: 44px; }
  .ard-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ard-prompt { max-height: 220px; }
}
</style>
