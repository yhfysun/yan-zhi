<template>
  <div class="rc-page" :class="{ immersive: immersive, 'is-phone-host': isTouch && hostKind === 'android' }">
    <!-- ============ 配对/设置阶段 ============ -->
    <div v-if="phase === 'setup' || phase === 'pending' || phase === 'ended'" class="rc-setup">
      <div class="rc-card">
        <div class="rc-brand-row">
          <div class="rc-brand">
            <span class="rc-logo">言智 · 远程控制</span>
            <span class="rc-sub">{{ setupSubtitle }}</span>
          </div>
          <button v-if="phase !== 'pending'" class="rc-close" title="关闭页面" @click="closeRemotePage"><el-icon><Close /></el-icon></button>
        </div>

        <template v-if="phase === 'setup'">
          <div v-if="!isTouch" class="rc-tabs rc-tabs-4">
            <button class="rc-tab" :class="{ active: setupTab === 'devices' }" @click="openDevicesTab">同账号设备</button>
            <button class="rc-tab" :class="{ active: setupTab === 'control' }" @click="openControlTab">授权码连接</button>
            <button class="rc-tab" :class="{ active: setupTab === 'host' }" @click="openHostTab">被连 · 本机</button>
            <button class="rc-tab" :class="{ active: setupTab === 'android' }" @click="openAndroidTab">安卓镜像</button>
          </div>
          <div v-else class="rc-tabs rc-tabs-mobile">
            <button class="rc-tab" :class="{ active: setupTab === 'devices' }" @click="openDevicesTab">控制设备</button>
            <button class="rc-tab" :class="{ active: setupTab === 'control' }" @click="openControlTab">连接码</button>
            <button class="rc-tab" :class="{ active: setupTab === 'host' }" @click="openHostTab">本机被控</button>
          </div>

          <!-- ============ 同账号设备：快捷连接页 ============ -->
          <template v-if="setupTab === 'devices'">
            <div class="rc-pane">
              <div v-if="isTouch" class="rc-m-entry-hero">
                <span class="rc-m-entry-kicker">手机控手机</span>
                <strong>控制另一台手机</strong>
                <span>两台设备登录同一账号并保持联网，点一下即可控制。无需 SIM 卡，Wi-Fi 可用。</span>
              </div>
              <div class="rc-dev-head">
                <div class="rc-dev-summary">
                  <span class="rc-dev-dot" :class="{ on: cloudLoggedIn }"></span>
                  <strong>{{ cloudLoggedIn ? '同账号在线设备' : (authStore.authRequired ? '未登录账号' : '本机个人版') }}</strong>
                  <span v-if="cloudLoggedIn" class="rc-dev-count">{{ cloudDevices.length }} 台在线</span>
                </div>
                <button class="rc-btn rc-btn-sm" :disabled="cloudLoading" @click="refreshCloudDevices">
                  {{ cloudLoading ? '刷新中…' : '刷新' }}
                </button>
              </div>

              <template v-if="!cloudLoggedIn">
                <div class="rc-dev-empty">
                  <div class="rc-dev-empty-icon"><el-icon :size="28"><Monitor /></el-icon></div>
                  <strong>{{ authStore.authRequired ? '登录同一账号即可快捷连接' : '本机个人版无需登录' }}</strong>
                  <span v-if="authStore.authRequired">两台设备登录同一个言智账号并保持联网，手机和电脑都会出现在这里，点一下就能连；无需 SIM 卡。</span>
                  <span v-else>个人版直接在本机运行，不连接账号云。两台设备请用「授权码连接」配对；需要同账号设备列表时再连接登录型后端。</span>
                  <button v-if="authStore.authRequired" class="rc-btn rc-btn-primary" @click="openRcLogin('devices')">去登录</button>
                  <button v-else class="rc-btn rc-btn-primary" @click="openControlTab">用授权码连接</button>
                </div>
              </template>
              <template v-else-if="cloudLoading && !cloudDevices.length">
                <div class="rc-dev-grid">
                  <span v-for="n in 2" :key="n" class="rc-dev-sk-card"></span>
                </div>
              </template>
              <template v-else-if="cloudDevices.length">
                <div class="rc-dev-grid">
                  <button
                    v-for="d in cloudDevices" :key="d.deviceId" class="rc-dev-card"
                    :class="{ 'is-busy': d.busy }"
                    :disabled="pairing || d.busy" @click="pairCloudDevice(d.deviceId)"
                  >
                    <span class="rc-dev-card-icon" :class="d.kind === 'android' ? 'is-phone' : 'is-pc'">
                      <el-icon :size="22"><Iphone v-if="d.kind === 'android'" /><Monitor v-else /></el-icon>
                    </span>
                    <span class="rc-dev-card-main">
                      <strong class="rc-dev-card-name">{{ d.deviceName }}</strong>
                      <span class="rc-dev-card-meta">
                        <i class="rc-dev-status-dot" :class="{ busy: d.busy }"></i>
                        {{ deviceKindLabel(d) }} · {{ d.busy ? '正在被控制' : '在线' }}
                      </span>
                    </span>
                    <span class="rc-dev-card-action">{{ pairing ? '连接中…' : (d.busy ? '使用中' : (isTouch ? '一键连接' : '连接')) }}</span>
                  </button>
                </div>
                <div class="rc-hint">同账号设备免确认直连：点一下即可开始控制，被控端会显示「远程控制中」并可随时断开。</div>
              </template>
              <template v-else>
                <div class="rc-dev-empty">
                  <div class="rc-dev-empty-icon"><el-icon :size="28"><Monitor /></el-icon></div>
                  <strong>暂无同账号在线设备</strong>
                  <span>让另一台手机或电脑安装言智、登录同一账号并保持在线（打开言智或选择「后台运行」）；被控端上线后会自动出现在这里。</span>
                  <button class="rc-btn" @click="refreshCloudDevices">重新扫描</button>
                </div>
              </template>
              <div v-if="isTouch" class="rc-m-other-links">
                <button class="rc-btn" @click="openControlTab">协助码 / 地址连接</button>
                <button class="rc-btn" @click="openHostTab">让本机被控</button>
              </div>
            </div>
          </template>

          <template v-else-if="setupTab === 'control'">
            <div class="rc-pane">
              <section class="rc-group rc-control-lan">
                <div class="rc-group-title">局域网 / 地址直连</div>
                <label class="rc-label">被控端地址</label>
                <select
                  v-if="peers.length" :value="currentPeerHost" class="rc-input rc-peer-sel"
                  title="已保存的被控端：选一个自动填好地址和授权码"
                  @change="pickPeer"
                >
                  <option value="">＋ 手动输入新地址</option>
                  <option v-for="p in peers" :key="p.host" :value="p.host">{{ peerLabel(p) }}</option>
                </select>
                <input
                  v-model="form.host" class="rc-input" placeholder="http://192.168.1.100:3001（也可粘贴被控端邀请链接）"
                  spellcheck="false" @paste="onHostPaste" @change="adoptHostInput"
                />
                <label class="rc-label">授权码</label>
                <input
                  v-model="form.code" class="rc-input rc-code" placeholder="被控端「设置 → 局域网」或插件页查看"
                  spellcheck="false" autocomplete="off" @keyup.enter="pair()" />
                <button class="rc-btn rc-btn-primary" :disabled="pairing || !form.host.trim()" @click="pair()">
                  {{ pairing ? '配对中…' : '连接' }}
                </button>
                <button v-if="isTouch" class="rc-btn" :disabled="pairing" @click="startScan">扫码连接</button>
                <div class="rc-hint">首次连接需要在被控端确认（同账号设备免确认）；可勾选「信任此设备」后免确认直连。</div>
                <div class="rc-hint">跨公网：这里填被控端的公网地址（端口需放行或走内网穿透），并在被控端插件设置开启「允许非内网配对」。</div>
              </section>
              <section v-if="cloudLoggedIn" class="rc-group rc-control-assist">
                <div class="rc-group-title">跨账号协助</div>
                <label class="rc-label">跨账号授权码（协助连接）</label>
                <div class="rc-assist-row">
                  <input
                    v-model="assistInput" class="rc-input rc-code" placeholder="输入对方「被连 · 本机」页显示的授权码"
                    spellcheck="false" autocomplete="off" @keyup.enter="pairAssist" />
                  <button class="rc-btn rc-btn-primary" :disabled="pairing || !assistInput.trim()" @click="pairAssist">
                    {{ pairing ? '连接中…' : '协助连接' }}
                  </button>
                </div>
                <div class="rc-hint">对方在其「被连 · 本机」页查看授权码；首次连接需对方在本机确认。</div>
              </section>
            </div>
          </template>

          <template v-else-if="setupTab === 'android'">
            <div class="rc-pane">
              <section class="rc-group">
                <div class="rc-group-title">安卓设备镜像</div>
                <div v-if="androidLoading" class="rc-hint">正在检测设备…</div>
                <template v-else-if="androidDevices.length">
                  <label class="rc-label">选择设备（USB / 无线调试）</label>
                  <select v-model="androidPick" class="rc-input rc-peer-sel">
                    <option v-for="d in androidDevices" :key="d.serial" :value="d.serial">
                      {{ d.model || d.serial }}{{ d.state === 'device' ? '' : '（未授权）' }}
                    </option>
                  </select>
                  <button class="rc-btn rc-btn-primary" :disabled="!androidPick" @click="connectAndroid">开始镜像</button>
                  <button class="rc-btn" :disabled="androidLoading" @click="loadAndroidDevices">刷新设备</button>
                  <div class="rc-hint">画面直接嵌在本页：点按 = 点手机、拖动 = 滑动；返回 / Home / 最近任务在右侧「操作」抽屉里。</div>
                </template>
                <template v-else>
                  <div class="rc-hint">{{ androidError || '没有检测到安卓设备。请在电脑上用 USB 连接手机并打开「USB 调试」，或先完成无线调试配对。' }}</div>
                  <button v-if="!androidError" class="rc-btn" @click="loadAndroidDevices">重试</button>
                  <button v-else class="rc-btn" @click="openControlTab">去授权码连接</button>
                </template>
              </section>
            </div>
          </template>

          <template v-else>
            <div class="rc-pane">
              <div v-if="hostTabLoading" class="rc-hint">加载中…</div>
              <template v-else-if="hostPluginEnabled">
                <div v-if="isTouch && hostRelay && mobileHostSupported" class="rc-m-host-hero">
                  <div class="rc-m-host-head">
                    <div>
                      <strong>让这台手机可被控制</strong>
                      <span>无需 SIM 卡，连接 Wi-Fi 即可使用</span>
                    </div>
                    <span class="rc-m-badge" :class="mobileHostBadge.tone">{{ mobileHostBadge.text }}</span>
                  </div>
                  <div class="rc-m-steps">
                    <div class="rc-m-step" :class="{ ok: mobileHostReady.loggedIn }">
                      <span class="rc-m-step-dot">1</span>
                      <div class="rc-m-step-main">
                        <b>登录同账号</b>
                        <small>{{ mobileHostReady.loggedIn ? '已登录' : '控制端与本机登录同一账号' }}</small>
                      </div>
                      <button v-if="!mobileHostReady.loggedIn" class="rc-mini-btn" @click="openRcLogin('host')">去登录</button>
                    </div>
                    <div class="rc-m-step" :class="{ ok: mobileHostReady.accessibility }">
                      <span class="rc-m-step-dot">2</span>
                      <div class="rc-m-step-main">
                        <b>无障碍授权</b>
                        <small>{{ mobileHostReady.accessibility ? '已开启，可触控与免弹窗采集' : '用于点击、滑动和双通道采集' }}</small>
                      </div>
                      <button v-if="!mobileHostReady.accessibility" class="rc-mini-btn" @click="openAccessibilityForHost">去开启</button>
                    </div>
                    <div class="rc-m-step" :class="{ ok: mobileHostReady.keepAlive && mobileHostReady.batteryExempt }">
                      <span class="rc-m-step-dot">3</span>
                      <div class="rc-m-step-main">
                        <b>后台待命</b>
                        <small>{{ !mobileHostReady.keepAlive ? '息屏保持 Wi-Fi 与移动数据在线，接收同账号连接' : (mobileHostReady.batteryExempt ? '已开启并忽略电池优化，息屏可收消息与被控' : '待命已开，但未忽略电池优化/后台数据，息屏可能掉线') }}</small>
                      </div>
                      <button v-if="!mobileHostReady.keepAlive" class="rc-mini-btn" @click="startHostKeepAlive">开启</button>
                      <button v-else-if="!mobileHostReady.batteryExempt" class="rc-mini-btn" @click="openKeepAlive">允许后台运行</button>
                    </div>
                  </div>
                  <div v-if="hostCode" class="rc-m-code-line">
                    <span>本机协助码</span>
                    <code>{{ hostCode }}</code>
                    <button class="rc-mini-btn" @click="copyHostAssist">复制</button>
                  </div>
                  <div class="rc-m-host-primary-row">
                    <button class="rc-btn rc-btn-primary" :disabled="mobileHostReady.busy || mobileHostReady.checking" @click="enableHostOneClick">
                      {{ mobileHostReady.busy ? '正在开启…' : (mobileHostReady.accessibility && mobileHostReady.keepAlive ? '刷新被控状态' : '一键开启被控') }}
                    </button>
                    <button class="rc-btn" @click="openKeepAlive">允许后台运行 / 后台数据</button>
                  </div>
                  <div class="rc-hint">同账号设备在「控制设备」里点一下即可连接；不同账号可复制上方协助码，首次需在本机确认。</div>
                </div>
                <template v-if="hostRelay">
                  <details class="rc-m-advanced" :open="!isTouch || !mobileHostSupported">
                    <summary v-if="isTouch">高级设置：锁屏密码 / 免确认投屏 / 连接方式</summary>
                  <div class="rc-host-line"><span class="rc-k2">连接方式</span><span class="rc-host-mode">云端中继（同账号免确认，他人用授权码）</span></div>
                  <div class="rc-host-line"><span class="rc-k2">授权码</span><code class="rc-host-code">{{ hostCode || '—' }}</code></div>
                  <div class="rc-host-line">
                    <span class="rc-k2">锁屏密码</span>
                    <div class="rc-pin-row">
                      <input
                        v-model="unlockPinInput" type="password" class="rc-input rc-unlock-pin"
                        placeholder="锁屏解锁密码（仅存本机，可留空）" autocomplete="off" spellcheck="false"
                      />
                      <button type="button" class="rc-btn" @click="saveUnlockPin">保存</button>
                    </div>
                  </div>
                  <div class="rc-host-line is-pattern">
                    <span class="rc-k2">图案锁</span>
                    <div class="rc-pattern-box">
                      <div class="rc-pattern-grid" role="group" aria-label="九宫格图案锁">
                        <button
                          v-for="n in 9" :key="n" type="button" class="rc-pattern-dot"
                          :class="{ on: unlockPatternInput.includes(String(n)) }"
                          :aria-label="`第 ${n} 个点`"
                          @click="tapPatternDot(n)"
                        >{{ patternOrder(n) }}</button>
                      </div>
                      <div class="rc-pattern-side">
                        <span class="rc-pattern-seq">{{ unlockPatternInput ? unlockPatternInput.split('').join(' → ') : '未设置（至少连 4 个点）' }}</span>
                        <div class="rc-pattern-actions">
                          <button type="button" class="rc-btn" @click="unlockPatternInput = ''">清除</button>
                          <button type="button" class="rc-btn rc-btn-primary" @click="saveUnlockPattern">保存图案</button>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="rc-host-line">
                    <span class="rc-k2">免确认投屏</span>
                    <label class="rc-auto-approve">
                      <input v-model="autoApproveInput" type="checkbox" @change="saveAutoApprove" />
                      <span>同账号控制时自动通过系统投屏授权（无需碰被控手机）</span>
                    </label>
                  </div>
                  <div class="rc-host-line">
                    <span class="rc-k2">后台保活</span>
                    <button type="button" class="rc-btn" data-rc-keepalive @click="openKeepAlive">允许后台运行</button>
                  </div>
                  <div class="rc-host-actions">
                    <button class="rc-btn" @click="rotateHostCode">换一个码</button>
                    <button class="rc-btn" @click="copyHostAssist">复制授权码</button>
                    <button class="rc-btn" @click="openHostTab">刷新状态</button>
                  </div>
                  <div class="rc-hint">同账号：对方在控制端的「控制设备」里点一下你的设备即可；不同账号：把授权码发给对方，对方输入后需你在本机确认。</div>
                  <div class="rc-hint">锁屏密码 / 图案锁只保存在本机、不上传服务器：被控手机锁屏时，控制端点「解锁屏幕」或直接触摸会先自动上滑，有图案锁则自动绘制九宫格图案，否则输入锁屏密码解锁。</div>
                  </details>
                  <div v-if="mobileFiles" class="rc-m-received">
                    <div class="rc-m-received-head">
                      <strong>接收文件</strong>
                      <button class="rc-mini-btn" @click="refreshHostFiles">刷新</button>
                    </div>
                    <EmptyState v-if="!hostFiles.length" compact title="暂无接收文件；控制端发来的文件会出现在这里。" />
                    <div v-for="f in hostFiles" :key="f.name" class="rc-file-item">
                      <span class="rc-file-name">{{ f.name }}</span>
                      <span class="rc-file-size">{{ fmtSize(f.size) }}</span>
                      <button class="rc-tbtn" @click="saveHostFile(f.name)">保存</button>
                    </div>
                  </div>
                </template>
                <template v-else>
                  <div class="rc-host-qr">
                    <img v-if="hostQrUrl" :src="hostQrUrl" alt="控制端扫码连接二维码" />
                    <div v-else class="rc-hint">—（未检测到局域网 IP）</div>
                  </div>
                  <div class="rc-host-line"><span class="rc-k2">授权码</span><code class="rc-host-code">{{ hostCode || '—' }}</code></div>
                  <div v-if="hostIps.length > 1" class="rc-host-line">
                    <span class="rc-k2">连接 IP</span>
                    <select v-model="hostSelectedIp" class="rc-host-ipsel" title="手机用哪块网卡的 IP 连本机">
                      <option v-for="ip in hostIps" :key="ip.address" :value="ip.address">
                        {{ ip.address }}{{ ip.name ? ` · ${ip.name}` : '' }}{{ isVirtualNic(ip.name) ? '（虚拟网卡）' : '' }}
                      </option>
                    </select>
                  </div>
                  <div class="rc-host-line"><span class="rc-k2">控制端地址</span><code class="rc-host-addr">{{ hostPreferredIp ? `http://${hostPreferredIp}:${hostPort}/remote` : '—' }}</code></div>
                  <div class="rc-host-line"><span class="rc-k2">通道</span><span class="rc-host-mode">{{ hostMode === 'webrtc-capable' ? 'WebRTC 低延迟（本机界面已就绪）' : '待会话评估（连入时优先 WebRTC）' }}</span></div>
                  <div v-if="hostPortRule !== null" class="rc-host-line">
                    <span class="rc-k2">防火墙</span>
                    <span class="rc-host-mode">{{ hostPortRule ? `已放行 TCP ${hostPort}` : `未放行 TCP ${hostPort}（其它设备连不进来）` }}</span>
                    <button v-if="!hostPortRule" class="rc-btn" :disabled="hostPortBusy" @click="openLanPort">{{ hostPortBusy ? '处理中…' : '开放端口' }}</button>
                  </div>
                  <div class="rc-host-actions">
                    <button class="rc-btn" @click="rotateHostCode">换一个码</button>
                    <button class="rc-btn" @click="copyHostInvite">复制邀请</button>
                    <button class="rc-btn" @click="router.push('/settings?pane=lan')">管理</button>
                  </div>
                  <div class="rc-hint">手机扫码或打开地址即可连接；新设备首次连接需在本机点击确认（可信任免确认）。急停：Ctrl+Alt+Esc。</div>
                </template>
              </template>
              <template v-else>
                <div class="rc-hint">remote-control 插件未启用（或当前无权限读取）。被控端管理仅在本机桌面端可用。</div>
                <button class="rc-btn rc-btn-primary" @click="router.push('/plugins')">去插件管理启用</button>
              </template>
            </div>
          </template>
        </template>

        <template v-else-if="phase === 'ended'">
          <div class="rc-end-reason">{{ endedReason || '会话已结束' }}</div>
          <button class="rc-btn" @click="resetToSetup">重新配对</button>
          <button class="rc-btn rc-btn-primary" @click="closeRemotePage">关闭页面</button>
        </template>

        <template v-else-if="phase === 'pending'">
          <div class="rc-waiting">
            <div class="rc-spinner"></div>
            <div class="rc-wait-title">正在等待被控端确认…</div>
            <div class="rc-wait-sub">请在被控端设备上查看「远程控制」确认弹窗，点击允许</div>
            <div v-if="confirmLeft > 0" class="rc-wait-sub">还有 {{ confirmLeft }} 秒未确认将自动取消</div>
          </div>
          <button class="rc-btn" @click="abortPair">取消</button>
        </template>
      </div>

      <!-- 扫码浮层：摄像头取景解码（原生优先、jsQR 兜底），对准被控端设置页二维码即可直达连接 -->
      <div v-if="scanning" class="rc-scan" @click.self="stopScan">
        <div class="rc-scan-box">
          <div class="rc-scan-view">
            <video ref="scanVideoRef" class="rc-scan-video" autoplay playsinline muted @click="focusScanAt($event)"></video>
            <div class="rc-scan-frame" aria-hidden="true"></div>
            <span
              v-if="scanFocusMark.show"
              class="rc-scan-focus-mark"
              :style="{ left: `${scanFocusMark.x}%`, top: `${scanFocusMark.y}%` }"
              aria-hidden="true"
            ></span>
          </div>
          <div class="rc-scan-tip">{{ scanHint }}</div>
          <div v-if="scanError" class="rc-scan-err">{{ scanError }}</div>
          <button class="rc-btn" @click="stopScan">取消</button>
        </div>
      </div>
    </div>

    <!-- ============ 会话中 ============ -->
    <div
      v-show="phase === 'live'" ref="stageRef" class="rc-stage" :class="{ 'is-phone-host': isTouch && hostKind === 'android' }"
      @contextmenu.prevent
      @pointerdown="onStagePointerDown" @pointermove="onStagePointerMove" @pointerup="onStagePointerUp" @pointercancel="onStagePointerCancel"
      @wheel.prevent="onStageWheel"
      @dragover.prevent="dragOver = true" @dragleave.prevent="dragOver = false" @drop.prevent="onFileDrop"
    >
      <!-- 安卓镜像：自研 scrcpy 客户端 + WebCodecs 解码，与电脑会话共用同一套会话壳 -->
      <AndroidMirrorStage
        v-if="linkKind === 'android' && phase === 'live'"
        ref="androidStageRef" :serial="androidSerial" :interactive="inputAllowed" @meta="onAndroidMeta"
      />

      <video
        v-show="linkKind !== 'android' && mode === 'webrtc'" ref="videoRef" class="rc-video" autoplay playsinline muted
        :style="mediaStyle" @loadedmetadata="syncNativeFromVideo" @resize="syncNativeFromVideo"
      ></video>
      <canvas v-show="linkKind !== 'android' && mode === 'jpeg'" ref="canvasRef" class="rc-video" :style="mediaStyle"></canvas>

      <!-- 首帧未到：明确告诉用户在建立画面，而不是留一块纯黑让人以为挂了 -->
      <div v-if="phase === 'live' && !hasFrame && linkKind !== 'android'" class="rc-wait-overlay">
        <div class="rc-spinner"></div>
        <div class="rc-wait-title">正在建立画面…</div>
        <div class="rc-wait-sub">{{ waitSub || (mode === 'webrtc' ? 'WebRTC 协商中，12 秒未出画面会自动切兼容模式' : '兼容模式正在启动采集，首帧通常需要几秒') }}</div>
        <div v-if="hostKind === 'android'" class="rc-wait-sub">若仍无画面：请让被控手机在「本机被控」点「一键开启」（无障碍 + 后台待命 + 允许后台运行），或在被控手机上点「立即开始」完成投屏授权</div>
      </div>

      <!-- 流到了但 video 被自动播放策略暂停：WebView 会给暂停的视频画一个系统播放图标
           盖在画面上（2026-10-28 实报：状态栏显示已连接、解码有首帧，画面被巨大播放图标
           覆盖）。手势触发的 play 必然放行 —— 这是保底出口，一键可解。 -->
      <div
        v-if="phase === 'live' && mode === 'webrtc' && hasFrame && !isPlaying && linkKind !== 'android'"
        class="rc-play-overlay"
        @pointerdown.stop.prevent="manualPlay"
      >
        <div class="rc-play-btn">▶</div>
        <div class="rc-wait-sub">点一下开始播放画面</div>
      </div>

      <!-- 坐标未就绪：画面能看但点不动。必须明说，否则用户只会以为远控坏了 -->
      <div
        v-if="phase === 'live' && hasFrame && screen.w <= 0 && linkKind !== 'android'"
        class="rc-geo-overlay"
      >
        <div class="rc-spinner"></div>
        <span>正在同步屏幕坐标…</span>
        <span class="rc-geo-sub">此时点击不会生效，已自动重试</span>
      </div>

      <!-- 只读观看：常驻可见 + 一键请求操控（不让用户自己猜「点不动是不是卡了」） -->
      <div v-if="phase === 'live' && !inputAllowed" class="rc-readonly" @pointerdown.stop>
        <span class="rc-ro-dot"></span>
        <div class="rc-ro-text">
          <b>只读观看</b>
          <span>{{ inputGranted ? '你已切换到仅观看' : '被控端未授予操作权限' }}</span>
        </div>
        <button :disabled="inputRequesting" @click="inputGranted ? toggleViewOnly() : requestInput()">
          {{ inputRequesting ? '等待确认…' : inputGranted ? '恢复操控' : '请求操控' }}
        </button>
      </div>

      <!-- 自绘光标已删（2026-10-27 横屏重构）：仿真鼠标左上角的箭头就是唯一光标，不再有第二个 -->
      <div v-if="fx.visible" class="rc-tap-fx" :class="fx.button" :style="fxStyle"></div>

      <!-- 顶部状态胶囊（桌面非全屏显示；手机沉浸态藏起，入口全在悬浮球菜单） -->
      <div class="rc-topbar" :class="{ hidden: hudHidden }" @pointerdown.stop>
        <button class="rc-topback" title="断开连接" @click="disconnect">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <span class="rc-dot" :class="mode"></span>
        <span class="rc-status">{{ statusText }}</span>
        <select
          v-if="displays.length > 1" v-model="currentDisplay"
          class="rc-select rc-select-disp" title="采集显示器" @change="selectDisplay(currentDisplay)"
        >
          <option v-for="(d, i) in displays" :key="d.id" :value="d.id">{{ displayShortLabel(d, i) }}</option>
        </select>
        <select v-if="mode === 'jpeg'" v-model="qualityPreset" class="rc-select" title="画质" @change="applyQuality">
          <option value="smooth">流畅</option>
          <option value="balance">均衡</option>
          <option value="sharp">清晰</option>
        </select>
        <button class="rc-topback" title="操作面板" @click="actionsOpen = !actionsOpen">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        </button>
        <button class="rc-topback" :title="immersive ? '退出全屏（Esc）' : '全屏 / 最大化'" @click="toggleFullscreen">
          <svg v-if="!immersive" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5"/></svg>
          <svg v-else viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h5V4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>
        </button>
      </div>

      <!-- 右侧栏已删除（2026-10-27 横屏重构）：入口全部收进悬浮球菜单 -->

      <!-- 操作面板（底部抽屉）：低频功能都在这里 -->
      <div v-if="actionsOpen" class="rc-sheet" :class="{ touch: isTouch }" @pointerdown.stop @click.stop>
        <div class="rc-sheet-head">
          <span>操作 <small v-if="isTouch" class="rc-sheet-status">{{ statusText }}</small></span>
          <button class="rc-panel-x" @click="actionsOpen = false"><el-icon><Close /></el-icon></button>
        </div>
        <!-- ★ 显示器切换前置（2026-12-17）：多屏是手机端最痛的入口，原来埋在 10 个按钮下方需下滑才够到，
             现提到抽屉最上方——「常用动作前置」（对标 ToDesk），多屏用户开抽屉第一眼即可切屏。 -->
        <div v-if="phase === 'live' && linkKind !== 'android' && hostKind !== 'android'" class="rc-sheet-row rc-sheet-row-first">
          <span class="rc-sheet-label">显示器</span>
          <button
            v-for="(d, i) in displays" :key="d.id" class="rc-chip"
            :class="{ active: currentDisplay === d.id }" @click="selectDisplay(d.id)"
          >{{ displayShortLabel(d, i) }}</button>
          <button class="rc-chip" @click="requestDisplays" title="重新枚举被控端显示器">刷新</button>
        </div>
        <!-- §4.1 工具栏按「使用路径」重组（对标 ToDesk 操作/传输/显示/维护）：纯模板分区，按钮处理器不变 -->
        <div class="rc-sheet-subhead">常用</div>
        <div class="rc-sheet-grid">
          <button v-if="linkKind !== 'android' && hostKind !== 'android'" class="rc-act" @click="doAction(rightClickAtLast)">
            <b>🖱</b><span>右键单击</span>
          </button>
          <button class="rc-act" @click="doAction(toggleViewOnly)">
            <b>👁</b><span>{{ viewOnlySelf ? '退出仅观看' : '仅观看' }}</span>
          </button>
          <button class="rc-act" @click="doAction(openClipboardPanel)">
            <b>📋</b><span>剪贴板</span>
          </button>
          <button class="rc-act" @click="doAction(openFilePanel)">
            <b>🗂</b><span>文件传输</span>
          </button>
          <button v-if="hostKind !== 'android'" class="rc-act" @click="doAction(toggleAudio)">
            <b>{{ audioOn ? '🔊' : '🔇' }}</b><span>声音{{ audioOn ? '开' : '关' }}</span>
          </button>
          <button class="rc-act" @click="doAction(unlockRemoteScreen)">
            <b>🔓</b><span>解锁屏幕</span>
          </button>
        </div>
        <div class="rc-sheet-subhead">显示 · 连接</div>
        <div class="rc-sheet-grid">
          <button class="rc-act" @click="doAction(toggleZoom)">
            <b>⛶</b><span>{{ zoomLabel }}</span>
          </button>
          <button class="rc-act" @click="doAction(toggleFullscreen)">
            <b>🖥</b><span>{{ immersive ? '退出全屏' : '全屏' }}</span>
          </button>
          <!-- 兼容模式掉下来后唯一能自愈的入口：被控端采集层在场就原地升回 WebRTC -->
          <button v-if="linkKind !== 'android' && hostKind !== 'android' && mode === 'jpeg'" class="rc-act" @click="doAction(retryWebRtc)">
            <b>⚡</b><span>重试 WebRTC</span>
          </button>
          <button class="rc-act" @click="doAction(openDiag)">
            <b>🩺</b><span>诊断</span>
          </button>
          <button class="rc-act danger" @click="doAction(disconnect)">
            <b>✕</b><span>断开</span>
          </button>
        </div>
        <!-- §4.4 快捷键行（桌面远控，默认收起）：把常用系统组合键收进可展开的一行，避免常驻占位 -->
        <div v-if="phase === 'live' && linkKind !== 'android' && hostKind !== 'android'" class="rc-sheet-row">
          <span class="rc-sheet-label">快捷键</span>
          <button class="rc-chip" @click="hotkeysOpen = !hotkeysOpen">{{ hotkeysOpen ? '收起' : '展开' }}</button>
          <template v-if="hotkeysOpen">
            <button v-for="hk in HOTKEYS" :key="hk.label" class="rc-chip" @click="sendCombo(hk.keys)">{{ hk.label }}</button>
          </template>
        </div>
        <div v-if="linkKind === 'android'" class="rc-sheet-row">
          <span class="rc-sheet-label">手机按键</span>
          <button class="rc-chip" @click="androidKey(4)">返回</button>
          <button class="rc-chip" @click="androidKey(3)">Home</button>
          <button class="rc-chip" @click="androidKey(187)">最近任务</button>
          <button class="rc-chip" @click="androidKey(24)">音量+</button>
          <button class="rc-chip" @click="androidKey(25)">音量-</button>
        </div>
        <div v-else-if="phase === 'live' && hostKind === 'android'" class="rc-sheet-row">
          <span class="rc-sheet-label">手机按键</span>
          <button class="rc-chip" @click="sendMobileKey('back')">返回</button>
          <button class="rc-chip" @click="sendMobileKey('home')">Home</button>
          <button class="rc-chip" @click="sendMobileKey('recents')">最近任务</button>
          <button class="rc-chip" @click="sendMobileKey('volume_up')">音量+</button>
          <button class="rc-chip" @click="sendMobileKey('volume_down')">音量-</button>
        </div>
        <div v-if="mode === 'jpeg' && linkKind !== 'android'" class="rc-sheet-row">
          <span class="rc-sheet-label">画质</span>
          <button
            v-for="q in QUALITY_OPTIONS" :key="q.value" class="rc-chip"
            :class="{ active: qualityPreset === q.value }" @click="qualityPreset = q.value"
          >{{ q.label }}</button>
        </div>
      </div>

      <!-- ===== 指针箭头：画在真实注入坐标处（2026-10-31 对标 UU） =====
           箭头尖 = 热点 = 注入坐标。它和下面的控制器是**两个**元素：
           控制器独立悬浮，不再压在指针周围，所以指针能走到任何一个角落（含最底部任务栏）。 -->
      <div v-if="linkKind !== 'android' && hostKind !== 'android' && mouseVisible" class="rc-pointer" :style="vmouseStyle">
        <svg width="20" height="26" viewBox="0 0 18 24"><path d="M2 1 L2 19 L7 14.5 L10.5 22 L13.5 20.5 L10 13 L16 13 Z" fill="#fff" stroke="#111" stroke-width="1.2"/></svg>
      </div>

      <!-- ===== 仿真鼠标控制器（UU 口径）：独立悬浮在右侧中部 =====
           拖它 = 移动指针（相对位移，跟手且与缩放无关）；单击 = 左键；长按 = 右键；
           中滚轮上下拖 = 滚动。控制器本身不跟着指针跑，所以永远不会挡住要点的东西。 -->
      <div
        v-if="linkKind !== 'android' && hostKind !== 'android' && mouseVisible" ref="vmouseRef" class="rc-vmctrl"
        :class="{ dim: ctrlDimmed, press: vmPress !== '' }"
        @pointerdown.stop="onCtrlPointerDown" @pointermove.stop="onCtrlPointerMove"
        @pointerup.stop="onCtrlPointerUp" @pointercancel.stop="onCtrlPointerUp"
        @contextmenu.prevent
      >
        <svg class="rc-vm-icon" viewBox="0 0 24 34" aria-hidden="true">
          <rect x="2" y="1" width="20" height="32" rx="10" fill="rgba(255,255,255,0.92)" stroke="rgba(17,24,34,0.55)" stroke-width="1.6" />
          <line x1="12" y1="2.5" x2="12" y2="13" stroke="rgba(17,24,34,0.45)" stroke-width="1.4" />
          <rect x="10.6" y="5" width="2.8" height="5.4" rx="1.4" fill="rgba(17,24,34,0.55)" />
        </svg>
        <div
          class="rc-vm-wheel" :class="{ active: vmWheelActive }" title="上下拖动滚动"
          @pointerdown.stop="onVmWheelDown" @pointermove.stop="onVmWheelMove"
          @pointerup.stop="onVmWheelUp" @pointercancel.stop="onVmWheelUp"
        ><i></i></div>
        <span class="rc-vm-hint">拖 · 点 · 长按</span>
        <button
          class="rc-vm-prec" :class="{ on: vmPrecision }" title="精调模式：拖移更慢更准，治小图标"
          @pointerdown.stop @click.stop="toggleVmPrecision"
        >{{ vmPrecision ? '精调✓' : '精调' }}</button>
        <button
          class="rc-vm-prec" :class="{ on: stickOn }" title="方向杆：按住摇杆让指针连续微移，治反复拖才挪一点的小目标"
          @pointerdown.stop @click.stop="toggleStick"
        >{{ stickOn ? '摇杆✓' : '摇杆' }}</button>
        <button
          class="rc-vm-prec" :class="{ on: dblTapZoom }" title="双指双击画面=定点放大/还原（智能缩放）"
          @pointerdown.stop @click.stop="toggleDblTapZoom"
        >{{ dblTapZoom ? '双击缩放✓' : '双击缩放' }}</button>
      </div>

      <!-- ===== §4.2 方向杆（虚拟摇杆，对标 ToDesk/UU）=====
           开启后左下角浮出摇杆：按住往某方向推 → 指针连续朝该方向微移，松手停。
           与右侧「拖移控制器」互补——控制器管「甩到哪」，摇杆管「一点点挪」，
           配合精调 chip 可进一步放慢。仅在指针(mouse)模式且用户主动开启时出现（默认关，零回归）。 -->
      <div
        v-if="linkKind !== 'android' && hostKind !== 'android' && mouseVisible && stickOn" ref="stickRef" class="rc-stick"
        :class="{ on: stickActive }"
        @pointerdown.stop.prevent="onStickDown" @pointermove.stop.prevent="onStickMove"
        @pointerup.stop.prevent="onStickUp" @pointercancel.stop.prevent="onStickUp"
        @contextmenu.prevent
      >
        <div ref="stickKnobRef" class="rc-stick-knob"></div>
      </div>

      <!-- ===== §4.5 双手协同左栏（对标 ToDesk 横屏 5300 版）=====
           右手正拖着仿真鼠标定位时，左手拇指落到这里的【左键】【右键】点击，
           不必抬起移动中的手指 → 解决单手「既要移动又要点击」。抬手自动收起。 -->
      <div v-if="linkKind !== 'android' && hostKind !== 'android' && mouseVisible && ctrlPositioning" class="rc-dualhand" @click.stop>
        <button class="rc-dh-btn left" @pointerdown.stop.prevent="vmClick('left')">左键</button>
        <button class="rc-dh-btn right" @pointerdown.stop.prevent="vmClick('right')">右键</button>
      </div>

      <!-- ===== 侧栏工具栏（仅触屏控制端，2026-10-31 对标 UU） =====
           悬浮球与独立浮按钮全部删掉：入口固定贴在右侧，图标 + 小字，不挡画面正中；
           桌面端没有这条栏 —— 顶栏的「操作 / 全屏」两个按钮就够用。 -->
      <div v-if="phase === 'live' && isTouch" class="rc-sidebar" :class="{ 'is-phone-host': hostKind === 'android' }" @pointerdown.stop @click.stop>
        <template v-if="hostKind !== 'android'">
          <button class="rc-sbtn" @click="actionsOpen = true">
            <span class="rc-sbtn-ic">☰</span><span class="rc-sbtn-lb">操作</span>
          </button>
          <button class="rc-sbtn" :class="{ on: mouseVisible }" @click="toggleMouseMode">
            <span class="rc-sbtn-ic">🖱</span><span class="rc-sbtn-lb">鼠标</span>
          </button>
          <button v-if="linkKind !== 'android'" class="rc-sbtn" :class="{ on: kbDirect }" @click="openKeyboardPanel">
            <span class="rc-sbtn-ic">⌨</span><span class="rc-sbtn-lb">键盘</span>
          </button>
          <button class="rc-sbtn" :class="{ on: immersive }" @click="toggleFullscreen">
            <span class="rc-sbtn-ic">⛶</span><span class="rc-sbtn-lb">{{ immersive ? '退出' : '全屏' }}</span>
          </button>
          <button class="rc-sbtn danger" @click="disconnect">
            <span class="rc-sbtn-ic">⏻</span><span class="rc-sbtn-lb">断开</span>
          </button>
        </template>
      </div>

      <!-- 手机被控端专属底栏：去掉桌面仿真鼠标，只留手机最常用的返回/桌面/多任务/键盘/更多 -->
      <div v-if="phase === 'live' && isTouch && hostKind === 'android' && !kbDirect" class="rc-phone-dock" @pointerdown.stop @click.stop>
        <button type="button" @click="sendMobileKey('back')"><b>‹</b><span>返回</span></button>
        <button type="button" @click="sendMobileKey('home')"><b>⌂</b><span>桌面</span></button>
        <button type="button" @click="sendMobileKey('recents')"><b>▢</b><span>任务</span></button>
        <button type="button" :class="{ on: kbDirect }" @click="openKeyboardPanel"><b>⌨</b><span>键盘</span></button>
        <button type="button" @click="actionsOpen = true"><b>⋯</b><span>更多</span></button>
      </div>

      <!-- ===== 直通键盘：隐藏 input 唤系统输入法，打字逐字注入电脑光标处 =====
           无任何自绘输入框/面板；打完字自动失焦收起键盘。 -->
      <input
        v-if="kbDirect" ref="kbInputRef" class="rc-kb-input" type="text" autocomplete="off"
        autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="send"
        @input="onKbInput" @keydown="onKbKeydown" @blur="onKbBlur"
        @compositionstart="kbComposing = true"
      />

      <!-- 剪贴板面板（纯文本；全屏下 Ctrl+V 直通注入 = 用被控端剪贴板粘贴） -->
      <div v-if="clipPanelOpen" class="rc-panel" @pointerdown.stop @click.stop>
        <div class="rc-panel-head">剪贴板互通<button class="rc-panel-x" @click="clipPanelOpen = false"><el-icon><Close /></el-icon></button></div>
        <textarea v-model="clipText" class="rc-panel-text" rows="4" placeholder="把要发送的内容粘贴到这里；「取远端」会把被控端剪贴板填进来"></textarea>
        <div class="rc-panel-actions">
          <button class="rc-btn rc-btn-primary" :disabled="!clipText.trim() || clipBusy" @click="sendClipboard">发送到被控端</button>
          <button class="rc-btn" :disabled="clipBusy" @click="pullClipboard">取被控端剪贴板</button>
          <span v-if="clipBusy" class="rc-busy">…</span>
        </div>
        <div v-if="hostKind !== 'android'" class="rc-hint">全屏下直接 Ctrl+V 会把按键注入被控端（粘贴其本地剪贴板）。</div>
        <div v-else class="rc-hint">发送到被控端后可长按输入框粘贴；读取被控端剪贴板受系统后台限制，失败会显示真实原因。</div>
      </div>

      <!-- 文件面板（发送 → 被控端接收目录；列表/下载 ← 接收目录） -->
      <div v-if="filePanelOpen" class="rc-panel rc-panel-wide" @pointerdown.stop @click.stop>
        <div class="rc-panel-head">文件传输<button class="rc-panel-x" @click="filePanelOpen = false"><el-icon><Close /></el-icon></button></div>
        <div
          class="rc-file-drop" :class="{ over: fileDrag }"
          @dragover.prevent="fileDrag = true" @dragleave.prevent="fileDrag = false" @drop.prevent="onPanelFileDrop"
          @click="fileInputRef?.click()"
        >拖文件到这里发送，或点击选择（≤{{ fileMaxLabel }}/个）</div>
        <input ref="fileInputRef" type="file" multiple style="display: none" @change="onFilePick" />
        <div class="rc-file-list">
          <EmptyState v-if="files.length === 0 && !fileBusy" compact title="当前没有可下载文件，设备产生文件后会列出" />
          <div v-for="f in files" :key="f.name" class="rc-file-item">
            <span class="rc-file-name" :title="f.name">{{ f.name }}</span>
            <span class="rc-file-size">{{ fmtSize(f.size) }}</span>
            <button class="rc-tbtn" @click="downloadFile(f.name)">下载</button>
          </div>
        </div>
        <div v-if="fileBusy" class="rc-hint">传输中，请稍候…</div>
      </div>

      <!-- 输入链路诊断：坐标/尺寸/权限一眼看全，坏了能自己判断断在哪一段 -->
      <div v-if="diagOpen" class="rc-panel rc-panel-wide" @pointerdown.stop @click.stop>
        <div class="rc-panel-head">输入链路诊断<button class="rc-panel-x" @click="diagOpen = false"><el-icon><Close /></el-icon></button></div>
        <div class="rc-diag">
          <div class="rc-diag-row"><span>连接 / 模式</span><b>{{ linkKind }} · {{ mode }}</b></div>
          <div class="rc-diag-row"><span>远端屏幕</span><b>{{ screen.w }}×{{ screen.h }} @ {{ screen.x }},{{ screen.y }}</b></div>
          <div class="rc-diag-row"><span>几何来源</span><b>{{ screenSource || '未拿到' }}</b></div>
          <div class="rc-diag-row"><span>显示矩形</span><b>{{ Math.round(displayedRect.w) }}×{{ Math.round(displayedRect.h) }} @ {{ Math.round(displayedRect.x) }},{{ Math.round(displayedRect.y) }}</b></div>
          <div class="rc-diag-row"><span>视口</span><b>{{ viewport.w }}×{{ viewport.h }}</b></div>
          <div class="rc-diag-row"><span>可操控</span><b>{{ inputAllowed ? '是' : (inputGranted ? '否 · 本地仅观看' : '否 · 被控端未授权') }}</b></div>
          <div class="rc-diag-row"><span>最后输入</span><b>{{ lastInput || '—' }}</b></div>
          <div class="rc-diag-row"><span>最后回执</span><b>{{ lastInputError || '正常' }}</b></div>
        </div>
        <div class="rc-panel-actions">
          <button class="rc-btn rc-btn-primary" @click="send({ type: 'screen.request' })">重新同步坐标</button>
        </div>
      </div>

      <!-- 拖拽投递遮罩 -->
      <div v-if="dragOver" class="rc-drop-hint">松开发送到被控端「言智远控」目录</div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 远程控制 · 控制端页（/remote，bare+guest 路由）。
 *
 * 通道：配对（授权码/设备令牌）→ WS（信令 + 输入 + JPEG 回退帧）→ WebRTC 视频主通道。
 * 沉浸模式：Fullscreen + 隐藏全部 UI，仅剩可拖动悬浮球（点按呼出 / 3s 自动隐藏）——
 * 「放大后跟直接操作电脑一样」的落点在本页。
 * P1：音频转发开关 / 剪贴板互通 / 文件收发 / 适应窗口与 1:1 缩放（捏合缩放+平移）/
 *     JPEG 模式远端光标自绘 / 多显示器切换（displays.info + display.select，悬浮球/顶栏）。
 *
 * ★ 坐标映射（自算显示矩形）：视频/画布按「contain」几何手工定位（object-fit:fill +
 *   显式 left/top/width/height），toScreen 全程用 displayedRect 换算 —— 不依赖
 *   getBoundingClientRect 与 object-fit 的组合行为，缩放/平移/黑边下都精确。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { CSSProperties } from 'vue';
