<template>
  <div class="qa-mode-page" :class="['qa-form-' + form, { 'qa-is-compact': isCompact }]">
    <SplitPane
      storage-key="qa-chat-shell"
      :default-size="380"
      :min="260"
      :max="620"
      :disabled="form !== 'work' || isCompact"
      collapsible
      aria-label="调整对话与工作台宽度"
    >
    <template #first>
    <aside v-if="form === 'work' && !isCompact" class="qa-chat-pane">
      <div class="qa-chat-head">
        <span class="qa-brand-icon"><el-icon :size="16"><Aim /></el-icon></span>
        <div>
          <strong>测试工程师</strong>
          <span>AI 设计检查、执行并归因</span>
          <span class="qa-task-chip" :title="qaConversationTitle">当前任务：{{ qaConversationTitle }}</span>
        </div>
      </div>
      <div class="qa-chat-body">
        <div v-if="!chatHasMessages" class="qa-chat-empty">
          <span class="qa-chat-empty-icon"><el-icon :size="24"><Aim /></el-icon></span>
          <h3>开始一次测试任务</h3>
          <p>描述目标、环境地址和期望结果，测试工程师会设计检查并执行。</p>
          <div class="qa-quick-prompts">
            <button type="button" @click="useQuickPrompt('检查 http://127.0.0.1:8080/api/health，确认状态码为 200、响应包含 ok，耗时不超过 500ms')">
              健康检查冒烟
            </button>
            <button type="button" @click="useQuickPrompt('根据当前项目接口实现，设计一组登录、鉴权和错误分支测试并执行')">
              设计接口回归
            </button>
            <button type="button" @click="useQuickPrompt('检查 127.0.0.1:9000 的 TCP 服务，发送 GET / HTTP/1.0 并核对响应包含 200 OK')">
              验证 TCP 响应
            </button>
          </div>
        </div>
        <div v-show="chatHasMessages" class="qa-chat-messages">
          <ChatMessageList />
        </div>
      </div>
      <ChatInputArea ref="chatInputRef" />
    </aside>

    </template>
    <template #second>
    <div v-show="form === 'review' || !isCompact" class="qa-shell">
    <header class="qa-topbar">
      <div class="qa-brand">
        <span class="qa-brand-icon"><el-icon :size="18"><Aim /></el-icon></span>
        <div class="qa-brand-copy">
          <strong>{{ disciplineTitle }}</strong>
          <span class="qa-node-chip">本机运行时</span>
          <span class="qa-task-chip" :title="qaConversationTitle">任务：{{ qaConversationTitle }}</span>
        </div>
      </div>
      <div v-if="discipline === 'protocol'" class="qa-top-actions">
        <el-select
          v-model="activeEnvId"
          size="small"
          class="qa-env-select"
          placeholder="选择环境"
          :disabled="!environments.length"
        >
          <el-option v-for="env in environments" :key="env.id" :label="env.name" :value="env.id" />
        </el-select>
        <button class="qa-btn" type="button" title="编辑环境变量" @click="openEnvDialog(false)">
          <el-icon><Setting /></el-icon>
          <span>变量</span>
        </button>
        <button class="qa-icon-btn" type="button" title="新建环境" aria-label="新建环境" @click="openEnvDialog(true)">
          <el-icon><Plus /></el-icon>
        </button>
      </div>
    </header>

    <nav class="qa-discipline-tabs" aria-label="测试类型">
      <button type="button" :class="{ active: discipline === 'protocol' }" @click="discipline = 'protocol'">接口与协议</button>
      <button type="button" :class="{ active: discipline === 'performance' }" @click="discipline = 'performance'">性能</button>
      <button type="button" :class="{ active: discipline === 'security' }" @click="discipline = 'security'">安全与渗透</button>
      <button
        v-if="appscanAvailable || appscanRevealed"
        type="button"
        :class="{ active: discipline === 'appscan' }"
        @click="discipline = 'appscan'"
      >HCL AppScan</button>
    </nav>

    <template v-if="discipline === 'protocol'">
    <nav class="qa-tabs" aria-label="测试工作台视图">
      <button type="button" :class="{ active: activeTab === 'debug' }" @click="activeTab = 'debug'">
        <el-icon><Monitor /></el-icon>
        <span>调试</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'runs' }" @click="activeTab = 'runs'">
        <el-icon><Document /></el-icon>
        <span>运行记录</span>
        <span class="qa-tab-count">{{ runs.length }}</span>
      </button>
      <div v-if="activeTab === 'debug'" class="qa-layout-switch" role="group" aria-label="响应区布局">
        <button
          v-for="opt in ([{ key: 'horizontal', label: '左右并排', icon: '◫' }, { key: 'vertical', label: '上下堆叠', icon: '◧' }, { key: 'tabs', label: '单栏切换', icon: '▣' }] as const)"
          :key="opt.key"
          type="button"
          :class="{ active: evidenceLayout === opt.key }"
          :title="opt.label"
          :aria-label="opt.label"
          @click="setEvidenceLayout(opt.key)"
        >{{ opt.icon }}</button>
      </div>
    </nav>

    <nav v-if="activeTab === 'debug' && evidenceLayout === 'tabs'" class="qa-evidence-tabs" aria-label="单栏视图切换">
      <button type="button" :class="{ active: evidencePane === 'editor' }" @click="evidencePane = 'editor'">请求编辑</button>
      <button type="button" :class="{ active: evidencePane === 'evidence' }" @click="evidencePane = 'evidence'">响应与证据</button>
    </nav>

    <nav v-if="isCompact" class="qa-mobile-nav" aria-label="移动端测试工作台分屏">
      <template v-if="activeTab === 'debug'">
        <button type="button" :class="{ active: mobileDebugPane === 'requests' }" @click="mobileDebugPane = 'requests'">集合</button>
        <button type="button" :class="{ active: mobileDebugPane === 'editor' }" @click="mobileDebugPane = 'editor'">编辑</button>
        <button type="button" :class="{ active: mobileDebugPane === 'evidence' }" @click="mobileDebugPane = 'evidence'">结果</button>
      </template>
      <template v-else>
        <button type="button" :class="{ active: mobileRunPane === 'list' }" @click="mobileRunPane = 'list'">记录</button>
        <button type="button" :class="{ active: mobileRunPane === 'detail' }" @click="mobileRunPane = 'detail'">证据</button>
      </template>
    </nav>

    <SplitPane
      v-if="activeTab === 'debug'"
      storage-key="qa-debug-left"
      :default-size="220"
      :min="160"
      :max="380"
      :disabled="isCompact"
      class="qa-debug-layout"
    >
      <template #first>
      <aside v-show="!isCompact || mobileDebugPane === 'requests'" class="qa-requests">
        <div class="qa-pane-head">
          <div>
            <span class="qa-eyebrow">集合</span>
            <strong>{{ requests.length }} 个请求</strong>
          </div>
          <div class="qa-pane-actions">
            <button class="qa-icon-btn" type="button" title="运行全部" aria-label="运行全部" :disabled="!requests.length || running" @click="runSuite">
              <el-icon><Play /></el-icon>
            </button>
            <button class="qa-icon-btn" type="button" title="导入请求" aria-label="导入请求" @click="openImport">
              <el-icon><Upload /></el-icon>
            </button>
            <button class="qa-icon-btn" type="button" title="新建请求" aria-label="新建请求" @click="newRequest">
              <el-icon><Plus /></el-icon>
            </button>
          </div>
        </div>
        <input
          v-if="requests.length"
          v-model="requestSearch"
          class="qa-request-search"
          type="search"
          aria-label="搜索请求"
          placeholder="搜索名称 / URL / 方法"
        />
        <div v-if="!requests.length" class="qa-empty qa-empty-side"><EmptyState compact title="暂无保存的请求，点右上角 + 新建" /></div>
        <div v-else-if="!filteredRequests.length" class="qa-empty qa-empty-side"><EmptyState compact title="没有匹配的请求" /></div>
        <div v-else class="qa-request-list">
          <button
            v-for="item in filteredRequests"
            :key="item.id"
            type="button"
            class="qa-request-row"
            :class="{ active: item.id === draft.id }"
            @click="selectRequest(item)"
          >
            <span class="qa-method" :class="protocolClass(item.protocol)">{{ protocolLabel(item) }}</span>
            <span class="qa-request-name">{{ item.name }}</span>
          </button>
        </div>
      </aside>

      </template>
      <template #second>
      <SplitPane
        storage-key="qa-debug-evidence"
        :direction="evidenceLayout === 'vertical' ? 'vertical' : 'horizontal'"
        :default-size="evidenceLayout === 'vertical' ? 260 : 440"
        :min="220"
        :max="900"
        :disabled="isCompact || evidenceLayout === 'tabs'"
      >
      <template #first>
      <section v-show="(!isCompact || mobileDebugPane === 'editor') && evidencePane !== 'evidence'" class="qa-editor">
        <div v-if="openRequestTabs.length" class="qa-request-tabs" role="tablist" aria-label="已打开的请求">
          <div
            v-for="tab in openRequestTabs"
            :key="tab.id"
            class="qa-request-tab"
            :class="{ active: tab.id === draft.id }"
            role="tab"
            :aria-selected="tab.id === draft.id"
          >
            <button type="button" class="qa-request-tab-select" @click="selectRequest(tab)">
              <span class="qa-method" :class="protocolClass(tab.protocol)">{{ protocolLabel(tab) }}</span>
              <span>{{ tab.name || '未命名请求' }}</span>
            </button>
            <button type="button" class="qa-request-tab-close" :aria-label="`关闭 ${tab.name || '未命名请求'}`" @click="closeRequestTab(tab.id)">×</button>
          </div>
        </div>
        <div class="qa-editor-head">
          <input v-model="draft.name" class="qa-name-input" aria-label="请求名称" placeholder="请求名称" />
          <div class="qa-protocols" role="tablist" aria-label="请求协议">
            <button
              v-for="protocol in protocols"
              :key="protocol"
              type="button"
              role="tab"
              :aria-selected="draft.protocol === protocol"
              :class="{ active: draft.protocol === protocol }"
              @click="setProtocol(protocol)"
            >{{ protocol.toUpperCase() }}</button>
          </div>
        </div>

        <div v-if="draft.protocol === 'http'" class="qa-request-line">
          <el-select v-model="draft.method" class="qa-method-select" aria-label="HTTP 方法">
            <el-option v-for="method in methods" :key="method" :label="method" :value="method" />
          </el-select>
          <input v-model="draft.url" class="qa-url-input" placeholder="{{baseUrl}}/api/health" aria-label="请求 URL" />
          <button class="qa-send-btn" type="button" :disabled="running" @click="sendRequest">
            <el-icon><Play /></el-icon>
            <span>{{ running ? '执行中' : '发送' }}</span>
          </button>
        </div>

        <div v-else-if="draft.protocol === 'sse'" class="qa-stack">
          <div class="qa-request-line">
            <input v-model="draft.url" class="qa-url-input" placeholder="{{baseUrl}}/events" aria-label="SSE URL" />
            <button class="qa-send-btn" type="button" :disabled="running" @click="sendRequest">
              <el-icon><Play /></el-icon>
              <span>{{ running ? '读取中' : '连接并读取' }}</span>
            </button>
          </div>
          <textarea v-model="headersText" class="qa-code-input qa-headers-input" spellcheck="false" placeholder="请求头，每行一个，例如 Authorization: Bearer {{token}}" />
        </div>

        <div v-else-if="draft.protocol === 'ws'" class="qa-stack">
          <div class="qa-request-line">
            <input v-model="draft.url" class="qa-url-input" placeholder="{{wsUrl}}" aria-label="WebSocket URL" />
            <button class="qa-send-btn" type="button" :disabled="running" @click="sendRequest">
              <el-icon><Play /></el-icon>
              <span>{{ running ? '执行中' : '连接并发送' }}</span>
            </button>
          </div>
          <textarea v-model="headersText" class="qa-code-input qa-headers-input" spellcheck="false" placeholder="Headers: 每行一个，例如 Authorization: Bearer {{token}}" />
          <textarea v-model="draft.payload" class="qa-code-input qa-payload-input" spellcheck="false" placeholder="发送文本；为空时只监听消息" />
        </div>

        <div v-else-if="draft.protocol === 'custom'" class="qa-stack">
          <div class="qa-request-line qa-socket-line">
            <input v-model="draft.host" class="qa-host-input" placeholder="127.0.0.1" aria-label="目标主机" />
            <input v-model.number="draft.port" class="qa-port-input" type="number" min="1" max="65535" placeholder="端口" aria-label="目标端口" />
            <select v-model="draft.encoding" class="qa-native-select" aria-label="载荷编码">
              <option value="text">Text</option>
              <option value="hex">Hex</option>
              <option value="base64">Base64</option>
            </select>
            <button class="qa-send-btn" type="button" :disabled="running" @click="sendRequest">
              <el-icon><Play /></el-icon>
              <span>{{ running ? '执行中' : '发送自定义帧' }}</span>
            </button>
          </div>
          <div class="qa-custom-options">
            <label>
              <span>承载层</span>
              <select v-model="draft.transport" class="qa-native-select">
                <option value="tcp">TCP</option>
                <option value="udp">UDP</option>
              </select>
            </label>
            <label>
              <span>分帧方式</span>
              <select v-model="draft.framing" class="qa-native-select">
                <option value="raw">原始字节</option>
                <option value="line">换行 CRLF</option>
                <option value="delimiter">自定义分隔符</option>
                <option value="u8">U8 长度前缀</option>
                <option value="u16be">U16BE 长度前缀</option>
                <option value="u16le">U16LE 长度前缀</option>
                <option value="u32be">U32BE 长度前缀</option>
                <option value="u32le">U32LE 长度前缀</option>
              </select>
            </label>
            <label v-if="draft.framing === 'delimiter'">
              <span>分隔符</span>
              <input v-model="draft.delimiter" placeholder="\r\n" />
            </label>
            <label>
              <span>帧前缀 Hex</span>
              <input v-model="draft.prefixHex" placeholder="AA 55" />
            </label>
            <label>
              <span>帧后缀 Hex</span>
              <input v-model="draft.suffixHex" placeholder="0D 0A" />
            </label>
          </div>
          <div class="qa-fields-section">
            <div class="qa-section-head">
              <div>
                <span class="qa-eyebrow">自定义协议</span>
                <strong>字段拼接</strong>
              </div>
              <button class="qa-btn qa-btn-quiet" type="button" @click="addCustomField">
                <el-icon><Plus /></el-icon>
                <span>添加字段</span>
              </button>
            </div>
            <div v-if="!draft.fields?.length" class="qa-fields-empty">字段列表为空时使用上方快速分帧</div>
            <div v-else class="qa-field-list">
              <div v-for="(field, index) in draft.fields" :key="field.id" class="qa-field-row">
                <select v-model="field.type" class="qa-native-select qa-field-type" @change="onFieldTypeChange(field)">
                  <option value="text">固定文本</option>
                  <option value="hex">固定 Hex</option>
                  <option value="variable">变量</option>
                  <option value="payload">动态载荷</option>
                  <option value="delimiter">分隔符</option>
                  <option value="length">长度字段</option>
                  <option value="checksum">校验字段</option>
                </select>
                <input
                  v-if="field.type === 'text' || field.type === 'hex' || field.type === 'variable' || field.type === 'delimiter'"
                  v-model="field.value"
                  class="qa-field-value"
                  :placeholder="fieldValuePlaceholder(field)"
                />
                <template v-else-if="field.type === 'length'">
                  <select v-model.number="field.lengthBytes" class="qa-native-select qa-field-compact">
                    <option :value="1">U8</option>
                    <option :value="2">U16</option>
                    <option :value="4">U32</option>
                  </select>
                  <select v-model="field.endian" class="qa-native-select qa-field-compact">
                    <option value="be">BE</option>
                    <option value="le">LE</option>
                  </select>
                </template>
                <template v-else-if="field.type === 'checksum'">
                  <select v-model="field.checksum" class="qa-native-select qa-field-compact">
                    <option value="sum8">SUM8</option>
                    <option value="xor8">XOR8</option>
                    <option value="crc16-modbus">CRC16 Modbus</option>
                  </select>
                  <select v-model="field.endian" class="qa-native-select qa-field-compact">
                    <option value="le">LE</option>
                    <option value="be">BE</option>
                  </select>
                </template>
                <span v-else class="qa-field-payload-tag">主载荷</span>
                <div class="qa-field-actions">
                  <button class="qa-icon-btn" type="button" title="上移字段" aria-label="上移字段" :disabled="index === 0" @click="moveCustomField(index, -1)">
                    <el-icon><ArrowUp /></el-icon>
                  </button>
                  <button class="qa-icon-btn" type="button" title="下移字段" aria-label="下移字段" :disabled="index === draft.fields!.length - 1" @click="moveCustomField(index, 1)">
                    <el-icon><ArrowDown /></el-icon>
                  </button>
                  <button class="qa-icon-btn qa-danger" type="button" title="删除字段" aria-label="删除字段" @click="removeCustomField(index)">
                    <el-icon><Delete /></el-icon>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <textarea v-model="draft.payload" class="qa-code-input qa-payload-input" spellcheck="false" placeholder="载荷内容；编码为 Hex 时可输入 AA 55 01 00" />
        </div>

        <div v-else class="qa-stack">
          <div class="qa-request-line qa-socket-line">
            <input v-model="draft.host" class="qa-host-input" placeholder="127.0.0.1" aria-label="目标主机" />
            <input v-model.number="draft.port" class="qa-port-input" type="number" min="1" max="65535" placeholder="端口" aria-label="目标端口" />
            <select v-model="draft.encoding" class="qa-native-select" aria-label="报文编码">
              <option value="text">Text</option>
              <option value="hex">Hex</option>
              <option value="base64">Base64</option>
            </select>
            <button class="qa-send-btn" type="button" :disabled="running" @click="sendRequest">
              <el-icon><Play /></el-icon>
              <span>{{ running ? '执行中' : '发送报文' }}</span>
            </button>
          </div>
          <textarea v-model="draft.payload" class="qa-code-input qa-payload-input" spellcheck="false" placeholder="原始报文，例如 GET / HTTP/1.0\r\n\r\n" />
        </div>

        <div v-if="draft.protocol === 'http'" class="qa-two-columns">
          <label class="qa-field">
            <span>请求头</span>
            <textarea v-model="headersText" class="qa-code-input" spellcheck="false" placeholder="Content-Type: application/json" />
          </label>
          <label class="qa-field">
            <span>请求体</span>
            <textarea v-model="draft.body" class="qa-code-input" spellcheck="false" placeholder="{ }" />
          </label>
        </div>

        <div class="qa-settings-row">
          <label>
            <span>超时 ms</span>
            <input v-model.number="draft.timeoutMs" type="number" min="100" max="60000" />
          </label>
          <label>
            <span>最大响应字节</span>
            <input v-model.number="draft.maxResponseBytes" type="number" min="64" max="1048576" />
          </label>
          <label v-if="draft.protocol === 'ws' || draft.protocol === 'sse'">
            <span>{{ draft.protocol === 'sse' ? '最多事件数' : '最多消息数' }}</span>
            <input v-model.number="draft.maxMessages" type="number" min="1" :max="draft.protocol === 'sse' ? 50 : 20" />
          </label>
          <label v-if="draft.protocol === 'http'" class="qa-check-label">
            <input v-model="draft.followRedirects" type="checkbox" />
            <span>跟随重定向</span>
          </label>
        </div>

        <div class="qa-assertions">
          <div class="qa-section-head">
            <div>
              <span class="qa-eyebrow">判定</span>
              <strong>断言</strong>
            </div>
            <button class="qa-btn qa-btn-quiet" type="button" @click="addAssertion">
              <el-icon><Plus /></el-icon>
              <span>添加断言</span>
            </button>
          </div>
          <div v-if="!draft.assertions.length" class="qa-assertion-empty">未配置断言时，成功发送只记为“已完成”</div>
          <div v-for="assertion in draft.assertions" :key="assertion.id" class="qa-assertion-row">
            <el-select v-model="assertion.type" class="qa-assertion-type">
              <el-option
                v-for="option in assertionOptions"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
            <input v-model="assertion.value" class="qa-assertion-value" placeholder="期望值" aria-label="期望值" />
            <button class="qa-icon-btn qa-danger" type="button" title="删除断言" aria-label="删除断言" @click="removeAssertion(assertion.id)">
              <el-icon><Delete /></el-icon>
            </button>
          </div>
        </div>

        <footer class="qa-editor-actions">
          <button class="qa-btn" type="button" @click="sendToPerformance">
            <el-icon><Monitor /></el-icon>
            <span>送到压测</span>
          </button>
          <button class="qa-btn" type="button" @click="sendToSecurity">
            <el-icon><Aim /></el-icon>
            <span>送到安全扫描</span>
          </button>
          <button class="qa-btn" type="button" @click="saveRequest">
            <el-icon><Document /></el-icon>
            <span>保存请求</span>
          </button>
          <button v-if="draft.id" class="qa-btn qa-danger-text" type="button" @click="deleteRequest">
            <el-icon><Delete /></el-icon>
            <span>删除</span>
          </button>
        </footer>
      </section>

      </template>
      <template #second>
      <section v-show="(!isCompact || mobileDebugPane === 'evidence') && evidencePane !== 'editor'" class="qa-evidence">
        <div class="qa-pane-head">
          <div>
            <span class="qa-eyebrow">响应与证据</span>
            <strong>{{ lastRun ? statusLabel(lastRun.status) : '未运行' }}</strong>
          </div>
          <div v-if="lastRun" class="qa-view-toggle">
            <button type="button" :class="{ active: viewMode === 'text' }" @click="viewMode = 'text'">文本</button>
            <button type="button" :class="{ active: viewMode === 'hex' }" @click="viewMode = 'hex'">Hex</button>
            <button type="button" :class="{ active: viewMode === 'raw' }" @click="viewMode = 'raw'">原始</button>
          </div>
        </div>
        <div v-if="suiteSummary" class="qa-suite-summary">{{ suiteSummary }}</div>
        <div v-if="!lastRun" class="qa-empty qa-empty-main"><EmptyState compact title="选择请求并点击运行，结果会显示在这里" /></div>
        <div v-else class="qa-evidence-body">
          <div class="qa-run-summary">
            <span class="qa-status" :class="statusClass(lastRun.status)">{{ statusLabel(lastRun.status) }}</span>
            <span v-if="lastRun.response?.status" class="qa-status-code">{{ lastRun.response.status }}</span>
            <span>{{ lastRun.durationMs }} ms</span>
            <span>{{ formatBytes(lastRun.response?.bytes || 0) }}</span>
          </div>
          <p class="qa-summary-text">{{ lastRun.summary }}</p>
          <div v-if="lastRun.assertions.length" class="qa-assertion-results">
            <div v-for="item in lastRun.assertions" :key="item.assertionId || item.type" class="qa-assertion-result" :class="{ failed: !item.passed }">
              <el-icon><component :is="item.passed ? CircleCheck : CircleClose" /></el-icon>
              <div>
                <strong>{{ assertionLabel(item.type) }}</strong>
                <span>{{ item.message }}</span>
              </div>
            </div>
          </div>
          <details v-if="lastRun.response?.headers && Object.keys(lastRun.response.headers).length" class="qa-details">
            <summary>响应头 {{ Object.keys(lastRun.response.headers).length }} 项</summary>
            <pre class="qa-pre">{{ headerLines(lastRun.response.headers) }}</pre>
          </details>
          <details v-if="lastRun.requestRaw" class="qa-details">
            <summary>请求原始报文</summary>
            <pre class="qa-pre">{{ viewMode === 'hex' ? lastRun.requestRaw.hex : lastRun.requestRaw.text }}</pre>
          </details>
          <div v-if="lastRun.response?.messages?.length" class="qa-ws-messages">
            <div v-for="message in lastRun.response.messages" :key="message.index" class="qa-ws-message">
              <span>#{{ message.index + 1 }} · {{ message.binary ? 'Binary' : 'Text' }} · {{ message.bytes }}B</span>
              <pre class="qa-pre">{{ viewMode === 'hex' ? message.hex : message.text }}</pre>
            </div>
          </div>
          <pre v-else class="qa-pre qa-response-pre">{{ responseBody(lastRun) }}</pre>
        </div>
      </section>
      </template>
      </SplitPane>
      </template>
    </SplitPane>

    <SplitPane
      v-else
      storage-key="qa-runs-list"
      :default-size="300"
      :min="200"
      :max="500"
      :disabled="isCompact"
      class="qa-runs-layout"
    >
      <template #first>
      <aside v-show="!isCompact || mobileRunPane === 'list'" class="qa-run-list">
        <div class="qa-pane-head">
          <div>
            <span class="qa-eyebrow">历史</span>
            <strong>{{ runs.length }} 条记录</strong>
          </div>
        </div>
        <div v-if="!runs.length" class="qa-empty qa-empty-side"><EmptyState compact title="还没有运行记录，执行一次请求后会出现在这里" /></div>
        <button
          v-for="item in runs"
          :key="item.id"
          type="button"
          class="qa-run-row"
          :class="{ active: item.id === selectedRunId }"
          @click="selectRun(item)"
        >
          <span class="qa-status-dot" :class="statusClass(item.status)"></span>
          <span class="qa-run-copy">
            <strong>{{ item.requestName }}</strong>
            <small>{{ item.protocol.toUpperCase() }} · {{ item.durationMs }} ms · {{ formatTime(item.startedAt) }}</small>
          </span>
        </button>
      </aside>
      <section v-show="!isCompact || mobileRunPane === 'detail'" class="qa-run-detail">
        <div v-if="!selectedRun" class="qa-empty qa-empty-main"><EmptyState compact title="选择左侧一次运行，查看详细结果" /></div>
        <template v-else>
          <div class="qa-detail-head">
            <div>
              <span class="qa-eyebrow">{{ selectedRun.protocol.toUpperCase() }} · {{ executionNodeLabel(selectedRun.executionNode) }}</span>
              <h2>{{ selectedRun.requestName }}</h2>
            </div>
            <div class="qa-view-toggle">
              <button type="button" :class="{ active: viewMode === 'text' }" @click="viewMode = 'text'">文本</button>
              <button type="button" :class="{ active: viewMode === 'hex' }" @click="viewMode = 'hex'">Hex</button>
              <button type="button" :class="{ active: viewMode === 'raw' }" @click="viewMode = 'raw'">原始</button>
            </div>
          </div>
          <div class="qa-run-summary">
            <span class="qa-status" :class="statusClass(selectedRun.status)">{{ statusLabel(selectedRun.status) }}</span>
            <span v-if="selectedRun.response?.status" class="qa-status-code">{{ selectedRun.response.status }}</span>
            <span>{{ selectedRun.durationMs }} ms</span>
            <span>{{ formatBytes(selectedRun.response?.bytes || 0) }}</span>
            <span v-if="selectedRun.environmentName">环境：{{ selectedRun.environmentName }}</span>
          </div>
          <p class="qa-summary-text">{{ selectedRun.summary }}</p>
          <div v-if="selectedRun.assertions.length" class="qa-assertion-results">
            <div v-for="item in selectedRun.assertions" :key="item.assertionId || item.type" class="qa-assertion-result" :class="{ failed: !item.passed }">
              <el-icon><component :is="item.passed ? CircleCheck : CircleClose" /></el-icon>
              <div>
                <strong>{{ assertionLabel(item.type) }}</strong>
                <span>{{ item.message }}</span>
              </div>
            </div>
          </div>
          <details v-if="selectedRun.response?.headers && Object.keys(selectedRun.response.headers).length" class="qa-details" open>
            <summary>响应头</summary>
            <pre class="qa-pre">{{ headerLines(selectedRun.response.headers) }}</pre>
          </details>
          <details v-if="selectedRun.requestRaw" class="qa-details">
            <summary>请求原始报文</summary>
            <pre class="qa-pre">{{ viewMode === 'hex' ? selectedRun.requestRaw.hex : selectedRun.requestRaw.text }}</pre>
          </details>
          <div v-if="selectedRun.response?.messages?.length" class="qa-ws-messages">
            <div v-for="message in selectedRun.response.messages" :key="message.index" class="qa-ws-message">
              <span>#{{ message.index + 1 }} · {{ message.binary ? 'Binary' : 'Text' }} · {{ message.bytes }}B</span>
              <pre class="qa-pre">{{ viewMode === 'hex' ? message.hex : message.text }}</pre>
            </div>
          </div>
          <pre v-else class="qa-pre qa-response-pre">{{ responseBody(selectedRun) }}</pre>
        </template>
      </section>
      </template>
    </SplitPane>

    <el-dialog v-model="envDialogVisible" :title="envDraft.id ? '环境变量' : '新建环境'" width="620px" append-to-body>
      <div class="qa-env-dialog">
        <label class="qa-field">
          <span>环境名称</span>
          <input v-model="envDraft.name" class="qa-dialog-input" placeholder="本地测试" />
        </label>
        <div class="qa-env-var-head">
          <span>变量</span>
          <button class="qa-btn qa-btn-quiet" type="button" @click="addEnvVar">
            <el-icon><Plus /></el-icon>
            <span>添加变量</span>
          </button>
        </div>
        <div v-for="(variable, index) in envDraft.variables" :key="index" class="qa-env-var-row">
          <input v-model="variable.key" class="qa-var-key" placeholder="baseUrl" aria-label="变量名" />
          <input v-model="variable.value" class="qa-var-value" :type="variable.secret ? 'password' : 'text'" placeholder="值" aria-label="变量值" />
          <label class="qa-secret-toggle"><input v-model="variable.secret" type="checkbox" /><span>密文</span></label>
          <button class="qa-icon-btn qa-danger" type="button" title="删除变量" aria-label="删除变量" @click="removeEnvVar(index)">
            <el-icon><Delete /></el-icon>
          </button>
        </div>
      </div>
      <template #footer>
        <button v-if="envDraft.id" class="qa-btn qa-danger-text" type="button" @click="deleteEnvironment">删除环境</button>
        <span class="qa-dialog-spacer"></span>
        <button class="qa-btn" type="button" @click="envDialogVisible = false">取消</button>
        <button class="qa-btn qa-btn-primary" type="button" @click="saveEnvironment">保存环境</button>
      </template>
    </el-dialog>

    <el-dialog v-model="importVisible" title="导入请求" width="640px" append-to-body>
      <div class="qa-import-dialog">
        <div class="qa-protocols">
          <button type="button" :class="{ active: importMode === 'curl' }" @click="importMode = 'curl'">curl</button>
          <button type="button" :class="{ active: importMode === 'openapi' }" @click="importMode = 'openapi'">OpenAPI</button>
        </div>
        <textarea
          v-model="importText"
          class="qa-code-input qa-import-input"
          spellcheck="false"
          :placeholder="importMode === 'curl' ? 'curl -X POST https://example.com/api -H &quot;Content-Type: application/json&quot; -d &quot;{}&quot;' : '粘贴 OpenAPI JSON 或 YAML'"
        />
      </div>
      <template #footer>
        <button class="qa-btn" type="button" @click="importVisible = false">取消</button>
        <button class="qa-btn qa-btn-primary" type="button" :disabled="importing || !importText.trim()" @click="submitImport">
          {{ importing ? '导入中' : '导入' }}
        </button>
      </template>
    </el-dialog>
    </template>
    <QaPerformancePanel v-else-if="discipline === 'performance'" />
    <QaSecurityPanel
      v-else-if="discipline === 'security'"
      @open-appscan="openAppScanPanel"
    />
    <QaAppScanPanel
      v-else-if="discipline === 'appscan'"
      @open-security="discipline = 'security'"
      @connected="appscanAvailable = true"
    />
      </div>
    </template>
    </SplitPane>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import SplitPane from '../../components/common/SplitPane.vue';
