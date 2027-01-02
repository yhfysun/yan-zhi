<template>
  <div class="sentiment-page">
    <header class="sentiment-header">
      <div class="sentiment-heading">
        <h2>舆情分析</h2>
        <span class="sentiment-sub">资讯情感 · 行业趋势 · 政府发文解读</span>
      </div>
      <div class="sentiment-actions">
        <el-button size="small" :icon="MagicStick" @click="openBatchAnalysis">一键分析</el-button>
        <el-button size="small" @click="$router.push('/news')">资讯流</el-button>
        <el-button size="small" type="primary" :loading="ingesting" @click="runIngest">采集舆情</el-button>
        <el-button size="small" @click="openAdd">添加企业</el-button>
      </div>
    </header>

    <div class="sentiment-body">
      <!-- 左：企业列表 -->
      <aside class="sentiment-sidebar">
        <div class="sentiment-panel-title">企业档案</div>
        <div class="sentiment-company-list">
          <button
            type="button"
            class="sentiment-company-item sentiment-company-all"
            :class="{ active: !activeCompanyId }"
            @click="clearCompanySelection"
          >
            <span class="sentiment-company-name">全部企业</span>
            <span class="sentiment-company-counts">{{ companies.length ? `${companies.length} 家` : '全部' }}</span>
          </button>
          <div
            v-for="c in companies" :key="c.id"
            class="sentiment-company-item" :class="{ active: c.id === activeCompanyId }"
            @click="selectCompany(c)"
          >
            <button
              v-if="c.canDelete !== false"
              type="button"
              class="sentiment-company-delete"
              :aria-label="`删除企业 ${c.name}`"
              :title="`删除企业 ${c.name}`"
              @click.stop="removeCompany(c)"
            >
              <el-icon :size="13"><Delete /></el-icon>
            </button>
            <div class="sentiment-company-name">
              {{ c.name }}
              <el-tag v-if="c.is_listed" size="small" type="success" effect="plain">{{ c.stock_name || c.stock_code }}</el-tag>
            </div>
            <div class="sentiment-company-counts">
              <template v-if="refreshingCompanyId === c.id">同步中…</template>
              <template v-else>
                <span class="cnt-pos">+{{ c.counts.positive }}</span>
                <span class="cnt-neu">·{{ c.counts.neutral }}</span>
                <span class="cnt-neg">-{{ c.counts.negative }}</span>
              </template>
            </div>
          </div>
          <div v-if="!companies.length" class="sentiment-empty">暂无企业，点击右上角"添加企业"或"采集舆情"自动抽取。</div>
        </div>
      </aside>

      <!-- 右：舆情流 + 趋势 + K 线 -->
      <main class="sentiment-main">
        <el-tabs v-model="activeTab" class="sentiment-tabs">
          <el-tab-pane label="资讯列表" name="list">
            <div class="sentiment-list-pane">
              <div class="sentiment-summary-bar">
                <div class="sentiment-filter">
                  <span class="sentiment-filter-label">情绪</span>
                  <el-radio-group v-model="filterSentiment" size="small" @change="reloadRecords">
                    <el-radio-button value="">全部</el-radio-button>
                    <el-radio-button value="positive">积极</el-radio-button>
                    <el-radio-button value="neutral">中性</el-radio-button>
                    <el-radio-button value="negative">消极</el-radio-button>
                  </el-radio-group>
                </div>
                <div class="sentiment-summary-counts">
                  <span>积极 <b class="cnt-pos">{{ counts.positive || 0 }}</b></span>
                  <span>中性 <b>{{ counts.neutral || 0 }}</b></span>
                  <span>消极 <b class="cnt-neg">{{ counts.negative || 0 }}</b></span>
                </div>
              </div>

              <div class="sentiment-news-list">
                <article v-for="item in records" :key="item.id" class="sentiment-news-item">
                  <div class="sentiment-news-head">
                    <el-tag :type="sentimentTagType(item.sentiment)" size="small" effect="light">{{ sentimentLabel(item.sentiment) }}</el-tag>
                    <el-tag v-if="item.method === 'llm'" class="sentiment-method-tag" size="small" effect="plain">大模型识别</el-tag>
                    <a :href="item.url" class="sentiment-news-title" @click.prevent="openArticle(item)">{{ item.title }}</a>
                    <span class="sentiment-saved">已入库</span>
                  </div>
                  <p v-if="item.summary" class="sentiment-news-summary">{{ item.summary }}</p>
                  <div class="sentiment-news-meta">
                    {{ item.source }} · {{ formatTime(item.published_at) }}
                  </div>
                  <div v-if="item.companies.length" class="sentiment-news-entities">
                    <span class="sentiment-news-entities-label">归属企业</span>
                    <span v-for="company in item.companies" :key="company" class="sentiment-news-entity">{{ company }}</span>
                  </div>
                </article>
                <div v-if="!records.length" class="sentiment-empty">暂无舆情记录，点击"采集舆情"开始。</div>
              </div>
            </div>
          </el-tab-pane>

          <el-tab-pane label="数据图表" name="charts" lazy>
            <div class="sentiment-charts-pane">
              <section class="sentiment-chart-card">
                <div class="sentiment-panel-title">
                  情绪趋势（近 30 天）
                  <span class="sentiment-chart-tip">悬停查看每日明细 · 滚轮 / 拖拽缩放</span>
                </div>
                <div ref="trendChartEl" class="sentiment-chart sentiment-chart-trend"></div>
                <div v-if="!trend.length" class="sentiment-chart-empty">暂无趋势数据，先点「采集舆情」</div>
              </section>

              <div class="sentiment-chart-grid">
                <section class="sentiment-chart-card">
                  <div class="sentiment-panel-title">情绪占比</div>
                  <div ref="distChartEl" class="sentiment-chart sentiment-chart-pie"></div>
                </section>
                <section class="sentiment-chart-card">
                  <div class="sentiment-panel-title">积极倾向走势</div>
                  <div ref="rateChartEl" class="sentiment-chart sentiment-chart-rate"></div>
                </section>
              </div>

              <section v-if="activeCompany?.is_listed" class="sentiment-kline-card">
                <div class="sentiment-panel-title sentiment-kline-title">
                  <span class="sentiment-kline-identity">
                    <strong>{{ activeCompany?.name }}</strong>
                    <span v-if="activeCompany?.stock_name && activeCompany.stock_name !== activeCompany.name" class="sentiment-kline-stock-name">
                      {{ activeCompany.stock_name }}
                    </span>
                    <code v-if="activeCompany?.stock_code">{{ activeCompany.stock_code }}</code>
                    <span>日 K 快照（已落库）</span>
                  </span>
                  <span class="sentiment-kline-actions">
                    <el-button
                      size="small"
                      type="primary"
                      plain
                      :icon="MagicStick"
                      :loading="analysisLoading"
                      @click="runKlineAnalysis"
                    >
                      综合研判
                    </el-button>
                    <el-button size="small" link @click="activeCompany && syncKlineFor(activeCompany)">刷新股票与舆情</el-button>
                  </span>
                </div>
                <div class="sentiment-kline-chart-wrap">
                  <div ref="klineChartEl" class="sentiment-kline-chart"></div>
                  <div v-if="klineLoading" class="sentiment-kline-loading">
                    正在加载 {{ activeCompany?.stock_name || activeCompany?.name }} K 线…
                  </div>
                </div>
                <div class="sentiment-kline-range">
                  {{ klineRangeText }}（{{ isTouch ? '拖动平移 / 双指缩放查看详情' : '滚轮缩放 / 拖拽平移 / 悬停十字光标查看详情' }}）
                </div>
              </section>
              <section v-else-if="activeCompany" class="sentiment-kline-card">
                <div class="sentiment-panel-title sentiment-kline-title">
                  <span>{{ activeCompany.name }} · 企业综合研判</span>
                  <el-button
                    size="small"
                    type="primary"
                    plain
                    :icon="MagicStick"
                    :loading="analysisLoading"
                    @click="runKlineAnalysis"
                  >
                    综合研判
                  </el-button>
                </div>
                <div class="sentiment-unlisted-note">
                  未匹配到上市公司行情；仍可结合关联资讯、行业环境与政府发文生成研判，不输出价格方向。
                </div>
              </section>
              <section
                v-if="analysisLoading || analysisError || klineAnalysis"
                class="sentiment-analysis-card"
              >
                <div class="sentiment-analysis-head">
                  <div class="sentiment-panel-title">综合研判 · 行业、趋势与政策</div>
                  <span class="sentiment-analysis-note">仅供参考</span>
                </div>
                <div v-if="analysisLoading" class="sentiment-analysis-state">
                  正在交叉分析关联资讯、行业环境与政府发文…
                </div>
                <div v-else-if="analysisError" class="sentiment-analysis-state is-error">
                  <span>{{ analysisError }}</span>
                  <el-button size="small" link @click="runKlineAnalysis">重试</el-button>
                </div>
                <template v-else-if="klineAnalysis">
                  <div class="sentiment-analysis-lead">
                    <div class="sentiment-analysis-tags">
                      <span class="sentiment-bias-badge" :class="`bias-${klineAnalysis.bias}`">
                        {{ analysisBiasLabel(klineAnalysis.bias) }}
                      </span>
                      <span class="sentiment-analysis-confidence">
                        置信度 {{ analysisConfidenceLabel(klineAnalysis.confidence) }}
                      </span>
                      <span class="sentiment-analysis-asof">
                        {{ klineAnalysis.horizon === 'strategic' ? `${klineAnalysis.asOfDate} 研判` : `${klineAnalysis.asOfDate} 收盘后` }}
                      </span>
                    </div>
                    <p class="sentiment-analysis-summary">{{ klineAnalysis.summary }}</p>
                  </div>
                  <SentimentIntelligencePanel :intelligence="klineAnalysis.intelligence" />
                  <div v-if="klineAnalysis.technical" class="sentiment-analysis-metrics">
                    <span><em>最新价</em><b>{{ formatAnalysisNumber(klineAnalysis.technical.latestClose) }}</b></span>
                    <span><em>当日</em><b>{{ formatAnalysisPct(klineAnalysis.technical.changePct) }}</b></span>
                    <span><em>近5日</em><b>{{ formatAnalysisPct(klineAnalysis.technical.fiveDayReturnPct) }}</b></span>
                    <span><em>量比</em><b>{{ formatAnalysisNumber(klineAnalysis.technical.volumeRatio) }}</b></span>
                    <span><em>成交量</em><b>{{ formatChineseBigNumber(klineAnalysis.technical.volume) }}</b></span>
                  </div>
                  <div class="sentiment-analysis-columns">
                    <div>
                      <div class="sentiment-analysis-label">主要依据</div>
                      <ul>
                        <li v-for="reason in klineAnalysis.reasons" :key="reason">{{ reason }}</li>
                      </ul>
                    </div>
                    <div>
                      <div class="sentiment-analysis-label">风险与失效条件</div>
                      <ul>
                        <li v-for="risk in klineAnalysis.risks" :key="risk">{{ risk }}</li>
                      </ul>
                    </div>
                  </div>
                  <div v-if="klineAnalysis.webSearch" class="sentiment-analysis-web">
                    <div class="sentiment-analysis-label sentiment-analysis-web-head">
                      <span>联网检索</span>
                      <span class="sentiment-analysis-web-status">
                        {{ analysisWebStatusText(klineAnalysis.webSearch) }}
                      </span>
                    </div>
                    <ul v-if="klineAnalysis.webSearch.results.length">
                      <li v-for="source in klineAnalysis.webSearch.results" :key="source.url">
                        <a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.title }}</a>
                        <span>{{ source.source }}<template v-if="source.publishedAt"> · {{ source.publishedAt }}</template></span>
                      </li>
                    </ul>
                    <div v-else class="sentiment-analysis-web-empty">
                      {{ klineAnalysis.webSearch.status === 'empty' ? '本次未检索到近期相关资料' : '联网检索暂不可用，本次仅使用已落库数据' }}
                    </div>
                  </div>
                  <div class="sentiment-analysis-foot">
                    <span>
                      {{ klineAnalysis.source === 'llm' ? 'AI 综合研判' : '规则降级研判' }}
                      · {{ klineAnalysis.webSearch?.status === 'ok' ? `公开资料 ${klineAnalysis.webSearch.results.length} 条` : '公开资料未命中' }}
                      · {{ klineAnalysis.policySearch?.status === 'ok' ? `政策来源 ${klineAnalysis.policySearch.results.length} 条` : '政策来源未命中' }}
                      · 模型可能误判
                    </span>
                    <span>{{ formatAnalysisTime(klineAnalysis.generatedAt) }}</span>
                  </div>
                  <p class="sentiment-analysis-disclaimer">{{ klineAnalysis.disclaimer }}</p>
                </template>
              </section>
            </div>
          </el-tab-pane>

          <el-tab-pane label="分析记录" name="records" lazy>
            <div class="sentiment-records-pane">
              <div class="sentiment-records-toolbar">
                <div class="sentiment-records-title">
                  历史分析记录
                  <span>{{ analysisRecords.length }} 条</span>
                </div>
                <el-button
                  size="small"
                  :icon="Refresh"
                  :loading="analysisRecordsLoading"
                  @click="loadAnalysisRecords"
                >
                  刷新
                </el-button>
              </div>
              <div v-if="analysisRecords.length" class="sentiment-records-list">
                <article
                  v-for="record in analysisRecords"
                  :key="record.recordId"
                  class="sentiment-record-item"
                >
                  <div class="sentiment-record-head">
                    <div class="sentiment-record-identity">
                      <strong>{{ record.stockName || record.companyName }}</strong>
                      <span v-if="record.stockName && record.stockName !== record.companyName">{{ record.companyName }}</span>
                      <code v-if="record.stockCode">{{ record.stockCode }}</code>
                    </div>
                    <span class="sentiment-bias-badge" :class="`bias-${record.bias}`">
                      {{ analysisBiasLabel(record.bias) }}
                    </span>
                  </div>
                  <p class="sentiment-record-summary">{{ record.summary }}</p>
                  <div class="sentiment-record-meta">
                    <span>{{ record.source === 'llm' ? 'AI 综合研判' : '规则研判' }}</span>
                    <span>置信度 {{ analysisConfidenceLabel(record.confidence) }}</span>
                    <span v-if="record.webSearch?.status === 'ok'">联网资料 {{ record.webSearch.results.length }} 条</span>
                    <span>{{ formatAnalysisTime(record.generatedAt) }}</span>
                    <el-button link type="primary" size="small" @click="openAnalysisRecord(record)">查看详情</el-button>
                  </div>
                </article>
              </div>
              <div v-else-if="analysisRecordsLoading" class="sentiment-chart-empty">分析记录加载中…</div>
              <div v-else class="sentiment-chart-empty">暂无分析记录，点击右上角“一键分析”或企业“综合研判”开始。</div>
            </div>
          </el-tab-pane>
        </el-tabs>
      </main>
    </div>

    <el-dialog v-model="showAdd" title="添加企业" :width="dialogWidth" @closed="resetAddForm">
      <el-form label-width="90px">
        <el-form-item label="企业名称">
          <el-autocomplete
            v-model="addForm.name"
            value-key="value"
            :fetch-suggestions="queryCompanySuggestions"
            :debounce="300"
            placeholder="输入企业名或股票代码，如：小米 / 600519"
            clearable
            style="width: 100%"
            @select="selectCompanySuggestion"
            @input="onAddNameInput"
          >
            <template #default="{ item }">
              <div class="sentiment-suggest">
                <strong>{{ item.name }}</strong>
                <span>{{ item.code }} · {{ item.market }}</span>
              </div>
            </template>
          </el-autocomplete>
          <div class="sentiment-match-row">
            <span v-if="addForm.matchedName" class="sentiment-match-ok">
              已匹配：{{ addForm.matchedName }} · {{ addForm.stockCode }}
            </span>
            <span v-else class="sentiment-match-hint">保存时会自动查找并绑定对应上市公司</span>
            <el-button v-if="addForm.matchedName" link size="small" @click="clearCompanyMatch">清除匹配</el-button>
          </div>
        </el-form-item>
        <el-form-item label="股票代码">
          <el-input v-model="addForm.stockCode" placeholder="可自动匹配；也可手动填 sh600519 / hk01810 / usAAPL" />
        </el-form-item>
        <el-form-item label="别名"><el-input v-model="addForm.aliases" placeholder="逗号分隔，可选，如：茅台,五粮液之外的词" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="closeAddDialog">取消</el-button>
        <el-button type="primary" :loading="adding" @click="submitAdd">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="showBatchAnalysis"
      title="一键生成企业综合研判"
      :width="batchDialogWidth"
      :close-on-click-modal="!batchRunning"
      :close-on-press-escape="!batchRunning"
      :show-close="!batchRunning"
    >
      <div class="batch-analysis-toolbar">
        <el-checkbox
          :model-value="batchAllSelected"
          :indeterminate="batchSomeSelected"
          :disabled="batchRunning"
          @change="toggleAllBatchCompanies"
        >
          全部企业档案
        </el-checkbox>
        <span>已选 {{ batchSelectedIds.length }} / {{ analyzableCompanies.length }} 家</span>
        <el-button link type="primary" size="small" :disabled="batchRunning" @click="selectAllBatchCompanies">全选</el-button>
        <el-button link size="small" :disabled="batchRunning" @click="clearBatchCompanies">清空</el-button>
      </div>
      <div class="batch-company-list">
        <el-checkbox-group v-model="batchSelectedIds" :disabled="batchRunning">
          <el-checkbox
            v-for="company in analyzableCompanies"
            :key="company.id"
            :value="company.id"
            class="batch-company-item"
          >
            <span class="batch-company-name">{{ company.name }}</span>
            <span class="batch-company-stock">{{ company.stock_name || company.stock_code || '未上市' }}</span>
            <code v-if="company.stock_code">{{ company.stock_code }}</code>
          </el-checkbox>
        </el-checkbox-group>
        <div v-if="!analyzableCompanies.length" class="sentiment-empty">还没有企业档案，先添加要跟踪的企业</div>
      </div>
      <div v-if="batchRunning || batchCompleted || batchFailed" class="batch-analysis-progress">
        <el-progress :percentage="batchProgress" :stroke-width="8" />
        <div>
          {{ batchRunning ? `正在分析 ${batchCurrentName || '…'} · 已完成 ${batchCompleted} 家` : `已完成 ${batchCompleted} 家，失败 ${batchFailed} 家` }}
        </div>
      </div>
      <template #footer>
        <el-button :disabled="batchRunning" @click="showBatchAnalysis = false">取消</el-button>
        <el-button
          type="primary"
          :loading="batchRunning"
          :disabled="!batchSelectedIds.length"
          @click="runBatchAnalysis"
        >
          {{ batchRunning ? '分析中…' : `开始分析（${batchSelectedIds.length}）` }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="showAnalysisRecord" title="分析记录详情" :width="recordDialogWidth">
      <div v-if="analysisRecordDetail" class="sentiment-record-detail">
        <div class="sentiment-analysis-tags">
          <span class="sentiment-bias-badge" :class="`bias-${analysisRecordDetail.bias}`">
            {{ analysisBiasLabel(analysisRecordDetail.bias) }}
          </span>
          <span class="sentiment-analysis-confidence">
            置信度 {{ analysisConfidenceLabel(analysisRecordDetail.confidence) }}
          </span>
          <span class="sentiment-analysis-asof">
            {{ analysisRecordDetail.horizon === 'strategic' ? `${analysisRecordDetail.asOfDate} 研判` : `${analysisRecordDetail.asOfDate} 收盘后` }}
          </span>
        </div>
        <div class="sentiment-record-detail-identity">
          <strong>{{ analysisRecordDetail.stockName || analysisRecordDetail.companyName }}</strong>
          <span v-if="analysisRecordDetail.stockName">{{ analysisRecordDetail.companyName }}</span>
          <code>{{ analysisRecordDetail.stockCode }}</code>
        </div>
        <p class="sentiment-analysis-summary">{{ analysisRecordDetail.summary }}</p>
        <SentimentIntelligencePanel :intelligence="analysisRecordDetail.intelligence" />
        <div v-if="analysisRecordDetail.technical" class="sentiment-analysis-metrics">
          <span><em>最新价</em><b>{{ formatAnalysisNumber(analysisRecordDetail.technical.latestClose) }}</b></span>
          <span><em>当日</em><b>{{ formatAnalysisPct(analysisRecordDetail.technical.changePct) }}</b></span>
          <span><em>近5日</em><b>{{ formatAnalysisPct(analysisRecordDetail.technical.fiveDayReturnPct) }}</b></span>
          <span><em>量比</em><b>{{ formatAnalysisNumber(analysisRecordDetail.technical.volumeRatio) }}</b></span>
        </div>
        <div class="sentiment-analysis-columns">
          <div>
            <div class="sentiment-analysis-label">主要依据</div>
            <ul>
              <li v-for="reason in analysisRecordDetail.reasons" :key="reason">{{ reason }}</li>
            </ul>
          </div>
          <div>
            <div class="sentiment-analysis-label">风险与失效条件</div>
            <ul>
              <li v-for="risk in analysisRecordDetail.risks" :key="risk">{{ risk }}</li>
            </ul>
          </div>
        </div>
        <div v-if="analysisRecordDetail.webSearch" class="sentiment-analysis-web">
          <div class="sentiment-analysis-label sentiment-analysis-web-head">
            <span>联网检索</span>
            <span class="sentiment-analysis-web-status">
              {{ analysisWebStatusText(analysisRecordDetail.webSearch) }}
            </span>
          </div>
          <ul v-if="analysisRecordDetail.webSearch.results.length">
            <li v-for="source in analysisRecordDetail.webSearch.results" :key="source.url">
              <a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.title }}</a>
              <span>{{ source.source }}<template v-if="source.publishedAt"> · {{ source.publishedAt }}</template></span>
            </li>
          </ul>
        </div>
        <div class="sentiment-analysis-foot">
          <span>
            {{ analysisRecordDetail.source === 'llm' ? 'AI 综合研判' : '规则降级研判' }}
            <template v-if="analysisRecordDetail.policySearch?.status === 'ok'">
              · 政策来源 {{ analysisRecordDetail.policySearch.results.length }} 条
            </template>
            · 模型可能误判
          </span>
          <span>{{ formatAnalysisTime(analysisRecordDetail.generatedAt) }}</span>
        </div>
        <p class="sentiment-analysis-disclaimer">{{ analysisRecordDetail.disclaimer }}</p>
      </div>
    </el-dialog>

    <!-- 应用内正文阅读：复用资讯流的阅读器与正文提取，覆盖层停留在舆情页，
         不再借道聊天预览窗（旧路径会把用户拽进无关的办公会话） -->
    <Teleport to="body">
      <section
        v-if="readerItem"
        class="sentiment-reader-overlay"
        role="dialog"
        :aria-label="`阅读：${readerItem.title}`"
      >
        <NewsArticleReader
          :item="readerItem"
          :article="article"
          :loading="articleLoading"
          :error="articleError"
          back-label="返回舆情"
          :insight="readerInsight"
          @close="closeReader"
          @retry="readerItem && openReader(readerItem, true)"
        />
      </section>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Delete, MagicStick, Refresh } from '@element-plus/icons-vue';