import { ElMessage } from 'element-plus';
import QRCode from 'qrcode';
import { enableContinuousFocus, rearCameraConstraints, tapPointInVideo, triggerSingleFocus } from '../utils/camera-focus';
import { captureQrFromVideo, createQrFrameDecoder } from '../utils/qr-scan';
import { parseRcScanPayload, normalizeHostInput } from '../utils/rcScan';
import { describeConnectError } from '../utils/rcError';
import { RemoteGestureRecognizer, joystickVector, type RemoteGestureEvent } from '../utils/remote-gesture';
import { parseNetworkIpResponse, sortLanIps, pickDefaultLanIp, isVirtualNic, type LanIp } from '../utils/lanIp';
import {
  RC_PEERS_KEY, RC_LAST_HOST_KEY, normalizeRcHost, parseRcPeers, upsertRcPeer, peerLabel, type RcPeer,
} from '../utils/rcPeers';
import { api, API_BASE, buildRequestHeaders, getToken } from '../api/client';
import { rcDeviceIdentity } from '../utils/rcDeviceIdentity';
import { useSettingsStore } from '../stores/settings';
import { useAuthStore } from '../stores/auth';
import AndroidMirrorStage from '../components/AndroidMirrorStage.vue';
import EmptyState from '../components/common/EmptyState.vue';
import { getRcMobileHostBridge } from '../native/rc-host';
import { getPhoneUseDriver } from '../native/phone-use';

type Phase = 'setup' | 'pending' | 'live' | 'ended';
interface ScreenRect { x: number; y: number; w: number; h: number }
interface FileEntry { name: string; size: number; mtime: number }
/** 被控端显示器（displays.info；坐标为虚拟屏物理像素，与注入坐标同系） */
interface RcDisplayInfo { id: string; label: string; primary: boolean; x: number; y: number; w: number; h: number }
/** ICE 服务器（跨公网打洞/中继；结构同 RTCIceServer） */
interface RcIceServer { urls: string[]; username?: string; credential?: string }

const RC_DESKTOP_FILE_MAX = 500 * 1024 * 1024;
/** 云端中继手机被控端上限（与服务端 RC_RELAY_FILE_MAX_BYTES 同口径） */
const RC_RELAY_FILE_MAX = 30 * 1024 * 1024;
/** 配对请求超时：地址不通时 fetch 会挂到系统 TCP 超时（几分钟），必须自己掐断 */
const PAIR_TIMEOUT_MS = 10_000;
/** 等待被控端点确认的上限：必须**大于**被控端确认弹窗的存活时间（90s），
 *  否则用户看到弹窗再点「允许」时控制端已经放弃 —— 实报「我授权了对方还是没反应，
 *  过一会又说超时没确认」。服务端 pending 留 120s，足够覆盖本窗口。 */
const CONFIRM_TIMEOUT_MS = 95_000;
/** 单次 WS 连接上限：连不上不能一直挂在 CONNECTING（那样心跳永远不再重试） */
const WS_CONNECT_TIMEOUT_MS = 8_000;
/** 悬浮球空闲变暗间隔（ms）：与原型一致 4s */
const BALL_DIM_MS = 4000;

const phase = ref<Phase>('setup');
const pairing = ref(false);
const endedReason = ref('');
const mode = ref<'' | 'webrtc' | 'jpeg'>('');
/** 是否已收到第一帧（两种通道都算）：用来把「还在连接」和「黑屏故障」区分开 */
const hasFrame = ref(false);
const waitSub = ref('');
const screen = ref<ScreenRect>({ x: 0, y: 0, w: 0, h: 0 });
const immersive = ref(false);
const kbInputRef = ref<HTMLInputElement>();
/**
 * 直通键盘开启中：隐藏 input 持焦点唤系统输入法，打字逐字注入电脑光标处。
 */
const kbDirect = ref(false);
/** 中文输入法组字中：拼音阶段不发，组字完成后由 compositionend 整串发 */
const kbComposing = ref(false);
const clipPanelOpen = ref(false);
const clipText = ref('');
const clipBusy = ref(false);
const filePanelOpen = ref(false);
const fileDrag = ref(false);
const fileBusy = ref(false);
const files = ref<FileEntry[]>([]);
const audioOn = ref(false);
const dragOver = ref(false);
const qualityPreset = ref<'smooth' | 'balance' | 'sharp'>('balance');
const displays = ref<RcDisplayInfo[]>([]);
/**
 * 本条会话是否授予输入（false = 只读观看）。
 *
 * 来源只有服务端：session.granted / session.resume / session.input。
 * 客户端不自己猜「点不动是不是卡了」—— 只读时底部常驻一条可恢复的提示，
 * 点「请求操控」由被控端本人在场确认（照 UU 观看模式的口径，不重连）。
 */
/**
 * 输入权限两档（与 UU 口径一致）：
 *  - `inputGranted`：被控端是否授予输入（确认弹窗里选「仅观看」时为 false，控制端不能自行越过）；
 *  - `viewOnlySelf`：控制端自己在 [操作]-[仅观看] 里开的一档（纯本地偏好，随时自己退出）。
 * 生效权限 = 两者与。只读时底部常驻一条提示，不做成"点不动也没解释"。
 */
const inputGranted = ref(true);
const viewOnlySelf = ref(false);
const inputAllowed = computed(() => inputGranted.value && !viewOnlySelf.value);
/** 已发出请求、等被控端确认（按钮置灰，避免连点） */
const inputRequesting = ref(false);


const currentDisplay = ref('');
const iceServers = ref<RcIceServer[]>([]);

// ---- 缩放几何 ----
const viewport = reactive({ w: 0, h: 0 });
const native = reactive({ w: 0, h: 0 });
const zoomMode = ref<'fit' | 'fill' | 'free'>('fill');
/** 用户手动调过缩放：之后的自动选档不再覆盖他的选择 */
let zoomTouchedByUser = false;
/**
 * 按「画面比例 vs 视口比例」自动选铺满/适应。
 *
 * 默认铺满（cover）在宽屏看宽屏时最爽，但切到 1280×1024 这类偏方的小屏、或竖屏手机看
 * 横屏桌面时，铺满会把画面裁掉一圈 —— 表现就是「小屏没居中、两边看不到」。
 * 比例差得多就自动用适应（contain）：整屏可见且居中。用户手动缩放后不再干预。
 */
function autoFitZoom(): void {
  if (zoomTouchedByUser) return;
  if (!native.w || !native.h || !viewport.w || !viewport.h) return;
  // 手机被控端：必须整屏可见可点。默认「铺满(cover)+4%溢出」会把上下裁掉一截，
  // 底部导航栏/状态栏点不到（实报「点不了」），手机会话默认改用「适应(contain)」。
  if (hostKind.value === 'android') {
    if (zoomMode.value !== 'fit') {
      zoomMode.value = 'fit';
      zoom.value = 1;
      pan.x = 0;
      pan.y = 0;
    }
    return;
  }
  const srcRatio = native.w / native.h;
  const viewportRatio = viewport.w / viewport.h;
  const want: 'fit' | 'fill' = Math.abs(Math.log(srcRatio / viewportRatio)) > 0.25 ? 'fit' : 'fill';
  if (zoomMode.value === want) return;
  zoomMode.value = want;
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
}
/**
 * 仿真鼠标显隐（旧 mouseMode 语义并入：显示 = 指针模式）。
 * 触屏默认显示（UU 口径：手指不挡目标）；桌面端默认隐藏。
 */
const mouseVisible = ref(false);
const mousePos = reactive({ x: 0, y: 0 });
const actionsOpen = ref(false);
/** 诊断面板：几何 / 权限 / 最后一条输入与回执 */
const diagOpen = ref(false);
const lastInput = ref('');
const lastInputError = ref('');
/** 点按反馈（显示坐标）：单击 / 右键时给一个短暂光圈 */
const fx = reactive({ visible: false, x: 0, y: 0, button: 'left' as 'left' | 'right' });
const QUALITY_OPTIONS = [
  { value: 'smooth' as const, label: '流畅' },
  { value: 'balance' as const, label: '均衡' },
  { value: 'sharp' as const, label: '清晰' },
];
const zoom = ref(1);
/** §4.4 快捷键行：默认收起，展开才占位——直接回应「按钮太多不方便」 */
const hotkeysOpen = ref(false);
const pan = reactive({ x: 0, y: 0 });

const vmouseRef = ref<HTMLElement>();
/** 按压反馈：left / right / 无（控制器高亮用） */
const vmPress = ref<'' | 'left' | 'right'>('');
const vmWheelActive = ref(false);
let vmWheelLastY = 0;
/** 控制器 4s 无操作变暗 */
const ctrlDimmed = ref(false);
let ctrlDimTimer: number | null = null;
/** §4.2 精调模式：开启后拖移灵敏度 ×0.4，专治桌下角/托盘等小目标点不准（默认关，零回归） */
const vmPrecision = ref(false);
const VM_PRECISION_SENS = 0.4;
/** §4.5 双手协同：右手正拖着控制器定位时，左侧浮出大号左/右键给左手拇指点（抬手收起） */
const ctrlPositioning = ref(false);
function toggleVmPrecision(): void {
  vmPrecision.value = !vmPrecision.value;
  buzz(vmPrecision.value ? 25 : 10);
}
/** 方向杆开关：关时务必停表，避免按住中关掉后循环泄漏 */
function toggleStick(): void {
  stickOn.value = !stickOn.value;
  if (!stickOn.value) stopStick();
  buzz(stickOn.value ? 20 : 8);
}
/** §4.3 双指双击=定点缩放：默认关。开启后第一次双指轻点延迟 ~300ms 判定是否二次点击
 *  （故右键会有轻微延迟），未二次则仍按右键补发；二次且中心点相近 → 升级定点缩放。 */
