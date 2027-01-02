<template>
  <div class="mcp-panel">
    <el-segmented v-model="activeTab" :options="tabOptions" class="mcp-tabs" />

    <!-- 连接器市场：内置官方连接器，一键安装/授权，落进同一个 MCP 服务清单与聊天「+·连接器」入口 -->
    <template v-if="activeTab === 'market'">
      <div class="market-intro">
        <div class="market-intro-text">
          <b>连接器市场</b>
          <span>点「连接」一键接入官方 MCP 服务，授权后智能体即可在你的账号权限内读写外部系统。OAuth 类点连接直接跳登录授权、无需手填密钥；令牌类会给出「准备什么 / 去哪拿 / 怎么申请」的分步引导。</span>
        </div>
        <el-button :icon="RefreshIcon" text :loading="marketLoading" @click="refreshMarket">刷新状态</el-button>
      </div>

      <el-alert
        v-if="!serverApiMode"
        type="warning" :closable="false" show-icon
        title="OAuth 一键授权需在登录后的服务端模式下进行"
        description="当前为本地/离线模式，OAuth 授权与令牌保管由后端持有。请登录后再来市场连接；自定义 MCP 仍可在「MCP 服务」页手动添加。"
      />

      <div v-for="grp in marketGroups" :key="grp.category" class="market-group">
        <div class="market-group-title">{{ grp.category }}</div>
        <CardGrid :min-card-width="320" :gap="16">
          <GlassCard v-for="card in grp.items" :key="card.tpl.id" :title="card.tpl.name">
            <template #icon>
              <div class="market-icon" :class="'logo-' + (card.tpl.logo || 'default')">
                <el-icon :size="22"><Connection /></el-icon>
              </div>
            </template>
            <div class="card-badges">
              <el-tag size="small" effect="light">{{ card.install === 'oauth' ? 'OAuth 一键' : card.install === 'token' ? '访问令牌' : '自定义' }}</el-tag>
              <el-tag size="small" effect="plain" type="info">{{ (card.tpl.transport || 'http').toUpperCase() }}</el-tag>
              <span class="status-dot" :class="card.dotClass" :title="card.statusText"></span>
              <span class="market-status-text">{{ card.statusText }}</span>
            </div>
            <div class="market-desc">{{ card.tpl.description }}</div>
            <el-collapse v-if="card.tpl.dataSharingNotice || card.tpl.authGuide" class="market-more">
              <el-collapse-item title="连接前须知 / 如何获取凭据" name="n">
                <div v-if="card.tpl.authGuide?.oauthNote" class="market-note">{{ card.tpl.authGuide.oauthNote }}</div>
                <template v-if="card.install === 'token' && card.tpl.authGuide">
                  <div v-if="card.tpl.authGuide.prepare" class="market-note"><b>准备：</b>{{ card.tpl.authGuide.prepare }}</div>
                  <ol v-if="card.tpl.authGuide.steps?.length" class="market-steps">
                    <li v-for="(st, i) in card.tpl.authGuide.steps" :key="i">{{ st }}</li>
                  </ol>
                  <div v-if="card.tpl.authGuide.scopesHint" class="market-note market-note-warn">{{ card.tpl.authGuide.scopesHint }}</div>
                  <el-button
                    v-if="card.tpl.authGuide.whereUrl" link type="primary" size="small"
                    @click="openExternal(card.tpl.authGuide.whereUrl)"
                  >{{ card.tpl.authGuide.whereLabel || '去申请' }} ↗</el-button>
                </template>
                <div v-if="card.tpl.dataSharingNotice" class="market-note market-share">{{ card.tpl.dataSharingNotice }}</div>
              </el-collapse-item>
            </el-collapse>
            <template #foot>
              <div class="card-stats">
                <span class="stat"><el-icon :size="14"><Switch /></el-icon>{{ card.toolCount }} 工具</span>
              </div>
            </template>
            <template #actions>
              <el-button size="small" type="primary" round :loading="card.busy" :disabled="!serverApiMode" @click="installConnector(card)">
                {{ card.actionLabel }}
              </el-button>
              <el-button
                v-if="card.matchedServerId && card.install === 'oauth' && (card.authState === 'authorized' || card.authState === 'expired' || card.authState === 'reauthorization_required' || card.authState === 'revoked')"
                size="small" round @click="revokeConnector(card)"
              >撤销授权</el-button>
              <el-button v-if="card.matchedServerId" size="small" round @click="showTools(card.matchedServerId)">工具</el-button>
            </template>
          </GlassCard>
        </CardGrid>
      </div>
    </template>

    <!-- 服务管理 -->
    <template v-else-if="activeTab === 'servers'">
    <!-- 面板工具栏：搜索 + 新增（原独立页 page-top 的精简版，供 tab 内嵌使用） -->
    <SearchToolbar v-model:query="searchQuery" placeholder="搜索服务...">
      <template #actions>
        <el-button @click="openImport" :icon="Upload">导入配置</el-button>
        <el-button type="primary" @click="openAdd" :icon="Plus" class="fab-add">新增服务</el-button>
      </template>
    </SearchToolbar>

    <el-empty v-if="filteredServers.length === 0" :description="searchQuery ? '没有匹配的 MCP 服务' : '暂无 MCP 服务，点击右上角按钮添加'" :image-size="120" />

    <CardGrid v-else :min-card-width="360" :gap="16">
      <GlassCard
        v-for="s in filteredServers"
        :key="s.id"
        :class="{ connected: s.status === 'connected' }"
        :title="s.name"
      >
        <template #icon>
          <div class="card-icon" :class="s.status">
            <el-icon :size="20"><Connection /></el-icon>
          </div>
        </template>
        <div class="card-badges">
          <span class="status-dot" :class="s.status" :title="s.status === 'connected' ? '已连接' : '未连接'"></span>
          <el-tag :type="s.transport === 'stdio' ? '' : s.transport === 'sse' ? 'success' : 'warning'" size="small" effect="light">
            {{ s.transport.toUpperCase() }}
          </el-tag>
          <el-tag v-if="s.authCredentialId" type="info" size="small" effect="plain"><el-icon><Lock /></el-icon> 已鉴权</el-tag>
        </div>

        <div class="card-body">
          <div class="card-addr">
            <el-icon :size="14"><Link /></el-icon>
            <span v-if="s.transport === 'stdio'" class="addr-cmd">{{ s.command }} {{ (s.args || []).join(' ') }}</span>
            <span v-else class="addr-url">{{ s.url }}</span>
          </div>
        </div>

        <template #foot>
          <div class="card-stats">
            <span class="stat">
              <el-icon :size="14"><Switch /></el-icon>
              {{ (store.tools[s.id] || []).length }} 工具
            </span>
            <span class="stat">
              <el-icon :size="14"><Document /></el-icon>
              {{ (store.resources[s.id] || []).length }} 资源
            </span>
          </div>
        </template>
        <template #actions>
          <el-button size="small" :type="s.status === 'connected' ? '' : 'primary'" :loading="store.connecting === s.id" @click="connect(s.id)" round>
            {{ s.status === 'connected' ? '重连' : '连接' }}
          </el-button>
          <el-button size="small" :disabled="s.status !== 'connected'" @click="showTools(s.id)" round>工具</el-button>
          <el-dropdown trigger="click" @command="(cmd: string) => handleCmd(cmd, s.id)">
            <el-button size="small" round><el-icon><More /></el-icon></el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="resources" :disabled="s.status !== 'connected'"><el-icon><Document /></el-icon> 查看资源</el-dropdown-item>
                <el-dropdown-item command="prompts" :disabled="s.status !== 'connected'"><el-icon><Tickets /></el-icon> 查看提示词</el-dropdown-item>
                <el-dropdown-item command="logs"><el-icon><List /></el-icon> 查看日志</el-dropdown-item>
                <el-dropdown-item command="delete" divided><el-icon><DeleteIcon /></el-icon> 删除服务</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </template>
      </GlassCard>
    </CardGrid>
    </template>

    <!-- 凭证/令牌保险库 -->
    <template v-else-if="activeTab === 'credentials'">
      <div class="mcp-panel-toolbar">
        <div class="cred-hint">集中生成、加密存储 MCP 服务鉴权令牌，绑定到服务后连接时自动注入（明文不落库、列表不回显）。</div>
        <el-button type="primary" @click="openCredAdd" :icon="Plus" class="fab-add">新增凭证</el-button>
      </div>

      <SearchToolbar
        v-if="store.credentials.length > 0"
        v-model:query="credQuery"
        placeholder="搜索凭证名称 / 键名 / 方案"
        :count="filteredCredentials.length"
      />

      <el-empty
        v-if="store.credentials.length === 0"
        description="暂无凭证，点击右上角生成第一个"
        :image-size="120"
      />
      <el-empty
        v-else-if="filteredCredentials.length === 0"
        description="没有匹配的凭证，换个关键字试试"
        :image-size="120"
      />
      <div v-else class="cred-list">
        <ToggleListRow v-for="c in filteredCredentials" :key="c.id" :title="c.name">
          <div class="cred-meta">
            <el-tag size="small" effect="light">{{ c.scheme === 'bearer' ? 'Bearer' : 'Raw' }}</el-tag>
            <el-tag size="small" effect="plain" type="info">{{ c.target === 'header' ? '请求头' : '环境变量' }}</el-tag>
            <span v-if="c.scheme === 'raw' && c.key" class="cred-key">{{ c.key }}</span>
            <span class="cred-time">创建于 {{ new Date(c.createdAt).toLocaleDateString() }}</span>
          </div>
          <template #actions>
            <el-button size="small" @click="revealCred(c)" round>查看</el-button>
            <el-button size="small" type="danger" plain @click="delCred(c)" round>删除</el-button>
          </template>
        </ToggleListRow>
      </div>
    </template>

    <!-- 凭证保管箱（2026-12-27）：统一加密凭证，模型/列表只见句柄不见明文 -->
    <template v-else-if="activeTab === 'vault'">
      <div class="mcp-panel-toolbar">
        <div class="cred-hint">统一凭证保管箱：AES-256-GCM 加密存储，智能体只拿句柄（id）由后端注入，明文永不进入模型上下文；删除即「忘掉」。</div>
        <el-button type="primary" @click="openVaultAdd" :icon="Plus" class="fab-add">新增凭证</el-button>
      </div>
      <el-empty v-if="vaultStore.credentials.length === 0" description="暂无保管箱凭证，点击右上角新增" :image-size="120" />
      <div v-else class="cred-list">
        <ToggleListRow v-for="c in vaultStore.credentials" :key="c.id" :title="c.name">
          <div class="cred-meta">
            <el-tag size="small" effect="light">{{ c.kind }}</el-tag>
            <el-tag size="small" effect="plain" type="info" class="mono">{{ c.id }}</el-tag>
            <span class="cred-time">更新于 {{ new Date(c.updatedAt).toLocaleString() }}</span>
          </div>
          <template #actions>
            <el-button size="small" type="danger" plain @click="forgetVaultCred(c)" round>忘掉</el-button>
          </template>
        </ToggleListRow>
      </div>
    </template>

    <!-- 对外访问：入站 MCP 访问凭证 -->
    <template v-else>
      <div class="mcp-panel-toolbar">
        <div class="cred-hint">签发访问凭证，把我们的内置/自定义工具以 MCP 服务形式开放给外部客户端。凭证绑定到你的账号，外部以你的身份调用。</div>
        <el-button type="primary" @click="openKeyAdd" :icon="Plus" class="fab-add">签发凭证</el-button>
      </div>

      <el-alert type="info" :closable="false" show-icon class="endpoint-box" style="margin-bottom:14px">
        <template #title>接入端点</template>
        <div class="endpoint-url">
          <code>{{ mcpEndpoint }}</code>
          <el-button link type="primary" size="small" @click="copyText(mcpEndpoint)">复制</el-button>
        </div>
        <div class="endpoint-tip">
          外部 MCP 客户端（如 Claude Desktop、我们自己的 McpClient）连接该端点，请求头携带
          <code>Authorization: Bearer &lt;访问凭证&gt;</code>，即可列出并调用你的工具。
        </div>
      </el-alert>

      <SearchToolbar
        v-if="store.accessKeys.length > 0"
        v-model:query="keyQuery"
        placeholder="搜索凭证名称 / 前缀"
        :count="filteredAccessKeys.length"
      />

      <el-empty v-if="store.accessKeys.length === 0" description="尚未签发访问凭证" :image-size="120" />
      <el-empty
        v-else-if="filteredAccessKeys.length === 0"
        description="没有匹配的访问凭证，换个关键字试试"
        :image-size="120"
      />
      <div v-else class="cred-list">
        <ToggleListRow v-for="k in filteredAccessKeys" :key="k.id" :title="k.name">
          <div class="cred-meta">
            <el-tag size="small" effect="plain" type="info" class="mono">{{ k.keyPrefix }}…</el-tag>
            <span class="cred-time">签发于 {{ new Date(k.createdAt).toLocaleDateString() }}</span>
            <span v-if="k.lastUsedAt" class="cred-time">上次使用 {{ new Date(k.lastUsedAt).toLocaleString() }}</span>
            <span v-if="k.expiresAt" class="cred-time">过期 {{ new Date(k.expiresAt).toLocaleDateString() }}</span>
          </div>
          <template #actions>
            <el-button size="small" type="danger" plain @click="revokeKey(k)" round>撤销</el-button>
          </template>
        </ToggleListRow>
      </div>
    </template>

    <el-dialog v-model="showAdd" title="新增 MCP 服务" width="560px" :close-on-click-modal="false" @close="cancelDialog">
      <el-form label-width="100px">
        <el-form-item label="快速预置">
          <div class="preset-row">
            <el-tooltip v-for="p in MCP_PRESETS" :key="p.key" :content="p.desc" placement="top">
              <el-button
                size="small"
                :disabled="p.transport === 'stdio' && !store.isStdioSupported()"
                @click="applyPreset(p)"
              >{{ p.label }}</el-button>
            </el-tooltip>
            <span class="form-tip">点一下自动填好命令与参数，可继续编辑。</span>
          </div>
        </el-form-item>
        <el-form-item label="名称">
          <el-input v-model="form.name" placeholder="如：filesystem" />
        </el-form-item>
        <el-form-item label="协议">
          <el-segmented v-model="form.transport" :options="transportOptions" />
        </el-form-item>
        <template v-if="form.transport === 'stdio'">
          <el-alert v-if="!store.isStdioSupported()" :title="stdioUnsupportedTitle" type="warning" :closable="false" show-icon style="margin-bottom:12px" />
          <el-form-item label="命令"><el-input v-model="form.command" placeholder="如：npx" /></el-form-item>
          <el-form-item label="参数">
            <el-input v-model="argsText" type="textarea" :rows="2" placeholder="一行一个参数，如：-y\n@modelcontextprotocol/server-filesystem\n/tmp" />
          </el-form-item>
          <el-form-item label="环境变量">
            <el-input v-model="envText" type="textarea" :rows="2" placeholder="KEY=value 一行一个" />
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item label="URL">
            <el-input v-model="form.url" placeholder="https://example.com/mcp" />
            <div class="form-tip">
              <template v-if="form.transport === 'sse'">SSE 端点 URL，系统自动解析 endpoint 事件</template>
              <template v-else>Streamable HTTP JSON-RPC 端点</template>
              <span class="form-tip-warn" v-if="!store.isDesktop()"> · 浏览器端需服务端支持 CORS</span>
            </div>
          </el-form-item>
          <el-form-item label="Headers">
            <el-input v-model="headersText" type="textarea" :rows="2" placeholder="Key: Value 一行一个（可选，手动填可不绑凭证）" />
          </el-form-item>
        </template>
        <el-form-item label="绑定凭证">
          <el-select v-model="form.authCredentialId" placeholder="不绑定（手动在 Headers 填鉴权）" clearable filterable style="width:100%">
            <el-option v-for="c in store.credentials" :key="c.id" :label="`${c.name}（${c.scheme === 'bearer' ? 'Bearer' : 'Raw'}/${c.target === 'header' ? '头' : '环境变量'}）`" :value="c.id" />
          </el-select>
          <div class="form-tip">绑定后连接时自动注入对应鉴权头/环境变量，无需再手写 Headers。</div>
        </el-form-item>
        <el-form-item label="自动重连"><el-switch v-model="form.autoReconnect" /></el-form-item>
        <el-form-item label="重连间隔"><el-input-number v-model="form.reconnectInterval" :min="1000" :step="1000" style="width:180px" /> ms</el-form-item>
        <el-form-item label="启动时连接"><el-switch v-model="form.autoConnect" /></el-form-item>
      </el-form>

      <div class="dialog-actions-bar">
        <el-button :loading="testingForm" :icon="Connection" @click="testForm">测试连接</el-button>
        <span v-if="formStatus" :class="['form-status', formStatusType]">{{ formStatus }}</span>
      </div>

      <div v-if="previewTools.length > 0" class="preview-tools">
        <div class="preview-header">预览到 {{ previewTools.length }} 个工具</div>
        <div class="preview-list">
          <div v-for="t in previewTools" :key="t.name" class="preview-item">
            <span class="tool-name">{{ t.name }}</span>
            <span class="tool-desc">{{ t.description || '无描述' }}</span>
          </div>
        </div>
      </div>

      <template #footer>
        <el-button @click="cancelDialog">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 导入社区 MCP 配置（awesome-mcp-servers / Claude Desktop / Cursor 的 mcpServers JSON） -->
    <el-dialog v-model="importDialog" title="导入社区 MCP 配置" width="600px" class="el-dialog--sm" :close-on-click-modal="false" @close="importDialog = false">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px">
        <template #title>粘贴社区目录里的 mcpServers JSON，一次导入多个服务</template>
        <div class="market-note" style="margin-top:4px">导入后的工具按既有权限规则管控（只读会话调用需授权）；同名服务会跳过；默认不自动连接，确认后再点连接。</div>
      </el-alert>
      <el-input
        v-model="importText"
        type="textarea"
        :rows="10"
        placeholder='{"mcpServers":{"filesystem":{"command":"npx","args":["-y","@modelcontextprotocol/server-filesystem","/tmp"]}}}'
      />
      <div v-if="importResult" class="form-tip" style="margin-top:8px">
        <div>已导入 {{ importResult.created }} 个，跳过 {{ importResult.skipped.length }} 个，失败 {{ importResult.errors.length }} 个</div>
        <div v-for="(e, i) in importResult.errors" :key="i" class="form-status err">{{ e.name }}：{{ e.error }}</div>
      </div>
      <template #footer>
        <el-button @click="importDialog = false">关闭</el-button>
        <el-button type="primary" :loading="importing" @click="submitImport">导入</el-button>
      </template>
    </el-dialog>

    <!-- 新增保管箱凭证 -->
    <el-dialog v-model="vaultDialog" title="新增保管箱凭证" width="520px" class="el-dialog--sm" :close-on-click-modal="false" @close="vaultDialog = false">
      <el-form label-width="90px">
        <el-form-item label="名称">
          <el-input v-model="vaultForm.name" placeholder="如：OpenAPI Key" />
        </el-form-item>
        <el-form-item label="类型">
          <el-input v-model="vaultForm.kind" placeholder="generic / api_key / token / password" />
        </el-form-item>
        <el-form-item label="密钥">
          <el-input v-model="vaultForm.secret" type="textarea" :rows="3" placeholder="粘贴密钥（提交后立即加密存储，列表与模型均不可见）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="vaultDialog = false">取消</el-button>
        <el-button type="primary" :loading="vaultSaving" @click="saveVaultCred">保存</el-button>
      </template>
    </el-dialog>

    <!-- 新增/编辑凭证 -->
    <el-dialog v-model="credDialog" :title="credForm.id ? '编辑凭证' : '新增凭证'" width="520px" class="el-dialog--sm" :close-on-click-modal="false" @close="credDialog = false">
      <el-form label-width="90px">
        <el-form-item label="名称">
          <el-input v-model="credForm.name" placeholder="如：GitHub PAT" />
        </el-form-item>
        <el-form-item label="注入方式">
          <el-segmented v-model="credForm.scheme" :options="[{ label: 'Bearer', value: 'bearer' }, { label: 'Raw', value: 'raw' }]" />
        </el-form-item>
        <el-form-item label="注入位置">
          <el-segmented v-model="credForm.target" :options="[{ label: '请求头', value: 'header' }, { label: '环境变量', value: 'env' }]" />
        </el-form-item>
        <el-form-item v-if="credForm.scheme === 'raw'" label="键名">
          <el-input v-model="credForm.key" :placeholder="credForm.target === 'header' ? '如 X-API-Key' : '如 API_TOKEN'" />
        </el-form-item>
        <el-form-item label="密钥">
          <el-input v-model="credForm.secret" type="textarea" :rows="3" :placeholder="credForm.scheme === 'bearer' ? '粘贴或生成 Bearer 令牌' : '粘贴或生成密钥'" />
          <div class="form-tip">
            <el-button link type="primary" size="small" :loading="genBusy" @click="genToken">生成随机令牌</el-button>
            <span> · 提交后加密存储，明文仅可在「查看」中一次性获取</span>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="credDialog = false">取消</el-button>
        <el-button type="primary" :loading="credSaving" @click="saveCred">保存</el-button>
      </template>
    </el-dialog>

    <!-- 令牌类连接器：分步引导 + 一键跳转 + 密钥输入（红线：不能只写字段说明） -->
    <el-dialog v-model="tokenDialog" :title="`连接 ${tokenForm.name}`" width="560px" class="el-dialog--sm" :close-on-click-modal="false">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px">
        <template #title>{{ tokenForm.guide?.prepare || '需要自备一个访问令牌' }}</template>
        <div v-if="tokenForm.guide?.scopesHint" class="market-note market-note-warn" style="margin-top:4px">{{ tokenForm.guide.scopesHint }}</div>
      </el-alert>
      <ol v-if="tokenForm.guide?.steps?.length" class="market-steps" style="margin-bottom:12px">
        <li v-for="(st, i) in tokenForm.guide.steps" :key="i">{{ st }}</li>
      </ol>
      <el-button v-if="tokenForm.guide?.whereUrl" link type="primary" size="small" @click="openExternal(tokenForm.guide!.whereUrl!)">
        {{ tokenForm.guide?.whereLabel || '去申请令牌' }} ↗
      </el-button>
      <el-form label-width="80px" style="margin-top:10px">
        <el-form-item label="令牌名称">
          <el-input v-model="tokenForm.credName" placeholder="如：GitHub PAT" />
        </el-form-item>
        <el-form-item label="访问令牌">
          <el-input v-model="tokenForm.secret" type="textarea" :rows="3" placeholder="粘贴令牌（提交后加密存储，明文不回显）" />
        </el-form-item>
      </el-form>
      <div v-if="tokenForm.guide?.dataSharingNotice" class="market-note market-share">{{ tokenForm.guide.dataSharingNotice }}</div>
      <template #footer>
        <el-button @click="tokenDialog = false">取消</el-button>
        <el-button type="primary" :loading="tokenSaving" @click="submitTokenConnector">保存并连接</el-button>
      </template>
    </el-dialog>

    <!-- 自定义端点引导：步骤 + 一键去生成 + 粘贴专属 URL -->
    <el-dialog v-model="urlDialog" :title="`配置 ${urlForm.name} 端点`" width="560px" class="el-dialog--sm" :close-on-click-modal="false">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom:12px">
        <template #title>{{ urlForm.guide?.prepare || '粘贴该连接器的专属端点地址' }}</template>
      </el-alert>
      <ol v-if="urlForm.guide?.steps?.length" class="market-steps" style="margin-bottom:12px">
        <li v-for="(st, i) in urlForm.guide.steps" :key="i">{{ st }}</li>
      </ol>
      <el-button v-if="urlForm.guide?.whereUrl" link type="primary" size="small" @click="openExternal(urlForm.guide!.whereUrl!)">
        {{ urlForm.guide?.whereLabel || '去生成端点' }} ↗
      </el-button>
      <el-form label-width="80px" style="margin-top:10px">
        <el-form-item label="端点地址">
          <el-input v-model="urlForm.url" placeholder="https://..." />
          <div class="form-tip">通常是你在该平台生成的、已绑定账号授权的专属 URL。</div>
        </el-form-item>
      </el-form>
      <div v-if="urlForm.guide?.dataSharingNotice" class="market-note market-share">{{ urlForm.guide.dataSharingNotice }}</div>
      <template #footer>
        <el-button @click="urlDialog = false">取消</el-button>
        <el-button type="primary" :loading="urlSaving" @click="submitUrlConnector">保存并连接</el-button>
      </template>
    </el-dialog>

    <!-- 查看明文 -->
    <el-dialog v-model="revealDialog" :title="`查看凭证明文：${revealName}`" width="520px" class="el-dialog--sm">
      <el-alert type="warning" :closable="false" show-icon title="请妥善保存" description="明文仅在本次查看时返回，关闭后不可再获取，请立即复制。" style="margin-bottom:12px" />
      <el-input :model-value="revealText" type="textarea" :rows="3" readonly />
      <template #footer>
        <el-button @click="revealDialog = false">关闭</el-button>
        <el-button type="primary" @click="copyText(revealText)">复制</el-button>
      </template>
    </el-dialog>

    <!-- 签发入站访问凭证 -->
    <el-dialog v-model="keyDialog" title="签发访问凭证" width="520px" class="el-dialog--sm" :close-on-click-modal="false" @close="closeKeyDialog">
      <template v-if="!createdKey">
        <el-form label-width="90px">
          <el-form-item label="名称">
            <el-input v-model="keyForm.name" placeholder="如：给同事小王的接入凭证" />
          </el-form-item>
          <el-form-item label="有效期">
            <el-input-number v-model="keyForm.expiresInDays" :min="1" :max="3650" controls-position="right" style="width:180px" /> 天（留空=永久）
          </el-form-item>
        </el-form>
      </template>
      <template v-else>
        <el-alert type="warning" :closable="false" show-icon title="凭证已生成，请立即复制" description="明文仅显示这一次，关闭对话框后将无法再次查看，请妥善保存。" style="margin-bottom:12px" />
        <el-input :model-value="createdKey" type="textarea" :rows="3" readonly />
        <div class="form-tip">
          <el-button link type="primary" size="small" @click="copyText(createdKey)">复制凭证</el-button>
        </div>
      </template>
      <template #footer>
        <template v-if="!createdKey">
          <el-button @click="keyDialog = false">取消</el-button>
          <el-button type="primary" :loading="keySaving" @click="saveKey">签发</el-button>
        </template>
        <template v-else>
          <el-button type="primary" @click="keyDialog = false">完成</el-button>
        </template>
      </template>
    </el-dialog>

    <el-dialog v-model="toolsDialog" :title="`工具列表（${currentTools.length}）`" width="760px" class="tools-dialog">
      <div class="tools-dialog-body">
        <div v-if="currentTools.length === 0" class="tools-empty">
          <el-empty description="还没有注册工具，连接 MCP 服务后可在此查看" :image-size="80" />
        </div>
        <div v-for="t in currentTools" :key="t.name">
          <ToggleListRow
            :title="displayToolLabel(t)"
            :enabled="toolEnabledMap[t.name]"
            :switch-disabled="toolEnabledMap[t.name] !== false && currentTools.filter(x => toolEnabledMap[x.name] !== false).length <= 1"
            :row-disabled="!isToolEnabled(t)"
            @change="(v: boolean) => onToolToggle(t, v)"
          >
            <div class="tool-meta-row">
              <input
                class="tool-meta-input alias-input"
                :value="getToolMeta(t, 'alias')"
                :placeholder="'别名'"
                @blur="(e: any) => saveToolMeta(t, 'alias', e.target.value)"
                @keydown.enter.prevent="(e: any) => { (e.target as HTMLInputElement).blur() }"
              />
              <input
                class="tool-meta-input remark-input"
                :value="getToolMeta(t, 'remark')"
                :placeholder="'备注'"
                @blur="(e: any) => saveToolMeta(t, 'remark', e.target.value)"
                @keydown.enter.prevent="(e: any) => { (e.target as HTMLInputElement).blur() }"
              />
            </div>
            <div v-if="t.description" class="tool-card-desc" :class="{ expanded: expandedDescs[t.name] }" @click="toggleDesc(t.name)">
              {{ t.description }}
            </div>
            <div v-else class="tool-card-desc empty-desc">暂无描述</div>
            <SchemaViewer
              v-if="expandedSchema[t.name]"
              class="tool-schema-block"
              max-height="220px"
              :sections="[
                { label: '入参', text: fmtSchema(t.inputSchema) },
                { label: '出参', text: fmtSchema(t.outputSchema) },
              ]"
            />
            <template #actions>
              <el-button size="small" link type="primary" @click="showSchema(t)">Schema</el-button>
            </template>
          </ToggleListRow>
        </div>
      </div>
    </el-dialog>

    <el-dialog v-model="resourcesDialog" title="资源列表" width="720px">
      <!-- ★ 窄屏卡片（§3）：三弹窗表格固定列 ~620px，92vw 弹窗里必横滚 -->
      <el-table v-if="!isMobile" :data="currentResources" max-height="360" stripe>
        <el-table-column prop="uri" label="URI" min-width="240" />
        <el-table-column prop="name" label="名称" width="160" />
        <el-table-column prop="mimeType" label="MIME" width="140" />
        <el-table-column label="" width="80" align="center">
          <template #default="{ row }">
            <el-button size="small" link type="primary" @click="readRes(row)">读取</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="mcp-card-list">
        <div v-for="row in currentResources" :key="row.uri" class="mcp-card">
          <div class="mcp-card-mono">{{ row.uri }}</div>
          <div class="mcp-card-meta">
            <span>{{ row.name || '—' }}</span>
            <span v-if="row.mimeType">{{ row.mimeType }}</span>
          </div>
          <div class="mcp-card-actions">
            <el-button size="small" type="primary" plain @click="readRes(row)">读取</el-button>
          </div>
        </div>
      </div>
      <el-empty v-if="currentResources.length === 0" description="暂无资源" :image-size="80" />
    </el-dialog>

    <el-dialog v-model="promptsDialog" title="提示词列表" width="720px">
      <el-table v-if="!isMobile" :data="currentPrompts" max-height="360" stripe>
        <el-table-column prop="name" label="名称" width="200" />
        <el-table-column prop="description" label="描述" />
        <el-table-column label="参数" width="200">
          <template #default="{ row }">
            <el-tag v-for="a in (row.arguments || [])" :key="a.name" size="small" effect="plain" style="margin:0 2px 2px 0">
              {{ a.name }}{{ a.required ? '*' : '' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="" width="80" align="center">
          <template #default="{ row }">
            <el-button size="small" link type="primary" @click="getPromptContent(row)">获取</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-else class="mcp-card-list">
        <div v-for="row in currentPrompts" :key="row.name" class="mcp-card">
          <div class="mcp-card-head">
            <span class="mcp-card-name">{{ row.name }}</span>
            <el-button size="small" type="primary" plain @click="getPromptContent(row)">获取</el-button>
          </div>
          <div v-if="row.description" class="mcp-card-meta">{{ row.description }}</div>
          <div v-if="(row.arguments || []).length" class="mcp-card-tags">
            <el-tag v-for="a in (row.arguments || [])" :key="a.name" size="small" effect="plain">
              {{ a.name }}{{ a.required ? '*' : '' }}
            </el-tag>
          </div>
        </div>
      </div>
      <el-empty v-if="currentPrompts.length === 0" description="还没有提示词，添加提示词后可在此管理" :image-size="80" />
    </el-dialog>

    <el-dialog v-model="contentDialog" :title="contentTitle" width="640px">
      <pre class="preview-content">{{ contentText }}</pre>
    </el-dialog>

    <el-dialog v-model="logDialog" title="连接日志" width="680px">
      <el-table v-if="!isMobile" :data="currentLogs" max-height="400" size="small" stripe>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ new Date(row.time).toLocaleString() }}</template>
        </el-table-column>
        <el-table-column prop="method" label="方法" min-width="160" />
        <el-table-column label="结果" width="80" align="center">
          <template #default="{ row }">
            <el-tag :type="row.ok ? 'success' : 'danger'" size="small" effect="dark">{{ row.ok ? '成功' : '失败' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="msg" label="说明" min-width="100" />
      </el-table>
      <div v-else class="mcp-card-list">
        <div v-for="(row, i) in currentLogs" :key="i" class="mcp-card">
          <div class="mcp-card-head">
            <span class="mcp-card-meta" style="margin: 0;">{{ new Date(row.time).toLocaleString() }}</span>
            <el-tag :type="row.ok ? 'success' : 'danger'" size="small" effect="dark">{{ row.ok ? '成功' : '失败' }}</el-tag>
          </div>
          <div class="mcp-card-mono">{{ row.method }}</div>
          <div v-if="row.msg" class="mcp-card-meta">{{ row.msg }}</div>
        </div>
      </div>
      <el-empty v-if="currentLogs.length === 0" description="还没有调用日志，触发一次工具调用后在此查看" :image-size="80" />
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { Plus, Connection, More, Link, Document, Switch, Tickets, List, Delete as DeleteIcon, Lock, Refresh as RefreshIcon, Upload } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useMcpStore } from '../stores';
import { useAuthStore } from '../stores';
import { useVaultStore } from '../stores/vault';
import type { McpTransport, McpTool } from '@yan-zhi/shared';
import SearchToolbar from './common/SearchToolbar.vue';
import GlassCard from './common/GlassCard.vue';
import CardGrid from './common/CardGrid.vue';
import SchemaViewer from './common/SchemaViewer.vue';
import ToggleListRow from './common/ToggleListRow.vue';
import { useIsMobile } from '../composables/useIsMobile';

const props = defineProps<{
  /** 深链聚焦：/mcp/:id 迁移后由 /tools?focus=<id> 传入，挂载后自动打开该服务的工具面板 */
  focusServerId?: string;
}>();

const store = useMcpStore();
const auth = useAuthStore();
const vaultStore = useVaultStore();
const vaultDialog = ref(false);
const vaultSaving = ref(false);
const vaultForm = ref({ name: '', kind: 'generic', secret: '' });
const isMobile = useIsMobile();
const activeTab = ref<'market' | 'servers' | 'credentials'>('market');
const tabOptions = [
  { label: '连接器市场', value: 'market' },
  { label: 'MCP 服务', value: 'servers' },
  { label: '凭证管理', value: 'credentials' },
  { label: '凭证保管箱', value: 'vault' },
  { label: '对外访问', value: 'inbound' },
];
const showAdd = ref(false);
const importDialog = ref(false);
const importText = ref('');
const importing = ref(false);
const importResult = ref<{ created: number; skipped: string[]; errors: Array<{ name: string; error: string }> } | null>(null);
const searchQuery = ref('');
const toolsDialog = ref(false);
const resourcesDialog = ref(false);
const promptsDialog = ref(false);
const logDialog = ref(false);
const contentDialog = ref(false);
const contentTitle = ref('');
const contentText = ref('');
const currentServerId = ref('');
const form = ref({
  name: '', transport: 'stdio' as McpTransport,
  command: '', url: '', autoReconnect: true, reconnectInterval: 5000, autoConnect: true,
  authCredentialId: '' as string,
});
const argsText = ref('');
const envText = ref('');
const headersText = ref('');

// 预置连接器：一键填充「新增 MCP」表单，复用既有 precheck→save→connect 流程。
// ★ 只描述连接层，不写死任何模型名/价格；command 走 npx 自动拉包型启动器，
//   **不打进安装包**——首次连接时才把包拉到 npx 缓存（runtime-installer 已识别 npx/pnpm 为 autoPull）。
// ★ stdio 仅在 Electron 桌面端可用；isStdioSupported() 为假时预置按钮自动禁用（与表单一致）。
interface McpPreset {
  key: string; label: string; desc: string;
  name: string; transport: McpTransport; command: string; args: string[]; env?: Record<string, string>;
}
const MCP_PRESETS: McpPreset[] = [
  {
    key: 'codegraph',
    label: 'CodeGraph 代码图谱',
    desc: '多语言/超大仓的代码关系图谱（本地 SQLite，源码不出网；默认已关遥测）。支持 TS/JS/Java/Go/Python/Rust/C#/Swift 等 20+ 语言，**不含 Godot GDScript 等冷门语言**——冷门语言项目仍用内置工具。启用后在项目根跑 codegraph init 建图；MCP 默认暴露 codegraph_explore，智能体调用时传 projectPath=项目根。首次连接 npx 自动拉包，不打进安装包。',
    name: 'CodeGraph',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@colbymchenry/codegraph', 'serve', '--mcp'],
    env: { CODEGRAPH_TELEMETRY: '0' },
  },
];

function applyPreset(p: McpPreset) {
  if (p.transport === 'stdio' && !store.isStdioSupported()) {
    ElMessage.warning('stdio 仅在 Electron 桌面端可用'); return;
  }
  resetForm();
  form.value.name = p.name;
  form.value.transport = p.transport;
  form.value.command = p.command;
  argsText.value = p.args.join('\n');
  if (p.env) envText.value = Object.entries(p.env).map(([k, v]) => `${k}=${v}`).join('\n');
  showAdd.value = true;
  if (p.transport === 'stdio') {
    setStatus('已填充预置配置：点「测试连接」会先做依赖预检（npx 首次连接会自动拉包，请稍候）', 'ok');
  }
}

const testingForm = ref(false);
const saving = ref(false);
const formStatus = ref('');
const formStatusType = ref<'ok' | 'err'>('ok');
const previewTools = ref<McpTool[]>([]);

// ===== 凭证/令牌保险库 =====
const credDialog = ref(false);
const credSaving = ref(false);
const genBusy = ref(false);
const credForm = ref({
  id: '', name: '', scheme: 'bearer' as 'bearer' | 'raw', target: 'header' as 'header' | 'env',
  key: '', secret: '',
});
const revealDialog = ref(false);
const revealName = ref('');
const revealText = ref('');

function openCredAdd() {
  credForm.value = { id: '', name: '', scheme: 'bearer', target: 'header', key: '', secret: '' };
  credDialog.value = true;
}

async function genToken() {
  genBusy.value = true;
  try {
    credForm.value.secret = await store.generateCredentialToken();
  } catch (e: any) {
    ElMessage.error(e?.message || '生成失败');
  } finally {
    genBusy.value = false;
  }
}

async function saveCred() {
  if (!credForm.value.name.trim()) { ElMessage.warning('请填写名称'); return; }
  if (!credForm.value.secret.trim()) { ElMessage.warning('请填写或生成密钥'); return; }
  if (credForm.value.scheme === 'raw' && !credForm.value.key.trim()) { ElMessage.warning('Raw 模式需填写键名'); return; }
  credSaving.value = true;
  try {
    await store.createCredential({
      name: credForm.value.name.trim(), scheme: credForm.value.scheme, target: credForm.value.target,
      key: credForm.value.key.trim() || undefined, secret: credForm.value.secret.trim(),
    });
    credDialog.value = false;
    ElMessage.success('凭证已加密保存');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    credSaving.value = false;
  }
}

async function revealCred(c: any) {
  try {
    revealText.value = await store.revealCredential(c.id);
    revealName.value = c.name;
    revealDialog.value = true;
  } catch (e: any) {
    ElMessage.error(e?.message || '查看失败');
  }
}

async function delCred(c: any) {
  try {
    await ElMessageBox.confirm(`删除凭证「${c.name}」？已绑定的服务将失去鉴权，需重新配置。`, '提示', { type: 'warning' });
    await store.deleteCredential(c.id);
    ElMessage.success('已删除');
  } catch {}
}

async function copyText(t: string) {
  try {
    await navigator.clipboard.writeText(t);
    ElMessage.success('已复制');
  } catch {
    ElMessage.warning('复制失败，请手动选择');
  }
}

// ===== 入站 MCP 访问凭证 =====
const mcpEndpoint = `${location.origin}/mcp`;
const keyDialog = ref(false);
const keySaving = ref(false);
const keyForm = ref({ name: '', expiresInDays: undefined as number | undefined });
const createdKey = ref('');

function openKeyAdd() {
  keyForm.value = { name: '', expiresInDays: undefined };
  createdKey.value = '';
  keyDialog.value = true;
}

async function saveKey() {
  if (!keyForm.value.name.trim()) { ElMessage.warning('请填写名称'); return; }
  keySaving.value = true;
  try {
    const r = await store.createAccessKey(keyForm.value.name.trim(), keyForm.value.expiresInDays);
    createdKey.value = r.key;
    ElMessage.success('凭证已签发');
  } catch (e: any) {
    ElMessage.error(e?.message || '签发失败');
  } finally {
    keySaving.value = false;
  }
}

function closeKeyDialog() {
  // 关闭后明文不再可见，刷新列表
  createdKey.value = '';
  store.loadAccessKeys();
}

async function revokeKey(k: any) {
  try {
    await ElMessageBox.confirm(`撤销访问凭证「${k.name}」？外部客户端将立即失去接入权限。`, '提示', { type: 'warning' });
    await store.revokeAccessKey(k.id);
    ElMessage.success('已撤销');
  } catch {}
}

const toolEnabledMap = ref<Record<string, boolean>>({});
const expandedDescs = ref<Record<string, boolean>>({});
const expandedSchema = ref<Record<string, boolean>>({});
const toolMetaMap = ref<Record<string, { alias: string; remark: string }>>({});

/** 按名称过滤（原独立页无此逻辑外的差异：过滤后空态与全空态文案区分） */
const filteredServers = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return store.servers;
  return store.servers.filter((s) => (s.name || '').toLowerCase().includes(q));
});

