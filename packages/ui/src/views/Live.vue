<template>
  <div class="page live-page">
    <header class="page-header">
      <div>
        <h2 class="page-title">直播模式</h2>
        <div class="page-sub">{{ livePageSubtitle }}</div>
      </div>
      <div class="header-actions">
        <span class="live-status" :class="{ 'live-status--on': live }">
          <i />{{ statusText }}
        </span>
        <el-button v-if="live" :icon="recording ? VideoPause : VideoCamera" @click="toggleRecord">
          {{ recording ? `停止录制 ${recElapsed}` : '录制' }}
        </el-button>
        <el-button v-if="live" :type="streaming ? 'danger' : 'default'" :icon="Promotion" @click="toggleStream">
          {{ streaming ? '停止推流' : '推流' }}
        </el-button>
        <el-button v-if="!live" type="primary" :icon="VideoPlay" @click="onStart">开播</el-button>
        <el-button v-else type="danger" :icon="VideoPause" @click="onStop">下播</el-button>
      </div>
    </header>

    <div class="live-layout">
      <section class="live-stage-wrap">
        <div class="live-stage" ref="stageEl" :data-live="live ? '1' : '0'" :data-scene="liveStore.scene">
          <div class="live-bg" />

          <div v-if="maskOn && isCaptureScene" class="live-mask" />

          <div v-if="isCaptureScene" class="live-capture">
            <img
              v-if="liveStore.scene === 'game-pip' && gameMode === 'cdp' && gameFrame"
              class="live-capture__video"
              :src="gameFrame"
              alt=""
            />
            <video v-else ref="captureVideo" class="live-capture__video" autoplay muted playsinline />
            <div v-if="liveStore.scene === 'game-pip' && gameMode === 'cdp' ? !gameFrame : !capturing" class="live-capture__empty">
              {{ liveStore.scene === 'game-pip' && gameMode === 'cdp' ? '先在浏览器页打开游戏，再点「开始画面」' : '选择窗口后点「开始采集」' }}
            </div>
          </div>

          <div class="live-badges">
            <span v-if="live" class="live-tag live-tag--on"><i />直播中</span>
            <span v-if="recording" class="live-tag live-tag--rec"><i />REC {{ recElapsed }}</span>
            <span v-if="streaming" class="live-tag live-tag--on"><i />推流中</span>
            <span class="live-tag">AI 生成</span>
          </div>

          <div v-if="showPet" class="live-performer-slot live-slot--pet">
            <PetPerformer
              :state="petState"
              :action="action"
              :pack="pack"
              :renderer="renderer"
              :scale="scale"
              :active="visible"
              :visible="visible"
            />
          </div>
          <div v-if="showAvatar" class="live-performer-slot live-slot--avatar">
            <AvatarPerformer
              :vrm-id="avatarId"
              :expression="avatarExpression"
              :speaking="ttsSpeaking"
              :active="visible"
              :visible="visible"
            />
          </div>

          <DanmakuGame
            v-if="liveStore.scene === 'danmaku-game' && !studioTemplateId"
            ref="gameRef"
            :active="visible"
            @say="onGameSay"
          />
          <LiveStudioGame
            v-else-if="liveStore.scene === 'danmaku-game' && studioTemplateId"
            ref="studioGameRef"
            :template-id="studioTemplateId"
            :active="visible"
          />

          <div class="live-danmaku">
            <span
              v-for="item in flyingDanmaku"
              :key="item.id"
              class="live-dm"
              :style="{ top: item.lane * 11 + 8 + '%' }"
            >{{ item.text }}</span>
          </div>

          <Transition name="live-caption-fade">
            <div v-if="caption" class="live-caption">
              <span class="live-caption__who">{{ performerName }}</span>
              <span class="live-caption__text">{{ caption }}</span>
            </div>
          </Transition>

          <div v-if="!live" class="live-offline">
            <div class="live-offline__title">未开播</div>
            <div class="live-offline__sub">开播后这块画布就是推送画面</div>
          </div>
        </div>
        <div class="live-stage-meta">9:16 · {{ sceneLabel(liveStore.scene) }}</div>
      </section>

      <aside class="live-panel">
        <div class="live-card">
          <div class="live-card__title">直播模式</div>
          <div class="live-modes" role="group" aria-label="直播模式">
            <button
              v-for="m in LIVE_MODES"
              :key="m.key"
              type="button"
              class="live-mode"
              :class="{ active: activeLiveMode.key === m.key }"
              :aria-pressed="activeLiveMode.key === m.key"
              @click="pickLiveMode(m.key)"
            >
              <component :is="LIVE_MODE_ICONS[m.key]" :size="16" />
              <span>
                <strong>{{ m.label }}</strong>
                <small>{{ m.desc }}</small>
              </span>
            </button>
          </div>
        </div>

        <div class="live-card">
          <div class="live-card__title">画面场景</div>
          <div class="live-scenes">
            <button
              v-for="s in modeScenes"
              :key="s.key"
              type="button"
              class="live-scene-btn"
              :class="{ active: liveStore.scene === s.key }"
              :disabled="s.disabled"
              :title="s.hint || ''"
              @click="pickScene(s.key)"
            >{{ s.label }}</button>
          </div>
          <div v-if="pendingScenesHint" class="live-hint">{{ pendingScenesHint }}</div>
        </div>

        <div class="live-card live-readiness" aria-live="polite">
          <div class="live-readiness__head">
            <div>
              <div class="live-card__title">开播接入检查</div>
              <div class="live-readiness__summary">{{ readinessSummary }}</div>
            </div>
            <span class="live-readiness__badge" :class="{ 'is-ready': canStartRealLive }">
              {{ canStartRealLive ? '已就绪' : '待配置' }}
            </span>
          </div>
          <ul class="live-readiness__list">
            <li v-for="item in readinessItems" :key="item.key">
              <span class="live-readiness__dot" :class="{ 'is-ready': item.ready, 'is-warn': item.warn }" />
              <div>
                <strong>{{ item.label }}</strong>
                <small>{{ item.detail }}</small>
              </div>
            </li>
          </ul>
          <div v-if="live" class="live-readiness__runtime">
            官方评论：{{ OFFICIAL_TASK_TEXT[officialState?.taskStatus || 'idle'] }}
            <span v-if="officialState?.lastError" class="live-hint--err"> · {{ officialState.lastError }}</span>
          </div>
          <div class="live-readiness__automation">
            <label>
              <el-switch v-model="autoOfficialOnStart" size="small" @change="saveLiveAutomation" />
              <span>自动评论</span>
            </label>
            <label>
              <el-switch v-model="autoStreamOnStart" size="small" @change="saveLiveAutomation" />
              <span>自动推流</span>
            </label>
          </div>
          <div class="live-readiness__actions">
            <el-button size="small" type="primary" :disabled="live" @click="handleReadinessAction">
              {{ readinessActionText }}
            </el-button>
            <el-button v-if="!officialState?.configured" size="small" @click="openOfficialSource">
              去配置官方接入
            </el-button>
          </div>
          <div class="live-hint live-readiness__note">
            扫码登录只完成账号身份；抖音直播评论还需要开放平台直播玩法授权和公网回调，配置一次后即可一键开播。
          </div>
        </div>

        <div class="live-card">
          <div class="live-card__title">状态</div>
          <div class="live-kv"><span>直播</span><b>{{ statusText }}</b></div>
          <div class="live-kv"><span>推流</span><b>{{ streamText }}</b></div>
          <div class="live-kv"><span>阶段</span><b>{{ phaseText }}</b></div>
          <div class="live-kv"><span>字幕来源</span><b>{{ sourceText }}</b></div>
        </div>

        <div v-if="liveStore.scene === 'danmaku-game'" class="live-card">
          <div class="live-card__title">弹幕游戏</div>
          <div class="live-game-modes">
            <button
              v-for="m in gameModeList"
              :key="m.key"
              type="button"
              class="live-game-mode"
              :class="{ active: !studioTemplateId && gameModeKey === m.key }"
              @click="gamePickMode(m.key)"
            >
              <span>内置</span>
              <strong>{{ m.name }}</strong>
            </button>
          </div>
          <div v-if="liveStudioTemplates.length" class="live-studio-head">
            <span>工作室互动</span>
            <small>{{ liveStudioTemplates.length }} 个可直接开播</small>
          </div>
          <div v-if="liveStudioTemplates.length" class="live-game-modes is-studio">
            <button
              v-for="tpl in liveStudioTemplates"
              :key="tpl.id"
              type="button"
              class="live-game-mode is-studio"
              :class="{ active: studioTemplateId === tpl.id, 'is-3d': studioTemplate3d(tpl) }"
              @click="gamePickStudioTemplate(tpl)"
            >
              <span>{{ studioTemplate3d(tpl) ? '3D 直播' : '互动模板' }}</span>
              <strong>{{ tpl.title }}</strong>
            </button>
          </div>
          <div class="live-host-head">
            <strong>主播操作</strong>
            <span>快捷键 1 / 2 / G / R</span>
          </div>
          <div class="live-host-grid">
            <el-button @click="gameComment('1', '左方测试')"><kbd>1</kbd>加入左方</el-button>
            <el-button @click="gameComment('2', '右方测试')"><kbd>2</kbd>加入右方</el-button>
            <el-button type="primary" @click="gameGift('super')"><kbd>G</kbd>超级空投 +24</el-button>
            <el-button @click="gameReset"><kbd>R</kbd>重开一局</el-button>
          </div>
          <details class="live-host-more">
            <summary>更多互动</summary>
            <div class="live-actions">
              <el-button size="small" @click="gameGift('fairy')">仙女棒 +2</el-button>
              <el-button size="small" @click="gameGift('donut')">甜甜圈 +8</el-button>
              <el-button size="small" @click="gameGift('battery')">能量电池 +12</el-button>
              <el-button size="small" @click="gameComment(activeDemoKeyword, '关键词测试')">
                关键词「{{ activeDemoKeyword }}」
              </el-button>
            </div>
          </details>
          <div class="live-hint">{{ activeGameHint }}</div>
        </div>

        <div v-if="isCaptureScene" class="live-card">
          <div class="live-card__title">直播工作区</div>
          <el-radio-group v-if="liveStore.scene === 'game-pip'" v-model="gameMode" size="small">
            <el-radio-button value="window">窗口采集</el-radio-button>
            <el-radio-button value="cdp">浏览器帧流</el-radio-button>
          </el-radio-group>

          <template v-if="liveStore.scene === 'game-pip' && gameMode === 'cdp'">
            <div class="live-actions">
              <el-button size="small" type="primary" @click="toggleGameFrames">
                {{ gameCasting ? '停止画面' : '开始画面' }}
              </el-button>
            </div>
            <div v-if="gameError" class="live-hint live-hint--err">{{ gameError }}</div>
            <div v-else class="live-hint">
              采应用内浏览器当前页（与智能体操作同一页），延迟更低、窗口被遮挡也不影响
            </div>
          </template>

          <template v-else>
            <div class="live-actions">
              <el-button size="small" :disabled="!chat.currentConvId" @click="openWorkspace">打开任务执行窗</el-button>
              <el-button size="small" @click="refreshSources">刷新列表</el-button>
            </div>
            <el-select v-model="captureSourceId" size="small" class="live-select" placeholder="选择要播的窗口">
              <el-option v-for="s in captureSources" :key="s.id" :label="sourceLabel(s)" :value="s.id" />
            </el-select>
            <div class="live-actions">
              <el-button size="small" type="primary" :disabled="!captureSourceId" @click="toggleCapture">
                {{ capturing ? '停止采集' : '开始采集' }}
              </el-button>
            </div>
            <div v-if="captureError" class="live-hint live-hint--err">{{ captureError }}</div>
            <div v-if="captureWarning" class="live-hint live-hint--warn">{{ captureWarning }}</div>
            <div v-else class="live-hint">任务执行窗不含会话列表与文件路径，优先选它</div>
          </template>

          <div class="live-voice-row">
            <el-switch v-model="maskOn" size="small" />
            <span class="live-hint">隐私遮罩（盖住左侧）</span>
          </div>
        </div>

        <div class="live-card">
          <div class="live-card__title">形象</div>

          <div v-if="showAvatar" class="live-field">
            <span class="live-field__label">虚拟人</span>
            <el-select v-model="avatarId" size="small" class="live-select" placeholder="选择模型">
              <el-option v-for="v in PET_BUILTIN_VRMS" :key="v.id" :label="v.name" :value="v.id" />
            </el-select>
          </div>

          <template v-if="showPet">
            <div class="live-field">
              <span class="live-field__label">宠物</span>
              <el-radio-group v-model="renderer" size="small" class="live-field__control">
                <el-radio-button value="2d">2D 精灵</el-radio-button>
                <el-radio-button value="3d">3D 模型</el-radio-button>
              </el-radio-group>
            </div>
            <div v-if="renderer === '2d'" class="live-field">
              <span class="live-field__label" />
              <el-select v-model="pack" size="small" class="live-select" placeholder="选择精灵">
                <el-option v-for="p in PET_PACKS" :key="p.id" :label="p.label" :value="p.id" />
              </el-select>
            </div>
            <div class="live-slider">
              <span>大小</span>
              <el-slider v-model="scale" :min="1.2" :max="2.6" :step="0.1" size="small" />
            </div>
          </template>

          <div v-if="!showAvatar && !showPet" class="live-hint">该场景不显示主播形象</div>
        </div>

        <div class="live-card">
          <div class="live-card__title">语音</div>
          <div class="live-voice-row">
            <el-switch v-model="ttsEnabled" size="small" />
            <span class="live-hint">播报字幕</span>
            <span v-if="ttsSpeaking" class="live-voice-state">念话中</span>
          </div>
          <el-select
            v-if="voicePacks.length"
            v-model="voicePackId"
            size="small"
            class="live-select"
            placeholder="选择语音包"
          >
            <el-option v-for="p in voicePacks" :key="p.id" :label="p.name" :value="p.id" />
          </el-select>
          <div v-if="ttsVoices.length" class="live-voice-row">
            <el-select
              v-model="ttsVoice"
              size="small"
              class="live-select"
              placeholder="音色（默认自动）"
              @change="setTtsVoice"
            >
              <el-option
                v-for="v in ttsVoices"
                :key="v.name"
                :label="v.display"
                :value="v.name"
              />
            </el-select>
          </div>
          <div v-if="!voicePacks.length" class="live-hint">未安装本地语音包（到 设置 → 语音包 可下载），播报优先走模型层/Edge 在线（需联网）</div>
          <div v-if="ttsEngine === 'system'" class="live-hint live-hint--warn">当前是系统离线语音，机械感较重：在上方选个音色，或到 设置 → 语音包 装本地包</div>
          <div class="live-voice-row">
            <span class="live-hint">语速</span>
            <el-slider
              v-model="ttsRate"
              size="small"
              class="live-rate"
              :min="-10"
              :max="10"
              :step="1"
              :show-tooltip="false"
              @change="setTtsRate"
            />
            <span class="live-hint">{{ ttsRate > 0 ? `+${ttsRate}` : ttsRate }}</span>
          </div>
          <div v-if="ttsEngine" class="live-hint">当前引擎：{{ TTS_ENGINE_LABEL[ttsEngine] || ttsEngine }}</div>
          <div v-if="ttsError" class="live-hint live-hint--err">{{ ttsError }}</div>
        </div>

        <div class="live-card">
          <div class="live-card__title">弹幕源</div>
          <el-select v-model="sourceKind" size="small" class="live-select" :disabled="sourceBusy" @change="onSourceKind">
            <el-option label="关闭" value="off" />
            <el-option label="模拟弹幕流" value="replay" />
            <el-option label="抖音开放平台（官方回调）" value="douyin-official" />
            <el-option label="快手开放平台（暂无实时评论接口）" value="kuaishou-official" disabled />
            <el-option label="抖音网页兼容抓取" value="douyin" />
            <el-option label="快手网页兼容抓取" value="kuaishou" />
          </el-select>
          <div v-if="sourceKind === 'douyin-official'" class="live-official-source">
            <div class="live-hint">
              先让直播间挂载该直播玩法，再启动评论推送。凭据加密保存在本机，Secret 不会回显。
            </div>
            <el-input
              v-model="douyinAppId"
              size="small"
              placeholder="直播玩法 AppID（tt...）"
              :disabled="officialBusy"
            />
            <el-input
              v-model="douyinRoomId"
              size="small"
              placeholder="直播间 ID 或直播间链接"
              :disabled="officialBusy"
            />
            <el-input
              v-model="douyinAppSecret"
              size="small"
              type="password"
              show-password
              :placeholder="officialState?.hasAppSecret ? 'App Secret 已保存，留空不修改' : '直播玩法 App Secret'"
              :disabled="officialBusy"
            />
            <el-input
              v-model="douyinPushSecret"
              size="small"
              type="password"
              show-password
              :placeholder="officialState?.hasPushSecret ? '推送签名 Secret 已保存，留空不修改' : '数据推送签名 Secret'"
              :disabled="officialBusy"
            />
            <div class="live-hint">
              回调路径：<code>{{ officialState?.callbackPath || '/api/live/webhooks/douyin' }}</code>
              ，需在开放平台配置为公网 HTTPS 地址。
            </div>
            <div class="live-actions">
              <el-button size="small" :loading="officialBusy" @click="saveOfficialConfig">保存凭据</el-button>
              <el-button
                size="small"
                type="primary"
                :loading="officialBusy"
                :disabled="!live || !officialState?.configured"
                @click="startOfficialTask"
              >启动评论推送</el-button>
              <el-button
                size="small"
                :loading="officialBusy"
                :disabled="!officialState?.configured"
                @click="stopOfficialTask"
              >停止</el-button>
              <el-button
                size="small"
                :loading="officialBusy"
                :disabled="!officialState?.configured"
                @click="queryOfficialTask"
              >查状态</el-button>
            </div>
            <div v-if="officialState" class="live-hint">
              任务：{{ OFFICIAL_TASK_TEXT[officialState.taskStatus] || officialState.taskStatus }}
              · 回调 {{ officialState.callbackCount }} 次
              <span v-if="officialState.lastCommentAt"> · 最近评论 {{ formatOfficialTime(officialState.lastCommentAt) }}</span>
            </div>
            <div v-if="officialState?.lastError" class="live-hint live-hint--err">{{ officialState.lastError }}</div>
          </div>
          <div v-if="sourceKind === 'douyin' || sourceKind === 'kuaishou'" class="live-voice-row">
            <el-input
              v-model="sourceUrl"
              size="small"
              class="live-select"
              placeholder="粘贴直播间网页链接"
              @keyup.enter="applyWebSource"
            />
            <el-button size="small" type="primary" :disabled="sourceBusy" @click="applyWebSource">接入</el-button>
          </div>
          <div v-if="sourceKind === 'douyin' || sourceKind === 'kuaishou'" class="live-hint">
            兼容模式：应用内浏览器读取页面弹幕，平台改版时可能失效（需桌面版）。
          </div>
          <div v-if="sourceKind === 'kuaishou'" class="live-hint live-hint--warn">
            快手公开文档目前只有直播间挂载/直播助手，未提供实时评论 API；当前只能使用兼容抓取。
          </div>
          <div v-if="sourceHint" class="live-hint" :class="{ 'live-hint--err': sourceHintIsError }">{{ sourceHint }}</div>
        </div>
      </aside>

      <aside class="live-panel live-panel--interact">
        <div class="live-card">
          <div class="live-card__title">动作</div>
          <div class="live-actions">
            <el-button
              v-for="a in LIVE_ACTIONS"
              :key="a.key"
              size="small"
              @click="playAction(a.key)"
            >{{ a.label }}</el-button>
          </div>
        </div>

        <div class="live-card">
          <div class="live-card__title">说话</div>
          <el-input
            v-model="speech"
            size="small"
            placeholder="输入一句，回车让宠物说"
            :disabled="!live"
            @keyup.enter="onSay"
          />
          <div class="live-hint">{{ live ? '正文优先级最高，会顶掉正在播的垫场话' : '开播后才能播报' }}</div>
        </div>

        <div class="live-card">
          <div class="live-card__title">弹幕</div>
          <el-input v-model="dmText" size="small" placeholder="模拟一条观众弹幕" @keyup.enter="onDanmaku" />
          <div class="live-actions">
            <el-button size="small" @click="onDanmaku">发弹幕</el-button>
            <el-button size="small" :disabled="!live || !dmText.trim()" @click="onReplyDanmaku">让它回应</el-button>
          </div>
          <div class="live-hint">提问会派到当前打开的会话，回答自动播报；没有打开的会话时不派发</div>
        </div>

        <div class="live-card live-card--note">
          录制会把当前舞台画面存成视频（能转 mp4 就转），落在系统的视频目录；
          推流实时推到平台，断流会自动重连（最多 5 次）。
        </div>
      </aside>
    </div>

    <el-dialog v-model="streamDialog" title="推流到直播平台" width="520px" append-to-body>
      <div class="live-dialog">
        <div class="live-dialog__label">推流地址（含推流码）</div>
        <el-input
          v-model="streamUrl"
          type="password"
          show-password
          placeholder="rtmp://push.example.com/live/xxxxxxxx"
          @keyup.enter="confirmStream"
        />
        <div class="live-hint">
          把平台后台给的「推流地址 + 推流码」整串粘进来。地址里带写入凭证，本机会加密保存。
        </div>
        <div v-if="streamError" class="live-dialog__err">{{ streamError }}</div>
      </div>
      <template #footer>
        <el-button @click="streamDialog = false">取消</el-button>
        <el-button type="primary" :loading="streamBusy" @click="confirmStream">开始推流</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
