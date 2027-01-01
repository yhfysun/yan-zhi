<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ExternalLink, LogOut, Plus } from 'lucide-vue-next';
import type { LearningV2VideoRef } from '@yan-zhi/shared/learning/v2-types';
import {
  allVideoPlatforms,
  capabilityLabel,
  loadUserPlatforms,
  makeUserPlatform,
  platformToVideoRef,
  saveUserPlatforms,
  type VideoPlatformProfile,
} from '@yan-zhi/shared/learning/video-platforms';
import { formatVideoClock, videoPlatformLabel } from '@yan-zhi/shared/learning/video-source';

/**
 * 视频馆（2026-12-29）：学习模式的视频入口中枢，与图书馆同构。
 * 平台宫格（内置 + 用户自添）· 我的视频课（课时绑定的视频，带进度续播）· 十秒添加平台。
 * 打开动作交给父层复用 VideoLessonPane（channel=browser 的 webview 工作台）。
 */
const emit = defineEmits<{
  openVideo: [video: LearningV2VideoRef];
  close: [];
}>();

const LESSON_KEY = 'yz.learning.v2.video-lesson.v1';
const PROGRESS_KEY = 'yz.learning.v2.video-progress.v1';

const custom = ref<VideoPlatformProfile[]>([]);
const formOpen = ref(false);
const formName = ref('');
const formUrl = ref('');
const formSearch = ref('');
const formError = ref('');

const platforms = computed(() => allVideoPlatforms(custom.value));

type MyLessonVideo = { key: string; video: LearningV2VideoRef; watchedSec: number; lastSec: number };
const myVideos = ref<MyLessonVideo[]>([]);

function readJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || '') as T;
  } catch {
    return fallback;
  }
}

function refresh() {
  custom.value = loadUserPlatforms();
  const bindings = readJson<Record<string, LearningV2VideoRef>>(LESSON_KEY, {});
  const progress = readJson<Record<string, { watchedSec?: number; lastSec?: number }>>(PROGRESS_KEY, {});
  myVideos.value = Object.entries(bindings)
    .filter(([, v]) => v && typeof v.url === 'string')
    .map(([key, video]) => ({
      key,
      video,
      watchedSec: progress[key]?.watchedSec ?? 0,
      lastSec: progress[key]?.lastSec ?? 0,
    }))
    .sort((a, b) => b.lastSec - a.lastSec || b.watchedSec - a.watchedSec)
    .slice(0, 24);
}

function removeMyVideo(key: string) {
  const bindings = readJson<Record<string, LearningV2VideoRef>>(LESSON_KEY, {});
  delete bindings[key];
  try {
    localStorage.setItem(LESSON_KEY, JSON.stringify(bindings));
  } catch { /* 内存态 */ }
  refresh();
}

function openPlatform(profile: VideoPlatformProfile) {
  emit('openVideo', platformToVideoRef(profile));
}

/** 卡片整块可点；键盘 Enter / Space 等价，按钮内键盘事件不误触发卡片 */
function onCardKey(ev: KeyboardEvent, action: () => void) {
  if (ev.target !== ev.currentTarget) return;
  if (ev.key === 'Enter' || ev.key === ' ') {
    ev.preventDefault();
    action();
  }
}

function removePlatform(profile: VideoPlatformProfile) {
  custom.value = custom.value.filter((p) => p.id !== profile.id);
  saveUserPlatforms(custom.value);
}

function submitPlatform() {
  formError.value = '';
  const created = makeUserPlatform(formName.value, formUrl.value, formSearch.value);
  if (!created) {
    formError.value = '名字填一个，网址要完整（https://…）';
    return;
  }
  if (platforms.value.some((p) => p.id === created.id)) {
    formError.value = '这个平台已经在列表里了';
    return;
  }
  custom.value = [...custom.value, created];
  saveUserPlatforms(custom.value);
  formName.value = '';
  formUrl.value = '';
  formSearch.value = '';
  formOpen.value = false;
}

onMounted(refresh);

function lessonCourseLabel(key: string): string {
  // key = `${subjectKey}:${courseId}:${step}`，取课程段做展示
  const parts = key.split(':');
  return parts[1] || parts[0] || '视频课';
}
</script>