import { init, dispose, type Chart } from 'klinecharts';
import { use, init as initEChart, dispose as disposeEChart, type EChartsType } from 'echarts/core';
import type { EChartsOption } from 'echarts';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  DataZoomComponent, GraphicComponent, GridComponent,
  LegendComponent, MarkLineComponent, TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { api } from '../api/client';
import NewsArticleReader from '../components/news/NewsArticleReader.vue';
import SentimentIntelligencePanel from '../components/news/SentimentIntelligence.vue';
import type {
  AnalysisConfidence,
  SentimentIntelligence,
  TrendBias,
} from '../components/news/sentiment-analysis-ui';
import './news-app.css';
import type { NewsArticle, NewsItem } from '@yan-zhi/shared';
import {
  buildSentimentDistributionOption,
  buildSentimentRateOption,
  buildSentimentTrendOption,
  type SentimentCounts,
  type SentimentTrendPoint,
} from './sentiment-chart-options';

use([
  BarChart, LineChart, PieChart, GridComponent, TooltipComponent,
  LegendComponent, DataZoomComponent, GraphicComponent, MarkLineComponent, CanvasRenderer,
]);

interface SentimentLabelT { sentiment: string; score: number; method: string; }
interface Company {
  id: string; name: string; aliases: string[];
  user_id?: string;
  canDelete?: boolean;
  stock_code: string | null; stock_name: string | null;
  is_listed: boolean; kline_synced_at?: number | null; counts: Record<string, number>;
}
interface CompanySuggestion {
  value: string;
  name: string;
  code: string;
  market: string;
}
interface NewsRecord extends SentimentLabelT {
  id: string; url: string; title: string; summary: string; source: string;
  published_at: number; companies: string[];
}
interface KlineBar { date: string; open: number; high: number; low: number; close: number; volume: number; }
interface KlineAnalysisTechnical {
  latestDate: string;
  latestClose: number;
  changePct: number | null;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
  volume: number;
  volumeRatio: number | null;
  fiveDayReturnPct: number | null;
  twentyDayReturnPct: number | null;
  support20: number | null;
  resistance20: number | null;
  barCount: number;
}
interface AnalysisWebSearchView {
  query: string;
  status: 'ok' | 'empty' | 'unavailable';
  results: Array<{
    title: string;
    url: string;
    snippet: string;
    source: string;
    publishedAt: string;
    official?: boolean;
  }>;
  fetchedAt: number;
}
interface KlineAnalysis {
  companyId: string;
  companyName: string;
  stockCode: string;
  stockName: string;
  asOfDate: string;
  horizon: 'next_trading_day' | 'strategic';
  bias: TrendBias;
  confidence: AnalysisConfidence;
  summary: string;
  reasons: string[];
  risks: string[];
  technical: KlineAnalysisTechnical | null;
  sentiment: { windowDays: number; positive: number; neutral: number; negative: number; total: number };
  webSearch: AnalysisWebSearchView;
  policySearch?: AnalysisWebSearchView;
  intelligence?: SentimentIntelligence;
  source: 'llm' | 'rules';
  disclaimer: string;
  generatedAt: number;
}
interface SavedKlineAnalysis extends KlineAnalysis {
  recordId: string;
}
type TrendPoint = SentimentTrendPoint;

