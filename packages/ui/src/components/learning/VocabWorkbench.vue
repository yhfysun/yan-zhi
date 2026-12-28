<template>
  <section class="vocab-wb" data-vocab-workbench>
    <header class="vocab-head">
      <button v-if="view !== 'books'" type="button" class="vocab-back" data-vocab-back @click="goBack">返回</button>
      <div class="vocab-title">
        <b>{{ currentBook?.name || '英语单词' }}</b>
        <small v-if="currentBook && examDays !== null" data-exam-countdown>
          距考试 {{ examDays }} 天
        </small>
      </div>
      <div class="vocab-switch">
        <button type="button" :class="{ active: view === 'words' }" data-vocab-tab="words" :disabled="!activeBookId" @click="openWords">单词卡</button>
        <button type="button" :class="{ active: view === 'plan' }" data-vocab-tab="plan" :disabled="!activeBookId" @click="openPlan">学习包</button>
        <button type="button" :class="{ active: view === 'dictation' }" data-vocab-tab="dictation" :disabled="!activeBookId" @click="openDictation">听写</button>
        <button type="button" :class="{ active: view === 'round' }" data-vocab-tab="round" :disabled="!activeBookId" @click="openRound">短轮次</button>
        <button type="button" :class="{ active: view === 'report' }" data-vocab-tab="report" :disabled="!activeBookId" @click="openReport">报告</button>
      </div>
    </header>

    <div v-if="error" class="vocab-error">{{ error }}</div>

    <!-- 词书首页：考试日倒数 + 词书列表 -->
    <div v-if="view === 'books'" class="vocab-books" data-vocab-books>
      <div v-if="loading" class="vocab-empty">加载中…</div>
      <button
        v-for="book in books"
        :key="book.id"
        type="button"
        class="vocab-book"
        :data-vocab-book="book.id"
        @click="selectBook(book.id)"
      >
        <span class="vocab-book-name">{{ book.name }}</span>
        <span class="vocab-book-meta">{{ book.wordCount }} 词 · {{ book.levelCount }} 关 · 到期 {{ book.dueCount }}</span>
        <span v-if="book.examAt" class="vocab-book-exam" data-exam-countdown>考试倒数 {{ daysLeft(book.examAt) }} 天</span>
      </button>
      <div v-if="!loading && books.length === 0" class="vocab-empty">还没有词书</div>
    </div>

    <!-- 单词卡列表：三态标签（颜色 + 形状 + 文字） -->
    <div v-else-if="view === 'words'" class="vocab-words" data-vocab-words>
      <div class="vocab-exam-row">
        <label>考试日</label>
        <input type="date" :value="examDateValue" data-vocab-exam-input @change="onExamChange" />
        <button v-if="currentBook?.examAt" type="button" class="vocab-mini" @click="clearExam">清除</button>
      </div>
      <div class="vocab-filters" role="group" aria-label="筛选单词">
        <button
          v-for="f in WORD_FILTERS"
          :key="f.value"
          type="button"
          class="vocab-mini"
          :class="{ active: wordFilter === f.value }"
          :data-vocab-filter="f.value"
          @click="setWordFilter(f.value)"
        >{{ f.label }}</button>
      </div>
      <div class="vocab-chip-grid">
        <button
          v-for="w in words"
          :key="w.id"
          type="button"
          class="vocab-chip"
          :class="[`state-${w.state}`, { 'is-banned': w.banned }]"
          :data-vocab-word="w.word"
          :data-state="w.state"
          @click="openWord(w)"
        >
          <i class="vocab-shape" aria-hidden="true"></i>
          <span class="vocab-chip-word">{{ w.word }}</span>
          <em class="vocab-state-text">{{ stateLabel(w.state) }}</em>
          <span v-if="w.starred" class="vocab-star" aria-label="已星标">★</span>
          <span v-if="w.banned" class="vocab-banned-tag">屏蔽</span>
        </button>
      </div>
      <div v-if="words.length === 0" class="vocab-empty">{{ wordFilter === 'all' ? '词表为空' : '当前筛选下没有单词' }}</div>
    </div>

    <!-- 每日学习包：到期复习 + 错题 + 新词按配额组合；答后自评三档 -->
    <div v-else-if="view === 'plan'" class="vocab-plan" data-vocab-plan>
      <div v-if="planLoading" class="vocab-empty">加载中…</div>
      <template v-else>
        <!-- 配置与开始 -->
        <div v-if="!planStarted && !planResult" class="vocab-plan-setup">
          <div class="vocab-plan-summary" data-plan-summary>
            <span>今日学习包</span>
            <b data-plan-selected>复习 {{ planSelected.review }} · 错题 {{ planSelected.wrong }} · 新词 {{ planSelected.newWords }}</b>
            <em v-if="planCompletedToday" data-plan-done>今日已完成</em>
          </div>
          <div class="vocab-plan-quotas">
            <label>新词 <input v-model.number="planQuotaNew" type="number" min="0" max="50" data-plan-quota="new" /></label>
            <label>复习 <input v-model.number="planQuotaReview" type="number" min="0" max="100" data-plan-quota="review" /></label>
            <label>错题 <input v-model.number="planQuotaWrong" type="number" min="0" max="50" data-plan-quota="wrong" /></label>
            <button type="button" class="vocab-mini" data-plan-save-quota @click="savePlanQuotas">保存配额</button>
          </div>
          <div class="vocab-plan-quotas">
            <label class="vocab-plan-remind">
              <input v-model="planReminderEnabled" type="checkbox" data-plan-reminder />
              每日提醒
              <input v-model="planReminderTime" type="time" data-plan-reminder-time />
            </label>
            <button type="button" class="vocab-mini" data-plan-reminder-save @click="savePlanReminder">保存提醒</button>
          </div>
          <p class="vocab-hint">按配额组合「到期复习」「错题」「未练新词」，一次开始；答题后可自评认识/模糊/忘了，调整下次复习时间。</p>
          <div class="vocab-plan-actions">
            <button type="button" class="vocab-primary" data-plan-start :disabled="planQuestions.length === 0" @click="startPlan">开始学习包</button>
            <button type="button" class="vocab-mini" @click="openPlan">刷新</button>
          </div>
          <div v-if="planQuestions.length === 0" class="vocab-empty" data-plan-empty>今天没有新词，也没有到期复习</div>
          <div v-if="planUpcoming.length" class="vocab-plan-upcoming" data-plan-upcoming>
            <b>未来 7 天复习量</b>
            <div class="vocab-plan-bars">
              <div v-for="d in planUpcoming" :key="d.date" class="vocab-plan-bar">
                <span class="vocab-plan-bar-count">{{ d.count }}</span>
                <i :style="{ height: `${Math.max(4, Math.min(36, d.count * 6))}px` }"></i>
                <small>{{ d.date.slice(5) }}</small>
              </div>
            </div>
          </div>
        </div>

        <!-- 答题与自评 -->
        <div v-else-if="planStarted && !planResult" class="vocab-plan-run" data-plan-run>
          <div class="vocab-dict-progress">
            <span data-plan-progress>第 {{ planIndex + 1 }} / {{ planQuestions.length }} 词</span>
            <em v-if="currentPlanQuestion" class="vocab-plan-bucket">{{ bucketLabel(currentPlanQuestion.bucket) }}</em>
          </div>
          <div v-if="currentPlanQuestion" class="vocab-round-question" :data-plan-kind="currentPlanQuestion.kind">
            <template v-if="currentPlanQuestion.kind === 'choice'">
              <b class="vocab-round-word">{{ currentPlanQuestion.prompt }}</b>
              <span v-if="currentPlanQuestion.phonetic" class="vocab-phonetic">{{ currentPlanQuestion.phonetic }}</span>
              <div class="vocab-round-options">
                <button
                  v-for="opt in currentPlanQuestion.options || []"
                  :key="opt"
                  type="button"
                  class="vocab-mini"
                  :class="{ active: planPicks[currentPlanQuestion.qid] === opt }"
                  :disabled="planChecked"
                  data-plan-option
                  @click="pickPlanOption(opt)"
                >{{ opt }}</button>
              </div>
            </template>
            <template v-else-if="currentPlanQuestion.kind === 'listening'">
              <button type="button" class="vocab-mini" data-plan-play @click="playPlanAudio">🔊 播放单词</button>
              <p class="vocab-hint">{{ currentPlanQuestion.hint || '听发音，选中文释义' }}</p>
              <div class="vocab-round-options">
                <button
                  v-for="opt in currentPlanQuestion.options || []"
                  :key="opt"
                  type="button"
                  class="vocab-mini"
                  :class="{ active: planPicks[currentPlanQuestion.qid] === opt }"
                  :disabled="planChecked"
                  data-plan-option
                  @click="pickPlanOption(opt)"
                >{{ opt }}</button>
              </div>
            </template>
            <template v-else-if="currentPlanQuestion.kind === 'dictation'">
              <button type="button" class="vocab-mini" data-plan-play @click="playPlanAudio">🔊 播放单词</button>
              <p class="vocab-hint">{{ currentPlanQuestion.hint }}</p>
              <input
                v-model="planTyped[currentPlanQuestion.qid]"
                type="text"
                class="vocab-input"
                placeholder="输入听到的单词"
                data-plan-input
                autocomplete="off"
                :disabled="planChecked"
              />
            </template>
            <template v-else>
              <b class="vocab-round-word">{{ currentPlanQuestion.prompt }}</b>
              <p v-if="currentPlanQuestion.gloss" class="vocab-hint">{{ currentPlanQuestion.gloss }}</p>
              <p v-if="currentPlanQuestion.hint" class="vocab-hint">{{ currentPlanQuestion.hint }}</p>
              <input
                v-model="planTyped[currentPlanQuestion.qid]"
                type="text"
                class="vocab-input"
                placeholder="输入单词"
                data-plan-input
                autocomplete="off"
                :disabled="planChecked"
              />
            </template>
          </div>

          <div v-if="planChecked && planFeedback" class="vocab-plan-feedback" :class="{ correct: planFeedback.correct, wrong: !planFeedback.correct }" data-plan-feedback>
            <b>{{ planFeedback.correct ? '答对了' : '答错了' }}</b>
            <span v-if="!planFeedback.correct">正确答案：{{ planFeedback.expected }}</span>
            <p>{{ planFeedback.explanation }}</p>
            <div
              v-if="currentPlanQuestion && (currentPlanQuestion.kind === 'choice' || currentPlanQuestion.kind === 'listening') && (currentPlanQuestion.options || []).length"
              class="vocab-plan-options-review"
              data-plan-options-review
            >
              <span
                v-for="opt in currentPlanQuestion.options || []"
                :key="opt"
                :class="{ correct: opt === planFeedback.expected }"
              >{{ opt }}</span>
            </div>
            <p v-if="planFeedback.confusable" class="vocab-confusable" data-plan-confusable>
              <b>易混词：</b>{{ planFeedback.confusable.word }} · {{ planFeedback.confusable.gloss }}
            </p>
            <div class="vocab-plan-rate" data-plan-rate-row>
              <span>这道题你觉得自己：</span>
              <button type="button" class="vocab-mini" data-plan-rate="know" :disabled="planSubmitting" @click="ratePlan('know')">认识</button>
              <button type="button" class="vocab-mini" data-plan-rate="fuzzy" :disabled="planSubmitting" @click="ratePlan('fuzzy')">模糊</button>
              <button type="button" class="vocab-mini" data-plan-rate="forgot" :disabled="planSubmitting" @click="ratePlan('forgot')">忘了</button>
            </div>
          </div>
          <div v-else class="vocab-dict-actions">
            <button type="button" class="vocab-primary" data-plan-check :disabled="!planAnswerReady" @click="checkPlanAnswer">确认本题</button>
            <button type="button" class="vocab-mini" @click="resetPlan">返回学习包</button>
          </div>
        </div>

        <!-- 结果 -->
        <div v-else-if="planResult" class="vocab-plan-result" data-plan-result>
          <div class="vocab-stars">{{ '★'.repeat(planResult.stars) }}{{ '☆'.repeat(3 - planResult.stars) }}</div>
          <p>答对 {{ planResult.correct }} / {{ planResult.total }}（{{ planResult.pct }}%）</p>
          <ul class="vocab-result-list">
            <li v-for="r in planResult.results" :key="r.qid" :class="{ wrong: !r.correct }">
              <b>{{ r.word }}</b>
              <span>{{ r.gloss }}</span>
              <em v-if="!r.correct">你答：{{ r.given || '（空）' }} · 正确答案：{{ r.expected }}</em>
              <small v-if="r.selfRating" class="vocab-plan-rate-tag">自评：{{ selfRatingLabel(r.selfRating) }}</small>
            </li>
          </ul>
          <div class="vocab-dict-actions">
            <button type="button" class="vocab-primary" data-plan-again @click="openPlan">再来一组</button>
            <button type="button" class="vocab-mini" @click="openWords">看单词卡</button>
          </div>
        </div>
      </template>
    </div>

    <!-- 听写闭环 -->
    <div v-else-if="view === 'dictation'" class="vocab-dictation" data-vocab-dictation>
      <div v-if="!dictationStarted" class="vocab-dict-setup">
        <div class="vocab-dict-row">
          <span>选词数量</span>
          <button
            v-for="opt in DICT_SIZE_OPTIONS"
            :key="String(opt.value)"
            type="button"
            class="vocab-mini"
            :class="{ active: dictSize === opt.value }"
            :data-dict-size="String(opt.value)"
            @click="dictSize = opt.value"
          >{{ opt.label }}</button>
        </div>
        <div class="vocab-dict-row">
          <span>每词遍数</span>
          <input v-model.number="dictRepeat" type="number" min="1" max="3" data-dict-repeat />
          <span>间隔（秒）</span>
          <input v-model.number="dictInterval" type="number" min="3" max="15" data-dict-interval />
        </div>
        <button type="button" class="vocab-primary" data-dict-start @click="startDictation()">开始听写</button>
        <p class="vocab-hint">支持锁屏/后台继续：原生 TTS 会在后台依次报词；无 TTS 时显示单词文本提示。</p>
      </div>

      <div v-else class="vocab-dict-run">
        <div class="vocab-dict-progress">
          <span>第 {{ dictIndex + 1 }} / {{ dictWords.length }} 词</span>
          <button type="button" class="vocab-mini" data-dict-slow @click="playCurrent(true)">慢速</button>
          <button type="button" class="vocab-mini" data-dict-replay @click="playCurrent(false)">重播</button>
          <button type="button" class="vocab-mini" data-dict-hint @click="revealHint">提示</button>
        </div>
        <div class="vocab-dict-current" data-dict-current>
          <span v-if="!ttsAvailable" class="vocab-dict-text">{{ dictWords[dictIndex]?.word }}</span>
          <span v-else>🔊 听音拼写</span>
        </div>
        <p v-if="dictHint" class="vocab-hint" data-dict-hint-text>{{ dictHint }}</p>
        <input
          v-model="dictInputs[dictWords[dictIndex]?.id || '']"
          type="text"
          class="vocab-input"
          placeholder="输入听到的单词"
          data-dict-input
          autocomplete="off"
          @keyup.enter="nextWord"
        />
        <div class="vocab-dict-actions">
          <button type="button" class="vocab-mini" @click="nextWord">下一个</button>
          <button type="button" class="vocab-primary" data-dict-submit @click="submitDictation">统一对答案</button>
        </div>
      </div>

      <div v-if="dictResult" class="vocab-dict-result" data-dict-result>
        <div class="vocab-stars">{{ '★'.repeat(dictResult.stars) }}{{ '☆'.repeat(3 - dictResult.stars) }}</div>
        <p>答对 {{ dictResult.correct }} / {{ dictResult.total }}（{{ dictResult.pct }}%）</p>
        <ul class="vocab-result-list">
          <li v-for="r in dictResult.results" :key="r.wordId" :class="{ wrong: !r.correct }">
            <b>{{ r.word }}</b>
            <span>{{ r.gloss }}</span>
            <em v-if="!r.correct">你答：{{ r.given || '（空）' }}</em>
          </li>
        </ul>
        <div class="vocab-dict-actions">
          <button v-if="wrongWords.length" type="button" class="vocab-primary" data-dict-retry-wrong @click="retryWrongOnly">
            只重练错词（{{ wrongWords.length }}）
          </button>
          <button type="button" class="vocab-mini" @click="resetDictation">重新选词</button>
        </div>
      </div>
    </div>

    <!-- 短轮次：10 词一轮、每轮星星评分、错词一键重练 -->
    <div v-else-if="view === 'round'" class="vocab-round" data-vocab-round>
      <div v-if="roundLoading" class="vocab-empty">加载中…</div>
      <div v-else-if="roundError" class="vocab-error">{{ roundError }}</div>
      <template v-else-if="roundQuestions.length">
        <div v-if="!roundResult" class="vocab-round-run">
          <div class="vocab-dict-progress">
            <span data-round-progress>第 {{ roundIndex + 1 }} / {{ roundQuestions.length }} 词 · 10 词一轮</span>
            <button type="button" class="vocab-mini" :disabled="roundIndex <= 0" @click="roundIndex -= 1">上一题</button>
            <button type="button" class="vocab-mini" :disabled="roundIndex >= roundQuestions.length - 1" @click="roundIndex += 1">下一题</button>
          </div>
          <div v-if="currentRoundQuestion" class="vocab-round-question" :data-round-kind="currentRoundQuestion.kind">
            <template v-if="currentRoundQuestion.kind === 'choice'">
              <b class="vocab-round-word">{{ currentRoundQuestion.prompt }}</b>
              <span v-if="currentRoundQuestion.phonetic" class="vocab-phonetic">{{ currentRoundQuestion.phonetic }}</span>
              <div class="vocab-round-options">
                <button
                  v-for="opt in currentRoundQuestion.options || []"
                  :key="opt"
                  type="button"
                  class="vocab-mini"
                  :class="{ active: roundPicks[currentRoundQuestion.qid] === opt }"
                  @click="pickRoundOption(opt)"
                >{{ opt }}</button>
              </div>
            </template>
            <template v-else-if="currentRoundQuestion.kind === 'listening'">
              <button type="button" class="vocab-mini" data-round-play @click="playRoundAudio">🔊 播放单词</button>
              <p class="vocab-hint">{{ currentRoundQuestion.hint || '听发音，选中文释义' }}</p>
              <div class="vocab-round-options">
                <button
                  v-for="opt in currentRoundQuestion.options || []"
                  :key="opt"
                  type="button"
                  class="vocab-mini"
                  :class="{ active: roundPicks[currentRoundQuestion.qid] === opt }"
                  @click="pickRoundOption(opt)"
                >{{ opt }}</button>
              </div>
            </template>
            <template v-else-if="currentRoundQuestion.kind === 'dictation'">
              <button type="button" class="vocab-mini" data-round-play @click="playRoundAudio">🔊 播放单词</button>
              <p class="vocab-hint">{{ currentRoundQuestion.hint }}</p>
              <input
                v-model="roundTyped[currentRoundQuestion.qid]"
                type="text"
                class="vocab-input"
                placeholder="输入听到的单词"
                data-round-input
                autocomplete="off"
              />
            </template>
            <template v-else>
              <b class="vocab-round-word">{{ currentRoundQuestion.prompt }}</b>
              <p v-if="currentRoundQuestion.gloss" class="vocab-hint">{{ currentRoundQuestion.gloss }}</p>
              <p v-if="currentRoundQuestion.hint" class="vocab-hint">{{ currentRoundQuestion.hint }}</p>
              <input
                v-model="roundTyped[currentRoundQuestion.qid]"
                type="text"
                class="vocab-input"
                placeholder="输入单词"
                data-round-input
                autocomplete="off"
              />
            </template>
          </div>
          <div class="vocab-dict-actions">
            <button type="button" class="vocab-primary" data-round-submit @click="submitRound">交卷评分</button>
            <button type="button" class="vocab-mini" @click="openRound">换一轮</button>
          </div>
        </div>

        <div v-else class="vocab-round-result" data-round-result>
          <div class="vocab-stars">{{ '★'.repeat(roundResult.stars) }}{{ '☆'.repeat(3 - roundResult.stars) }}</div>
          <p>答对 {{ roundResult.correct }} / {{ roundResult.total }}（{{ roundResult.pct }}%）</p>
          <ul class="vocab-result-list">
            <li v-for="r in roundResult.results" :key="r.qid" :class="{ wrong: !r.correct }">
              <b>{{ r.word }}</b>
              <span v-if="r.expected">正确答案：{{ r.expected }}</span>
              <em v-if="!r.correct">你答：{{ r.given || '（空）' }}</em>
            </li>
          </ul>
          <div class="vocab-dict-actions">
            <button
              v-if="roundWrongQuestions.length"
              type="button"
              class="vocab-primary"
              data-round-retry-wrong
              @click="retryRoundWrong"
            >只重练错词（{{ roundWrongQuestions.length }}）</button>
            <button type="button" class="vocab-mini" @click="openRound">再来一轮</button>
          </div>
        </div>
      </template>
      <div v-else class="vocab-empty">当前没有到期复习词</div>
    </div>

    <!-- 学习报告：分题型正确率 / 近 7 天 / 三态统计 + 备份快照 -->
    <div v-else-if="view === 'report'" class="vocab-report" data-vocab-report>
      <div v-if="reportLoading" class="vocab-empty">加载中…</div>
      <template v-else-if="report">
        <div class="vocab-plan-summary">
          <span>学习报告</span>
          <b data-report-total>累计 {{ report.totals.answers }} 题 · 正确率 {{ report.totals.pct }}%</b>
        </div>
        <div class="vocab-report-states" data-report-states>
          新词 {{ report.states.new }} · 学习中 {{ report.states.learning }} · 已掌握 {{ report.states.mastered }} · 到期 {{ report.dueCount }} · 错题 {{ report.wrongCount }}
        </div>
        <div v-if="report.byKind.length" class="vocab-report-kinds" data-report-kinds>
          <div v-for="k in report.byKind" :key="k.kind" class="vocab-report-kind">
            <span>{{ kindLabel(k.kind) }}</span>
            <b>{{ k.correct }}/{{ k.total }}（{{ k.pct }}%）</b>
            <i :style="{ width: `${k.pct}%` }"></i>
          </div>
        </div>
        <p v-else class="vocab-hint">还没有分题型数据</p>
        <div class="vocab-plan-upcoming" data-report-7d>
          <b>近 7 天练习量</b>
          <div class="vocab-plan-bars">
            <div v-for="d in report.last7d" :key="d.date" class="vocab-plan-bar">
              <span class="vocab-plan-bar-count">{{ d.count }}</span>
              <i :style="{ height: `${Math.max(4, Math.min(36, d.count * 6))}px` }"></i>
              <small>{{ d.date.slice(5) }}</small>
            </div>
          </div>
        </div>
        <div class="vocab-plan-actions">
          <button type="button" class="vocab-mini" data-report-backup @click="createBackup">立即备份</button>
          <button type="button" class="vocab-mini" data-report-restore :disabled="!backups.length" @click="restoreLatestBackup">恢复最近快照</button>
        </div>
        <p v-if="backupNote" class="vocab-hint" data-backup-note>{{ backupNote }}</p>
      </template>
      <div v-else class="vocab-empty">还没有学习记录</div>
    </div>

    <!-- 单词卡详情浮层 -->
    <div v-if="activeWord" class="vocab-card-mask" @click.self="activeWord = null">
      <div class="vocab-card" role="dialog" aria-label="单词卡详情" data-word-card>
        <header class="vocab-card-head">
          <div>
            <h3>{{ activeWord.word }}</h3>
            <span v-if="activeWord.phonetic" class="vocab-phonetic">{{ activeWord.phonetic }}</span>
          </div>
          <button type="button" class="vocab-mini" aria-label="关闭单词卡" @click="activeWord = null">关闭</button>
        </header>
        <div class="vocab-card-tags">
          <span class="vocab-chip" :class="`state-${activeWord.state}`">
            <i class="vocab-shape" aria-hidden="true"></i>{{ stateLabel(activeWord.state) }}
          </span>
          <span class="vocab-remaining" data-word-remaining>
            距已掌握还差 {{ activeWord.remaining }} 次
          </span>
        </div>
        <button type="button" class="vocab-mini" data-word-speak @click="speak(activeWord.word)">🔊 发音</button>
        <div class="vocab-card-actions">
          <button type="button" class="vocab-mini" :class="{ active: activeWord.starred }" data-word-star :disabled="markBusy" @click="toggleStar">
            {{ activeWord.starred ? '★ 已星标' : '☆ 星标' }}
          </button>
          <button type="button" class="vocab-mini" :class="{ active: activeWord.banned }" data-word-ban :disabled="markBusy" @click="toggleBan">
            {{ activeWord.banned ? '取消屏蔽' : '屏蔽单词' }}
          </button>
        </div>
        <p class="vocab-gloss" data-word-gloss>{{ activeWord.gloss }}</p>
        <p v-if="activeWord.example" class="vocab-example">{{ activeWord.example }}</p>
        <p v-if="activeWord.rareMeaning" class="vocab-rare" data-word-rare>
          <b>熟词僻义：</b>{{ activeWord.rareMeaning.rare }}（常见：{{ activeWord.rareMeaning.common }}）
        </p>
        <p v-if="activeWord.confusable" class="vocab-confusable" data-word-confusable>
          <b>易混词：</b>{{ activeWord.confusable.word }} · {{ activeWord.confusable.gloss }}
        </p>
        <div class="vocab-note">
          <label>助记笔记</label>
          <textarea v-model="activeWord.note" rows="2" maxlength="1000" placeholder="词根词缀、熟词僻义、易错提醒…" data-word-note></textarea>
          <button type="button" class="vocab-mini" data-word-note-save :disabled="markBusy" @click="saveWordNote">保存笔记</button>
        </div>
        <div class="vocab-history">
          <b>最近答题记录</b>
          <ul v-if="(activeWord.recentAnswers || []).length">
            <li v-for="a in activeWord.recentAnswers || []" :key="a.id" :class="{ wrong: !a.correct }">
              {{ a.kind }} · {{ a.correct ? '答对' : `答错（你：${a.given || '空'}）` }}<template v-if="a.selfRating"> · 自评 {{ selfRatingLabel(a.selfRating) }}</template> · {{ formatTime(a.createdAt) }}
            </li>
          </ul>
          <p v-else class="vocab-hint">还没有答题记录</p>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { api } from '../../api/client';