<template>
  <section class="vhub" role="region" aria-label="视频馆">
    <div class="vhub-scroll">
      <section v-if="myVideos.length" class="vhub-sec" aria-label="我的视频课">
        <h4>我的视频课 · 续播</h4>
        <div class="vhub-grid">
          <article
            v-for="item in myVideos"
            :key="item.key"
            class="vhub-card vhub-mine"
            tabindex="0"
            @click="emit('openVideo', item.video)"
            @keydown="onCardKey($event, () => emit('openVideo', item.video))"
          >
            <b>{{ item.video.title || videoPlatformLabel(item.video.platform) }}</b>
            <small>{{ videoPlatformLabel(item.video.platform) }} · {{ lessonCourseLabel(item.key) }} · 看过 {{ formatVideoClock(item.watchedSec) }}</small>
            <div class="vhub-card-act">
              <span class="vhub-go primary">继续</span>
              <button type="button" class="ghost" :aria-label="`移除 ${item.video.title || '视频'}`" @click.stop="removeMyVideo(item.key)">移除</button>
            </div>
          </article>
        </div>
      </section>

      <section class="vhub-sec" aria-label="学习平台">
        <h4>
          学习平台
          <button type="button" class="vhub-add" @click="formOpen = !formOpen"><Plus :size="13" />添加平台</button>
        </h4>

        <form v-if="formOpen" class="vhub-form" data-hub-form @submit.prevent="submitPlatform">
          <input v-model="formName" type="text" placeholder="平台名，如：得到" aria-label="平台名" />
          <input v-model="formUrl" type="url" placeholder="网址 https://…（首页或学习频道页）" aria-label="平台网址" />
          <input v-model="formSearch" type="text" placeholder="可选：搜索页地址，含 {q} 占位" aria-label="搜索页地址" />
          <p v-if="formError" class="vhub-err">{{ formError }}</p>
          <div class="vhub-form-act">
            <button type="submit" class="primary">保存</button>
            <button type="button" class="ghost" @click="formOpen = false">取消</button>
          </div>
        </form>

        <div class="vhub-grid">
          <article
            v-for="profile in platforms"
            :key="profile.id"
            class="vhub-card"
            data-platform-card
            tabindex="0"
            :aria-label="`打开 ${profile.name}`"
            @click="openPlatform(profile)"
            @keydown="onCardKey($event, () => openPlatform(profile))"
          >
            <header>
              <b>{{ profile.name }}</b>
              <span class="vhub-badges">
                <span class="vhub-cap" :class="profile.capability">{{ capabilityLabel(profile.capability) }}</span>
                <span v-if="profile.requireLogin" class="vhub-cap login">需登录</span>
              </span>
            </header>
            <small v-if="profile.hint">{{ profile.hint }}</small>
            <small v-else>{{ profile.url }}</small>
            <div class="vhub-card-act">
              <span class="vhub-go primary" :data-open="profile.id">
                <ExternalLink :size="12" />打开
              </span>
              <button v-if="!profile.builtin" type="button" class="ghost" :aria-label="`删除平台 ${profile.name}`" @click.stop="removePlatform(profile)">
                <LogOut :size="12" />删除
              </button>
            </div>
          </article>
        </div>
      </section>

      <p class="vhub-foot">平台页面用内置浏览器打开，等同你本人上网课：登录你自己的账号，不代管、不抓取、不转存。</p>
    </div>
  </section>
</template>

<style scoped>
.vhub {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  background: var(--lv2-surface, #fff);
  color: inherit;
}

.vhub-scroll {
  min-height: 0;
  flex: 1;
  padding: 8px 16px 12px;
  overflow-y: auto;
}

.vhub-sec { margin-bottom: 12px; }

.vhub-sec h4 {
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 0 0 7px;
  font-size: 11.5px;
}

.vhub-add {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 4px 10px;
  border: 1px solid var(--lv2-accent, #3f8a67);
  border-radius: 999px;
  background: transparent;
  color: var(--lv2-accent, #3f8a67);
  font-size: 10px;
  cursor: pointer;
}

.vhub-form {
  display: grid;
  max-width: 460px;
  gap: 8px;
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 10px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 4%, transparent);
}

.vhub-form input {
  padding: 8px 10px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 7px;
  background: var(--lv2-surface, #fff);
  color: inherit;
  font-size: 11px;
}

.vhub-err { margin: 0; color: #c04a4a; font-size: 10px; }

.vhub-form-act { display: flex; gap: 8px; }

.vhub-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(186px, 1fr));
  gap: 8px;
}

.vhub-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 10px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 9px;
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 3%, var(--lv2-surface, #fff));
  cursor: pointer;
  transition: border-color .15s, box-shadow .15s, transform .15s, background .15s;
}

.vhub-card:hover {
  border-color: var(--lv2-accent, #3f8a67);
  background: color-mix(in srgb, var(--lv2-accent, #3f8a67) 7%, var(--lv2-surface, #fff));
  box-shadow: 0 3px 12px rgba(15, 30, 22, .08);
  transform: translateY(-1px);
}

.vhub-card:focus-visible {
  outline: 2px solid var(--lv2-accent, #3f8a67);
  outline-offset: 1px;
}

.vhub-card header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.vhub-badges { display: flex; gap: 5px; flex-wrap: wrap; }
.vhub-card > header b,
.vhub-card > b { min-width: 0; font-size: 11.5px; overflow-wrap: anywhere; }
.vhub-card small {
  display: -webkit-box;
  overflow: hidden;
  min-height: 27px; /* 恒定两行高：一行说明也占两行位，保证同排卡片按钮对齐 */
  color: var(--lv2-muted, #748078);
  font-size: 9.5px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.vhub-cap {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 8px;
  white-space: nowrap;
}

/* 语义色固定，不跟科目 accent 走：绿=读控全开，琥珀=可看手动记，石板蓝=需登录 */
.vhub-cap.full {
  background: rgba(47, 125, 91, 12%);
  color: #2f7d5b;
}

.vhub-cap.view {
  background: rgba(176, 138, 62, 14%);
  color: #8a6b2f;
}

.vhub-cap.login {
  background: rgba(124, 138, 165, 16%);
  color: #5b6a86;
}

.vhub-card-act { display: flex; gap: 6px; margin-top: auto; padding-top: 2px; }

.vhub-card-act .vhub-go,
.vhub-card-act button {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 4px 9px;
  border: 1px solid var(--lv2-line, #d8ded9);
  border-radius: 6px;
  font-size: 10px;
  cursor: pointer;
}

.vhub-card-act .vhub-go.primary {
  border-color: var(--lv2-accent, #3f8a67);
  background: var(--lv2-accent, #3f8a67);
  color: #fff;
}

.vhub-card-act .ghost { background: transparent; color: var(--lv2-muted, #748078); }
.vhub-card-act .ghost:hover { border-color: #c04a4a; color: #c04a4a; }

.vhub-foot {
  margin: 0;
  color: color-mix(in srgb, var(--lv2-muted, #748078) 82%, #2c3a33);
  font-size: 9.5px;
}
</style>