/**
 * 直播页：人工直播 / 宠物直播 / 直播游戏三种使用模式。
 *
 * 三种模式复用同一条「画面合成 → 音频混音 → 编码推流」管线；
 * 第一层只决定直播任务，第二层才选择具体画面来源，避免技术选项先于使用目标。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Promotion, VideoCamera, VideoPause, VideoPlay } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { Gamepad2, PawPrint, UserRound } from 'lucide-vue-next'
import { api } from '../api/client'
import PetPerformer from '../components/live/PetPerformer.vue'
import AvatarPerformer from '../components/live/AvatarPerformer.vue'
import DanmakuGame from '../components/live/DanmakuGame.vue'
import LiveStudioGame from '../components/live/LiveStudioGame.vue'
import { liveTemplateRank } from '../components/game/game-template-meta'
import { PET_PACKS } from '../components/pet/pet-assets'
import { startStageRecording } from '../composables/live-recorder'
import { isRtmpUrl, maskRtmpUrl, startLiveStream, type LiveStreamHandle } from '../composables/live-stream'
import { useLiveTts } from '../composables/useLiveTts'
import { useLiveDanmaku, type IncomingDanmaku } from '../composables/useLiveDanmaku'
import { useLiveAsk } from '../composables/useLiveAsk'
import { useWindowCapture } from '../composables/useWindowCapture'
import { useGameFrames } from '../composables/useGameFrames'
import { narrateActivity, sameActivity } from '../composables/live-narrator'
import type { RegionRecorderHandle } from '../composables/region-recorder'
import { derivePetActivity, usePetStore, PET_BUILTIN_VRMS, type PetActivity } from '../stores/pet'
import { useChatStore } from '../stores/chat'
import {
  LIVE_SCENES,
  petStateOfPhase,
  sceneLabel,
  useLiveStore,
  type LiveScene,
} from '../stores/live'

const liveStore = useLiveStore()
const petStore = usePetStore()
petStore.init()
const chat = useChatStore()

const gameRef = ref<InstanceType<typeof DanmakuGame> | null>(null)
const studioGameRef = ref<InstanceType<typeof LiveStudioGame> | null>(null)
function gameGift(id: string) {
  if (studioTemplateId.value) studioGameRef.value?.gift(id)
  else gameRef.value?.gift(id)
}
function gameReset() {
  if (studioTemplateId.value) studioGameRef.value?.reset()
  else gameRef.value?.reset()
}
function onGameSay(text: string) { liveStore.say(text, 'danmaku') }

/* ---------- 弹幕游戏玩法切换 ---------- */
const GAME_MODE_NOTES: Record<string, string> = {
  chibi: '改写度到 60% 就掀翻史实结局。打开「弹幕源 → 模拟弹幕流」走完整链路：源 → /api/live/danmaku → 游戏',
  stars: '客星犯心宿主兵灾。星力到 60%，这一夜天命可违。',
  debate: '纯投票局：发「甜」「咸」或话题词投票，50% 分界见输赢。',
  surname: '发自己的姓加入本族，票数最高的姓夺城楼。',
  mbti: '发你的四字母点亮本型，最亮一格占领矩阵。',
}
const gameModeList = ref<Array<{ key: string; name: string }>>([])
const gameModeKey = ref('chibi')
const GAME_MODE_DEMO: Record<string, string> = {
  chibi: '东风',
  stars: '点灯',
  debate: '甜',
  surname: '王',
  mbti: 'INFP',
}
interface StudioTemplateSummary {
  id: string
  title: string
  description: string
  runtime: string
  orientation: 'landscape' | 'portrait'
  provenance?: { source: string; license: string; author: string }
}
const studioTemplates = ref<StudioTemplateSummary[]>([])
const studioTemplateId = ref('')
const liveStudioTemplates = computed(() => studioTemplates.value
  .filter((tpl) => String(tpl.provenance?.source || '').startsWith('yanzhi@danmaku'))
  .sort((a, b) => liveTemplateRank(a) - liveTemplateRank(b)))