// ── 凭证 / 访问凭证列表搜索（两个 tab 此前都是裸列，凭证一多就找不到） ──
const credQuery = ref('');
const filteredCredentials = computed(() => {
  const q = credQuery.value.trim().toLowerCase();
  if (!q) return store.credentials;
  return store.credentials.filter((c: any) =>
    (c.name || '').toLowerCase().includes(q)
    || (c.key || '').toLowerCase().includes(q)
    || (c.scheme || '').toLowerCase().includes(q)
    || (c.target || '').toLowerCase().includes(q),
  );
});
const keyQuery = ref('');
const filteredAccessKeys = computed(() => {
  const q = keyQuery.value.trim().toLowerCase();
  if (!q) return store.accessKeys;
  return store.accessKeys.filter((k: any) =>
    (k.name || '').toLowerCase().includes(q) || (k.keyPrefix || '').toLowerCase().includes(q),
  );
});

function initToolMap() {
  const tools = currentTools.value;
  for (const t of tools) {
    if (!(t.name in toolEnabledMap.value)) {
      toolEnabledMap.value[t.name] = t.enabled !== false;
    }
  }
}
function isToolEnabled(t: McpTool) {
  return toolEnabledMap.value[t.name] !== false;
}
async function onToolToggle(t: McpTool, v: boolean) {
  toolEnabledMap.value[t.name] = v;
  await store.setToolEnabled(currentServerId.value, t.name, v);
}
function displayToolLabel(t: McpTool): string {
  const alias = toolMetaMap.value[t.name]?.alias || t.alias;
  const parts: string[] = [t.name];
  if (alias) parts.push(`[${alias}]`);
  return parts.join(' ');
}
function getToolMeta(t: McpTool, field: 'alias' | 'remark'): string {
  return toolMetaMap.value[t.name]?.[field] ?? (t[field] as string) ?? '';
}
async function saveToolMeta(t: McpTool, field: 'alias' | 'remark', val: string) {
  const trim = val.trim();
  const current = (t[field] as string) || '';
  if (trim === current) {
    if (toolMetaMap.value[t.name]) {
      delete toolMetaMap.value[t.name][field];
      if (!toolMetaMap.value[t.name].alias && !toolMetaMap.value[t.name].remark) {
        delete toolMetaMap.value[t.name];
      }
      await store.updateToolMeta(currentServerId.value, t.name, { [field]: current || '' });
    }
    return;
  }
  if (!toolMetaMap.value[t.name]) toolMetaMap.value[t.name] = { alias: '', remark: '' };
  toolMetaMap.value[t.name][field] = trim;
  await store.updateToolMeta(currentServerId.value, t.name, { [field]: trim || '' });
}
function toggleDesc(name: string) {
  expandedDescs.value[name] = !expandedDescs.value[name];
}