const dblTapZoom = ref(false);
let twoTapTimer: number | null = null;
function toggleDblTapZoom(): void {
  dblTapZoom.value = !dblTapZoom.value;
  gesture.setTwoFingerDoubleTap(dblTapZoom.value);
  if (!dblTapZoom.value) clearTwoTapFlush();
  buzz(dblTapZoom.value ? 22 : 8);
}
function scheduleTwoTapFlush(): void {
  clearTwoTapFlush();
  twoTapTimer = window.setTimeout(() => {
    twoTapTimer = null;
    handleGesture(gesture.flushTwoFingerTap(performance.now()), false);
  }, 300);
}
function clearTwoTapFlush(): void {
  if (twoTapTimer != null) { window.clearTimeout(twoTapTimer); twoTapTimer = null; }
}
/** §4.2 方向杆：按住摇杆让指针「连续微移」，治小要点很多次拖很多次的目标。
 *  与精调拖移互补——控制器管「甩到哪」，方向杆管「一点点挪」。默认收起，开关控制（零回归）。 */
const stickOn = ref(false);
const stickRef = ref<HTMLElement | null>(null);
const stickKnobRef = ref<HTMLElement | null>(null);
/** 摇杆可视半径（px）；推杆位移除以它得归一化向量 */
const STICK_R = 34;
/** 每帧（~33ms）按向量推进的最大像素，实际再乘向量模长与精调系数 */
const STICK_STEP = 16;
const STICK_STEP_FINE = 5;
let stickTimer: number | null = null;
/** 当前推杆向量（-1..1），由 pointer 事件写、定时器读 */
let stickVec = { x: 0, y: 0 };
const stickActive = ref(false);

const statusText = computed(() => {
  if (linkKind.value === 'android') {
    const ro = inputAllowed.value ? '' : '只读观看 · ';
    return `${ro}安卓镜像 · ${androidName.value || '已连接'}`;
  }
  const ro = inputAllowed.value ? '' : '只读观看 · ';
  if (hostKind.value === 'android') return `${ro}手机已连接`;
  if (mode.value === 'webrtc') return ro + (zoomMode.value === 'free' ? `WebRTC · ${Math.round(zoom.value * 100)}%` : 'WebRTC 已连接');
  if (mode.value === 'jpeg') return ro + (zoomMode.value === 'free' ? `兼容模式 · ${Math.round(zoom.value * 100)}%` : '兼容模式已连接');
  return '连接中…';
});
/**
 * 顶栏可见性：
 *  - 触屏全屏：直接藏（入口在悬浮球）；
 *  - 桌面全屏：无球可用，顶栏自动隐藏、鼠标移到顶部再浮出 —— 否则想退出全屏时找不到按钮。
 */
const hudIdleHidden = ref(false);
const hudHidden = computed(() => (isTouch ? immersive.value : immersive.value && hudIdleHidden.value));
let hudIdleTimer: number | null = null;
/** 重新开始顶栏空闲倒计时（桌面全屏专用） */
function restartHudIdle(): void {
  if (hudIdleTimer) {
    window.clearTimeout(hudIdleTimer);
    hudIdleTimer = null;
  }
  hudIdleHidden.value = false;
  if (!immersive.value || isTouch) return;
  hudIdleTimer = window.setTimeout(() => { hudIdleHidden.value = true; }, 2600);
}
function onHudPointerMove(e: PointerEvent): void {
  if (!immersive.value || isTouch) return;
  if (e.clientY <= 72 && hudIdleHidden.value) restartHudIdle();
}
/** 缩放档位文案：按钮显示「切过去会变成什么」（fit→适应、fill→1:1、free→铺满） */
const zoomLabel = computed(() => {
  if (zoomMode.value === 'fit') return '适应';
  if (zoomMode.value === 'fill') return '铺满';
  return `${Math.round(zoom.value * 100)}%`;
});

/**
 * 上次连过的被控端：手机 App 里 window.location.origin 是壳的 localhost，毫无意义，
 * 不记住的话每次都要手输一遍 IP。
 *
 * 2026-10-26 起升级成「已保存的被控端」清单（地址 + 授权码成对）：
 *   用户要求「授权码也要记录啊，还有多个能下拉选择」—— 只记地址、每次重敲码不够用，
 *   几台常用机器也切不了。清单口径见 utils/rcPeers.ts，这里只管读写与联动。
 */
const peers = ref<RcPeer[]>([]);
/**
 * 默认被控端地址：Web 端同源即被控端；移动端 WebView 的 origin 是 https://localhost（内嵌壳地址），
 * 不能当被控端地址展示，留空让用户选同账号设备 / 填协助码 / 粘贴邀请地址。
 */
const defaultRcHost = /^https?:\/\/localhost(?::\d+)?$/i.test(window.location.origin)
  && /^https?:\/\//i.test(String(API_BASE || ''))
  ? ''
  : window.location.origin;
const form = reactive({ host: defaultRcHost, code: '' });
/** 云端中继（账号登录）：同账号在线设备 + 跨账号协助码 */
interface CloudDevice { deviceId: string; deviceName: string; platform?: string; kind?: string; online?: boolean; busy?: boolean }
const cloudDevices = ref<CloudDevice[]>([]);
const cloudLoggedIn = ref(false);
const cloudLoading = ref(false);
let cloudRefreshTimer = 0;
const assistInput = ref('');
/** 云端中继的服务器 origin（移动端 API_BASE 是绝对地址时取它的 origin，而非 WebView 的 localhost） */
function cloudBase(): string {
  const raw = String(API_BASE || '');
  if (/^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw).origin;
    } catch {
      /* fallthrough */
    }
  }
  return window.location.origin;
}
async function loadCloudDevices(): Promise<void> {
  cloudLoggedIn.value = !!getToken();
  if (!cloudLoggedIn.value) {
    cloudDevices.value = [];
    return;
  }
  try {
    const r = await api.get<CloudDevice[]>('/plugin/remote-control/devices');
    if ('error' in r) {
      cloudDevices.value = [];
      return;
    }
    // 本机自己也会作为被控端在线：不能列进「同账号设备」里（点了会自己控自己，形成递归镜像）
    const selfId = rcDeviceIdentity().deviceId;
    cloudDevices.value = Array.isArray(r.data)
      ? r.data.filter((d) => d && d.deviceId && d.deviceId !== selfId)
      : [];
  } catch {
    cloudDevices.value = [];
  }
}
/** 手动刷新同账号在线设备（带加载态） */
async function refreshCloudDevices(): Promise<void> {
  cloudLoading.value = true;
  try {
    await loadCloudDevices();
  } finally {
    cloudLoading.value = false;
  }
}
/** 同账号设备类型文案：手机 / Windows 电脑 / Mac 电脑 / Linux 电脑 */
function deviceKindLabel(d: CloudDevice): string {
  if (d.kind === 'android') return '手机';
  const p = String(d.platform || '').toLowerCase();
  if (p.includes('win')) return 'Windows 电脑';
  if (p.includes('mac') || p.includes('darwin')) return 'Mac 电脑';
  if (p.includes('linux')) return 'Linux 电脑';
  if (p.includes('android')) return '手机';
  return '电脑';
}
function pairCloudDevice(deviceId: string): void {
  void pair({ base: cloudBase(), targetDeviceId: deviceId });
}
function pairAssist(): void {
  const code = assistInput.value.trim();
  if (!code) return;
  void pair({ base: cloudBase(), code });
}
/** 当前地址命中的已保存项（下拉高亮用；手敲别的地址时为 '' ） */
const currentPeerHost = computed(() => {
  const key = normalizeRcHost(form.host).toLowerCase();
  return peers.value.find((p) => normalizeRcHost(p.host).toLowerCase() === key)?.host || '';
});

function readPeers(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(RC_PEERS_KEY) || 'null');
    peers.value = parseRcPeers(raw, localStorage.getItem(RC_LAST_HOST_KEY) || '');
  } catch {
    peers.value = [];
  }
}
function writePeers(): void {
  try {
    localStorage.setItem(RC_PEERS_KEY, JSON.stringify(peers.value));
  } catch { /* 隐私模式忽略 */ }
}
/** 记住一次成功的连接：地址 + 授权码成对存，最近用的提到最前 */
function rememberPeer(host: string): void {
  peers.value = upsertRcPeer(peers.value, host, form.code, Date.now());
  writePeers();
}
/** 下拉选中：自动填地址和授权码（码值不展示在下拉里，选中的时候才填进来） */
function pickPeer(e: Event): void {
  const host = (e.target as HTMLSelectElement).value;
  const p = peers.value.find((x) => x.host === host);
  if (!p) return;
  form.host = p.host;
  if (p.code) form.code = p.code;
}
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
// setup 阶段四页签：同账号设备（快捷连接）/ 授权码连接 / 被连·本机（二维码+授权码）/ 安卓镜像（本机直连手机）
const isTouch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const setupTab = ref<'devices' | 'control' | 'host' | 'android'>(isTouch || getToken() ? 'devices' : 'control');
const setupSubtitle = computed(() => {
  if (setupTab.value === 'devices') {
    if (isTouch) return '同一账号两台手机在线，点一下直接控制，无需 SIM 卡';
    return authStore.authRequired ? '同一账号在线的手机 / 电脑，点一下直接连接' : '本机个人版无需登录，可用授权码连接设备';
  }
  if (setupTab.value === 'host') {
    return isTouch ? '让这台手机可被同账号设备一键控制，无需 SIM 卡' : '本机作为被控端：同账号直接连，他人用授权码';
  }
  if (setupTab.value === 'android') return '通过 USB / 无线调试镜像安卓设备';
  return isTouch ? '用协助码或地址连接其他设备' : '用授权码连接其他设备（局域网 / 跨账号协助）';
});
/**
 * 会话来源：desktop = 走配对/WebRTC 的电脑会话；android = 本机直连手机的镜像会话。
 * 两者共用同一套会话壳（顶栏/侧栏/操作抽屉/只读条），只是数据面不同。
 */
const linkKind = ref<'desktop' | 'android'>('desktop');
/** 被控端类型（session.granted/resume 下发）：android = 手机被控端（言智移动端） */
const hostKind = ref<'desktop' | 'android'>('desktop');
const fileMaxBytes = computed(() => (hostKind.value === 'android' ? RC_RELAY_FILE_MAX : RC_DESKTOP_FILE_MAX));
const fileMaxLabel = computed(() => `${Math.round(fileMaxBytes.value / 1024 / 1024)}MB`);
const androidSerial = ref('');
const androidName = ref('');
const androidPick = ref('');
const androidDevices = ref<Array<{ serial: string; model?: string; state: string }>>([]);
const androidLoading = ref(false);
const androidError = ref('');
const androidStageRef = ref<{ key: (code: number) => void; text: (value: string) => void }>();

/**
 * 触屏专属 UI（扫码 / 仿真鼠标 / 悬浮球）的判定口径：**只认粗粒度指针**。
 * 不能看 navigator.maxTouchPoints —— 带触摸屏的 Windows 笔记本也有触摸点，
 * 会被误判成手机，控制端就冒出仿真鼠标和悬浮球（实报：「电脑端不用显示这些」）。
 */
// 触屏默认显示仿真鼠标（UU 同款）：手指不挡目标、点按不飘；画面直接触控始终可用
if (isTouch) mouseVisible.value = hostKind.value !== 'android';
const stageRef = ref<HTMLElement>();
const videoRef = ref<HTMLVideoElement>();
const canvasRef = ref<HTMLCanvasElement>();
const fileInputRef = ref<HTMLInputElement>();

let ws: WebSocket | null = null;
let pc: RTCPeerConnection | null = null;
let remoteStream: MediaStream | null = null;
/** 接收侧统计回传定时器（teardown 必须清，否则断开后仍在空转发消息） */
let recvStatsTimer: number | null = null;
/** video 是否真的在播：paused 时 WebView 会画系统播放图标盖住画面 */
const isPlaying = ref(false);
/** 自动播放重试定时器（teardown 必须清） */
const retryTimers: number[] = [];
/** 手势兜底：点按钮 → play()（带手势的 play 必然放行） */
function manualPlay(): void {
  isPlaying.value = true;
  videoRef.value?.play().then(() => {
    isPlaying.value = true;
  }).catch(() => {
    isPlaying.value = false;
  });
}
let sessionToken = '';
let sessionId = '';
let base = window.location.origin;
let webrtcWatchdog: number | null = null;
let pingTimer: number | null = null;
/** 本次 WS 的连接超时定时器（连不上就主动关掉，让心跳下一拍重连） */
let wsConnectTimer: number | null = null;
let jpegBitmap: ImageBitmap | null = null;
/** 待确认倒计时（秒）：pending 面板展示，0 = 未在等待 */
const confirmLeft = ref(0);
let confirmTimer = 0;
let confirmDeadline = 0;
/** 本轮待确认的 confirmId：通道没建起来时凭它重连，服务端据此补发 pending/granted */
let pendingConfirmId = '';
/** 正在为 pending 重建通道：这段时间的 onclose 不当成「连接失败」报错 */
let pendingRecovering = false;
/** 本次 WebSocket 是否真的连上过：区分「连不上」与「连上后断了」 */
let wsOpened = false;

// ---- 设备身份（每个被控端一套 deviceId/deviceToken，存 localStorage）----
const identityKey = (b: string) => `rc:identity:${b}`;
/**
 * 生成设备号：**不能**直接用 crypto.randomUUID —— 它只在安全上下文（HTTPS / localhost）
 * 存在，而邀请链接给的就是 `http://192.168.x.x:3001/remote`，浏览器里 randomUUID 是
 * undefined，调用即抛异常 → 配对第一步就挂，表现就是「打开链接根本连不上」。
 */
function newDeviceId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); // getRandomValues 在不安全上下文里也能用
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function loadIdentity(b: string): { deviceId: string; deviceToken?: string } {
  try {
    const raw = localStorage.getItem(identityKey(b));
    if (raw) return JSON.parse(raw);
  } catch { /* 损坏则重建 */ }
  const id = newDeviceId();
  localStorage.setItem(identityKey(b), JSON.stringify({ deviceId: id }));
  return { deviceId: id };
}
function saveIdentity(b: string, token?: string): void {
  const id = loadIdentity(b);
  if (token) {
    localStorage.setItem(identityKey(b), JSON.stringify({ ...id, deviceToken: token }));
  }
}
function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : '浏览器';
  return (/Mobi|Android|iPhone/.test(ua) ? '移动端 ' : '桌面 ') + os;
}