import { nativeSpeak, nativeStopTts } from '../../utils/nativeTts';

interface BookItem {
  id: string;
  name: string;
  wordCount: number;
  levelCount: number;
  dueCount: number;
  examAt: number | null;
}
interface WordItem {
  id: string;
  word: string;
  phonetic: string | null;
  gloss: string;
  example: string | null;
  box: number;
  state: 'new' | 'learning' | 'mastered';
  remaining: number;
  starred?: boolean;
  banned?: boolean;
  note?: string;
  hint?: string;
}
interface WordDetail extends WordItem {
  starred: boolean;
  banned: boolean;
  note: string;
  rareMeaning?: { common: string; rare: string } | null;
  confusable?: { word: string; gloss: string } | null;
  recentAnswers: Array<{ id: string; kind: string; correct: boolean; given: string | null; expected: string | null; selfRating?: string | null; createdAt: number }>;
}
interface WordReport {
  bookId: string;
  totals: { answers: number; correct: number; pct: number };
  byKind: Array<{ kind: string; total: number; correct: number; pct: number }>;
  last7d: Array<{ date: string; count: number }>;
  states: { new: number; learning: number; mastered: number };
  dueCount: number;
  wrongCount: number;
}
interface BackupItem { id: string; createdAt: number; counts: Record<string, number> }
interface DictationResult {
  correct: number;
  total: number;
  stars: number;
  pct: number;
  results: Array<{ wordId: string; word: string; correct: boolean; expected: string; given: string; gloss: string }>;
}