import EmptyState from '../../components/common/EmptyState.vue';
import { handoffToAppScan } from '../../components/qa/qaHandoff';
import {
  Aim,
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CircleClose,
  Delete,
  Document,
  Monitor,
  VideoPlay as Play,
  Plus,
  Setting,
  Upload,
} from '@element-plus/icons-vue';
import type {
  QaAssertion,
  QaAssertionType,
  QaBootstrap,
  QaEnvironment,
  QaEnvironmentVariable,
  QaFrameField,
  QaMessageEvidence,
  QaProtocol,
  QaRequestDefinition,
  QaRun,
  QaSuiteResult,
} from '@yan-zhi/shared';
import { api, buildRequestHeaders } from '../../api/client';
import { consumeSseStream } from '../../utils/sse';
import { activeForm } from '../../stores/mode';
import { useChatStore } from '../../stores/chat';
import ChatMessageList from '../../components/chat/ChatMessageList.vue';
import ChatInputArea from '../../components/chat/ChatInputArea.vue';
import QaPerformancePanel from '../../components/qa/QaPerformancePanel.vue';
import QaSecurityPanel from '../../components/qa/QaSecurityPanel.vue';
import QaAppScanPanel from '../../components/qa/QaAppScanPanel.vue';

const protocols: QaProtocol[] = ['http', 'sse', 'ws', 'tcp', 'udp', 'custom'];
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const assertionOptions: Array<{ value: QaAssertionType; label: string }> = [
  { value: 'status-equals', label: '状态码等于' },
  { value: 'body-contains', label: '响应包含' },
  { value: 'body-not-contains', label: '响应不包含' },
  { value: 'hex-contains', label: 'Hex 包含' },
  { value: 'latency-under-ms', label: '耗时不超过 ms' },
  { value: 'message-count-at-least', label: '消息数至少' },
];