const normBase = (b: string) => b.trim().replace(/\/+$/, '') || window.location.origin;
const apiOf = (b: string, p: string) => `${normBase(b)}/api/plugin/remote-control${p}`;
const wsOf = (b: string, p: string) => {
  const u = new URL(normBase(b));
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${u.origin}/api/plugin/remote-control${p}`;
};

// ================= 几何：显示矩形自算 =================
function syncViewport(): void {
  const el = stageRef.value;
  if (el) {
    viewport.w = el.clientWidth;
    viewport.h = el.clientHeight;
  }
  autoFitZoom();
}
/**
 * 舞台在 setup 阶段是 v-show 隐藏的（display:none），挂载那一刻 clientWidth 恒为 0。
 * 不在进入会话时重新量一次，displayedRect 会一直是 0×0 —— 画面元素宽高 0，
 * 表现就是「竖屏进来全黑，横屏/旋转触发 resize 才出画面」。
 */
let stageRO: ResizeObserver | null = null;
function observeStage(): void {
  const el = stageRef.value;
  if (!el || typeof ResizeObserver === 'undefined') return;
  stageRO?.disconnect();
  stageRO = new ResizeObserver(() => syncViewport());
  stageRO.observe(el);
}
watch(phase, (p) => {
  if (p !== 'live') return;
  void nextTick(() => {
    syncViewport();
    observeStage();
  });
});
function syncNativeFromVideo(): void {
  const v = videoRef.value;
  if (v && v.videoWidth > 0) {
    native.w = v.videoWidth;
    native.h = v.videoHeight;
  }
  autoFitZoom();
}
function syncNativeFromScreen(): void {
  // 元数据未到前的宽高兜底：直接用屏幕几何（宽高比正确即可）
  if (screen.value.w > 0 && screen.value.h > 0) {
    native.w = screen.value.w;
    native.h = screen.value.h;
  }
  autoFitZoom();
}
/**
 * 指针推到画面边缘时保留的安全边距（px）。
 * 用于 edge-pan：指针进到这个范围内就带动画面平移。
 *
 * 底部/右侧要留得比普通边距大：底部还要躲开系统手势区（手机底部上滑条），
 * 指针贴底时也得让箭头和远处的任务栏都看得清 —— 实报「指不到最下面的任务栏按钮」。
 */
const STAGE_EDGE_PAD = 28;
/** 底部留白：箭头 + 系统手势区余量 */
const STAGE_EDGE_PAD_BOTTOM = 96;
/** 右侧留白：箭头宽度 + 余量 */
const STAGE_EDGE_PAD_RIGHT = 68;

/**
 * 铺满（fill）时的额外放大比例。
 *
 * 目的：画面视觉上铺满屏幕（不留固定黑边），但四周各留出约 4% 的溢出量，
 * 让指针推到边界后还能继续平移，从而点到远端桌面的最底/最右元素（任务栏、右侧按钮）。
 * 不加这一项时，cover 恰好吃满，纵向没有任何可平移余量。
 */
const FILL_OVERSCAN = 1.08;

/**
 * 触屏额外平移余量（占短边比例）。
 *
 * 铺满模式下画面的上下本来就被裁掉一截：只允许平移到「远端边缘刚好贴住视口边缘」，
 * 指针推到远端最底部时热点就卡在屏幕边缘、仿真鼠标体整块跑到屏外 —— 实报
 * 「鼠标指不到最下面的任务栏按钮」。这里再放开一段行程，让远端边缘能被推到视口内侧，
 * 指针和鼠标体都留在可见区里（对标 UU 的「整屏可以往外拖」）。
 */
const PAN_OVERSCROLL_RATIO = 0.25;
/** 当前宿主允许的额外平移量（px）：仅触屏放开，桌面靠滚轮平移不需要这一档 */
function panPad(): number {
  if (!isTouch) return 0;
  return Math.round(Math.min(viewport.w, viewport.h) * PAN_OVERSCROLL_RATIO);
}

/** contain 适配盒（未缩放） */
function fitBox(): { w: number; h: number; x: number; y: number } {
  if (!native.w || !native.h || !viewport.w || !viewport.h) return { w: 0, h: 0, x: 0, y: 0 };
  let w = viewport.w;
  let h = viewport.w * (native.h / native.w);
  if (h > viewport.h) {
    h = viewport.h;
    w = viewport.h * (native.w / native.h);
  }
  return { w, h, x: (viewport.w - w) / 2, y: (viewport.h - h) / 2 };
}
/** cover 铺满盒：短边贴满视口后再放大 FILL_OVERSCAN，四周留出可平移的溢出量 */
function coverBox(): { w: number; h: number; x: number; y: number } {
  if (!native.w || !native.h || !viewport.w || !viewport.h) return { w: 0, h: 0, x: 0, y: 0 };
  const s = Math.max(viewport.w / native.w, viewport.h / native.h) * FILL_OVERSCAN;
  const w = native.w * s;
  const h = native.h * s;
  return { w, h, x: (viewport.w - w) / 2, y: (viewport.h - h) / 2 };
}
/** 当前显示矩形（含缩放/平移，已夹取在视口内） */
const displayedRect = computed(() => {
  const b = fitBox();
  if (!b.w) return { x: 0, y: 0, w: 0, h: 0 };
  if (zoomMode.value === 'fit') return b;
  const w = zoomMode.value === 'fill' ? coverBox().w : b.w * zoom.value;
  const h = zoomMode.value === 'fill' ? coverBox().h : b.h * zoom.value;
  const cx = (viewport.w - w) / 2;
  const cy = (viewport.h - h) / 2;
  // 触屏放开一段额外行程（panPad）：远端边缘能被推进视口内侧，指针才点得到最底部的任务栏
  const pad = panPad();
  const xMin = Math.min(0, viewport.w - w) - pad;
  const xMax = Math.max(0, viewport.w - w) + pad;
  const yMin = Math.min(0, viewport.h - h) - pad;
  const yMax = Math.max(0, viewport.h - h) + pad;
  return {
    w,
    h,
    x: Math.min(xMax, Math.max(xMin, cx + pan.x)),
    y: Math.min(yMax, Math.max(yMin, cy + pan.y)),
  };
});
const mediaStyle = computed<CSSProperties>(() => {
  const r = displayedRect.value;
  return {
    position: 'absolute',
    left: `${r.x}px`,
    top: `${r.y}px`,
    width: `${r.w}px`,
    height: `${r.h}px`,
    objectFit: 'fill',
  };
});
function panBy(dx: number, dy: number): void {
  const full = zoomMode.value === 'fill';
  const b = full ? coverBox() : fitBox();
  const w = full ? b.w : b.w * zoom.value;
  const h = full ? b.h : b.h * zoom.value;
  const pad = panPad();
  const xMinOff = Math.min(0, viewport.w - w) - (viewport.w - w) / 2 - pad;
  const xMaxOff = Math.max(0, viewport.w - w) - (viewport.w - w) / 2 + pad;
  const yMinOff = Math.min(0, viewport.h - h) - (viewport.h - h) / 2 - pad;
  const yMaxOff = Math.max(0, viewport.h - h) - (viewport.h - h) / 2 + pad;
  pan.x = Math.min(xMaxOff, Math.max(xMinOff, pan.x + dx));
  pan.y = Math.min(yMaxOff, Math.max(yMinOff, pan.y + dy));
}
function setZoom(z: number, anchorX?: number, anchorY?: number): void {
  zoomTouchedByUser = true;
  const before = displayedRect.value;
  zoomMode.value = 'free';
  zoom.value = Math.min(8, Math.max(1, z));
  if (zoom.value <= 1.01) {
    zoomMode.value = 'fill';
    zoom.value = 1;
    pan.x = 0;
    pan.y = 0;
    return;
  }
  // 以锚点（捏合中点/光标）为不动点：让锚点下的内容点缩放后仍停在锚点下
  if (anchorX != null && anchorY != null && before.w > 0 && before.h > 0) {
    const after = displayedRect.value;
    const ux = (anchorX - before.x) / before.w;
    const uy = (anchorY - before.y) / before.h;
    pan.x += (anchorX - ux * after.w) - after.x;
    pan.y += (anchorY - uy * after.h) - after.y;
    panBy(0, 0); // 夹取越界
  }
}
function toggleZoom(): void {
  zoomTouchedByUser = true;
  pan.x = 0;
  pan.y = 0;
  // 两档循环：铺满 ↔ 适应。
  // ★ 不再提供「1:1」档：它在手机上等于把画面放大 2~3 倍，误触一次就只剩桌面中间
  //   一小块，看起来像远控坏了、且很难自己退出来。需要精细放大时用双指捏合。
  zoomMode.value = zoomMode.value === 'fill' ? 'fit' : 'fill';
  zoom.value = 1;
}

// ---- 指针箭头（显示坐标 = 显示矩形换算，与旧自绘光标同一套几何）----
/** 指针箭头位置：左上角 = 箭头尖 = 注入坐标 */
const vmousePos = reactive({ x: 0, y: 0 });
const vmouseStyle = computed<CSSProperties>(() => ({ left: `${vmousePos.x}px`, top: `${vmousePos.y}px` }));
const fxStyle = computed<CSSProperties>(() => ({ left: `${fx.x}px`, top: `${fx.y}px` }));

// ---- 配对 ----
/** 地址框里粘的是整条邀请链接（http://ip:port/remote?code=xxx）时，拆成 origin + 授权码；
 *  裸 ip[:port] 补 http://。认不出来就原样保留（纯授权码别乱改）。 */
function adoptHostInput(): void {
  const t = form.host.trim();
  if (!t) return;
  const parsed = normalizeHostInput(t);
  if (!parsed.host) return;
  form.host = parsed.host;
  // 链接里的码是显式意图，覆盖「上次记住的码」与手输残留
  if (parsed.code) form.code = parsed.code;
}
/** 粘贴时 v-model 还没落值，等一拍再解析 */
function onHostPaste(): void {
  setTimeout(adoptHostInput, 0);
}

async function pair(opts?: { base?: string; code?: string; targetDeviceId?: string }): Promise<void> {
  // 模板 @click="pair" 会把事件对象传进来：只有显式带 base/code/targetDeviceId 才按云端中继入口处理
  const explicit = !!opts && typeof opts === 'object' && !(opts instanceof Event)
    && ('base' in opts || 'code' in opts || 'targetDeviceId' in opts);
  if (!explicit) adoptHostInput();
  const code = explicit ? String(opts?.code || '').trim() : form.code.trim();
  // 开放模式（被控端 openMode=true）下允许空码发起；被控端没开时会回「授权码不正确」照常提示
  pairing.value = true;
  base = normBase(explicit ? String(opts?.base || '') : form.host);
  const id = loadIdentity(base);
  const ac = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, PAIR_TIMEOUT_MS);
  const fail = (err: unknown): void => {
    const e = timedOut ? Object.assign(new Error('timeout'), { name: 'TimeoutError' }) : err;
    ElMessage.error({ message: describeConnectError(e, { host: base, timeoutMs: PAIR_TIMEOUT_MS }).message, duration: 6000 });
  };
  try {
    let res: Response;
    try {
      res = await fetch(apiOf(base, '/pair'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...buildRequestHeaders() },
        body: JSON.stringify({
          code,
          deviceId: id.deviceId,
          deviceToken: id.deviceToken,
          deviceName: deviceName(),
          ...(explicit && opts?.targetDeviceId ? { targetDeviceId: opts.targetDeviceId } : {}),
        }),
        signal: ac.signal,
      });
    } catch (e) {
      fail(e);
      return;
    }
    let body: { error?: string; data?: { deviceToken?: string; status?: string; token?: string; confirmId?: string } };
    try {
      body = await res.json();
    } catch (e) {
      fail(e); // 不是 JSON：多半地址指向了别的网站
      return;
    }
    if (body.error) {
      ElMessage.error({ message: `配对失败：${body.error}`, duration: 6000 });
      return;
    }
    if (!res.ok) {
      ElMessage.error({ message: `配对失败：被控端返回 HTTP ${res.status}`, duration: 6000 });
      return;
    }
    if (!explicit) {
      try { localStorage.setItem(RC_LAST_HOST_KEY, base); } catch { /* 隐私模式忽略 */ }
      // 被控端认了这次配对（含待确认）才记：地址 + 这次用的授权码，下次下拉直接选
      rememberPeer(base);
    }
    const d = body.data || {};
    if (d.deviceToken) saveIdentity(base, d.deviceToken);
    if (d.status === 'granted' && d.token) {
      stopConfirmWatch();
      sessionToken = d.token;
      openWs(`token=${encodeURIComponent(sessionToken)}`);
    } else if (d.status === 'pending' && d.confirmId) {
      phase.value = 'pending';
      pendingConfirmId = d.confirmId;
      startConfirmWatch();
      // 首连也走心跳那条路：连不上就每个心跳重试，而不是直接判配对失败
      pendingHeartbeat();
    } else {
      ElMessage.error({ message: '配对失败：被控端返回的数据不完整（没有授权令牌也没有待确认凭据）', duration: 6000 });
    }
  } finally {
    window.clearTimeout(timer);
    pairing.value = false;
  }
}
function abortPair(): void {
  stopConfirmWatch();
  cancelPendingPair();
  // 先退到 setup 再关通道：否则 onclose 会再弹一次「连接已断开」
  phase.value = 'setup';
  cleanup();
}

/** 控制端放弃等待（取消/超时）：通知服务端作废这条 pending，被控端随之收掉确认弹窗 */
function cancelPendingPair(): void {
  if (!pendingConfirmId) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    send({ type: 'pair.cancel', confirmId: pendingConfirmId });
  }
}

/** 等待被控端确认的倒计时：超时按「未确认」收尾，不让用户对着转圈等下去 */
function startConfirmWatch(): void {
  stopConfirmWatch();
  const secs = Math.round(CONFIRM_TIMEOUT_MS / 1000);
  confirmDeadline = Date.now() + CONFIRM_TIMEOUT_MS;
  confirmLeft.value = secs;
  confirmTimer = window.setInterval(() => {
    const left = Math.max(0, Math.ceil((confirmDeadline - Date.now()) / 1000));
    confirmLeft.value = left;
    if (left > 0) {
      // 每 3 秒敲一次服务端：通道活着就 pair.wait（丢了 granted 也能补发），
      // 通道没建起来就重连 —— 否则被控端点「允许」时本端没通道，只能干等 30 秒
      if (left % 3 === 0) void pendingHeartbeat();
      return;
    }
    stopConfirmWatch();
    // 主动作废服务端的 pending：否则被控端的确认弹窗会一直挂着，用户晚点再点允许也没人收
    cancelPendingPair();
    phase.value = 'setup';
    cleanup();
    ElMessage.error({
      message: `等待确认超时：被控端 ${secs} 秒内没有确认（可能没人在那台电脑前，或确认弹窗被忽略了），请重试`,
      duration: 8000,
    });
  }, 1000);
}
/** pending 心跳：通道通就 pair.wait，通道不通就凭 confirmId 重连（服务端会补发状态） */
function pendingHeartbeat(): void {
  if (phase.value !== 'pending' || !pendingConfirmId) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    send({ type: 'pair.wait' });
    return;
  }
  if (ws && ws.readyState === WebSocket.CONNECTING) return;
  pendingRecovering = true;
  openWs(`confirmId=${encodeURIComponent(pendingConfirmId)}`);
  window.setTimeout(() => { pendingRecovering = false; }, 3000);
}
function stopConfirmWatch(): void {
  if (confirmTimer) {
    clearInterval(confirmTimer);
    confirmTimer = 0;
  }
  confirmLeft.value = 0;
}

// ---- 扫码连接（原生 BarcodeDetector 优先、jsQR 兜底；载荷解析见 utils/rcScan.ts）----
// 被控端二维码 = http://ip:port/remote?code=授权码：系统相机扫 → 打开本页自动连接；
// 本页「扫码连接」按钮 → 摄像头取景反扫，双向都不用手敲地址和授权码。
const scanning = ref(false);
const scanError = ref('');
const scanHint = ref('正在开启相机…');
const scanFocusMark = reactive({ show: false, x: 50, y: 50 });
const scanVideoRef = ref<HTMLVideoElement>();
let scanStream: MediaStream | null = null;
let scanTimer = 0;
let scanRun = 0;
let scanFocusing = false;
let scanMarkTimer = 0;
let scanFocusPoint = { x: 0.5, y: 0.5 };

async function startScan(): Promise<void> {
  if (scanning.value) return;
  scanError.value = '';
  scanHint.value = '正在开启相机…';
  scanning.value = true;
  const run = ++scanRun;
  await nextTick();
  let acquired: MediaStream;
  try {
    acquired = await navigator.mediaDevices.getUserMedia({
      video: rearCameraConstraints(),
    });
  } catch (e) {
    if (run !== scanRun) return;
    scanError.value = `相机不可用：${(e as Error)?.message || e}。也可以用系统相机扫二维码（会直接打开本页并自动连接）。`;
    scanHint.value = '';
    return;
  }
  // 用户在授权弹窗期间取消：迟到的流必须立刻停掉，不能留在后台占用相机。
  if (run !== scanRun || !scanning.value) {
    for (const track of acquired.getTracks()) track.stop();
    return;
  }
  scanStream = acquired;
  await nextTick();
  const video = scanVideoRef.value;
  if (!video) {
    stopScan();
    return;
  }
  video.srcObject = scanStream;
  video.muted = true;
  let previewStarted = true;
  try { await video.play(); } catch { previewStarted = false; }
  // Initial focus is applied asynchronously so decoding starts immediately.
  if (run !== scanRun || !scanning.value || !scanStream) return;
  scanFocusPoint = { x: 0.5, y: 0.5 };
  scanHint.value = previewStarted ? '对准二维码 · 正在启用自动对焦…' : '相机预览未启动，轻点画面开启';
  const decoder = createQrFrameDecoder(video);
  let lastFocusAt = Date.now();
  let decoding = false;
  let initialFocusPending = true;
  scanTimer = window.setInterval(async () => {
    if (decoding || scanFocusing || !scanning.value || run !== scanRun || !scanStream) return;
    decoding = true;
    try {
      const text = await decoder.decode();
      if (!scanning.value || run !== scanRun) return;
      if (text) {
        onScanPayload(text);
        return;
      }
    } catch {
      // 预览切换或静帧抓取期间 canvas 偶发读不到帧，下一轮自动重试。
    } finally {
      decoding = false;
    }
    if (!initialFocusPending && Date.now() - lastFocusAt > 1800) {
      lastFocusAt = Date.now();
      void triggerSingleFocus(scanStream, scanFocusPoint);
    }
  }, 130);
  void enableContinuousFocus(scanStream, scanFocusPoint).then((focusMode) => {
    if (!scanning.value || run !== scanRun || scanFocusing) return;
    scanHint.value = !previewStarted
      ? '相机预览未启动，轻点画面开启'
      : (focusMode
          ? '对准二维码 · 轻点画面可重新对焦并识别'
          : '对准二维码 · 当前相机未开放对焦控制，请保持手机稳定');
  }).finally(() => {
    initialFocusPending = false;
  });
}

/** 轻点取景画面：重设对焦区域，并抓一张静帧直接解码。 */
async function focusScanAt(ev: MouseEvent): Promise<void> {
  const video = scanVideoRef.value;
  if (!video || !scanStream || !scanning.value || scanFocusing) return;
  const rect = video.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  scanFocusMark.x = Math.min(100, Math.max(0, ((ev.clientX - rect.left) / rect.width) * 100));
  scanFocusMark.y = Math.min(100, Math.max(0, ((ev.clientY - rect.top) / rect.height) * 100));
  scanFocusMark.show = true;
  if (scanMarkTimer) clearTimeout(scanMarkTimer);
  scanFocusing = true;
  scanHint.value = '正在对焦并识别…';
  const run = scanRun;
  try {
    if (video.paused) await video.play().catch(() => undefined);
    if (!scanning.value || run !== scanRun) return;
    const point = tapPointInVideo(ev, video);
    if (point) scanFocusPoint = point;
    const focused = await triggerSingleFocus(scanStream, point);
    if (!scanning.value || run !== scanRun) return;
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    if (!scanning.value || run !== scanRun) return;
    const shot = await captureQrFromVideo(video);
    if (!scanning.value || run !== scanRun) return;
    if (shot.text) {
      onScanPayload(shot.text);
      return;
    }
    scanHint.value = focused
      ? '已重新对焦，请让二维码完整落入取景框'
      : '当前相机不支持手动对焦，请保持手机稳定';
  } finally {
    if (run === scanRun) {
      scanFocusing = false;
      scanMarkTimer = window.setTimeout(() => { scanFocusMark.show = false; scanMarkTimer = 0; }, 650);
    }
  }
}

function onScanPayload(text: string): void {
  const t = parseRcScanPayload(text);
  stopScan();
  if (t.host) form.host = t.host;
  if (t.code) {
    form.code = t.code;
    void pair();
  } else {
    ElMessage.info('二维码里没有授权码：已填入地址，请再输入授权码');
  }
}

function stopScan(): void {
  scanRun++;
  scanning.value = false;
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = 0;
  }
  if (scanMarkTimer) {
    clearTimeout(scanMarkTimer);
    scanMarkTimer = 0;
  }
  scanFocusing = false;
  scanFocusMark.show = false;
  const video = scanVideoRef.value;
  if (video) {
    if (video.srcObject === scanStream) video.srcObject = null;
    try { video.pause(); } catch { /* 节点卸载时可能已不可暂停 */ }
  }
  if (scanStream) {
    for (const track of scanStream.getTracks()) track.stop();
    scanStream = null;
  }
}

// ---- 被连 · 本机（桌面子窗口一页两用：本机二维码/授权码，省得回设置页找）----
// 数据源与设置页局域网卡同口径：/network/ip（IP/端口）+ hostkey → /status（码/通道）。
// 两个接口都走 license 门禁，所以本页签只在桌面端本机有意义（手机上看到的是未启用提示）。
const hostTabLoading = ref(false);
const hostLoaded = ref(false);
const hostPluginEnabled = ref(false);
/** 云端中继被控端（账号 JWT 接入，无本机 hostKey/局域网二维码） */
const hostRelay = ref(false);
let hostRelayRetry = 0;
/** 轻量壳：本机能力服务与网页同源，不能再向远程后端取 hostkey/status */
const hostUsesLocalCapabilities = ref(false);
const hostCode = ref('');
const hostMode = ref('');
/** 防火墙入站放行状态：null=未检测（纯 Web 宿主 / 非 Windows），false=未开放 */
const hostPortRule = ref<boolean | null>(null);
const hostPortBusy = ref(false);
const hostIps = ref<LanIp[]>([]);
const hostPort = ref(3001);
const hostQrUrl = ref('');
const settingsStore = useSettingsStore();
/**
 * 对外 IP 下拉：绑的是**解析后的地址**，不是"未选"语义。
 *
 * ★ 2026-10-26 用户报障「这里优化下默认选中」：此前初值 `''`，而所有 option 都是真实地址，
 *   没有一项匹配 → 浏览器把 select 渲染成空白，看起来"一个都没选中"，可下面的控制端地址
 *   已经在用物理网卡了，两个控件自相矛盾。
 * 读写仍走设置页同一份 `settings.defaultLanIp`（三处同源）：设置页选过的网卡这里直接生效，
 *   这里换一块也写回去；地址失效（换网/关虚拟网卡）时 pickDefaultLanIp 自动回落物理网卡。
 */
const hostSelectedIp = computed({
  get: () => pickDefaultLanIp(hostIps.value, settingsStore.settings.defaultLanIp),
  set: (v: string) => { void settingsStore.update({ defaultLanIp: String(v || '') }); },
});
const hostPreferredIp = computed(() => hostSelectedIp.value);
watch(hostPreferredIp, () => void renderHostQr());
let hostHostKey = '';

// ---- 手机被控一键授权 / 本机接收文件（无 SIM 卡场景不依赖系统写设置权限） ----
const mobileBridgeRef = getRcMobileHostBridge();
const mobileFiles = mobileBridgeRef?.files || null;
const mobileHostSupported = isTouch && !!mobileBridgeRef;
const hostFiles = ref<FileEntry[]>([]);
const mobileHostReady = reactive({
  loggedIn: false,
  accessibility: false,
  keepAlive: false,
  batteryExempt: false,
  busy: false,
  checking: false,
  awaitingAccessibility: false,
});
const mobileHostBadge = computed(() => {
  if (!mobileHostSupported) return { text: '仅 Android App', tone: 'off' };
  if (!mobileHostReady.loggedIn) return { text: '待登录', tone: 'wait' };
  if (!mobileHostReady.accessibility) return { text: '待开无障碍', tone: 'wait' };
  if (!mobileHostReady.keepAlive) return { text: '待一键开启', tone: 'wait' };
  if (!mobileHostReady.batteryExempt) return { text: '待允许后台运行', tone: 'wait' };
  return { text: '已就绪', tone: 'ok' };
});

async function refreshMobileHostReadiness(): Promise<void> {
  if (!mobileHostSupported) return;
  mobileHostReady.checking = true;
  mobileHostReady.loggedIn = !!getToken();
  try {
    const driver = getPhoneUseDriver();
    if (driver?.isSupported?.()) {
      try {
        const st = await driver.status();
        mobileHostReady.accessibility = !!st.connected;
      } catch { /* 原生桥未就绪 */ }
    }
    const bridge = getRcMobileHostBridge();
    if (bridge?.keepAliveStatus) {
      try {
        const st = await bridge.keepAliveStatus();
        mobileHostReady.keepAlive = !!st.running;
        mobileHostReady.batteryExempt = !!st.batteryExempt;
      } catch { /* 插件未注册 */ }
    }
  } finally {
    mobileHostReady.checking = false;
  }
}

async function openAccessibilityForHost(): Promise<void> {
  mobileHostReady.awaitingAccessibility = true;
  const bridge = getRcMobileHostBridge();
  if (bridge?.ensureAccessibility) {
    try { await bridge.ensureAccessibility(); } catch { /* 无写权限时走手动 */ }
    await refreshMobileHostReadiness();
    if (mobileHostReady.accessibility) {
      mobileHostReady.awaitingAccessibility = false;
      return;
    }
  }
  try { await getPhoneUseDriver()?.openSettings?.(); } catch { /* ignore */ }
  ElMessage.info('请开启「言智手机操作」无障碍服务，返回本页后会自动继续');
}

async function startHostKeepAlive(): Promise<void> {
  const bridge = getRcMobileHostBridge();
  if (!bridge?.startKeepAlive) {
    ElMessage.info('当前环境不支持后台待命');
    return;
  }
  const r = await bridge.startKeepAlive().catch((e) => ({ ok: false, message: (e as Error)?.message || '后台待命启动失败' }));
  await refreshMobileHostReadiness();
  if (r.ok) ElMessage.success('后台待命已开启');
  else ElMessage.warning(r.message || '后台待命启动失败');
}

async function enableHostOneClick(): Promise<void> {
  if (mobileHostReady.busy || !mobileHostSupported) return;
  if (authStore.authRequired && !getToken()) {
    ElMessage.info('手机控手机需要先登录同一账号（无需 SIM 卡，Wi-Fi 可用）');
    openRcLogin('host');
    return;
  }
  mobileHostReady.busy = true;
  try {
    await refreshMobileHostReadiness();
    if (!mobileHostReady.accessibility) {
      await openAccessibilityForHost();
      if (!mobileHostReady.accessibility) return;
    }
    mobileHostReady.awaitingAccessibility = false;
    const bridge = getRcMobileHostBridge();
    if (bridge?.startKeepAlive) await bridge.startKeepAlive().catch(() => undefined);
    try {
      localStorage.setItem('rc_auto_approve', '1');
      autoApproveInput.value = true;
    } catch { /* 本地存储不可用 */ }
    hostRelayRetry = 0;
    hostLoaded.value = false;
    await loadHostInfo();
    await refreshMobileHostReadiness();
    if (!mobileHostReady.batteryExempt) {
      ElMessage.warning('后台待命已开，但电池优化/后台数据未放行：息屏时 Wi-Fi 与移动数据都可能断连，请点「允许后台运行 / 后台数据」');
    } else if (hostCode.value) ElMessage.success(`本机被控已就绪，协助码 ${hostCode.value}`);
    else ElMessage.success('本机被控已开启，正在连接账号中继…');
  } finally {
    mobileHostReady.busy = false;
  }
}

function onHostVisibilityChange(): void {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return;
  void (async () => {
    if (!mobileHostSupported) return;
    await refreshMobileHostReadiness();
    if (mobileHostReady.awaitingAccessibility && mobileHostReady.accessibility) {
      mobileHostReady.awaitingAccessibility = false;
      await enableHostOneClick();
    }
  })();
}

async function refreshHostFiles(): Promise<void> {
  if (!mobileFiles) return;
  try {
    hostFiles.value = await mobileFiles.list();
  } catch {
    hostFiles.value = [];
  }
}

function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)) as unknown as number[]);
  }
  return btoa(bin);
}

function triggerAnchorDownload(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function saveBytesToDevice(name: string, bytes: Uint8Array, mime = 'application/octet-stream'): Promise<boolean> {
  const bridge = getRcMobileHostBridge();
  if (bridge?.saveFile) {
    const r = await bridge.saveFile(name, bytesToBase64(bytes));
    if (r.ok) {
      ElMessage.success(`已保存到 ${r.path || '文档/言智远控'}`);
      return true;
    }
    ElMessage.warning(r.message || '保存文件失败');
    return false;
  }
  triggerAnchorDownload(name, new Blob([bytes as unknown as BlobPart], { type: mime }));
  return true;
}

async function saveHostFile(name: string): Promise<void> {
  if (!mobileFiles) return;
  try {
    const r = await mobileFiles.read(name);
    if (!r.ok || !r.data) {
      ElMessage.warning(r.message || '读取文件失败');
      return;
    }
    const bridge = getRcMobileHostBridge();
    if (bridge?.saveFile) {
      const s = await bridge.saveFile(name, r.data);
      if (s.ok) ElMessage.success(`已保存到 ${s.path || '文档/言智远控'}`);
      else ElMessage.warning(s.message || '保存文件失败');
      return;
    }
    triggerAnchorDownload(name, new Blob([base64ToBytes(r.data) as unknown as BlobPart]));
  } catch (e) {
    ElMessage.error((e as Error)?.message || '保存文件失败');
  }
}

function openDevicesTab(): void {
  setupTab.value = 'devices';
  void refreshCloudDevices();
}
function openRcLogin(tab: 'devices' | 'host' = 'devices'): void {
  void router.push({
    path: '/login',
    query: { redirect: tab === 'host' ? '/remote?tab=host' : '/remote' },
  });
}
function openControlTab(): void {
  setupTab.value = 'control';
  void loadCloudDevices();
}
function openHostTab(): void {
  setupTab.value = 'host';
  hostRelayRetry = 0;
  void loadHostInfo();
  void refreshMobileHostReadiness();
  void refreshHostFiles();
}

// ---- 安卓镜像（真内嵌）：设备列表来自 android-mirror 插件，画面上屏见 AndroidMirrorStage ----
function openAndroidTab(): void {
  setupTab.value = 'android';
  void loadAndroidDevices();
}

async function loadAndroidDevices(): Promise<void> {
  androidLoading.value = true;
  androidError.value = '';
  try {
    const r = await api.get<any>('/plugin/android-mirror/status');
    if ('error' in r) {
      androidDevices.value = [];
      const msg = String(r.error || '');
      androidError.value = /缺少这个功能|404|未启用|未安装/u.test(msg)
        ? '当前版本未启用「安卓镜像」（需在桌面版或专业版用 USB / 无线调试连接安卓手机）。'
        : `安卓镜像不可用：${msg || '未知错误'}`;
      return;
    }
    const list = (r as { data?: { devices?: Array<{ serial: string; model?: string; state: string }> } })?.data?.devices;
    androidDevices.value = Array.isArray(list) ? list.filter((d) => d && d.serial) : [];
    if (!androidPick.value && androidDevices.value.length) androidPick.value = androidDevices.value[0].serial;
  } catch (e) {
    androidDevices.value = [];
    androidError.value = `安卓镜像不可用：${e instanceof Error ? e.message : '未知错误'}`;
  } finally {
    androidLoading.value = false;
  }
}

function connectAndroid(): void {
  const serial = androidPick.value;
  if (!serial) return;
  const dev = androidDevices.value.find((d) => d.serial === serial);
  linkKind.value = 'android';
  androidSerial.value = serial;
  androidName.value = dev?.model || serial;
  hasFrame.value = false;
  phase.value = 'live';
}

function androidKey(code: number): void {
  androidStageRef.value?.key(code);
}

/** 手机被控端导航/音量键（手机控手机 / 云端中继）：走 mobileKey 输入，由被控端无障碍层执行 */
function sendMobileKey(key: 'back' | 'home' | 'recents' | 'volume_up' | 'volume_down'): void {
  input({ action: 'mobileKey', key });
}

function onAndroidMeta(meta: { deviceName: string; width: number; height: number }): void {
  if (meta.deviceName) androidName.value = meta.deviceName;
  hasFrame.value = true;
}

async function loadHostInfo(): Promise<void> {
  if (!hostLoaded.value) hostTabLoading.value = true;
  try {
    // 设置可能还没从本地读回来（远控页常在新窗口里先于设置加载）：先补一次，
    // 否则下面排序/默认 IP 读到的都是默认值，用户选过的网卡会被当成没选。
    if (!settingsStore.loaded) await settingsStore.load();
    const local = await rcPortBridge()?.localCapabilityInfo?.().catch(() => null);
    if (local?.ok) {
      hostUsesLocalCapabilities.value = true;
      hostPluginEnabled.value = true;
      hostRelay.value = false;
      hostHostKey = String(local.hostKey || '');
      hostCode.value = String(local.code || '');
      hostMode.value = String(local.mode || '');
      if (Number(local.port) > 0) hostPort.value = Number(local.port);
      const addresses = Array.isArray(local.addresses)
        ? local.addresses
          .filter((x) => x && /^(\d{1,3}\.){3}\d{1,3}$/.test(String(x.address || '')))
          .map((x) => ({ name: String(x.name || ''), address: String(x.address), family: 'IPv4' }))
        : [];
      hostIps.value = sortLanIps(addresses, settingsStore.settings.defaultLanIp);
    } else {
      hostUsesLocalCapabilities.value = false;
      const [net, key] = await Promise.allSettled([
        api.get<any>('/network/ip'),
        api.get<any>('/plugin/remote-control/hostkey'),
      ]);
      if (net.status === 'fulfilled') {
        const { ips, port } = parseNetworkIpResponse(net.value);
        if (port) hostPort.value = port;
        // 排序 = 默认 IP 贯通：用户选过的置顶，其后物理网卡，最后虚拟网卡（与设置页同口径）
        hostIps.value = sortLanIps(ips, settingsStore.settings.defaultLanIp);
      }
      const hostKeyStr = key.status === 'fulfilled' && (key.value as any)?.data?.key
        ? String((key.value as any).data.key)
        : '';
      hostHostKey = hostKeyStr;
      if (hostKeyStr) {
        hostRelay.value = false;
        const r = await fetch(`${API_BASE}/plugin/remote-control/status`, {
          headers: { ...buildRequestHeaders(), 'x-rc-host-key': hostHostKey },
        });
        const body = await r.json();
        if (!body?.error) {
          hostPluginEnabled.value = true;
          hostCode.value = String(body?.data?.code?.current || '');
          hostMode.value = String(body?.data?.mode || '');
        }
      } else if (getToken()) {
        // 云端中继：没有本机 hostKey，用登录 JWT + 设备身份取自己的协助码与状态
        const ident = rcDeviceIdentity();
        const r = await fetch(`${API_BASE}/plugin/remote-control/status?deviceId=${encodeURIComponent(ident.deviceId)}`, {
          headers: buildRequestHeaders(),
        });
        const body = await r.json();
        if (!body?.error) {
          hostPluginEnabled.value = true;
          hostRelay.value = !!body?.data?.relay;
          hostCode.value = String(body?.data?.code?.current || '');
          hostMode.value = String(body?.data?.mode || '');
        }
      }
    }
  } catch { /* 任一失败按未启用渲染 */ } finally {
    hostTabLoading.value = false;
    hostLoaded.value = true;
  }
  await renderHostQr();
  void refreshPortState();
  // 云端中继：被控端 WS 可能刚连上还没拿到协助码 → 短轮询几次自愈（最多 5 次）
  if (hostRelay.value && !hostCode.value && hostRelayRetry < 5) {
    hostRelayRetry += 1;
    window.setTimeout(() => { if (setupTab.value === 'host') void loadHostInfo(); }, 1500);
  }
}

/**
 * 局域网入站端口：Windows 防火墙默认拦入站，其它设备连不进来时表现为
 * 「地址能拼出来但控制端一直等待/连不上」。桌面端可检测 + 一键授权开放。
 */
type RcPortBridge = {
  localCapabilityInfo?: () => Promise<{
    ok?: boolean;
    baseUrl?: string;
    port?: number;
    hostKey?: string;
    code?: string;
    mode?: string;
    addresses?: Array<{ name: string; address: string; family?: string }>;
  }>;
  localCapabilityRotateCode?: () => Promise<{ ok?: boolean; code?: string; error?: string }>;
  rcPortStatus?: () => Promise<{ ok?: boolean; port?: number; listening?: boolean; ruleExists?: boolean }>;
  rcPortOpen?: () => Promise<{ ok?: boolean; already?: boolean; error?: string }>;
};
const rcPortBridge = (): RcPortBridge | null => (window as unknown as { electronAPI?: RcPortBridge }).electronAPI || null;

async function refreshPortState(): Promise<void> {
  const bridge = rcPortBridge();
  if (!bridge?.rcPortStatus) {
    hostPortRule.value = null; // 纯 Web 宿主：没有本机防火墙可管
    return;
  }
  try {
    const r = await bridge.rcPortStatus();
    hostPortRule.value = r?.ok ? !!r.ruleExists : null;
  } catch {
    hostPortRule.value = null;
  }
}

async function openLanPort(): Promise<void> {
  const bridge = rcPortBridge();
  if (!bridge?.rcPortOpen) {
    ElMessage.info(`请在系统防火墙里手动放行本机 TCP ${hostPort.value}`);
    return;
  }
  hostPortBusy.value = true;
  try {
    const r = await bridge.rcPortOpen();
    if (r?.ok) {
      ElMessage.success(r.already ? '防火墙已放行该端口' : '已开放端口（若弹出系统授权窗口请在弹窗里点「是」）');
    } else {
      ElMessage.error(r?.error || '开放端口失败');
    }
  } catch (e) {
    ElMessage.error((e as Error)?.message || '开放端口失败');
  } finally {
    hostPortBusy.value = false;
    await refreshPortState();
  }
}

async function renderHostQr(): Promise<void> {  const ip = hostPreferredIp.value;
  if (hostRelay.value || !ip || !hostCode.value) { hostQrUrl.value = ''; return; }
  try {
    hostQrUrl.value = await QRCode.toDataURL(`http://${ip}:${hostPort.value}/remote?code=${encodeURIComponent(hostCode.value)}`, { width: 220, margin: 1 });
  } catch { hostQrUrl.value = ''; }
}

async function rotateHostCode(): Promise<void> {
  try {
    if (hostUsesLocalCapabilities.value) {
      const local = await rcPortBridge()?.localCapabilityRotateCode?.();
      if (!local?.ok) {
        ElMessage.error(local?.error || '换码失败');
        return;
      }
      hostCode.value = String(local.code || '');
      ElMessage.success('已生成新授权码（旧码立即失效）');
      await renderHostQr();
      return;
    }
    const ident = hostRelay.value ? rcDeviceIdentity() : null;
    const r = await api.post<any>(`/plugin/remote-control/code/rotate${ident ? `?deviceId=${encodeURIComponent(ident.deviceId)}` : ''}`);
    if ('error' in r) { ElMessage.error(r.error || '换码失败'); return; }
    hostCode.value = String(r?.data?.current || '');
    ElMessage.success('已生成新授权码（旧码立即失效）');
    await renderHostQr();
  } catch (e) {
    ElMessage.error((e as Error)?.message || '换码失败');
  }
}

function copyHostInvite(): void {
  const ip = hostPreferredIp.value;
  if (!ip || !hostCode.value) return;
  const text = `言智远程控制：浏览器打开 http://${ip}:${hostPort.value}/remote?code=${hostCode.value} 即可连接（首次需在本机点允许）`;
  navigator.clipboard.writeText(text).then(() => ElMessage.success('已复制邀请信息'));
}
function copyHostAssist(): void {
  if (!hostCode.value) return;
  navigator.clipboard.writeText(hostCode.value).then(() => ElMessage.success('已复制授权码'));
}

// 关闭按钮：桌面子窗口 window.close() 直接生效；浏览器里脚本打开的标签可关，
// 直接导航进来的关不掉就退回上一页（主窗口内嵌打开时即回到应用）。
function closeRemotePage(): void {
  window.close();
  window.setTimeout(() => {
    if (history.length > 1) history.back();
  }, 80);
}

function resetToSetup(): void {
  cleanup();
  endedReason.value = '';
  phase.value = 'setup';
  setupTab.value = isTouch || getToken() ? 'devices' : 'control';
  void loadCloudDevices();
}

