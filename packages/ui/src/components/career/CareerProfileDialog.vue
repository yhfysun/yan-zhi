<template>
  <Teleport to="body">
    <Transition name="career-sheet">
      <div v-if="open" class="career-sheet-mask" @mousedown.self="close">
        <section ref="sheetRef" class="career-sheet career-profile-sheet" role="dialog" aria-modal="true" aria-labelledby="career-profile-title">
          <header class="career-sheet-head">
            <div>
              <p>会从对话和主简历自动补充，也可随时手动调整</p>
              <h2 id="career-profile-title">求职画像</h2>
            </div>
            <button ref="closeRef" class="career-icon-button" type="button" aria-label="关闭求职画像" @click="close">
              <X :size="20" />
            </button>
          </header>
          <form class="career-sheet-body career-profile-form" @submit.prevent="save">
            <label class="career-form-field">
              <span>当前职业定位</span>
              <input v-model="form.headline" type="text" maxlength="120" placeholder="例如：后端与 AI 应用平台工程师（可不填）" />
            </label>

            <div class="career-profile-primary-grid">
              <div class="career-form-field">
                <span>目标岗位</span>
                <CareerTagEditor
                  v-model="form.targetRoles"
                  :suggestions="roleSuggestions"
                  placeholder="输入岗位后回车，可连续添加多个"
                  :max-items="12"
                />
              </div>
              <div class="career-form-field">
                <span>目标地点</span>
                <CareerTagEditor
                  v-model="form.locations"
                  :suggestions="locationSuggestions"
                  placeholder="上海、杭州、远程，可添加多个"
                  :max-items="12"
                />
              </div>
            </div>

            <section class="career-experience-editor" aria-labelledby="career-experience-title">
              <header>
                <div>
                  <strong id="career-experience-title">个人职业经历</strong>
                  <small>公司、岗位、时间段分别记录，可添加多段</small>
                </div>
                <button class="career-button small" type="button" @click="addExperience">
                  <Plus :size="14" />
                  添加经历
                </button>
              </header>
              <div v-if="form.experiences.length" class="career-experience-list">
                <article v-for="(experience, index) in form.experiences" :key="experience.id" class="career-experience-card">
                  <div class="career-experience-card-head">
                    <span>经历 {{ index + 1 }}</span>
                    <button type="button" :aria-label="`删除第 ${index + 1} 段职业经历`" @click="removeExperience(index)">
                      <Trash2 :size="14" />
                    </button>
                  </div>
                  <div class="career-profile-grid">
                    <label class="career-form-field">
                      <span>公司 / 组织</span>
                      <input v-model="experience.company" type="text" maxlength="120" placeholder="例如：知行智能" />
                    </label>
                    <label class="career-form-field">
                      <span>岗位 / 职责</span>
                      <input v-model="experience.role" type="text" maxlength="120" placeholder="例如：高级后端工程师" />
                    </label>
                  </div>
                  <label class="career-form-field">
                    <span>时间段</span>
                    <input v-model="experience.period" type="text" maxlength="60" placeholder="例如：2020.03 - 2023.06 或 2023 - 至今" />
                  </label>
                  <label class="career-form-field">
                    <span>经历说明</span>
                    <textarea
                      v-model="experience.description"
                      rows="2"
                      maxlength="600"
                      placeholder="负责的方向、范围和可核验结果"
                    ></textarea>
                  </label>
                </article>
              </div>
              <button v-else class="career-experience-empty" type="button" @click="addExperience">
                <Plus :size="15" />
                <span>添加第一段职业经历</span>
              </button>
            </section>

            <div class="career-profile-grid career-profile-grid-three">
              <label class="career-form-field">
                <span>累计经验（年）</span>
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
              <label class="career-form-field">
                <span>薪资底线（K）</span>
                <input v-model="form.salaryFloor" inputmode="decimal" type="number" min="0" step="1" placeholder="25" />
              </label>
            </div>

            <div class="career-form-field">
              <span>核心能力</span>
              <CareerTagEditor
                v-model="form.skills"
                :suggestions="skillSuggestions"
                placeholder="Java、Agent、产品设计，可添加多个"
                :max-items="30"
              />
              <small>只用于匹配与排序；写入简历时仍必须绑定真实经历。</small>
            </div>

            <div class="career-profile-primary-grid">
              <div class="career-form-field">
                <span>目标行业</span>
                <CareerTagEditor
                  v-model="form.industries"
                  :suggestions="industrySuggestions"
                  placeholder="人工智能、企业软件、金融科技"
                  :max-items="10"
                />
              </div>
              <div class="career-form-field">
                <span>关注公司</span>
                <CareerTagEditor
                  v-model="form.preferredCompanies"
                  placeholder="国家电网、中国移动、目标公司"
                  :max-items="12"
                />
              </div>
            </div>

            <fieldset class="career-profile-modes">
              <legend>工作方式</legend>
              <label v-for="mode in workModeOptions" :key="mode">
                <input
                  type="checkbox"
                  :checked="form.workModes.includes(mode)"
                  @change="toggleWorkMode(mode)"
                />
                {{ mode }}
              </label>
            </fieldset>

            <div class="career-form-field">
              <span>不考虑的条件</span>
              <CareerTagEditor
                v-model="form.exclusions"
                placeholder="外包、长期驻场、频繁出差"
                :max-items="12"
              />
            </div>
            <p v-if="error" class="career-form-error" role="alert">{{ error }}</p>
          </form>
          <footer class="career-sheet-footer">
            <span>画像只用于本人岗位判断</span>
            <div>
              <button class="career-button ghost" type="button" @click="close">取消</button>
              <button class="career-button primary" type="button" :disabled="saving" @click="save">
                <Save :size="16" />
                {{ saving ? '保存中…' : '保存画像' }}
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
import { Plus, Save, Trash2, X } from 'lucide-vue-next';
import type { CareerExperience, CareerProfile } from '@yan-zhi/shared';
import CareerTagEditor from './CareerTagEditor.vue';

