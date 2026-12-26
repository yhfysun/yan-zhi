<template>
  <div class="uid-page">
    <aside class="uid-projects" aria-label="UI 设计项目">
      <header class="uid-projects-head">
        <div>
          <strong>UI 设计项目</strong>
          <span>{{ projects.length }}</span>
        </div>
        <button type="button" class="uid-icon-btn" title="新建项目" @click="startNewProject">
          <Plus :size="15" />
        </button>
      </header>
      <div class="uid-project-list">
        <p v-if="loading" class="uid-empty">正在读取项目…</p>
        <button
          v-for="item in projects"
          :key="item.id"
          type="button"
          class="uid-project-row"
          :class="{ active: item.id === activeId }"
          @click="selectProject(item)"
        >
          <span class="uid-project-name">{{ item.name }}</span>
          <small>{{ item.inspirations.length }} 灵感 · {{ item.components.length }} 组件 · {{ item.proposals.length }} 方案</small>
        </button>
        <div v-if="!projects.length && !draftMode" class="uid-project-empty">
          <span>还没有 UI 设计项目</span>
          <button type="button" @click="startNewProject">新建一个</button>
        </div>
      </div>
      <p class="uid-projects-note">与住宅/室内智造设计分开管理；代码修改交给开发工作台。</p>
    </aside>

    <main class="uid-main">
      <template v-if="activeProject || draftMode">
        <div v-if="narrow" class="uid-mobile-projectbar">
          <el-select
            :model-value="draftMode ? '' : activeId"
            placeholder="选择 UI 设计项目"
            @change="onMobileProjectChange"
          >
            <el-option
              v-for="item in projects"
              :key="item.id"
              :label="item.name"
              :value="item.id"
            />
          </el-select>
          <button type="button" class="uid-icon-btn" title="新建项目" @click="startNewProject">
            <Plus :size="16" />
          </button>
        </div>
        <header class="uid-topbar">
          <div class="uid-title">
            <span class="uid-kicker">{{ draftMode ? '新项目' : 'UI 设计' }}</span>
            <div class="uid-title-line">
              <h1>{{ form.name || '未命名 UI 设计项目' }}</h1>
              <el-tag
                v-if="!draftMode"
                size="small"
                :type="projectStatusTag(form.status)"
                effect="plain"
              >{{ projectStatusLabel(form.status) }}</el-tag>
            </div>
          </div>
          <div class="uid-top-actions">
            <button v-if="!draftMode" type="button" class="uid-icon-btn" title="删除当前项目" @click="removeActiveProject">
              <Trash2 :size="14" />
            </button>
            <button v-if="activeProject?.workspaceDir && !narrow" type="button" class="uid-btn" @click="openCode">
              <Code2 :size="14" /><span class="uid-btn-long">打开代码工作台</span><span class="uid-btn-short">代码</span>
            </button>
            <button type="button" class="uid-btn primary" :disabled="saving" @click="saveProject">
              <Save :size="14" /><span class="uid-btn-long">{{ saving ? '保存中' : '保存项目' }}</span><span class="uid-btn-short">{{ saving ? '保存中' : '保存' }}</span>
            </button>
          </div>
        </header>

        <div v-if="error" class="uid-error">{{ error }}</div>

        <section v-if="!narrow || mobileTab === 'settings'" class="uid-section uid-brief-section">
          <div class="uid-section-head">
            <div>
              <h2>项目概览</h2>
              <p>产品目标、用户和约束先固定；令牌和组件供后续设计与实现复用。</p>
            </div>
            <button v-if="!narrow" type="button" class="uid-mini-btn" @click="showProjectSettings = !showProjectSettings">
              {{ showProjectSettings ? '收起编辑' : '编辑说明与令牌' }}
            </button>
          </div>

          <div v-if="!narrow && !showProjectSettings" class="uid-brief-summary">
            <div class="uid-brief-summary-main">
              <span>产品说明</span>
              <strong>{{ form.productBrief || '还没有填写产品说明' }}</strong>
              <small>{{ form.audience || '未填写目标用户' }}</small>
            </div>
            <div class="uid-brief-facts">
              <span><b>{{ lines(form.constraintsText).length }}</b> 条约束</span>
              <span><b>{{ lines(form.colorsText).length }}</b> 个颜色令牌</span>
              <span><b>{{ lines(form.typographyText).length }}</b> 层字体</span>
              <span><b>{{ lines(form.spacingText).length + lines(form.effectsText).length }}</b> 条间距/效果</span>
            </div>
          </div>

          <div v-if="narrow || showProjectSettings" class="uid-form-grid">
            <label>
              <span>项目名称</span>
              <el-input v-model="form.name" placeholder="例如：数据分析 SaaS 控制台改版" />
            </label>
            <label>
              <span>代码工作目录</span>
              <div class="uid-path-input">
                <el-input v-model="form.workspaceDir" placeholder="选择项目目录" />
                <button type="button" class="uid-icon-btn" title="选择目录" @click="showDir = true">
                  <FolderOpen :size="14" />
                </button>
              </div>
            </label>
            <label>
              <span>项目状态</span>
              <el-select v-model="form.status">
                <el-option label="草稿" value="draft" />
                <el-option label="验收中" value="in_review" />
                <el-option label="已通过" value="approved" />
                <el-option label="已归档" value="archived" />
              </el-select>
            </label>
            <label class="span-2">
              <span>产品说明</span>
              <el-input v-model="form.productBrief" type="textarea" :rows="3" placeholder="这个产品是什么、主任务是什么、本轮设计要解决什么问题" />
            </label>
            <label>
              <span>目标用户</span>
              <el-input v-model="form.audience" type="textarea" :rows="3" placeholder="谁在什么场景使用、经验和设备环境如何" />
            </label>
            <label>
              <span>约束（每行一条）</span>
              <el-input v-model="form.constraintsText" type="textarea" :rows="3" placeholder="必须沿用现有组件库&#10;不新增 UI 依赖&#10;桌面与 390px 窄屏都要可用" />
            </label>
          </div>

          <div v-if="narrow || showProjectSettings" class="uid-token-grid">
            <label>
              <span>颜色令牌</span>
              <el-input v-model="form.colorsText" type="textarea" :rows="3" placeholder="surface: #ffffff&#10;text: #18212f&#10;accent: #1f6b57" />
            </label>
            <label>
              <span>字体层级</span>
              <el-input v-model="form.typographyText" type="textarea" :rows="3" placeholder="正文 13px/20px&#10;标题 18px/24px 650" />
            </label>
            <label>
              <span>间距与圆角</span>
              <el-input v-model="form.spacingText" type="textarea" :rows="3" placeholder="间距 4/8/12/16/24&#10;圆角 4/6/8" />
            </label>
            <label>
              <span>阴影与动效</span>
              <el-input v-model="form.effectsText" type="textarea" :rows="3" placeholder="阴影：仅弹层使用&#10;动效：120–180ms ease-out" />
            </label>
          </div>
        </section>

        <div v-if="activeProject" class="uid-columns">
          <section v-if="!narrow || mobileTab === 'inspirations'" class="uid-section uid-column">
            <div class="uid-section-head">
              <div>
                <h2>灵感库</h2>
                <p>保存截图、参考图、配色、排版和关键词，来源与许可必须可查。</p>
              </div>
              <div class="uid-head-side">
                <button v-if="narrow" type="button" class="uid-mini-btn" @click="showInspirationForm = !showInspirationForm">
                  {{ showInspirationForm ? '收起' : '添加' }}
                </button>
                <span>{{ activeProject.inspirations.length }}</span>
              </div>
            </div>
            <div v-show="!narrow || showInspirationForm" class="uid-add-box">
              <div class="uid-inline-two">
                <el-input v-model="inspirationForm.name" placeholder="素材名称" />
                <el-input v-model="inspirationForm.license" placeholder="许可/授权" />
              </div>
              <div class="uid-inline-two">
                <el-input v-model="inspirationForm.filePath" placeholder="本地路径" />
                <el-input v-model="inspirationForm.sourceUrl" placeholder="来源链接" />
              </div>
              <el-input v-model="inspirationForm.tags" placeholder="关键词，逗号分隔" />
              <div class="uid-inline-two">
                <el-input v-model="inspirationForm.palette" placeholder="可借鉴配色，逗号分隔" />
                <el-input v-model="inspirationForm.typography" placeholder="排版/字体要点，逗号分隔" />
              </div>
              <el-input v-model="inspirationForm.layoutNotes" type="textarea" :rows="2" placeholder="可借鉴点：层级、留白、密度、结构；不要写“照这个做”" />
              <button type="button" class="uid-btn" :disabled="inspirationSaving" @click="addInspiration">
                <Plus :size="13" />登记素材
              </button>
            </div>
            <div v-if="activeProject.inspirations.length" class="uid-list">
              <div v-for="item in activeProject.inspirations" :key="item.id" class="uid-list-row">
                <span class="uid-list-main">
                  <strong>{{ item.name }}</strong>
                  <small>{{ item.license || '未登记许可' }} · {{ item.layoutNotes || item.filePath || item.sourceUrl }}</small>
                  <span v-if="item.tags.length" class="uid-tags">
                    <em v-for="tag in item.tags" :key="tag">{{ tag }}</em>
                  </span>
                </span>
                <button type="button" class="uid-delete" title="删除素材" @click="removeInspiration(item.id)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
            <p v-else class="uid-empty">还没有参考素材。</p>
          </section>

          <section v-if="!narrow || mobileTab === 'proposals'" class="uid-section uid-column">
            <div class="uid-section-head">
              <div>
                <h2>设计方案</h2>
                <p>每版方案记录用了哪些素材和令牌；选择一版后再交给前端实现。</p>
              </div>
              <div class="uid-head-side">
                <button v-if="narrow" type="button" class="uid-mini-btn" @click="showProposalForm = !showProposalForm">
                  {{ showProposalForm ? '收起' : '添加' }}
                </button>
                <span>{{ activeProject.proposals.length }}</span>
              </div>
            </div>
            <div v-show="!narrow || showProposalForm" class="uid-add-box">
              <el-input v-model="proposalForm.title" placeholder="方案标题" />
              <el-input v-model="proposalForm.summary" type="textarea" :rows="2" placeholder="方向、布局、信息层级和取舍" />
              <div class="uid-inline-two">
                <el-input v-model="proposalForm.previewUrl" placeholder="在线预览 URL（可空）" />
                <el-input v-model="proposalForm.previewPath" placeholder="本地预览文件（可空）" />
              </div>
              <el-select v-model="proposalForm.inspirationIds" multiple collapse-tags placeholder="关联灵感素材">
                <el-option
                  v-for="item in activeProject.inspirations"
                  :key="item.id"
                  :label="item.name"
                  :value="item.id"
                />
              </el-select>
              <el-select v-model="proposalForm.componentIds" multiple collapse-tags placeholder="关联组件清单">
                <el-option
                  v-for="item in activeProject.components"
                  :key="item.id"
                  :label="item.name"
                  :value="item.id"
                />
              </el-select>
              <button type="button" class="uid-btn" :disabled="proposalSaving" @click="addProposal">
                <Plus :size="13" />登记方案
              </button>
            </div>
            <div v-if="activeProject.proposals.length" class="uid-list">
              <div
                v-for="item in activeProject.proposals"
                :key="item.id"
                class="uid-list-row"
                :class="{ selected: item.status === 'selected' }"
              >
                <span class="uid-list-main">
                  <strong>{{ item.title }} <em v-if="item.status === 'selected'" class="uid-selected">当前</em></strong>
                  <small>
                    {{ item.summary || '未填写方案说明' }}
                    · 关联 {{ item.componentIds?.length || 0 }} 个组件
                  </small>
                </span>
                <div class="uid-row-actions">
                  <button v-if="item.status !== 'selected'" type="button" class="uid-mini-btn" @click="selectProposal(item.id)">选择</button>
                  <button type="button" class="uid-delete" title="删除方案" @click="removeProposal(item.id)">
                    <Trash2 :size="13" />
                  </button>
                </div>
              </div>
            </div>
            <p v-else class="uid-empty">还没有设计方案。</p>
          </section>

          <section v-if="!narrow || mobileTab === 'components'" class="uid-section uid-column">
            <div class="uid-section-head">
              <div>
                <h2>组件清单</h2>
                <p>把按钮、卡片、导航、弹窗映射到源码路径、变体和交互态。</p>
              </div>
              <div class="uid-head-side">
                <button v-if="narrow" type="button" class="uid-mini-btn" @click="showComponentForm = !showComponentForm">
                  {{ showComponentForm ? '收起' : '添加' }}
                </button>
                <span>{{ activeProject.components.length }}</span>
              </div>
            </div>
            <div v-show="!narrow || showComponentForm" class="uid-add-box">
              <el-input v-model="componentForm.name" placeholder="组件名，例如 Button" />
              <el-input v-model="componentForm.sourcePath" placeholder="源码路径，例如 packages/ui/src/components/Button.vue" />
              <div class="uid-inline-two">
                <el-input v-model="componentForm.variants" placeholder="变体，逗号分隔" />
                <el-input v-model="componentForm.states" placeholder="状态，逗号分隔" />
              </div>
              <el-input v-model="componentForm.screenshotPath" placeholder="截图路径（可空）" />
              <el-input v-model="componentForm.notes" type="textarea" :rows="2" placeholder="复用说明 / props / 已知差异" />
              <button type="button" class="uid-btn" :disabled="componentSaving" @click="addComponent">
                <Plus :size="13" />登记组件
              </button>
            </div>
            <div v-if="activeProject.components.length" class="uid-list">
              <div v-for="item in activeProject.components" :key="item.id" class="uid-list-row">
                <span class="uid-list-main">
                  <strong>{{ item.name }}</strong>
                  <small>
                    {{ item.sourcePath || '未绑定源码路径' }}
                    · {{ item.states.join(' / ') || '未登记状态' }}
                    <template v-if="item.codeFingerprint"> · 指纹 {{ shortFingerprint(item.codeFingerprint) }}</template>
                  </small>
                </span>
                <button type="button" class="uid-delete" title="删除组件" @click="removeComponent(item.id)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
            <p v-else class="uid-empty">还没有组件清单。</p>
          </section>
        </div>

        <section v-if="activeProject && (!narrow || mobileTab === 'preview')" class="uid-section uid-preview-section">
          <div class="uid-section-head">
            <div>
              <h2>预览、验收与代码交接</h2>
              <p>前端壳负责截图，后端负责源码/截图/令牌审计；本地工程再交给开发工作台实现和验证。</p>
            </div>
            <button v-if="activeProject.workspaceDir && !narrow" type="button" class="uid-btn" @click="openCode">
              <Code2 :size="14" /><span class="uid-btn-long">进入代码工作台</span><span class="uid-btn-short">代码</span>
            </button>
          </div>
          <div v-if="selectedProposal" class="uid-preview-grid">
            <div class="uid-preview-copy">
              <strong>{{ selectedProposal.title }}</strong>
              <p>{{ selectedProposal.summary || '未填写方案说明' }}</p>
              <dl>
                <div><dt>工作目录</dt><dd>{{ activeProject.workspaceDir || '未绑定' }}</dd></div>
                <div><dt>预览文件</dt><dd>{{ selectedProposal.previewPath || '未提供' }}</dd></div>
                <div><dt>关联素材</dt><dd>{{ selectedProposal.inspirationIds.length }} 项</dd></div>
                <div><dt>关联组件</dt><dd>{{ selectedProposal.componentIds?.length || 0 }} 项</dd></div>
                <div><dt>颜色令牌</dt><dd>{{ selectedProposal.tokenSet.colors.length }} 项</dd></div>
              </dl>
            </div>
            <div class="uid-preview-frame">
              <iframe
                v-if="embeddablePreview(selectedProposal.previewUrl)"
                :src="selectedProposal.previewUrl"
                title="UI 设计方案预览"
                sandbox="allow-scripts allow-same-origin allow-forms"
              />
              <div v-else class="uid-preview-empty">
                <strong>未提供可嵌入预览地址</strong>
                <span>登记方案时填写 http(s) 或站内预览 URL；本地源码请进入代码工作台验证。</span>
              </div>
            </div>
          </div>
          <div v-else class="uid-preview-empty standalone">
            <strong>先选择一版设计方案</strong>
            <span>选择后这里会显示预览和代码交接信息。</span>
          </div>

          <div class="uid-qa-panel">
            <div class="uid-qa-head">
              <div>
                <h3>视口验收与设计审计</h3>
                <p>桌面与移动端都必须有通过记录；截图过期、源码漂移和散落 HEX 会进入审计结果。</p>
              </div>
              <div class="uid-qa-actions">
                <button
                  v-if="narrow"
                  type="button"
                  class="uid-mini-btn"
                  @click="showViewportForm = !showViewportForm"
                >{{ showViewportForm ? '收起验收' : '登记验收' }}</button>
                <button
                  type="button"
                  class="uid-btn"
                  :disabled="viewportCapturing || !selectedProposal?.previewUrl"
                  :title="canShellCapture
                    ? '用已打开的预览标签页在前端壳内截图'
                    : '仅桌面前端壳支持自动截图'"
                  @click="captureShellViewport"
                >
                  <Camera :size="13" />
                  <span class="uid-btn-long">{{ viewportCapturing ? '截图中' : '前端壳截图' }}</span>
                  <span class="uid-btn-short">{{ viewportCapturing ? '截图中' : '前端壳截图' }}</span>
                </button>
                <button
                  type="button"
                  class="uid-btn primary"
                  :disabled="auditing"
                  @click="runProjectAudit"
                >
                  <ShieldCheck :size="13" />
                  <span class="uid-btn-long">{{ auditing ? '审计中' : '运行后端审计' }}</span>
                  <span class="uid-btn-short">{{ auditing ? '审计中' : '后端审计' }}</span>
                </button>
              </div>
            </div>

            <div v-show="!narrow || showViewportForm" class="uid-viewport-form">
              <label>
                <span>视口</span>
                <el-select v-model="viewportForm.viewport" @change="applyViewportPreset">
                  <el-option label="桌面" value="desktop" />
                  <el-option label="平板" value="tablet" />
                  <el-option label="移动端" value="mobile" />
                  <el-option label="自定义" value="custom" />
                </el-select>
              </label>
              <label>
                <span>宽度</span>
                <el-input-number v-model="viewportForm.width" :min="1" :max="10000" controls-position="right" />
              </label>
              <label>
                <span>高度</span>
                <el-input-number v-model="viewportForm.height" :min="1" :max="10000" controls-position="right" />
              </label>
              <label>
                <span>结果</span>
                <el-select v-model="viewportForm.status">
                  <el-option label="通过" value="passed" />
                  <el-option label="提醒" value="warning" />
                  <el-option label="失败" value="failed" />
                </el-select>
              </label>
              <label class="span-2">
                <span>截图路径（项目工作目录内）</span>
                <el-input v-model="viewportForm.screenshotPath" placeholder="例如 .yan-zhi/ui-design/screenshots/desktop.png" />
              </label>
              <label class="span-2">
                <span>问题（每行一条）</span>
                <el-input v-model="viewportForm.issuesText" type="textarea" :rows="2" placeholder="例如：390px 下操作栏横向溢出" />
              </label>
              <label class="span-2">
                <span>备注</span>
                <el-input v-model="viewportForm.notes" placeholder="测试页面、状态或人工判断" />
              </label>
              <button type="button" class="uid-btn" :disabled="viewportSaving" @click="addViewportCheck">
                <Plus :size="13" />登记视口验收
              </button>
            </div>

            <div v-if="viewportChecks.length" class="uid-check-list">
              <div v-for="check in viewportChecks" :key="check.id" class="uid-check-row">
                <el-tag size="small" :type="viewportTag(check.status)" effect="plain">
                  {{ viewportStatusLabel(check.status) }}
                </el-tag>
                <span class="uid-check-main">
                  <strong>{{ viewportLabel(check.viewport) }} · {{ check.width }}×{{ check.height }}</strong>
                  <small>{{ check.issues.join('；') || check.notes || check.screenshotPath || '无问题记录' }}</small>
                </span>
                <span class="uid-check-meta">{{ check.screenshotPath ? '有截图' : '无截图' }}</span>
                <button type="button" class="uid-delete" title="删除验收记录" @click="removeViewportCheck(check.id)">
                  <Trash2 :size="13" />
                </button>
              </div>
            </div>
            <p v-else class="uid-empty compact">还没有视口验收记录。至少登记桌面和移动端各一条。</p>

            <div v-if="latestAudit" class="uid-audit-card" :class="`is-${latestAudit.status}`">
              <header>
                <div>
                  <strong>最近设计审计 · {{ auditStatusLabel(latestAudit.status) }}</strong>
                  <small>{{ formatAuditTime(latestAudit.createdAt) }} · 后端只读检查</small>
                </div>
                <span>{{ latestAudit.result.componentCount }} 个组件</span>
              </header>
              <div class="uid-audit-metrics">
                <span><b>{{ latestAudit.result.reachableComponents }}/{{ latestAudit.result.componentCount }}</b> 源码可达</span>
                <span><b>{{ latestAudit.result.viewportChecks }}</b> 条验收</span>
                <span><b>{{ latestAudit.result.passedViewports.length }}</b> 个通过视口</span>
                <span><b>{{ latestAudit.result.staleScreenshots }}</b> 张过期截图</span>
              </div>
              <div v-if="latestAudit.result.findings.length" class="uid-audit-findings">
                <div
                  v-for="finding in latestAudit.result.findings"
                  :key="`${finding.code}-${finding.path || ''}-${finding.line || ''}`"
                  class="uid-audit-finding"
                  :class="`is-${finding.severity}`"
                >
                  <el-tag size="small" :type="findingTag(finding.severity)" effect="plain">
                    {{ findingSeverityLabel(finding.severity) }}
                  </el-tag>
                  <span>
                    {{ finding.message }}
                    <small v-if="finding.path">{{ finding.path }}{{ finding.line ? `:${finding.line}` : '' }}</small>
                  </span>
                </div>
              </div>
              <p v-else class="uid-audit-clean">组件源码、截图新鲜度和桌面/移动验收均通过。</p>
            </div>
          </div>
        </section>

        <nav v-if="narrow" class="uid-mobile-nav" aria-label="UI 设计工作区">
          <button
            v-for="item in mobileNavItems"
            :key="item.key"
            type="button"
            :class="{ active: mobileTab === item.key }"
            :aria-current="mobileTab === item.key ? 'page' : undefined"
            @click="mobileTab = item.key"
          >
            <span>{{ item.label }}</span>
            <small v-if="item.count">{{ item.count }}</small>
          </button>
        </nav>
      </template>

      <div v-else class="uid-welcome">
        <div class="uid-welcome-mark"><LayoutTemplate :size="26" /></div>
        <h1>UI 设计工作台</h1>
        <p>在一个项目里整理灵感与许可、设计令牌、组件清单和 AI 方案，再把选中的方案交给代码工作台实现。</p>
        <button type="button" class="uid-btn primary" @click="startNewProject">
          <Plus :size="14" />新建 UI 设计项目
        </button>
      </div>
    </main>

    <WorkspaceDirDialog
      v-model="showDir"
      :current-path="form.workspaceDir"
      @selected="onWorkspaceSelected"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Camera, Code2, FolderOpen, LayoutTemplate, Plus, Save, ShieldCheck, Trash2 } from 'lucide-vue-next';