// ---- WS ----
function openWs(qs: string): void {
  cleanupSocket();
  wsOpened = false;
  let sock: WebSocket;
  try {
    sock = new WebSocket(wsOf(base, `/session/ws?${qs}`));
  } catch {
    phase.value = 'setup';
    ElMessage.error({ message: `连接失败：远控地址格式不对（${base}），检查被控端地址`, duration: 6000 });
    return;
  }
  sock.binaryType = 'arraybuffer';
  ws = sock;
  // 连不上不能永远挂在 CONNECTING：超时主动关掉，onclose 会走重连/报错分支
  if (wsConnectTimer) window.clearTimeout(wsConnectTimer);
  wsConnectTimer = window.setTimeout(() => {
    wsConnectTimer = null;
    if (wsOpened) return;
    try { sock.close(); } catch { /* ignore */ }
  }, WS_CONNECT_TIMEOUT_MS);
  sock.onopen = () => {
    if (wsConnectTimer) {
      window.clearTimeout(wsConnectTimer);
      wsConnectTimer = null;
    }
    wsOpened = true;
    if (phase.value === 'setup' && sessionToken) phase.value = 'live';
    pingTimer = window.setInterval(() => send({ type: 'ping', t: Date.now() }), 10_000);
  };
  sock.onmessage = (ev) => {
    if (typeof ev.data !== 'string') {
      onJpegFrame(ev.data as ArrayBuffer);
      return;
    }
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    void onWsMessage(msg);
  };
  sock.onclose = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (wsConnectTimer) {
      window.clearTimeout(wsConnectTimer);
      wsConnectTimer = null;
    }
    const wasOpen = wsOpened;
    wsOpened = false;
    // 等待确认期间的重连尝试：失败不报错、不退出 pending（下一拍还会再试，
    // 首连就失败时也不该直接打断用户已经排队的配对请求）
    if (pendingRecovering && phase.value === 'pending') {
      ws = null;
      return;
    }
    if (phase.value === 'ended' || phase.value === 'setup') return;
    stopConfirmWatch();
    phase.value = 'setup';
    cleanup();
    const hostTip = hostKind.value === 'android'
      ? '；若为手机被控端，请让对方在「本机被控」点「一键开启」并允许后台运行、开启无障碍'
      : '';
    ElMessage.error({
      message: (wasOpen
        ? '连接已断开：与被控端的实时通道中断（网络波动，或被控端关闭了远控）'
        : `连接不上被控端（${base}）：配对已受理，但实时通道没建起来（端口/防火墙，或被控端刚关掉远控）`) + hostTip,
      duration: 8000,
    });
  };
  sock.onerror = () => { /* onclose 统一收尾 */ };
}

async function onWsMessage(msg: Record<string, unknown>): Promise<void> {
  const type = String(msg.type || '');
  switch (type) {
    case 'pair.pending':
      // 心跳会反复收到同一状态：已在等待就不要重置倒计时（否则永远等不到超时）
      if (msg.confirmId) pendingConfirmId = String(msg.confirmId);
      if (phase.value !== 'pending') {
        phase.value = 'pending';
        startConfirmWatch();
      }
      break;
    case 'session.granted': {
      stopConfirmWatch();
      phase.value = 'live';
      sessionId = String(msg.sessionId || '');
      if (!sessionToken) sessionToken = String(msg.token || '');
      if (msg.deviceToken) saveIdentity(base, String(msg.deviceToken));
      hostKind.value = msg.hostKind === 'android' ? 'android' : 'desktop';
      if (Array.isArray(msg.iceServers)) iceServers.value = msg.iceServers as RcIceServer[];
      const m = String(msg.mode || '') as 'webrtc' | 'jpeg';
      setMode(m);
      if (msg.screen) setScreen(msg.screen as ScreenRect, String(msg.screenSource || ''));
      autoFitZoom();
      applyInputState(msg.input);
      if (m === 'webrtc') startWebRtc();
      // 几何没到手：自己退避要，别让用户面对「画面正常但点哪都没反应」
      if (screen.value.w <= 0) requestScreenSoon();
      askDisplaysIfEmpty();
      break;
    }
    case 'session.resume':
      phase.value = 'live';
      if (msg.hostKind) hostKind.value = msg.hostKind === 'android' ? 'android' : 'desktop';
      if (Array.isArray(msg.iceServers)) iceServers.value = msg.iceServers as RcIceServer[];
      {
        const m = String(msg.mode || '') as 'webrtc' | 'jpeg';
        setMode(m);
        // 断线重连后权限跟着服务端恢复，不由客户端自己假设
        applyInputState(msg.input);
        // 服务端会带上次已知几何；没有就自己退避要
        if (msg.screen) setScreen(msg.screen as ScreenRect, String(msg.screenSource || ''));
        autoFitZoom();
        // 白名单直连/断线重连走 resume：WebRTC 也要补发 offer，否则画面永远起不来
        if (m === 'webrtc' && !videoRef.value?.srcObject) startWebRtc();
        if (screen.value.w <= 0) requestScreenSoon();
        askDisplaysIfEmpty();
      }
      break;
    case 'session.mode': {
      const m = String(msg.mode || '') as 'webrtc' | 'jpeg';
      setMode(m);
      // 兼容模式会话被升级成 WebRTC（白名单直连场景）：需要重新发起 offer
      if (m === 'webrtc' && !videoRef.value?.srcObject) startWebRtc();
      if (msg.screen) setScreen(msg.screen as ScreenRect, String(msg.screenSource || ''));
      askDisplaysIfEmpty();
      break;
    }
    case 'webrtc.retry':
      // 服务端明确回报「升不上去」的原因，别让用户对着「兼容模式」猜
      if (msg.ok) ElMessage.success('已切回 WebRTC，正在重新协商画面');
      else ElMessage.warning(String(msg.reason || '重试 WebRTC 失败'));
      break;
    case 'screen.info':
      setScreen(msg.screen as ScreenRect, String(msg.screenSource || ''));
      break;
    case 'displays.info': {
      // 被控端显示器清单（WebRTC=Electron 枚举；JPEG=代理枚举+整个桌面项）
      const list = Array.isArray(msg.list) ? (msg.list as RcDisplayInfo[]) : [];
      displays.value = list.filter((d) => d && d.id);
      // 同一类缺陷（同「连接 IP 下拉」）：current 缺省时 select 的值是 ''，匹配不到任何 option
      // → 渲染成空白，看着像"没有显示器可用"。回落到主显示器 / 第一项。
      const cur = String(msg.current || displays.value.find((d) => d.primary)?.id || displays.value[0]?.id || '');
      if (cur) currentDisplay.value = cur;
      // 一条都没拿到：多半是这次推送丢了或被控端渲染层还没好，再主动要一次（有上限，不刷屏）
      if (!displays.value.length && displaysRequested < 2) window.setTimeout(requestDisplays, 1500);
      break;
    }
    case 'rtc.answer':
      if (pc) {
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: String(msg.sdp || '') });
        } catch (e) {
          console.warn('[rc] setRemoteDescription 失败', e);
        }
      }
      break;
    case 'rtc.failed':
      // 被控端采集/协商失败：立即转兼容模式，别让用户对着黑屏等
      ElMessage.warning(`WebRTC 不可用，已切到兼容模式：${String(msg.reason || '采集失败')}`);
      send({ type: 'use.jpeg' });
      break;
    case 'rtc.restart': {
      // 切屏重协商：被控端已按新显示器重新采集，本端重建 PC 走全新 offer/answer
      if (mode.value === 'webrtc') {
        startWebRtc();
        // 12s 内没画面自动落兼容模式（与 setMode 同口径）
        if (webrtcWatchdog) clearTimeout(webrtcWatchdog);
        webrtcWatchdog = window.setTimeout(() => {
          if (mode.value === 'webrtc' && !videoRef.value?.srcObject) {
            ElMessage.warning('切屏重协商未出画面，已切到兼容模式');
            send({ type: 'use.jpeg' });
          }
        }, 12_000);
      }
      break;
    }
    case 'rtc.ice':
      if (pc && msg.candidate) {
        try {
          await pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
        } catch { /* LAN 直连下个别 candidate 失败可忽略 */ }
      }
      break;
    case 'clipboard.done':
      clipBusy.value = false;
      if (msg.ok) {
        ElMessage.success('已发送到被控端剪贴板');
        clipPanelOpen.value = false;
      } else {
        ElMessage.warning(String(msg.error || '剪贴板操作失败'));
      }
      break;
    case 'clipboard.text':
      clipBusy.value = false;
      clipText.value = String(msg.text ?? '');
      try {
        await navigator.clipboard.writeText(clipText.value);
        ElMessage.success('已取到被控端剪贴板并写入本机');
      } catch {
        ElMessage.info('已取到被控端剪贴板（非安全上下文无法自动写入，请在文本框复制）');
      }
      break;
    case 'session.input': {
      applyInputState(msg);
      if (inputAllowed.value) ElMessage.success('已切换为可操控');
      else ElMessage.info(inputGranted.value ? '已切换为仅观看' : '被控端未授予操作权限');
      break;
    }
    case 'input.requested':
      ElMessage.info('已通知被控端，等待本人在场确认');
      break;
    case 'input.rejected':
      lastInputError.value = String(msg.reason || '输入被拒绝');
      ElMessage.warning(lastInputError.value);
      break;
    case 'stream.consent-pending': {
      const message = String(msg.message || '请在被控手机上确认投屏授权');
      waitSub.value = message;
      ElMessage.info(message);
      break;
    }
    case 'stream.error':
      waitSub.value = String(msg.reason || '被控端屏幕采集中断');
      ElMessage.warning(waitSub.value);
      break;
    case 'session.ended':
      stopConfirmWatch();
      endedReason.value = String(msg.reason || '会话已结束');
      cleanup();
      phase.value = 'ended';
      break;
    default:
      break;
  }
}

/** 几何来源：capture=实际采集端（权威），agent=代理兜底，''=未知 */
const screenSource = ref<'capture' | 'agent' | ''>('');
let screenReqTimer: number | null = null;
let screenReqAttempts = 0;

/**
 * 应用远端屏幕几何。
 *
 * agent 来源只做兜底：已经有 capture（实际采集端）时不能被服务端的兜底值覆盖，
 * 否则切了副屏也会被「主屏几何」拉回去，点击坐标全偏。
 */
function setScreen(s: ScreenRect, source?: string): void {
  const src = source === 'capture' || source === 'agent' ? source : '';
  if (!s || !(Number(s.w) > 0) || !(Number(s.h) > 0)) return;
  if (src === 'agent' && screenSource.value === 'capture') return;
  if (src) screenSource.value = src;
  screen.value = s;
  syncNativeFromScreen();
  syncViewport();
  if (mouseVisible.value) {
    initMousePos();
    syncVmouseToPointer();
  }
  // 拿到权威几何才停自愈轮询；代理兜底值不算数（可能是主屏，切副屏后就错了）
  if (screenSource.value === 'capture') {
    screenReqAttempts = 0;
    if (screenReqTimer) {
      clearTimeout(screenReqTimer);
      screenReqTimer = null;
    }
  }
}

/**
 * 几何自愈：进会话后仍未拿到 screen 就退避重问（1s/2s/4s…，最多 5 次）。
 *
 * 画面几何原本靠被控端在 answer 之后单发一次 rtc.screen，丢一次就是整场
 * 「画面正常但点哪都没反应」；控制端必须能自己把这条信息要回来。
 */
function requestScreenSoon(): void {
  if (screenReqTimer) {
    clearTimeout(screenReqTimer);
    screenReqTimer = null;
  }
  if (phase.value !== 'live' || linkKind.value !== 'desktop') return;
  if ((screen.value.w > 0 && screenSource.value === 'capture') || screenReqAttempts >= 5) return;
  const delay = Math.min(4000, 1000 * 2 ** screenReqAttempts);
  screenReqAttempts += 1;
  screenReqTimer = window.setTimeout(() => {
    screenReqTimer = null;
    if (phase.value !== 'live') return;
    if (screen.value.w > 0 && screenSource.value === 'capture') return;
    send({ type: 'screen.request' });
    requestScreenSoon();
  }, delay);
}

function setMode(m: 'webrtc' | 'jpeg'): void {
  mode.value = m;
  waitSub.value = '';
  if (m === 'jpeg') {
    teardownWebRtc();
    hasFrame.value = false; // 兼容模式首帧还没到，先显示等待层
  } else {
    // WebRTC 起不来（无 host 渲染层 / 全被拦）时 12s 无画面自动降级 JPEG
    if (webrtcWatchdog) clearTimeout(webrtcWatchdog);
    webrtcWatchdog = window.setTimeout(() => {
      if (mode.value === 'webrtc' && !videoRef.value?.srcObject) {
        ElMessage.warning('WebRTC 未能出画面（局域网直连未打通），已切到兼容模式');
        send({ type: 'use.jpeg' });
      }
    }, 12_000);
  }
}

// ---- WebRTC（主通道）----
function startWebRtc(): void {
  teardownWebRtc();
  // LAN：host candidate 直连无需任何服务器；跨公网：经 STUN 打洞 / TURN 中继（服务端下发）
  const conn = new RTCPeerConnection(iceServers.value.length ? { iceServers: iceServers.value } : {});
  pc = conn;
  conn.ontrack = (e) => {
    // ★ 音频事件会带 e.streams[0]（纯音频流）后到，直接赋值会把视频流覆盖成
    //   「只有音频的流」→ video 播着一条没有画面的流，永远黑屏（2026-10-28 实锤：
    //   手机 CDP 探测 trackStates = "audio:live:unmuted"、videoTrackCount=0）。
    //   音频当前默认不发送（被控端 enabled=false），这里只接管视频轨。
    if (e.track.kind !== 'video') return;
    const incoming = e.streams[0];
    remoteStream = incoming && incoming.getVideoTracks().length ? incoming : new MediaStream([e.track]);
    hasFrame.value = true;
    if (videoRef.value) {
      videoRef.value.srcObject = remoteStream;
      // ★ 自动播放被 WebView 策略拒绝时（无手势的远程加载页最常见），这里必须留痕
      //   —— 吞掉的话表现就是「流在收、画面纯黑」，与网络故障无法区分。
      videoRef.value.play().then(() => {
        isPlaying.value = true;
      }).catch((err) => {
        isPlaying.value = false;
        console.warn('[rc] video.play() 被拒绝:', err?.name || err);
        // 周期重试（部分 WebView 首帧渲染后才放行自动播放）+ 首次手势再试
        const retry = window.setInterval(() => {
          videoRef.value?.play().then(() => {
            isPlaying.value = true;
            window.clearInterval(retry);
          }).catch(() => undefined);
        }, 1500);
        retryTimers.push(retry);
        const retry2 = () => {
          videoRef.value?.play().then(() => {
            isPlaying.value = true;
          }).catch(() => undefined);
        };
        document.addEventListener('pointerdown', retry2, { once: true });
      });
    }
    // 接收侧统计周期回传：发送端日志证明「在编码在发送」时，这里证明「对端在收」
    if (recvStatsTimer) clearInterval(recvStatsTimer);
    recvStatsTimer = window.setInterval(async () => {
      try {
        const stats = await conn.getStats();
        let recv: Record<string, unknown> | null = null;
        stats.forEach((r: Record<string, unknown>) => {
          if (r.type === 'inbound-rtp' && r.kind === 'video') {
            recv = {
              framesDecoded: r.framesDecoded,
              framesDropped: r.framesDropped,
              bytesReceived: r.bytesReceived,
              packetsLost: r.packetsLost,
              jitter: r.jitter,
              frameW: r.frameWidth,
              frameH: r.frameHeight,
            };
          }
        });
        console.log('[rc-recv]', JSON.stringify(recv || { none: true }));
        send({ type: 'rtc.recv-stats', stats: recv || { none: true } });
      } catch { /* ignore */ }
    }, 5000);
    // ★ 连接初期主动要 keyframe：桌面静止时 libvpx 只在内容变化时编码，第一帧
    //   keyframe 迟迟不来 → 手机黑屏干等几分钟（2026-10-28 20:20 实测 90s 只出 2 帧）。
    //   连上后 12s 内每 2s 要一次，出画面速度从「分钟级」压到「2 秒级」。
    const kfRecv = e.receiver as RTCRtpReceiver & { generateKeyFrame?: () => Promise<void> };
    if (typeof kfRecv?.generateKeyFrame === 'function') {
      let kfCount = 0;
      const kfTimer = window.setInterval(() => {
        kfCount += 1;
        if (kfCount > 6 || !pc) {
          window.clearInterval(kfTimer);
          return;
        }
        try { void kfRecv.generateKeyFrame?.().catch(() => undefined); } catch { /* ignore */ }
      }, 2000);
      retryTimers.push(kfTimer);
    }
    // 局域网直连：把抖动缓冲/播放延迟压到最低（默认缓冲是给公网丢包留余量，LAN 上纯增延迟）
    try {
      const recv = e.receiver as RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number };
      recv.playoutDelayHint = 0;
      recv.jitterBufferTarget = 0;
    } catch { /* 老内核不支持则用默认 */ }
    if (webrtcWatchdog) {
      clearTimeout(webrtcWatchdog);
      webrtcWatchdog = null;
    }
  };
  conn.onicecandidate = (e) => {
    if (e.candidate) send({ type: 'rtc.ice', candidate: e.candidate.toJSON() });
  };
  conn.addTransceiver('video', { direction: 'recvonly' });
  conn.addTransceiver('audio', { direction: 'recvonly' });
  void conn.createOffer().then(async (offer) => {
    await conn.setLocalDescription(offer);
    send({ type: 'rtc.offer', sdp: conn.localDescription?.sdp || offer.sdp || '' });
  });
}

function teardownWebRtc(): void {
  if (webrtcWatchdog) {
    clearTimeout(webrtcWatchdog);
    webrtcWatchdog = null;
  }
  if (recvStatsTimer) {
    clearInterval(recvStatsTimer);
    recvStatsTimer = null;
  }
  for (const t of retryTimers.splice(0)) {
    clearInterval(t);
  }
  try {
    pc?.close();
  } catch { /* ignore */ }
  pc = null;
  remoteStream = null;
  isPlaying.value = false;
}

// ---- JPEG 回退通道 ----
function onJpegFrame(data: ArrayBuffer): void {
  if (mode.value !== 'jpeg' || !canvasRef.value) return;
  void createImageBitmap(new Blob([data], { type: 'image/jpeg' })).then((bmp) => {
    if (jpegBitmap) jpegBitmap.close();
    jpegBitmap = bmp;
    const c = canvasRef.value;
    if (!c) return;
    if (c.width !== bmp.width || c.height !== bmp.height) {
      c.width = bmp.width;
      c.height = bmp.height;
    }
    const ctx = c.getContext('2d');
    ctx?.drawImage(bmp, 0, 0);
    hasFrame.value = true;
    if (native.w !== bmp.width || native.h !== bmp.height) {
      native.w = bmp.width;
      native.h = bmp.height;
    }
  }).catch(() => undefined);
}

const QUALITY_PRESETS: Record<string, { fps: number; scale: number; quality: number }> = {
  // 局域网带宽足够：档位整体抬高帧率（原 8/10/12fps 是「省带宽」思路，体感就是卡+不同步）
  smooth: { fps: 12, scale: 0.6, quality: 55 },
  balance: { fps: 15, scale: 0.8, quality: 62 },
  sharp: { fps: 20, scale: 1, quality: 72 },
};
function applyQuality(): void {
  const p = QUALITY_PRESETS[qualityPreset.value];
  if (p) send({ type: 'set.quality', ...p });
}
watch(qualityPreset, applyQuality);

// ================= 输入：手势（单指直接触控 + 仿真鼠标并行）=================
// 状态机在 utils/remote-gesture.ts（纯逻辑可单测）。直接触控走 direct 模式；
// 仿真鼠标拖动 = pointer 模式（movePointerBy 换算注入坐标），两套互不干扰。
const gesture = new RemoteGestureRecognizer({ mode: 'direct', longPressMs: 450 });
const padGesture = new RemoteGestureRecognizer({ mode: 'pointer', longPressMs: 450 });
/** 画面能否平移（放大或铺满）：决定双指拖动与指针边缘推挤是否触发平移 */
const canPanViewport = computed(
  () => zoomMode.value === 'fill' || (zoomMode.value === 'free' && zoom.value > 1.01),
);
let longPressTimer: number | null = null;
let padLongPressTimer: number | null = null;
let lastMoveSent = 0;
let lastDragSent = 0;
let fxTimer: number | null = null;

// 每次进入会话：触屏默认显示仿真鼠标，桌面端不显示；画面直接触控始终可用
watch(phase, (p) => {
  if (p !== 'live') return;
  mouseVisible.value = isTouch && hostKind.value !== 'android';
  gesture.reset();
  padGesture.reset();
  // ★ 每次进入会话重置视图：上一轮的放大/平移状态若残留，新会话会一直停在「只剩中间一小块」，
  //   用户体感就是「远控坏了」，而重连（session.resume）不会走 cleanup。
  zoomTouchedByUser = false;
  zoomMode.value = 'fill';
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
  if (mouseVisible.value) {
    initMousePos();
    syncVmouseToPointer();
  }
  // ★ 移动端进会话即沉浸（UU 口径）：App 壳里直接藏系统状态栏/导航栏，
  //   不再要求用户先点「全屏」——此前的表现就是「顶部状态栏一直挂着」。
  //   桌面/浏览器宿主 setNativeImmersive 静默跳过，无副作用。
  if (isTouch) {
    setNativeImmersive(true);
  }
});
watch(hostKind, (kind) => {
  if (kind !== 'android') return;
  mouseVisible.value = false;
  stopStick();
  clearTwoTapFlush();
});

const toScreen = (clientX: number, clientY: number): { x: number; y: number } | null => {
  if (screen.value.w <= 0 || screen.value.h <= 0) return null; // 屏幕几何未知时禁输入
  const r = displayedRect.value;
  if (!r.w || !r.h) return null;
  const nx = Math.max(0, Math.min(1, (clientX - r.x) / r.w));
  const ny = Math.max(0, Math.min(1, (clientY - r.y) / r.h));
  return {
    x: Math.round(screen.value.x + nx * screen.value.w),
    y: Math.round(screen.value.y + ny * screen.value.h),
  };
};
/** 直接触控时的临时光标反馈：仿真鼠标隐藏时才显示自绘光标 */
let cursorHideTimer: number | null = null;
function showCursorAt(x: number, y: number): void {
  // 仿真鼠标可见时由箭头尖代表指针，直接触控不再需要独立自绘光标
  if (mouseVisible.value) return;
  vmousePos.x = x - 1;
  vmousePos.y = y - 1;
}

/** 虚拟指针位置初始化到画面中心（屏幕坐标） */
function initMousePos(): void {
  if (!screen.value.w || (mousePos.x && mousePos.y)) return;
  mousePos.x = Math.round(screen.value.x + screen.value.w / 2);
  mousePos.y = Math.round(screen.value.y + screen.value.h / 2);
}
function toggleMouseMode(): void {
  // 仿真鼠标显隐（悬浮球菜单「仿真鼠标」项）；画面直接触控始终可用
  handleGesture(gesture.cancel(), false);
  handleGesture(padGesture.cancel(), true);
  stopStick();
  clearTwoTapFlush();
  mouseVisible.value = !mouseVisible.value;
  if (mouseVisible.value) {
    initMousePos();
    syncVmouseToPointer();
  }
}
/** 在虚拟指针当前位置右键（操作抽屉与仿真鼠标右半键共用） */
function rightClickHere(): void {
  if (!mouseVisible.value || !screen.value.w) return;
  input({ action: 'click', x: Math.round(mousePos.x), y: Math.round(mousePos.y), button: 'right' });
}
/** 诊断用：把一条输入描述成人能看的一行（动作/按键/坐标/增量） */
function describeInput(msg: Record<string, unknown>): string {
  const action = String(msg.action || '?');
  const button = msg.button ? ` ${String(msg.button)}` : '';
  const pos = typeof msg.x === 'number' && typeof msg.y === 'number'
    ? ` @${Math.round(msg.x)},${Math.round(msg.y)}`
    : '';
  const delta = msg.delta !== undefined ? ` Δ${String(msg.delta)}` : '';
  return `${action}${button}${pos}${delta} · ${new Date().toLocaleTimeString()}`;
}

const input = (msg: Record<string, unknown>): void => {
  // 先记下来：即使后面被拦，诊断面板也能看到「最后一条输入」停在谁身上。
  // move 是 40Hz 高频事件，记录它会让整个面板每帧重渲染，反而拖慢手感 —— 只记离散动作。
  if (msg.action !== 'move') {
    lastInput.value = describeInput(msg);
    lastInputError.value = '';
  }
  if (phase.value !== 'live') {
    lastInputError.value = '会话未就绪';
    return;
  }
  // 安卓镜像的输入走 AndroidMirrorStage 自己的通道，别混进桌面会话的 WS
  if (linkKind.value !== 'desktop') return;
  // 只读会话：本地直接不发，省得每条输入都换来一次拒绝（状态由底部常驻条说明）
  if (!inputAllowed.value) {
    lastInputError.value = inputGranted.value ? '本地已切到仅观看' : '被控端未授予操作权限';
    return;
  }
  // 坐标类输入在几何未就绪时必然换算失败：明确记下来，而不是静默丢弃
  const needsCoords = typeof msg.x === 'number' && typeof msg.y === 'number';
  if (needsCoords && screen.value.w <= 0) {
    lastInputError.value = '屏幕坐标未同步（screen 为 0）';
    return;
  }
  // 指针模式才维护自绘光标；屏幕触控模式直接用点按光圈反馈，避免两种模式视觉上同时生效
  if (mouseVisible.value && needsCoords) showCursorAt(msg.x as number, msg.y as number);
  send({ type: 'input', ...msg });
};

function clearLongPress(): void {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

function buzz(ms: number): void {
  try { navigator.vibrate?.(ms); } catch { /* 桌面端无振动 */ }
}

/** 点按反馈光圈（client 坐标）：让「这一下点到了」可见 */
function flashTap(clientX: number, clientY: number, button: 'left' | 'right'): void {
  fx.x = clientX;
  fx.y = clientY;
  fx.button = button;
  fx.visible = true;
  if (fxTimer) clearTimeout(fxTimer);
  fxTimer = window.setTimeout(() => { fx.visible = false; }, 360);
}

/** 指针模式下指针的显示位置（client 坐标） */
function cursorClientPoint(): { x: number; y: number } {
  const r = displayedRect.value;
  const s = screen.value;
  if (!r.w || !s.w) return { x: 0, y: 0 };
  return {
    x: r.x + ((mousePos.x - s.x) / s.w) * r.w,
    y: r.y + ((mousePos.y - s.y) / s.h) * r.h,
  };
}

function clickAt(clientX: number, clientY: number, button: 'left' | 'right', useCursor: boolean): void {
  if (useCursor) {
    initMousePos();
    const at = cursorClientPoint();
    flashTap(at.x, at.y, button);
    input({ action: 'click', x: Math.round(mousePos.x), y: Math.round(mousePos.y), button });
    return;
  }
  const p = toScreen(clientX, clientY);
  if (!p) return;
  lastTapAt = p;
  flashTap(clientX, clientY, button);
  input({ action: 'click', ...p, button });
}

/** 最近一次点按的远端坐标：右键按钮在「你刚点过的地方」右键，最符合直觉 */
let lastTapAt: { x: number; y: number } | null = null;

/** 远端坐标 → 画布内 client 坐标（让点按光圈画在正确位置） */
function screenToClient(p: { x: number; y: number }): { x: number; y: number } | null {
  const r = displayedRect.value;
  const s = screen.value;
  if (!r.w || !s.w) return null;
  return { x: r.x + ((p.x - s.x) / s.w) * r.w, y: r.y + ((p.y - s.y) / s.h) * r.h };
}

/**
 * 显式「右键」入口（2026-10-26 P0）。
 *
 * 手机上没有右键键，只有长按与双指轻点这两种「猜得到」的方式；对不熟悉的用户等于没有。
 * 侧栏给一个常驻按钮：优先在最近一次点过的位置右键，没点过就落屏心；指针模式下
 * 直接在当前虚拟指针处右键。
 */
function rightClickAtLast(): void {
  if (!inputAllowed.value) {
    ElMessage.info('当前为只读观看');
    return;
  }
  if (mouseVisible.value) {
    rightClickHere();
    return;
  }
  const at = lastTapAt || {
    x: screen.value.x + Math.floor(screen.value.w / 2),
    y: screen.value.y + Math.floor(screen.value.h / 2),
  };
  const c = screenToClient(at);
  if (c) flashTap(c.x, c.y, 'right');
  input({ action: 'click', x: Math.round(at.x), y: Math.round(at.y), button: 'right' });
}

function wheelAt(clientX: number, clientY: number, delta: number, useCursor: boolean): void {
  if (useCursor) {
    initMousePos();
    input({ action: 'wheel', x: Math.round(mousePos.x), y: Math.round(mousePos.y), delta });
    return;
  }
  const p = toScreen(clientX, clientY);
  if (p) input({ action: 'wheel', ...p, delta });
}

/** 指针模式：按手指位移移动虚拟指针（屏幕比例换算，跟手且与缩放无关） */
function movePointerBy(dx: number, dy: number): void {
  const r = displayedRect.value;
  const s = screen.value;
  if (!r.w || !r.h || !s.w) return;
  initMousePos();
  const k = s.w / r.w * (vmPrecision.value ? VM_PRECISION_SENS : 1);
  mousePos.x = Math.min(s.x + s.w - 1, Math.max(s.x, mousePos.x + dx * k));
  mousePos.y = Math.min(s.y + s.h - 1, Math.max(s.y, mousePos.y + dy * k));

  // ★ 边缘平移（对标 UU）：指针被推到视口边缘后继续拖，画面跟着走。
  //   没有这一步，放大/铺满时指针会跑出可视区，用户只能看到「拖到头就不动了」。
  if (canPanViewport.value) {
    const c = cursorClientPoint();
    let px = 0;
    let py = 0;
    if (c.x < STAGE_EDGE_PAD) px = STAGE_EDGE_PAD - c.x;
    else if (c.x > viewport.w - STAGE_EDGE_PAD_RIGHT) px = viewport.w - STAGE_EDGE_PAD_RIGHT - c.x;
    if (c.y < STAGE_EDGE_PAD) py = STAGE_EDGE_PAD - c.y;
    else if (c.y > viewport.h - STAGE_EDGE_PAD_BOTTOM) py = viewport.h - STAGE_EDGE_PAD_BOTTOM - c.y;
    if (px !== 0 || py !== 0) panBy(px, py);
  }

  syncVmouseToPointer();
  const now = Date.now();
  if (now - lastMoveSent < 24) return;
  lastMoveSent = now;
  input({ action: 'move', x: Math.round(mousePos.x), y: Math.round(mousePos.y) });
}

/** §4.2 方向杆连发：按住摇杆每帧按当前向量推进指针（movePointerBy 内含钳制/边缘平移/节流注入） */
function stickTick(): void {
  if (!stickActive.value) return;
  const m = Math.hypot(stickVec.x, stickVec.y);
  if (m < 1e-3) return;
  const step = vmPrecision.value ? STICK_STEP_FINE : STICK_STEP;
  movePointerBy(stickVec.x * step, stickVec.y * step);
}

function onStickDown(e: PointerEvent): void {
  e.preventDefault();
  stickActive.value = true;
  bumpCtrlActive();
  try { stickRef.value?.setPointerCapture(e.pointerId); } catch { /* 已释放 */ }
  onStickMove(e);
  if (stickTimer == null) stickTimer = window.setInterval(stickTick, 33);
  buzz(12);
}

function onStickMove(e: PointerEvent): void {
  if (!stickActive.value) return;
  const el = stickRef.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const vec = joystickVector(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), STICK_R);
  stickVec = { x: vec.x, y: vec.y };
  // 摇杆帽跟随（按半径偏移，封顶在圆内）
  if (stickKnobRef.value) {
    stickKnobRef.value.style.transform = `translate(${(vec.x * STICK_R).toFixed(1)}px, ${(vec.y * STICK_R).toFixed(1)}px)`;
  }
}