const activeTab = ref<'debug' | 'runs'>('debug');
const evidenceLayout = ref<'horizontal' | 'vertical' | 'tabs'>('horizontal');
const evidencePane = ref<'both' | 'editor' | 'evidence'>('both');
const requestSearch = ref('');
const openRequestIds = ref<string[]>([]);
const requests = ref<QaRequestDefinition[]>([]);
const environments = ref<QaEnvironment[]>([]);
const runs = ref<QaRun[]>([]);
const activeEnvId = ref('');
const selectedRunId = ref('');
const lastRun = ref<QaRun | null>(null);
const running = ref(false);
const viewMode = ref<'text' | 'hex' | 'raw'>('text');
const headersText = ref('');
const suiteSummary = ref('');
const importVisible = ref(false);
const importMode = ref<'curl' | 'openapi'>('curl');
const importText = ref('');
const importing = ref(false);
const form = activeForm;
const discipline = ref<'protocol' | 'performance' | 'security' | 'appscan'>('protocol');
const appscanAvailable = ref(false);
const appscanRevealed = ref(false);

function openAppScanPanel(url: string): void {
  appscanRevealed.value = true;
  if (url) handoffToAppScan(url);
  discipline.value = 'appscan';
}

async function loadAppScanStatus(): Promise<void> {
  const res = await api.get<{ available: boolean }>('/plugin/qa-mode/appscan/status');
  if (!('error' in res)) appscanAvailable.value = !!res.data?.available;
}
const disciplineTitle = computed(() => ({
  protocol: '接口与协议测试',
  performance: '性能测试',
  security: '安全与渗透测试',
  appscan: 'HCL AppScan Standard',
}[discipline.value]));
const chatStore = useChatStore();
const chatHasMessages = computed(() => chatStore.currentMessages.length > 0);
/** 当前对话任务：测试模式的草稿与执行上下文只属于当前会话，不跨会话/跨模式复用 */
const qaConversation = computed(() => chatStore.conversations.find((c) => c.id === chatStore.currentConvId) || null);
const qaConversationTitle = computed(() => qaConversation.value?.title || '未命名测试任务');
watch(() => chatStore.currentConvId, (id, prev) => {
  if (!prev || id === prev) return;
  draft.value = defaultDraft();
  headersText.value = '';
  lastRun.value = null;
  suiteSummary.value = '';
  selectedRunId.value = '';
  requestSearch.value = '';
  openRequestIds.value = [];
});
const chatInputRef = ref<InstanceType<typeof ChatInputArea> | null>(null);
const isCompact = ref(false);
const mobileDebugPane = ref<'requests' | 'editor' | 'evidence'>('requests');
const mobileRunPane = ref<'list' | 'detail'>('list');
let compactMedia: MediaQueryList | null = null;
const syncCompact = () => {
  isCompact.value = !!compactMedia?.matches;
};