import { getPlatformAdapter } from '@yan-zhi/core';
import WorkspaceDirDialog from '../../components/WorkspaceDirDialog.vue';
import { useCodeStore } from '../../stores/code';
import {
  addUiDesignComponent,
  addUiDesignInspiration,
  addUiDesignProposal,
  addUiDesignViewportCheck,
  auditUiDesignProject,
  deleteUiDesignComponent,
  deleteUiDesignInspiration,
  deleteUiDesignProject,
  deleteUiDesignProposal,
  deleteUiDesignViewportCheck,
  listUiDesignProjects,
  saveUiDesignProject,
  selectUiDesignProposal,
  type UiDesignAuditFinding,
  type UiDesignAuditRun,
  type UiDesignProject,
  type UiDesignViewport,
} from './useUiDesignApi';

const router = useRouter();
const codeStore = useCodeStore();

type MobileTab = 'proposals' | 'inspirations' | 'components' | 'settings' | 'preview';

const projects = ref<UiDesignProject[]>([]);
const activeId = ref('');
const draftMode = ref(false);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const showDir = ref(false);
const inspirationSaving = ref(false);
const componentSaving = ref(false);
const proposalSaving = ref(false);
const viewportSaving = ref(false);
const viewportCapturing = ref(false);
const auditing = ref(false);
const narrow = ref(typeof window !== 'undefined' ? window.innerWidth < 820 : false);
const mobileTab = ref<MobileTab>('proposals');
const showInspirationForm = ref(!narrow.value);
const showComponentForm = ref(!narrow.value);
const showProposalForm = ref(!narrow.value);
const showViewportForm = ref(!narrow.value);
const showProjectSettings = ref(false);