const view = ref<'books' | 'words' | 'plan' | 'dictation' | 'round' | 'report'>('books');
const wordFilter = ref('all');
const WORD_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'starred', label: '星标' },
  { value: 'wrong', label: '错题' },
  { value: 'unlearned', label: '未学' },
  { value: 'banned', label: '已屏蔽' },
];
const markBusy = ref(false);
const books = ref<BookItem[]>([]);
const activeBookId = ref('');
const words = ref<WordItem[]>([]);
const activeWord = ref<WordDetail | null>(null);
const loading = ref(false);
const error = ref('');
const examDateValue = ref('');

const DICT_SIZE_OPTIONS: Array<{ value: number | 'all'; label: string }> = [
  { value: 10, label: '10 词' },
  { value: 20, label: '20 词' },
  { value: 'all', label: '全部' },
];
const dictSize = ref<number | 'all'>(10);
const dictRepeat = ref(1);
const dictInterval = ref(5);
const dictationStarted = ref(false);
const dictWords = ref<WordItem[]>([]);
const dictInputs = reactive<Record<string, string>>({});
const dictIndex = ref(0);
const dictHint = ref('');
const dictHintStep = ref(0);
const dictResult = ref<DictationResult | null>(null);
const ttsAvailable = ref(true);
let dictTimer: ReturnType<typeof setTimeout> | null = null;
let dictRunSeq = 0;

