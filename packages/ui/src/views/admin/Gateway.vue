<template>
  <div class="gateway-admin">
    <div class="page-head">
      <div>
        <h2>模型网关</h2>
        <p>统一管理 API 客户、独立令牌、上游成本与客户售价。所有已接入平台共用这一套账本。</p>
      </div>
      <div class="endpoint">
        <span>Base URL</span>
        <code>{{ endpoint }}</code>
        <el-button text :icon="Copy" aria-label="复制网关地址" @click="copy(endpoint)" />
      </div>
    </div>

    <el-tabs v-model="tab">
      <el-tab-pane label="API 客户与令牌" name="accounts">
        <div class="toolbar">
          <div class="summary">
            <span>{{ accounts.length }} 个客户</span>
            <span>可用余额 {{ money(summary.available) }}</span>
            <span>已消费 {{ money(summary.spent) }}</span>
            <span v-if="contractorSavings" data-contractor-savings>
              分包节省估算 {{ money(contractorSavings.savedCny) }}
              <small>（子任务 {{ contractorSavings.subAgentCalls }} 次 / {{ shortNumber(contractorSavings.subAgentTokens) }} tokens，对比主模型估算 {{ money(contractorSavings.hypotheticalCny) }}）</small>
            </span>
          </div>
          <el-button type="primary" :icon="Plus" @click="openAccountCreate">新建 API 客户</el-button>
        </div>

        <el-table :data="accounts" v-loading="loading" border stripe>
          <el-table-column label="客户" min-width="180">
            <template #default="{ row }">
              <div class="primary-cell">{{ row.name }}</div>
              <div class="sub-cell">{{ row.notes || '未填写备注' }}</div>
            </template>
          </el-table-column>
          <el-table-column label="余额" min-width="190">
            <template #default="{ row }">
              <div class="primary-cell">{{ money(row.availableCny) }} 可用</div>
              <div class="sub-cell">余额 {{ money(row.balanceCny) }} · 冻结 {{ money(row.reservedCny) }}</div>
            </template>
          </el-table-column>
          <el-table-column label="累计消费" min-width="160">
            <template #default="{ row }">
              <div class="primary-cell">{{ money(row.totalSpentCny) }}</div>
              <div class="sub-cell">成本 {{ money(row.usage?.upstreamCostCny || 0) }}</div>
            </template>
          </el-table-column>
          <el-table-column label="请求 / Token" min-width="150">
            <template #default="{ row }">
              <div>{{ shortNumber(row.usage?.requests || 0) }} 次</div>
              <div class="sub-cell">{{ shortNumber(row.usage?.tokens || 0) }} tokens</div>
            </template>
          </el-table-column>
          <el-table-column label="密钥" width="90">
            <template #default="{ row }">{{ row.keyCount || 0 }} 把</template>
          </el-table-column>
          <el-table-column label="状态" width="92">
            <template #default="{ row }">
              <el-tag :type="row.status === 'active' ? 'success' : 'info'" size="small">
                {{ row.status === 'active' ? '启用' : '停用' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="320" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openAdjust(row)">充值 / 扣减</el-button>
              <el-button link type="primary" @click="openKeys(row)">令牌</el-button>
              <el-button link @click="openEntries(row)">流水</el-button>
              <el-button link @click="openAccountEdit(row)">编辑</el-button>
              <el-button link type="danger" @click="removeAccount(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane label="模型价格" name="pricing">
        <div class="toolbar">
          <div class="summary">
            <span>{{ prices.length }} 条价格</span>
            <span>平台级价格优先，未配置时使用全局价格</span>
          </div>
          <div class="toolbar-actions">
            <el-button :icon="RefreshCw" @click="openPriceSync">同步官方价</el-button>
            <el-button type="primary" :icon="Plus" @click="openPriceCreate">新增价格</el-button>
          </div>
        </div>

        <el-table :data="prices" v-loading="loading" border stripe>
          <el-table-column label="范围" width="170">
            <template #default="{ row }">
              <el-tag size="small" :type="row.platformId === '*' ? 'warning' : 'primary'">
                {{ platformLabel(row.platformId) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="modelId" label="模型" min-width="210" />
          <el-table-column label="客户售价" min-width="250">
            <template #default="{ row }">
              <div v-for="line in pricingLines(row.salePricing)" :key="line" class="price-line">{{ line }}</div>
            </template>
          </el-table-column>
          <el-table-column label="上游成本" min-width="230">
            <template #default="{ row }">
              <template v-if="row.costPricing">
                <div v-for="line in pricingLines(row.costPricing)" :key="line" class="price-line">{{ line }}</div>
              </template>
              <span v-else class="sub-cell">沿用模型配置 / 内置参考价</span>
            </template>
          </el-table-column>
          <el-table-column label="更新时间" width="170">
            <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="140" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openPriceEdit(row)">编辑</el-button>
              <el-button link type="danger" @click="removePrice(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="accountDialog" :title="accountEditing ? '编辑 API 客户' : '新建 API 客户'" width="500px">
      <el-form label-width="96px">
        <el-form-item label="客户名称">
          <el-input v-model="accountForm.name" maxlength="100" placeholder="例如：研发一组 / 外部客户 A" />
        </el-form-item>
        <el-form-item v-if="!accountEditing" label="初始余额">
          <el-input-number v-model="accountForm.balanceCny" :min="0" :precision="2" :controls="false" style="width: 100%" />
        </el-form-item>
        <el-form-item label="余额闸">
          <el-switch v-model="accountForm.enforceBalance" />
          <span class="form-hint">开启后余额不足会直接拒绝模型请求</span>
        </el-form-item>
        <el-form-item label="状态">
          <el-radio-group v-model="accountForm.status">
            <el-radio-button value="active">启用</el-radio-button>
            <el-radio-button value="disabled">停用</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="accountForm.notes" type="textarea" :rows="3" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="accountDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveAccount">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="adjustDialog" title="充值 / 扣减余额" width="460px">
      <div class="dialog-context">{{ adjustAccountRow?.name }} · 当前余额 {{ money(adjustAccountRow?.balanceCny || 0) }}</div>
      <el-form label-width="84px">
        <el-form-item label="金额">
          <el-input-number v-model="adjustForm.amountCny" :precision="2" :step="10" :controls="false" style="width: 100%" />
          <span class="form-hint">正数充值，负数扣减；扣减不能动用已冻结金额</span>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="adjustForm.note" maxlength="200" placeholder="例如：对公转账 / 月度结算" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="adjustDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveAdjust">确认</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="entriesDialog" :title="`${entriesAccount?.name || ''} · 余额流水`" width="760px">
      <el-table :data="entries" v-loading="loadingEntries" max-height="460" border>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column prop="kind" label="类型" width="100" />
        <el-table-column label="金额" width="120">
          <template #default="{ row }">
            <span :class="row.amountCny >= 0 ? 'money-in' : 'money-out'">{{ signedMoney(row.amountCny) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="余额" width="120">
          <template #default="{ row }">{{ money(row.balanceAfterCny) }}</template>
        </el-table-column>
        <el-table-column prop="note" label="备注" min-width="180" />
      </el-table>
    </el-dialog>

    <el-dialog v-model="keysDialog" :title="`${keysAccount?.name || ''} · API 令牌`" width="980px">
      <div class="toolbar compact">
        <span class="sub-cell">客户只需在外部工具填写网关地址和自己这把 Key，上游平台密钥不会暴露。</span>
        <el-button type="primary" :icon="Plus" @click="openKeyCreate">签发令牌</el-button>
      </div>
      <el-table :data="keys" border stripe>
        <el-table-column label="名称" min-width="150">
          <template #default="{ row }">
            <div class="primary-cell">{{ row.name }}</div>
            <code class="key-prefix">{{ row.keyPrefix }}…</code>
          </template>
        </el-table-column>
        <el-table-column label="今日" min-width="150">
          <template #default="{ row }">
            <div>{{ shortNumber(row.usageToday?.tokens || 0) }} tokens</div>
            <div class="sub-cell">{{ money(row.usageToday?.costCny || 0) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="总额度" min-width="160">
          <template #default="{ row }">
            <div>{{ row.totalCostLimitCny ? money(row.totalCostLimitCny) : '费用不限' }}</div>
            <div class="sub-cell">{{ row.totalTokenLimit ? `${shortNumber(row.totalTokenLimit)} tokens` : 'Token 不限' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="每日 / RPM" min-width="150">
          <template #default="{ row }">
            <div>{{ row.dailyCostLimitCny ? money(row.dailyCostLimitCny) : '每日不限' }}</div>
            <div class="sub-cell">{{ row.rpmLimit }} RPM</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="76">
          <template #default="{ row }">
            <el-switch :model-value="row.enabled" size="small" @change="toggleKey(row, !!$event)" />
          </template>
        </el-table-column>
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openKeyEdit(row)">编辑</el-button>
            <el-button link type="danger" @click="removeKey(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-dialog>

    <el-dialog v-model="keyDialog" :title="keyEditing ? '编辑 API 令牌' : '签发 API 令牌'" width="560px">
      <el-form label-width="104px">
        <el-form-item label="名称">
          <el-input v-model="keyForm.name" maxlength="100" placeholder="例如：Cursor / DeepSeek 官方" />
        </el-form-item>
        <el-form-item label="模型范围">
          <el-input v-model="keyForm.allowedModels" placeholder="* = 全部；auto = 自动路由；也可填模型 ID，逗号分隔" />
        </el-form-item>
        <el-form-item label="IP 白名单">
          <el-input v-model="keyForm.allowedIps" type="textarea" :rows="2" placeholder="每行一个 IP 或 IPv4 CIDR；留空不限制" />
        </el-form-item>
        <el-form-item label="总费用额度">
          <el-input-number v-model="keyForm.totalCostLimitCny" :min="0" :precision="2" style="width: 100%" />
          <span class="form-hint">0 = 不限；按客户售价累计</span>
        </el-form-item>
        <el-form-item label="总 Token">
          <el-input-number v-model="keyForm.totalTokenLimit" :min="0" :step="100000" style="width: 100%" />
        </el-form-item>
        <el-form-item label="每日费用">
          <el-input-number v-model="keyForm.dailyCostLimitCny" :min="0" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="每日 Token">
          <el-input-number v-model="keyForm.dailyTokenLimit" :min="0" :step="100000" style="width: 100%" />
        </el-form-item>
        <el-form-item label="每分钟请求">
          <el-input-number v-model="keyForm.rpmLimit" :min="1" :max="100000" style="width: 100%" />
        </el-form-item>
        <el-form-item label="有效期">
          <el-date-picker v-model="keyForm.expiresAt" type="date" value-format="x" clearable placeholder="永久有效" style="width: 100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="keyDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveKey">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="secretDialog" title="API 令牌已签发" width="620px" :close-on-click-modal="false">
      <div class="secret-box">
        <code>{{ secretKey }}</code>
        <el-button type="primary" :icon="Copy" @click="copy(secretKey)">复制</el-button>
      </div>
      <p class="secret-warning">明文只显示这一次，关闭后无法再次查看。</p>
    </el-dialog>

    <el-dialog v-model="priceSyncDialog" title="同步官方参考价" width="980px">
      <div class="sync-controls">
        <div>
          <strong>models.dev 厂商价目源</strong>
          <p>自动匹配 DeepSeek、阿里云百炼、火山方舟、智谱、MiniMax、Moonshot、SiliconFlow 等平台。</p>
        </div>
        <div class="sync-fields">
          <label>
            仅同步平台
            <el-select v-model="priceSyncForm.platformId" clearable placeholder="全部已接入平台" style="width: 220px" @change="previewPriceSync">
              <el-option v-for="p in platforms" :key="p.id" :label="p.name" :value="p.id" />
            </el-select>
          </label>
          <label>
            客户售价加成 %
            <el-input-number v-model="priceSyncForm.markupPercent" :min="0" :max="10000" :precision="2" style="width: 140px" @change="previewPriceSync" />
          </label>
          <label class="sync-switch">
            <el-switch v-model="priceSyncForm.overwriteSale" />
            覆盖已有客户售价
          </label>
          <el-button :loading="syncLoading" @click="previewPriceSync">重新预览</el-button>
        </div>
      </div>
      <el-alert
        v-if="syncPreview?.unmatched.length"
        type="warning"
        :closable="false"
        show-icon
        :title="`${syncPreview.unmatched.length} 个模型未匹配到价格，仍保留当前配置`"
        class="sync-alert"
      />
      <el-table
        :data="syncPreview?.entries || []"
        v-loading="syncLoading"
        border
        max-height="430"
        @selection-change="onSyncSelection"
      >
        <el-table-column type="selection" width="46" />
        <el-table-column label="平台 / 模型" min-width="210">
          <template #default="{ row }">
            <div class="primary-cell">{{ row.modelId }}</div>
            <div class="sub-cell">{{ row.platformName }} · {{ row.providerName }}</div>
          </template>
        </el-table-column>
        <el-table-column label="价格源成本" min-width="230">
          <template #default="{ row }">
            <div v-for="line in pricingLines(row.sourcePricing)" :key="line" class="price-line">{{ line }}</div>
          </template>
        </el-table-column>
        <el-table-column label="当前客户售价" min-width="170">
          <template #default="{ row }">
            <template v-if="row.currentSalePricing">
              <div v-for="line in pricingLines(row.currentSalePricing)" :key="line" class="price-line">{{ line }}</div>
            </template>
            <span v-else class="sub-cell">尚未配置</span>
          </template>
        </el-table-column>
        <el-table-column label="同步方式" width="170">
          <template #default="{ row }">
            <el-tag v-if="!row.hasExistingPrice" size="small" type="success">新建价格</el-tag>
            <el-tag v-else-if="priceSyncForm.overwriteSale" size="small" type="warning">覆盖售价</el-tag>
            <el-tag v-else size="small" type="info">仅更新成本价</el-tag>
            <div class="sub-cell">建议售价 {{ row.suggestedSalePricing.currency }} {{ row.suggestedSalePricing.input }}/{{ row.suggestedSalePricing.output }}</div>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <span class="sync-count">已选 {{ syncSelectedKeys.length }} / {{ syncPreview?.entries.length || 0 }}</span>
        <el-button @click="priceSyncDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="syncApplying"
          :disabled="!syncSelectedKeys.length"
          @click="applyPriceSync"
        >
          同步所选价格
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="priceDialog" :title="priceEditing ? '编辑模型价格' : '新增模型价格'" width="680px">
      <el-form label-width="106px">
        <el-form-item label="预设模型">
          <el-select filterable clearable placeholder="选择当前平台已有模型" style="width: 100%" @change="pickPriceModel">
            <el-option
              v-for="model in models"
              :key="model.id"
              :value="model.id"
              :label="`${model.platformName} · ${model.modelId}${model.alias ? ` (${model.alias})` : ''}`"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="生效范围">
          <el-select v-model="priceForm.platformId" style="width: 100%">
            <el-option label="全部平台（全局价）" value="*" />
            <el-option v-for="p in platforms" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="模型 ID">
          <el-input v-model="priceForm.modelId" placeholder="模型 ID 或对外别名" />
        </el-form-item>
        <el-form-item label="币种">
          <el-radio-group v-model="priceForm.currency">
            <el-radio-button value="CNY">人民币 CNY</el-radio-button>
            <el-radio-button value="USD">美元 USD</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <div class="price-section-title">客户售价 · 每百万 Token</div>
        <div class="price-grid">
          <label>输入<input v-model.number="priceForm.sale.input" type="number" min="0" step="0.01" /></label>
          <label>输出<input v-model.number="priceForm.sale.output" type="number" min="0" step="0.01" /></label>
          <label>缓存读取<input v-model.number="priceForm.sale.cacheRead" type="number" min="0" step="0.01" /></label>
          <label>缓存写入<input v-model.number="priceForm.sale.cacheWrite" type="number" min="0" step="0.01" /></label>
          <label>每次附加<input v-model.number="priceForm.sale.perRequest" type="number" min="0" step="0.001" /></label>
          <label>每张图片<input v-model.number="priceForm.sale.perImage" type="number" min="0" step="0.01" /></label>
          <label>每秒视频<input v-model.number="priceForm.sale.perVideoSecond" type="number" min="0" step="0.01" /></label>
        </div>
        <el-form-item label="长度阶梯">
          <el-input
            v-model="priceForm.tiersJson"
            type="textarea"
            :rows="3"
            placeholder='可选 JSON：[{"upToInputTokens":32000,"input":2,"output":8},{"upToInputTokens":200000,"input":4,"output":12}]'
          />
        </el-form-item>
        <el-form-item label="单独成本价">
          <el-switch v-model="priceForm.hasCost" />
          <span class="form-hint">关闭时沿用模型自己配置的价格或内置参考价</span>
        </el-form-item>
        <template v-if="priceForm.hasCost">
          <div class="price-section-title">上游成本 · 每百万 Token</div>
          <div class="price-grid">
            <label>输入<input v-model.number="priceForm.cost.input" type="number" min="0" step="0.01" /></label>
            <label>输出<input v-model.number="priceForm.cost.output" type="number" min="0" step="0.01" /></label>
            <label>缓存读取<input v-model.number="priceForm.cost.cacheRead" type="number" min="0" step="0.01" /></label>
            <label>缓存写入<input v-model.number="priceForm.cost.cacheWrite" type="number" min="0" step="0.01" /></label>
            <label>每次附加<input v-model.number="priceForm.cost.perRequest" type="number" min="0" step="0.001" /></label>
            <label>每张图片<input v-model.number="priceForm.cost.perImage" type="number" min="0" step="0.01" /></label>
            <label>每秒视频<input v-model.number="priceForm.cost.perVideoSecond" type="number" min="0" step="0.01" /></label>
          </div>
        </template>
      </el-form>
      <template #footer>
        <el-button @click="priceDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="savePrice">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Copy, Plus, RefreshCw } from 'lucide-vue-next';
import type { ModelPricing } from '@yan-zhi/shared';
import {
  gatewayAdminApi,
  type ContractorSavingsView,
  type GatewayAccount,
  type GatewayAccountEntry,
  type GatewayAdminKey,
  type GatewayModelPrice,
  type GatewayPriceSyncEntry,
  type GatewayPriceSyncPreview,
  type GatewayPriceModel,
} from '../../api/gateway-admin';
import { api } from '../../api/client';

const tab = ref('accounts');
const loading = ref(false);
const saving = ref(false);
const loadingEntries = ref(false);
const endpoint = ref(`${window.location.origin}/gateway/v1`);
const accounts = ref<GatewayAccount[]>([]);
const keys = ref<GatewayAdminKey[]>([]);
const entries = ref<GatewayAccountEntry[]>([]);
const models = ref<GatewayPriceModel[]>([]);
const prices = ref<GatewayModelPrice[]>([]);
const platforms = ref<Array<{ id: string; name: string }>>([]);
const contractorSavings = ref<ContractorSavingsView | null>(null);

const accountDialog = ref(false);
const accountEditing = ref<GatewayAccount | null>(null);
const accountForm = reactive({ name: '', balanceCny: 0, enforceBalance: true, status: 'active', notes: '' });
const adjustDialog = ref(false);
const adjustAccountRow = ref<GatewayAccount | null>(null);
const adjustForm = reactive({ amountCny: 0, note: '' });
const entriesDialog = ref(false);
const entriesAccount = ref<GatewayAccount | null>(null);
const keysDialog = ref(false);
const keysAccount = ref<GatewayAccount | null>(null);
const keyDialog = ref(false);
const keyEditing = ref<GatewayAdminKey | null>(null);
const keyForm = reactive({
  name: '',
  allowedModels: '*',
  allowedIps: '',
  totalCostLimitCny: 0,
  totalTokenLimit: 0,
  dailyCostLimitCny: 0,
  dailyTokenLimit: 0,
  rpmLimit: 60,
  expiresAt: null as string | number | null,
});
const secretDialog = ref(false);
const secretKey = ref('');
const priceDialog = ref(false);
const priceEditing = ref<GatewayModelPrice | null>(null);
const priceSyncDialog = ref(false);
const syncLoading = ref(false);
const syncApplying = ref(false);
const syncPreview = ref<GatewayPriceSyncPreview | null>(null);
const syncSelectedKeys = ref<string[]>([]);
const priceSyncForm = reactive({ platformId: '', markupPercent: 0, overwriteSale: false });
const emptyPrice = () => ({
  input: 0,
  output: 0,
  cacheRead: undefined as number | undefined,
  cacheWrite: undefined as number | undefined,
  perRequest: undefined as number | undefined,
  perImage: undefined as number | undefined,
  perVideoSecond: undefined as number | undefined,
});
const priceForm = reactive({
  platformId: '*',
  modelId: '',
  currency: 'CNY' as 'CNY' | 'USD',
  sale: emptyPrice(),
  cost: emptyPrice(),
  tiersJson: '',
  hasCost: false,
});

const summary = computed(() => accounts.value.reduce((acc, item) => {
  acc.available += Number(item.availableCny) || 0;
  acc.spent += Number(item.totalSpentCny) || 0;
  return acc;
}, { available: 0, spent: 0 }));

function money(value: number): string {
  return `¥${(Number(value) || 0).toFixed((Number(value) || 0) < 1 ? 4 : 2)}`;
}

function signedMoney(value: number): string {
  const n = Number(value) || 0;
  return `${n >= 0 ? '+' : '-'}${money(Math.abs(n))}`;
}

function shortNumber(value: number): string {
  const n = Number(value) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatTime(ts: number): string {
  return ts ? new Date(ts).toLocaleString() : '-';
}

function platformLabel(platformId: string): string {
  if (platformId === '*') return '全局';
  return platforms.value.find((item) => item.id === platformId)?.name || platformId;
}

function pricingLines(pricing: ModelPricing): string[] {
  const unit = pricing.currency === 'USD' ? '$' : '¥';
  const lines = [
    `输入 ${unit}${pricing.input} · 输出 ${unit}${pricing.output} / 1M`,
  ];
  if (pricing.cacheRead !== undefined) lines.push(`缓存读 ${unit}${pricing.cacheRead} / 1M`);
  if (pricing.cacheWrite !== undefined) lines.push(`缓存写 ${unit}${pricing.cacheWrite} / 1M`);
  if (pricing.perRequest) lines.push(`每次 +${unit}${pricing.perRequest}`);
  if (pricing.perImage) lines.push(`图片 ${unit}${pricing.perImage} / 张`);
  if (pricing.perVideoSecond) lines.push(`视频 ${unit}${pricing.perVideoSecond} / 秒`);
  if (pricing.tiers?.length) lines.push(`${pricing.tiers.length} 个长度阶梯`);
  return lines;
}

async function reload(): Promise<void> {
  loading.value = true;
  try {
    const [nextAccounts, nextKeys, nextModels, nextPrices, platformRes, savings] = await Promise.all([
      gatewayAdminApi.accounts(),
      gatewayAdminApi.keys(),
      gatewayAdminApi.models(),
      gatewayAdminApi.prices(),
      api.get<Array<{ id: string; name: string }>>('/platforms'),
      gatewayAdminApi.contractorSavings().catch(() => null),
    ]);
    // 后端异常形态（error 体 / null）时不得污染 ref 为 undefined：模板里
    // `accounts.length`、el-table :data 都按数组消费，之前整页渲染崩过一次。
    accounts.value = Array.isArray(nextAccounts) ? nextAccounts : [];
    keys.value = Array.isArray(nextKeys) ? nextKeys : [];
    models.value = Array.isArray(nextModels) ? nextModels : [];
    prices.value = Array.isArray(nextPrices) ? nextPrices : [];
    const rawPlatforms = 'data' in platformRes ? platformRes.data : [];
    platforms.value = Array.isArray(rawPlatforms) ? rawPlatforms : [];
    contractorSavings.value = savings;
  } catch (error: any) {
    ElMessage.error(error?.message || '加载模型网关数据失败');
  } finally {
    loading.value = false;
  }
}

function openAccountCreate(): void {
  accountEditing.value = null;
  Object.assign(accountForm, { name: '', balanceCny: 0, enforceBalance: true, status: 'active', notes: '' });
  accountDialog.value = true;
}

function openAccountEdit(row: GatewayAccount): void {
  accountEditing.value = row;
  Object.assign(accountForm, {
    name: row.name,
    balanceCny: row.balanceCny,
    enforceBalance: row.enforceBalance,
    status: row.status,
    notes: row.notes || '',
  });
  accountDialog.value = true;
}

async function saveAccount(): Promise<void> {
  if (!accountForm.name.trim()) { ElMessage.warning('请填写客户名称'); return; }
  saving.value = true;
  try {
    const res = accountEditing.value
      ? await gatewayAdminApi.updateAccount(accountEditing.value.id, {
          name: accountForm.name.trim(),
          enforceBalance: accountForm.enforceBalance,
          status: accountForm.status as 'active' | 'disabled',
          notes: accountForm.notes,
        })
      : await gatewayAdminApi.createAccount({
          name: accountForm.name.trim(),
          balanceCny: accountForm.balanceCny,
          enforceBalance: accountForm.enforceBalance,
          notes: accountForm.notes,
        });
    if ('error' in res) { ElMessage.error(res.error || '保存失败'); return; }
    accountDialog.value = false;
    ElMessage.success('已保存');
    await reload();
  } finally {
    saving.value = false;
  }
}

async function removeAccount(row: GatewayAccount): Promise<void> {
  const ok = await ElMessageBox.confirm(`删除 API 客户「${row.name}」？必须先删除其全部令牌。`, '删除 API 客户', { type: 'warning' }).catch(() => false);
  if (!ok) return;
  const res = await gatewayAdminApi.deleteAccount(row.id);
  if ('error' in res) { ElMessage.error(res.error || '删除失败'); return; }
  ElMessage.success('已删除');
  await reload();
}

function openAdjust(row: GatewayAccount): void {
  adjustAccountRow.value = row;
  Object.assign(adjustForm, { amountCny: 0, note: '' });
  adjustDialog.value = true;
}

async function saveAdjust(): Promise<void> {
  if (!adjustAccountRow.value || !adjustForm.amountCny) { ElMessage.warning('请输入非零金额'); return; }
  saving.value = true;
  try {
    const res = await gatewayAdminApi.adjustAccount(adjustAccountRow.value.id, adjustForm.amountCny, adjustForm.note);
    if ('error' in res) { ElMessage.error(res.error || '调整失败'); return; }
    adjustDialog.value = false;
    ElMessage.success('余额已更新');
    await reload();
  } finally {
    saving.value = false;
  }
}

async function openEntries(row: GatewayAccount): Promise<void> {
  entriesAccount.value = row;
  entriesDialog.value = true;
  loadingEntries.value = true;
  try {
    entries.value = await gatewayAdminApi.entries(row.id);
  } finally {
    loadingEntries.value = false;
  }
}

async function openKeys(row: GatewayAccount): Promise<void> {
  keysAccount.value = row;
  keys.value = await gatewayAdminApi.keys(row.id);
  keysDialog.value = true;
}

function openKeyCreate(): void {
  keyEditing.value = null;
  Object.assign(keyForm, {
    name: '',
    allowedModels: '*',
    allowedIps: '',
    totalCostLimitCny: 0,
    totalTokenLimit: 0,
    dailyCostLimitCny: 0,
    dailyTokenLimit: 0,
    rpmLimit: 60,
    expiresAt: null,
  });
  keyDialog.value = true;
}

function openKeyEdit(row: GatewayAdminKey): void {
  keyEditing.value = row;
  Object.assign(keyForm, {
    name: row.name,
    allowedModels: row.allowedModels.join(', '),
    allowedIps: row.allowedIps.join('\n'),
    totalCostLimitCny: row.totalCostLimitCny,
    totalTokenLimit: row.totalTokenLimit,
    dailyCostLimitCny: row.dailyCostLimitCny,
    dailyTokenLimit: row.dailyTokenLimit,
    rpmLimit: row.rpmLimit,
    expiresAt: row.expiresAt,
  });
  keyDialog.value = true;
}

function parseList(raw: string): string[] {
  return [...new Set(raw.split(/[\n,，]+/).map((item) => item.trim()).filter(Boolean))];
}

async function saveKey(): Promise<void> {
  if (!keysAccount.value || !keyForm.name.trim()) { ElMessage.warning('请填写令牌名称'); return; }
  saving.value = true;
  try {
    const body = {
      accountId: keysAccount.value.id,
      name: keyForm.name.trim(),
      allowedModels: parseList(keyForm.allowedModels).length ? parseList(keyForm.allowedModels) : ['*'],
      allowedIps: parseList(keyForm.allowedIps),
      totalCostLimitCny: keyForm.totalCostLimitCny,
      totalTokenLimit: keyForm.totalTokenLimit,
      dailyCostLimitCny: keyForm.dailyCostLimitCny,
      dailyTokenLimit: keyForm.dailyTokenLimit,
      rpmLimit: keyForm.rpmLimit,
      expiresAt: keyForm.expiresAt ? Number(keyForm.expiresAt) : null,
    };
    const res = keyEditing.value
      ? await gatewayAdminApi.updateKey(keyEditing.value.id, body)
      : await gatewayAdminApi.createKey(body);
    if ('error' in res) { ElMessage.error(res.error || '保存失败'); return; }
    if (!keyEditing.value && 'data' in res) {
      secretKey.value = (res.data.data as GatewayAdminKey & { key: string }).key;
      secretDialog.value = true;
    }
    keyDialog.value = false;
    keys.value = await gatewayAdminApi.keys(keysAccount.value.id);
    await reload();
  } finally {
    saving.value = false;
  }
}

async function toggleKey(row: GatewayAdminKey, enabled: boolean): Promise<void> {
  const res = await gatewayAdminApi.updateKey(row.id, { enabled });
  if ('error' in res) { ElMessage.error(res.error || '更新失败'); return; }
  row.enabled = enabled;
}

async function removeKey(row: GatewayAdminKey): Promise<void> {
  const ok = await ElMessageBox.confirm(`删除令牌「${row.name}」后外部工具会立即失去访问权限。`, '删除令牌', { type: 'warning' }).catch(() => false);
  if (!ok) return;
  const res = await gatewayAdminApi.deleteKey(row.id);
  if ('error' in res) { ElMessage.error(res.error || '删除失败'); return; }
  keys.value = keys.value.filter((item) => item.id !== row.id);
  await reload();
}

function openPriceSync(): void {
  Object.assign(priceSyncForm, { platformId: '', markupPercent: 0, overwriteSale: false });
  syncPreview.value = null;
  syncSelectedKeys.value = [];
  priceSyncDialog.value = true;
  void previewPriceSync();
}

function onSyncSelection(rows: GatewayPriceSyncEntry[]): void {
  syncSelectedKeys.value = rows.map((row) => row.key);
}

async function previewPriceSync(): Promise<void> {
  syncLoading.value = true;
  try {
    const res = await gatewayAdminApi.previewPriceSync({
      platformId: priceSyncForm.platformId || undefined,
      markupPercent: priceSyncForm.markupPercent,
    });
    if ('error' in res) { ElMessage.error(res.error || '拉取价格源失败'); return; }
    syncPreview.value = res.data.data;
    syncSelectedKeys.value = res.data.data.entries.map((row) => row.key);
    if (!res.data.data.entries.length) ElMessage.info('没有匹配到可同步的模型');
  } finally {
    syncLoading.value = false;
  }
}

async function applyPriceSync(): Promise<void> {
  syncApplying.value = true;
  try {
    const res = await gatewayAdminApi.applyPriceSync({
      platformId: priceSyncForm.platformId || undefined,
      markupPercent: priceSyncForm.markupPercent,
      overwriteSale: priceSyncForm.overwriteSale,
      selectedKeys: syncSelectedKeys.value,
    });
    if ('error' in res) { ElMessage.error(res.error || '同步价格失败'); return; }
    ElMessage.success(`已同步 ${res.data.data.applied} 个模型的价格`);
    priceSyncDialog.value = false;
    await reload();
  } finally {
    syncApplying.value = false;
  }
}

function resetPriceForm(): void {
  Object.assign(priceForm, {
    platformId: '*',
    modelId: '',
    currency: 'CNY',
    sale: emptyPrice(),
    cost: emptyPrice(),
    tiersJson: '',
    hasCost: false,
  });
}

function openPriceCreate(): void {
  priceEditing.value = null;
  resetPriceForm();
  priceDialog.value = true;
}

function openPriceEdit(row: GatewayModelPrice): void {
  priceEditing.value = row;
  Object.assign(priceForm, {
    platformId: row.platformId,
    modelId: row.modelId,
    currency: row.salePricing.currency,
    sale: {
      input: row.salePricing.input,
      output: row.salePricing.output,
      cacheRead: row.salePricing.cacheRead,
      cacheWrite: row.salePricing.cacheWrite,
      perRequest: row.salePricing.perRequest,
      perImage: row.salePricing.perImage,
      perVideoSecond: row.salePricing.perVideoSecond,
    },
    cost: {
      input: row.costPricing?.input ?? 0,
      output: row.costPricing?.output ?? 0,
      cacheRead: row.costPricing?.cacheRead,
      cacheWrite: row.costPricing?.cacheWrite,
      perRequest: row.costPricing?.perRequest,
      perImage: row.costPricing?.perImage,
      perVideoSecond: row.costPricing?.perVideoSecond,
    },
    tiersJson: row.salePricing.tiers?.length ? JSON.stringify(row.salePricing.tiers, null, 2) : '',
    hasCost: !!row.costPricing,
  });
  priceDialog.value = true;
}

function pickPriceModel(id: string): void {
  const model = models.value.find((item) => item.id === id);
  if (!model) return;
  priceForm.modelId = model.modelId;
  if (model.pricing?.configured) {
    priceForm.currency = model.pricing.currency;
    priceForm.sale = {
      input: model.pricing.input,
      output: model.pricing.output,
      cacheRead: model.pricing.cacheRead,
      cacheWrite: model.pricing.cacheWrite,
      perRequest: model.pricing.perRequest,
      perImage: model.pricing.perImage,
      perVideoSecond: model.pricing.perVideoSecond,
    };
  }
}

function buildPricing(values: ReturnType<typeof emptyPrice>, currency: 'CNY' | 'USD') {
  return {
    unit: 'per_1m',
    currency,
    input: Number(values.input) || 0,
    output: Number(values.output) || 0,
    ...(values.cacheRead !== undefined ? { cacheRead: Number(values.cacheRead) || 0 } : {}),
    ...(values.cacheWrite !== undefined ? { cacheWrite: Number(values.cacheWrite) || 0 } : {}),
    ...(values.perRequest !== undefined ? { perRequest: Number(values.perRequest) || 0 } : {}),
    ...(values.perImage !== undefined ? { perImage: Number(values.perImage) || 0 } : {}),
    ...(values.perVideoSecond !== undefined ? { perVideoSecond: Number(values.perVideoSecond) || 0 } : {}),
    configured: true,
    source: 'manual' as const,
  };
}

async function savePrice(): Promise<void> {
  if (!priceForm.modelId.trim()) { ElMessage.warning('请选择或填写模型 ID'); return; }
  let tiers: unknown;
  if (priceForm.tiersJson.trim()) {
    try { tiers = JSON.parse(priceForm.tiersJson); } catch { ElMessage.error('长度阶梯不是合法 JSON'); return; }
    if (!Array.isArray(tiers)) { ElMessage.error('长度阶梯必须是数组'); return; }
  }
  saving.value = true;
  try {
    const salePricing = { ...buildPricing(priceForm.sale, priceForm.currency), ...(tiers ? { tiers } : {}) };
    const costPricing = priceForm.hasCost ? buildPricing(priceForm.cost, priceForm.currency) : null;
    const res = await gatewayAdminApi.savePrice({
      platformId: priceForm.platformId,
      modelId: priceForm.modelId.trim(),
      salePricing,
      costPricing,
    });
    if ('error' in res) { ElMessage.error(res.error || '保存失败'); return; }
    priceDialog.value = false;
    ElMessage.success('价格已保存');
    await reload();
  } finally {
    saving.value = false;
  }
}

async function removePrice(row: GatewayModelPrice): Promise<void> {
  const ok = await ElMessageBox.confirm(`删除 ${row.modelId} 的这条价格？删除后可能回落到其他范围价格或模型参考价。`, '删除价格', { type: 'warning' }).catch(() => false);
  if (!ok) return;
  const res = await gatewayAdminApi.deletePrice(row.id);
  if ('error' in res) { ElMessage.error(res.error || '删除失败'); return; }
  await reload();
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success('已复制');
  } catch {
    ElMessage.error('复制失败');
  }
}

onMounted(reload);
</script>

<style scoped>
.gateway-admin { padding: 20px 24px 40px; height: 100%; overflow: auto; }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; margin-bottom: 18px; }
.page-head h2 { margin: 0 0 6px; font-size: 20px; }
.page-head p { margin: 0; color: var(--color-text-secondary); font-size: 13px; }
.endpoint { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 520px; padding: 8px 10px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--glass-bg); }
.endpoint span { flex-shrink: 0; color: var(--color-text-secondary); font-size: 12px; }
.endpoint code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.toolbar-actions { display: flex; align-items: center; gap: 8px; }
.toolbar.compact { margin-bottom: 10px; }
.summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 16px; color: var(--color-text-secondary); font-size: 13px; }
.primary-cell { font-weight: 600; color: var(--color-text); }
.sub-cell { margin-top: 2px; color: var(--color-text-secondary); font-size: 12px; }
.price-line { font-size: 12px; line-height: 1.65; }
.key-prefix { color: var(--color-text-secondary); font-size: 11px; }
.form-hint { margin-left: 10px; color: var(--color-text-secondary); font-size: 12px; }
.dialog-context { margin-bottom: 16px; padding: 10px 12px; border-radius: 8px; background: var(--el-fill-color-light); font-size: 13px; }
.money-in { color: var(--el-color-success); font-weight: 600; }
.money-out { color: var(--el-color-danger); font-weight: 600; }
.secret-box { display: flex; align-items: center; gap: 10px; }
.secret-box code { flex: 1; min-width: 0; padding: 10px 12px; overflow-wrap: anywhere; border: 1px solid var(--color-border); border-radius: 8px; background: var(--el-fill-color-light); }
.secret-warning { margin: 10px 0 0; color: var(--el-color-warning); font-size: 12px; }
.price-section-title { margin: 8px 0 8px 106px; color: var(--color-text-secondary); font-size: 12px; font-weight: 600; }
.price-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(105px, 1fr)); gap: 10px; margin: 0 0 16px 106px; }
.price-grid label { display: flex; flex-direction: column; gap: 5px; color: var(--color-text-secondary); font-size: 11px; }
.price-grid input { width: 100%; min-width: 0; padding: 7px 8px; border: 1px solid var(--color-border); border-radius: 6px; background: var(--el-fill-color-blank); color: var(--color-text); }
.sync-controls { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; margin-bottom: 14px; }
.sync-controls strong { font-size: 14px; }
.sync-controls p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 12px; }
.sync-fields { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: flex-end; gap: 12px; }
.sync-fields label { display: flex; flex-direction: column; gap: 5px; color: var(--color-text-secondary); font-size: 11px; }
.sync-fields .sync-switch { flex-direction: row; align-items: center; min-height: 32px; }
.sync-alert { margin-bottom: 10px; }
.sync-count { float: left; padding-top: 8px; color: var(--color-text-secondary); font-size: 12px; }
@media (max-width: 780px) {
  .gateway-admin { padding: 14px; }
  .page-head { flex-direction: column; }
  .endpoint { max-width: 100%; width: 100%; }
  .price-section-title { margin-left: 0; }
  .price-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-left: 0; }
  .sync-controls { flex-direction: column; }
  .sync-fields { justify-content: flex-start; }
}
</style>