function onStickUp(e: PointerEvent): void {
  stickActive.value = false;
  stickVec = { x: 0, y: 0 };
  if (stickTimer != null) { window.clearInterval(stickTimer); stickTimer = null; }
  if (stickKnobRef.value) stickKnobRef.value.style.transform = 'translate(0, 0)';
  try { stickRef.value?.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ }
}

/** 断开/卸载/关摇杆时兜底停表，防止方向杆循环泄漏 */
function stopStick(): void {
  stickActive.value = false;
  stickVec = { x: 0, y: 0 };
  if (stickTimer != null) { window.clearInterval(stickTimer); stickTimer = null; }
}

/** 手势事件 → 注入消息（点击是原子 click，不再靠 down+up 赌目标应用的行为） */
function handleGesture(events: RemoteGestureEvent[], useCursor: boolean): void {
  for (const ev of events) {
    switch (ev.kind) {
      case 'tap':
        clickAt(ev.x, ev.y, 'left', useCursor);
        break;
      case 'rightTap':
        if (ev.fromTwoFinger) buzz(18);
        clickAt(ev.x, ev.y, 'right', useCursor);
        break;
      case 'dragStart': {
        const p = toScreen(ev.x, ev.y);
        if (p) input({ action: 'down', ...p, button: 'left' });
        break;
      }
      case 'dragMove': {
        const now = Date.now();
        if (now - lastDragSent < 24) break;
        lastDragSent = now;
        const p = toScreen(ev.x, ev.y);
        if (p) input({ action: 'move', ...p });
        break;
      }
      case 'dragEnd': {
        const p = toScreen(ev.x, ev.y);
        if (p) input({ action: 'up', ...p, button: 'left' });
        break;
      }
      case 'pointerMove':
        movePointerBy(ev.dx, ev.dy);
        break;
      case 'wheel':
        wheelAt(ev.x, ev.y, ev.delta, useCursor);
        break;
      case 'pan':
        // 放大/铺满时双指拖动 = 平移本地画面（不再注入滚动）
        panBy(ev.dx, ev.dy);
        break;
      case 'zoom':
        setZoom(zoom.value * ev.ratio, ev.anchorX, ev.anchorY);
        break;
      case 'switchDisplay':
        cycleDisplay(ev.dir);
        break;
      case 'zoomAt':
        // §4.3 双指双击=定点缩放（智能缩放）：适配态→以该点为锚放大 2x；已放大→回到适配。
        {
          const isFit = Math.abs(zoom.value - 1) < 0.05;
          setZoom(isFit ? 2 : 1, ev.x, ev.y);
          buzz(20);
        }
        break;
    }
  }
}

function scheduleLongPress(): void {
  clearLongPress();
  longPressTimer = window.setTimeout(() => {
    const events = gesture.maybeLongPress(performance.now());
    if (events.length) buzz(30);
    handleGesture(events, false);
  }, 460);
}

function onStagePointerDown(e: PointerEvent): void {
  // 点画面 = 关掉所有浮层（操作面板/剪贴板）。
  actionsOpen.value = false;
  clipPanelOpen.value = false;
  bumpCtrlActive();
  // 仅当「多屏 + 适配态（未缩放未平移）+ 桌面链路」才允许三指左右滑=切屏；
  // 一旦放大/铺满，三指仍归平移，绝不劫持（保持既有不变式与体验）。
  {
    const fitMode = Math.abs(zoom.value - 1) < 0.01 && pan.x === 0 && pan.y === 0;
    gesture.setThreeFingerSwitch(displays.value.length > 1 && fitMode && linkKind.value === 'desktop');
  }
  // ★ 指针捕获：只在第一根手指上设。一个元素同一时刻只能捕获一个指针——每指都设
  //   会让第三指把前两指的捕获抢走，前两指的 move/up 从此不派发给舞台，三指手势
  //   永远建不起来（2026-10-28 实报「三指平移没用」）。touch-action:none + 舞台
  //   铺满全屏已保证后续手指的 pointerdown 落在舞台内，不需要逐指捕获。
  if (gesture.isIdle) {
    try { stageRef.value?.setPointerCapture(e.pointerId); } catch { /* 已释放 */ }
  }
  // 鼠标右键直接注入（移动端长按才走手势机）；左键/触摸继续交给状态机
  if (e.pointerType === 'mouse' && e.button === 2) {
    const p = toScreen(e.clientX, e.clientY);
    if (p) input({ action: 'click', ...p, button: 'right' });
    return;
  }
  handleGesture(gesture.down(e.pointerId, e.clientX, e.clientY, performance.now()), false);
  if (e.pointerType !== 'mouse') scheduleLongPress();
}

function onStagePointerMove(e: PointerEvent): void {
  handleGesture(gesture.move(e.pointerId, e.clientX, e.clientY), false);
}

function onStagePointerUp(e: PointerEvent): void {
  clearLongPress();
  handleGesture(gesture.up(e.pointerId, e.clientX, e.clientY, performance.now()), false);
  // §4.3 双指双击缩放：若刚挂起了一次待决轻点，安排到点落定为右键（期间若来了第二次点则升级缩放）
  if (gesture.hasPendingTwoTap) scheduleTwoTapFlush();
}

/** pointercancel / 页面隐藏 / 断开：必须补抬左键，否则远端会一直处于按下状态 */
function onStagePointerCancel(): void {
  clearLongPress();
  handleGesture(gesture.cancel(), false);
}

// ---- 仿真鼠标控制器（独立悬浮）：拖 = 移动指针，单击 = 左键，长按 = 右键，中滚轮 = 滚动 ----
/** 指针箭头摆放：left/top = 热点 - 1px（箭头尖 = 注入坐标） */
function syncVmouseToPointer(): void {
  const at = cursorClientPoint();
  vmousePos.x = at.x - 1;
  vmousePos.y = at.y - 1;
}
/** 控制器按压状态：pointerId + 起点 + 是否已开始拖动 */
let ctrlPtr: { id: number; x: number; y: number; moved: boolean } | null = null;
let ctrlLongTimer: number | null = null;
/** 长按已触发右键：抬手时不能再补一次左键 */
let ctrlLongFired = false;
function onCtrlPointerDown(e: PointerEvent): void {
  // 指针捕获：手指拖出控制器边缘后 move/up 仍归它收（幽灵指针同坑）
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 已释放 */ }
  ctrlPtr = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  ctrlLongFired = false;
  bumpCtrlActive();
  if (ctrlLongTimer) clearTimeout(ctrlLongTimer);
  ctrlLongTimer = window.setTimeout(() => {
    ctrlLongFired = true;
    vmClick('right');
  }, 460);
}
function onCtrlPointerMove(e: PointerEvent): void {
  if (!ctrlPtr || ctrlPtr.id !== e.pointerId) return;
  const dx = e.clientX - ctrlPtr.x;
  const dy = e.clientY - ctrlPtr.y;
  // 超过阈值才算拖动：手指按下的轻微抖动不能被当成移动，否则「点一下」会先飘走几像素
  if (!ctrlPtr.moved) {
    if (Math.hypot(dx, dy) <= 6) return;
    ctrlPtr.moved = true;
    ctrlPositioning.value = true; // §4.5 进入定位态 → 左侧浮出双手按钮
    if (ctrlLongTimer) {
      clearTimeout(ctrlLongTimer);
      ctrlLongTimer = null;
    }
  }
  ctrlPtr.x = e.clientX;
  ctrlPtr.y = e.clientY;
  movePointerBy(dx, dy);
}
function onCtrlPointerUp(e: PointerEvent): void {
  if (ctrlLongTimer) {
    clearTimeout(ctrlLongTimer);
    ctrlLongTimer = null;
  }
  const p = ctrlPtr;
  ctrlPtr = null;
  ctrlPositioning.value = false; // §4.5 抬手收起双手按钮
  if (!p || p.id !== e.pointerId) return;
  // 没拖动、也没长按 → 单击左键（落点 = 指针当前位置，不是控制器位置）
  if (!p.moved && !ctrlLongFired) vmClick('left');
  ctrlLongFired = false;
}
/** 按压反馈 + 在指针当前位置单击 */
function vmClick(button: 'left' | 'right'): void {
  vmPress.value = button;
  window.setTimeout(() => { vmPress.value = ''; }, 160);
  clickAt(0, 0, button, true);
  buzz(button === 'right' ? 18 : 8);
}
/** 中滚轮：上下拖动 = 在指针位置注入滚轮 */
function onVmWheelDown(e: PointerEvent): void {
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 已释放 */ }
  vmWheelActive.value = true;
  vmWheelLastY = e.clientY;
}
function onVmWheelMove(e: PointerEvent): void {
  if (!vmWheelActive.value) return;
  const dy = e.clientY - vmWheelLastY;
  vmWheelLastY = e.clientY;
  if (Math.abs(dy) < 2) return;
  wheelAt(0, 0, Math.max(-400, Math.min(400, -Math.round(dy * 1.6))), true);
}
function onVmWheelUp(): void {
  vmWheelActive.value = false;
}

function toggleActions(): void {
  actionsOpen.value = !actionsOpen.value;
}
function doAction(fn: () => void): void {
  actionsOpen.value = false;
  fn();
}

/** 被控端锁屏密码（仅存本机 localStorage，不上传服务器） */
const RC_UNLOCK_PIN_KEY = 'rc_unlock_pin';
const unlockPinInput = ref('');
try { unlockPinInput.value = localStorage.getItem(RC_UNLOCK_PIN_KEY) || ''; } catch { /* ignore */ }
/** 同账号直控免操作：是否自动通过系统投屏授权弹窗（默认开；关掉则每次需在被控端手动点「立即开始」） */
const RC_AUTO_APPROVE_KEY = 'rc_auto_approve';
const autoApproveInput = ref(true);
try { autoApproveInput.value = localStorage.getItem(RC_AUTO_APPROVE_KEY) !== '0'; } catch { /* ignore */ }
function saveAutoApprove(): void {
  try {
    localStorage.setItem(RC_AUTO_APPROVE_KEY, autoApproveInput.value ? '1' : '0');
    ElMessage.success(autoApproveInput.value ? '已开启：同账号控制时自动通过系统投屏授权' : '已关闭：每次投屏需在被控端手动点「立即开始」');
  } catch {
    ElMessage.error('保存失败：本地存储不可用');
  }
}
async function openKeepAlive(): Promise<void> {
  const bridge = getRcMobileHostBridge();
  if (!bridge?.requestKeepAlive) {
    ElMessage.info('当前环境不支持后台保活引导；请在系统设置中允许言智后台运行');
    return;
  }
  try {
    const r = await bridge.requestKeepAlive();
    if (r.ok) ElMessage.success(r.message || '已打开电池优化设置');
    else ElMessage.warning(r.message || '无法打开电池优化设置');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '打开电池优化设置失败');
  }
}
function saveUnlockPin(): void {
  try {
    const pin = unlockPinInput.value.trim();
    if (pin) localStorage.setItem(RC_UNLOCK_PIN_KEY, pin);
    else localStorage.removeItem(RC_UNLOCK_PIN_KEY);
    ElMessage.success(pin ? '已保存锁屏密码（仅本机）' : '已清除锁屏密码');
  } catch {
    ElMessage.error('保存失败：本地存储不可用');
  }
}

/** 被控端图案锁（1-9 顺序，仅存本机 localStorage，不上传服务器；至少 4 个点） */
const RC_UNLOCK_PATTERN_KEY = 'rc_unlock_pattern';
const unlockPatternInput = ref('');
try { unlockPatternInput.value = (localStorage.getItem(RC_UNLOCK_PATTERN_KEY) || '').replace(/[^1-9]/g, ''); } catch { /* ignore */ }
function tapPatternDot(n: number): void {
  const d = String(n);
  if (unlockPatternInput.value.includes(d) || unlockPatternInput.value.length >= 9) return;
  unlockPatternInput.value += d;
}
function patternOrder(n: number): string {
  const i = unlockPatternInput.value.indexOf(String(n));
  return i >= 0 ? String(i + 1) : '';
}
function saveUnlockPattern(): void {
  try {
    const pat = unlockPatternInput.value.replace(/[^1-9]/g, '');
    if (pat && pat.length < 4) {
      ElMessage.warning('图案至少连接 4 个点');
      return;
    }
    unlockPatternInput.value = pat;
    if (pat) localStorage.setItem(RC_UNLOCK_PATTERN_KEY, pat);
    else localStorage.removeItem(RC_UNLOCK_PATTERN_KEY);
    ElMessage.success(pat ? `已保存图案锁（${pat.split('').join(' → ')}，仅本机）` : '已清除图案锁');
  } catch {
    ElMessage.error('保存失败：本地存储不可用');
  }
}

/** 控制端「解锁屏幕」：被控手机会自动上滑（无密码锁屏直接解锁），再按本机保存的图案锁/锁屏密码解锁 */
function unlockRemoteScreen(): void {
  if (linkKind.value === 'android') {
    ElMessage.info('当前是安卓镜像会话，不适用');
    return;
  }
  send({ type: 'input', action: 'unlock' });
  ElMessage.info('已发送解锁指令：被控手机将自动上滑并尝试绘制图案或输入锁屏密码');
}

// ---- 仿真鼠标控制器：4s 无操作变暗 ----
/** 交互发生时：立即点亮控制器并重置变暗计时（拖动/点按/侧栏操作都会调） */
function bumpCtrlActive(): void {
  ctrlDimmed.value = false;
  if (ctrlDimTimer) clearTimeout(ctrlDimTimer);
  ctrlDimTimer = window.setTimeout(() => { ctrlDimmed.value = true; }, BALL_DIM_MS);
}

function onStageWheel(e: WheelEvent): void {
  // Ctrl+滚轮 = 缩放（桌面端）
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    setZoom(zoom.value * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
    return;
  }
  // 缩放/铺满态下滚轮 = 平移（纵向），Shift 平移横向
  if (zoomMode.value === 'fill' || (zoomMode.value === 'free' && zoom.value > 1)) {
    if (e.shiftKey) panBy(-e.deltaY, 0);
    else panBy(0, -e.deltaY);
    return;
  }
  const p = toScreen(e.clientX, e.clientY);
  if (!p) return;
  const delta = Math.max(-400, Math.min(400, -Math.round(e.deltaY)));
  input({ action: 'wheel', ...p, delta });
}

// ================= 输入：键盘（直通 + 整串）=================
const KEY_MAP: Record<string, string> = {
  Enter: 'enter', Backspace: 'backspace', Tab: 'tab', Escape: 'esc', Delete: 'delete',
  Insert: 'insert', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};
/** 修饰键 → 注入键名（Windows 上 Meta 就是 Win 键） */
const MOD_KEY_MAP: Record<string, string> = {
  Shift: 'shift', Control: 'ctrl', Alt: 'alt', Meta: 'win',
};
/** 组合键注入顺序：修饰键在前，Shift 次之 —— 远端按下顺序也按这个来 */
const MOD_ORDER = ['ctrl', 'alt', 'shift', 'win'];
/** 当前按住的修饰键 */
const heldMods = new Set<string>();
/** 本次「按住修饰键」期间出现过的修饰键（抬手时整组补发，Ctrl+Shift 靠它） */
let modChord: string[] = [];
/** 期间是否按过别的键（按过就不能再补发修饰键，否则会在远端多出一次切换） */
let modComboUsed = false;

/** 修饰键抬手：整组修饰键都松开、且期间没配别的键 → 补发一次组合（= 输入法切换那一下） */
function onKeyUp(e: KeyboardEvent): void {
  if (phase.value !== 'live') return;
  const mod = MOD_KEY_MAP[e.key];
  if (!mod) return;
  heldMods.delete(mod);
  if (heldMods.size > 0) return;
  if (!modComboUsed && modChord.length > 0) {
    const keys = MOD_ORDER.filter((k) => modChord.includes(k));
    if (keys.length) input({ action: 'key', keys });
  }
  modChord = [];
  modComboUsed = false;
}
function onKeyDown(e: KeyboardEvent): void {
  if (phase.value !== 'live') return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) return;
  // 伪全屏（宿主不支持 Fullscreen API）下 Esc = 退出全屏，不能注入到被控端
  if (e.key === 'Escape' && immersive.value && !document.fullscreenElement) {
    e.preventDefault();
    immersive.value = false;
    setNativeImmersive(false);
    restartHudIdle();
    syncViewport();
    return;
  }
  // 注入时机：触屏只在全屏（沉浸）下抓键；桌面端本来就有物理键盘，窗口态也直通
  const capture = immersive.value || !isTouch;
  // 修饰键单按/组合：Shift 切中英、Ctrl+Shift 切输入法、Alt 唤菜单。
  // 组合是「按下即发」的原子键，修饰键本身不产生字符 —— 只能等抬手时补发一次。
  const mod = MOD_KEY_MAP[e.key];
  if (mod) {
    if (!capture) return;
    if (heldMods.size === 0) {
      modChord = [];
      modComboUsed = false;
    }
    heldMods.add(mod);
    if (!modChord.includes(mod)) modChord.push(mod);
    return;
  }
  if (heldMods.size > 0) modComboUsed = true; // 期间按过别的键 → 抬手时不能再补发修饰键
  // 修饰组合键：ctrl/alt/win + 任意键 → 组合键注入
  if (e.ctrlKey || e.altKey || e.metaKey) {
    const keys: string[] = [];
    if (e.ctrlKey) keys.push('ctrl');
    if (e.altKey) keys.push('alt');
    if (e.shiftKey) keys.push('shift');
    if (e.metaKey) keys.push('win');
    const k = e.key.length === 1 ? e.key.toLowerCase() : KEY_MAP[e.key];
    if (!k) return;
    keys.push(k);
    e.preventDefault();
    e.stopPropagation();
    input({ action: 'key', keys });
    return;
  }
  // 功能键/导航键直通
  if (KEY_MAP[e.key] || /^F\d{1,2}$/.test(e.key)) {
    if (!capture) return;
    e.preventDefault();
    input({ action: 'key', keys: [KEY_MAP[e.key] || e.key.toLowerCase()] });
    return;
  }
  // 普通字符（含中文输入法组字完成后的单发）：整串注入
  if (e.key.length === 1 && capture) {
    e.preventDefault();
    input({ action: 'type', text: e.key });
  }
}
function onKbCompositionEnd(e: CompositionEvent): void {
  if (phase.value !== 'live') return;
  // 全局捕获监听只处理隐藏输入框的组字；控制端其它输入框不能误注入到被控机
  if (kbInputRef.value && e.target !== kbInputRef.value) return;
  kbComposing.value = false;
  if (!e.data) return;
  input({ action: 'type', text: e.data });
}
function onKbBlur(): void {
  kbDirect.value = false;
  kbComposing.value = false;
}
/** 隐藏 input 边打边发：每敲一段就注入并清空，input 只当「唤出系统键盘的入口」用 */
function flushKb(el: HTMLInputElement | null | undefined): void {
  if (!el) return;
  const text = el.value;
  if (!text) return;
  el.value = '';
  input({ action: 'type', text });
}
function onKbInput(e: Event): void {
  if (kbComposing.value) return;
  flushKb(e.target as HTMLInputElement);
}
/** 编辑键直通（退格/回车/方向键必须逐次注入，攒成文本发过去语义就错了） */
const KB_KEY_MAP: Record<string, string> = {
  Enter: 'enter', Backspace: 'backspace', Tab: 'tab', Escape: 'esc', Delete: 'delete',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
};
function onKbKeydown(e: KeyboardEvent): void {
  if (kbComposing.value) return; // 输入法组字过程中的回车/退格属于候选词操作，不发
  const k = KB_KEY_MAP[e.key];
  if (!k) return;
  e.preventDefault();
  input({ action: 'key', keys: [k] });
}

// ================= 直通键盘 =================
/** 唤出系统键盘：聚焦隐藏 input（blur 自动收） */
async function openKeyboardPanel(): Promise<void> {
  kbComposing.value = false;
  kbDirect.value = true;
  await nextTick();
  kbInputRef.value?.focus(); // 手机上聚焦隐藏 input = 系统键盘弹出
}
function openClipboardPanel(): void {
  clipPanelOpen.value = true;
  filePanelOpen.value = false;
}
function openFilePanel(): void {
  filePanelOpen.value = true;
  clipPanelOpen.value = false;
  void refreshFiles();
}
/** 诊断：互斥打开其它面板，避免叠在一起 */
function openDiag(): void {
  diagOpen.value = true;
  clipPanelOpen.value = false;
  filePanelOpen.value = false;
}
function toggleAudio(): void {
  audioOn.value = !audioOn.value;
  send({ type: 'audio.state', on: audioOn.value });
}
/**
 * 手动重试低延迟通道：兼容模式是「WebRTC 12 秒没出画面」的降级结果，掉下来就不会自己回去。
 * 服务端收到后把会话原地升回 webrtc（采集层没就绪会回 webrtc.retry{ok:false} 说明原因），
 * 成功则回 session.mode:webrtc → 这里重建 PeerConnection 重新走 offer/answer。
 */
function retryWebRtc(): void {
  if (mode.value !== 'jpeg' || phase.value !== 'live') return;
  send({ type: 'use.webrtc' });
}

// ================= 多显示器切换 =================
function displayLabel(d: RcDisplayInfo): string {
  return `${(d.primary ? '主屏 · ' : '') + d.label} ${d.w}×${d.h}`;
}
/** 工具栏下拉用短标签：手机上长文案会把整条工具栏挤爆 */
function displayShortLabel(d: RcDisplayInfo, i: number): string {
  if (d.id === 'virtual') return '整个桌面';
  return `${d.primary ? '主屏' : `屏 ${i + 1}`} ${d.w}×${d.h}`;
}
function selectDisplay(id: string): void {
  if (!id || id === currentDisplay.value) return;
  // 换屏后宽高比变了：把缩放交还给自动选档（否则上一块屏的放大/裁剪会留在新画面上）
  zoomTouchedByUser = false;
  pan.x = 0;
  pan.y = 0;
  // 乐观更新（host 切换成功后会回发 displays.info 校准），JPEG 模式服务端直接切
  currentDisplay.value = id;
  send({ type: 'display.select', displayId: id });
}

/** 三指左右滑：在当前显示器清单里按方向循环切屏 */
function cycleDisplay(dir: 1 | -1): void {
  const list = displays.value;
  if (list.length < 2) return;
  const cur = list.findIndex((d) => d.id === currentDisplay.value);
  const base = cur < 0 ? 0 : cur;
  const next = (base + dir + list.length) % list.length;
  selectDisplay(list[next].id);
  buzz(25);
}

/** 组合键快捷发送（复用既有 input key 通道：keys 数组=修饰键+主键） */
function sendCombo(keys: string[]): void {
  input({ action: 'key', keys });
  buzz(15);
}
/** 桌面远控常用组合键（对标 ToDesk 快捷键行；手机链路不显示） */
const HOTKEYS: Array<{ label: string; keys: string[] }> = [
  { label: '显示桌面', keys: ['win', 'd'] },
  { label: '切换窗口', keys: ['alt', 'tab'] },
  { label: '资源管理器', keys: ['win', 'e'] },
  { label: '截图', keys: ['win', 'shift', 's'] },
  { label: '开始菜单', keys: ['win'] },
  { label: '任务管理器', keys: ['ctrl', 'shift', 'esc'] },
  { label: '锁定', keys: ['win', 'l'] },
];

/**
 * 主动要一次显示器清单（2026-10-26 报障「显示器下拉改着改着就没了」）。
 *
 * 清单原来只由被控端在协商完成后单向推一次：推丢了 / 被控端渲染层没就绪 /
 * 会话升级成 WebRTC 后重新采集 —— 控制端就永远看不到「显示器」入口。
 * 改成控制端可以主动要，服务端再转给被控端重新枚举。
 */
let displaysRequested = 0;
function requestDisplays(): void {
  if (linkKind.value !== 'desktop') return;
  if (phase.value !== 'live' || !sessionId) return;
  displaysRequested += 1;
  send({ type: 'displays.refresh', sessionId });
}
/** 进会话后等一会儿：清单还没到就主动要一次（给被控端推送留时间） */
function askDisplaysIfEmpty(delay = 1200): void {
  window.setTimeout(() => {
    if (phase.value === 'live' && !displays.value.length) requestDisplays();
  }, delay);
}

/**
 * 只读会话里请求操作权限：转给被控端本人确认（不自动放行、不重连）。
 * 被控端同意后服务端会回 session.input {allowed:true}，底部只读条随之消失。
 */
function requestInput(): void {
  if (inputRequesting.value || inputAllowed.value) return;
  inputRequesting.value = true;
  send({ type: 'input.request' });
  ElMessage.info('已请求操作权限，等待被控端确认');
  window.setTimeout(() => { inputRequesting.value = false; }, 8000);
}
/** 控制端自己切「仅观看」（被控端授予情况不变，只影响本端是否发输入） */
function toggleViewOnly(): void {
  const next = !viewOnlySelf.value;
  send({ type: 'input.set', viewOnly: next });
  ElMessage.info(next ? '已切换为仅观看（不再发送操作）' : '已恢复操控');
}
/** 应用服务端下发的权限状态（granted / resume / session.input 共用一套字段） */
function applyInputState(raw: unknown): void {
  const st = (raw || {}) as { granted?: boolean; viewOnly?: boolean };
  inputGranted.value = st.granted !== false;
  viewOnlySelf.value = st.viewOnly === true;
  inputRequesting.value = false;
}

async function sendClipboard(): Promise<void> {
  const t = clipText.value;
  if (!t) return;
  clipBusy.value = true;
  send({ type: 'clipboard.set', text: t.slice(0, 100_000) });
  // 成功/失败提示由 clipboard.done 回执驱动；这里仅兜底防卡死
  window.setTimeout(() => {
    clipBusy.value = false;
  }, 6000);
}
async function pullClipboard(): Promise<void> {
  clipBusy.value = true;
  send({ type: 'clipboard.get' });
  window.setTimeout(() => {
    if (clipBusy.value) {
      clipBusy.value = false;
      ElMessage.warning('被控端剪贴板读取超时');
    }
  }, 8000);
}