// ── 短轮次（10 词一轮、星星评分、错词一键重练） ─────────────────────────────
interface RoundQuestion {
  kind: 'choice' | 'spelling' | 'dictation' | 'cloze' | 'listening' | 'word_form';
  qid: string;
  wordId: string;
  prompt?: string;
  phonetic?: string | null;
  options?: string[];
  gloss?: string;
  hint?: string;
  audio?: string;
}
interface RoundResult {
  correct: number;
  total: number;
  stars: number;
  pct: number;
  results: Array<{ qid: string; word: string; correct: boolean; expected: string; given: string | null }>;
}
const roundQuestions = ref<RoundQuestion[]>([]);
const roundIndex = ref(0);
const roundPicks = reactive<Record<string, string>>({});
const roundTyped = reactive<Record<string, string>>({});
const roundResult = ref<RoundResult | null>(null);
const roundLoading = ref(false);
const roundError = ref('');

// ── 每日学习包 + 自评三档（2026-12-27 英语线 P0） ───────────────────────────
type PlanBucket = 'review' | 'wrong' | 'new';
type SelfRating = 'know' | 'fuzzy' | 'forgot';
interface DailyPlanQuestion extends RoundQuestion {
  bucket: PlanBucket;
}
interface DailyPlanView {
  bookId: string;
  date: string;
  quotas: { newWords: number; review: number; wrong: number };
  reminder?: { enabled: boolean; time: string };
  available: { review: number; wrong: number; newWords: number };
  selected: { review: number; wrong: number; newWords: number };
  questions: DailyPlanQuestion[];
  totalWords: number;
  upcoming7d: Array<{ date: string; count: number }>;
  completedToday: boolean;
}
interface PlanFeedback {
  correct: boolean;
  word: string;
  expected: string;
  gloss: string;
  explanation: string;
  confusable?: { word: string; gloss: string } | null;
}
interface PlanAnswerPayload {
  qid: string;
  kind: RoundQuestion['kind'];
  picked?: string;
  typed?: string;
  selfRating?: SelfRating;
}
interface DailyPlanResult {
  correct: number;
  total: number;
  stars: number;
  pct: number;
  results: Array<{
    qid: string;
    wordId: string;
    word: string;
    correct: boolean;
    expected: string;
    given: string | null;
    gloss: string;
    selfRating: SelfRating | null;
    box: number;
    dueAt: number | null;
    bucket?: PlanBucket;
    confusable?: { word: string; gloss: string } | null;
  }>;
}

const planLoading = ref(false);
const planQuotaNew = ref(10);
const planQuotaReview = ref(20);
const planQuotaWrong = ref(10);
const planQuestions = ref<DailyPlanQuestion[]>([]);
const planSelected = ref({ review: 0, wrong: 0, newWords: 0 });
const planAvailable = ref({ review: 0, wrong: 0, newWords: 0 });
const planUpcoming = ref<Array<{ date: string; count: number }>>([]);
const planCompletedToday = ref(false);
const planStarted = ref(false);
const planIndex = ref(0);
const planPicks = reactive<Record<string, string>>({});
const planTyped = reactive<Record<string, string>>({});
const planChecked = ref(false);
const planFeedback = ref<PlanFeedback | null>(null);
const planAnswerMap = reactive<Record<string, PlanAnswerPayload>>({});
const planResult = ref<DailyPlanResult | null>(null);
const planSubmitting = ref(false);
const planReminderEnabled = ref(false);
const planReminderTime = ref('20:00');