const companies = ref<Company[]>([]);
const records = ref<NewsRecord[]>([]);
const counts = ref<SentimentCounts>({ positive: 0, neutral: 0, negative: 0 });
const trend = ref<TrendPoint[]>([]);
const kline = ref<KlineBar[]>([]);
const klineLoading = ref(false);
const klineAnalysis = ref<KlineAnalysis | null>(null);
const analysisLoading = ref(false);
const analysisError = ref('');
const activeCompanyId = ref('');
const filterSentiment = ref('');
const activeTab = ref<'list' | 'charts' | 'records'>('list');
const ingesting = ref(false);
const refreshingCompanyId = ref('');
const adding = ref(false);
const showAdd = ref(false);
const analysisRecords = ref<SavedKlineAnalysis[]>([]);
const analysisRecordsLoading = ref(false);
const showAnalysisRecord = ref(false);
const analysisRecordDetail = ref<SavedKlineAnalysis | null>(null);
const showBatchAnalysis = ref(false);
const batchSelectedIds = ref<string[]>([]);
const batchRunning = ref(false);
const batchTotal = ref(0);
const batchCompleted = ref(0);
const batchFailed = ref(0);
const batchCurrentName = ref('');
const addForm = ref({
  name: '',
  stockCode: '',
  aliases: '',
  matchedName: '',
  selectedName: '',
});