const activeStudioTemplate = computed(() => (
  liveStudioTemplates.value.find((tpl) => tpl.id === studioTemplateId.value) || null
))
const activeDemoKeyword = computed(() => (
  activeStudioTemplate.value ? studioDemoKeyword(activeStudioTemplate.value) : GAME_MODE_DEMO[gameModeKey.value] || '1'
))
const activeGameHint = computed(() => {
  const tpl = activeStudioTemplate.value
  if (!tpl) return GAME_MODE_NOTES[gameModeKey.value] || ''
  if (tpl.title.includes('赤壁')) return '发「东风 / 火」推进火攻，发「守 / 稳」守常；未选边礼物会按昵称稳定分边。'
  if (tpl.title.includes('观星')) return '发「点灯 / 观星」聚星力，发「守心」压回天命。'
  if (tpl.title.includes('甜咸')) return '发「甜」或「咸」投票，礼物推动所属阵营。'
  if (tpl.title.includes('百家姓')) return '发姓氏加入笔画阵营，礼物为所属阵营募兵。'
  if (tpl.title.includes('MBTI')) return '发四字母人格点亮矩阵，I / E 阵营实时抢榜。'
  return '评论与礼物经隔离弹幕桥实时投递。'
})

function studioTemplate3d(tpl: StudioTemplateSummary): boolean {
  return tpl.runtime === 'three3d' || String(tpl.provenance?.source || '').includes('danmaku3d')
}