const report = ref<WordReport | null>(null);
const reportLoading = ref(false);
const backups = ref<BackupItem[]>([]);
const backupNote = ref('');

const currentBook = computed(() => books.value.find((b) => b.id === activeBookId.value) || null);
const examDays = computed(() => (currentBook.value?.examAt ? daysLeft(currentBook.value.examAt) : null));
const currentPlanQuestion = computed<DailyPlanQuestion | null>(() => planQuestions.value[planIndex.value] || null);
const planAnswerReady = computed(() => {
  const q = currentPlanQuestion.value;
  if (!q) return false;
  if (q.kind === 'choice' || q.kind === 'listening') return !!planPicks[q.qid];
  return !!String(planTyped[q.qid] || '').trim();
});
const wrongWords = computed(() => {
  const wrongIds = new Set((dictResult.value?.results || []).filter((r) => !r.correct).map((r) => r.wordId));
  return dictWords.value.filter((w) => wrongIds.has(w.id));
});
const currentRoundQuestion = computed<RoundQuestion | null>(() => roundQuestions.value[roundIndex.value] || null);
const roundWrongQuestions = computed(() => {
  // review/submit 的结果按 qid 回传（不含 wordId），按题号映射回原题
  const wrongQids = new Set((roundResult.value?.results || []).filter((r) => !r.correct).map((r) => r.qid));
  return roundQuestions.value.filter((q) => wrongQids.has(q.qid));
});

function unwrap<T>(result: any): T {
  if (result?.error) throw new Error(String(result.error));
  return (result?.data ?? result) as T;
}

function stateLabel(state: string): string {
  if (state === 'mastered') return '已掌握';
  if (state === 'learning') return '学习中';
  return '新词';
}

function bucketLabel(bucket: PlanBucket): string {
  if (bucket === 'review') return '到期复习';
  if (bucket === 'wrong') return '错题';
  return '新词';
}

function selfRatingLabel(rating: string | null | undefined): string {
  if (rating === 'know') return '认识';
  if (rating === 'fuzzy') return '模糊';
  if (rating === 'forgot') return '忘了';
  return '';
}

function kindLabel(kind: string): string {
  const map: Record<string, string> = {
    choice: '英译汉',
    spelling: '汉译英',
    dictation: '听音拼写',
    cloze: '例句填词',
    listening: '听音选义',
    word_form: '词形变化',
  };
  return map[kind] || kind;
}

function daysLeft(examAt: number): number {
  return Math.max(0, Math.ceil((examAt - Date.now()) / 86_400_000));
}

function formatTime(ms: number): string {
  try { return new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}

async function loadBooks(): Promise<void> {
  loading.value = true;
  error.value = '';
  try {
    books.value = unwrap<BookItem[]>(await api.get('/learning/books')) || [];
  } catch (e: any) {
    error.value = '加载词书失败：' + (e?.message || e);
  } finally {
    loading.value = false;
  }
}

function selectBook(id: string): void {
  activeBookId.value = id;
  wordFilter.value = 'all';
  openWords();
}

function setWordFilter(value: string): void {
  wordFilter.value = value;
  void openWords();
}

function goBack(): void {
  stopDictation();
  if (view.value === 'dictation' && dictationStarted.value) { resetDictation(); return; }
  if (view.value === 'plan' && (planStarted.value || planResult.value)) { void resetPlan(); return; }
  view.value = 'books';
}

async function openWords(): Promise<void> {
  if (!activeBookId.value) return;
  stopDictation();
  view.value = 'words';
  error.value = '';
  try {
    const filterQuery = wordFilter.value && wordFilter.value !== 'all' ? `&filter=${encodeURIComponent(wordFilter.value)}` : '';
    const page = unwrap<{ words: WordItem[] }>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/words?size=200${filterQuery}`));
    words.value = page?.words || [];
    const exam = currentBook.value?.examAt;
    examDateValue.value = exam ? new Date(exam).toISOString().slice(0, 10) : '';
  } catch (e: any) {
    error.value = '加载单词失败：' + (e?.message || e);
  }
}

async function openWord(w: WordItem): Promise<void> {
  try {
    activeWord.value = unwrap<WordDetail>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/words/${encodeURIComponent(w.id)}`));
  } catch (e: any) {
    error.value = '加载单词卡失败：' + (e?.message || e);
  }
}

async function saveWordMark(patch: { starred?: boolean; banned?: boolean; note?: string }): Promise<void> {
  if (!activeWord.value || markBusy.value) return;
  markBusy.value = true;
  error.value = '';
  try {
    const res = unwrap<{ starred: boolean; banned: boolean; note: string }>(await api.patch(
      `/learning/books/${encodeURIComponent(activeBookId.value)}/words/${encodeURIComponent(activeWord.value.id)}/mark`,
      patch,
    ));
    Object.assign(activeWord.value, res);
    const item = words.value.find((w) => w.id === activeWord.value?.id);
    if (item) Object.assign(item, res);
  } catch (e: any) {
    error.value = '保存单词标记失败：' + (e?.message || e);
  } finally {
    markBusy.value = false;
  }
}

function toggleStar(): void {
  if (!activeWord.value) return;
  void saveWordMark({ starred: !activeWord.value.starred });
}

function toggleBan(): void {
  if (!activeWord.value) return;
  void saveWordMark({ banned: !activeWord.value.banned });
}

function saveWordNote(): void {
  if (!activeWord.value) return;
  void saveWordMark({ note: activeWord.value.note || '' });
}

async function onExamChange(event: Event): Promise<void> {
  const value = (event.target as HTMLInputElement).value;
  if (!value) return;
  const examAt = new Date(`${value}T08:00:00`).getTime();
  try {
    unwrap(await api.patch(`/learning/books/${encodeURIComponent(activeBookId.value)}/exam`, { examAt }));
    await loadBooks();
  } catch (e: any) {
    error.value = '设置考试日失败：' + (e?.message || e);
  }
}

async function clearExam(): Promise<void> {
  try {
    unwrap(await api.patch(`/learning/books/${encodeURIComponent(activeBookId.value)}/exam`, { examAt: null }));
    await loadBooks();
  } catch (e: any) {
    error.value = '清除考试日失败：' + (e?.message || e);
  }
}

// ── TTS：原生优先（锁屏/后台可继续），回落 WebView speechSynthesis ───────────
async function speak(text: string, slow = false): Promise<boolean> {
  const native = await nativeSpeak(text, 'en-US');
  if (native) return true;
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = slow ? 0.6 : 1;
      window.speechSynthesis.speak(utter);
      return true;
    }
  } catch { /* fallthrough */ }
  return false;
}

function stopDictation(): void {
  dictRunSeq += 1;
  if (dictTimer) { clearTimeout(dictTimer); dictTimer = null; }
  try { nativeStopTts(); } catch { /* ignore */ }
  try { if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel(); } catch { /* ignore */ }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(Number(value) || min)));
}