const form = reactive({
  name: '',
  status: 'draft' as UiDesignProject['status'],
  workspaceDir: '',
  productBrief: '',
  audience: '',
  constraintsText: '',
  colorsText: '',
  typographyText: '',
  spacingText: '',
  effectsText: '',
});

const inspirationForm = reactive({
  name: '', filePath: '', sourceUrl: '', license: '', tags: '', palette: '', typography: '', layoutNotes: '',
});
const componentForm = reactive({
  name: '', sourcePath: '', variants: '', states: '', screenshotPath: '', notes: '',
});
const proposalForm = reactive({
  title: '', summary: '', previewUrl: '', previewPath: '',
  inspirationIds: [] as string[],
  componentIds: [] as string[],
});
const viewportForm = reactive({
  viewport: 'desktop' as UiDesignViewport,
  width: 1440,
  height: 900,
  screenshotPath: '',
  status: 'passed' as 'passed' | 'warning' | 'failed',
  issuesText: '',
  notes: '',
});

const activeProject = computed(() => projects.value.find((item) => item.id === activeId.value) || null);
const selectedProposal = computed(() =>
  activeProject.value?.proposals.find((item) => item.status === 'selected') || null,
);
const viewportChecks = computed(() =>
  (activeProject.value?.viewportChecks || []).filter((item) =>
    !selectedProposal.value || !item.proposalId || item.proposalId === selectedProposal.value.id
  ),
);
const latestAudit = computed<UiDesignAuditRun | undefined>(() => activeProject.value?.latestAudit);
const canShellCapture = computed(() =>
  typeof window !== 'undefined'
  && !!(window as any).electronAPI?.browserView?.action,
);
const mobileNavItems = computed<Array<{ key: MobileTab; label: string; count?: number }>>(() => [
  { key: 'proposals', label: '方案', count: activeProject.value?.proposals.length },
  { key: 'inspirations', label: '灵感', count: activeProject.value?.inspirations.length },
  { key: 'components', label: '组件', count: activeProject.value?.components.length },
  { key: 'settings', label: '设置' },
  { key: 'preview', label: '预览' },
]);