function defaultDraft(protocol: QaProtocol = 'http'): QaRequestDefinition {
  const isSocket = protocol === 'tcp' || protocol === 'udp' || protocol === 'custom';
  return {
    id: '',
    name: '',
    protocol,
    url: protocol === 'http'
      ? 'http://127.0.0.1:8080/'
      : protocol === 'sse'
        ? 'http://127.0.0.1:8080/events'
        : protocol === 'ws'
          ? 'ws://127.0.0.1:8080/ws'
          : '',
    method: 'GET',
    transport: 'tcp',
    framing: 'raw',
    delimiter: '\\r\\n',
    prefixHex: '',
    suffixHex: '',
    fields: [],
    headers: {},
    body: '',
    followRedirects: true,
    host: isSocket ? '127.0.0.1' : '',
    port: protocol === 'udp' ? 53 : protocol === 'custom' ? 9000 : protocol === 'sse' ? 8080 : 8080,
    payload: '',
    encoding: 'text',
    timeoutMs: isSocket ? 5000 : 10000,
    maxResponseBytes: 65536,
    maxMessages: protocol === 'sse' ? 10 : 1,
    assertions: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

const draft = ref<QaRequestDefinition>(defaultDraft());
const envDialogVisible = ref(false);
const envDraft = ref<QaEnvironment>({
  id: '',
  name: '',
  variables: [],
  createdAt: 0,
  updatedAt: 0,
});

const selectedRun = computed(
  () => runs.value.find((item) => item.id === selectedRunId.value) || runs.value[0] || null,
);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf(':');
    if (index <= 0) continue;
    out[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return out;
}

function headersToText(headers?: Record<string, string>): string {
  return Object.entries(headers || {}).map(([key, value]) => `${key}: ${value}`).join('\n');
}

function syncDraft(): QaRequestDefinition {
  draft.value.headers = parseHeaders(headersText.value);
  return draft.value;
}

/** 集合搜索：按名称、URL、主机与方法过滤（对齐 Postman / Apifox 的接口树检索） */
const filteredRequests = computed(() => {
  const q = requestSearch.value.trim().toLowerCase();
  if (!q) return requests.value;
  return requests.value.filter((item) => [item.name, item.url, item.host, item.method, item.protocol]
    .some((v) => String(v || '').toLowerCase().includes(q)));
});

/** 多请求标签：切换集合项时保留已打开标签，支持并排对照（Burp Repeater / Postman） */
const openRequestTabs = computed(() =>
  openRequestIds.value
    .map((id) => requests.value.find((item) => item.id === id))
    .filter((item): item is QaRequestDefinition => !!item),
);

function openRequestTab(id: string): void {
  if (!id || openRequestIds.value.includes(id)) return;
  openRequestIds.value = [...openRequestIds.value, id].slice(-8);
}

function closeRequestTab(id: string): void {
  openRequestIds.value = openRequestIds.value.filter((item) => item !== id);
  if (draft.value.id === id) {
    const fallback = openRequestIds.value[openRequestIds.value.length - 1];
    const target = requests.value.find((item) => item.id === fallback);
    if (target) selectRequest(target);
    else newRequest();
  }
}

/** 请求上下文流转：把当前请求直接送到压测 / 安全扫描（Burp "Send to" 范式），不重新录入 */
async function sendToPerformance(): Promise<void> {
  const req = syncDraft();
  const url = (req.url || '').trim();
  if (!url) { ElMessage.warning('请先填写请求 URL'); return; }
  discipline.value = 'performance';
  await nextTick();
  window.dispatchEvent(new CustomEvent('yz:qa-send-to-performance', {
    detail: { method: req.method, url, headers: req.headers, body: req.body },
  }));
}

async function sendToSecurity(): Promise<void> {
  const req = syncDraft();
  const url = (req.url || '').trim();
  if (!url) { ElMessage.warning('请先填写请求 URL'); return; }
  discipline.value = 'security';
  await nextTick();
  window.dispatchEvent(new CustomEvent('yz:qa-send-to-security', { detail: { url } }));
}

function setEvidenceLayout(layout: 'horizontal' | 'vertical' | 'tabs'): void {
  evidenceLayout.value = layout;
  evidencePane.value = layout === 'tabs' ? 'editor' : 'both';
}

function selectRequest(item: QaRequestDefinition): void {
  draft.value = clone(item);
  headersText.value = headersToText(item.headers);
  lastRun.value = null;
  suiteSummary.value = '';
  if (item.id) openRequestTab(item.id);
  if (isCompact.value) mobileDebugPane.value = 'editor';
}

function newRequest(): void {
  draft.value = defaultDraft();
  headersText.value = '';
  lastRun.value = null;
  suiteSummary.value = '';
  if (isCompact.value) mobileDebugPane.value = 'editor';
}

function selectRun(item: QaRun): void {
  selectedRunId.value = item.id;
  if (isCompact.value) mobileRunPane.value = 'detail';
}

function useQuickPrompt(text: string): void {
  chatInputRef.value?.fillInput(text);
}

function setProtocol(protocol: QaProtocol): void {
  if (draft.value.protocol === protocol) return;
  const previous = draft.value;
  draft.value = {
    ...previous,
    protocol,
    name: previous.name || `${protocol.toUpperCase()} 请求`,
    timeoutMs: protocol === 'ws' ? 8000 : protocol === 'tcp' || protocol === 'udp' || protocol === 'custom' ? 5000 : 10000,
    host: protocol === 'tcp' || protocol === 'udp' || protocol === 'custom' ? previous.host || '127.0.0.1' : previous.host,
    port: previous.port || (protocol === 'udp' ? 53 : protocol === 'custom' ? 9000 : 8080),
    url: protocol === 'http'
      ? previous.url || 'http://127.0.0.1:8080/'
      : protocol === 'sse'
        ? previous.url?.startsWith('http') ? previous.url : 'http://127.0.0.1:8080/events'
      : protocol === 'ws'
        ? previous.url?.startsWith('ws') ? previous.url : 'ws://127.0.0.1:8080/ws'
        : previous.url,
    maxMessages: protocol === 'sse' ? previous.maxMessages || 10 : previous.maxMessages,
    transport: protocol === 'custom' ? previous.transport || 'tcp' : previous.transport,
    framing: protocol === 'custom' ? previous.framing || 'raw' : previous.framing,
  };
}

function addAssertion(): void {
  const type: QaAssertionType = draft.value.protocol === 'http'
    ? 'status-equals'
    : draft.value.protocol === 'ws' || draft.value.protocol === 'sse'
      ? 'message-count-at-least'
      : draft.value.protocol === 'custom'
        ? 'hex-contains'
        : 'body-contains';
  draft.value.assertions.push({
    id: `a_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
    type,
    value: type === 'status-equals' ? '200' : type === 'message-count-at-least' ? '1' : '',
  });
}

function removeAssertion(id: string): void {
  draft.value.assertions = draft.value.assertions.filter((item) => item.id !== id);
}

function addCustomField(): void {
  if (!draft.value.fields) draft.value.fields = [];
  draft.value.fields.push({
    id: `field_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
    type: 'hex',
    value: '',
  });
}

function removeCustomField(index: number): void {
  draft.value.fields?.splice(index, 1);
}

function moveCustomField(index: number, direction: -1 | 1): void {
  const fields = draft.value.fields;
  if (!fields) return;
  const target = index + direction;
  if (target < 0 || target >= fields.length) return;
  const [item] = fields.splice(index, 1);
  fields.splice(target, 0, item);
}

function onFieldTypeChange(field: QaFrameField): void {
  if (field.type === 'length') {
    field.lengthBytes = field.lengthBytes || 2;
    field.endian = field.endian || 'be';
    field.value = undefined;
  } else if (field.type === 'checksum') {
    field.checksum = field.checksum || 'sum8';
    field.endian = field.endian || 'le';
    field.value = undefined;
  } else if (field.type === 'payload') {
    field.value = undefined;
  } else if (field.type === 'delimiter') {
    field.value = field.value || '\\r\\n';
  } else if (field.value === undefined) {
    field.value = '';
  }
}

function fieldValuePlaceholder(field: QaFrameField): string {
  if (field.type === 'text') return '固定 UTF-8 文本';
  if (field.type === 'hex') return 'AA 55 01 00';
  if (field.type === 'variable') return '{{token}}';
  if (field.type === 'delimiter') return '\\r\\n';
  return '';
}

async function loadBootstrap(): Promise<void> {
  const res = await api.get<QaBootstrap>('/plugin/qa-mode/bootstrap');
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  requests.value = res.data.requests || [];
  environments.value = res.data.environments || [];
  runs.value = res.data.runs || [];
  if (environments.value.length) {
    activeEnvId.value = environments.value[0].id;
  }
  if (requests.value.length) selectRequest(requests.value[0]);
  if (runs.value.length) lastRun.value = runs.value[0];
}

async function saveRequest(): Promise<void> {
  const request = syncDraft();
  if (!request.name.trim()) request.name = `${request.protocol.toUpperCase()} 请求`;
  const res = await api.post<QaRequestDefinition>('/plugin/qa-mode/requests', request);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  const saved = res.data;
  const index = requests.value.findIndex((item) => item.id === saved.id);
  if (index >= 0) requests.value[index] = saved;
  else requests.value.push(saved);
  draft.value = clone(saved);
  headersText.value = headersToText(saved.headers);
  ElMessage.success('请求已保存');
}

async function deleteRequest(): Promise<void> {
  if (!draft.value.id) return;
  try {
    await ElMessageBox.confirm(`删除请求「${draft.value.name || '未命名'}」？`, '删除请求', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  const res = await api.delete(`/plugin/qa-mode/requests/${encodeURIComponent(draft.value.id)}`);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  requests.value = requests.value.filter((item) => item.id !== draft.value.id);
  openRequestIds.value = openRequestIds.value.filter((id) => id !== draft.value.id);
  newRequest();
}

async function sendSseRequest(request: QaRequestDefinition): Promise<void> {
  const env = (import.meta as { env?: { VITE_API_BASE?: string } }).env?.VITE_API_BASE || '/api';
  const resp = await fetch(env + '/plugin/qa-mode/execute-stream', {
    method: 'POST',
    headers: buildRequestHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      request,
      environmentId: activeEnvId.value || undefined,
    }),
  });
  if (!resp.ok || !resp.body) {
    const raw = await resp.text().catch(() => '');
    ElMessage.error(raw || `SSE 请求失败（HTTP ${resp.status}）`);
    return;
  }
  const startedAt = Date.now();
  const liveRun: QaRun = {
    id: `qa_live_${startedAt}`,
    requestId: request.id || undefined,
    requestName: request.name || 'SSE 请求',
    protocol: 'sse',
    status: 'running',
    startedAt,
    finishedAt: startedAt,
    durationMs: 0,
    executionNode: 'local-runtime',
    request: clone(request),
    response: {
      protocol: 'sse',
      received: true,
      text: '',
      hex: '',
      bytes: 0,
      truncated: false,
      durationMs: 0,
      messages: [],
    },
    assertions: [],
    summary: '正在读取事件流',
  };
  lastRun.value = liveRun;
  selectedRunId.value = liveRun.id;
  if (isCompact.value) mobileDebugPane.value = 'evidence';
  await consumeSseStream(resp.body, (payload) => {
    let event: {
      type?: string;
      message?: QaMessageEvidence | string;
      run?: QaRun;
    };
    try {
      event = JSON.parse(payload) as typeof event;
    } catch {
      return;
    }
    if (event.type === 'message' && event.message && typeof event.message !== 'string') {
      const current = lastRun.value;
      if (!current?.response) return;
      const messages = [...(current.response.messages || []), event.message];
      const now = Date.now();
      lastRun.value = {
        ...current,
        durationMs: now - startedAt,
        response: {
          ...current.response,
          messages,
          text: messages.map((item) => item.text).join('\n\n'),
          bytes: messages.reduce((sum, item) => sum + item.bytes, 0),
          durationMs: now - startedAt,
        },
      };
      return;
    }
    if (event.type === 'complete' && event.run) {
      lastRun.value = event.run;
      selectedRunId.value = event.run.id;
      runs.value = [event.run, ...runs.value.filter((item) => item.id !== event.run!.id)].slice(0, 100);
      return;
    }
    if (event.type === 'error') {
      ElMessage.error(typeof event.message === 'string' ? event.message : 'SSE 读取失败');
    }
  });
}

async function sendRequest(): Promise<void> {
  if (running.value) return;
  const request = syncDraft();
  if (!request.name.trim()) request.name = `${request.protocol.toUpperCase()} 请求`;
  if ((request.protocol === 'http' || request.protocol === 'sse') && !String(request.url || '').trim()) {
    ElMessage.warning('请填写 URL');
    return;
  }
  if (request.protocol === 'ws' && !String(request.url || '').trim()) {
    ElMessage.warning('请填写 WebSocket URL');
    return;
  }
  if ((request.protocol === 'tcp' || request.protocol === 'udp' || request.protocol === 'custom')
    && (!String(request.host || '').trim() || !Number(request.port))) {
    ElMessage.warning('请填写主机与端口');
    return;
  }
  running.value = true;
  try {
    if (request.protocol === 'sse') {
      await sendSseRequest(request);
      return;
    }
    const res = await api.post<QaRun>('/plugin/qa-mode/execute', {
      request,
      environmentId: activeEnvId.value || undefined,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    lastRun.value = res.data;
    runs.value = [res.data, ...runs.value.filter((item) => item.id !== res.data.id)].slice(0, 100);
    selectedRunId.value = res.data.id;
    if (isCompact.value) mobileDebugPane.value = 'evidence';
  } finally {
    running.value = false;
  }
}

async function runSuite(): Promise<void> {
  if (!requests.value.length || running.value) return;
  running.value = true;
  suiteSummary.value = '';
  try {
    const res = await api.post<QaSuiteResult>('/plugin/qa-mode/execute-suite', {
      requestIds: requests.value.map((item) => item.id),
      environmentId: activeEnvId.value || undefined,
    });
    if ('error' in res) {
      ElMessage.error(String(res.error));
      return;
    }
    const suite = res.data;
    suiteSummary.value = `共 ${suite.total} 项：通过 ${suite.passed}，失败 ${suite.failed}，错误 ${suite.error}，未判定 ${suite.completed}`;
    runs.value = [...suite.results.slice().reverse(), ...runs.value].slice(0, 100);
    const focus = suite.results.find((item) => item.status === 'failed' || item.status === 'error')
      || suite.results[suite.results.length - 1]
      || null;
    if (focus) {
      lastRun.value = focus;
      selectedRunId.value = focus.id;
    }
    if (isCompact.value) mobileDebugPane.value = 'evidence';
  } finally {
    running.value = false;
  }
}

function openImport(): void {
  importMode.value = 'curl';
  importText.value = '';
  importVisible.value = true;
}

async function submitImport(): Promise<void> {
  if (!importText.value.trim() || importing.value) return;
  importing.value = true;
  try {
    if (importMode.value === 'curl') {
      const parsed = await api.post<QaRequestDefinition>('/plugin/qa-mode/import/curl', {
        command: importText.value,
      });
      if ('error' in parsed) {
        ElMessage.error(String(parsed.error));
        return;
      }
      const saved = await api.post<QaRequestDefinition>('/plugin/qa-mode/requests', parsed.data);
      if ('error' in saved) {
        ElMessage.error(String(saved.error));
        return;
      }
      requests.value.push(saved.data);
      selectRequest(saved.data);
    } else {
      const imported = await api.post<{ requests: QaRequestDefinition[]; added: number }>(
        '/plugin/qa-mode/import/openapi',
        { document: importText.value, save: true },
      );
      if ('error' in imported) {
        ElMessage.error(String(imported.error));
        return;
      }
      await loadBootstrap();
      ElMessage.success(`已导入 ${imported.data.added} 个请求`);
    }
    importVisible.value = false;
  } finally {
    importing.value = false;
  }
}

function openEnvDialog(createNew: boolean): void {
  if (createNew || !environments.value.length) {
    envDraft.value = {
      id: '',
      name: createNew ? '新环境' : '本地测试',
      variables: [
        { key: 'baseUrl', value: 'http://127.0.0.1:8080', secret: false },
      ],
      createdAt: 0,
      updatedAt: 0,
    };
  } else {
    const current = environments.value.find((item) => item.id === activeEnvId.value) || environments.value[0];
    envDraft.value = clone(current);
  }
  envDialogVisible.value = true;
}

function addEnvVar(): void {
  const variable: QaEnvironmentVariable = { key: '', value: '', secret: false };
  envDraft.value.variables.push(variable);
}

function removeEnvVar(index: number): void {
  envDraft.value.variables.splice(index, 1);
}

async function saveEnvironment(): Promise<void> {
  if (!envDraft.value.name.trim()) {
    ElMessage.warning('请填写环境名称');
    return;
  }
  const res = await api.post<QaEnvironment>('/plugin/qa-mode/environments', envDraft.value);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  const saved = res.data;
  const index = environments.value.findIndex((item) => item.id === saved.id);
  if (index >= 0) environments.value[index] = saved;
  else environments.value.push(saved);
  activeEnvId.value = saved.id;
  envDialogVisible.value = false;
  ElMessage.success('环境已保存');
}

async function deleteEnvironment(): Promise<void> {
  if (!envDraft.value.id) return;
  try {
    await ElMessageBox.confirm(`删除环境「${envDraft.value.name}」？`, '删除环境', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  const res = await api.delete(`/plugin/qa-mode/environments/${encodeURIComponent(envDraft.value.id)}`);
  if ('error' in res) {
    ElMessage.error(String(res.error));
    return;
  }
  environments.value = environments.value.filter((item) => item.id !== envDraft.value.id);
  activeEnvId.value = environments.value[0]?.id || '';
  envDialogVisible.value = false;
}

function protocolLabel(item: QaRequestDefinition): string {
  if (item.protocol === 'http') return String(item.method || 'GET').toUpperCase();
  return item.protocol.toUpperCase();
}

function protocolClass(protocol: QaProtocol): string {
  return `qa-protocol-${protocol}`;
}

function statusLabel(status: QaRun['status']): string {
  if (status === 'running') return '读取中';
  return status === 'passed' ? '通过' : status === 'failed' ? '失败' : status === 'error' ? '错误' : '已完成';
}

function statusClass(status: QaRun['status']): string {
  return `qa-status-${status}`;
}

function executionNodeLabel(node: QaRun['executionNode']): string {
  return node === 'local-runtime' ? '本机运行时' : String(node || '本机运行时');
}

function assertionLabel(type: QaAssertionType): string {
  return assertionOptions.find((item) => item.value === type)?.label || type;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

function headerLines(headers: Record<string, string>): string {
  return Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\n');
}

function responseBody(run: QaRun): string {
  if (!run.response) return '';
  if (viewMode.value === 'raw') {
    if (run.response.rawText) return run.response.rawText;
    if (run.response.messages?.length) return run.response.messages.map((item) => item.text).join('\n\n');
    if (run.response.hex) return run.response.hex;
    return run.response.text || '(空)';
  }
  if (viewMode.value === 'hex') return run.response.hex || '(空)';
  if (run.response.error) return run.response.error;
  return run.response.text || '(空)';
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    compactMedia = window.matchMedia('(max-width: 780px)');
    syncCompact();
    compactMedia.addEventListener?.('change', syncCompact);
  }
  void loadBootstrap();
  void loadAppScanStatus();
});

onBeforeUnmount(() => {
  compactMedia?.removeEventListener?.('change', syncCompact);
});
</script>

<style scoped>
.qa-mode-page {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--color-bg, #f6f7f9);
}

.qa-chat-pane {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
}

.qa-chat-head {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--color-border, #d9dee5);
}

.qa-chat-head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.qa-chat-head strong {
  font-size: 13px;
}

.qa-chat-head span:last-child {
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-chat-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.qa-chat-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px 22px;
  text-align: center;
}

.qa-chat-messages {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.qa-chat-empty-icon {
  display: inline-flex;
  width: 48px;
  height: 48px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 11%, transparent);
}

.qa-chat-empty h3 {
  margin: 0;
  font-size: 17px;
}

.qa-chat-empty p {
  margin: 0;
  color: var(--color-text-secondary, #667085);
  font-size: 12px;
  line-height: 1.6;
}

.qa-quick-prompts {
  display: flex;
  flex-direction: column;
  gap: 7px;
  width: 100%;
  margin-top: 8px;
}

.qa-quick-prompts button {
  width: 100%;
  padding: 9px 10px;
  color: var(--color-text, #1f2933);
  text-align: left;
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 7px;
  font-size: 12px;
  cursor: pointer;
}

.qa-quick-prompts button:hover {
  border-color: #0f766e;
  background: color-mix(in srgb, #0f766e 7%, var(--color-surface, #ffffff));
}

.qa-shell {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  background: var(--color-bg, #f6f7f9);
  color: var(--color-text, #1f2933);
  letter-spacing: 0;
}

.qa-topbar,
.qa-tabs,
.qa-pane-head,
.qa-editor-head,
.qa-editor-actions,
.qa-detail-head,
.qa-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.qa-topbar {
  padding: 10px 16px;
  border-bottom: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
}

.qa-brand,
.qa-top-actions,
.qa-pane-actions,
.qa-run-summary,
.qa-view-toggle,
.qa-protocols {
  display: flex;
  align-items: center;
  gap: 8px;
}

.qa-brand-icon {
  display: inline-flex;
  width: 32px;
  height: 32px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 13%, transparent);
}

.qa-brand-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.qa-brand-copy strong {
  font-size: 14px;
}

.qa-node-chip {
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-task-chip {
  display: inline-block;
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-env-select {
  width: 150px;
}

.qa-tabs {
  justify-content: flex-start;
  padding: 0 16px;
  border-bottom: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
}

.qa-layout-switch,
.qa-evidence-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
.qa-evidence-tabs {
  margin: 0;
  padding: 5px 12px;
  border-bottom: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface-sunken, #f6f8fa);
}
.qa-layout-switch button,
.qa-evidence-tabs button {
  min-width: 28px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary, #667085);
  font-size: 12px;
  cursor: pointer;
}
.qa-layout-switch button.active,
.qa-evidence-tabs button.active {
  color: var(--color-primary, #0f766e);
  border-color: color-mix(in srgb, var(--color-primary, #0f766e) 30%, transparent);
  background: color-mix(in srgb, var(--color-primary, #0f766e) 8%, var(--color-surface, #fff));
  font-weight: 600;
}

.qa-request-search {
  width: calc(100% - 16px);
  margin: 0 8px 8px;
  padding: 6px 9px;
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  background: var(--color-surface-sunken, #f8fafc);
  color: var(--color-text, #1f2933);
  font-size: 12px;
}

.qa-request-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface-sunken, #f6f8fa);
}
.qa-request-tab {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 6px 6px 0 0;
  background: transparent;
}
.qa-request-tab.active {
  border-color: var(--color-border, #d9dee5);
  background: var(--color-surface, #fff);
}
.qa-request-tab-select {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 180px;
  padding: 5px 6px 5px 10px;
  border: 0;
  background: transparent;
  color: var(--color-text, #1f2933);
  font-size: 12px;
  cursor: pointer;
}
.qa-request-tab-select span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qa-request-tab-close {
  padding: 0 7px 0 2px;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary, #667085);
  cursor: pointer;
}

.qa-discipline-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 16px 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
}

.qa-discipline-tabs button {
  flex: 0 0 auto;
  padding: 6px 11px;
  color: var(--color-text-secondary, #667085);
  background: transparent;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 6px 6px 0 0;
  font-size: 12px;
  cursor: pointer;
}

.qa-discipline-tabs button.active {
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 8%, transparent);
  border-color: color-mix(in srgb, #0f766e 24%, transparent);
  font-weight: 600;
}

.qa-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 9px 12px;
  color: var(--color-text-secondary, #667085);
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}

.qa-tabs button.active {
  color: #0f766e;
  border-bottom-color: #0f766e;
  font-weight: 600;
}

.qa-tab-count {
  min-width: 20px;
  padding: 1px 6px;
  border-radius: 8px;
  font-size: 11px;
  background: var(--color-surface-hover, #eef1f4);
}

.qa-mobile-nav {
  display: none;
}

.qa-debug-layout,
.qa-runs-layout {
  display: flex;
  flex: 1;
  width: 100%;
  min-height: 0;
}
.qa-debug-layout > .yz-split-handle,
.qa-runs-layout > .yz-split-handle { flex: 0 0 6px; }

.qa-requests,
.qa-run-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 8px;
  border-right: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
  overflow-y: auto;
}

.qa-pane-head {
  padding: 0 8px 10px;
  align-items: flex-start;
}

.qa-pane-head > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.qa-pane-actions {
  gap: 4px;
}

.qa-eyebrow {
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-request-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.qa-request-row,
.qa-run-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px;
  text-align: left;
  color: inherit;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 7px;
  cursor: pointer;
}

.qa-request-row:hover,
.qa-run-row:hover {
  background: var(--color-surface-hover, #f1f4f7);
}

.qa-request-row.active,
.qa-run-row.active {
  background: color-mix(in srgb, #0f766e 9%, var(--color-surface, #ffffff));
  border-color: color-mix(in srgb, #0f766e 30%, transparent);
}

.qa-method {
  flex: 0 0 42px;
  padding: 2px 4px;
  border-radius: 4px;
  text-align: center;
  font: 600 10px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 12%, transparent);
}

.qa-protocol-ws { color: #7c3aed; background: color-mix(in srgb, #7c3aed 12%, transparent); }
.qa-protocol-sse { color: #0369a1; background: color-mix(in srgb, #0369a1 12%, transparent); }
.qa-protocol-tcp { color: #b45309; background: color-mix(in srgb, #b45309 12%, transparent); }
.qa-protocol-udp { color: #be123c; background: color-mix(in srgb, #be123c 12%, transparent); }
.qa-protocol-custom { color: #6d28d9; background: color-mix(in srgb, #6d28d9 12%, transparent); }

.qa-request-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.qa-editor,
.qa-evidence,
.qa-run-detail {
  min-width: 0;
  min-height: 0;
  padding: 14px 16px;
  overflow-y: auto;
}

.qa-editor {
  border-right: 1px solid var(--color-border, #d9dee5);
  background: var(--color-surface, #ffffff);
}

.qa-evidence,
.qa-run-detail {
  background: var(--color-bg-elevated, #fbfcfd);
}

.qa-editor-head {
  margin-bottom: 12px;
}

.qa-name-input,
.qa-url-input,
.qa-host-input,
.qa-port-input,
.qa-dialog-input,
.qa-var-key,
.qa-var-value,
.qa-assertion-value,
.qa-settings-row input[type="number"],
.qa-native-select {
  min-width: 0;
  padding: 7px 9px;
  color: var(--color-text, #1f2933);
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  outline: none;
}

.qa-name-input {
  flex: 1;
  font-weight: 600;
}

.qa-name-input:focus,
.qa-url-input:focus,
.qa-code-input:focus,
.qa-assertion-value:focus,
.qa-dialog-input:focus {
  border-color: #0f766e;
  box-shadow: 0 0 0 2px color-mix(in srgb, #0f766e 15%, transparent);
}

.qa-protocols {
  flex-wrap: wrap;
  padding: 2px;
  background: var(--color-surface-sunken, #eef1f4);
  border-radius: 7px;
}

.qa-protocols button,
.qa-view-toggle button {
  padding: 5px 9px;
  color: var(--color-text-secondary, #667085);
  background: transparent;
  border: 0;
  border-radius: 5px;
  font-size: 12px;
  cursor: pointer;
}

.qa-protocols button.active,
.qa-view-toggle button.active {
  color: #0f766e;
  background: var(--color-surface, #ffffff);
  box-shadow: var(--shadow-1);
  font-weight: 600;
}

.qa-request-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.qa-method-select {
  width: 104px;
}

.qa-url-input {
  flex: 1;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}

.qa-stack {
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
}

.qa-socket-line {
  margin-bottom: 8px;
}

.qa-host-input { flex: 1; }
.qa-port-input { width: 82px; }

.qa-send-btn,
.qa-btn,
.qa-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 10px;
  color: var(--color-text, #1f2933);
  background: var(--color-surface, #ffffff);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}

.qa-send-btn,
.qa-btn-primary {
  color: #ffffff;
  background: #0f766e;
  border-color: #0f766e;
}

.qa-send-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.qa-icon-btn {
  width: 30px;
  height: 30px;
  padding: 0;
  flex: 0 0 30px;
}

.qa-btn-quiet {
  background: transparent;
}

.qa-danger,
.qa-danger-text {
  color: #be123c;
}

.qa-code-input {
  width: 100%;
  min-height: 96px;
  padding: 9px;
  resize: vertical;
  color: var(--color-text, #1f2933);
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
  outline: none;
}

.qa-headers-input { min-height: 72px; margin-bottom: 8px; }
.qa-payload-input { min-height: 118px; }

.qa-two-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 12px;
}

.qa-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--color-text-secondary, #667085);
}

.qa-settings-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  margin-bottom: 16px;
}

.qa-custom-options {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin-bottom: 9px;
}

.qa-custom-options label {
  display: flex;
  flex: 1 1 132px;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-custom-options input,
.qa-custom-options select {
  min-width: 0;
  padding: 6px 8px;
  color: var(--color-text, #1f2933);
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  font-size: 12px;
}

.qa-fields-section {
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 7px;
  background: var(--color-surface-sunken, #f8fafc);
}

.qa-fields-empty {
  padding: 7px 8px;
  color: var(--color-text-secondary, #667085);
  font-size: 12px;
}

.qa-field-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.qa-field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.qa-field-type { width: 112px; }
.qa-field-value { flex: 1 1 140px; min-width: 100px; }
.qa-field-compact { width: 82px; }

.qa-field-value {
  padding: 6px 8px;
  color: var(--color-text, #1f2933);
  background: var(--color-surface, #ffffff);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace;
}

.qa-field-payload-tag {
  flex: 1;
  padding: 6px 8px;
  color: #0f766e;
  font-size: 12px;
}

.qa-field-actions {
  display: flex;
  gap: 3px;
  margin-left: auto;
}

.qa-settings-row label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-settings-row input[type="number"] {
  width: 112px;
}

.qa-check-label,
.qa-secret-toggle {
  flex-direction: row !important;
  align-items: center;
}

.qa-assertions {
  padding-top: 12px;
  border-top: 1px solid var(--color-border, #d9dee5);
}

.qa-section-head {
  margin-bottom: 8px;
}

.qa-section-head > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.qa-assertion-empty {
  padding: 9px 10px;
  color: var(--color-text-secondary, #667085);
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px dashed var(--color-border, #d9dee5);
  border-radius: 6px;
  font-size: 12px;
}

.qa-assertion-row {
  display: grid;
  grid-template-columns: 160px minmax(100px, 1fr) 30px;
  gap: 6px;
  margin-bottom: 6px;
}

.qa-assertion-type { width: 100%; }

.qa-editor-actions {
  justify-content: flex-start;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--color-border, #d9dee5);
}

.qa-empty {
  color: var(--color-text-secondary, #667085);
  font-size: 13px;
}
/* 统一空态组件：复用原容器留白与字阶，不额外占高 */
.qa-empty :deep(.es-wrap.is-compact) { padding: 0; gap: 0; }
.qa-empty :deep(.es-title) { font: inherit; color: inherit; line-height: inherit; }

.qa-suite-summary {
  margin-bottom: 10px;
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, #0f766e 25%, var(--color-border, #d9dee5));
  border-radius: 6px;
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 8%, transparent);
  font-size: 12px;
}

.qa-empty-side { padding: 16px 8px; }
.qa-empty-main { display: grid; place-items: center; min-height: 240px; }

.qa-run-summary {
  flex-wrap: wrap;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--color-text-secondary, #667085);
}

.qa-status {
  padding: 2px 8px;
  border-radius: 999px;
  font-weight: 600;
}

.qa-status-passed,
.qa-status-dot.qa-status-passed { color: #047857; background: #d1fae5; }
.qa-status-running,
.qa-status-dot.qa-status-running { color: #0369a1; background: #e0f2fe; }
.qa-status-failed,
.qa-status-dot.qa-status-failed { color: #be123c; background: #ffe4e6; }
.qa-status-error,
.qa-status-dot.qa-status-error { color: #b45309; background: #fef3c7; }
.qa-status-completed,
.qa-status-dot.qa-status-completed { color: #475569; background: #e2e8f0; }

.qa-status-code {
  padding: 2px 7px;
  border-radius: 4px;
  color: #0f766e;
  background: color-mix(in srgb, #0f766e 12%, transparent);
  font-weight: 600;
}

.qa-summary-text {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.55;
}

.qa-assertion-results {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}

.qa-assertion-result {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  color: #047857;
  background: #ecfdf5;
}

.qa-assertion-result.failed {
  color: #be123c;
  background: #fff1f2;
}

.qa-assertion-result > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 12px;
}

.qa-details {
  margin-bottom: 10px;
  font-size: 12px;
}

.qa-details summary {
  cursor: pointer;
  color: var(--color-text-secondary, #667085);
  margin-bottom: 6px;
}

.qa-pre {
  margin: 0;
  padding: 10px;
  max-height: 420px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--color-text, #1f2933);
  background: var(--color-surface-sunken, #f8fafc);
  border: 1px solid var(--color-border, #d9dee5);
  border-radius: 6px;
  font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace;
}

.qa-response-pre {
  min-height: 260px;
}

.qa-ws-messages {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.qa-ws-message > span {
  display: block;
  margin-bottom: 4px;
  font-size: 11px;
  color: var(--color-text-secondary, #667085);
}

.qa-run-row {
  padding: 9px 8px;
}

.qa-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 8px;
}

.qa-run-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.qa-run-copy strong,
.qa-run-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qa-run-copy strong { font-size: 13px; }
.qa-run-copy small { font-size: 11px; color: var(--color-text-secondary, #667085); }

.qa-detail-head h2 {
  margin: 3px 0 0;
  font-size: 17px;
}

.qa-env-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.qa-import-dialog {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.qa-import-dialog .qa-protocols {
  align-self: flex-start;
}

.qa-import-input {
  min-height: 240px;
}

.qa-env-var-head,
.qa-env-var-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.qa-env-var-head { justify-content: space-between; }
.qa-env-var-row .qa-var-key { width: 150px; }
.qa-env-var-row .qa-var-value { flex: 1; }

.qa-dialog-spacer { flex: 1; }

@media (min-width: 781px) and (max-width: 1500px) {
  .qa-form-work .qa-debug-layout {
    grid-template-columns: 190px minmax(360px, 1fr);
  }
  .qa-form-work .qa-evidence {
    grid-column: 1 / -1;
    border-top: 1px solid var(--color-border, #d9dee5);
  }
}

@media (max-width: 1180px) {
  .qa-debug-layout {
    grid-template-columns: 190px minmax(380px, 1fr);
  }
  .qa-evidence {
    grid-column: 1 / -1;
    border-top: 1px solid var(--color-border, #d9dee5);
  }
}

@media (max-width: 780px) {
  .qa-mode-page.qa-form-work .qa-chat-pane {
    flex: 1 1 100%;
    width: 100%;
    border-right: 0;
  }
  .qa-mobile-nav {
    display: flex;
    gap: 4px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--color-border, #d9dee5);
    background: var(--color-surface, #ffffff);
  }
  .qa-mobile-nav button {
    flex: 1;
    padding: 7px 8px;
    color: var(--color-text-secondary, #667085);
    background: var(--color-surface-sunken, #f3f5f7);
    border: 0;
    border-radius: 6px;
    font-size: 12px;
  }
  .qa-mobile-nav button.active {
    color: #ffffff;
    background: #0f766e;
    font-weight: 600;
  }
  .qa-topbar { align-items: flex-start; flex-direction: column; }
  .qa-debug-layout,
  .qa-runs-layout {
    grid-template-columns: 1fr;
  }
  .qa-requests,
  .qa-run-list {
    max-height: none;
    border-right: 0;
    border-bottom: 0;
  }
  .qa-editor { border-right: 0; }
  .qa-evidence { grid-column: auto; }
  .qa-editor-head,
  .qa-request-line { align-items: stretch; flex-direction: column; }
  .qa-method-select { width: 100%; }
  .qa-two-columns { grid-template-columns: 1fr; }
  .qa-assertion-row { grid-template-columns: 1fr; }
}
</style>