async function openDictation(): Promise<void> {
  if (!activeBookId.value) return;
  view.value = 'dictation';
  resetDictation();
  error.value = '';
  try {
    const res = unwrap<{ words: WordItem[] }>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/dictation?size=all`));
    words.value = res?.words || [];
  } catch (e: any) {
    error.value = '加载听写词表失败：' + (e?.message || e);
  }
}

function resetDictation(): void {
  stopDictation();
  dictationStarted.value = false;
  dictResult.value = null;
  dictWords.value = [];
  dictIndex.value = 0;
  dictHint.value = '';
  dictHintStep.value = 0;
  for (const key of Object.keys(dictInputs)) delete dictInputs[key];
}

async function startDictation(targetWords?: WordItem[]): Promise<void> {
  stopDictation();
  const pool = targetWords || words.value;
  if (!pool.length) {
    try {
      const res = unwrap<{ words: WordItem[] }>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/dictation?size=${dictSize.value}`));
      dictWords.value = res?.words || [];
    } catch (e: any) {
      error.value = '加载听写词表失败：' + (e?.message || e);
      return;
    }
  } else if (targetWords) {
    dictWords.value = [...targetWords];
  } else {
    dictWords.value = dictSize.value === 'all' ? [...pool] : pool.slice(0, Number(dictSize.value));
  }
  if (!dictWords.value.length) { error.value = '没有可听写的单词'; return; }
  dictResult.value = null;
  dictIndex.value = 0;
  dictHint.value = '';
  dictHintStep.value = 0;
  for (const key of Object.keys(dictInputs)) delete dictInputs[key];
  dictationStarted.value = true;
  const seq = ++dictRunSeq;
  await playSequence(seq);
}

/** 自动报词：每词 1–3 遍、间隔 3–15 秒（锁屏/后台依赖原生 TTS 继续） */
async function playSequence(seq: number): Promise<void> {
  const repeat = clamp(dictRepeat.value, 1, 3);
  const intervalMs = clamp(dictInterval.value, 3, 15) * 1000;
  const word = dictWords.value[dictIndex.value];
  if (!word) return;
  for (let i = 0; i < repeat; i += 1) {
    if (seq !== dictRunSeq) return;
    const ok = await speak(word.word, false);
    if (seq !== dictRunSeq) return;
    ttsAvailable.value = ok;
    if (i < repeat - 1) {
      await new Promise<void>((resolve) => { dictTimer = setTimeout(resolve, intervalMs); });
    }
  }
  if (seq !== dictRunSeq) return;
  if (dictIndex.value < dictWords.value.length - 1) {
    dictTimer = setTimeout(() => {
      if (seq !== dictRunSeq) return;
      dictIndex.value += 1;
      dictHint.value = '';
      dictHintStep.value = 0;
      void playSequence(seq);
    }, intervalMs);
  }
}

function playCurrent(slow: boolean): void {
  const word = dictWords.value[dictIndex.value];
  if (!word) return;
  void speak(word.word, slow).then((ok) => { ttsAvailable.value = ok; });
}

function nextWord(): void {
  if (dictIndex.value < dictWords.value.length - 1) {
    dictIndex.value += 1;
    dictHint.value = '';
    dictHintStep.value = 0;
    void playSequence(++dictRunSeq);
  }
}

/** 提示阶梯：字母数 → 首字母 → 前半段字母 */
function revealHint(): void {
  const word = dictWords.value[dictIndex.value];
  if (!word) return;
  const letters = [...word.word];
  const step = dictHintStep.value;
  if (step === 0) {
    dictHint.value = `${letters.length} 个字母`;
  } else if (step === 1) {
    dictHint.value = `${letters[0]}${'＿'.repeat(Math.max(0, letters.length - 1))}`;
  } else {
    const visible = Math.max(1, Math.ceil(letters.length / 2));
    dictHint.value = `${letters.slice(0, visible).join('')}${'＿'.repeat(Math.max(0, letters.length - visible))}`;
  }
  dictHintStep.value = Math.min(2, step + 1);
}

async function submitDictation(): Promise<void> {
  stopDictation();
  const items = dictWords.value.map((w) => ({ wordId: w.id, answer: dictInputs[w.id] || '' }));
  try {
    dictResult.value = unwrap<DictationResult>(await api.post(
      `/learning/books/${encodeURIComponent(activeBookId.value)}/dictation/submit`,
      { items },
    ));
    dictationStarted.value = false;
  } catch (e: any) {
    error.value = '提交听写失败：' + (e?.message || e);
  }
}

function retryWrongOnly(): void {
  const wrong = wrongWords.value;
  if (!wrong.length) return;
  dictWords.value = wrong.map((w) => ({ ...w }));
  dictResult.value = null;
  dictIndex.value = 0;
  dictHint.value = '';
  dictHintStep.value = 0;
  for (const key of Object.keys(dictInputs)) delete dictInputs[key];
  dictationStarted.value = true;
  void playSequence(++dictRunSeq);
}

// ── 短轮次交互 ─────────────────────────────────────────────────────────────
function resetRoundAnswers(): void {
  for (const key of Object.keys(roundPicks)) delete roundPicks[key];
  for (const key of Object.keys(roundTyped)) delete roundTyped[key];
}

async function openRound(): Promise<void> {
  if (!activeBookId.value) return;
  stopDictation();
  view.value = 'round';
  roundLoading.value = true;
  roundError.value = '';
  roundResult.value = null;
  roundQuestions.value = [];
  roundIndex.value = 0;
  resetRoundAnswers();
  try {
    const res = unwrap<{ questions: RoundQuestion[] }>(await api.get('/learning/review?limit=10'));
    roundQuestions.value = (res?.questions || []).slice(0, 10);
  } catch (e: any) {
    roundError.value = '加载短轮次失败：' + (e?.message || e);
  } finally {
    roundLoading.value = false;
  }
}

function pickRoundOption(opt: string): void {
  const q = currentRoundQuestion.value;
  if (!q) return;
  roundPicks[q.qid] = opt;
}

function playRoundAudio(): void {
  const q = currentRoundQuestion.value;
  if (q?.audio) void speak(q.audio);
}

function buildRoundAnswers() {
  return roundQuestions.value.map((q) => (
    q.kind === 'choice' || q.kind === 'listening'
      ? { qid: q.qid, kind: q.kind, picked: roundPicks[q.qid] || '' }
      : { qid: q.qid, kind: q.kind, typed: roundTyped[q.qid] || '' }
  ));
}

async function submitRound(): Promise<void> {
  if (!roundQuestions.value.length) return;
  try {
    const res = await api.post('/learning/review/submit', {
      questions: roundQuestions.value,
      answers: buildRoundAnswers(),
    });
    roundResult.value = unwrap<RoundResult>(res);
  } catch (e: any) {
    roundError.value = '提交短轮次失败：' + (e?.message || e);
  }
}

function retryRoundWrong(): void {
  const wrong = roundWrongQuestions.value;
  if (!wrong.length) return;
  roundQuestions.value = wrong.map((q) => ({ ...q }));
  roundResult.value = null;
  roundIndex.value = 0;
  resetRoundAnswers();
}

// ── 每日学习包交互 ──────────────────────────────────────────────────────────
function resetPlanState(): void {
  planStarted.value = false;
  planIndex.value = 0;
  planChecked.value = false;
  planFeedback.value = null;
  planResult.value = null;
  for (const key of Object.keys(planPicks)) delete planPicks[key];
  for (const key of Object.keys(planTyped)) delete planTyped[key];
  for (const key of Object.keys(planAnswerMap)) delete planAnswerMap[key];
}

function applyPlanData(data: DailyPlanView): void {
  planQuestions.value = Array.isArray(data?.questions) ? data.questions : [];
  planSelected.value = data?.selected || { review: 0, wrong: 0, newWords: 0 };
  planAvailable.value = data?.available || { review: 0, wrong: 0, newWords: 0 };
  planUpcoming.value = Array.isArray(data?.upcoming7d) ? data.upcoming7d : [];
  planCompletedToday.value = !!data?.completedToday;
  if (data?.quotas) {
    planQuotaNew.value = data.quotas.newWords;
    planQuotaReview.value = data.quotas.review;
    planQuotaWrong.value = data.quotas.wrong;
  }
  if (data?.reminder) {
    planReminderEnabled.value = !!data.reminder.enabled;
    planReminderTime.value = data.reminder.time || '20:00';
  }
}