function lines(value: string): string[] {
  return String(value || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function splitList(value: string): string[] {
  return String(value || '').split(/[,，]/).map((item) => item.trim()).filter(Boolean);
}

function fillProject(project: UiDesignProject | null): void {
  form.name = project?.name || '';
  form.status = project?.status || 'draft';
  form.workspaceDir = project?.workspaceDir || '';
  form.productBrief = project?.productBrief || '';
  form.audience = project?.audience || '';
  form.constraintsText = (project?.constraints || []).join('\n');
  form.colorsText = (project?.tokenSet.colors || []).join('\n');
  form.typographyText = (project?.tokenSet.typography || []).join('\n');
  form.spacingText = [...(project?.tokenSet.spacing || []), ...(project?.tokenSet.radii || [])].join('\n');
  form.effectsText = [...(project?.tokenSet.shadows || []), ...(project?.tokenSet.motion || [])].join('\n');
}

function normalizeProject(project: UiDesignProject): UiDesignProject {
  return {
    ...project,
    status: project.status || 'draft',
    viewportChecks: project.viewportChecks || [],
    proposals: (project.proposals || []).map((item) => ({
      ...item,
      componentIds: item.componentIds || [],
    })),
  };
}

function replaceProject(next: UiDesignProject): void {
  next = normalizeProject(next);
  const index = projects.value.findIndex((item) => item.id === next.id);
  if (index >= 0) projects.value.splice(index, 1, next);
  else projects.value.unshift(next);
  activeId.value = next.id;
  draftMode.value = false;
}

async function loadProjects(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    projects.value = (await listUiDesignProjects()).map(normalizeProject);
    if (projects.value.length && !activeId.value) selectProject(projects.value[0]);
  } catch (e: any) {
    error.value = e?.message || 'UI 设计项目加载失败';
  } finally {
    loading.value = false;
  }
}

function selectProject(project: UiDesignProject): void {
  draftMode.value = false;
  activeId.value = project.id;
  showProjectSettings.value = false;
  if (narrow.value) mobileTab.value = 'proposals';
  fillProject(project);
}

function startNewProject(): void {
  draftMode.value = true;
  activeId.value = '';
  showProjectSettings.value = true;
  if (narrow.value) mobileTab.value = 'settings';
  showInspirationForm.value = false;
  showComponentForm.value = false;
  showProposalForm.value = false;
  fillProject(null);
}

function onMobileProjectChange(value: unknown): void {
  const project = projects.value.find((item) => item.id === String(value || ''));
  if (project) selectProject(project);
}

async function saveProject(): Promise<void> {
  if (!form.name.trim()) {
    ElMessage.warning('项目名称必填');
    return;
  }
  saving.value = true;
  try {
    const spacingLines = lines(form.spacingText);
    const effectLines = lines(form.effectsText);
    const next = await saveUiDesignProject({
      name: form.name.trim(),
      status: form.status,
      workspaceDir: form.workspaceDir,
      productBrief: form.productBrief,
      audience: form.audience,
      constraints: lines(form.constraintsText),
      tokenSet: {
        colors: lines(form.colorsText),
        typography: lines(form.typographyText),
        spacing: spacingLines,
        radii: [],
        shadows: effectLines,
        motion: [],
      },
    }, draftMode.value ? undefined : activeId.value);
    replaceProject(next);
    fillProject(normalizeProject(next));
    showProjectSettings.value = false;
    ElMessage.success('UI 设计项目已保存');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function removeActiveProject(): Promise<void> {
  if (!activeProject.value) return;
  try {
    await ElMessageBox.confirm(`删除「${activeProject.value.name}」？不会删除工作目录和源码。`, '删除 UI 设计项目', { type: 'warning' });
  } catch {
    return;
  }
  try {
    await deleteUiDesignProject(activeProject.value.id);
    projects.value = projects.value.filter((item) => item.id !== activeProject.value?.id);
    activeId.value = projects.value[0]?.id || '';
    if (projects.value[0]) selectProject(projects.value[0]);
    else startNewProject();
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addInspiration(): Promise<void> {
  if (!activeProject.value || inspirationSaving.value) return;
  if (!inspirationForm.name.trim() || (!inspirationForm.filePath.trim() && !inspirationForm.sourceUrl.trim())) {
    ElMessage.warning('请填写素材名称，并至少提供本地路径或来源链接');
    return;
  }
  inspirationSaving.value = true;
  try {
    const next = await addUiDesignInspiration(activeProject.value.id, {
      name: inspirationForm.name.trim(),
      filePath: inspirationForm.filePath.trim(),
      sourceUrl: inspirationForm.sourceUrl.trim(),
      license: inspirationForm.license.trim(),
      tags: splitList(inspirationForm.tags),
      palette: splitList(inspirationForm.palette),
      typography: splitList(inspirationForm.typography),
      layoutNotes: inspirationForm.layoutNotes.trim(),
    });
    replaceProject(next);
    Object.assign(inspirationForm, { name: '', filePath: '', sourceUrl: '', license: '', tags: '', palette: '', typography: '', layoutNotes: '' });
  } catch (e: any) {
    ElMessage.error(e?.message || '素材登记失败');
  } finally {
    inspirationSaving.value = false;
  }
}

async function removeInspiration(itemId: string): Promise<void> {
  if (!activeProject.value) return;
  try {
    replaceProject(await deleteUiDesignInspiration(activeProject.value.id, itemId));
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addComponent(): Promise<void> {
  if (!activeProject.value || componentSaving.value) return;
  if (!componentForm.name.trim()) {
    ElMessage.warning('组件名称必填');
    return;
  }
  componentSaving.value = true;
  try {
    const next = await addUiDesignComponent(activeProject.value.id, {
      name: componentForm.name.trim(),
      sourcePath: componentForm.sourcePath.trim(),
      variants: splitList(componentForm.variants),
      states: splitList(componentForm.states),
      screenshotPath: componentForm.screenshotPath.trim(),
      notes: componentForm.notes.trim(),
    });
    replaceProject(next);
    Object.assign(componentForm, { name: '', sourcePath: '', variants: '', states: '', screenshotPath: '', notes: '' });
  } catch (e: any) {
    ElMessage.error(e?.message || '组件登记失败');
  } finally {
    componentSaving.value = false;
  }
}

async function removeComponent(componentId: string): Promise<void> {
  if (!activeProject.value) return;
  try {
    replaceProject(await deleteUiDesignComponent(activeProject.value.id, componentId));
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addProposal(): Promise<void> {
  if (!activeProject.value || proposalSaving.value) return;
  if (!proposalForm.title.trim()) {
    ElMessage.warning('方案标题必填');
    return;
  }
  proposalSaving.value = true;
  try {
    const next = await addUiDesignProposal(activeProject.value.id, {
      title: proposalForm.title.trim(),
      summary: proposalForm.summary.trim(),
      previewUrl: proposalForm.previewUrl.trim(),
      previewPath: proposalForm.previewPath.trim(),
      inspirationIds: proposalForm.inspirationIds,
      componentIds: proposalForm.componentIds,
    });
    replaceProject(next);
    Object.assign(proposalForm, {
      title: '', summary: '', previewUrl: '', previewPath: '',
      inspirationIds: [], componentIds: [],
    });
  } catch (e: any) {
    ElMessage.error(e?.message || '方案登记失败');
  } finally {
    proposalSaving.value = false;
  }
}

async function selectProposal(proposalId: string): Promise<void> {
  if (!activeProject.value) return;
  try {
    replaceProject(await selectUiDesignProposal(activeProject.value.id, proposalId));
  } catch (e: any) {
    ElMessage.error(e?.message || '选择方案失败');
  }
}

async function removeProposal(proposalId: string): Promise<void> {
  if (!activeProject.value) return;
  try {
    replaceProject(await deleteUiDesignProposal(activeProject.value.id, proposalId));
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

function applyViewportPreset(): void {
  const preset = {
    desktop: { width: 1440, height: 900 },
    tablet: { width: 768, height: 1024 },
    mobile: { width: 390, height: 844 },
    custom: { width: viewportForm.width, height: viewportForm.height },
  }[viewportForm.viewport];
  viewportForm.width = preset.width;
  viewportForm.height = preset.height;
}

async function addViewportCheck(): Promise<void> {
  if (!activeProject.value || viewportSaving.value) return;
  viewportSaving.value = true;
  try {
    const next = await addUiDesignViewportCheck(activeProject.value.id, {
      proposalId: selectedProposal.value?.id || '',
      viewport: viewportForm.viewport,
      width: viewportForm.width,
      height: viewportForm.height,
      screenshotPath: viewportForm.screenshotPath.trim(),
      status: viewportForm.status,
      issues: lines(viewportForm.issuesText),
      notes: viewportForm.notes.trim(),
    });
    replaceProject(next);
    Object.assign(viewportForm, {
      screenshotPath: '',
      issuesText: '',
      notes: '',
    });
    ElMessage.success('视口验收已登记');
  } catch (e: any) {
    ElMessage.error(e?.message || '视口验收登记失败');
  } finally {
    viewportSaving.value = false;
  }
}

async function removeViewportCheck(checkId: string): Promise<void> {
  if (!activeProject.value) return;
  try {
    await ElMessageBox.confirm('删除这条视口验收记录？', '删除验收记录', { type: 'warning' });
  } catch {
    return;
  }
  try {
    replaceProject(await deleteUiDesignViewportCheck(activeProject.value.id, checkId));
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function runProjectAudit(): Promise<void> {
  if (!activeProject.value || auditing.value) return;
  auditing.value = true;
  try {
    const run = await auditUiDesignProject(activeProject.value.id);
    replaceProject({ ...activeProject.value, latestAudit: run });
    ElMessage.success(`后端审计完成：${auditStatusLabel(run.status)}`);
  } catch (e: any) {
    ElMessage.error(e?.message || '设计审计失败');
  } finally {
    auditing.value = false;
  }
}

function normalizedUrl(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname.replace(/\/$/, '')}${url.search}`;
  } catch {
    return raw.replace(/\/$/, '');
  }
}

function safeFilePart(value: string): string {
  return String(value || 'ui').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ui';
}

async function captureShellViewport(): Promise<void> {
  if (!activeProject.value || !selectedProposal.value?.previewUrl || viewportCapturing.value) return;
  if (!canShellCapture.value) {
    ElMessage.warning('自动截图只由桌面前端壳执行；请打开桌面端并展开浏览器面板');
    return;
  }
  if (!activeProject.value.workspaceDir.trim()) {
    ElMessage.warning('请先绑定代码工作目录，截图需要保存到项目目录内供后端审计');
    return;
  }
  viewportCapturing.value = true;
  try {
    const api = (window as any).electronAPI?.browserView;
    const wanted = normalizedUrl(selectedProposal.value.previewUrl);
    const tabResult = await api.action(null, 'get_tabs', {});
    if (tabResult?.error) throw new Error(String(tabResult.error));
    if (tabResult?.panelVisible === false) {
      ElMessage.warning('请先展开浏览器面板，再抓取预览截图');
      return;
    }
    const tabs = Array.isArray(tabResult?.tabs) ? tabResult.tabs : [];
    const tab = tabs.find((item: any) => normalizedUrl(item?.url) === wanted);
    if (!tab?.tabId) {
      ElMessage.warning('请先在浏览器面板打开当前方案的预览地址，再点击前端壳截图');
      return;
    }
    const shot = await api.action(tab.tabId, 'screenshot', {});
    if (shot?.error) throw new Error(String(shot.error));
    if (!shot?.base64) throw new Error('前端壳没有返回截图数据');
    const workspace = activeProject.value.workspaceDir.replace(/[\\/]+$/, '');
    const relDir = '.yan-zhi/ui-design/screenshots';
    const relPath = `${relDir}/${safeFilePart(activeProject.value.name)}-${viewportForm.viewport}-${Date.now()}.png`;
    const adapter = getPlatformAdapter();
    await adapter.fs.mkdir(`${workspace}/${relDir}`);
    await adapter.fs.writeFileBase64(`${workspace}/${relPath}`, String(shot.base64));
    viewportForm.screenshotPath = relPath;
    ElMessage.success('前端壳截图已保存到项目目录，可直接登记验收');
  } catch (e: any) {
    ElMessage.error(e?.message || '前端壳截图失败');
  } finally {
    viewportCapturing.value = false;
  }
}

function onWorkspaceSelected(path: string): void {
  form.workspaceDir = path;
}

function embeddablePreview(url?: string): boolean {
  const value = String(url || '').trim();
  return /^https?:\/\//i.test(value) || (value.startsWith('/') && !value.startsWith('//'));
}

function openCode(): void {
  const dir = activeProject.value?.workspaceDir || form.workspaceDir;
  if (dir) codeStore.setProjectDir(dir);
  void router.push('/code');
}

function projectStatusLabel(status: UiDesignProject['status']): string {
  return { draft: '草稿', in_review: '验收中', approved: '已通过', archived: '已归档' }[status] || status;
}

function projectStatusTag(status: UiDesignProject['status']): 'info' | 'warning' | 'success' {
  if (status === 'approved') return 'success';
  if (status === 'in_review') return 'warning';
  return 'info';
}

function viewportLabel(viewport: UiDesignViewport): string {
  return { desktop: '桌面', tablet: '平板', mobile: '移动端', custom: '自定义' }[viewport] || viewport;
}

function viewportStatusLabel(status: 'passed' | 'warning' | 'failed'): string {
  return { passed: '通过', warning: '提醒', failed: '失败' }[status] || status;
}

function viewportTag(status: 'passed' | 'warning' | 'failed'): 'success' | 'warning' | 'danger' {
  return status === 'passed' ? 'success' : status === 'warning' ? 'warning' : 'danger';
}

function auditStatusLabel(status: UiDesignAuditRun['status']): string {
  return { passed: '通过', warning: '有提醒', failed: '需修正' }[status] || status;
}

function findingSeverityLabel(severity: UiDesignAuditFinding['severity']): string {
  return { error: '阻断', warning: '提醒', info: '信息' }[severity] || severity;
}

function findingTag(severity: UiDesignAuditFinding['severity']): 'danger' | 'warning' | 'info' {
  return severity === 'error' ? 'danger' : severity === 'warning' ? 'warning' : 'info';
}

function formatAuditTime(value: number): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '';
}

function shortFingerprint(value: string): string {
  const raw = String(value || '').replace(/^sha256:/, '');
  return raw ? raw.slice(0, 8) : '';
}

function syncNarrow(): void {
  const next = window.innerWidth < 820;
  if (next && !narrow.value) {
    showInspirationForm.value = false;
    showComponentForm.value = false;
    showProposalForm.value = false;
    showViewportForm.value = false;
  }
  narrow.value = next;
}

onMounted(() => {
  window.addEventListener('resize', syncNarrow, { passive: true });
  void loadProjects();
});
onBeforeUnmount(() => window.removeEventListener('resize', syncNarrow));
</script>

<style scoped>
.uid-page {
  display: grid;
  grid-template-columns: 236px minmax(0, 1fr);
  min-height: 100%;
  background: var(--el-bg-color-page, #f5f7f9);
  color: var(--el-text-color-primary);
}
.uid-projects {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding: 12px;
  border-right: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.uid-projects-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.uid-projects-head > div { display: flex; align-items: center; gap: 6px; }
.uid-projects-head strong { font-size: 13px; }
.uid-projects-head span { display: inline-flex; min-width: 20px; height: 18px; align-items: center; justify-content: center; border-radius: 9px; background: var(--el-fill-color); color: var(--el-text-color-secondary); font-size: 9px; }
.uid-project-list { display: flex; min-height: 0; flex: 1; flex-direction: column; gap: 5px; margin-top: 10px; overflow: auto; }
.uid-project-row { display: flex; width: 100%; flex-direction: column; gap: 3px; padding: 9px 10px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.uid-project-row:hover { background: var(--el-fill-color-lighter); }
.uid-project-row.active { border-color: color-mix(in srgb, var(--el-color-primary) 28%, var(--el-border-color)); background: color-mix(in srgb, var(--el-color-primary) 6%, var(--el-bg-color)); }
.uid-project-name { overflow: hidden; font-size: 11px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.uid-project-row small { overflow: hidden; color: var(--el-text-color-secondary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.uid-project-empty { display: flex; flex-direction: column; gap: 8px; padding: 18px 8px; color: var(--el-text-color-secondary); font-size: 10px; text-align: center; }
.uid-project-empty button { border: 0; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 10px; }
.uid-projects-note { margin: 10px 2px 0; color: var(--el-text-color-placeholder); font-size: 9px; line-height: 1.5; }
.uid-main { min-width: 0; padding: 14px 16px 24px; }
.uid-topbar { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
.uid-kicker { color: var(--el-text-color-secondary); font-size: 9px; letter-spacing: 0; text-transform: uppercase; }
.uid-title h1 { margin: 3px 0 0; font-size: 18px; font-weight: 680; }
.uid-title-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.uid-title-line h1 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.uid-title-line :deep(.el-tag) { flex: 0 0 auto; }
.uid-top-actions { display: flex; align-items: center; gap: 7px; }
.uid-btn { display: inline-flex; flex: 0 0 auto; min-height: 30px; align-items: center; justify-content: center; gap: 5px; padding: 0 10px; border: 1px solid var(--el-border-color); border-radius: 5px; background: var(--el-bg-color); color: var(--el-text-color-primary); cursor: pointer; font-size: 10.5px; white-space: nowrap; }
.uid-btn:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.uid-btn.primary { border-color: var(--el-color-primary); background: var(--el-color-primary); color: #fff; }
.uid-btn:disabled { cursor: wait; opacity: .6; }
.uid-btn-short { display: none; }
.uid-icon-btn { display: inline-flex; width: 28px; height: 28px; align-items: center; justify-content: center; border: 1px solid var(--el-border-color-lighter); border-radius: 5px; background: var(--el-bg-color); color: var(--el-text-color-secondary); cursor: pointer; }
.uid-icon-btn:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.uid-error { margin-bottom: 10px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--el-color-danger) 28%, var(--el-border-color)); border-radius: 5px; background: var(--el-color-danger-light-9); color: var(--el-color-danger); font-size: 10px; }
.uid-section { padding: 12px 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 7px; background: var(--el-bg-color); }
.uid-section + .uid-section, .uid-columns + .uid-section { margin-top: 12px; }
.uid-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.uid-section-head > div:first-child { min-width: 0; }
.uid-section-head h2 { margin: 0; font-size: 13px; font-weight: 650; }
.uid-section-head p { margin: 3px 0 0; color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.45; }
.uid-section-head > span { color: var(--el-text-color-secondary); font-size: 10px; font-variant-numeric: tabular-nums; }
.uid-head-side { display: flex; flex: 0 0 auto; align-items: center; gap: 7px; margin-left: auto; color: var(--el-text-color-secondary); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.uid-mobile-projectbar { display: none; }
.uid-brief-summary { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 18px; padding: 9px 10px; border: 1px solid var(--el-border-color-extra-light); border-radius: 6px; background: var(--el-fill-color-blank); }
.uid-brief-summary-main { display: flex; min-width: 0; flex-direction: column; gap: 3px; }
.uid-brief-summary-main span { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-brief-summary-main strong, .uid-brief-summary-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.uid-brief-summary-main strong { font-size: 11px; font-weight: 600; }
.uid-brief-summary-main small { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-brief-facts { display: grid; grid-template-columns: repeat(4, auto); gap: 12px; }
.uid-brief-facts span { display: flex; flex-direction: column; align-items: flex-end; color: var(--el-text-color-secondary); font-size: 8px; white-space: nowrap; }
.uid-brief-facts b { color: var(--el-text-color-primary); font-size: 13px; font-variant-numeric: tabular-nums; }
.uid-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
.uid-form-grid label, .uid-token-grid label { display: flex; min-width: 0; flex-direction: column; gap: 5px; }
.uid-form-grid label > span, .uid-token-grid label > span { color: var(--el-text-color-secondary); font-size: 10px; }
.uid-form-grid .span-2 { grid-column: 1 / -1; }
.uid-path-input { display: grid; grid-template-columns: minmax(0, 1fr) 28px; gap: 5px; }
.uid-token-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--el-border-color-extra-light); }
.uid-columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.uid-column { min-width: 0; }
.uid-add-box { display: flex; flex-direction: column; gap: 6px; padding: 9px; border: 1px solid var(--el-border-color-extra-light); border-radius: 6px; background: var(--el-fill-color-blank); }
.uid-inline-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.uid-list { margin-top: 9px; border-top: 1px solid var(--el-border-color-lighter); }
.uid-list-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; min-height: 52px; padding: 8px 0; border-bottom: 1px solid var(--el-border-color-extra-light); }
.uid-list-row.selected { background: color-mix(in srgb, var(--el-color-primary) 4%, transparent); }
.uid-list-main { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 3px; }
.uid-list-main strong, .uid-list-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.uid-list-main strong { font-size: 11px; }
.uid-list-main small { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.uid-tags em { padding: 1px 5px; border-radius: 4px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 8px; font-style: normal; }
.uid-selected { margin-left: 4px; padding: 1px 4px; border-radius: 4px; background: var(--el-color-success-light-9); color: var(--el-color-success); font-size: 8px; font-style: normal; }
.uid-row-actions { display: flex; align-items: center; gap: 3px; }
.uid-mini-btn { min-height: 24px; padding: 0 6px; border: 0; border-radius: 4px; background: transparent; color: var(--el-color-primary); cursor: pointer; font-size: 9px; }
.uid-mini-btn:hover { background: var(--el-color-primary-light-9); }
.uid-delete { display: inline-flex; width: 26px; height: 26px; align-items: center; justify-content: center; border: 0; border-radius: 4px; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.uid-delete:hover { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.uid-empty { margin: 12px 0 0; padding: 16px 8px; color: var(--el-text-color-placeholder); font-size: 10px; text-align: center; }
.uid-preview-grid { display: grid; grid-template-columns: minmax(240px, .7fr) minmax(0, 1.3fr); gap: 12px; }
.uid-preview-copy strong { font-size: 12px; }
.uid-preview-copy p { margin: 5px 0 10px; color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.5; }
.uid-preview-copy dl { display: grid; gap: 6px; margin: 0; }
.uid-preview-copy dl > div { display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 6px; font-size: 9px; }
.uid-preview-copy dt { color: var(--el-text-color-secondary); }
.uid-preview-copy dd { min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.uid-preview-frame { min-height: 280px; overflow: hidden; border: 1px solid var(--el-border-color-lighter); border-radius: 6px; background: var(--el-fill-color-lighter); }
.uid-preview-frame iframe { display: block; width: 100%; height: 360px; border: 0; background: #fff; }
.uid-preview-empty { display: flex; min-height: 180px; flex-direction: column; align-items: center; justify-content: center; gap: 5px; padding: 18px; color: var(--el-text-color-secondary); font-size: 10px; text-align: center; }
.uid-preview-empty strong { color: var(--el-text-color-primary); font-size: 11px; }
.uid-preview-empty.standalone { min-height: 150px; }
.uid-qa-panel { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--el-border-color-lighter); }
.uid-qa-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.uid-qa-head > div:first-child { min-width: 0; }
.uid-qa-head h3 { margin: 0; font-size: 12px; font-weight: 650; }
.uid-qa-head p { margin: 3px 0 0; color: var(--el-text-color-secondary); font-size: 9px; line-height: 1.5; }
.uid-qa-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; }
.uid-viewport-form {
  display: grid;
  grid-template-columns: 130px 110px 110px 110px minmax(0, 1fr) minmax(0, 1fr);
  align-items: end;
  gap: 7px;
  margin-top: 10px;
  padding: 10px;
  border: 1px solid var(--el-border-color-extra-light);
  border-radius: 7px;
  background: var(--el-fill-color-blank);
}
.uid-viewport-form label { display: flex; min-width: 0; flex-direction: column; gap: 4px; }
.uid-viewport-form label > span { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-viewport-form label.span-2 { grid-column: span 2; }
.uid-viewport-form :deep(.el-select),
.uid-viewport-form :deep(.el-input-number) { width: 100%; }
.uid-viewport-form > .uid-btn { grid-column: 1 / -1; justify-self: end; }
.uid-check-list { margin-top: 10px; border-top: 1px solid var(--el-border-color-lighter); }
.uid-check-row { display: grid; grid-template-columns: 58px minmax(0, 1fr) 62px 28px; align-items: center; gap: 8px; min-height: 48px; padding: 7px 0; border-bottom: 1px solid var(--el-border-color-extra-light); }
.uid-check-main { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
.uid-check-main strong, .uid-check-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.uid-check-main strong { font-size: 10px; }
.uid-check-main small, .uid-check-meta { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-empty.compact { margin-top: 8px; padding: 12px 6px; }
.uid-audit-card {
  margin-top: 11px;
  padding: 11px;
  border: 1px solid var(--el-border-color-lighter);
  border-left: 3px solid var(--el-color-success);
  border-radius: 7px;
  background: var(--el-bg-color);
}
.uid-audit-card.is-warning { border-left-color: var(--el-color-warning); }
.uid-audit-card.is-failed { border-left-color: var(--el-color-danger); }
.uid-audit-card header { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.uid-audit-card header > div { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
.uid-audit-card header strong { font-size: 11px; }
.uid-audit-card header small, .uid-audit-card header > span { color: var(--el-text-color-secondary); font-size: 9px; }
.uid-audit-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 9px; }
.uid-audit-metrics span { display: flex; flex-direction: column; gap: 1px; padding: 7px 8px; border-radius: 5px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 8px; }
.uid-audit-metrics b { color: var(--el-text-color-primary); font-size: 12px; font-variant-numeric: tabular-nums; }
.uid-audit-findings { display: flex; flex-direction: column; gap: 5px; margin-top: 9px; }
.uid-audit-finding { display: flex; align-items: flex-start; gap: 7px; padding-top: 6px; border-top: 1px solid var(--el-border-color-extra-light); }
.uid-audit-finding > span { display: flex; min-width: 0; flex-direction: column; gap: 2px; font-size: 9px; line-height: 1.45; }
.uid-audit-finding small { color: var(--el-text-color-secondary); font-family: "JetBrains Mono", monospace; font-size: 8px; word-break: break-all; }
.uid-audit-clean { margin: 9px 0 0; color: var(--el-color-success); font-size: 10px; }
.uid-welcome { display: flex; min-height: calc(100vh - 80px); flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.uid-welcome-mark { display: inline-flex; width: 52px; height: 52px; align-items: center; justify-content: center; border: 1px solid var(--el-border-color); border-radius: 8px; background: var(--el-bg-color); color: var(--el-color-primary); }
.uid-welcome h1 { margin: 14px 0 0; font-size: 20px; }
.uid-welcome p { max-width: 520px; margin: 8px 0 16px; color: var(--el-text-color-secondary); font-size: 11px; line-height: 1.6; }
.uid-mobile-nav { display: none; }
@media (max-width: 1180px) {
  .uid-columns { grid-template-columns: 1fr; }
  .uid-token-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 820px) {
  .uid-page { display: block; width: 100%; overflow-x: hidden; background: var(--el-bg-color-page, #f5f7f9); }
  .uid-projects { display: none; }
  .uid-main { min-height: 100%; padding: 10px 10px 112px; }
  .uid-mobile-projectbar { display: grid; grid-template-columns: minmax(0, 1fr) 40px; gap: 8px; margin-bottom: 10px; }
  .uid-mobile-projectbar .el-select { width: 100%; }
  .uid-topbar { align-items: center; margin-bottom: 10px; }
  .uid-title { min-width: 0; }
  .uid-title h1 { overflow: hidden; font-size: 17px; text-overflow: ellipsis; white-space: nowrap; }
  .uid-title-line { align-items: flex-start; flex-direction: column; gap: 4px; }
  .uid-top-actions { flex: 0 0 auto; gap: 5px; }
  .uid-btn { min-height: 40px; padding: 0 11px; font-size: 12px; }
  .uid-icon-btn { width: 40px; height: 40px; }
  .uid-btn-long { display: none; }
  .uid-btn-short { display: inline; }
  .uid-section { padding: 12px; border-radius: 7px; }
  .uid-section + .uid-section, .uid-columns + .uid-section { margin-top: 10px; }
  .uid-section-head { flex-wrap: wrap; margin-bottom: 9px; }
  .uid-section-head h2 { font-size: 14px; }
  .uid-section-head p { font-size: 11px; line-height: 1.55; }
  .uid-head-side, .uid-section-head > span { font-size: 11px; }
  .uid-mini-btn { min-height: 32px; padding: 0 9px; font-size: 11px; }
  .uid-mini-btn { white-space: nowrap; }
  .uid-form-grid, .uid-token-grid, .uid-preview-grid { grid-template-columns: 1fr; }
  .uid-form-grid .span-2 { grid-column: auto; }
  .uid-columns { display: block; margin-top: 10px; }
  .uid-columns .uid-section + .uid-section { margin-top: 10px; }
  .uid-form-grid label > span, .uid-token-grid label > span { font-size: 11px; }
  .uid-add-box { padding: 10px; }
  .uid-inline-two { grid-template-columns: 1fr; }
  .uid-list-row { min-height: 58px; padding: 10px 0; }
  .uid-list-main strong { font-size: 12px; }
  .uid-list-main small { font-size: 10px; line-height: 1.45; }
  .uid-tags em { padding: 2px 6px; font-size: 9px; }
  .uid-delete { width: 36px; height: 36px; }
  .uid-preview-frame { min-height: 220px; }
  .uid-preview-frame iframe { height: 260px; }
  .uid-preview-empty { min-height: 150px; font-size: 11px; }
  .uid-preview-empty strong { font-size: 12px; }
  .uid-qa-head { flex-direction: column; }
  .uid-qa-actions { width: 100%; flex-wrap: wrap; }
  .uid-qa-actions .uid-btn { flex: 1 1 auto; }
  .uid-viewport-form { grid-template-columns: 1fr 1fr; padding: 10px; }
  .uid-viewport-form label,
  .uid-viewport-form label.span-2 { grid-column: 1 / -1; }
  .uid-viewport-form label:nth-child(2),
  .uid-viewport-form label:nth-child(3) { grid-column: auto; }
  .uid-viewport-form > .uid-btn { width: 100%; grid-column: 1 / -1; justify-self: stretch; }
  .uid-check-row { grid-template-columns: 52px minmax(0, 1fr) 36px; min-height: 58px; align-items: start; padding: 9px 0; }
  .uid-check-meta { grid-column: 2 / 3; }
  .uid-check-row .uid-delete { grid-column: 3; grid-row: 1; }
  .uid-check-main strong { font-size: 11px; }
  .uid-check-main small, .uid-check-meta { font-size: 10px; line-height: 1.45; white-space: normal; }
  .uid-audit-card header { flex-direction: column; }
  .uid-audit-metrics { grid-template-columns: 1fr 1fr; }
  .uid-mobile-nav {
    position: fixed;
    z-index: 12;
    right: 0;
    bottom: 30px;
    left: 0;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 3px;
    margin: 0;
    padding: 7px 8px calc(7px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--el-border-color-lighter);
    background: color-mix(in srgb, var(--el-bg-color) 96%, transparent);
    box-shadow: 0 -6px 18px color-mix(in srgb, #000 7%, transparent);
  }
  .uid-mobile-nav button {
    position: relative;
    display: flex;
    min-height: 46px;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--el-text-color-secondary);
    font-size: 11px;
    cursor: pointer;
  }
  .uid-mobile-nav button.active {
    background: color-mix(in srgb, var(--el-color-primary) 9%, transparent);
    color: var(--el-color-primary);
    font-weight: 650;
  }
  .uid-mobile-nav small {
    min-width: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--el-fill-color);
    color: var(--el-text-color-secondary);
    font-size: 8px;
    font-variant-numeric: tabular-nums;
    line-height: 15px;
    text-align: center;
  }
  .uid-mobile-nav button.active small { background: color-mix(in srgb, var(--el-color-primary) 14%, transparent); color: var(--el-color-primary); }
  .uid-welcome { min-height: calc(100vh - 120px); padding: 20px 4px; }
  .uid-welcome h1 { font-size: 18px; }
  .uid-welcome p { font-size: 12px; }
  .uid-page :deep(.el-input__wrapper),
  .uid-page :deep(.el-select__wrapper) { min-height: 40px; }
  .uid-page :deep(.el-textarea__inner) { min-height: 88px !important; font-size: 13px; line-height: 1.55; }
}
@media (max-width: 360px) {
  .uid-main { padding-left: 8px; padding-right: 8px; }
  .uid-top-actions { gap: 3px; }
  .uid-btn { padding: 0 9px; }
  .uid-section { padding: 10px; }
}
</style>