const transportOptions = computed(() => [
  { label: 'stdio', value: 'stdio', disabled: !store.isStdioSupported() },
  { label: 'SSE', value: 'sse' },
  { label: 'HTTP', value: 'http' },
]);

const stdioUnsupportedTitle = computed(() =>
  store.isDesktop()
    ? '当前桌面端壳未实现 stdio JSON-RPC，请使用 Electron 桌面端或改用 SSE/HTTP'
    : '当前为浏览器环境，stdio 协议仅在 Electron 桌面端可用',
);

onMounted(async () => {
  await store.loadServers();
  await store.loadCredentials();
  await vaultStore.loadCredentials().catch(() => {});
  await store.loadAccessKeys();
  await store.loadTemplates().catch(() => {});
  await refreshAuthStates().catch(() => {});
  // 深链聚焦：原 /mcp/:id 直达，迁移后由 /tools?focus=<id> 传入
  if (props.focusServerId && store.servers.some((s) => s.id === props.focusServerId)) {
    showTools(props.focusServerId);
  }
});

const currentTools = computed(() => store.tools[currentServerId.value] || []);
const currentResources = computed(() => store.resources[currentServerId.value] || []);
const currentPrompts = computed(() => store.prompts[currentServerId.value] || []);
const currentLogs = computed(() => store.getLogs(currentServerId.value));