async function openPlan(): Promise<void> {
  if (!activeBookId.value) return;
  stopDictation();
  view.value = 'plan';
  error.value = '';
  resetPlanState();
  planLoading.value = true;
  try {
    const data = unwrap<DailyPlanView>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/daily-plan`));
    applyPlanData(data);
  } catch (e: any) {
    error.value = '加载学习包失败：' + (e?.message || e);
  } finally {
    planLoading.value = false;
  }
}

async function savePlanQuotas(): Promise<void> {
  if (!activeBookId.value) return;
  error.value = '';
  try {
    unwrap(await api.put(`/learning/books/${encodeURIComponent(activeBookId.value)}/daily-plan/config`, {
      newWords: clamp(planQuotaNew.value, 0, 50),
      review: clamp(planQuotaReview.value, 0, 100),
      wrong: clamp(planQuotaWrong.value, 0, 50),
    }));
    await openPlan();
  } catch (e: any) {
    error.value = '保存学习包配额失败：' + (e?.message || e);
  }
}

async function savePlanReminder(): Promise<void> {
  if (!activeBookId.value) return;
  error.value = '';
  try {
    const res = unwrap<{ enabled: boolean; time: string }>(await api.put(
      `/learning/books/${encodeURIComponent(activeBookId.value)}/daily-plan/reminder`,
      { enabled: planReminderEnabled.value, time: planReminderTime.value || '20:00' },
    ));
    planReminderEnabled.value = !!res?.enabled;
    planReminderTime.value = res?.time || planReminderTime.value;
  } catch (e: any) {
    error.value = '保存提醒失败：' + (e?.message || e);
  }
}

function maybeSpeakPlan(): void {
  const q = currentPlanQuestion.value;
  if (q?.kind === 'dictation' && q.audio) void speak(q.audio);
}

function startPlan(): void {
  if (!planQuestions.value.length) return;
  planStarted.value = true;
  planResult.value = null;
  planIndex.value = 0;
  planChecked.value = false;
  planFeedback.value = null;
  for (const key of Object.keys(planPicks)) delete planPicks[key];
  for (const key of Object.keys(planTyped)) delete planTyped[key];
  for (const key of Object.keys(planAnswerMap)) delete planAnswerMap[key];
  maybeSpeakPlan();
}

function resetPlan(): void {
  resetPlanState();
  void openPlan();
}

function pickPlanOption(opt: string): void {
  const q = currentPlanQuestion.value;
  if (!q || planChecked.value) return;
  planPicks[q.qid] = opt;
}

function playPlanAudio(): void {
  const q = currentPlanQuestion.value;
  if (q?.audio) void speak(q.audio);
}

async function checkPlanAnswer(): Promise<void> {
  const q = currentPlanQuestion.value;
  if (!q || !planAnswerReady.value) return;
  const isPick = q.kind === 'choice' || q.kind === 'listening';
  const payload: PlanAnswerPayload = isPick
    ? { qid: q.qid, kind: q.kind, picked: planPicks[q.qid] || '' }
    : { qid: q.qid, kind: q.kind, typed: planTyped[q.qid] || '' };
  error.value = '';
  try {
    const feedback = unwrap<PlanFeedback>(await api.post('/learning/answer/check', {
      bookId: activeBookId.value,
      question: q,
      answer: payload,
      review: false,
    }));
    planAnswerMap[q.qid] = payload;
    planFeedback.value = feedback;
    planChecked.value = true;
  } catch (e: any) {
    error.value = '判题失败：' + (e?.message || e);
  }
}

async function ratePlan(rating: SelfRating): Promise<void> {
  const q = currentPlanQuestion.value;
  if (!q || !planChecked.value || planSubmitting.value) return;
  const current = planAnswerMap[q.qid] || { qid: q.qid, kind: q.kind };
  planAnswerMap[q.qid] = { ...current, selfRating: rating };
  if (planIndex.value >= planQuestions.value.length - 1) {
    await submitPlan();
    return;
  }
  planIndex.value += 1;
  planChecked.value = false;
  planFeedback.value = null;
  maybeSpeakPlan();
}

async function submitPlan(): Promise<void> {
  if (planSubmitting.value) return;
  const answers = planQuestions.value
    .map((q) => planAnswerMap[q.qid])
    .filter((a): a is PlanAnswerPayload => !!a);
  if (!answers.length) return;
  planSubmitting.value = true;
  error.value = '';
  try {
    planResult.value = unwrap<DailyPlanResult>(await api.post(
      `/learning/books/${encodeURIComponent(activeBookId.value)}/daily-plan/submit`,
      { questions: planQuestions.value, answers },
    ));
    planStarted.value = false;
    planCompletedToday.value = true;
    await loadBooks();
  } catch (e: any) {
    error.value = '提交学习包失败：' + (e?.message || e);
  } finally {
    planSubmitting.value = false;
  }
}

// ── 学习报告 + 备份快照 ─────────────────────────────────────────────────────
async function loadBackups(): Promise<void> {
  try {
    backups.value = unwrap<BackupItem[]>(await api.get('/learning/backup/snapshots')) || [];
  } catch { backups.value = []; }
}

async function openReport(): Promise<void> {
  if (!activeBookId.value) return;
  stopDictation();
  view.value = 'report';
  reportLoading.value = true;
  error.value = '';
  backupNote.value = '';
  try {
    report.value = unwrap<WordReport>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/report`));
    await loadBackups();
  } catch (e: any) {
    error.value = '加载学习报告失败：' + (e?.message || e);
  } finally {
    reportLoading.value = false;
  }
}

async function createBackup(): Promise<void> {
  error.value = '';
  try {
    const res = unwrap<{ id: string; counts: Record<string, number> }>(await api.post('/learning/backup/snapshot', {}));
    backupNote.value = `已备份：${res.counts?.words ?? 0} 词 / ${res.counts?.answers ?? 0} 条记录`;
    await loadBackups();
  } catch (e: any) {
    error.value = '备份失败：' + (e?.message || e);
  }
}

async function restoreLatestBackup(): Promise<void> {
  const id = backups.value[0]?.id;
  if (!id) return;
  error.value = '';
  try {
    const res = unwrap<{ restored: Record<string, number> }>(await api.post('/learning/backup/restore', { id }));
    backupNote.value = `已合并恢复：${res.restored?.words ?? 0} 词 / ${res.restored?.answers ?? 0} 条记录`;
    report.value = unwrap<WordReport>(await api.get(`/learning/books/${encodeURIComponent(activeBookId.value)}/report`));
    await loadBackups();
  } catch (e: any) {
    error.value = '恢复失败：' + (e?.message || e);
  }
}

onMounted(loadBooks);
onBeforeUnmount(stopDictation);
</script>