function studioDemoKeyword(tpl: StudioTemplateSummary): string {
  if (tpl.title.includes('赤壁')) return '东风'
  if (tpl.title.includes('观星')) return '点灯'
  if (tpl.title.includes('甜咸')) return '甜'
  if (tpl.title.includes('百家姓')) return '王'
  if (tpl.title.includes('MBTI')) return 'INFP'
  return '1'
}

async function refreshStudioTemplates(): Promise<void> {
  try {
    const result = await api.get<{ templates: StudioTemplateSummary[] }>('/plugin/game-studio/templates')
    if ('data' in result && result.data) {
      studioTemplates.value = result.data.templates || []
      let requested = ''
      try {
        requested = sessionStorage.getItem('yz:liveStudioTemplate') || ''
        if (requested) sessionStorage.removeItem('yz:liveStudioTemplate')
      } catch { /* 存储不可用时保持手动选择 */ }
      if (requested && liveStudioTemplates.value.some((tpl) => tpl.id === requested)) {
        studioTemplateId.value = requested
        liveStore.setScene('danmaku-game')
      }
    }
  } catch {
    // 非 Pro / 插件未启用时保留内置玩法，不阻断直播页
  }
}

function syncGameModeList() {
  const list = gameRef.value?.modeList() ?? []
  gameModeList.value = list
  if (!list.some((m) => m.key === gameModeKey.value) && list.length) {
    gameModeKey.value = list[0].key
  }
}

function gamePickMode(key: string) {
  gameModeKey.value = key
  studioTemplateId.value = ''
  nextTick(() => {
    syncGameModeList()
    gameRef.value?.setMode(key)
  })
}

function gamePickStudioTemplate(tpl: StudioTemplateSummary) {
  studioTemplateId.value = tpl.id
}

function gameComment(text: string, from = '主播') {
  if (studioTemplateId.value) studioGameRef.value?.comment(text, from)
  else gameRef.value?.comment(text, from)
}