function openAdd() {
  resetForm();
  showAdd.value = true;
}

function openVaultAdd() {
  vaultForm.value = { name: '', kind: 'generic', secret: '' };
  vaultDialog.value = true;
}

async function saveVaultCred() {
  if (!vaultForm.value.name.trim() || !vaultForm.value.secret.trim()) {
    ElMessage.warning('请填写名称与密钥'); return;
  }
  vaultSaving.value = true;
  try {
    await vaultStore.createCredential({
      name: vaultForm.value.name.trim(),
      kind: vaultForm.value.kind.trim() || 'generic',
      secret: vaultForm.value.secret,
    });
    ElMessage.success('凭证已加密保存');
    vaultDialog.value = false;
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    vaultSaving.value = false;
  }
}

async function forgetVaultCred(c: { id: string; name: string }) {
  try {
    await ElMessageBox.confirm(`删除后无法恢复，智能体也将失去「${c.name}」的句柄。确定忘掉？`, '忘掉凭证', { type: 'warning' });
  } catch { return; }
  try {
    await vaultStore.deleteCredential(c.id);
    ElMessage.success('已忘掉');
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

function openImport() {
  importText.value = '';
  importResult.value = null;
  importDialog.value = true;
}

async function submitImport() {
  if (!importText.value.trim()) { ElMessage.warning('请粘贴 mcpServers JSON 配置'); return; }
  importing.value = true;
  try {
    const r = await store.importServers(importText.value);
    importResult.value = r;
    if (r.created > 0) ElMessage.success(`已导入 ${r.created} 个 MCP 服务`);
    else if (r.skipped.length > 0) ElMessage.info('服务已存在，均已跳过');
    else ElMessage.error(r.errors[0]?.error || '导入失败');
  } catch (e: any) {
    ElMessage.error(e?.message || '导入失败');
  } finally {
    importing.value = false;
  }
}

function cancelDialog() {
  if (testingForm.value) store.cancelTest();
  showAdd.value = false;
  testingForm.value = false;
  formStatus.value = '';
  previewTools.value = [];
}

function setStatus(msg: string, type: 'ok' | 'err' = 'ok') {
  formStatus.value = msg;
  formStatusType.value = type;
}

function parseForm() {
  const args = argsText.value.split('\n').map((s) => s.trim()).filter(Boolean);
  const env: Record<string, string> = {};
  envText.value.split('\n').forEach((line) => {
    const m = line.match(/^([^=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  });
  const headers: Record<string, string> = {};
  headersText.value.split('\n').forEach((line) => {
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (m) headers[m[1].trim()] = m[2].trim();
  });
  return { args, env, headers };
}

async function testForm() {
  if (form.value.transport === 'stdio' && !store.isStdioSupported()) { ElMessage.warning('当前环境不支持 stdio，请改用 SSE/HTTP'); return; }
  if (form.value.transport === 'stdio' && !form.value.command) { ElMessage.warning('请填写 command'); return; }
  if (form.value.transport !== 'stdio' && !form.value.url) { ElMessage.warning('请填写 URL'); return; }
  testingForm.value = true;
  formStatus.value = '';
  previewTools.value = [];
  try {
    const { args, env, headers } = parseForm();
    // ★ 依赖预检（P3b）：先探 command 是否存在，再试连接。
    //   理由：测试连接失败时抛的是「连接失败」，用户分不清是命令没装还是配置写错；
    //   预检把原因说清（并识别 npx/uvx 这类自动拉包型启动器 —— 那类"包不在本机"不是错误）。
    if (form.value.transport === 'stdio') {
      try {
        const pre = await store.precheckServer(form.value.command, args);
        if (pre && !pre.probe.available) {
          const planNote = pre.plan && pre.plan.decision === 'confirm'
            ? `安装需先确认（${pre.plan.reason}）`
            : '';
          setStatus(`依赖检查未通过：${pre.probe.hint}${planNote ? ` ${planNote}` : ''}`, 'err');
          ElMessage.error('命令不可用，请先安装或改用存在的可执行文件');
          return;
        }
        if (pre && pre.probe.autoPull) {
          // 自动拉包型启动器：首次连接会拉包，提示一下避免用户以为卡住
          setStatus(`${pre.probe.hint} 首次连接可能需要下载包，请稍候…`, 'ok');
        }
      } catch { /* 预检失败不阻塞测试（老后端没有该接口时静默跳过） */ }
    }
    const r = await store.testServerConfig({
      transport: form.value.transport, command: form.value.command,
      args, env, url: form.value.url, headers,
    });
    if (r.ok) {
      setStatus(`${r.msg}（${r.durationMs}ms）`, 'ok');
      previewTools.value = r.tools || [];
    } else {
      setStatus(r.msg, 'err');
      ElMessage.error(r.msg);
    }
  } finally {
    testingForm.value = false;
  }
}

async function save() {
  if (!form.value.name) { ElMessage.warning('名称必填'); return; }
  if (form.value.transport === 'stdio' && !store.isStdioSupported()) { ElMessage.warning('当前环境不支持 stdio，请改用 SSE/HTTP'); return; }
  if (form.value.transport === 'stdio' && !form.value.command) { ElMessage.warning('stdio 需要 command'); return; }
  if (form.value.transport !== 'stdio' && !form.value.url) { ElMessage.warning('sse/http 需要 URL'); return; }

  saving.value = true;
  try {
    const { args, env, headers } = parseForm();
    const server = await store.addServer({
      name: form.value.name, transport: form.value.transport,
      command: form.value.command, args, env, url: form.value.url, headers,
      autoReconnect: form.value.autoReconnect, reconnectInterval: form.value.reconnectInterval,
      autoConnect: form.value.autoConnect,
      authCredentialId: form.value.authCredentialId || null,
    });
    showAdd.value = false;
    resetForm();
    ElMessage.success('已添加，正在连接…');
    const r = await store.connect(server.id);
    if (r.ok) ElMessage.success(r.msg);
    else ElMessage.warning(r.msg);
  } finally {
    saving.value = false;
  }
}

function resetForm() {
  form.value = { name: '', transport: store.isStdioSupported() ? 'stdio' : 'sse', command: '', url: '', autoReconnect: true, reconnectInterval: 5000, autoConnect: true, authCredentialId: '' };
  argsText.value = ''; envText.value = ''; headersText.value = '';
  formStatus.value = ''; previewTools.value = [];
}

async function connect(id: string) {
  const r = await store.connect(id);
  if (r.ok) ElMessage.success(r.msg);
  else ElMessage.error(r.msg);
}

function showTools(id: string) { currentServerId.value = id; initToolMap(); toolsDialog.value = true; }
function showResources(id: string) { currentServerId.value = id; resourcesDialog.value = true; }
function showPrompts(id: string) { currentServerId.value = id; promptsDialog.value = true; }
function showLog(id: string) { currentServerId.value = id; logDialog.value = true; }

function handleCmd(cmd: string, id: string) {
  switch (cmd) {
    case 'resources': showResources(id); break;
    case 'prompts': showPrompts(id); break;
    case 'logs': showLog(id); break;
    case 'delete': del(id); break;
  }
}

async function readRes(row: any) {
  const r = await store.readResource(currentServerId.value, row.uri);
  if (r.ok) {
    contentTitle.value = `资源：${row.uri}`;
    contentText.value = JSON.stringify(r.contents, null, 2);
    contentDialog.value = true;
  } else {
    ElMessage.error(r.msg || '读取失败');
  }
}

async function getPromptContent(row: any) {
  const args: Record<string, string> = {};
  const argList = row.arguments || [];
  if (argList.length > 0) {
    for (const a of argList) {
      const v = await ElMessageBox.prompt(`参数 ${a.name}${a.description ? ' - ' + a.description : ''}`, `提示词：${row.name}`, {
        confirmButtonText: '确定', cancelButtonText: '取消',
        inputValidator: (val) => a.required ? !!val?.trim() : true,
      }).catch(() => null);
      if (v === null) return;
      args[a.name] = v as unknown as string;
    }
  }
  const r = await store.getPrompt(currentServerId.value, row.name, args);
  if (r.ok) {
    contentTitle.value = `提示词：${row.name}`;
    contentText.value = JSON.stringify(r.result, null, 2);
    contentDialog.value = true;
  } else {
    ElMessage.error(r.msg || '获取失败');
  }
}

function showSchema(tool: any) {
  expandedSchema.value[tool.name] = !expandedSchema.value[tool.name];
}
function fmtSchema(schema: unknown): string {
  if (!schema || (typeof schema === 'object' && Object.keys(schema as object).length === 0)) return '（无）';
  try { return JSON.stringify(schema, null, 2); } catch { return String(schema); }
}

async function del(id: string) {
  try {
    await ElMessageBox.confirm('删除该 MCP 服务？关联工具也会一并删除', '提示', { type: 'warning', confirmButtonClass: 'yz-confirm-danger' });
    await store.deleteServer(id);
    ElMessage.success('已删除');
  } catch {}
}

// ===== 连接器市场 =====
const serverApiMode = computed(() => !!auth.useServerApi);
const marketLoading = ref(false);
// templateId → 该连接器的 OAuth 授权态（authorized/pending/expired/...），仅 oauth 卡会填充
const marketAuth = ref<Record<string, { authState: string; message: string }>>({});
const cardBusy = ref<Record<string, boolean>>({});

function normUrl(u: string): string {
  return String(u || '').trim().replace(/\/+$/, '').toLowerCase();
}
function inferInstall(tpl: any): 'oauth' | 'token' | 'manual' {
  if (tpl.install) return tpl.install;
  return tpl.auth?.mode === 'oauth2.1' ? 'oauth' : 'manual';
}
/** 按 url + 安装名匹配已建连接（GitHub 两条卡共享 url，靠 name 区分；urlEditable 类用户地址各异，按 name 匹配）。 */
function findServer(tpl: any) {
  if (tpl.urlEditable) return store.servers.find((s: any) => s.name === tpl.name);
  return store.servers.find((s: any) => s.url && normUrl(s.url) === normUrl(tpl.url) && s.name === tpl.name);
}

const marketGroups = computed(() => {
  const byCat = new Map<string, any[]>();
  for (const tpl of store.templates as any[]) {
    const install = inferInstall(tpl);
    const server = findServer(tpl);
    const authInfo = marketAuth.value[tpl.id];
    const authState = authInfo?.authState || (install === 'oauth' ? 'not_authorized' : '');
    const connected = !!server && server.status === 'connected';
    let dotClass = 'disconnected';
    let statusText = install === 'oauth' ? '待授权' : install === 'token' ? '未连接' : (tpl.urlEditable ? '未配置' : '未添加');
    let actionLabel = install === 'oauth' ? '连接' : install === 'token' ? '使用令牌连接' : (tpl.urlEditable ? '配置端点' : '添加');
    if (install === 'oauth') {
      if (connected) { dotClass = 'connected'; statusText = '已连接'; actionLabel = '重新连接'; }
      else if (authState === 'authorized') { statusText = '待连接'; actionLabel = '连接'; }
      else if (authState === 'pending') { statusText = '授权中…'; actionLabel = '重新授权'; }
      else if (authState === 'expired' || authState === 'revoked' || authState === 'reauthorization_required') {
        dotClass = 'error'; statusText = '需重新授权'; actionLabel = '重新授权';
      } else if (server) { statusText = '待授权'; actionLabel = '去授权'; }
    } else if (install === 'token') {
      if (connected) { dotClass = 'connected'; statusText = '已连接'; actionLabel = '重新连接'; }
      else if (server) { statusText = '已配置'; actionLabel = '连接'; }
    } else if (server) {
      dotClass = connected ? 'connected' : 'disconnected';
      statusText = connected ? '已连接' : (tpl.urlEditable ? '已配置端点' : '已添加');
      actionLabel = '重新连接';
    }
    const card = {
      tpl, install,
      matchedServerId: server?.id || '',
      toolCount: server ? (store.tools[server.id]?.length || 0) : 0,
      authState, dotClass, statusText, actionLabel,
      busy: !!cardBusy.value[tpl.id],
    };
    const cat = tpl.category || '其他';
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)!.push(card);
  }
  const order = ['开发', '文档', '监控', '协作', '设计', '部署', '数据', '业务', '创作', '其他'];
  return [...byCat.entries()]
    .sort((a, b) => (order.indexOf(a[0]) - order.indexOf(b[0])) || a[0].localeCompare(b[0]))
    .map(([category, items]) => ({ category, items }));
});

function openExternal(url: string) {
  if (url) window.open(url, '_blank', 'noopener');
}

/** 读取已安装 oauth 连接的授权态，回填市场卡。 */
async function refreshAuthStates() {
  const tasks: Promise<void>[] = [];
  for (const tpl of store.templates as any[]) {
    if (inferInstall(tpl) !== 'oauth') continue;
    const server = findServer(tpl);
    if (!server) { marketAuth.value[tpl.id] = { authState: 'not_authorized', message: '' }; continue; }
    tasks.push((async () => {
      try {
        const st = await store.oauthStatus(server.id);
        marketAuth.value[tpl.id] = { authState: st.status, message: st.message };
        if (st.status === 'authorized') { await store.connect(server.id); }
      } catch { /* 单卡失败不阻断 */ }
    })());
  }
  await Promise.allSettled(tasks);
}

async function refreshMarket() {
  marketLoading.value = true;
  try {
    await store.loadServers();
    await store.loadTemplates();
    await refreshAuthStates();
  } finally {
    marketLoading.value = false;
  }
}

async function connectOauthServer(card: any) {
  let serverId = card.matchedServerId;
  if (!serverId) {
    const s = await store.addServer({
      name: card.tpl.name, transport: card.tpl.transport || 'http', url: card.tpl.url,
      autoConnect: false, autoReconnect: true,
    });
    serverId = s.id;
    await store.loadServers();
  }
  const url = await store.startOAuth(serverId);
  marketAuth.value[card.tpl.id] = { authState: 'pending', message: '已打开授权窗口' };
  window.open(url, '_blank', 'noopener');
  ElMessage.success('已打开授权窗口，完成授权后点「刷新状态」即可回连');
}

async function installConnector(card: any) {
  if (!serverApiMode.value) { ElMessage.warning('请在登录后的服务端模式下连接官方连接器'); return; }
  if (card.install === 'token') {
    tokenForm.value = {
      templateId: card.tpl.id, name: card.tpl.name,
      credName: `${card.tpl.name} 令牌`, secret: '',
      scheme: card.tpl.credentialScheme || 'bearer',
      guide: { ...(card.tpl.authGuide || {}), dataSharingNotice: card.tpl.dataSharingNotice },
      url: card.tpl.url, transport: card.tpl.transport || 'http',
    };
    tokenDialog.value = true;
    return;
  }
  cardBusy.value[card.tpl.id] = true;
  try {
    if (card.install === 'oauth') {
      if (card.dotClass === 'connected') {
        await connect(card.matchedServerId);
      } else {
        await connectOauthServer(card);
      }
    } else if (card.tpl.urlEditable) {
      // 用户自备专属端点（Zapier 等）：打开引导弹窗，粘贴地址后再建连
      urlForm.value = {
        templateId: card.tpl.id, name: card.tpl.name,
        url: card.tpl.url || '', transport: card.tpl.transport || 'http',
        guide: { ...(card.tpl.authGuide || {}), dataSharingNotice: card.tpl.dataSharingNotice },
      };
      urlDialog.value = true;
    } else {
      // manual：直接建连并尝试连接
      const s = await store.addServer({
        name: card.tpl.name, transport: card.tpl.transport || 'http', url: card.tpl.url,
        autoConnect: false,
      });
      await store.loadServers();
      const r = await store.connect(s.id);
      if (r.ok) ElMessage.success(r.msg); else ElMessage.warning(r.msg);
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '操作失败');
  } finally {
    cardBusy.value[card.tpl.id] = false;
  }
}

async function revokeConnector(card: any) {
  if (!card.matchedServerId) return;
  try {
    await store.revokeOAuth(card.matchedServerId);
    marketAuth.value[card.tpl.id] = { authState: 'revoked', message: '' };
    ElMessage.success('已撤销授权');
  } catch (e: any) {
    ElMessage.error(e?.message || '撤销失败');
  }
}

// 令牌引导弹窗
const tokenDialog = ref(false);
const tokenSaving = ref(false);
const tokenForm = ref<{
  templateId: string; name: string; credName: string; secret: string;
  scheme: 'bearer' | 'raw'; url: string; transport: string;
  guide: { prepare?: string; whereUrl?: string; whereLabel?: string; steps?: string[]; scopesHint?: string; dataSharingNotice?: string };
}>({
  templateId: '', name: '', credName: '', secret: '', scheme: 'bearer', url: '', transport: 'http', guide: {},
});

async function submitTokenConnector() {
  if (!tokenForm.value.secret.trim()) { ElMessage.warning('请粘贴访问令牌'); return; }
  tokenSaving.value = true;
  try {
    const cred = await store.createCredential({
      name: tokenForm.value.credName.trim() || `${tokenForm.value.name} 令牌`,
      scheme: tokenForm.value.scheme, target: 'header', secret: tokenForm.value.secret.trim(),
    });
    const s = await store.addServer({
      name: tokenForm.value.name, transport: tokenForm.value.transport as any, url: tokenForm.value.url,
      autoConnect: false, authCredentialId: cred.id,
    });
    tokenDialog.value = false;
    tokenForm.value.secret = '';
    await store.loadServers();
    const r = await store.connect(s.id);
    if (r.ok) ElMessage.success(`已连接，${r.msg}`); else ElMessage.warning(r.msg || '已保存，但连接失败');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    tokenSaving.value = false;
  }
}

// 自定义端点引导弹窗（Zapier 等需用户专属 URL 的连接器）
const urlDialog = ref(false);
const urlSaving = ref(false);
const urlForm = ref<{
  templateId: string; name: string; url: string; transport: string;
  guide: { prepare?: string; whereUrl?: string; whereLabel?: string; steps?: string[]; dataSharingNotice?: string };
}>({ templateId: '', name: '', url: '', transport: 'http', guide: {} });

async function submitUrlConnector() {
  const url = urlForm.value.url.trim();
  if (!/^https?:\/\//i.test(url)) { ElMessage.warning('请填写 http(s):// 开头的端点地址'); return; }
  urlSaving.value = true;
  try {
    const s = await store.addServer({
      name: urlForm.value.name, transport: urlForm.value.transport as any, url, autoConnect: false,
    });
    urlDialog.value = false;
    await store.loadServers();
    const r = await store.connect(s.id);
    if (r.ok) ElMessage.success(`已连接，${r.msg}`); else ElMessage.warning(r.msg || '已保存端点，但连接失败（确认已在 Zapier 选好动作）');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    urlSaving.value = false;
  }
}
</script>

<style scoped>
.mcp-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 搜索框由 SearchToolbar 提供；本工具栏类仅供凭证/对外访问 tab 的提示行使用 */
.mcp-panel-toolbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* 连接中的服务卡片：GlassCard 之外仅保留状态描边 */
.connected { border-color: rgba(34, 197, 94, 0.25); }

.card-icon {
  width: 44px; height: 44px; border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  background: rgba(59, 130, 246, 0.1); color: var(--color-primary);
  flex-shrink: 0;
}
.card-icon.connected { background: rgba(34, 197, 94, 0.12); color: #22c55e; }

.card-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.status-dot {
  display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  flex-shrink: 0; transition: background 0.3s;
}
.status-dot.connected { background: #22c55e; box-shadow: 0 0 6px rgba(34,197,94,0.5); }
.status-dot.disconnected { background: #94a3b8; }
.status-dot.error { background: #ef4444; }

.card-body {
  background: color-mix(in srgb, var(--color-text) 3%, transparent);
  border-radius: 8px; padding: 10px 12px;
}
.card-addr {
  display: flex; align-items: center; gap: 8px;
  font-size: 12px; font-family: "JetBrains Mono", "Cascadia Code", monospace;
  color: var(--color-text-secondary); overflow: hidden;
}
.addr-cmd, .addr-url { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.card-stats { display: flex; gap: 14px; }
.stat { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--color-text-secondary); }

.form-tip { font-size: var(--font-size-xs); color: var(--color-text-secondary); margin-top: 4px; line-height: 1.5; }
.form-tip-warn { color: #f59e0b; }
.preset-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.preset-row .form-tip { width: 100%; margin-top: 2px; }

.dialog-actions-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 0 12px;
  border-top: 1px solid var(--el-border-color-lighter);
  margin-top: 8px;
}
.form-status { font-size: 12px; margin-left: auto; }
.form-status.ok { color: #22c55e; }
.form-status.err { color: #ef4444; }

.preview-tools {
  margin-top: 8px; border: 1px solid var(--glass-border); border-radius: 8px;
  padding: 8px 12px; max-height: 200px; overflow-y: auto;
  background: color-mix(in srgb, var(--color-text) 2%, transparent);
}
.preview-header { font-size: 12px; color: var(--color-text-secondary); padding-bottom: 6px; border-bottom: 1px solid var(--glass-border); margin-bottom: 6px; }
.preview-list { display: flex; flex-direction: column; gap: 4px; }
.preview-item { display: flex; gap: 8px; padding: 4px 6px; border-radius: 4px; font-size: 12px; }
.preview-item:hover { background: rgba(99, 102, 241, 0.06); }
.tool-name { font-family: "JetBrains Mono", monospace; color: var(--color-text); flex-shrink: 0; }
.tool-desc { color: var(--color-text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-content {
  background: color-mix(in srgb, var(--color-text) 3%, transparent); padding: 16px; border-radius: 8px;
  font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 12px;
  max-height: 500px; overflow: auto; white-space: pre-wrap; word-break: break-word;
}

.tools-dialog-body {
  max-height: 460px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px;
}
.tools-dialog-body::-webkit-scrollbar { width: 5px; }
.tools-dialog-body::-webkit-scrollbar-thumb { background: var(--scrollbar-thumb); border-radius: 999px; }
.tools-empty { padding: 40px 0; }

/* 工具行（含启用开关/Schema/别名备注）由 ToggleListRow 渲染 */
.tool-meta-row {
  display: flex; gap: 8px; padding: 0 0 0 24px; margin-bottom: 4px;
}
.tool-meta-input {
  flex: 1; height: 26px; padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--color-text) 8%, transparent); border-radius: 5px;
  font-size: 11px; outline: none; background: transparent;
  transition: border-color 0.15s; min-width: 0;
}
.tool-meta-input:focus { border-color: var(--color-primary); }
.tool-meta-input::placeholder { color: rgba(0, 0, 0, 0.3); font-style: italic; }

.tool-card-desc {
  font-size: 12px; color: var(--color-text-secondary); line-height: 1.5;
  padding-left: 24px;
  display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical;
  overflow: hidden; cursor: pointer; transition: all 0.2s;
  border-radius: 4px; padding: 2px 4px 2px 24px;
}
.tool-card-desc:hover { background: rgba(139, 92, 246, 0.06); }
.tool-card-desc.expanded { -webkit-line-clamp: unset; display: block; }
.tool-card-desc.empty-desc { font-style: italic; opacity: 0.5; cursor: default; }
.tool-card-desc.empty-desc:hover { background: none; }

/* 入参/出参行内展开块：SchemaViewer 根（.sv）叠加定位与衬底 */
.tool-schema-block {
  margin: 6px 0 0 24px; padding: 8px 10px; border-radius: 8px;
  background: color-mix(in srgb, var(--color-text) 6%, transparent); border: 1px solid var(--glass-border);
}
:root[data-theme="dark"] .tool-schema-block { background: rgba(255, 255, 255, 0.04); }

.cred-list { display: flex; flex-direction: column; gap: 10px; }
.cred-meta {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 4px;
}
.cred-time { font-size: 12px; color: var(--color-text-secondary); }
.mono { font-family: "JetBrains Mono", "Cascadia Code", monospace; }

/* 入站访问端点信息框 */
.endpoint-box { text-align: left; }
/* ★ 接入点 URL + 复制按钮同行：URL 是长串，不换行时按钮被挤出容器（P1 同构病灶） */
.endpoint-url { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 6px 0; }
.endpoint-url code, .endpoint-tip code {
  font-family: "JetBrains Mono", "Cascadia Code", monospace;
  background: color-mix(in srgb, var(--color-text) 6%, transparent); padding: 2px 6px; border-radius: 4px; font-size: 12px;
}
.endpoint-url code { color: var(--color-primary); word-break: break-all; min-width: 0; }
.endpoint-tip { font-size: 12px; color: var(--color-text-secondary); line-height: 1.6; }

@media (max-width: 767px) {
  .mcp-panel-toolbar { flex-wrap: wrap; }
}
</style>

<style scoped>
/* ★ 窄屏弹窗卡片（§3 表格卡片化：资源/提示词/日志三弹窗） */
.mcp-card-list { display: flex; flex-direction: column; gap: 8px; }
.mcp-card {
  border: 1px solid var(--glass-border, #e7e4dc); border-radius: 10px;
  padding: 9px 11px; display: flex; flex-direction: column; gap: 6px;
}
.mcp-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mcp-card-name { font-size: 13px; font-weight: 600; word-break: break-all; }
.mcp-card-mono { font-family: "JetBrains Mono", "Cascadia Code", monospace; font-size: 12px; word-break: break-all; }
.mcp-card-meta { font-size: 12px; color: var(--color-text-secondary); display: flex; flex-wrap: wrap; gap: 4px 10px; }
.mcp-card-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.mcp-card-actions { display: flex; gap: 6px; }
.mcp-card-actions .el-button { margin-left: 0; }
</style>

<style scoped>
/* ===== 连接器市场 ===== */
.market-intro {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 4px 0 2px;
}
.market-intro-text { display: flex; flex-direction: column; gap: 4px; }
.market-intro-text b { font-size: 15px; }
.market-intro-text span { font-size: 12px; color: var(--color-text-secondary); line-height: 1.6; max-width: 820px; }
.market-group { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
.market-group-title { font-size: 13px; font-weight: 600; color: var(--color-text-secondary); letter-spacing: .5px; }
.market-icon {
  width: 44px; height: 44px; border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  background: rgba(59, 130, 246, 0.1); color: var(--color-primary); flex-shrink: 0;
}
.market-status-text { font-size: 12px; color: var(--color-text-secondary); }
.market-desc {
  font-size: 13px; line-height: 1.6; color: var(--color-text-secondary);
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.market-more { margin-top: 4px; }
.market-more :deep(.el-collapse-item__header) { font-size: 12px; color: var(--color-text-secondary); height: 34px; line-height: 34px; border-bottom: none; }
.market-more :deep(.el-collapse-item__wrap) { border-bottom: none; }
.market-note { font-size: 12px; line-height: 1.6; color: var(--color-text-secondary); margin: 4px 0; }
.market-note-warn { color: #f59e0b; }
.market-share { padding-top: 4px; border-top: 1px dashed var(--glass-border, #e7e4dc); margin-top: 8px; }
.market-steps { margin: 4px 0 4px 18px; padding: 0; }
.market-steps li { font-size: 12px; line-height: 1.7; color: var(--color-text-secondary); }
.logo-github { background: rgba(0, 0, 0, 0.08); }
.logo-notion { background: rgba(30, 30, 30, 0.08); }
.logo-sentry { background: rgba(99, 91, 255, 0.12); color: #635bff; }
.logo-linear { background: rgba(90, 89, 255, 0.12); color: #5e6ad2; }
.logo-figma { background: rgba(242, 78, 30, 0.12); color: #f24e1e; }
.logo-vercel { background: rgba(0, 0, 0, 0.08); }
.logo-cloudflare { background: rgba(243, 128, 31, 0.14); color: #f6821f; }
.logo-supabase { background: rgba(60, 222, 124, 0.16); color: #3ecf8e; }
.logo-stripe { background: rgba(99, 91, 255, 0.12); color: #635bff; }
.logo-atlassian { background: rgba(0, 82, 204, 0.12); color: #0052cc; }
:root[data-theme="dark"] .logo-github { background: rgba(255, 255, 255, 0.1); }
:root[data-theme="dark"] .logo-notion { background: rgba(255, 255, 255, 0.1); }
:root[data-theme="dark"] .logo-vercel { background: rgba(255, 255, 255, 0.12); }
</style>