const props = defineProps<{
  open: boolean;
  profile: CareerProfile | null;
}>();
const emit = defineEmits<{ close: []; save: [profile: Partial<CareerProfile>] }>();

const roleSuggestions = ['后端工程师', '前端工程师', '平台工程师', '产品经理', '运营', '数据分析师', '销售'];
const locationSuggestions = ['上海', '北京', '深圳', '杭州', '广州', '成都', '武汉', '远程'];
const industrySuggestions = ['人工智能', '企业软件', '金融科技', '电商零售', '教育', '游戏', '汽车'];
const skillSuggestions = ['Java', 'Python', 'TypeScript', 'React', 'Vue', 'Agent', 'LLM', '数据分析', '项目管理'];
const workModeOptions = ['远程', '混合办公', '现场办公'];

const sheetRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLButtonElement | null>(null);
const saving = ref(false);
const error = ref('');
let lastFocusedElement: HTMLElement | null = null;
let experienceSequence = 0;
const form = reactive({
  headline: '',
  targetRoles: [] as string[],
  locations: [] as string[],
  industries: [] as string[],
  experienceYears: '',
  educationLevel: '',
  preferredCompanies: [] as string[],
  salaryFloor: '',
  skills: [] as string[],
  workModes: [] as string[],
  exclusions: [] as string[],
  experiences: [] as CareerExperience[],
});

function nextExperienceId(): string {
  experienceSequence += 1;
  return `career-exp-${Date.now()}-${experienceSequence}`;
}

function reset(): void {
  const profile = props.profile;
  form.headline = profile?.headline || '';
  form.targetRoles = [...(profile?.targetRoles || [])];
  form.locations = [...(profile?.locations || [])];
  form.industries = [...(profile?.industries || [])];
  form.experienceYears = profile?.experienceYears == null ? '' : String(profile.experienceYears);
  form.educationLevel = profile?.educationLevel || '';
  form.preferredCompanies = [...(profile?.preferredCompanies || [])];
  form.salaryFloor = profile?.salaryFloor == null ? '' : String(profile.salaryFloor);
  form.skills = [...(profile?.skills || [])];
  form.workModes = [...(profile?.workModes || [])];
  form.exclusions = [...(profile?.exclusions || [])];
  form.experiences = (profile?.experiences || []).map((item) => ({
    id: item.id || nextExperienceId(),
    company: item.company || '',
    role: item.role || '',
    period: item.period || '',
    description: item.description || '',
  }));
  error.value = '';
  saving.value = false;
}

function addExperience(): void {
  form.experiences.push({
    id: nextExperienceId(),
    company: '',
    role: '',
    period: '',
    description: '',
  });
}

function removeExperience(index: number): void {
  form.experiences.splice(index, 1);
}

function toggleWorkMode(mode: string): void {
  form.workModes = form.workModes.includes(mode)
    ? form.workModes.filter((item) => item !== mode)
    : [...form.workModes, mode];
}

function close(): void {
  if (!saving.value) emit('close');
}

function normalizedExperiences(): CareerExperience[] | null {
  const cleaned = form.experiences.map((item) => ({
    id: item.id || nextExperienceId(),
    company: item.company.trim(),
    role: item.role.trim(),
    period: item.period.trim(),
    description: item.description.trim(),
  })).filter((item) => item.company || item.role || item.period || item.description);
  if (cleaned.some((item) => !item.company || !item.role)) {
    error.value = '每段职业经历至少填写“公司 / 组织”和“岗位 / 职责”，空白项可直接删除。';
    return null;
  }
  return cleaned;
}

function save(): void {
  const experiences = normalizedExperiences();
  if (!experiences) return;
  if (!form.headline.trim()
    && !form.targetRoles.length
    && !form.skills.length
    && !experiences.length) {
    error.value = '请至少填写目标岗位、个人职业经历、职业定位或核心能力之一。';
    return;
  }
  saving.value = true;
  error.value = '';
  emit('save', {
    headline: form.headline.trim(),
    targetRoles: [...form.targetRoles],
    locations: [...form.locations],
    industries: [...form.industries],
    experienceYears: form.experienceYears === '' ? null : Number(form.experienceYears),
    experiences,
    educationLevel: form.educationLevel,
    preferredCompanies: [...form.preferredCompanies],
    workModes: [...form.workModes],
    skills: [...form.skills],
    exclusions: [...form.exclusions],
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
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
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