function onLiveGameHotkey(event: KeyboardEvent): void {
  if (liveStore.scene !== 'danmaku-game' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  const key = event.key.toLowerCase()
  if (key === '1') {
    event.preventDefault()
    gameComment('1', '左方测试')
  } else if (key === '2') {
    event.preventDefault()
    gameComment('2', '右方测试')
  } else if (key === 'g') {
    event.preventDefault()
    gameGift('super')
  } else if (key === 'r') {
    event.preventDefault()
    gameReset()
  }
}

onMounted(() => {
  // 组件挂载后引擎才就绪；拉一次玩法清单供面板渲染
  nextTick(() => syncGameModeList())
  void refreshStudioTemplates()
  void refreshOfficial()
  window.addEventListener('keydown', onLiveGameHotkey)
})

// DanmakuGame 是 v-if 挂载（切到弹幕游戏场景才创建），场景变化后补拉一次清单
watch(
  () => liveStore.scene,
  (scene) => {
    if (scene !== 'danmaku-game') return
    nextTick(() => syncGameModeList())
  },
)
/* ---------- 弹幕源：官方回调优先，网页抓取只作兼容兜底 ---------- */

type SourceKind = 'off' | 'replay' | 'douyin-official' | 'kuaishou-official' | 'douyin' | 'kuaishou'
const sourceKind = ref<SourceKind>('off')
const sourceUrl = ref('')
const sourceBusy = ref(false)
const sourceHint = ref('')
const sourceHintIsError = ref(false)

interface DouyinOfficialState {
  configured: boolean
  appId: string
  roomId: string
  hasAppSecret: boolean
  hasPushSecret: boolean
  callbackPath: string
  taskStatus: 'idle' | 'starting' | 'running' | 'stopping' | 'stopped' | 'error'
  taskId: string
  taskStartedAt: number | null
  lastError: string
  callbackCount: number
  lastCallbackAt: number | null
  lastCommentAt: number | null
  docsUrl: string
}

const OFFICIAL_TASK_TEXT: Record<DouyinOfficialState['taskStatus'], string> = {
  idle: '未启动',
  starting: '启动中',
  running: '运行中',
  stopping: '停止中',
  stopped: '已停止',
  error: '异常',
}

const officialState = ref<DouyinOfficialState | null>(null)
const officialChecked = ref(false)
const officialBusy = ref(false)
const douyinAppId = ref('')
const douyinRoomId = ref('')
const douyinAppSecret = ref('')
const douyinPushSecret = ref('')

function unwrapApi<T = any>(value: unknown): T {
  const box = value as { data?: T } | T
  return ((box as { data?: T })?.data ?? box) as T
}

function applyOfficialState(next: DouyinOfficialState | null | undefined): void {
  if (!next) return
  officialState.value = next
  douyinAppId.value = next.appId || douyinAppId.value
  douyinRoomId.value = next.roomId || douyinRoomId.value
}

function officialError(prefix: string, error: unknown): string {
  return `${prefix}：${error instanceof Error ? error.message : String(error || '未知错误')}`
}

async function refreshOfficial(): Promise<void> {
  try {
    const d = unwrapApi<any>(await api.get('/live/official'))
    applyOfficialState(d?.douyin)
    if (d?.douyin?.taskStatus === 'running' && sourceKind.value === 'off') {
      sourceKind.value = 'douyin-official'
    }
  } catch {
    // 官方接口未配置时保留页面可操作态，不能阻断整张直播页。
  } finally {
    officialChecked.value = true
  }
}

async function saveOfficialConfig(): Promise<void> {
  officialBusy.value = true
  sourceHint.value = ''
  try {
    const d = unwrapApi<any>(await api.put('/live/official/douyin', {
      appId: douyinAppId.value.trim(),
      roomId: douyinRoomId.value.trim(),
      appSecret: douyinAppSecret.value,
      pushSecret: douyinPushSecret.value,
    }))
    if (d?.ok === false) throw new Error(d?.error || '保存失败')
    applyOfficialState(d?.douyin)
    douyinAppSecret.value = ''
    douyinPushSecret.value = ''
    sourceHintIsError.value = false
    sourceHint.value = '抖音直播开放平台凭据已加密保存'
  } catch (e) {
    sourceHintIsError.value = true
    sourceHint.value = officialError('保存官方凭据失败', e)
  } finally {
    officialBusy.value = false
  }
}

async function startOfficialTask(silent = false): Promise<void> {
  officialBusy.value = true
  sourceHint.value = ''
  try {
    const d = unwrapApi<any>(await api.post('/live/official/douyin/start'))
    if (d?.ok === false) throw new Error(d?.error || '启动失败')
    applyOfficialState(d?.douyin)
    sourceHintIsError.value = false
    sourceHint.value = '抖音官方评论推送任务已启动'
    if (silent) ElMessage.success('抖音官方评论已自动接入')
  } catch (e) {
    sourceHintIsError.value = true
    sourceHint.value = officialError('启动评论推送失败', e)
    if (silent) ElMessage.warning(sourceHint.value)
    await refreshOfficial()
  } finally {
    officialBusy.value = false
  }
}

async function stopOfficialTask(): Promise<void> {
  officialBusy.value = true
  sourceHint.value = ''
  try {
    const d = unwrapApi<any>(await api.post('/live/official/douyin/stop'))
    if (d?.ok === false) throw new Error(d?.error || '停止失败')
    applyOfficialState(d?.douyin)
    sourceHintIsError.value = false
    sourceHint.value = '抖音官方评论推送任务已停止'
  } catch (e) {
    sourceHintIsError.value = true
    sourceHint.value = officialError('停止评论推送失败', e)
    await refreshOfficial()
  } finally {
    officialBusy.value = false
  }
}

async function queryOfficialTask(): Promise<void> {
  officialBusy.value = true
  sourceHint.value = ''
  try {
    const d = unwrapApi<any>(await api.get('/live/official/douyin/status'))
    if (d?.ok === false) throw new Error(d?.error || '查询失败')
    applyOfficialState(d?.douyin)
    sourceHintIsError.value = false
    sourceHint.value = d?.status === 3
      ? '抖音官方任务运行中'
      : d?.status === 2
        ? '抖音官方任务尚未启动'
        : '抖音官方任务不存在（检查是否挂载玩法/是否关播）'
  } catch (e) {
    sourceHintIsError.value = true
    sourceHint.value = officialError('查询评论推送状态失败', e)
    await refreshOfficial()
  } finally {
    officialBusy.value = false
  }
}

function formatOfficialTime(value: number | null | undefined): string {
  if (!value) return ''
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
}

/** 切换弹幕源；网页兼容模式走「接入」按钮，这里只处理本地源 */
async function onSourceKind(kind: SourceKind) {
  if (kind === 'douyin-official' || kind === 'kuaishou-official') {
    await postSource('off', '')
    sourceHint.value = ''
    if (kind === 'douyin-official') void refreshOfficial()
    return
  }
  if (kind === 'douyin' || kind === 'kuaishou') return
  await postSource(kind, '')
}

async function applyWebSource() {
  await postSource(sourceKind.value, sourceUrl.value.trim())
}

async function postSource(kind: SourceKind, url: string) {
  sourceBusy.value = true
  sourceHint.value = ''
  try {
    const r = await api.post<any>('/live/source', { kind, url: url || undefined })
    const d = (r as any)?.data ?? r
    if (d?.ok === false) {
      sourceHint.value = d?.error || '弹幕源启动失败'
      sourceHintIsError.value = true
      if (kind === 'douyin' || kind === 'kuaishou') sourceKind.value = 'off'
      return
    }
    sourceHintIsError.value = false
    sourceHint.value =
      kind === 'off' ? '弹幕源已关闭'
        : kind === 'replay' ? '模拟弹幕流已开启'
          : `已接入直播间，已收到 ${d?.sent ?? 0} 条`
  } catch (e: any) {
    sourceHint.value = e?.message || '弹幕源切换失败'
    sourceHintIsError.value = true
    if (kind === 'douyin' || kind === 'kuaishou') sourceKind.value = 'off'
  } finally {
    sourceBusy.value = false
  }
}

const visible = ref(true)
const live = computed(() => liveStore.status === 'live')

const renderer = ref<'2d' | '3d'>(petStore.settings.renderer === '3d' ? '3d' : '2d')

/**
 * 场景 → 出哪些主播。
 * game-pip 复用窗口采集（选游戏/浏览器窗口），暂不做 CDP 帧流：
 * 帧流要绑定到 agent 正在操作的浏览器实例，属于下一步的低延迟优化。
 */
const PENDING_SCENES = new Set<LiveScene>()
const scenes = LIVE_SCENES.map((s) => ({ ...s, disabled: false, hint: '' }))
const pendingScenesHint = ''

type LiveModeKey = 'manual' | 'pet' | 'game'

const LIVE_MODES: Array<{
  key: LiveModeKey
  label: string
  desc: string
  defaultScene: LiveScene
  scenes: LiveScene[]
}> = [
  {
    key: 'manual',
    label: '人工直播',
    desc: '人工把控节奏 · 虚拟人出镜或任务实录',
    defaultScene: 'avatar-full',
    scenes: ['avatar-full', 'task-live'],
  },
  {
    key: 'pet',
    label: '宠物直播',
    desc: 'AI 宠物主播 · 自主互动与陪伴',
    defaultScene: 'pet-full',
    scenes: ['pet-full', 'duo'],
  },
  {
    key: 'game',
    label: '直播游戏',
    desc: '游戏画面主位 · 解说或弹幕玩法',
    defaultScene: 'game-pip',
    scenes: ['game-pip', 'danmaku-game'],
  },
]

const LIVE_MODE_ICONS = {
  manual: UserRound,
  pet: PawPrint,
  game: Gamepad2,
}

const activeLiveMode = computed(() => (
  LIVE_MODES.find((mode) => mode.scenes.includes(liveStore.scene)) || LIVE_MODES[1]
))
const modeScenes = computed(() => {
  const allowed = new Set(activeLiveMode.value.scenes)
  return scenes.filter((scene) => allowed.has(scene.key))
})

function pickLiveMode(key: LiveModeKey): void {
  const mode = LIVE_MODES.find((item) => item.key === key)
  if (!mode) return
  pickScene(mode.defaultScene)
}

const isCaptureScene = computed(
  () => liveStore.scene === 'task-live' || liveStore.scene === 'game-pip'
)
const showPet = computed(
  () => liveStore.scene === 'pet-full' || liveStore.scene === 'duo' || liveStore.scene === 'game-pip'
)
const showAvatar = computed(
  () => liveStore.scene === 'avatar-full' || liveStore.scene === 'duo' || liveStore.scene === 'task-live'
)

function pickScene(key: LiveScene): void {
  if (PENDING_SCENES.has(key)) return
  liveStore.setScene(key)
}
const pack = ref(petStore.settings.pack || 'boba')

/**
 * 直播用的 VRM 形象。刻意**不复用** petStore.settings.vrmBuiltin：
 * 那是宠物窗 3D 形象的偏好，两边同时改会互相打架；这里单独存一份。
 */
/** 播报引擎的展示名。写成映射表而不是模板三元：引擎值加了新枚举时这里只补一行 */
const TTS_ENGINE_LABEL: Record<string, string> = {
  model: '模型层（与视频配音同链）',
  edge: 'Edge 在线',
  system: '系统语音（离线）',
  local: '本地语音包',
}

const AVATAR_STORAGE_KEY = 'yz.live.avatar'
const avatarId = ref(
  (() => {
    try {
      const saved = localStorage.getItem(AVATAR_STORAGE_KEY)
      if (saved && PET_BUILTIN_VRMS.some((v) => v.id === saved)) return saved
    } catch { /* 存储不可用时用默认 */ }
    return PET_BUILTIN_VRMS[0]?.id || 'shino'
  })()
)
watch(avatarId, (id) => {
  try { localStorage.setItem(AVATAR_STORAGE_KEY, id) } catch { /* 仅本窗口生效 */ }
})
const scale = ref(2.2)
const action = ref<string | null>(null)
let actionTimer = 0

const speech = ref('')
const dmText = ref('')

const stageEl = ref<HTMLElement | null>(null)
const recording = ref(false)
const recElapsed = ref('00:00')
let recHandle: RegionRecorderHandle | null = null
let recTimer = 0
let recStartedAt = 0

const streaming = ref(false)
const streamDialog = ref(false)
const streamBusy = ref(false)
const streamUrl = ref('')
const streamError = ref('')
const streamState = ref<'idle' | 'live' | 'error' | 'reconnecting'>('idle')
let streamHandle: LiveStreamHandle | null = null
let offStreamStatus: (() => void) | null = null
let stoppingStream = false

const AUTO_OFFICIAL_KEY = 'live:auto-official-comments'
const AUTO_STREAM_KEY = 'live:auto-stream'

function readAutoPreference(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

const autoOfficialOnStart = ref(readAutoPreference(AUTO_OFFICIAL_KEY, true))
const autoStreamOnStart = ref(readAutoPreference(AUTO_STREAM_KEY, true))
const streamConfigured = computed(() => isRtmpUrl(streamUrl.value.trim()))
const canStartRealLive = computed(() => !!officialState.value?.configured && streamConfigured.value)
const readinessSummary = computed(() => {
  if (!officialChecked.value) return '正在检查直播接入状态'
  if (canStartRealLive.value) return '开播后会自动接入官方评论并开始推流'
  if (!officialState.value?.configured) return '还差抖音开放平台一次性配置'
  if (!streamConfigured.value) return '还差直播平台推流地址'
  return '检查完成后即可开播'
})
const livePageSubtitle = computed(() => {
  if (!officialChecked.value) return '正在检查真实直播接入'
  if (canStartRealLive.value) return '真实抖音直播已就绪 · 开播自动评论与推流'
  if (!officialState.value?.configured) return '真实直播待配置 · 请先完成开播接入检查'
  if (!streamConfigured.value) return '官方评论已配置 · 还差推流地址'
  return '宠物主播 · 本地预演'
})
const readinessItems = computed(() => [
  {
    key: 'douyin',
    label: '抖音官方评论',
    ready: !!officialState.value?.configured,
    warn: !officialState.value?.configured,
    detail: officialState.value?.configured
      ? `直播玩法 ${officialState.value.appId} 已保存`
      : '需要开放平台直播玩法 AppID、Secret 和推送 Secret',
  },
  {
    key: 'stream',
    label: '推流地址',
    ready: streamConfigured.value,
    warn: !streamConfigured.value,
    detail: streamConfigured.value
      ? maskRtmpUrl(streamUrl.value)
      : '从抖音直播后台复制 rtmp 地址与推流码',
  },
  {
    key: 'automation',
    label: '开播自动执行',
    ready: autoOfficialOnStart.value || autoStreamOnStart.value,
    warn: false,
    detail: [
      autoOfficialOnStart.value ? '评论自动启动' : '',
      autoStreamOnStart.value ? '推流自动开始' : '',
    ].filter(Boolean).join(' · ') || '开播后不自动执行，需手动接入',
  },
])
const readinessActionText = computed(() => {
  if (live.value) return '直播进行中'
  if (!officialState.value?.configured) return '配置后一键开播'
  if (!streamConfigured.value) return '填写推流地址'
  return '一键开播'
})

function saveLiveAutomation(): void {
  try {
    localStorage.setItem(AUTO_OFFICIAL_KEY, autoOfficialOnStart.value ? '1' : '0')
    localStorage.setItem(AUTO_STREAM_KEY, autoStreamOnStart.value ? '1' : '0')
  } catch { /* 本地偏好读取失败不阻断开播 */ }
}

async function openOfficialSource(): Promise<void> {
  sourceKind.value = 'douyin-official'
  await nextTick()
  document.querySelector('.live-official-source')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

async function handleReadinessAction(): Promise<void> {
  if (!officialState.value?.configured) {
    await openOfficialSource()
    return
  }
  if (!streamConfigured.value) {
    streamDialog.value = true
    return
  }
  await onStart()
}

/** 断流重连：2s→4s→8s→15s，最多 5 次 */
const MAX_RECONNECT = 5
let reconnectTry = 0
let reconnectTimer = 0

function cancelReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = 0
  }
  reconnectTry = 0
}

async function scheduleReconnect(): Promise<void> {
  if (!streamHandle) return
  reconnectTry += 1
  if (reconnectTry > MAX_RECONNECT) {
    streamState.value = 'error'
    streaming.value = false
    ElMessage.error('推流重连失败，请手动重新开播')
    return
  }
  const delay = Math.min(15000, 2000 * 2 ** (reconnectTry - 1))
  streamState.value = 'reconnecting'
  ElMessage.warning(`推流中断，${Math.round(delay / 1000)} 秒后重连（${reconnectTry}/${MAX_RECONNECT}）`)
  reconnectTimer = window.setTimeout(async () => {
    reconnectTimer = 0
    const handle = streamHandle
    if (!handle) return
    try {
      await handle.reconnect()
      reconnectTry = 0
      streamState.value = 'live'
      ElMessage.success('推流已恢复')
    } catch {
      void scheduleReconnect()
    }
  }, delay)
}

const STREAM_KEY = 'live:rtmp:url'
const keyring = () => (window as any).electronAPI?.keyring

const {
  packs: voicePacks,
  packId: voicePackId,
  enabled: ttsEnabled,
  speaking: ttsSpeaking,
  error: ttsError,
  engine: ttsEngine,
  voices: ttsVoices,
  voice: ttsVoice,
  rate: ttsRate,
  refresh: refreshVoices,
  setVoice: setTtsVoice,
  setRate: setTtsRate,
  speak: speakVoice,
  stop: stopVoice,
  dispose: disposeVoice,
} = useLiveTts()

const LIVE_ACTIONS = [
  { key: 'pet', label: '摸摸' },
  { key: 'wave', label: '招手' },
  { key: 'look', label: '张望' },
  { key: 'spin', label: '转圈' },
  { key: 'hop', label: '跳一跳' },
]

/**
 * 主播名分三份取：宠物包的 label、虚拟人模型名、字幕上屏用合并口径。
 * 此前只有一份且永远按宠物包取 —— 虚拟人单口时字幕写"宠物"，开场白也念错人。
 */
/**
 * 说话/字幕用的名字：label 里的括号注解（如"噜噜（水豚）"）是给设置页选单看的，
 * 念出来/TTS 合成出来非常怪（用户原话"为啥一定要放（水豚）括号"）—— 进开场白前剥掉。
 */
function spokenName(label: string): string {
  return label.replace(/[（(][^）)]*[）)]/g, '').trim() || label
}