// ================= 文件收发 =================
function fmtSize(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)}GB`;
}
async function refreshFiles(): Promise<void> {
  if (!sessionToken) return;
  try {
    const res = await fetch(apiOf(base, `/file/list?token=${encodeURIComponent(sessionToken)}`));
    const body = await res.json();
    if (body.error) {
      ElMessage.warning(body.error);
      return;
    }
    files.value = (body.data || []) as FileEntry[];
  } catch {
    ElMessage.warning('文件列表获取失败');
  }
}
async function uploadFiles(list: FileList | File[]): Promise<void> {
  if (!sessionToken || fileBusy.value) return;
  const maxBytes = fileMaxBytes.value;
  const arr = [...list].filter((f) => f.size <= maxBytes);
  if (!arr.length) {
    ElMessage.warning(`没有可发送的文件（当前被控端单个 ≤${fileMaxLabel.value}）`);
    return;
  }
  fileBusy.value = true;
  let failed = 0;
  try {
    for (const f of arr) {
      const res = await fetch(
        apiOf(base, `/file/upload?token=${encodeURIComponent(sessionToken)}&name=${encodeURIComponent(f.name)}`),
        { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f },
      );
      const body = await res.json();
      if (body.error) {
        failed += 1;
        ElMessage.warning(`${f.name}: ${body.error}`);
      }
    }
    const skipped = [...list].length - arr.length;
    if (failed === 0 && skipped === 0) ElMessage.success('文件已发送');
    else if (failed === 0) ElMessage.warning(`${arr.length} 个已发送，${skipped} 个超过 ${fileMaxLabel.value} 未发送`);
    else ElMessage.warning(`${arr.length - failed} 个已发送，${failed} 个失败${skipped ? `，${skipped} 个超限未发送` : ''}`);
    await refreshFiles();
  } catch {
    ElMessage.error('发送失败');
  } finally {
    fileBusy.value = false;
  }
}
function onFilePick(e: Event): void {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) void uploadFiles(input.files);
  input.value = '';
}
function onFileDrop(e: DragEvent): void {
  dragOver.value = false;
  fileDrag.value = false;
  if (e.dataTransfer?.files?.length) void uploadFiles(e.dataTransfer.files);
}
function onPanelFileDrop(e: DragEvent): void {
  fileDrag.value = false;
  if (e.dataTransfer?.files?.length) void uploadFiles(e.dataTransfer.files);
}
async function downloadFile(name: string): Promise<void> {
  if (!sessionToken) return;
  try {
    const res = await fetch(apiOf(base, `/file/download?token=${encodeURIComponent(sessionToken)}&name=${encodeURIComponent(name)}`));
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const body = await res.json().catch(() => null);
      ElMessage.warning(String(body?.error || '下载失败'));
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    if (!blob.size) {
      ElMessage.warning('文件为空或已被清理');
      return;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await saveBytesToDevice(name, bytes, blob.type || 'application/octet-stream');
  } catch (e) {
    ElMessage.error(`下载失败：${(e as Error)?.message || '未知错误'}`);
  }
}

// ================= 全屏沉浸 + 悬浮球 =================
/** 进全屏默认「适应窗口」：整块桌面（含任务栏）完整可见 —— 铺满是可选的，不是默认 */
function applyImmersiveZoom(): void {
  pan.x = 0;
  pan.y = 0;
}
/** App 壳（Capacitor）里连系统状态栏一起隐藏；桌面/浏览器没有这个插件，静默跳过 */
function setNativeImmersive(on: boolean): void {
  try {
    const cap = (window as unknown as {
      Capacitor?: { Plugins?: Record<string, { set?: (o: { on: boolean }) => Promise<void> }> };
    }).Capacitor;
    void cap?.Plugins?.RcImmersive?.set?.({ on });
  } catch { /* 非 App 宿主忽略 */ }
}
/** 触屏全屏时锁横屏（与 UU 远控一致）；不支持 orientation.lock 的环境静默跳过 */
async function lockLandscape(on: boolean): Promise<void> {
  if (!isTouch) return;
  try {
    const o = (window.screen as unknown as { orientation?: { lock?: (v: string) => Promise<void>; unlock?: () => void } }).orientation;
    if (on) await o?.lock?.('landscape');
    else o?.unlock?.();
  } catch { /* 桌面/不支持：保持当前方向 */ }
}
async function toggleFullscreen(): Promise<void> {
  const el = stageRef.value;
  if (!el) return;
  try {
    if (!document.fullscreenElement) {
      await el.requestFullscreen();
      applyImmersiveZoom();
      void lockLandscape(true);
    } else {
      await document.exitFullscreen();
      void lockLandscape(false);
    }
  } catch {
    // iOS Safari 不支持 Fullscreen API：降级为「伪全屏」（本页是 bare 路由，藏 UI 即可）
    immersive.value = !immersive.value;
    setNativeImmersive(immersive.value);
    if (immersive.value) {
      applyImmersiveZoom();
      void lockLandscape(true);
    } else {
      void lockLandscape(false);
    }
    restartHudIdle();
  }
  syncViewport();
}
function onFullscreenChange(): void {
  immersive.value = !!document.fullscreenElement;
  setNativeImmersive(immersive.value);
  if (immersive.value) applyImmersiveZoom();
  else void lockLandscape(false);
  restartHudIdle();
  if (!immersive.value) {
    kbDirect.value = false;
    clipPanelOpen.value = false;
    filePanelOpen.value = false;
  }
  window.setTimeout(syncViewport, 60);
}
// ---- 生命周期 ----
function send(msg: Record<string, unknown>): void {
  if (ws && ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(msg));
    } catch { /* ignore */ }
  }
}
function cleanupSocket(): void {
  if (ws) {
    try {
      ws.close();
    } catch { /* ignore */ }
    ws = null;
  }
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}
function disconnect(): void {
  // 先补抬可能按下的左键，再关通道：否则被控端会一直认为鼠标按着
  handleGesture(gesture.cancel(), false);
  handleGesture(padGesture.cancel(), true);
  stopStick();
  clearTwoTapFlush();
  endedReason.value = '已断开连接';
  cleanup();
  phase.value = 'ended';
}
function cleanup(): void {
  stopConfirmWatch();
  pendingConfirmId = '';
  pendingRecovering = false;
  cleanupSocket();
  teardownWebRtc();
  if (videoRef.value) videoRef.value.srcObject = null;
  if (jpegBitmap) {
    jpegBitmap.close();
    jpegBitmap = null;
  }
  sessionToken = '';
  sessionId = '';
  hasFrame.value = false;
  waitSub.value = '';
  // 几何自愈状态随会话清零，避免下一次连接带着上次的来源/次数
  screenSource.value = '';
  screenReqAttempts = 0;
  if (screenReqTimer) {
    clearTimeout(screenReqTimer);
    screenReqTimer = null;
  }
  audioOn.value = false;
  vmousePos.x = 0;
  vmousePos.y = 0;
  displays.value = [];
  currentDisplay.value = '';
  inputGranted.value = true;
  viewOnlySelf.value = false;
  inputRequesting.value = false;
  linkKind.value = 'desktop';
  androidSerial.value = '';
  androidName.value = '';
  iceServers.value = [];
  zoomMode.value = 'fill';
  zoom.value = 1;
  pan.x = 0;
  pan.y = 0;
  kbDirect.value = false;
  kbComposing.value = false;
  clipPanelOpen.value = false;
  filePanelOpen.value = false;
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  immersive.value = false;
  setNativeImmersive(false);
  mouseVisible.value = false;
  gesture.reset();
  padGesture.reset();
  actionsOpen.value = false;
}
function onResize(): void {
  syncViewport();
}
/** 切后台/失焦：手指不会再有 up 事件，主动收尾避免远端按键卡住 */
function onPageLeave(): void {
  clearLongPress();
  // 失焦时 keyup 可能永远不来：清掉修饰键记账，避免下次按下被当成「还在按住」
  heldMods.clear();
  modChord = [];
  modComboUsed = false;
  kbDirect.value = false;
  handleGesture(gesture.cancel(), false);
  handleGesture(padGesture.cancel(), true);
  stopStick();
  clearTwoTapFlush();
}

/**
 * Android 物理返回键（2026-12-27）：实时远控中拦截系统返回，避免一按返回就路由回退到
 * 「我的」页并卸载本组件（连接随之断掉、又回不到控制界面）。改为返回键收起/展开
 * 操作面板——面板里始终有「断开」，退出控制必须显式点「断开」。
 */
function onMobileBack(ev: Event): void {
  if (phase.value !== 'live') return;
  ev.preventDefault();
  actionsOpen.value = !actionsOpen.value;
}

onMounted(() => {
  document.addEventListener('yz:mobile-back', onMobileBack);
  document.addEventListener('visibilitychange', onHostVisibilityChange);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('pointermove', onHudPointerMove, true);
  window.addEventListener('compositionend', onKbCompositionEnd, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onPageLeave);
  window.addEventListener('blur', onPageLeave);
  syncViewport();
  syncNativeFromScreen();
  // App 壳（手机端）进入实时远控即隐藏系统状态栏/导航栏（RcImmersive）：
  // 否则 WebView 可用高度比被控手机整屏少一条状态栏+导航栏，适应模式会在四周留黑边。
  const isNativeShell = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
    .Capacitor?.isNativePlatform?.() === true;
  watch(phase, (p) => {
    if (isNativeShell) setNativeImmersive(p === 'live');
  }, { immediate: true });
  // 已保存的被控端优先于 location.origin（App 壳里 origin 是 localhost，填了也连不上）：
  // 默认取最近用过的那台，地址和授权码一起填好，打开就能直接点「连接」。
  // 旧版只存了地址的 rc:lastHost 由 parseRcPeers 迁移进来，不会丢。
  readPeers();
  const lastPeer = peers.value[0];
  if (lastPeer) {
    form.host = lastPeer.host;
    if (lastPeer.code) form.code = lastPeer.code;
  }
  void loadCloudDevices();
  if (mobileHostSupported) void refreshMobileHostReadiness();
  // 同账号设备页自动刷新（5s）：另一台设备上线/下线无需手动刷新
  cloudRefreshTimer = window.setInterval(() => {
    if (phase.value === 'setup' && setupTab.value === 'devices' && cloudLoggedIn.value) {
      void loadCloudDevices();
    }
  }, 5000);
  // 扫码/邀请链接直达：?code= 授权码 → 预填并直接发起配对（被控端确认弹窗照常把关）。
  // 裸路径引导（router/barePathHash.ts）会把 ?code= 原样带进 hash query。
  // ★ 必须**先于**记住的授权码生效：扫到的新码是用户此刻的意图，不能被上次的旧码顶掉
  //   （此前条件里带 `!form.code`，配上"记住授权码"后会让扫码/邀请链接静默不配对）。
  const qc = route?.query?.code;
  if (typeof qc === 'string' && qc && phase.value === 'setup') {
    form.code = qc;
    void pair();
  }
  // 「我的」页置顶直达卡：?tab=host → 直接打开「被连 · 本机」（看协助码 / 锁屏密码 / 免确认投屏）
  const qt = route?.query?.tab;
  if (phase.value === 'setup' && qt === 'host') openHostTab();
  else if (phase.value === 'setup' && qt === 'android') {
    if (isTouch) openControlTab();
    else openAndroidTab();
  }
});
onBeforeUnmount(() => {
  if (cloudRefreshTimer) {
    window.clearInterval(cloudRefreshTimer);
    cloudRefreshTimer = 0;
  }
  setNativeImmersive(false);
  stageRO?.disconnect();
  stageRO = null;
  document.removeEventListener('yz:mobile-back', onMobileBack);
  document.removeEventListener('visibilitychange', onHostVisibilityChange);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  window.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('keyup', onKeyUp, true);
  window.removeEventListener('pointermove', onHudPointerMove, true);
  if (hudIdleTimer) {
    window.clearTimeout(hudIdleTimer);
    hudIdleTimer = null;
  }
  window.removeEventListener('compositionend', onKbCompositionEnd, true);
  window.removeEventListener('resize', onResize);
  document.removeEventListener('visibilitychange', onPageLeave);
  window.removeEventListener('blur', onPageLeave);
  stopScan();
  cleanup();
});
</script>

<style scoped>
.rc-page { position: fixed; inset: 0; background: #101418; color: #e6eaf0; font-family: inherit; z-index: 100; }
.rc-setup { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
.rc-card { width: min(420px, 100%); background: #171c23; border: 1px solid #262d38; border-radius: 14px; padding: 24px; display: flex; flex-direction: column; gap: 10px; }
.rc-brand-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.rc-close { background: transparent; border: 1px solid #2a323e; color: #8a94a3; width: 30px; height: 30px; border-radius: 8px; cursor: pointer; font-size: 14px; line-height: 1; flex-shrink: 0; }
.rc-close:hover { color: #e6eaf0; border-color: #4c8dff; }
.rc-tabs { display: flex; gap: 6px; background: #10151b; border: 1px solid #262d38; border-radius: 10px; padding: 4px; margin-bottom: 6px; }
.rc-tab { flex: 1; background: transparent; border: none; color: #8a94a3; border-radius: 7px; padding: 8px 0; font-size: 13.5px; cursor: pointer; }
.rc-tab.active { background: #2f6bff; color: #fff; }
.rc-host-qr { display: flex; justify-content: center; padding: 6px 0; }
.rc-host-qr img { width: 190px; height: 190px; border-radius: 10px; background: #fff; padding: 8px; box-sizing: border-box; }
.rc-host-line { display: flex; align-items: center; gap: 10px; font-size: 13.5px; }
.rc-k2 { width: 88px; flex-shrink: 0; color: #8a94a3; font-size: 12.5px; }
.rc-host-code { font-size: 19px; font-weight: 700; letter-spacing: 3px; color: #fff; }
.rc-host-addr { word-break: break-all; color: #c7d2e0; }
.rc-host-mode { color: #c7d2e0; }
.rc-host-ipsel { flex: 1; min-width: 0; background: #10151b; color: inherit; border: 1px solid #2a323e; border-radius: 8px; padding: 6px 8px; font-size: 13px; }
.rc-unlock-pin { flex: 1; min-width: 0; padding: 6px 8px; font-size: 13px; }
.rc-pin-row { display: flex; align-items: stretch; gap: 8px; flex: 1; min-width: 0; }
.rc-pin-row .rc-btn { flex: none; padding-inline: 12px; }
.rc-pane { display: flex; flex-direction: column; gap: 10px; }
.rc-group { display: flex; flex-direction: column; gap: 10px; }
.rc-group-title { font-size: 12px; font-weight: 600; color: #8a94a3; margin: 2px 0 -2px; letter-spacing: 0.02em; }
.rc-host-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.rc-host-actions .rc-btn { flex: 1; min-width: 96px; }
.rc-brand { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.rc-logo { font-size: 20px; font-weight: 700; }
.rc-sub { font-size: 13px; color: #8a94a3; }
.rc-label { font-size: 12px; color: #8a94a3; }
.rc-input { background: #10151b; border: 1px solid #2a323e; border-radius: 8px; padding: 10px 12px; color: inherit; font-size: 14px; outline: none; }
.rc-input:focus { border-color: #4c8dff; }
/* 已保存的被控端下拉：比输入框矮一档，视觉上从属于下面的地址输入 */
.rc-peer-sel { padding: 8px 10px; font-size: 13px; color: #cfd7e3; }
.rc-code { letter-spacing: 2px; font-size: 18px; text-align: center; }
.rc-btn { border: 1px solid #2a323e; background: #1d242e; color: inherit; border-radius: 8px; padding: 10px 14px; font-size: 14px; cursor: pointer; }
.rc-btn:disabled { opacity: 0.5; cursor: default; }
.rc-btn-primary { background: #2f6bff; border-color: #2f6bff; }
.rc-btn-primary:disabled { background: #2f6bff55; }
.rc-hint { font-size: 12px; color: #6d7684; line-height: 1.6; }
/* ===== 同账号设备快捷连接页（2026-12-27 重构：独立页签 + 设备卡片 + 自动刷新） ===== */
.rc-tabs-4 .rc-tab { font-size: 12.5px; padding: 8px 2px; white-space: nowrap; }
.rc-btn-sm { padding: 6px 12px; font-size: 12.5px; border-radius: 7px; }
.rc-dev-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 2px 0 4px; }
.rc-dev-summary { display: flex; align-items: center; gap: 8px; font-size: 13.5px; color: #e6eaf0; min-width: 0; }
.rc-dev-summary strong { font-size: 14px; font-weight: 600; }
.rc-dev-count { font-size: 12px; color: #8a94a3; }
.rc-dev-dot { width: 8px; height: 8px; border-radius: 50%; background: #5b6472; flex: none; }
.rc-dev-dot.on { background: #34c77b; box-shadow: 0 0 0 3px rgba(52, 199, 123, 0.16); }
.rc-dev-grid { display: flex; flex-direction: column; gap: 10px; }
.rc-dev-card { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 1px solid #2a323e; background: linear-gradient(180deg, #1f2732, #1a2029); color: inherit; border-radius: 12px; padding: 13px 14px; cursor: pointer; transition: border-color 0.15s, transform 0.12s, box-shadow 0.15s; }
.rc-dev-card:hover:not(:disabled) { border-color: #4c8dff; box-shadow: 0 4px 16px rgba(47, 107, 255, 0.18); }
.rc-dev-card:active:not(:disabled) { transform: scale(0.99); }
.rc-dev-card:disabled { opacity: 0.6; cursor: default; }
.rc-dev-card-icon { flex: none; width: 42px; height: 42px; border-radius: 11px; display: flex; align-items: center; justify-content: center; }
.rc-dev-card-icon.is-phone { background: rgba(47, 107, 255, 0.18); color: #7ea6ff; }
.rc-dev-card-icon.is-pc { background: rgba(52, 199, 123, 0.16); color: #5fe0a0; }
.rc-dev-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.rc-dev-card-name { font-size: 14.5px; font-weight: 600; color: #f2f5f9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rc-dev-card-meta { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #8a94a3; }
.rc-dev-status-dot { width: 6px; height: 6px; border-radius: 50%; background: #34c77b; display: inline-block; }
.rc-dev-status-dot.busy { background: #f0a84b; }
.rc-dev-card-action { flex: none; font-size: 12.5px; font-weight: 600; color: #7ea6ff; padding: 6px 10px; border-radius: 8px; background: rgba(47, 107, 255, 0.14); }
.rc-dev-card.is-busy .rc-dev-card-action { color: #f0a84b; background: rgba(240, 168, 75, 0.14); }
.rc-dev-empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 22px 10px 12px; }
.rc-dev-empty-icon { width: 56px; height: 56px; border-radius: 16px; display: flex; align-items: center; justify-content: center; background: rgba(47, 107, 255, 0.12); color: #7ea6ff; margin-bottom: 2px; }
.rc-dev-empty strong { font-size: 15px; color: #f2f5f9; }
.rc-dev-empty span { font-size: 12.5px; color: #8a94a3; line-height: 1.65; max-width: 300px; }
.rc-dev-empty .rc-btn { margin-top: 6px; min-width: 132px; }
.rc-dev-sk-card { height: 68px; border-radius: 12px; border: 1px solid #262d38; background: linear-gradient(90deg, #1a2029 25%, #222a36 37%, #1a2029 63%); background-size: 400% 100%; animation: rc-shimmer 1.2s ease-in-out infinite; }
@keyframes rc-shimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
.rc-assist-row { display: flex; gap: 8px; align-items: stretch; }
.rc-assist-row .rc-input { flex: 1; min-width: 0; }
.rc-assist-row .rc-btn { flex: none; }
.rc-end-reason { background: #2a1f22; border: 1px solid #4a3038; color: #f0b6c2; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
.rc-waiting { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 18px 0 6px; }
.rc-spinner { width: 34px; height: 34px; border-radius: 50%; border: 3px solid #2a323e; border-top-color: #4c8dff; animation: rc-spin 0.9s linear infinite; }
@keyframes rc-spin { to { transform: rotate(360deg); } }
.rc-wait-title { font-size: 15px; font-weight: 600; }
.rc-wait-sub { font-size: 12px; color: #8a94a3; }

/* touch-action:none 必须挂在舞台本身：手指落在画面外的黑边上时，手势归舞台接管，
   否则浏览器会当成滚动/缩放而把 pointermove 变成 pointercancel —— 表现就是「滑动没反应」 */
.rc-stage { position: absolute; inset: 0; overflow: hidden; background: #000; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
/* ★ 显示矩形由 JS 自算（mediaStyle 内联定位），这里只留外观——不再用 inset:100% + contain，
   否则 letterbox 黑边会算进坐标映射（点边缘会偏）。 */
.rc-video { position: absolute; object-fit: fill; touch-action: none; background: #000; }
/* ===== 指针箭头（真实注入坐标）+ 独立悬浮的仿真鼠标控制器（2026-10-31 对标 UU） =====
   箭头 = 热点 = 注入坐标；控制器固定在右侧中部，只负责「拖/点/长按/滚」，
   两者分离 —— 控制器不跟着指针跑，指针就摸得到包括最底部任务栏在内的任何位置。 */
.rc-pointer { position: absolute; z-index: 21; pointer-events: none; filter: drop-shadow(0 1px 2px rgba(0,0,0,0.7)); }
.rc-vmctrl { position: absolute; right: 84px; top: 50%; transform: translateY(-50%); z-index: 24; width: 64px; padding: 8px 0 6px; border-radius: 18px; background: rgba(14,18,26,0.42); border: 1px solid rgba(255,255,255,0.16); backdrop-filter: blur(8px); box-shadow: 0 8px 24px rgba(0,0,0,0.42); display: flex; flex-direction: column; align-items: center; gap: 5px; touch-action: none; cursor: grab; transition: opacity 0.4s, background 0.2s, border-color 0.2s; user-select: none; -webkit-user-select: none; }
.rc-vmctrl.dim { opacity: 0.42; }
.rc-vmctrl.press { background: rgba(47,107,255,0.26); border-color: rgba(124,178,255,0.62); }
.rc-vm-icon { width: 26px; height: 36px; pointer-events: none; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.45)); }
.rc-vm-wheel { position: relative; width: 24px; height: 28px; border-radius: 8px; background: rgba(10,14,20,0.86); border: 1px solid rgba(255,255,255,0.18); cursor: ns-resize; overflow: hidden; touch-action: none; }
.rc-vm-wheel i { position: absolute; left: 2px; right: 2px; top: 32%; height: 36%; border-radius: 4px; background: rgba(150,185,240,0.75); transition: top 0.12s; }
.rc-vm-wheel.active i { background: rgba(190,215,255,0.95); }
.rc-vm-hint { font-size: 9px; line-height: 1; color: rgba(220,230,245,0.62); letter-spacing: 0.4px; pointer-events: none; white-space: nowrap; }
/* §4.2 精调切换：控制器底部小 chip，pointerdown.stop 不触发拖移 */
.rc-vm-prec { pointer-events: auto; font-size: 9px; line-height: 1; padding: 3px 6px; border-radius: 8px; color: rgba(220,230,245,0.78); background: rgba(10,14,20,0.55); border: 1px solid rgba(255,255,255,0.16); touch-action: none; user-select: none; }
.rc-vm-prec.on { color: #fff; background: rgba(47,107,255,0.5); border-color: rgba(124,178,255,0.8); }
/* §4.5 双手协同左栏：定位时从左侧滑入，两个拇指友好大按钮 */
.rc-dualhand { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); z-index: 25; display: flex; flex-direction: column; gap: 14px; }
.rc-dh-btn { width: 64px; height: 64px; border-radius: 50%; font-size: 14px; font-weight: 600; color: #eef3fb; background: rgba(14,18,26,0.55); border: 1px solid rgba(255,255,255,0.22); backdrop-filter: blur(8px); box-shadow: 0 6px 18px rgba(0,0,0,0.4); touch-action: none; user-select: none; -webkit-user-select: none; }
.rc-dh-btn:active { background: rgba(47,107,255,0.55); border-color: rgba(124,178,255,0.85); }
.rc-dh-btn.right { background: rgba(40,26,30,0.55); }
/* §4.2 方向杆（虚拟摇杆）：左下浮动，外圈=行程范围，内帽=推杆反馈。touch-action:none 防系统手势抢。 */
.rc-stick { position: absolute; left: 14px; bottom: 22px; width: 96px; height: 96px; border-radius: 50%; z-index: 24; display: flex; align-items: center; justify-content: center; background: rgba(10,14,20,0.42); border: 1px solid rgba(255,255,255,0.2); backdrop-filter: blur(6px); box-shadow: 0 6px 18px rgba(0,0,0,0.4); touch-action: none; user-select: none; -webkit-user-select: none; }
.rc-stick.on { background: rgba(12,18,28,0.62); border-color: rgba(124,178,255,0.7); }
.rc-stick-knob { width: 46px; height: 46px; border-radius: 50%; background: rgba(230,238,250,0.85); border: 1px solid rgba(17,24,34,0.5); box-shadow: 0 2px 8px rgba(0,0,0,0.45); transition: transform 0.04s linear; will-change: transform; pointer-events: none; }

/* ===== 侧栏工具栏（仅触屏控制端，2026-10-31 对标 UU）=====
   悬浮球删掉后入口固定贴右侧：图标 + 中文小字，纵向一排。
   按钮本身不浮在画面中间，挡不住要点的内容；桌面端没有这条栏。 */
.rc-sidebar { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); z-index: 26; display: flex; flex-direction: column; gap: 6px; padding: 6px; border-radius: 16px; background: rgba(12,16,22,0.42); border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(10px); box-shadow: 0 8px 26px rgba(0,0,0,0.42); }
.rc-sbtn { width: 52px; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 7px 0 6px; border: 0; border-radius: 11px; background: transparent; color: #cfd8e6; cursor: pointer; }
.rc-sbtn:active { background: rgba(255,255,255,0.14); }
.rc-sbtn.on { background: rgba(47,107,255,0.34); color: #fff; }
.rc-sbtn.danger { color: #ff9aa8; }
.rc-sbtn-ic { font-size: 17px; line-height: 1; }
.rc-sbtn-lb { font-size: 10.5px; line-height: 1.1; white-space: nowrap; }
/* 直通键盘隐藏 input（视觉上不可见，只为唤系统键盘收字符） */
.rc-kb-input { position: absolute; left: 0; bottom: 0; width: 1px; height: 1px; opacity: 0; border: 0; padding: 0; z-index: -1; }
.rc-tap-fx { position: absolute; z-index: 5; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; pointer-events: none; border: 2px solid rgba(124,178,255,0.95); box-shadow: 0 0 0 8px rgba(47,107,255,0.18); animation: rc-fx 0.36s ease-out forwards; }
.rc-auto-approve { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--yz-text-primary, #e8ebf2); line-height: 1.5; cursor: pointer; }
.rc-auto-approve input { width: 16px; height: 16px; flex: none; }
/* 图案锁九宫格设置（被连·本机页）：3×3 点阵 + 顺序号 + 清除/保存 */
.rc-host-line.is-pattern { align-items: flex-start; }
.rc-pattern-box { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: stretch; gap: 10px; }
.rc-pattern-grid { align-self: center; display: grid; grid-template-columns: repeat(3, 36px); grid-template-rows: repeat(3, 36px); gap: 6px; padding: 8px; border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; background: rgba(255,255,255,0.04); }
.rc-pattern-dot { width: 36px; height: 36px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.28); background: rgba(255,255,255,0.06); color: var(--yz-text-primary, #e8ebf2); font-size: 13px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.rc-pattern-dot.on { border-color: #6d8cff; background: rgba(109,140,255,0.32); color: #fff; }
.rc-pattern-side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.rc-pattern-seq { font-size: 12.5px; color: var(--yz-text-secondary, #9aa3b5); word-break: break-all; text-align: center; }
.rc-pattern-actions { display: flex; gap: 8px; }
.rc-pattern-actions .rc-btn { flex: 1; min-height: var(--ctl-h); }
.rc-tap-fx.right { border-color: rgba(255,196,120,0.95); box-shadow: 0 0 0 8px rgba(255,170,60,0.16); }
@keyframes rc-fx { from { opacity: 1; transform: scale(0.55); } to { opacity: 0; transform: scale(1.35); } }

/* 顶部状态胶囊：只留状态 + 显示器/画质，按钮统一收进右侧操作栏 */
.rc-topbar { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: 8px; padding: 10px 14px; padding-right: 60px; background: linear-gradient(to bottom, rgba(5,8,12,0.72), rgba(5,8,12,0)); transition: opacity 0.25s; z-index: 5; pointer-events: none; }
.rc-topbar > * { pointer-events: auto; }
/* 只读观看底栏：常驻、可恢复（不重连），与「点不动」区分开 */
.rc-readonly { position: absolute; left: 10px; right: 10px; bottom: 10px; z-index: 26; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: rgba(28,21,9,0.94); border: 1px solid rgba(240,163,58,0.45); backdrop-filter: blur(12px); }
.rc-ro-dot { width: 8px; height: 8px; border-radius: 50%; background: #f0a33a; box-shadow: 0 0 0 4px rgba(240,163,58,0.18); flex-shrink: 0; }
.rc-ro-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; font-size: 11.5px; color: #f4d9b0; line-height: 1.4; }
.rc-ro-text b { color: #ffce85; font-weight: 600; font-size: 12.5px; }
.rc-readonly button { border: 0; border-radius: 9px; padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer; background: #f0a33a; color: #1a1200; flex-shrink: 0; }
.rc-readonly button:disabled { opacity: .6; cursor: default; }
.rc-topbar.hidden { opacity: 0; pointer-events: none; }
.rc-topback { width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: rgba(20,26,34,0.78); border: 1px solid rgba(255,255,255,0.1); color: #e6eaf0; backdrop-filter: blur(10px); cursor: pointer; flex-shrink: 0; }
.rc-topback:hover { border-color: #4c8dff; color: #bcd2ff; }
.rc-dot { width: 7px; height: 7px; border-radius: 50%; background: #8a94a3; flex-shrink: 0; box-shadow: 0 0 0 3px rgba(138,148,163,0.16); }
.rc-dot.webrtc { background: #3ddc84; box-shadow: 0 0 0 3px rgba(61,220,132,0.18); }
.rc-dot.jpeg { background: #f5b74e; box-shadow: 0 0 0 3px rgba(245,183,78,0.18); }
.rc-status { font-size: 12px; color: #c7d2e0; flex: 1 1 auto; min-width: 42px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 2px rgba(0,0,0,0.6); }
.rc-tbtn { background: rgba(23,28,35,0.8); border: 1px solid #2a323e; color: inherit; border-radius: 8px; padding: 6px 12px; font-size: 13px; cursor: pointer; flex-shrink: 0; white-space: nowrap; }
.rc-tbtn:hover { border-color: #4c8dff; }
.rc-select { background: rgba(23,28,35,0.86); color: inherit; border: 1px solid #2a323e; border-radius: 8px; padding: 5px 8px; font-size: 13px; flex-shrink: 0; max-width: 30vw; }
.rc-select-disp { max-width: 44vw; min-width: 84px; }

/* 操作抽屉 */
/* 操作面板贴着触发按钮展开（2026-10-31 实报「点完按钮面板跑到屏幕中间，太远」）：
   桌面端从顶栏 ☰ 下方弹出，触屏端从侧栏「操作」左侧弹出。 */
.rc-sheet { position: absolute; right: 14px; top: 58px; width: min(340px, 80vw); max-height: calc(100vh - 120px); overflow-y: auto; background: rgba(16,21,28,0.94); border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 12px; z-index: 11; backdrop-filter: blur(18px); box-shadow: 0 18px 48px rgba(0,0,0,0.5); }
.rc-sheet.touch { right: 78px; top: 50%; transform: translateY(-50%); max-height: 76vh; }
.rc-sheet-head { display: flex; align-items: center; justify-content: space-between; font-size: 14px; font-weight: 600; margin-bottom: 10px; padding: 0 2px; }
.rc-sheet-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
/* §4.1 抽屉分组小标题（常用 / 显示·连接），把图标墙切成可扫读的两段 */
.rc-sheet-subhead { margin: 10px 2px 4px; font-size: 11px; font-weight: 600; color: rgba(205,214,226,0.72); letter-spacing: 0.3px; }
.rc-sheet-grid + .rc-sheet-subhead { margin-top: 12px; }
.rc-act { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 9px 2px; border-radius: 12px; border: none; background: rgba(255,255,255,0.05); color: #dbe3ee; font-size: 11px; cursor: pointer; transition: background 0.16s; }
.rc-act b { font-size: 18px; font-weight: 400; line-height: 1; }
.rc-act:hover { background: rgba(255,255,255,0.11); }
.rc-act.danger { color: #ff9aa8; }
.rc-sheet-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.07); }
/* 前置的显示器行（紧跟标题）：去掉顶部分隔线，标签加亮，让「切屏」读起来是第一动作 */
.rc-sheet-row-first { margin-top: 2px; padding-top: 2px; border-top: none; }
.rc-sheet-row-first .rc-sheet-label { color: #cdd6e2; font-weight: 600; }
.rc-sheet-label { font-size: 11px; color: #7f8b9b; }
.rc-chip { border: 1px solid rgba(255,255,255,0.12); background: transparent; color: #b9c2cf; border-radius: 999px; padding: 4px 10px; font-size: 11.5px; cursor: pointer; }
.rc-chip.active { background: rgba(47,107,255,0.85); border-color: transparent; color: #fff; }

/* 首帧等待层：黑屏时给出明确状态，并吃掉误触（此时画面还没有，点了也点不准） */
.rc-wait-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; z-index: 3; pointer-events: none; background: #000; text-align: center; padding: 24px; }
/* 播放兜底层：video 被自动播放策略暂停时显示（底层首帧作封面可见），点按手势 play */
.rc-play-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; z-index: 6; background: rgba(0,0,0,0.35); }
.rc-play-btn { width: 96px; height: 96px; border-radius: 50%; background: rgba(23,28,35,0.9); border: 2px solid #4c8dff; color: #e6eaf0; font-size: 40px; display: flex; align-items: center; justify-content: center; line-height: 1; padding-left: 8px; }
.rc-geo-overlay { position: absolute; left: 50%; bottom: 84px; transform: translateX(-50%); display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px 10px; max-width: 92%; padding: 10px 16px; border-radius: 10px; background: rgba(16,20,24,0.94); border: 1px solid #2a323e; color: #e6eaf0; font-size: 13px; z-index: 6; pointer-events: none; text-align: center; }
.rc-geo-sub { color: #8a94a3; font-size: 12px; }
.rc-diag { display: flex; flex-direction: column; gap: 6px; margin: 8px 0; }
.rc-diag-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
.rc-diag-row span { color: #8a94a3; white-space: nowrap; }
.rc-diag-row b { color: #e6eaf0; font-weight: 500; text-align: right; word-break: break-all; }


.rc-panel { position: absolute; left: 50%; transform: translateX(-50%); bottom: 24px; width: min(480px, 92%); background: #171c23; border: 1px solid #2a323e; border-radius: 12px; padding: 12px; z-index: 10; }
.rc-panel-wide { width: min(560px, 94%); }
.rc-panel-head { display: flex; align-items: center; justify-content: space-between; font-size: 14px; font-weight: 600; margin-bottom: 10px; }
.rc-panel-x { background: transparent; border: none; color: #8a94a3; cursor: pointer; font-size: 14px; }
.rc-panel-text { width: 100%; background: #10151b; border: 1px solid #2a323e; border-radius: 8px; color: inherit; padding: 8px 10px; font-size: 14px; resize: none; outline: none; box-sizing: border-box; }
.rc-panel-actions { display: flex; gap: 8px; margin-top: 8px; align-items: center; flex-wrap: wrap; }
.rc-panel-actions .rc-btn { padding: 7px 12px; }
.rc-busy { color: #8a94a3; font-size: 13px; }

.rc-file-drop { border: 1.5px dashed #2a323e; border-radius: 8px; padding: 14px; text-align: center; font-size: 13px; color: #8a94a3; cursor: pointer; margin-bottom: 10px; }
.rc-file-drop.over { border-color: #4c8dff; color: #9dc0ff; background: #16233a; }
.rc-file-list { max-height: 180px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
.rc-file-item { display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 4px 2px; }
.rc-file-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rc-file-size { color: #6d7684; font-size: 12px; flex-shrink: 0; }
.rc-file-empty { color: #6d7684; font-size: 13px; text-align: center; padding: 10px; }
.rc-file-item .rc-tbtn { padding: 3px 10px; font-size: 12px; }

.rc-drop-hint { position: absolute; inset: 12px; border: 2px dashed #4c8dff; border-radius: 14px; background: rgba(22, 35, 58, 0.72); display: flex; align-items: center; justify-content: center; font-size: 16px; color: #bcd2ff; z-index: 12; pointer-events: none; }

/* 扫码浮层（setup 阶段）：摄像头取景 + 原生/jsQR 解码 */
.rc-scan { position: fixed; inset: 0; background: rgba(8, 11, 15, 0.86); display: flex; align-items: center; justify-content: center; z-index: 200; padding: 16px; }
.rc-scan-box { width: min(440px, 100%); background: #171c23; border: 1px solid #2a323e; border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; align-items: center; }
.rc-scan-view { position: relative; width: 100%; max-width: 400px; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 10px; background: #000; }
.rc-scan-video { display: block; width: 100%; height: 100%; object-fit: cover; background: #000; }
.rc-scan-frame { position: absolute; inset: 17%; border: 2px solid rgba(255, 255, 255, 0.9); border-radius: 10px; box-shadow: 0 0 0 999px rgba(0, 0, 0, 0.42); pointer-events: none; }
.rc-scan-focus-mark { position: absolute; width: 30px; height: 30px; border: 2px solid #8be0b5; border-radius: 50%; transform: translate(-50%, -50%); pointer-events: none; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25); }
.rc-scan-focus-mark::after { content: ''; position: absolute; width: 4px; height: 4px; left: 50%; top: 50%; border-radius: 50%; background: #8be0b5; transform: translate(-50%, -50%); }
.rc-scan-tip { font-size: 13px; color: #8a94a3; text-align: center; }
.rc-scan-err { font-size: 12.5px; color: #f0b6c2; line-height: 1.6; text-align: center; }

/* ===== 移动端（Android 壳）远程控制页：配置页 4 个页签 + 会话 HUD 统一重排 =====
   铁律（mobile-design skill）：`.platform-mobile` 专属规则独立成块，不进 @media；
   不使用 `:has()` 串联合法选择器；高频触控目标 ≥44px；内容交给页面滚动。 */
.platform-mobile .rc-page { background: #0f141a; color: #e8edf5; }
.platform-mobile .rc-setup {
  align-items: stretch;
  justify-content: flex-start;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 0;
}
.platform-mobile .rc-card {
  width: 100%;
  max-width: none;
  min-height: 100%;
  box-sizing: border-box;
  padding: calc(10px + env(safe-area-inset-top, 0px)) 16px calc(28px + env(safe-area-inset-bottom, 0px));
  gap: 12px;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.platform-mobile .rc-brand-row { align-items: center; gap: 12px; margin-bottom: 2px; }
.platform-mobile .rc-brand { flex: 1; min-width: 0; margin-bottom: 0; gap: 3px; }
.platform-mobile .rc-logo { font-size: 19px; line-height: 1.25; }
.platform-mobile .rc-sub { font-size: 12px; line-height: 1.45; color: #8a94a3; }
.platform-mobile .rc-close {
  flex: none;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 14px;
  background: #171c23;
  border-color: #262d38;
  color: #c7d2e0;
}
/* 4 页签：等宽 44px 触控高度，滚动时吸顶，不换行不截断 */
.platform-mobile .rc-tabs {
  position: sticky;
  top: env(safe-area-inset-top, 0px);
  z-index: 6;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin: 0 0 2px;
  padding: 4px;
  border-color: #262d38;
  border-radius: 14px;
  background: #171c23;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
}
.platform-mobile .rc-tab {
  min-width: 0;
  min-height: 44px;
  padding: 0 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.15;
  white-space: nowrap;
  letter-spacing: 0;
}
.platform-mobile .rc-tab.active { background: #2f6bff; color: #fff; font-weight: 600; }
.platform-mobile .rc-pane { gap: 12px; }
.platform-mobile .rc-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid #242c36;
  border-radius: 16px;
  background: #171c23;
}
.platform-mobile .rc-group-title { margin: 0; font-size: 12.5px; color: #9aa6b6; }
.platform-mobile .rc-label { margin-top: 0; font-size: 12.5px; font-weight: 600; color: #b7c3d2; }
.platform-mobile .rc-input,
.platform-mobile .rc-host-ipsel {
  box-sizing: border-box;
  width: 100%;
  min-height: 46px;
  padding: 10px 14px;
  border-color: #303a47;
  border-radius: 12px;
  background: #0f141a;
  color: #eef2f8;
  font-size: 16px;
}
.platform-mobile .rc-input::placeholder { color: #6f7b8b; }
.platform-mobile .rc-peer-sel { min-height: 44px; padding: 10px 12px; font-size: 14px; border-radius: 12px; }
.platform-mobile .rc-code {
  min-height: 50px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 18px;
  letter-spacing: 3px;
  text-align: left;
}
.platform-mobile .rc-btn {
  width: 100%;
  min-height: 46px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.2;
}
.platform-mobile .rc-btn-sm { width: auto; min-height: 44px; padding: 0 14px; font-size: 13px; flex: none; }
.platform-mobile .rc-hint { font-size: 12.5px; line-height: 1.65; color: #7f8b9b; }
.platform-mobile .rc-pane > .rc-hint { margin: 0 2px; }
.platform-mobile .rc-assist-row { flex-direction: column; align-items: stretch; gap: 8px; }
.platform-mobile .rc-assist-row .rc-input { width: 100%; }
.platform-mobile .rc-assist-row .rc-btn { flex: none; width: 100%; }

/* 同账号设备页签 */
.platform-mobile .rc-dev-head { gap: 8px; margin: 0; padding: 0 2px; }
.platform-mobile .rc-dev-summary { flex-wrap: wrap; gap: 6px; font-size: 13px; }
.platform-mobile .rc-dev-summary strong { font-size: 15px; }
.platform-mobile .rc-dev-count { font-size: 12.5px; }
.platform-mobile .rc-dev-grid { gap: 10px; }
.platform-mobile .rc-dev-card {
  min-height: 76px;
  padding: 14px;
  gap: 12px;
  border-color: #2a323e;
  border-radius: 16px;
  background: linear-gradient(180deg, #1a212b, #161c24);
}
.platform-mobile .rc-dev-card-icon { width: 46px; height: 46px; border-radius: 14px; }
.platform-mobile .rc-dev-card-name { font-size: 15px; }
.platform-mobile .rc-dev-card-meta { font-size: 12.5px; }
.platform-mobile .rc-dev-card-action { padding: 9px 12px; border-radius: 10px; font-size: 13px; }
.platform-mobile .rc-dev-empty { padding: 30px 8px 12px; gap: 10px; }
.platform-mobile .rc-dev-empty-icon { width: 60px; height: 60px; border-radius: 18px; }
.platform-mobile .rc-dev-empty strong { font-size: 16px; }
.platform-mobile .rc-dev-empty span { max-width: 300px; font-size: 13px; line-height: 1.7; }
.platform-mobile .rc-dev-empty .rc-btn { width: 100%; max-width: 240px; margin-top: 8px; }

/* 被连 · 本机页签：每行变卡片，长文本/授权码/图案锁不再挤成一条 */
.platform-mobile .rc-host-qr { padding: 4px 0 2px; }
.platform-mobile .rc-host-qr img { width: min(64vw, 230px); height: auto; aspect-ratio: 1 / 1; padding: 10px; border-radius: 16px; }
.platform-mobile .rc-host-line {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid #252e39;
  border-radius: 14px;
  background: #171c23;
  font-size: 14px;
}
.platform-mobile .rc-host-line.is-pattern { align-items: stretch; }
.platform-mobile .rc-k2 { width: auto; font-size: 12px; color: #8b96a6; }
.platform-mobile .rc-host-code { font-size: 24px; letter-spacing: 4px; line-height: 1.3; text-align: left; word-break: break-all; user-select: all; }
.platform-mobile .rc-host-addr { font-size: 14px; line-height: 1.5; word-break: break-all; }
.platform-mobile .rc-host-mode { font-size: 13.5px; line-height: 1.5; color: #c7d2e0; }
.platform-mobile .rc-pin-row { width: 100%; gap: 8px; }
.platform-mobile .rc-pin-row .rc-btn { flex: none; width: auto; min-width: 84px; padding: 0 14px; }
.platform-mobile .rc-auto-approve { min-height: 44px; align-items: flex-start; padding: 2px 0; font-size: 13px; line-height: 1.55; }
.platform-mobile .rc-auto-approve input { width: 20px; height: 20px; margin-top: 1px; }
.platform-mobile .rc-pattern-box { width: 100%; align-items: stretch; gap: 12px; }
.platform-mobile .rc-pattern-grid {
  grid-template-columns: repeat(3, 44px);
  grid-template-rows: repeat(3, 44px);
  gap: 8px;
  padding: 10px;
  border-radius: 16px;
}
.platform-mobile .rc-pattern-dot { width: 44px; height: 44px; font-size: 15px; }
.platform-mobile .rc-pattern-seq { font-size: 13px; text-align: center; }
.platform-mobile .rc-pattern-actions .rc-btn { min-height: 44px; }
.platform-mobile .rc-host-actions { flex-direction: column; gap: 8px; margin-top: 2px; }
.platform-mobile .rc-host-actions .rc-btn { flex: none; width: 100%; min-width: 0; }

/* 结束 / 等待确认 / 扫码浮层 */
.platform-mobile .rc-end-reason { padding: 12px 14px; border-radius: 12px; font-size: 13.5px; }
.platform-mobile .rc-waiting { padding: 40px 0 16px; gap: 12px; }
.platform-mobile .rc-wait-title { font-size: 16px; }
.platform-mobile .rc-wait-sub { font-size: 13px; line-height: 1.6; }
.platform-mobile .rc-scan { padding: 12px; }
.platform-mobile .rc-scan-box { padding: 14px; gap: 12px; border-radius: 18px; }
.platform-mobile .rc-scan-box .rc-btn { width: 100%; }
.platform-mobile .rc-scan-tip { font-size: 13px; line-height: 1.55; }

/* 会话中 HUD：操作抽屉改底部表格，侧栏/顶栏/面板全部满足 44px 触控 */
.platform-mobile .rc-sheet,
.platform-mobile .rc-sheet.touch {
  left: 8px;
  right: 8px;
  top: auto;
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  transform: none;
  width: auto;
  max-height: 68vh;
  padding: 14px;
  border-radius: 20px;
  background: rgba(16, 21, 28, 0.97);
  box-shadow: 0 -10px 36px rgba(0, 0, 0, 0.5);
  z-index: 28;
}
.platform-mobile .rc-sheet-head { margin-bottom: 8px; padding: 0; font-size: 16px; }
.platform-mobile .rc-panel-x {
  width: 44px;
  height: 44px;
  margin: -6px -8px -6px 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  font-size: 16px;
}
.platform-mobile .rc-sheet-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.platform-mobile .rc-act { min-height: 64px; padding: 10px 4px; gap: 5px; border-radius: 14px; font-size: 12px; }
.platform-mobile .rc-act b { font-size: 20px; }
.platform-mobile .rc-sheet-subhead { margin: 12px 2px 6px; font-size: 12px; }
.platform-mobile .rc-sheet-row { gap: 8px; margin-top: 10px; padding-top: 10px; }
.platform-mobile .rc-sheet-label { width: 100%; margin-bottom: 2px; font-size: 12px; }
.platform-mobile .rc-chip {
  min-height: 44px;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
}
.platform-mobile .rc-sidebar { right: 6px; gap: 4px; padding: 5px; border-radius: 16px; }
.platform-mobile .rc-sbtn { width: 54px; min-height: 48px; padding: 6px 0; justify-content: center; border-radius: 12px; }
.platform-mobile .rc-sbtn-ic { font-size: 18px; }
.platform-mobile .rc-sbtn-lb { font-size: 10px; }
.platform-mobile .rc-topbar { padding: 8px 10px; gap: 6px; padding-right: 56px; }
.platform-mobile .rc-topback { width: 44px; height: 44px; }
.platform-mobile .rc-select { min-height: 40px; padding: 6px 8px; font-size: 12.5px; }
.platform-mobile .rc-status { min-width: 0; font-size: 12px; }
.platform-mobile .rc-readonly {
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  padding: 10px 12px;
  border-radius: 16px;
}
.platform-mobile .rc-readonly button { min-height: 44px; padding: 0 16px; font-size: 13px; }
.platform-mobile .rc-panel,
.platform-mobile .rc-panel-wide {
  left: 8px;
  right: 8px;
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  width: auto;
  max-height: 78vh;
  overflow-y: auto;
  transform: none;
  padding: 14px;
  border-radius: 20px;
  z-index: 30;
}
.platform-mobile .rc-panel-head { margin-bottom: 10px; font-size: 16px; }
.platform-mobile .rc-panel-text { min-height: 110px; padding: 10px 12px; border-radius: 12px; font-size: 16px; }
.platform-mobile .rc-panel-actions { gap: 8px; margin-top: 10px; }
.platform-mobile .rc-panel-actions .rc-btn { flex: 1 1 140px; min-height: 44px; }
.platform-mobile .rc-file-drop { padding: 18px 12px; border-radius: 14px; font-size: 14px; }
.platform-mobile .rc-file-item { padding: 8px 2px; font-size: 13.5px; }
.platform-mobile .rc-file-item .rc-tbtn { min-height: 44px; padding: 0 14px; border-radius: 10px; }
.platform-mobile .rc-geo-overlay { bottom: calc(84px + env(safe-area-inset-bottom, 0px)); padding: 10px 14px; font-size: 13px; }
.platform-mobile .rc-vmctrl { right: 70px; width: 68px; padding: 8px 0 6px; gap: 6px; }
.platform-mobile .rc-vm-wheel { width: 32px; height: 38px; }
.platform-mobile .rc-vm-prec { min-height: 36px; padding: 0 8px; font-size: 10.5px; }
.platform-mobile .rc-play-btn { width: 84px; height: 84px; font-size: 34px; }

/* ===== 2026-12-28 手机控手机入口重做：控制设备 / 连接码 / 本机被控三页签 + 一键授权 ===== */
.platform-mobile .rc-tabs-mobile { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.platform-mobile .rc-m-entry-hero {
  display: flex; flex-direction: column; gap: 5px; padding: 14px 16px; border-radius: 16px;
  border: 1px solid #2a323e; background: linear-gradient(135deg, #17233b, #141b26);
}
.platform-mobile .rc-m-entry-kicker { font-size: 11.5px; font-weight: 700; color: #7ea6ff; letter-spacing: 0.4px; }
.platform-mobile .rc-m-entry-hero strong { font-size: 18px; color: #f3f6fb; }
.platform-mobile .rc-m-entry-hero span:last-child { font-size: 12.5px; line-height: 1.6; color: #8f9bad; }
.platform-mobile .rc-m-other-links { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px; }
.platform-mobile .rc-m-other-links .rc-btn { width: 100%; min-height: 44px; padding: 0 8px; font-size: 12.5px; }
.platform-mobile .rc-control-assist { order: 1; }
.platform-mobile .rc-control-lan { order: 2; }
.platform-mobile .rc-m-host-hero {
  display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 16px;
  border: 1px solid #2a323e; background: #171c23;
}
.platform-mobile .rc-m-host-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.platform-mobile .rc-m-host-head-left, .platform-mobile .rc-m-host-head > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.platform-mobile .rc-m-host-head strong { font-size: 16px; color: #f3f6fb; }
.platform-mobile .rc-m-host-head span { font-size: 12px; color: #8b96a6; }
.platform-mobile .rc-m-badge {
  flex: none; padding: 5px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700;
  background: #2a323e; color: #c7d2e0;
}
.platform-mobile .rc-m-badge.ok { background: rgba(52, 199, 123, 0.18); color: #6fe3aa; }
.platform-mobile .rc-m-badge.wait { background: rgba(240, 168, 75, 0.18); color: #f3bf78; }
.platform-mobile .rc-m-badge.off { background: #232a34; color: #7f8b9b; }
.platform-mobile .rc-m-steps { display: flex; flex-direction: column; gap: 8px; }
.platform-mobile .rc-m-step {
  display: flex; align-items: center; gap: 10px; min-height: 54px; padding: 8px 10px;
  border-radius: 12px; border: 1px solid #242c36; background: #11161d;
}
.platform-mobile .rc-m-step.ok { border-color: rgba(52, 199, 123, 0.32); }
.platform-mobile .rc-m-step-dot {
  width: 24px; height: 24px; flex: none; border-radius: 50%; display: inline-flex;
  align-items: center; justify-content: center; font-size: 12px; font-weight: 700;
  color: #b7c3d2; background: #26303c;
}
.platform-mobile .rc-m-step.ok .rc-m-step-dot { background: #1f7a55; color: #fff; }
.platform-mobile .rc-m-step-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.platform-mobile .rc-m-step-main b { font-size: 13.5px; color: #eef2f8; }
.platform-mobile .rc-m-step-main small { font-size: 11.5px; line-height: 1.4; color: #8b96a6; }
.platform-mobile .rc-mini-btn {
  flex: none; min-height: 44px; padding: 0 11px; border-radius: 10px; border: 1px solid #344050;
  background: #202a36; color: #dfe8f5; font-size: 12px; font-weight: 600;
}
.platform-mobile .rc-m-code-line {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 12px;
  background: #11161d; border: 1px solid #242c36;
}
.platform-mobile .rc-m-code-line span { font-size: 12px; color: #8b96a6; }
.platform-mobile .rc-m-code-line code { flex: 1; min-width: 0; font-size: 19px; font-weight: 700; letter-spacing: 3px; color: #f3f6fb; word-break: break-all; }
.platform-mobile .rc-m-host-primary-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.platform-mobile .rc-m-host-primary-row .rc-btn { width: 100%; min-height: 46px; padding: 0 8px; font-size: 13.5px; }
.platform-mobile .rc-m-advanced { border: 1px solid #242c36; border-radius: 14px; background: #171c23; padding: 0 12px; }
.platform-mobile .rc-m-advanced > summary { min-height: 48px; display: flex; align-items: center; font-size: 13px; font-weight: 600; color: #b7c3d2; cursor: pointer; }
.platform-mobile .rc-m-advanced[open] { padding-bottom: 12px; }
.platform-mobile .rc-m-advanced .rc-host-line { margin-top: 8px; }
.platform-mobile .rc-m-received { display: flex; flex-direction: column; gap: 6px; padding: 12px; border-radius: 14px; border: 1px solid #242c36; background: #171c23; }
.platform-mobile .rc-m-received-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.platform-mobile .rc-m-received-head strong { font-size: 13.5px; color: #eef2f8; }
.platform-mobile .rc-m-received .rc-file-item { display: flex; align-items: center; gap: 8px; }
.platform-mobile .rc-m-received .rc-file-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 手机被控会话：去掉桌面鼠标浮层，专用底部操作栏 + 预留不遮画面 */
.rc-page.is-phone-host .rc-stage,
.rc-stage.is-phone-host { bottom: calc(58px + env(safe-area-inset-bottom, 0px)); }
.rc-page.is-phone-host .rc-topbar { display: none; }
.platform-mobile .rc-sidebar.is-phone-host { display: none; }
.rc-phone-dock {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40;
  display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px; padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  background: rgba(14, 19, 26, 0.98); border-top: 1px solid #2b3442;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.35);
}
.rc-phone-dock button {
  min-height: 46px; padding: 4px 2px; border: 0; border-radius: 10px; background: transparent;
  color: #cfd8e6; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
}
.rc-phone-dock button:active { background: rgba(255, 255, 255, 0.12); }
.rc-phone-dock button.on { color: #fff; background: rgba(47, 107, 255, 0.34); }
.rc-phone-dock b { font-size: 18px; line-height: 1; font-weight: 600; }
.rc-phone-dock span { font-size: 10.5px; line-height: 1.1; }
.rc-sheet-status { margin-left: 6px; font-size: 11.5px; font-weight: 400; color: #8f9bad; }
</style>