const activeCompany = computed(() => companies.value.find((c) => c.id === activeCompanyId.value) || null);
const analyzableCompanies = computed(() => companies.value);
const batchAllSelected = computed(() => (
  analyzableCompanies.value.length > 0
  && analyzableCompanies.value.every((c) => batchSelectedIds.value.includes(c.id))
));
const batchSomeSelected = computed(() => (
  batchSelectedIds.value.length > 0 && !batchAllSelected.value
));
const batchProgress = computed(() => {
  if (!batchTotal.value) return 0;
  return Math.round((batchCompleted.value + batchFailed.value) / batchTotal.value * 100);
});
let analysisRequestId = 0;
let klineRequestId = 0;

function clearKlineAnalysis() {
  analysisRequestId += 1;
  analysisLoading.value = false;
  analysisError.value = '';
  klineAnalysis.value = null;
}

watch(activeCompanyId, clearKlineAnalysis);

// 移动端弹窗太宽会顶满屏幕边框，收窄到视口内
const dialogWidth = computed(() => (window.innerWidth <= 768 ? '92vw' : '420px'));
const batchDialogWidth = computed(() => (window.innerWidth <= 768 ? '94vw' : '620px'));
const recordDialogWidth = computed(() => (window.innerWidth <= 768 ? '94vw' : '720px'));

// 触屏设备：K 线提示文案换成手势说法
const isTouch = typeof window !== 'undefined'
  && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

// ---------- klinecharts 专业 K 线（v10：数据经 dataLoader 提供） ----------
const klineChartEl = ref<HTMLDivElement | null>(null);
let chart: Chart | null = null;
let chartBoundEl: HTMLDivElement | null = null;
const klineBars: KlineBar[] = [];
const KLINE_VOLUME_TITLES: Record<string, string> = {
  ma1: '均量5：',
  ma2: '均量10：',
  ma3: '均量20：',
  volume: '成交量：',
};

/** A 股成交量习惯按万/亿显示；库内置的 K/M/B 单位与中文行情界面不一致。 */
function formatChineseBigNumber(value: string | number): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const sign = numeric < 0 ? '-' : '';
  const absolute = Math.abs(numeric);
  if (absolute >= 1e12) return `${sign}${+(absolute / 1e12).toFixed(3)}万亿`;
  if (absolute >= 1e8) return `${sign}${+(absolute / 1e8).toFixed(3)}亿`;
  if (absolute >= 1e4) return `${sign}${+(absolute / 1e4).toFixed(3)}万`;
  return String(value);
}

function analysisBiasLabel(bias: TrendBias): string {
  return bias === 'bullish' ? '偏强' : bias === 'bearish' ? '偏弱' : '震荡';
}

function analysisConfidenceLabel(confidence: AnalysisConfidence): string {
  return confidence === 'high' ? '高' : confidence === 'medium' ? '中' : '低';
}