<style scoped>
.vocab-wb { display: flex; flex-direction: column; gap: 12px; padding: 14px; color: var(--color-text, #1f2328); }
.vocab-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.vocab-title { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; }
.vocab-title b { font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vocab-title small { color: var(--color-primary, #2563eb); font-weight: 600; }
.vocab-switch { display: flex; gap: 6px; }
.vocab-switch button, .vocab-mini, .vocab-back {
  min-height: 34px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0);
  background: var(--lv2-card, #fff); color: inherit; cursor: pointer; font-size: 12.5px;
}
.vocab-switch button.active, .vocab-mini.active { border-color: var(--color-primary, #2563eb); color: var(--color-primary, #2563eb); font-weight: 600; }
.vocab-mini:disabled, .vocab-switch button:disabled { opacity: .45; cursor: not-allowed; }
.vocab-primary {
  min-height: 38px; padding: 0 14px; border-radius: 8px; border: 0; cursor: pointer;
  background: var(--color-primary, #2563eb); color: #fff; font-weight: 600; font-size: 13px;
}
.vocab-error { padding: 8px 10px; border-radius: 8px; background: rgba(220, 38, 38, .1); color: #b91c1c; font-size: 12.5px; }
.vocab-empty { padding: 18px; text-align: center; color: var(--color-text-tertiary, #6b7280); font-size: 13px; }
.vocab-books { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
.vocab-book {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 12px; text-align: left;
  border: 1px solid var(--color-border, #e2e5e9); border-radius: 10px; background: var(--lv2-card, #fff); color: inherit; cursor: pointer;
}
.vocab-book-name { font-weight: 600; font-size: 14px; }
.vocab-book-meta { font-size: 11.5px; color: var(--color-text-tertiary, #6b7280); }
.vocab-book-exam { font-size: 11.5px; color: #b45309; font-weight: 600; }
.vocab-exam-row { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
.vocab-exam-row input { min-height: 32px; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0); padding: 0 8px; background: var(--lv2-card, #fff); color: inherit; }
.vocab-chip-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.vocab-chip {
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 10px; border-radius: 999px;
  border: 1px solid var(--color-border, #d6dae0); background: var(--lv2-card, #fff); color: inherit; cursor: pointer; font-size: 12.5px;
}
.vocab-shape { width: 9px; height: 9px; display: inline-block; flex: none; }
.state-new .vocab-shape { border-radius: 50%; border: 2px solid #64748b; }
.state-learning .vocab-shape { background: #d97706; transform: rotate(45deg); border-radius: 1px; }
.state-mastered .vocab-shape { background: #059669; clip-path: polygon(50% 0, 100% 100%, 0 100%); border-radius: 0; }
.state-new { border-style: dashed; }
.state-learning { border-color: #d97706; }
.state-mastered { border-color: #059669; background: rgba(5, 150, 105, .08); }
.vocab-state-text { font-style: normal; font-size: 11px; opacity: .8; }
.vocab-dict-setup, .vocab-dict-run, .vocab-dict-result, .vocab-round-run, .vocab-round-result { display: flex; flex-direction: column; gap: 10px; }
.vocab-round-question { display: flex; flex-direction: column; gap: 8px; padding: 14px; border-radius: 10px; border: 1px solid var(--color-border, #e2e5e9); background: var(--lv2-card, #fff); }
.vocab-round-word { font-size: 18px; }
.vocab-round-options { display: flex; flex-direction: column; gap: 6px; }
.vocab-round-options .vocab-mini { text-align: left; min-height: 38px; }
.vocab-dict-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.vocab-dict-row input { width: 62px; min-height: 32px; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0); background: var(--lv2-card, #fff); color: inherit; padding: 0 8px; }
.vocab-dict-progress { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.vocab-dict-current { padding: 18px; border-radius: 10px; border: 1px dashed var(--color-border, #cbd5e1); text-align: center; font-size: 16px; font-weight: 600; }
.vocab-input { min-height: 40px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0); background: var(--lv2-card, #fff); color: inherit; font-size: 15px; }
.vocab-hint { margin: 0; font-size: 12px; color: var(--color-text-tertiary, #6b7280); }
.vocab-dict-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.vocab-stars { font-size: 24px; color: #f59e0b; letter-spacing: 2px; }
.vocab-result-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.vocab-result-list li { display: flex; gap: 8px; align-items: baseline; font-size: 12.5px; padding: 6px 8px; border-radius: 8px; background: rgba(5, 150, 105, .08); }
.vocab-result-list li.wrong { background: rgba(220, 38, 38, .08); }
.vocab-result-list em { font-style: normal; color: #b91c1c; font-size: 11.5px; }
.vocab-card-mask { position: fixed; inset: 0; z-index: 3200; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, .45); }
.vocab-card { width: min(440px, 100%); max-height: 86vh; overflow: auto; padding: 18px; border-radius: 14px; background: var(--lv2-card, #fff); color: var(--color-text, #1f2328); display: flex; flex-direction: column; gap: 10px; }
.vocab-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.vocab-card-head h3 { margin: 0; font-size: 22px; }
.vocab-phonetic { font-size: 13px; color: var(--color-text-tertiary, #6b7280); }
.vocab-card-tags { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vocab-remaining { font-size: 12px; color: #b45309; font-weight: 600; }
.vocab-gloss { margin: 0; font-size: 15px; font-weight: 600; }
.vocab-example { margin: 0; font-size: 13px; color: var(--color-text-secondary, #475569); }
.vocab-history { border-top: 1px solid var(--color-border, #e2e5e9); padding-top: 10px; font-size: 12.5px; }
.vocab-history ul { list-style: none; padding: 0; margin: 6px 0 0; display: flex; flex-direction: column; gap: 4px; }
.vocab-history li.wrong { color: #b91c1c; }
.vocab-plan, .vocab-plan-setup, .vocab-plan-run, .vocab-plan-result { display: flex; flex-direction: column; gap: 10px; }
.vocab-plan-summary {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--color-border, #e2e5e9); background: var(--lv2-card, #fff); font-size: 13px;
}
.vocab-plan-summary b { font-weight: 600; }
.vocab-plan-summary em { font-style: normal; font-size: 11.5px; font-weight: 600; color: #059669; }
.vocab-plan-quotas { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.vocab-plan-quotas label { display: inline-flex; align-items: center; gap: 4px; }
.vocab-plan-quotas input {
  width: 58px; min-height: 34px; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0);
  padding: 0 8px; background: var(--lv2-card, #fff); color: inherit;
}
.vocab-plan-actions, .vocab-plan-rate { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vocab-plan-bucket {
  font-style: normal; font-size: 11.5px; font-weight: 600; color: var(--color-primary, #2563eb);
  border: 1px solid var(--color-primary, #2563eb); border-radius: 999px; padding: 2px 8px;
}
.vocab-plan-feedback { padding: 10px 12px; border-radius: 10px; font-size: 12.5px; }
.vocab-plan-feedback.correct { background: rgba(5, 150, 105, .08); }
.vocab-plan-feedback.wrong { background: rgba(220, 38, 38, .08); }
.vocab-plan-feedback p { margin: 4px 0 8px; color: var(--color-text-secondary, #475569); }
.vocab-plan-rate > span { font-size: 12px; color: var(--color-text-tertiary, #6b7280); }
.vocab-plan-upcoming { border-top: 1px solid var(--color-border, #e2e5e9); padding-top: 10px; font-size: 12.5px; }
.vocab-plan-bars { display: flex; align-items: flex-end; gap: 8px; margin-top: 8px; }
.vocab-plan-bar { display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 30px; }
.vocab-plan-bar-count { font-size: 11px; color: var(--color-text-secondary, #475569); }
.vocab-plan-bar i { display: block; width: 14px; border-radius: 4px; background: var(--color-primary, #2563eb); opacity: .75; }
.vocab-plan-bar small { font-size: 10px; color: var(--color-text-tertiary, #6b7280); }
.vocab-plan-rate-tag { font-style: normal; font-size: 11px; color: var(--color-text-tertiary, #6b7280); }
.vocab-filters { display: flex; gap: 6px; flex-wrap: wrap; }
.vocab-star { font-size: 12px; color: #d97706; }
.vocab-banned-tag { font-size: 10.5px; color: #b91c1c; border: 1px solid #fca5a5; border-radius: 999px; padding: 0 5px; }
.vocab-chip.is-banned { opacity: .6; border-style: dotted; }
.vocab-card-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.vocab-rare, .vocab-confusable { margin: 0; font-size: 12.5px; padding: 8px 10px; border-radius: 8px; background: rgba(245, 158, 11, .1); color: var(--color-text, #1f2328); }
.vocab-confusable { background: rgba(220, 38, 38, .07); }
.vocab-note { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }
.vocab-note textarea {
  width: 100%; box-sizing: border-box; border-radius: 8px; border: 1px solid var(--color-border, #d6dae0);
  padding: 8px; background: var(--lv2-card, #fff); color: inherit; font: inherit; resize: vertical;
}
.vocab-plan-options-review { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 8px; }
.vocab-plan-options-review span { font-size: 11.5px; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--color-border, #e2e5e9); }
.vocab-plan-options-review span.correct { border-color: #059669; color: #059669; font-weight: 600; background: rgba(5, 150, 105, .08); }
.vocab-report, .vocab-report-kinds { display: flex; flex-direction: column; gap: 10px; }
.vocab-report-states { font-size: 12.5px; color: var(--color-text-secondary, #475569); }
.vocab-report-kind { display: grid; grid-template-columns: 86px 1fr; gap: 4px 8px; align-items: center; font-size: 12px; }
.vocab-report-kind b { font-weight: 600; text-align: right; }
.vocab-report-kind i { grid-column: 1 / -1; display: block; height: 6px; border-radius: 999px; background: var(--color-primary, #2563eb); opacity: .65; }
.vocab-plan-remind { gap: 6px; }
@media (max-width: 600px) {
  .vocab-wb { padding: 10px; }
  .vocab-books { grid-template-columns: 1fr; }
  .vocab-plan .vocab-mini, .vocab-plan .vocab-primary, .vocab-plan input { min-height: 44px; }
  .vocab-plan-quotas input { width: 68px; }
}
</style>