const petName = computed(() => spokenName(PET_PACKS.find((p) => p.id === pack.value)?.label || '宠物'))
const avatarName = computed(
  () => spokenName(PET_BUILTIN_VRMS.find((v) => v.id === avatarId.value)?.name || '虚拟主播'),
)
const performerName = computed(() =>
  showAvatar.value && !showPet.value ? avatarName.value : petName.value,
)

/**
 * 开播开场白：按本场谁出镜说不同的话。
 * 宠物不是人类主播，不能念"今天想看点什么"这种人类主持稿；
 * 虚拟人/双人也各有各的口吻。每条都带"大家好"（mount 测试钉了这个词，也是通用礼貌）。
 */
function openingLine(): string {
  if (showAvatar.value && showPet.value) {
    return `大家好，我是${avatarName.value}，这是我家的${petName.value}。今天我们俩陪大家聊聊，想看什么弹幕告诉我！`
  }
  if (showAvatar.value) {
    return `大家好，我是${avatarName.value}。今天想聊点什么，弹幕告诉我！`
  }
  const petLines = [
    `大家好，我是${petName.value}！今天由本宠物坐镇直播间，点下面的按钮可以让我表演哦～`,
    `大家好，我是${petName.value}，欢迎来到我的直播间！摸摸我、看我转圈，弹幕我都会回～`,
    `大家好呀，我是${petName.value}！今天陪大家唠嗑，想聊什么弹幕告诉我～`,
  ]
  return petLines[Math.floor(Math.random() * petLines.length)] || petLines[0]
}