function formatAnalysisNumber(value: number | null, digits = 2): string {
  return value != null && Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function formatAnalysisPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function formatAnalysisTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function analysisWebStatusText(web: KlineAnalysis['webSearch']): string {
  if (web.status === 'ok') return `已检索 ${web.results.length} 条`;
  return web.status === 'empty' ? '未找到近期资料' : '暂不可用';
}

function currentKlineSymbol() {
  const company = activeCompany.value;
  return {
    ticker: company?.stock_code || 'sentiment-kline',
    name: company?.stock_name || company?.name || 'K 线',
    pricePrecision: 2,
    volumePrecision: 0,
  };
}

/** A 股配色：红涨绿跌。 */
function ensureChart(): Chart | null {
  const el = klineChartEl.value;
  if (!el) return null;
  if (chart && chartBoundEl === el) return chart;
  if (chart && chartBoundEl !== el) { dispose(chartBoundEl!); chart = null; }
  const nextChart = init(el, {
    locale: 'zh-CN',
    formatter: { formatBigNumber: formatChineseBigNumber },
    styles: {
      candle: {
        bar: {
          upColor: '#f56c6c', downColor: '#67c23a',
          upBorderColor: '#f56c6c', downBorderColor: '#67c23a',
          upWickColor: '#f56c6c', downWickColor: '#67c23a',
        },
      },
      indicator: { bars: [{ upColor: '#f56c6c', downColor: '#67c23a', noChangeColor: '#888888' }] },
    },
  });
  if (!nextChart) return null;
  chart = nextChart;
  chartBoundEl = el;
  // klinecharts v10 只有在 symbol、period 都非空时才会执行 dataLoader。
  // 漏掉任意一个，数据即使已从接口返回也不会进入图表内部数据列表。
  nextChart.setSymbol(currentKlineSymbol());
  nextChart.setPeriod({ span: 1, type: 'day' });
  nextChart.setDataLoader({
    getBars: ({ callback }) => {
      callback(klineBars.map((b) => ({
        timestamp: new Date(`${b.date}T00:00:00+08:00`).getTime(),
        open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
      })));
    },
  });
  // 不指定 paneId 时 v10 会给每个指标新建空窗格；MA 应叠加在主图，VOL 单独成窗。
  nextChart.createIndicator({ name: 'MA', calcParams: [5, 10, 20], paneId: 'candle_pane' }, true);
  const volId = nextChart.createIndicator({ name: 'VOL', paneId: 'volume_pane' });
  if (volId) {
    const volumeIndicator = nextChart.getIndicators({ name: 'VOL', paneId: 'volume_pane' })[0];
    if (volumeIndicator) {
      // 内置 VOL 指标的标题写死为英文，复用它的图形样式回调，只替换中文标题。
      nextChart.overrideIndicator({
        name: 'VOL',
        paneId: 'volume_pane',
        shortName: '成交量',
        figures: volumeIndicator.figures.map((figure) => ({
          ...figure,
          title: KLINE_VOLUME_TITLES[figure.key] || figure.title,
        })),
      });
    }
    nextChart.setPaneOptions({ id: 'volume_pane', height: 80 });
  }
  return nextChart;
}

function destroyChart() {
  if (chart && chartBoundEl) dispose(chartBoundEl);
  chart = null;
  chartBoundEl = null;
}

async function updateKline() {
  await nextTick();
  const c = ensureChart();
  if (!c) return;
  klineBars.splice(0, klineBars.length, ...kline.value);
  const nextSymbol = currentKlineSymbol();
  const currentSymbol = c.getSymbol();
  if (currentSymbol?.ticker !== nextSymbol.ticker || currentSymbol?.name !== nextSymbol.name) {
    // setSymbol 内部会 resetData，切换企业时顺带刷新图表标题与数据。
    c.setSymbol(nextSymbol);
  } else {
    c.resetData();
  }
}

watch(kline, () => { void updateKline(); });

// ---------- ECharts 三图：只在「数据图表」tab 渲染（lazy pane 首次切到才有 DOM） ----------
const trendChartEl = ref<HTMLDivElement | null>(null);
const distChartEl = ref<HTMLDivElement | null>(null);
const rateChartEl = ref<HTMLDivElement | null>(null);
interface ChartSlot { el: HTMLDivElement | null; inst: EChartsType | null; }
const trendSlot: ChartSlot = { el: null, inst: null };
const distSlot: ChartSlot = { el: null, inst: null };
const rateSlot: ChartSlot = { el: null, inst: null };
let chartObserver: ResizeObserver | null = null;

/** 项目深色主题由 data-theme 属性驱动；echarts 是 canvas，读不到 CSS 变量，这里显式给一套色。 */
function isDarkTheme(): boolean {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

function ensureEChart(slot: ChartSlot, el: HTMLDivElement | null): EChartsType | null {
  if (!el) return null;
  if (slot.inst && slot.el === el) return slot.inst;
  if (slot.inst && slot.el !== el) { disposeEChart(slot.inst); slot.inst = null; }
  slot.inst = initEChart(el);
  slot.el = el;
  return slot.inst;
}

function renderCharts() {
  if (activeTab.value !== 'charts') return;
  void nextTick(() => {
    const dark = isDarkTheme();
    const configs: Array<[ChartSlot, HTMLDivElement | null, EChartsOption]> = [
      [trendSlot, trendChartEl.value, buildSentimentTrendOption(trend.value, dark)],
      [distSlot, distChartEl.value, buildSentimentDistributionOption(counts.value, dark)],
      [rateSlot, rateChartEl.value, buildSentimentRateOption(trend.value, dark)],
    ];
    for (const [slot, el, option] of configs) {
      const c = ensureEChart(slot, el);
      c?.setOption(option, { notMerge: true });
    }
    if (!chartObserver && typeof ResizeObserver !== 'undefined') {
      chartObserver = new ResizeObserver(() => {
        trendSlot.inst?.resize(); distSlot.inst?.resize(); rateSlot.inst?.resize();
      });
      for (const el of [trendChartEl.value, distChartEl.value, rateChartEl.value]) {
        if (el) chartObserver.observe(el);
      }
    }
    void updateKline();
  });
}

function destroyCharts() {
  chartObserver?.disconnect();
  chartObserver = null;
  for (const slot of [trendSlot, distSlot, rateSlot]) {
    if (slot.inst) { disposeEChart(slot.inst); slot.inst = null; }
    slot.el = null;
  }
}

watch([activeTab, trend, counts], renderCharts);
watch(activeTab, (tab) => {
  if (tab === 'records') void loadAnalysisRecords();
});
onBeforeUnmount(() => {
  destroyCharts();
  destroyChart();
  document.removeEventListener('yz:mobile-back', onSentimentMobileBack);
});

const klineRangeText = computed(() =>
  kline.value.length ? `${kline.value[0].date} ~ ${kline.value[kline.value.length - 1].date}（${kline.value.length} 根）` : '尚未加载 K 线区间，选择标的后重试');

/**
 * 文章点击：应用内正文阅读（复用资讯流同一条 /news/article 提取链路 + NewsArticleReader）。
 * ★ 2026-12-15 改版：不再走 chatStore.openBrowserUrl（聊天预览窗入口）——
 *   那条路在舆情页会把整个视图拽进当前办公会话（用户实报「点新闻跳到查邮箱的会话」）。
 * 保留 <a href> 供右键复制网址，click.prevent 拦掉默认外跳。
 */
const readerItem = ref<NewsItem | null>(null);
const readerRecord = ref<NewsRecord | null>(null);
const article = ref<NewsArticle | null>(null);
const articleLoading = ref(false);
const articleError = ref('');
const articleCache = new Map<string, NewsArticle>();
let articleRequestId = 0;

const sentimentRoute = useRoute();
const sentimentRouter = useRouter();

/** 舆情正文点击对应独立 URL 参数 ?read=，一级一级返回而不是整页退回菜单 */
function openArticle(item: NewsRecord): void {
  const readId = String(item.id || item.url);
  if (sentimentRoute.query.read === readId) {
    applyReaderRecord(item);
    return;
  }
  void sentimentRouter.push({
    path: sentimentRoute.path,
    query: { ...sentimentRoute.query, read: readId },
  });
}

function applyReaderRecord(item: NewsRecord): void {
  const url = /^https?:\/\//i.test(item.url) ? item.url : `https://${item.url}`;
  readerRecord.value = item;
  readerItem.value = {
    id: item.id, title: item.title, summary: item.summary, source: item.source,
    category: 'finance', categoryLabel: '舆情',
    publishedAt: item.published_at, url,
  };
  void openReader(readerItem.value);
}

function resetReader(): void {
  articleRequestId++;
  readerItem.value = null;
  readerRecord.value = null;
  article.value = null;
  articleError.value = '';
  articleLoading.value = false;
}

watch(() => sentimentRoute.query.read, (readId) => {
  if (!readId) {
    resetReader();
    return;
  }
  const target = records.value.find((r) => String(r.id || r.url) === String(readId));
  if (!target) {
    resetReader();
    return;
  }
  applyReaderRecord(target);
});

function onSentimentMobileBack(event: Event): void {
  if (!readerItem.value) return;
  event.preventDefault();
  closeReader();
}

async function openReader(item: NewsItem, force = false) {
  const requestId = ++articleRequestId;
  if (!force && articleCache.has(item.url)) {
    article.value = articleCache.get(item.url)!;
    articleError.value = '';
    articleLoading.value = false;
    return;
  }
  article.value = null;
  articleError.value = '';
  articleLoading.value = true;
  try {
    const result = await api.get<NewsArticle>(
      `/news/article?url=${encodeURIComponent(item.url)}${force ? '&refresh=1' : ''}`,
    );
    if (requestId !== articleRequestId) return;
    const next = dataOrThrow(result as ApiResult<NewsArticle>);
    articleCache.set(item.url, next);
    article.value = next;
  } catch (error) {
    if (requestId !== articleRequestId) return;
    articleError.value = error instanceof Error ? error.message : '正文加载失败';
  } finally {
    if (requestId === articleRequestId) articleLoading.value = false;
  }
}

function closeReader() {
  if (sentimentRoute.query.read) {
    const st = window.history.state as { back?: string | null } | null;
    if (st?.back) {
      sentimentRouter.back();
      return;
    }
    const { read: _read, ...query } = sentimentRoute.query;
    void sentimentRouter.replace({ path: sentimentRoute.path, query });
    return;
  }
  resetReader();
}

function sentimentLabel(s: string) {
  return s === 'positive' ? '积极' : s === 'negative' ? '消极' : '中性';
}
function sentimentTagType(s: string) {
  return s === 'positive' ? 'success' : s === 'negative' ? 'danger' : 'info';
}
const readerInsight = computed(() => {
  const item = readerRecord.value;
  if (!item) return null;
  const tone = item.sentiment === 'positive'
    ? 'positive' as const
    : item.sentiment === 'negative'
      ? 'negative' as const
      : 'neutral' as const;
  const score = Number(item.score);
  return {
    sentimentLabel: sentimentLabel(item.sentiment),
    tone,
    methodLabel: item.method === 'llm' ? '大模型识别' : '规则分类',
    scoreLabel: Number.isFinite(score) ? (score > 0 ? `+${score}` : String(score)) : '',
    companies: item.companies || [],
  };
});
function formatTime(ts: number) {
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

type ApiResult<T> = { data: T } | { error: string; status?: number };
function dataOrThrow<T>(result: ApiResult<T>): T {
  if ('error' in result) throw new Error(result.error);
  return result.data;
}

async function loadCompanies() {
  companies.value = dataOrThrow(await api.get<Company[]>('/sentiment/companies'));
  if (activeCompanyId.value && !companies.value.some((item) => item.id === activeCompanyId.value)) {
    activeCompanyId.value = '';
  }
}

async function loadCountsAndTrend() {
  const cid = activeCompanyId.value || undefined;
  const query = cid ? `?companyId=${encodeURIComponent(cid)}` : '';
  const result = dataOrThrow(await api.get<{ trend: TrendPoint[]; counts: SentimentCounts }>(`/sentiment/trend${query}`));
  trend.value = result?.trend || [];
  counts.value = result?.counts || { positive: 0, neutral: 0, negative: 0 };
}

async function reloadRecords() {
  const params = new URLSearchParams();
  if (activeCompanyId.value) params.set('companyId', activeCompanyId.value);
  if (filterSentiment.value) params.set('sentiment', filterSentiment.value);
  const result = dataOrThrow(await api.get<NewsRecord[]>(`/sentiment/news?${params.toString()}`));
  records.value = result || [];
}

async function loadKline() {
  clearKlineAnalysis();
  const companyId = activeCompanyId.value;
  const requestId = ++klineRequestId;
  kline.value = [];
  if (!activeCompany.value?.is_listed) {
    klineLoading.value = false;
    return;
  }
  klineLoading.value = true;
  try {
    const result = dataOrThrow(await api.get<KlineBar[]>(
      `/sentiment/kline?companyId=${encodeURIComponent(companyId)}&_=${Date.now()}`,
    ));
    if (requestId !== klineRequestId || activeCompanyId.value !== companyId) return;
    kline.value = result || [];
  } catch (error) {
    if (requestId === klineRequestId) kline.value = [];
    throw error;
  } finally {
    if (requestId === klineRequestId) klineLoading.value = false;
  }
}

async function runKlineAnalysis() {
  const company = activeCompany.value;
  if (!company) return;
  const requestId = ++analysisRequestId;
  analysisLoading.value = true;
  analysisError.value = '';
  klineAnalysis.value = null;
  try {
    const result = dataOrThrow(await api.post<KlineAnalysis>(
      `/sentiment/companies/${encodeURIComponent(company.id)}/analyze`,
    ));
    if (requestId !== analysisRequestId || activeCompanyId.value !== company.id) return;
    klineAnalysis.value = result;
    void loadAnalysisRecords();
  } catch (error: any) {
    if (requestId !== analysisRequestId || activeCompanyId.value !== company.id) return;
    analysisError.value = error?.message || '综合研判生成失败';
  } finally {
    if (requestId === analysisRequestId) analysisLoading.value = false;
  }
}

async function loadAnalysisRecords() {
  analysisRecordsLoading.value = true;
  try {
    const result = dataOrThrow(await api.get<SavedKlineAnalysis[]>(`/sentiment/analysis?limit=100&_=${Date.now()}`));
    analysisRecords.value = result || [];
  } catch (error: any) {
    ElMessage.error(error?.message || '分析记录加载失败');
  } finally {
    analysisRecordsLoading.value = false;
  }
}

function openAnalysisRecord(record: SavedKlineAnalysis) {
  analysisRecordDetail.value = record;
  showAnalysisRecord.value = true;
}

function openBatchAnalysis() {
  if (batchRunning.value) {
    showBatchAnalysis.value = true;
    return;
  }
  batchSelectedIds.value = activeCompany.value?.is_listed && activeCompany.value.stock_code
    ? [activeCompany.value.id]
    : [];
  batchTotal.value = 0;
  batchCompleted.value = 0;
  batchFailed.value = 0;
  batchCurrentName.value = '';
  showBatchAnalysis.value = true;
}

function toggleAllBatchCompanies(checked: string | number | boolean) {
  batchSelectedIds.value = checked ? analyzableCompanies.value.map((c) => c.id) : [];
}

function selectAllBatchCompanies() {
  batchSelectedIds.value = analyzableCompanies.value.map((c) => c.id);
}

function clearBatchCompanies() {
  batchSelectedIds.value = [];
}

async function runBatchAnalysis() {
  const selected = new Set(batchSelectedIds.value);
  const targets = analyzableCompanies.value.filter((c) => selected.has(c.id));
  if (!targets.length || batchRunning.value) return;

  batchRunning.value = true;
  batchTotal.value = targets.length;
  batchCompleted.value = 0;
  batchFailed.value = 0;
  batchCurrentName.value = '';
  let cursor = 0;
  const succeeded: KlineAnalysis[] = [];
  const failures: string[] = [];

  const worker = async () => {
    while (true) {
      const index = cursor++;
      if (index >= targets.length) return;
      const company = targets[index];
      batchCurrentName.value = company.stock_name || company.name;
      try {
        const result = dataOrThrow(await api.post<KlineAnalysis>(
          `/sentiment/companies/${encodeURIComponent(company.id)}/analyze`,
        ));
        succeeded.push(result);
        batchCompleted.value += 1;
        if (result.companyId === activeCompanyId.value) klineAnalysis.value = result;
      } catch (error: any) {
        batchFailed.value += 1;
        failures.push(`${company.name}: ${error?.message || '分析失败'}`);
      }
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(2, targets.length) }, () => worker()),
    );
    await loadAnalysisRecords();
    if (succeeded.length) {
      ElMessage.success(`批量分析完成：成功 ${succeeded.length} 家，失败 ${failures.length} 家`);
      showBatchAnalysis.value = false;
      activeTab.value = 'records';
    } else {
      ElMessage.error(`批量分析失败：${failures[0] || '没有可用结果'}`);
    }
  } finally {
    batchRunning.value = false;
    batchCurrentName.value = '';
  }
}

async function refreshCompanyData(c: Company, silent = false) {
  if (refreshingCompanyId.value) return null;
  refreshingCompanyId.value = c.id;
  try {
    const summary = dataOrThrow<any>(await api.post(`/sentiment/companies/${encodeURIComponent(c.id)}/refresh`));
    await loadCompanies();
    await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
    if (!silent) {
      ElMessage.success(`已刷新：关联 ${summary?.records || 0} 条舆情，同步 ${summary?.klineSynced || 0} 家 K 线`);
    }
    return summary;
  } catch (error: any) {
    if (!silent) ElMessage.error(error?.message || '刷新失败');
    return null;
  } finally {
    refreshingCompanyId.value = '';
  }
}

async function selectCompany(c: Company) {
  const next = activeCompanyId.value === c.id ? '' : c.id;
  activeCompanyId.value = next;
  if (!next) {
    kline.value = [];
    await Promise.all([reloadRecords(), loadCountsAndTrend()]);
    return;
  }
  const total = c.counts.positive + c.counts.neutral + c.counts.negative;
  const klineStale = c.is_listed && (
    !c.kline_synced_at || Date.now() - c.kline_synced_at > 4 * 60 * 60_000
  );
  if (total === 0 || klineStale) {
    await refreshCompanyData(c, true);
  }
  await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
}
async function clearCompanySelection() {
  if (!activeCompanyId.value) return;
  activeCompanyId.value = '';
  kline.value = [];
  await Promise.all([reloadRecords(), loadCountsAndTrend()]);
}

async function runIngest(showFeedback: boolean | MouseEvent = true) {
  const notify = showFeedback !== false;
  ingesting.value = true;
  try {
    const s = dataOrThrow(await api.post('/sentiment/ingest'));
    if (notify) {
      ElMessage.success(`采集完成：新增 ${s.newNews} 条，关联 ${s.records} 条企业舆情，同步 ${s.klineSynced} 家 K 线`);
    }
    await loadCompanies();
    await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
  } catch (error: any) {
    if (notify) ElMessage.error(error?.message || '采集失败');
  } finally {
    ingesting.value = false;
  }
}

async function syncKlineFor(c: Company) {
  await refreshCompanyData(c);
}

function resetAddForm() {
  addForm.value = {
    name: '',
    stockCode: '',
    aliases: '',
    matchedName: '',
    selectedName: '',
  };
}

function openAdd() {
  resetAddForm();
  showAdd.value = true;
}

function closeAddDialog() {
  showAdd.value = false;
  resetAddForm();
}

async function queryCompanySuggestions(queryString: string, cb: (items: CompanySuggestion[]) => void) {
  const query = queryString.trim();
  if (!query) {
    cb([]);
    return;
  }
  const result = await api.get<Array<{ code: string; name: string; market: string }>>(
    `/news/quote/search?q=${encodeURIComponent(query)}`,
  );
  if ('error' in result) {
    cb([]);
    return;
  }
  cb((result.data || []).map((item) => ({
    value: item.name,
    name: item.name,
    code: item.code,
    market: item.market,
  })));
}

function selectCompanySuggestion(item: CompanySuggestion) {
  addForm.value.name = item.value;
  addForm.value.stockCode = item.code;
  addForm.value.matchedName = item.name;
  addForm.value.selectedName = item.name;
}

function onAddNameInput(value: string) {
  if (addForm.value.matchedName && value !== addForm.value.selectedName) {
    clearCompanyMatch();
  }
}

function clearCompanyMatch() {
  addForm.value.stockCode = '';
  addForm.value.matchedName = '';
  addForm.value.selectedName = '';
}

async function removeCompany(c: Company) {
  const confirmed = await ElMessageBox.confirm(
    `确定删除企业「${c.name}」吗？该企业的舆情关联和 K 线缓存会一并删除，原始资讯不会删除。`,
    '删除企业',
    {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    },
  ).catch(() => false);
  if (!confirmed) return;
  const result = await api.delete(`/sentiment/companies/${encodeURIComponent(c.id)}`);
  if ('error' in result) {
    ElMessage.error(result.error || '删除失败');
    return;
  }
  const wasActive = activeCompanyId.value === c.id;
  ElMessage.success(`企业「${c.name}」已删除`);
  await loadCompanies();
  if (wasActive) {
    activeCompanyId.value = '';
    kline.value = [];
  }
  await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
}

async function submitAdd() {
  if (!addForm.value.name.trim()) { ElMessage.warning('请填写企业名称'); return; }
  adding.value = true;
  try {
    const created = dataOrThrow<any>(await api.post('/sentiment/companies', {
      name: addForm.value.name.trim(),
      stockCode: addForm.value.stockCode.trim() || undefined,
      aliases: addForm.value.aliases.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    }));
    const company = created as Company & {
      backfill?: { records?: number; klineSynced?: number; newNews?: number };
      backfillError?: string;
    };
    const matched = company.is_listed
      ? `，已匹配 ${company.stock_name || company.stock_code}（${company.stock_code}）`
      : '';
    const synced = company.backfill
      ? `，关联 ${company.backfill.records || 0} 条舆情，同步 ${company.backfill.klineSynced || 0} 家 K 线`
      : '';
    ElMessage.success(`企业「${company.name}」已添加${matched}${synced}`);
    if (company.backfillError) ElMessage.warning(`企业已保存，但自动抓取暂未完成：${company.backfillError}`);
    closeAddDialog();
    await loadCompanies();
    activeCompanyId.value = company.id;
    await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
  } catch (error: any) {
    ElMessage.error(error?.message || '添加失败');
  } finally {
    adding.value = false;
  }
}

onMounted(async () => {
  document.addEventListener('yz:mobile-back', onSentimentMobileBack);
  await loadCompanies();
  await Promise.all([reloadRecords(), loadCountsAndTrend(), loadKline()]);
  if (!records.value.length && companies.value.length) void runIngest(false);
});
</script>

<style scoped>
.sentiment-page { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.sentiment-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 16px 6px; }
.sentiment-heading { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.sentiment-header h2 { margin: 0; font-size: 16px; white-space: nowrap; }
.sentiment-sub { color: var(--text-secondary, #888); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sentiment-actions { flex: none; display: flex; gap: 6px; }
.sentiment-body { display: flex; flex: 1; min-height: 0; gap: 12px; padding: 8px 20px 20px; }
.sentiment-sidebar { width: 220px; flex-shrink: 0; border-right: 1px solid var(--border-color, #e5e5e5); padding-right: 12px; overflow-y: auto; }
.sentiment-main { flex: 1; min-width: 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.sentiment-tabs { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.sentiment-tabs :deep(.el-tabs__header) { flex: none; margin: 0 0 10px; }
.sentiment-tabs :deep(.el-tabs__content) { flex: 1; min-height: 0; overflow-y: auto; }
.sentiment-tabs :deep(.el-tab-pane) { height: 100%; }
.sentiment-list-pane, .sentiment-charts-pane, .sentiment-records-pane { display: flex; flex-direction: column; gap: 14px; padding-bottom: 8px; }
.sentiment-panel-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.sentiment-company-list { display: flex; flex-direction: column; gap: 6px; }
.sentiment-company-item { position: relative; padding: 8px 34px 8px 10px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; }
.sentiment-company-all {
  width: 100%;
  padding: 8px 10px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
}
.sentiment-company-all .sentiment-company-counts { display: block; }
.sentiment-company-item:hover { background: var(--hover-bg, #f5f5f5); }
.sentiment-company-item.active { background: var(--el-color-primary-light-9, #ecf5ff); border-color: var(--el-color-primary-light-7, #d9ecff); }
.sentiment-company-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; }
.sentiment-company-counts { font-size: 12px; margin-top: 2px; color: var(--text-secondary, #888); }
.sentiment-company-delete {
  position: absolute;
  top: 50%;
  right: 5px;
  display: grid;
  width: 26px;
  height: 26px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary, #999);
  cursor: pointer;
  transform: translateY(-50%);
  opacity: 0.6;
}
.sentiment-company-delete:hover {
  background: var(--el-color-danger-light-9, #fef0f0);
  color: var(--el-color-danger, #f56c6c);
  opacity: 1;
}
.sentiment-suggest {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}
.sentiment-suggest strong { font-size: 13px; font-weight: 600; }
.sentiment-suggest span { flex: none; color: var(--text-secondary, #999); font-size: 11px; }
.sentiment-match-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 22px;
  margin-top: 5px;
  font-size: 12px;
}
.sentiment-match-ok { color: var(--el-color-success, #67c23a); }
.sentiment-match-hint { color: var(--text-secondary, #999); }
.cnt-pos { color: var(--el-color-success, #67c23a); }
.cnt-neg { color: var(--el-color-danger, #f56c6c); }
.sentiment-empty { color: var(--text-secondary, #999); font-size: 13px; padding: 16px 0; text-align: center; }
.sentiment-summary-bar { display: flex; align-items: center; justify-content: space-between; }
.sentiment-summary-counts { font-size: 13px; color: var(--text-secondary, #888); display: flex; gap: 12px; }
.sentiment-filter { display: flex; align-items: center; gap: 8px; }
.sentiment-filter-label { font-size: 13px; color: var(--text-secondary, #888); }
.sentiment-summary-counts b { font-weight: 700; }
.sentiment-chart-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px 14px; background: var(--el-bg-color, #fff); }
.sentiment-chart-tip { float: right; font-size: 11px; font-weight: 400; color: var(--text-secondary, #999); }
.sentiment-chart { width: 100%; }
.sentiment-chart-trend { height: 320px; }
.sentiment-chart-grid { display: grid; grid-template-columns: minmax(280px, 0.9fr) minmax(340px, 1.1fr); gap: 14px; }
.sentiment-chart-pie, .sentiment-chart-rate { height: 270px; }
.sentiment-chart-empty { height: 100%; display: grid; place-items: center; font-size: 13px; color: var(--text-secondary, #999); }
.sentiment-kline-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px; background: var(--el-bg-color, #fff); }
.sentiment-unlisted-note {
  margin-top: 8px;
  padding: 12px;
  border-radius: 6px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--text-secondary, #777);
  font-size: 12.5px;
  line-height: 1.65;
}
.sentiment-kline-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.sentiment-kline-identity { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.sentiment-kline-stock-name { color: var(--text-secondary, #666); font-size: 13px; font-weight: 500; }
.sentiment-kline-identity code {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-color-primary, #409eff);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-weight: 500;
}
.sentiment-kline-actions { display: flex; align-items: center; gap: 6px; flex: none; }
.sentiment-kline-actions .el-button + .el-button { margin-left: 0; }
.sentiment-kline-chart-wrap { position: relative; }
.sentiment-kline-chart { width: 100%; height: 360px; }
.sentiment-kline-loading {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--el-bg-color, #fff) 80%, transparent);
  color: var(--text-secondary, #888);
  font-size: 13px;
  pointer-events: none;
}
.sentiment-kline-range { font-size: 12px; color: var(--text-secondary, #999); margin-top: 6px; }
.sentiment-analysis-card { border: 1px solid var(--border-color, #e5e5e5); border-radius: 10px; padding: 12px 14px; background: var(--el-bg-color, #fff); }
.sentiment-analysis-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.sentiment-analysis-head .sentiment-panel-title { margin-bottom: 0; }
.sentiment-analysis-note {
  flex: none;
  padding: 1px 8px;
  border: 1px solid rgba(230, 162, 60, 0.35);
  border-radius: 999px;
  background: rgba(230, 162, 60, 0.08);
  color: var(--el-color-warning, #e6a23c);
  font-size: 11px;
}
.sentiment-analysis-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 58px;
  color: var(--text-secondary, #888);
  font-size: 13px;
}
.sentiment-analysis-state.is-error { color: var(--el-color-danger, #f56c6c); }
.sentiment-analysis-tags { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.sentiment-bias-badge { padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.sentiment-bias-badge.bias-bullish { color: #f56c6c; background: rgba(245, 108, 108, 0.12); }
.sentiment-bias-badge.bias-neutral { color: #606266; background: rgba(144, 147, 153, 0.14); }
.sentiment-bias-badge.bias-bearish { color: #67c23a; background: rgba(103, 194, 58, 0.13); }
.sentiment-analysis-confidence,
.sentiment-analysis-asof { color: var(--text-secondary, #888); font-size: 12px; }
.sentiment-analysis-summary { margin: 10px 0 0; color: var(--color-text); font-size: 14px; line-height: 1.7; }
.sentiment-analysis-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  margin: 12px 0;
  padding: 10px 0;
  border-top: 1px solid var(--border-color, #ebeef5);
  border-bottom: 1px solid var(--border-color, #ebeef5);
}
.sentiment-analysis-metrics span { display: inline-flex; align-items: baseline; gap: 6px; }
.sentiment-analysis-metrics em { color: var(--text-secondary, #999); font-size: 11.5px; font-style: normal; }
.sentiment-analysis-metrics b { color: var(--color-text); font-size: 13px; font-variant-numeric: tabular-nums; }
.sentiment-analysis-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; }
.sentiment-analysis-label { margin-bottom: 5px; color: var(--color-text); font-size: 12px; font-weight: 600; }
.sentiment-analysis-columns ul { margin: 0; padding-left: 18px; color: var(--text-secondary, #666); font-size: 12.5px; line-height: 1.65; }
.sentiment-analysis-columns li + li { margin-top: 3px; }
.sentiment-analysis-web { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border-color, #ebeef5); }
.sentiment-analysis-web-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sentiment-analysis-web-status { color: var(--text-secondary, #999); font-size: 11.5px; font-weight: 400; }
.sentiment-analysis-web ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.sentiment-analysis-web li { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.sentiment-analysis-web a {
  min-width: 0;
  overflow: hidden;
  color: var(--el-color-primary, #409eff);
  font-size: 12.5px;
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sentiment-analysis-web a:hover { text-decoration: underline; }
.sentiment-analysis-web li > span { flex: none; color: var(--text-secondary, #999); font-size: 11.5px; }
.sentiment-analysis-web-empty { color: var(--text-secondary, #999); font-size: 12px; }
.sentiment-analysis-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  color: var(--text-secondary, #999);
  font-size: 11.5px;
}
.sentiment-analysis-disclaimer {
  margin: 8px 0 0;
  padding-top: 8px;
  border-top: 1px dashed var(--border-color, #e5e5e5);
  color: var(--text-secondary, #999);
  font-size: 11.5px;
  line-height: 1.55;
}
.sentiment-records-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sentiment-records-title { color: var(--color-text); font-size: 14px; font-weight: 600; }
.sentiment-records-title span { margin-left: 6px; color: var(--text-secondary, #999); font-size: 12px; font-weight: 400; }
.sentiment-records-list { display: flex; flex-direction: column; gap: 10px; }
.sentiment-record-item {
  padding: 12px 14px;
  border: 1px solid var(--border-color, #e5e5e5);
  border-radius: 10px;
  background: var(--el-bg-color, #fff);
}
.sentiment-record-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sentiment-record-identity { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.sentiment-record-identity strong { color: var(--color-text); font-size: 14px; }
.sentiment-record-identity span { color: var(--text-secondary, #888); font-size: 12px; }
.sentiment-record-identity code,
.sentiment-record-detail-identity code {
  padding: 0 5px;
  border-radius: 4px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-color-primary, #409eff);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.sentiment-record-summary { margin: 8px 0 0; color: var(--color-text); font-size: 13px; line-height: 1.65; }
.sentiment-record-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
  color: var(--text-secondary, #999);
  font-size: 11.5px;
}
.sentiment-record-meta .el-button { margin-left: auto; }
.batch-analysis-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.batch-analysis-toolbar > span { color: var(--text-secondary, #888); font-size: 12px; }
.batch-analysis-toolbar .el-button { margin-left: 0; }
.batch-company-list {
  max-height: 360px;
  margin-top: 10px;
  padding: 8px 10px;
  overflow-y: auto;
  border: 1px solid var(--border-color, #e5e5e5);
  border-radius: 8px;
}
.batch-company-list :deep(.el-checkbox-group) { display: flex; flex-direction: column; gap: 3px; }
.batch-company-list :deep(.el-checkbox) {
  display: flex;
  width: 100%;
  height: auto;
  margin: 0;
  padding: 7px 6px;
  border-radius: 6px;
}
.batch-company-list :deep(.el-checkbox:hover) { background: var(--hover-bg, #f5f5f5); }
.batch-company-list :deep(.el-checkbox__label) { display: flex; align-items: center; gap: 8px; min-width: 0; width: 100%; }
.batch-company-name { color: var(--color-text); font-size: 13px; font-weight: 500; }
.batch-company-stock { color: var(--text-secondary, #888); font-size: 12px; }
.batch-company-item code {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--el-fill-color-light, #f5f7fa);
  color: var(--el-color-primary, #409eff);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.batch-analysis-progress { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; color: var(--text-secondary, #888); font-size: 12px; }
.sentiment-record-detail-identity { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-top: 10px; }
.sentiment-record-detail-identity strong { color: var(--color-text); font-size: 15px; }
.sentiment-record-detail-identity span { color: var(--text-secondary, #888); font-size: 12px; }
.sentiment-news-list { display: flex; flex-direction: column; gap: 10px; }
.sentiment-news-item { padding: 10px 12px; border: 1px solid var(--border-color, #eee); border-radius: 10px; background: var(--el-bg-color, #fff); }
.sentiment-news-head { display: flex; align-items: center; gap: 8px; }
.sentiment-news-title { flex: 1; min-width: 0; color: inherit; text-decoration: none; font-size: 14px; font-weight: 500; }
.sentiment-news-title:hover { color: var(--el-color-primary, #409eff); }
.sentiment-saved { flex: none; font-size: 11px; color: var(--el-color-success, #67c23a); background: var(--el-color-success-light-9, #f0f9eb); border-radius: 999px; padding: 1px 7px; }
.sentiment-news-summary { margin: 6px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--text-secondary, #888); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.sentiment-news-meta { font-size: 12px; color: var(--text-secondary, #999); margin-top: 4px; }
.sentiment-news-entities { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 7px; }
.sentiment-news-entities-label { margin-right: 2px; color: var(--text-secondary, #999); font-size: 11px; }
.sentiment-news-entity {
  padding: 2px 7px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary, #409eff) 28%, var(--border-color, #e5e5e5));
  border-radius: 5px;
  background: color-mix(in srgb, var(--el-color-primary, #409eff) 7%, transparent);
  color: var(--color-text, inherit);
  font-size: 11px;
  line-height: 1.35;
}
.sentiment-method-tag { flex: none; }

/* ===== 移动端适配（≤768px）：企业档案改横向滑动 chips，头部按钮换行，留白收紧 ===== */
@media (max-width: 768px) {
  .sentiment-header {
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 8px 12px 4px;
  }
  .sentiment-heading { flex: 1 1 100%; }
  .sentiment-header h2 { font-size: 15px; }
  .sentiment-sub { font-size: 11px; }
  .sentiment-actions { display: flex; gap: 6px; width: 100%; }
  .sentiment-actions .el-button { flex: 1; margin: 0; padding: 0 6px; }

  .sentiment-body { flex-direction: column; padding: 6px 14px 16px; gap: 10px; }

  /* 企业档案：竖列表 → 横向滑动的紧凑 chips，选中态高亮，占一行高度；
     吸顶跟随滚动，长列表浏览舆情时随时可切换企业 */
  .sentiment-sidebar {
    width: 100%;
    border-right: none;
    padding-right: 0;
    overflow: visible;
    position: sticky;
    top: 0;
    z-index: 5;
    background: var(--bg-color, var(--el-bg-color, #fff));
    margin: -2px -2px 0;
    padding: 2px;
  }
  .sentiment-panel-title { font-size: 13px; margin-bottom: 6px; }
  .sentiment-company-list {
    flex-direction: row;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
    gap: 8px;
    padding-bottom: 4px;
  }
  .sentiment-company-item {
    flex: 0 0 auto;
    scroll-snap-align: start;
    padding: 6px 30px 6px 12px;
    border: 1px solid var(--border-color, #e5e5e5);
    border-radius: 999px;
    min-width: 108px;
    text-align: center;
  }
  .sentiment-company-all {
    min-width: 94px;
    padding: 6px 12px;
  }
  .sentiment-company-all .sentiment-company-name,
  .sentiment-company-all .sentiment-company-counts { justify-content: center; }
  .sentiment-company-delete { right: 4px; opacity: 0.75; }
  .sentiment-company-item.active {
    background: var(--el-color-primary-light-9, #ecf5ff);
    border-color: var(--el-color-primary-light-7, #d9ecff);
  }
  .sentiment-company-name { justify-content: center; font-size: 13px; }
  .sentiment-company-counts { justify-content: center; gap: 6px; }
  .sentiment-company-counts span { margin: 0; }
  .sentiment-empty { padding: 10px 0; text-align: left; }

  /* 主区：筛选条允许换行，计数收紧 */
  .sentiment-summary-bar { flex-wrap: wrap; gap: 8px; }
  .sentiment-summary-counts { gap: 8px; font-size: 12px; flex-wrap: wrap; }
  .sentiment-chart-grid { grid-template-columns: 1fr; }
  .sentiment-chart-trend { height: 300px; }
  .sentiment-chart-pie, .sentiment-chart-rate { height: 260px; }
  .sentiment-chart-tip { display: none; }

  /* K 线卡片：高度压到适合手机竖屏，卡片留白收紧 */
  .sentiment-kline-card { padding: 10px; }
  .sentiment-kline-chart { height: 260px; }
  .sentiment-kline-range { margin-top: 4px; }
  .sentiment-kline-actions { flex-wrap: wrap; }
  .sentiment-analysis-card { padding: 10px; }
  .sentiment-analysis-columns { grid-template-columns: 1fr; gap: 10px; }
  .sentiment-analysis-metrics { gap: 8px 14px; }
  .sentiment-analysis-foot { align-items: flex-start; flex-direction: column; gap: 3px; }
  .sentiment-analysis-web li { align-items: flex-start; flex-direction: column; gap: 2px; }
  .sentiment-analysis-web a { width: 100%; }
  .batch-company-stock { display: none; }
  .batch-company-item code { font-size: 10px; }
  .sentiment-record-meta .el-button { margin-left: 0; }

  .sentiment-news-item { padding: 10px; }
  .sentiment-news-head { align-items: flex-start; }
  .sentiment-news-title { font-size: 13.5px; line-height: 1.45; word-break: break-word; }
  .sentiment-news-list { gap: 8px; }

  /* 触屏底部安全区：避免内容被手势条/底部导航遮住 */
  .sentiment-body { padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px)); }
}

/* 超窄屏（≤420px）：头部动作按钮收紧为紧凑小按钮，副标题隐藏省高度 */
@media (max-width: 420px) {
  .sentiment-header h2 { font-size: 15px; }
  .sentiment-sub { display: none; }
  .sentiment-actions .el-button { font-size: 12px; padding: 0 6px; }
}

/* ===== 应用内正文阅读覆盖层（Teleport 到 body）：与资讯流移动端阅读器同款定位 ===== */
.sentiment-reader-overlay {
  position: fixed;
  inset: 0;
  z-index: 3200;
  display: flex;
  overflow: hidden;
  background: var(--color-surface);
}
.sentiment-reader-overlay :deep(.news-reader) { width: 100%; min-height: 0; }
.sentiment-reader-overlay :deep(.news-reader-back) { display: inline-flex; }
@media (max-width: 900px) {
  .sentiment-reader-overlay {
    inset: 0 0 calc(var(--mobile-tabbar-h, 60px) + env(safe-area-inset-bottom, 0px)) 0;
  }
}
</style>
