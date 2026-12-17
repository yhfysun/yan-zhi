<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="close">
        <section ref="sheetRef" class="career-sheet career-profile-sheet" role="dialog" aria-modal="true" aria-labelledby="career-profile-title">
          <header class="career-sheet-head">
            <div>
              <p>用于岗位门槛、规则评估和 AI 上下文</p>
              <h2 id="career-profile-title">求职偏好</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭求职偏好" @click="close">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body career-profile-form" @submit.prevent="save">
            <label class="career-form-field">
              <span>当前职业定位</span>
              <input v-model="form.headline" type="text" maxlength="120" placeholder="例如：后端与 AI 应用平台工程师（可不填）" />
            </label>
            <label class="career-form-field">
              <span>目标岗位</span>
              <input v-model="form.targetRoles" type="text" placeholder="高级后端工程师、平台工程师" />
              <small>多个值用逗号分隔。</small>
            </label>
            <label class="career-form-field">
              <span>目标地点</span>
              <input v-model="form.locations" type="text" placeholder="上海、杭州、远程" />
            </label>
            <label class="career-form-field">
              <span>目标行业</span>
              <input v-model="form.industries" type="text" placeholder="人工智能、企业软件、金融科技" />
            </label>
            <div class="career-profile-grid">
              <label class="career-form-field">
                <span>工作经验</span>
                <input v-model="form.experienceYears" inputmode="numeric" type="number" min="0" max="60" step="1" placeholder="5" />
              </label>
              <label class="career-form-field">
                <span>学历</span>
                <select v-model="form.educationLevel">
                  <option value="">不限</option>
                  <option value="大专">大专</option>
                  <option value="本科">本科</option>
                  <option value="硕士">硕士</option>
                  <option value="博士">博士</option>
                </select>
              </label>
            </div>
            <label class="career-form-field">
              <span>薪资底线（K）</span>
              <input v-model="form.salaryFloor" inputmode="decimal" type="number" min="0" step="1" />
            </label>
            <label class="career-form-field">
              <span>核心能力关键词</span>
              <textarea
                v-model="form.skills"
                rows="4"
                placeholder="Java、Agent、模型路由、分布式系统"
              ></textarea>
              <small>规则评估会把这些关键词与 JD 对照，但仍然需要绑定真实履历证据。</small>
            </label>
            <label class="career-form-field">
              <span>关注公司</span>
              <input v-model="form.preferredCompanies" type="text" placeholder="国家电网、中国移动、目标创业公司" />
              <small>岗位库排序会优先显示这些公司。</small>
            </label>
            <label class="career-form-field">
              <span>不考虑的条件</span>
              <textarea v-model="form.exclusions" rows="3" placeholder="长期驻场、频繁出差"></textarea>
            </label>
            <p v-if="error" class="career-form-error" role="alert">{{ error }}</p>
          </form>
          <footer class="career-sheet-footer">
            <span>偏好只用于本人岗位判断</span>
            <div>
              <button class="career-button ghost" type="button" @click="close">取消</button>
              <button class="career-button primary" type="button" :disabled="saving" @click="save">
                <Save :size="16" />
                {{ saving ? '保存中…' : '保存偏好' }}
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { Save, X } from 'lucide-vue-next';
import type { CareerProfile } from '@yan-zhi/shared';

const props = defineProps<{
  open: boolean;
  profile: CareerProfile | null;
}>();
const emit = defineEmits<{ close: []; save: [profile: Partial<CareerProfile>] }>();

const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const saving = ref(false);
const error = ref('');
let lastFocusedElement: HTMLElement | null = null;
const form = reactive({
  headline: '',
  targetRoles: '',
  locations: '',
  industries: '',
  experienceYears: '',
  educationLevel: '',
  preferredCompanies: '',
  salaryFloor: '',
  skills: '',
  exclusions: '',
});

function split(value: string): string[] {
  return [...new Set(value.split(/[,，、\n]/).map((item) => item.trim()).filter(Boolean))];
}

function reset(): void {
  const profile = props.profile;
  form.headline = profile?.headline || '';
  form.targetRoles = profile?.targetRoles.join('、') || '';
  form.locations = profile?.locations.join('、') || '';
  form.industries = profile?.industries?.join('、') || '';
  form.experienceYears = profile?.experienceYears == null ? '' : String(profile.experienceYears);
  form.educationLevel = profile?.educationLevel || '';
  form.preferredCompanies = profile?.preferredCompanies?.join('、') || '';
  form.salaryFloor = profile?.salaryFloor == null ? '' : String(profile.salaryFloor);
  form.skills = profile?.skills.join('、') || '';
  form.exclusions = profile?.exclusions.join('、') || '';
  error.value = '';
  saving.value = false;
}

function close(): void {
  if (!saving.value) emit('close');
}

function save(): void {
  if (!form.headline.trim() && !form.targetRoles.trim() && !form.skills.trim()) {
    error.value = '请至少填写目标岗位、职业定位或核心能力之一。';
    return;
  }
  saving.value = true;
  error.value = '';
  emit('save', {
    headline: form.headline.trim(),
    targetRoles: split(form.targetRoles),
    locations: split(form.locations),
    industries: split(form.industries),
    experienceYears: form.experienceYears === '' ? null : Number(form.experienceYears),
    educationLevel: form.educationLevel,
    preferredCompanies: split(form.preferredCompanies),
    skills: split(form.skills),
    exclusions: split(form.exclusions),
    salaryFloor: form.salaryFloor === '' ? null : Number(form.salaryFloor),
  });
  window.setTimeout(() => { saving.value = false; }, 350);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== 'Tab' || !sheetRef.value) return;
  const focusable = [...sheetRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

watch(
  () => props.open,
  async (open) => {
    const app = document.querySelector<HTMLElement>('.app-shell');
    if (open) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      reset();
      app?.setAttribute('inert', '');
      document.addEventListener('keydown', onKeydown);
      await nextTick();
      closeRef.value?.focus();
    } else {
      app?.removeAttribute('inert');
      document.removeEventListener('keydown', onKeydown);
      lastFocusedElement?.focus({ preventScroll: true });
      lastFocusedElement = null;
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.querySelector<HTMLElement>('.app-shell')?.removeAttribute('inert');
  document.removeEventListener('keydown', onKeydown);
});
</script>