const petState = computed(() => (live.value ? petStateOfPhase(liveStore.phase) : 'idle'))

/** 虚拟人表情跟随直播阶段：回弹幕时思考、游戏中开心、其余中性 */
const avatarExpression = computed<'neutral' | 'thinking' | 'happy' | 'confused'>(() => {
  if (liveStore.phase === 'replying') return 'thinking'
  if (liveStore.phase === 'playing') return 'happy'
  return 'neutral'
})

const STATUS_TEXT: Record<string, string> = {
  offline: '未开播',
  starting: '启动中',
  live: '直播中',
  wrapping: '收尾中',
  ended: '已结束',
}
const PHASE_TEXT: Record<string, string> = {
  idle: '待机',
  talking: '播报中',
  playing: '游戏中',
  replying: '回弹幕',
}
const SOURCE_TEXT: Record<string, string> = {
  reply: '正文',
  danmaku: '弹幕回复',
  narration: '任务旁白',
  filler: '垫场',
}

const statusText = computed(() => STATUS_TEXT[liveStore.status] || liveStore.status)
const phaseText = computed(() => PHASE_TEXT[liveStore.phase] || liveStore.phase)
const sourceText = computed(() =>
  liveStore.captionSource ? SOURCE_TEXT[liveStore.captionSource] || liveStore.captionSource : '—'
)
const streamText = computed(() => {
  if (streamState.value === 'reconnecting') return `重连中 ${reconnectTry}/${MAX_RECONNECT}`
  if (streaming.value) return '推流中'
  if (streamState.value === 'error') return '异常'
  return '未推流'
})
const caption = computed(() => liveStore.caption)

/** 只播最后 6 条：更多会让动画层变成一堵墙 */
const flyingDanmaku = computed(() => liveStore.danmaku.slice(-6))

function onStart(): void {
  if (!liveStore.start()) return
  startDanmaku()
  liveStore.say(openingLine(), 'filler')
  void startLiveAutomation()
}

async function startLiveAutomation(): Promise<void> {
  // 开播即进直播模式：服务端只放行只读白名单，观众输入不可信
  await setLiveMode(true)
  if (!officialState.value?.configured) {
    ElMessage.warning('抖音官方直播尚未配置，本次只启动本地预演')
  } else if (autoOfficialOnStart.value) {
    sourceKind.value = 'douyin-official'
    await startOfficialTask(true)
  }

  if (autoStreamOnStart.value) {
    if (!streamConfigured.value) {
      ElMessage.warning('还没有推流地址，本次不会向抖音平台推流')
    } else if (!streaming.value) {
      await nextTick()
      await confirmStream()
      if (streamState.value === 'error') {
        ElMessage.warning(`自动推流失败：${streamError.value || '请在推流面板检查地址'}`)
      }
    }
  }
}

async function setLiveMode(on: boolean): Promise<void> {
  try {
    await api.post('/live', { on })
  } catch {
    // 开关失败不阻断画面，但必须让操作者知道保护没生效
    if (on) ElMessage.warning('直播模式未能开启，工具权限未收敛')
  }
}

function onStop() {
  if (recHandle) void stopRecording()
  if (streamHandle) void stopStreaming(true)
  stopVoice()
  stopDanmaku()
  void setLiveMode(false)
  liveStore.stop()
  action.value = null
}

function playAction(key: string) {
  action.value = key
  clearTimeout(actionTimer)
  actionTimer = window.setTimeout(() => {
    action.value = null
  }, 1600)
}

/* ---------- 弹幕接入 ---------- */

const { ask: askAgent } = useLiveAsk({
  onReply: (reply) => {
    liveStore.say(reply, 'reply')
  },
})
const { start: startDanmaku, stop: stopDanmaku } = useLiveDanmaku({ onItem: handleDanmaku })

function handleDanmaku(item: IncomingDanmaku) {
  liveStore.pushDanmaku(item.text)
  // 内置玩法直接驱动；工作室模板由 LiveStudioGame 的隔离桥轮询投递，避免重复消费。
  if (liveStore.scene === 'danmaku-game' && !studioTemplateId.value) gameRef.value?.comment(item.text, item.from)
  // 只有白名单动作词会驱动宠物；注入类（kind=ignore）只展示
  if (item.kind === 'action' && item.action) {
    playAction(item.action)
    return
  }
  // 提问派到当前打开的会话；没有会话就不派（不凭空造会话）
  if (item.kind === 'question') {
    const convId = String(chat.currentConvId || '')
    if (convId) askAgent(item.text, convId)
  }
}

/* ---------- 任务实录：采集别的窗口 ---------- */

const {
  sources: captureSources,
  stream: captureStream,
  active: capturing,
  refresh: refreshSources,
  start: startCapture,
  stop: stopCapture,
} = useWindowCapture()
const captureSourceId = ref('')
const captureError = ref('')
const captureVideo = ref<HTMLVideoElement | null>(null)
const maskOn = ref(false)

/* ---------- 游戏画面第二种来源：CDP 帧流 ---------- */
const gameMode = ref<'window' | 'cdp'>('window')
const gameFrame = ref('')
const gameError = ref('')
const {
  active: gameCasting,
  start: startGameFrames,
  stop: stopGameFrames,
} = useGameFrames({
  onFrame: (url) => { gameFrame.value = url },
})

async function toggleGameFrames() {
  if (gameCasting.value) {
    stopGameFrames()
    return
  }
  gameError.value = ''
  try {
    await startGameFrames()
  } catch (e: any) {
    gameError.value = e?.message || String(e)
  }
}

const selectedSource = computed(
  () => captureSources.value.find((s) => s.id === captureSourceId.value) || null
)
const captureWarning = computed(() =>
  selectedSource.value && !selectedSource.value.safe
    ? '这个窗口不是直播工作区，画面里可能有会话列表、文件路径等隐私内容'
    : ''
)

function sourceLabel(s: { name: string; safe: boolean }): string {
  return `${s.name}${s.safe ? ' · 工作区' : ''}`
}

/** 一键开任务执行窗：这个窗口本身就是"干净布局"，采它不会带上会话列表 */
function openWorkspace(): void {
  const convId = String(chat.currentConvId || '')
  if (!convId) {
    ElMessage.warning('先在任务页打开一个会话')
    return
  }
  try {
    ;(window as any).electronAPI?.childWindow?.open?.({
      key: `live-task-${convId}`,
      route: `/task-window/${convId}`,
      width: 1280,
      height: 800,
      alwaysOnTop: false,
    })
    window.setTimeout(() => { void refreshSources() }, 900)
  } catch {
    ElMessage.warning('当前环境无法打开独立窗口')
  }
}

watch(
  () => liveStore.scene,
  (s) => {
    if (s === 'task-live' || s === 'game-pip') void refreshSources()
    // 离开游戏解说就停帧流：CDP 附加不该在别处继续耗着
    if (s !== 'game-pip') stopGameFrames()
  },
)

watch(captureStream, (s) => {
  if (captureVideo.value) captureVideo.value.srcObject = s
})

async function toggleCapture() {
  if (capturing.value) {
    stopCapture()
    return
  }
  if (!captureSourceId.value) {
    captureError.value = '先选一个窗口'
    return
  }
  captureError.value = ''
  try {
    const s = await startCapture(captureSourceId.value)
    if (captureVideo.value) captureVideo.value.srcObject = s
  } catch (e: any) {
    captureError.value = e?.message || String(e)
  }
}

function onSay() {
  if (liveStore.say(speech.value, 'reply')) speech.value = ''
}

function onDanmaku() {
  const text = dmText.value
  if (!liveStore.pushDanmaku(text)) return
  if (liveStore.scene === 'danmaku-game') gameRef.value?.comment(text, '手动观众')
  dmText.value = ''
}

function onReplyDanmaku() {
  const text = dmText.value.trim()
  if (!text) return
  if (liveStore.say(`这位观众说：${text}`, 'danmaku')) dmText.value = ''
}

function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function stopTimer() {
  recording.value = false
  if (recTimer) {
    clearInterval(recTimer)
    recTimer = 0
  }
  recElapsed.value = '00:00'
}

async function toggleRecord() {
  if (recording.value) {
    await stopRecording()
    return
  }
  if (!live.value) {
    ElMessage.warning('先开播再录制')
    return
  }
  if (!stageEl.value) return
  try {
    recHandle = await startStageRecording({
      el: stageEl.value,
      fps: 20,
      maxMs: 10 * 60 * 1000,
      onAutoStop: (file) => {
        recHandle = null
        stopTimer()
        if (file) ElMessage.success(`已达 10 分钟上限，已保存：${file}`)
      },
    })
    recording.value = true
    recStartedAt = Date.now()
    recTimer = window.setInterval(() => {
      recElapsed.value = fmtElapsed(Date.now() - recStartedAt)
    }, 500)
    ElMessage.success('开始录制主播画面')
  } catch (e: any) {
    stopTimer()
    ElMessage.warning('录制未开始：' + (e?.message || e))
  }
}

async function stopRecording() {
  const handle = recHandle
  recHandle = null
  stopTimer()
  if (!handle) return
  try {
    const file = await handle.stop()
    if (file) ElMessage.success(`已保存：${file}`)
    else ElMessage.warning('录制已停止，但保存失败（检查视频目录权限 / ffmpeg）')
  } catch (e: any) {
    ElMessage.warning('录制收尾失败：' + (e?.message || e))
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onLiveGameHotkey)
  clearTimeout(actionTimer)
  visible.value = false
  if (recHandle) {
    const handle = recHandle
    recHandle = null
    void handle.stop()
  }
  if (streamHandle) void stopStreaming(true)
  disposeVoice()
  stopDanmaku()
  stopCapture()
  stopGameFrames()
  void setLiveMode(false)
  stopTimer()
})

/* ---------- 推流 ---------- */

async function loadStreamUrl() {
  try {
    const saved = await keyring()?.get?.(STREAM_KEY)
    if (typeof saved === 'string' && saved) streamUrl.value = saved
  } catch { /* 读不到就让用户重新填 */ }
}

function toggleStream() {
  if (streaming.value) {
    void stopStreaming()
    return
  }
  streamError.value = ''
  if (streamConfigured.value) {
    void confirmStream()
    return
  }
  streamDialog.value = true
}

async function confirmStream() {
  const url = streamUrl.value.trim()
  if (!isRtmpUrl(url)) {
    streamError.value = '推流地址必须以 rtmp:// 或 rtmps:// 开头'
    return
  }
  if (!stageEl.value) return

  streamBusy.value = true
  streamError.value = ''
  cancelReconnect()
  try {
    await keyring()?.set?.(STREAM_KEY, url)
    streamHandle = await startLiveStream({ el: stageEl.value, rtmpUrl: url, fps: 20, bitrateKbps: 2500 })
    streaming.value = true
    streamState.value = 'live'
    streamDialog.value = false
    subscribeStreamStatus()
    ElMessage.success(`已开始推流：${maskRtmpUrl(url)}`)
  } catch (e: any) {
    streamError.value = e?.message || String(e)
    streamState.value = 'error'
  } finally {
    streamBusy.value = false
  }
}

function subscribeStreamStatus() {
  offStreamStatus?.()
  const onStatus = (window as any).electronAPI?.liveStream?.onStatus
  if (!onStatus) return
  offStreamStatus = onStatus((p: any) => {
    if (!p) return
    if (p.state === 'error') {
      streamState.value = 'error'
      ElMessage.warning('推流失败：' + (p.message || '未知原因'))
      void stopStreaming(true)
      return
    }
    if (p.state === 'stopped' && !stoppingStream) {
      // 非本端主动停止：多半是网络断开或平台踢流 —— 交给重连，不要直接判死
      void scheduleReconnect()
    }
  })
}

async function stopStreaming(silent = false) {
  cancelReconnect()
  const handle = streamHandle
  streamHandle = null
  if (!handle) {
    streaming.value = false
    streamState.value = silent ? streamState.value : 'idle'
    return
  }
  stoppingStream = true
  try {
    await handle.stop()
  } catch { /* 收尾失败不影响状态复位 */ }
  stoppingStream = false
  streaming.value = false
  streamState.value = 'idle'
  offStreamStatus?.()
  offStreamStatus = null
  if (!silent) ElMessage.success('已停止推流')
}

onMounted(() => {
  void loadStreamUrl()
  void refreshVoices()
})

// 任务旁白：只在消息条数变化时算一次（流式片段每帧扫全量消息代价太高）。
// 旁白走 narration 优先级 —— 正文在播时会被自动丢弃，不会打断回答。
const lastActivity = ref<PetActivity | null>(null)
watch(
  () => chat.currentMessages.length,
  () => {
    if (liveStore.status !== 'live') return
    const activity = derivePetActivity(chat.currentMessages)
    if (sameActivity(activity, lastActivity.value)) return
    lastActivity.value = activity
    const line = narrateActivity(activity)
    if (line) liveStore.say(line, 'narration')
  },
)

// 字幕上屏即播报：序号变化才触发（同一句话重复播报是靠 say() 内部自增）
watch(
  () => liveStore.captionSeq,
  () => {
    if (!liveStore.caption) return
    void speakVoice(liveStore.caption, {
      onEnd: () => {
        if (liveStore.phase === 'talking') liveStore.setPhase('idle')
      },
    })
  },
)
</script>

<style src="./live.css"></style>
