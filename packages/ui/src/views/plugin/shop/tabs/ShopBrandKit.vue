<template>
  <div class="brand-kit-page">
    <div v-if="!projectId" class="brand-kit-empty">
      <strong>先选择店铺项目</strong>
      <p>品牌素材包按项目保存，供店铺、内容、视频和直播任务共同读取。</p>
    </div>

    <template v-else>
      <header class="brand-kit-head">
        <div>
          <h1>品牌素材包</h1>
          <p>项目：{{ projectTitle || projectId }} · 品牌事实、授权素材与内容规律卡</p>
        </div>
        <div class="brand-kit-head-actions">
          <span v-if="kit" class="brand-revision">v{{ kit.revision }}</span>
          <el-button type="primary" :icon="Save" :loading="saving" @click="save">保存品牌事实</el-button>
        </div>
      </header>
      <div v-if="kit" class="brand-overview-strip" aria-label="品牌经营概览">
        <span><b>{{ kit.revision }}</b><small>当前版本</small></span>
        <span><b>{{ kit.assets.length }}</b><small>授权素材</small></span>
        <span><b>{{ kit.contentTasks.length }}</b><small>内容任务</small></span>
        <span><b>{{ kit.contentAssets.length }}</b><small>内容资产</small></span>
        <span><b>{{ kit.experimentReviews.length }}</b><small>复盘版本</small></span>
      </div>
      <nav class="brand-section-nav" aria-label="品牌素材包分区">
        <button v-for="item in sectionNav" :key="item.id" type="button" @click="scrollToSection(item.id)">
          {{ item.label }}
        </button>
      </nav>

      <div v-if="loading" class="brand-kit-loading">正在读取品牌素材包…</div>
      <div v-else-if="error" class="brand-kit-error">
        <span>{{ error }}</span>
        <el-button size="small" @click="reload">重试</el-button>
      </div>

      <template v-else>
        <section id="brand-facts" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>品牌事实</h2>
              <p>这些字段会注入当前项目下的任务，模型不能自行补造价格、成分、资质或功效。</p>
            </div>
          </div>

          <div class="brand-form-grid">
            <label>
              <span>项目 / 品牌包名称</span>
              <el-input v-model="form.name" placeholder="例如：dadow 宠物品牌" />
            </label>
            <label>
              <span>品牌名</span>
              <el-input v-model="form.brandName" placeholder="对外使用的品牌名称" />
            </label>
            <label class="span-2">
              <span>品牌定位</span>
              <el-input v-model="form.positioning" type="textarea" :rows="3" placeholder="面向谁、解决什么问题、为什么值得选择" />
            </label>
            <label class="brand-mobile-wide">
              <span>品牌口吻</span>
              <el-input v-model="form.voice" type="textarea" :rows="3" placeholder="例如：真实养宠人视角，口语、克制、不夸大" />
            </label>
            <label class="brand-mobile-wide">
              <span>目标客群 / 痛点（每行一条）</span>
              <el-input v-model="form.audienceText" type="textarea" :rows="4" placeholder="精致养宠家庭&#10;比熊泪痕反复&#10;出门牵引不方便" />
            </label>
            <label class="brand-mobile-wide">
              <span>品牌价值观（每行一条）</span>
              <el-input v-model="form.valuesText" type="textarea" :rows="4" placeholder="把人宠共同生活放在第一位&#10;真实场景优先" />
            </label>
            <label class="brand-mobile-wide">
              <span>禁用表达 / 合规红线（每行一条）</span>
              <el-input v-model="form.forbiddenClaimsText" type="textarea" :rows="4" placeholder="不写“根治”“百分百”&#10;不编造检测数据" />
            </label>
            <label class="brand-mobile-wide">
              <span>品牌色（每行一条）</span>
              <el-input v-model="form.colorsText" type="textarea" :rows="3" placeholder="主色 #1F6B57&#10;提醒色 #D97706" />
            </label>
            <label class="brand-mobile-wide">
              <span>字体与排版（每行一条）</span>
              <el-input v-model="form.typographyText" type="textarea" :rows="3" placeholder="标题：思源黑体 Bold&#10;正文：系统无衬线" />
            </label>
          </div>
        </section>

        <section id="brand-assets" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>授权素材</h2>
              <p>产品、模特、Logo、参考图都登记来源和许可；过期或未登记授权的素材会在任务里被警告。</p>
            </div>
            <span class="brand-count">{{ kit?.assets.length || 0 }} 项</span>
          </div>

          <div class="brand-asset-form">
            <el-select v-model="assetForm.kind" aria-label="素材类型">
              <el-option label="产品" value="product" />
              <el-option label="模特" value="model" />
              <el-option label="Logo" value="logo" />
              <el-option label="参考图" value="reference" />
              <el-option label="其他" value="other" />
            </el-select>
            <el-input v-model="assetForm.name" placeholder="素材名称" />
            <el-input v-model="assetForm.filePath" class="brand-mobile-wide" placeholder="本地文件/目录路径" />
            <el-input v-model="assetForm.sourceUrl" class="brand-mobile-wide" placeholder="来源链接（可空）" />
            <el-input v-model="assetForm.license" placeholder="许可/授权" />
            <el-input v-model="assetForm.licenseScope" placeholder="授权范围或期限" />
            <el-input v-model="assetForm.expiresAt" placeholder="到期日（可空）" />
            <el-button type="primary" plain :icon="Plus" :loading="assetSaving" @click="addAsset">添加素材</el-button>
          </div>

          <div v-if="kit?.assets.length" class="brand-list">
            <div v-for="asset in kit.assets" :key="asset.id" class="brand-list-row">
              <span class="brand-kind">{{ assetKindLabel(asset.kind) }}</span>
              <span class="brand-row-main">
                <strong>{{ asset.name }}</strong>
                <small :title="asset.filePath || asset.sourceUrl">
                  {{ asset.filePath || asset.sourceUrl }}
                </small>
              </span>
              <span class="brand-row-meta">
                {{ asset.license || '未登记授权' }}
                <em v-if="isExpired(asset.expiresAt)">已过期</em>
              </span>
              <button type="button" class="brand-row-delete" title="删除素材" @click="removeAsset(asset.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有素材。先登记产品图、模特图和品牌 Logo。</div>
        </section>

        <section id="brand-patterns" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>内容规律卡</h2>
              <p>只保存从参考内容提炼出的结构，不保存“换皮复刻”授权；新内容必须重新选题、表达和配素材。</p>
            </div>
            <span class="brand-count">{{ kit?.patterns.length || 0 }} 张</span>
          </div>

          <div class="brand-pattern-form">
            <el-input v-model="patternForm.platform" placeholder="平台：小红书 / 抖音 / 视频号" />
            <el-select v-model="patternForm.goal" aria-label="内容目标">
              <el-option label="引流" value="traffic" />
              <el-option label="互动" value="engagement" />
              <el-option label="成交" value="conversion" />
            </el-select>
            <el-input v-model="patternForm.title" placeholder="规律卡标题" />
            <el-input v-model="patternForm.sourceUrl" placeholder="参考内容链接" />
            <el-input v-model="patternForm.rightsNote" placeholder="权利说明 / 允许用途" />
            <el-input v-model="patternForm.hook" placeholder="钩子规律" />
            <el-input v-model="patternForm.structure" type="textarea" :rows="2" placeholder="内容结构 / 节奏" />
            <el-input v-model="patternForm.visualRules" type="textarea" :rows="2" placeholder="封面、镜头、排版、音乐规则" />
            <el-input v-model="patternForm.cta" placeholder="CTA 规律" />
            <el-button type="primary" plain :icon="Plus" :loading="patternSaving" @click="addPattern">添加规律卡</el-button>
          </div>

          <div v-if="kit?.patterns.length" class="brand-list">
            <div v-for="pattern in kit.patterns" :key="pattern.id" class="brand-list-row brand-pattern-row">
              <span class="brand-kind">{{ goalLabel(pattern.goal) }}</span>
              <span class="brand-row-main">
                <strong>{{ pattern.title }}</strong>
                <small>{{ pattern.platform }} · {{ pattern.hook || '未填写钩子' }} · {{ pattern.structure || '未填写结构' }}</small>
              </span>
              <span class="brand-row-meta">{{ pattern.rightsNote || '未填写权利说明' }}</span>
              <button type="button" class="brand-row-delete" title="删除规律卡" @click="removePattern(pattern.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有内容规律卡。先拆一张已经跑出真实结果的参考内容。</div>
        </section>

        <section id="brand-tasks" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>内容任务</h2>
              <p>把品牌版本、规律卡、平台、目标和本次唯一实验变量绑定在一起；后续内容与复盘共用这张任务。</p>
            </div>
            <span class="brand-count">{{ kit?.contentTasks.length || 0 }} 项</span>
          </div>

          <div class="brand-task-form">
            <el-input v-model="taskForm.title" class="brand-mobile-wide" placeholder="任务标题：例如 比熊泪痕 15 秒成交视频 A 版" />
            <el-input v-model="taskForm.platform" placeholder="平台：抖音 / 小红书 / 视频号" />
            <el-select v-model="taskForm.goal" aria-label="内容目标">
              <el-option label="引流" value="traffic" />
              <el-option label="互动" value="engagement" />
              <el-option label="成交" value="conversion" />
            </el-select>
            <el-select v-model="taskForm.format" aria-label="内容形式">
              <el-option label="图文" value="image_text" />
              <el-option label="短视频" value="short_video" />
              <el-option label="直播" value="live" />
            </el-select>
            <el-select v-model="taskForm.patternId" clearable aria-label="参考规律卡">
              <el-option label="不指定规律卡" value="" />
              <el-option
                v-for="pattern in kit?.patterns || []"
                :key="pattern.id"
                :label="pattern.title"
                :value="pattern.id"
              />
            </el-select>
            <el-input v-model="taskForm.audience" placeholder="目标人群 / 场景" />
            <el-input v-model="taskForm.experimentVariable" placeholder="本次只改变的 1 个变量" />
            <el-input v-model="taskForm.brief" class="brand-mobile-wide" type="textarea" :rows="2" placeholder="任务说明、素材范围、交付要求" />
            <el-button class="brand-mobile-wide" type="primary" plain :icon="Plus" :loading="taskSaving" @click="addTask">添加内容任务</el-button>
          </div>

          <div v-if="kit?.contentTasks.length" class="brand-list">
            <div v-for="task in kit.contentTasks" :key="task.id" class="brand-list-row brand-task-row">
              <span class="brand-kind">{{ formatLabel(task.format) }}</span>
              <span class="brand-row-main">
                <strong>{{ task.title }}</strong>
                <small>
                  {{ task.platform }} · {{ goalLabel(task.goal) }} · BrandKit v{{ task.brandRevision }}
                  <template v-if="task.patternId"> · 规律卡 {{ patternTitle(task.patternId) }}</template>
                </small>
              </span>
              <span class="brand-row-meta">{{ task.experimentVariable || '未指定实验变量' }}</span>
              <button type="button" class="brand-row-delete" title="删除内容任务" @click="removeTask(task.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有内容任务。先建立一条引流或成交任务，再交给对应工作台执行。</div>
        </section>

        <section id="brand-content-assets" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>内容资产</h2>
              <p>把实际发布的作品登记为稳定资产；后续报表可按资产 ID、作品 ID、任务或唯一时间窗归因。</p>
            </div>
            <span class="brand-count">{{ kit?.contentAssets.length || 0 }} 条</span>
          </div>

          <div class="brand-content-asset-form">
            <el-input v-model="contentAssetForm.title" class="brand-mobile-wide" placeholder="作品标题" />
            <el-input v-model="contentAssetForm.platform" placeholder="平台：抖音 / 小红书 / 视频号" />
            <el-select v-model="contentAssetForm.taskId" clearable placeholder="关联任务（可空）" aria-label="关联内容任务">
              <el-option label="不关联内容任务" value="" />
              <el-option v-for="task in kit?.contentTasks || []" :key="task.id" :label="task.title" :value="task.id" />
            </el-select>
            <el-select v-model="contentAssetForm.format" aria-label="内容形式">
              <el-option label="图文" value="image_text" />
              <el-option label="短视频" value="short_video" />
              <el-option label="直播" value="live" />
            </el-select>
            <el-select v-model="contentAssetForm.status" aria-label="资产状态">
              <el-option label="草稿" value="draft" />
              <el-option label="已排期" value="scheduled" />
              <el-option label="已发布" value="published" />
              <el-option label="失败" value="failed" />
              <el-option label="已归档" value="archived" />
            </el-select>
            <el-input v-model="contentAssetForm.platformContentId" placeholder="平台作品 ID" />
            <el-date-picker
              v-model="contentAssetForm.publishedAt"
              type="datetime"
              value-format="x"
              placeholder="发布时间"
              class="brand-date-picker"
            />
            <el-input v-model="contentAssetForm.contentUrl" class="brand-mobile-wide" placeholder="作品链接（可空）" />
            <el-input v-model="contentAssetForm.filePath" class="brand-mobile-wide" placeholder="本地成片路径（可空）" />
            <el-input v-model="contentAssetForm.notes" class="brand-mobile-wide" placeholder="备注 / 版本说明" />
            <el-button class="brand-mobile-wide" type="primary" plain :icon="Plus" :loading="contentAssetSaving" @click="addContentAsset">
              登记内容资产
            </el-button>
          </div>

          <div v-if="kit?.contentAssets.length" class="brand-list">
            <div v-for="asset in kit.contentAssets" :key="asset.id" class="brand-list-row brand-content-asset-row">
              <span class="brand-kind">{{ assetStatusLabel(asset.status) }}</span>
              <span class="brand-row-main">
                <strong>{{ asset.title }}</strong>
                <small>
                  {{ asset.platform }} · {{ formatLabel(asset.format) }}
                  <template v-if="asset.platformContentId"> · 作品 ID {{ asset.platformContentId }}</template>
                  <template v-if="asset.taskId"> · {{ taskTitle(asset.taskId) }}</template>
                </small>
              </span>
              <span class="brand-row-meta">
                {{ asset.publishedAt ? formatTime(asset.publishedAt) : asset.contentUrl || asset.filePath || '未填写发布时间' }}
              </span>
              <button type="button" class="brand-row-delete" title="删除内容资产" @click="removeContentAsset(asset.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有内容资产。发布后登记为资产，才能把后续表现数据准确归因到作品。</div>
        </section>

        <section id="brand-performance" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>经营反馈</h2>
              <p>只录用户提供的报表、截图或授权页面中的真实数字；点击率、成交率和 ROAS 由系统计算。</p>
            </div>
            <span class="brand-count">{{ kit?.performance?.length || 0 }} 条</span>
          </div>

          <div class="brand-csv-import">
            <div class="brand-csv-head">
              <div>
                <strong>CSV 批量导入</strong>
                <span>支持中英文表头；金额可写“成交额（元）”或“成交额分”。无把握的关联会保留为未关联，不会伪造归因。</span>
              </div>
              <el-button :icon="Upload" :disabled="csvImporting" @click="brandCsvInput?.click()">选择 CSV</el-button>
              <input
                ref="brandCsvInput"
                type="file"
                accept=".csv,text/csv"
                class="brand-file-input"
                @change="onBrandCsvFile"
              />
            </div>
            <div class="brand-csv-controls">
              <el-input v-model="csvImportForm.platform" placeholder="默认平台（行内可覆盖）" />
              <el-select v-model="csvImportForm.defaultTaskId" clearable placeholder="默认任务（可空）" aria-label="默认内容任务">
                <el-option label="不指定默认任务" value="" />
                <el-option v-for="task in kit?.contentTasks || []" :key="task.id" :label="task.title" :value="task.id" />
              </el-select>
              <el-input-number
                v-model="csvImportForm.timeWindowHours"
                :min="1"
                :max="720"
                controls-position="right"
                aria-label="唯一时间窗小时数"
              />
              <el-button type="primary" plain :loading="csvImporting" :disabled="!csvImportForm.csv.trim()" @click="importCsv">
                导入表现数据
              </el-button>
            </div>
            <el-input
              v-model="csvImportForm.csv"
              type="textarea"
              :rows="3"
              placeholder="也可直接粘贴 CSV：平台,采集时间,作品ID,播放量,点击量,订单数,成交额,广告花费,退款&#10;抖音,2026-12-25 12:00,douyin_123,10000,500,25,7500,1000,200"
            />
            <p class="brand-csv-hint">时间窗用于同平台已发布资产唯一匹配，默认 72 小时；命中多条时会跳过自动关联并给出警告。</p>
            <div v-if="csvImportResult" class="brand-csv-result" :class="{ 'has-errors': csvImportResult.errors.length }">
              <strong>已导入 {{ csvImportResult.imported }} 条，跳过 {{ csvImportResult.skipped }} 条</strong>
              <span v-if="csvImportResult.warnings.length">{{ csvImportResult.warnings.join('；') }}</span>
              <span v-if="csvImportResult.errors.length">{{ csvImportResult.errors.join('；') }}</span>
            </div>
          </div>

          <div class="brand-performance-form">
            <el-input v-model="perfForm.platform" class="brand-mobile-wide" placeholder="平台" />
            <el-select v-model="perfForm.taskId" clearable placeholder="关联任务（可空）" aria-label="关联内容任务">
              <el-option label="不关联内容任务" value="" />
              <el-option
                v-for="task in kit?.contentTasks || []"
                :key="task.id"
                :label="task.title"
                :value="task.id"
              />
            </el-select>
            <el-select v-model="perfForm.assetId" clearable placeholder="关联资产（可空）" aria-label="关联内容资产">
              <el-option label="不关联内容资产" value="" />
              <el-option
                v-for="asset in kit?.contentAssets || []"
                :key="asset.id"
                :label="asset.title"
                :value="asset.id"
              />
            </el-select>
            <el-input-number v-model="perfForm.views" :min="0" controls-position="right" placeholder="播放/曝光" />
            <el-input-number v-model="perfForm.completions" :min="0" controls-position="right" placeholder="完播" />
            <el-input-number v-model="perfForm.clicks" :min="0" controls-position="right" placeholder="点击" />
            <el-input-number v-model="perfForm.orders" :min="0" controls-position="right" placeholder="订单" />
            <el-input-number v-model="perfForm.gmvYuan" :min="0" :precision="2" controls-position="right" placeholder="成交额（元）" />
            <el-input-number v-model="perfForm.adSpendYuan" :min="0" :precision="2" controls-position="right" placeholder="广告花费（元）" />
            <el-input-number v-model="perfForm.refundYuan" :min="0" :precision="2" controls-position="right" placeholder="退款（元）" />
            <el-select v-model="perfForm.source" aria-label="数据来源">
              <el-option label="手工录入" value="manual" />
              <el-option label="CSV" value="csv" />
              <el-option label="后台截图" value="screenshot" />
              <el-option label="授权 API" value="api" />
            </el-select>
            <el-input v-model="perfForm.note" class="brand-mobile-wide" placeholder="口径 / 时间窗 / 未填字段说明" />
            <el-button class="brand-mobile-wide" type="primary" plain :icon="Plus" :loading="perfSaving" @click="addPerformance">记录表现</el-button>
          </div>

          <div v-if="kit?.performance?.length" class="brand-list">
            <div v-for="snapshot in kit.performance" :key="snapshot.id" class="brand-list-row brand-performance-row">
              <span class="brand-kind">{{ sourceLabel(snapshot.source) }}</span>
              <span class="brand-row-main">
                <strong>{{ snapshot.platform }} · 播放 {{ snapshot.views }} · 点击 {{ snapshot.clicks }} · 订单 {{ snapshot.orders }}</strong>
                <small>
                  {{ performanceSummary(snapshot) }}
                  <template v-if="snapshot.taskId"> · {{ taskTitle(snapshot.taskId) }}</template>
                  <template v-if="snapshot.assetId"> · {{ contentAssetTitle(snapshot.assetId) }}</template>
                </small>
              </span>
              <span class="brand-row-meta" :title="snapshot.attributionNote">
                <b class="brand-attribution" :class="`is-${snapshot.attributionConfidence}`">
                  {{ attributionLabel(snapshot.attributionConfidence) }}
                </b>
                {{ snapshot.note || formatTime(snapshot.capturedAt) }}
              </span>
              <button type="button" class="brand-row-delete" title="删除表现快照" @click="removePerformance(snapshot.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有表现快照。导入真实数据后，系统会计算点击率、成交率和 ROAS。</div>
        </section>

        <section id="brand-reviews" class="brand-kit-section">
          <div class="brand-section-head">
            <div>
              <h2>实验复盘</h2>
              <p>每次复盘保存为新版本：写清已验证规律、已证伪假设和下一次单变量实验，并继续注入后续内容任务。</p>
            </div>
            <span class="brand-count">{{ kit?.experimentReviews.length || 0 }} 版</span>
          </div>

          <div class="brand-review-form">
            <el-select v-model="reviewForm.taskId" clearable placeholder="复盘任务（可空）" aria-label="关联复盘任务">
              <el-option label="不关联内容任务" value="" />
              <el-option v-for="task in kit?.contentTasks || []" :key="task.id" :label="task.title" :value="task.id" />
            </el-select>
            <el-select v-model="reviewForm.verdict" aria-label="实验结论">
              <el-option label="验证有效" value="validated" />
              <el-option label="假设被证伪" value="falsified" />
              <el-option label="暂无定论" value="inconclusive" />
            </el-select>
            <el-select
              v-model="reviewForm.snapshotIds"
              multiple
              collapse-tags
              class="brand-mobile-wide"
              aria-label="关联表现快照"
              placeholder="关联表现快照（可空）"
            >
              <el-option
                v-for="snapshot in kit?.performance || []"
                :key="snapshot.id"
                :label="`${snapshot.platform} · ${formatTime(snapshot.capturedAt)} · 成交 ${moneyLabel(snapshot.gmvCents)}`"
                :value="snapshot.id"
              />
            </el-select>
            <el-input
              v-model="reviewForm.validatedRule"
              type="textarea"
              :rows="2"
              placeholder="已验证规律：什么做法在什么人群/平台下有效"
            />
            <el-input
              v-model="reviewForm.falsifiedHypothesis"
              type="textarea"
              :rows="2"
              placeholder="已证伪假设：原以为有效、但数据不支持什么"
            />
            <el-input
              v-model="reviewForm.nextExperiment"
              type="textarea"
              :rows="2"
              placeholder="下一实验：只改变哪一个变量，准备观察什么指标"
            />
            <el-button class="brand-mobile-wide" type="primary" plain :icon="Plus" :loading="reviewSaving" @click="addReview">
              保存复盘版本
            </el-button>
          </div>

          <div v-if="kit?.experimentReviews.length" class="brand-list">
            <div v-for="review in kit.experimentReviews" :key="review.id" class="brand-list-row brand-review-row">
              <span class="brand-kind">{{ verdictLabel(review.verdict) }}</span>
              <span class="brand-row-main">
                <strong>{{ taskTitle(review.taskId || '') || '品牌实验复盘' }} · v{{ review.brandRevision }}</strong>
                <small v-if="review.validatedRule">已验证：{{ review.validatedRule }}</small>
                <small v-if="review.falsifiedHypothesis">已证伪：{{ review.falsifiedHypothesis }}</small>
                <small v-if="review.nextExperiment">下一实验：{{ review.nextExperiment }}</small>
              </span>
              <span class="brand-row-meta">{{ review.snapshotIds.length }} 条快照 · {{ formatTime(review.createdAt) }}</span>
              <button type="button" class="brand-row-delete" title="删除复盘" @click="removeReview(review.id)">
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
          <div v-else class="brand-inline-empty">还没有复盘。表现数据出来后，保存一条可追溯的结论和下一实验。</div>
        </section>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Plus, Save, Trash2, Upload } from 'lucide-vue-next';
import {
  addBrandKitAsset,
  addBrandContentAsset,
  addBrandContentTask,
  addBrandExperimentReview,
  addBrandKitPattern,
  addBrandPerformanceSnapshot,
  deleteBrandContentAsset,
  deleteBrandKitAsset,
  deleteBrandContentTask,
  deleteBrandExperimentReview,
  deleteBrandKitPattern,
  deleteBrandPerformanceSnapshot,
  importBrandPerformanceCsv,
  loadBrandKit,
  saveBrandKit,
  type BrandAssetStatus,
  type BrandAttributionConfidence,
  type BrandAssetKind,
  type BrandContentGoal,
  type BrandContentFormat,
  type BrandExperimentVerdict,
  type BrandKit,
  type BrandPerformanceImportResult,
  type BrandPerformanceSnapshot,
} from '../useBrandKitApi';

const props = defineProps<{
  projectId: string;
  projectTitle?: string;
  workspaceDir?: string;
}>();

const kit = ref<BrandKit | null>(null);
const loading = ref(false);
const saving = ref(false);
const assetSaving = ref(false);
const patternSaving = ref(false);
const taskSaving = ref(false);
const perfSaving = ref(false);
const contentAssetSaving = ref(false);
const csvImporting = ref(false);
const reviewSaving = ref(false);
const error = ref('');
const brandCsvInput = ref<HTMLInputElement | null>(null);
const csvImportResult = ref<BrandPerformanceImportResult | null>(null);

const sectionNav = [
  { id: 'brand-facts', label: '品牌事实' },
  { id: 'brand-assets', label: '授权素材' },
  { id: 'brand-patterns', label: '规律卡' },
  { id: 'brand-tasks', label: '内容任务' },
  { id: 'brand-content-assets', label: '内容资产' },
  { id: 'brand-performance', label: '经营反馈' },
  { id: 'brand-reviews', label: '实验复盘' },
];

const form = reactive({
  name: '',
  brandName: '',
  positioning: '',
  voice: '',
  audienceText: '',
  valuesText: '',
  forbiddenClaimsText: '',
  colorsText: '',
  typographyText: '',
});

const assetForm = reactive({
  kind: 'product' as BrandAssetKind,
  name: '',
  filePath: '',
  sourceUrl: '',
  license: '',
  licenseScope: '',
  expiresAt: '',
});

const patternForm = reactive({
  platform: '',
  goal: 'traffic' as BrandContentGoal,
  title: '',
  hook: '',
  structure: '',
  visualRules: '',
  cta: '',
  sourceUrl: '',
  rightsNote: '',
});

const taskForm = reactive({
  title: '',
  platform: '',
  goal: 'conversion' as BrandContentGoal,
  format: 'short_video' as BrandContentFormat,
  patternId: '',
  audience: '',
  experimentVariable: '',
  brief: '',
});

const perfForm = reactive({
  platform: '',
  taskId: '',
  assetId: '',
  views: 0,
  completions: 0,
  clicks: 0,
  orders: 0,
  gmvYuan: 0,
  adSpendYuan: 0,
  refundYuan: 0,
  source: 'manual',
  note: '',
});

const contentAssetForm = reactive({
  title: '',
  platform: '',
  taskId: '',
  format: 'short_video' as BrandContentFormat,
  status: 'published' as BrandAssetStatus,
  platformContentId: '',
  publishedAt: '',
  contentUrl: '',
  filePath: '',
  notes: '',
});

const csvImportForm = reactive({
  platform: '',
  defaultTaskId: '',
  timeWindowHours: 72,
  csv: '',
});

const reviewForm = reactive({
  taskId: '',
  verdict: 'validated' as BrandExperimentVerdict,
  snapshotIds: [] as string[],
  validatedRule: '',
  falsifiedHypothesis: '',
  nextExperiment: '',
});

const projectId = computed(() => String(props.projectId || '').trim());

function lines(value: string): string[] {
  return String(value || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function scrollToSection(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function fillForm(current: BrandKit | null): void {
  form.name = current?.name || (props.projectTitle ? `${props.projectTitle}品牌包` : '');
  form.brandName = current?.brandName || '';
  form.positioning = current?.positioning || '';
  form.voice = current?.voice || '';
  form.audienceText = (current?.audience || []).join('\n');
  form.valuesText = (current?.values || []).join('\n');
  form.forbiddenClaimsText = (current?.forbiddenClaims || []).join('\n');
  form.colorsText = (current?.colors || []).join('\n');
  form.typographyText = (current?.typography || []).join('\n');
}

function normalizeBrandKit(current: BrandKit | null): BrandKit | null {
  if (!current) return null;
  return {
    ...current,
    contentAssets: current.contentAssets || [],
    experimentReviews: current.experimentReviews || [],
    performance: (current.performance || []).map((snapshot) => ({
      ...snapshot,
      attributionConfidence: snapshot.attributionConfidence
        || (snapshot.assetId ? 'explicit_id' : snapshot.taskId ? 'manual_confirmed' : 'unlinked'),
    })),
  };
}

async function reload(): Promise<void> {
  if (!projectId.value) {
    kit.value = null;
    fillForm(null);
    return;
  }
  loading.value = true;
  error.value = '';
  csvImportResult.value = null;
  try {
    kit.value = normalizeBrandKit(await loadBrandKit(projectId.value));
    fillForm(kit.value);
  } catch (e: any) {
    error.value = e?.message || '品牌素材包读取失败';
  } finally {
    loading.value = false;
  }
}

async function save(): Promise<void> {
  if (!projectId.value || saving.value) return;
  saving.value = true;
  try {
    kit.value = await saveBrandKit(projectId.value, {
      workspaceDir: props.workspaceDir || '',
      name: form.name.trim() || (props.projectTitle ? `${props.projectTitle}品牌包` : '未命名品牌项目'),
      brandName: form.brandName.trim(),
      positioning: form.positioning.trim(),
      voice: form.voice.trim(),
      audience: lines(form.audienceText),
      values: lines(form.valuesText),
      forbiddenClaims: lines(form.forbiddenClaimsText),
      colors: lines(form.colorsText),
      typography: lines(form.typographyText),
    });
    ElMessage.success('品牌事实已保存');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function addAsset(): Promise<void> {
  if (!projectId.value || assetSaving.value) return;
  if (!assetForm.name.trim() || (!assetForm.filePath.trim() && !assetForm.sourceUrl.trim())) {
    ElMessage.warning('请填写素材名称，并至少提供本地路径或来源链接');
    return;
  }
  const expires = assetForm.expiresAt.trim() ? Date.parse(assetForm.expiresAt.trim()) : null;
  if (assetForm.expiresAt.trim() && (!expires || Number.isNaN(expires))) {
    ElMessage.warning('到期日格式应为 YYYY-MM-DD');
    return;
  }
  assetSaving.value = true;
  try {
    kit.value = await addBrandKitAsset(projectId.value, {
      kind: assetForm.kind,
      name: assetForm.name.trim(),
      filePath: assetForm.filePath.trim(),
      sourceUrl: assetForm.sourceUrl.trim(),
      license: assetForm.license.trim(),
      licenseScope: assetForm.licenseScope.trim(),
      expiresAt: expires,
    });
    Object.assign(assetForm, {
      kind: 'product', name: '', filePath: '', sourceUrl: '', license: '', licenseScope: '', expiresAt: '',
    });
    ElMessage.success('素材已登记');
  } catch (e: any) {
    ElMessage.error(e?.message || '素材添加失败');
  } finally {
    assetSaving.value = false;
  }
}

async function removeAsset(assetId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这条素材登记？不会删除原始文件。', '删除素材', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandKitAsset(projectId.value, assetId);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addPattern(): Promise<void> {
  if (!projectId.value || patternSaving.value) return;
  if (!patternForm.title.trim()) {
    ElMessage.warning('规律卡标题必填');
    return;
  }
  patternSaving.value = true;
  try {
    kit.value = await addBrandKitPattern(projectId.value, {
      ...patternForm,
      platform: patternForm.platform.trim() || '通用',
      title: patternForm.title.trim(),
    });
    Object.assign(patternForm, {
      platform: '', goal: 'traffic', title: '', hook: '', structure: '', visualRules: '', cta: '', sourceUrl: '', rightsNote: '',
    });
    ElMessage.success('内容规律卡已添加');
  } catch (e: any) {
    ElMessage.error(e?.message || '规律卡添加失败');
  } finally {
    patternSaving.value = false;
  }
}

async function removePattern(patternId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这张内容规律卡？', '删除规律卡', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandKitPattern(projectId.value, patternId);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addTask(): Promise<void> {
  if (!projectId.value || taskSaving.value) return;
  if (!taskForm.title.trim()) {
    ElMessage.warning('内容任务标题必填');
    return;
  }
  taskSaving.value = true;
  try {
    kit.value = await addBrandContentTask(projectId.value, {
      ...taskForm,
      title: taskForm.title.trim(),
      platform: taskForm.platform.trim() || '通用',
    });
    Object.assign(taskForm, {
      title: '', platform: '', goal: 'conversion', format: 'short_video', patternId: '', audience: '', experimentVariable: '', brief: '',
    });
    ElMessage.success('内容任务已创建');
  } catch (e: any) {
    ElMessage.error(e?.message || '内容任务创建失败');
  } finally {
    taskSaving.value = false;
  }
}

async function removeTask(taskId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这条内容任务？', '删除内容任务', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandContentTask(projectId.value, taskId);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addContentAsset(): Promise<void> {
  if (!projectId.value || contentAssetSaving.value) return;
  if (!contentAssetForm.title.trim()) {
    ElMessage.warning('内容资产标题必填');
    return;
  }
  contentAssetSaving.value = true;
  try {
    kit.value = await addBrandContentAsset(projectId.value, {
      title: contentAssetForm.title.trim(),
      platform: contentAssetForm.platform.trim() || '通用',
      taskId: contentAssetForm.taskId,
      format: contentAssetForm.format,
      status: contentAssetForm.status,
      platformContentId: contentAssetForm.platformContentId.trim(),
      publishedAt: contentAssetForm.publishedAt ? Number(contentAssetForm.publishedAt) : undefined,
      contentUrl: contentAssetForm.contentUrl.trim(),
      filePath: contentAssetForm.filePath.trim(),
      notes: contentAssetForm.notes.trim(),
    });
    Object.assign(contentAssetForm, {
      title: '', platform: '', taskId: '', format: 'short_video', status: 'published',
      platformContentId: '', publishedAt: '', contentUrl: '', filePath: '', notes: '',
    });
    ElMessage.success('内容资产已登记');
  } catch (e: any) {
    ElMessage.error(e?.message || '内容资产登记失败');
  } finally {
    contentAssetSaving.value = false;
  }
}

async function removeContentAsset(assetId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这条内容资产？已有表现数据会解除资产关联并降低归因等级。', '删除内容资产', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandContentAsset(projectId.value, assetId);
    if (perfForm.assetId === assetId) perfForm.assetId = '';
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function onBrandCsvFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] || null;
  input.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    ElMessage.warning('CSV 文件不能超过 2MB');
    return;
  }
  try {
    csvImportForm.csv = await file.text();
    ElMessage.success(`已读取 ${file.name}`);
  } catch (e: any) {
    ElMessage.error(e?.message || 'CSV 文件读取失败');
  }
}

async function importCsv(): Promise<void> {
  if (!projectId.value || csvImporting.value) return;
  if (!csvImportForm.csv.trim()) {
    ElMessage.warning('请粘贴 CSV 或选择文件');
    return;
  }
  csvImporting.value = true;
  csvImportResult.value = null;
  try {
    const result = await importBrandPerformanceCsv(projectId.value, {
      csv: csvImportForm.csv,
      platform: csvImportForm.platform.trim(),
      defaultTaskId: csvImportForm.defaultTaskId,
      timeWindowHours: csvImportForm.timeWindowHours,
    });
    kit.value = normalizeBrandKit(result.kit);
    csvImportResult.value = result;
    csvImportForm.csv = '';
    ElMessage.success(`CSV 已导入 ${result.imported} 条，跳过 ${result.skipped} 条`);
  } catch (e: any) {
    ElMessage.error(e?.message || 'CSV 导入失败');
  } finally {
    csvImporting.value = false;
  }
}

async function addPerformance(): Promise<void> {
  if (!projectId.value || perfSaving.value) return;
  if (!perfForm.platform.trim()) {
    ElMessage.warning('请填写平台');
    return;
  }
  perfSaving.value = true;
  try {
    kit.value = await addBrandPerformanceSnapshot(projectId.value, {
      platform: perfForm.platform.trim(),
      taskId: perfForm.taskId,
      assetId: perfForm.assetId,
      views: perfForm.views,
      completions: perfForm.completions,
      clicks: perfForm.clicks,
      orders: perfForm.orders,
      gmvCents: Math.round(Number(perfForm.gmvYuan || 0) * 100),
      adSpendCents: Math.round(Number(perfForm.adSpendYuan || 0) * 100),
      refundCents: Math.round(Number(perfForm.refundYuan || 0) * 100),
      source: perfForm.source,
      note: perfForm.note.trim(),
    });
    Object.assign(perfForm, {
      platform: '', taskId: '', assetId: '', views: 0, completions: 0, clicks: 0, orders: 0,
      gmvYuan: 0, adSpendYuan: 0, refundYuan: 0, source: 'manual', note: '',
    });
    ElMessage.success('表现快照已记录');
  } catch (e: any) {
    ElMessage.error(e?.message || '表现快照记录失败');
  } finally {
    perfSaving.value = false;
  }
}

async function removePerformance(snapshotId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这条表现快照？', '删除表现快照', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandPerformanceSnapshot(projectId.value, snapshotId);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

async function addReview(): Promise<void> {
  if (!projectId.value || reviewSaving.value) return;
  if (!reviewForm.validatedRule.trim() && !reviewForm.falsifiedHypothesis.trim() && !reviewForm.nextExperiment.trim()) {
    ElMessage.warning('至少填写已验证规律、已证伪假设或下一次实验之一');
    return;
  }
  reviewSaving.value = true;
  try {
    kit.value = await addBrandExperimentReview(projectId.value, {
      taskId: reviewForm.taskId,
      snapshotIds: reviewForm.snapshotIds,
      verdict: reviewForm.verdict,
      validatedRule: reviewForm.validatedRule.trim(),
      falsifiedHypothesis: reviewForm.falsifiedHypothesis.trim(),
      nextExperiment: reviewForm.nextExperiment.trim(),
    });
    Object.assign(reviewForm, {
      taskId: '', verdict: 'validated', snapshotIds: [],
      validatedRule: '', falsifiedHypothesis: '', nextExperiment: '',
    });
    ElMessage.success('复盘已保存为新版本');
  } catch (e: any) {
    ElMessage.error(e?.message || '复盘保存失败');
  } finally {
    reviewSaving.value = false;
  }
}

async function removeReview(reviewId: string): Promise<void> {
  if (!projectId.value) return;
  try {
    await ElMessageBox.confirm('删除这版实验复盘？', '删除复盘', { type: 'warning' });
  } catch {
    return;
  }
  try {
    kit.value = await deleteBrandExperimentReview(projectId.value, reviewId);
  } catch (e: any) {
    ElMessage.error(e?.message || '删除失败');
  }
}

function assetKindLabel(kind: BrandAssetKind): string {
  return { product: '产品', model: '模特', logo: 'Logo', reference: '参考', other: '其他' }[kind] || kind;
}

function assetStatusLabel(status: BrandAssetStatus): string {
  return { draft: '草稿', scheduled: '排期', published: '已发布', failed: '失败', archived: '归档' }[status] || status;
}

function goalLabel(goal: BrandContentGoal): string {
  return { traffic: '引流', engagement: '互动', conversion: '成交' }[goal] || goal;
}

function formatLabel(format: BrandContentFormat): string {
  return { image_text: '图文', short_video: '短视频', live: '直播' }[format] || format;
}

function attributionLabel(confidence: BrandAttributionConfidence): string {
  return {
    explicit_id: 'ID 明确关联',
    time_window: '时间窗推断',
    manual_confirmed: '人工确认',
    unlinked: '未关联',
  }[confidence] || confidence;
}

function verdictLabel(verdict: BrandExperimentVerdict): string {
  return { validated: '已验证', falsified: '已证伪', inconclusive: '暂无定论' }[verdict] || verdict;
}

function patternTitle(patternId: string): string {
  return kit.value?.patterns.find((item) => item.id === patternId)?.title || '已删除';
}

function taskTitle(taskId: string): string {
  return kit.value?.contentTasks.find((item) => item.id === taskId)?.title || '已删除任务';
}

function contentAssetTitle(assetId: string): string {
  return kit.value?.contentAssets.find((item) => item.id === assetId)?.title || '已删除资产';
}

function sourceLabel(source: BrandPerformanceSnapshot['source']): string {
  return { manual: '手工', csv: 'CSV', screenshot: '截图', api: 'API' }[source] || source;
}

function percent(value: number | null): string {
  return value == null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function performanceSummary(snapshot: BrandPerformanceSnapshot): string {
  const clicks = snapshot.views > 0 ? snapshot.clicks / snapshot.views : null;
  const conversion = snapshot.clicks > 0
    ? snapshot.orders / snapshot.clicks
    : snapshot.views > 0 ? snapshot.orders / snapshot.views : null;
  const roas = snapshot.adSpendCents > 0 ? snapshot.gmvCents / snapshot.adSpendCents : null;
  const net = snapshot.gmvCents - snapshot.refundCents;
  return `点击率 ${percent(clicks)} · 成交率 ${percent(conversion)} · ROAS ${roas == null ? '—' : roas.toFixed(2)} · 退款后 ${moneyLabel(net)}`;
}

function moneyLabel(cents: number): string {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`;
}

function formatTime(value: number): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '时间未记录';
}

function isExpired(expiresAt?: number | null): boolean {
  return expiresAt != null && expiresAt <= Date.now();
}

watch(projectId, () => { void reload(); }, { immediate: true });
</script>

<style scoped>
.brand-kit-page { min-height: 100%; padding: 14px 16px 24px; color: var(--el-text-color-primary); }
.brand-kit-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
.brand-kit-head h1 { margin: 0; font-size: 18px; font-weight: 680; }
.brand-kit-head p { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 11px; }
.brand-kit-head-actions { display: flex; align-items: center; gap: 8px; }
.brand-revision { color: var(--el-text-color-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.brand-overview-strip {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}
.brand-overview-strip > span {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 5px;
  padding: 7px 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-blank);
}
.brand-overview-strip b { font-size: 13px; font-variant-numeric: tabular-nums; }
.brand-overview-strip small { overflow: hidden; color: var(--el-text-color-secondary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.brand-section-nav {
  position: sticky;
  z-index: 4;
  top: 0;
  display: flex;
  gap: 5px;
  overflow-x: auto;
  margin: 0 -2px 8px;
  padding: 5px 2px;
  background: color-mix(in srgb, var(--el-bg-color) 94%, transparent);
  backdrop-filter: blur(8px);
  scrollbar-width: none;
}
.brand-section-nav::-webkit-scrollbar { display: none; }
.brand-section-nav button {
  flex: 0 0 auto;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 999px;
  background: var(--el-bg-color);
  color: var(--el-text-color-secondary);
  cursor: pointer;
  font-size: 10px;
}
.brand-section-nav button:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.brand-kit-section { margin-top: 12px; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 7px; background: var(--el-bg-color); }
.brand-section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.brand-section-head h2 { margin: 0; font-size: 13px; font-weight: 650; }
.brand-section-head p { margin: 3px 0 0; color: var(--el-text-color-secondary); font-size: 10px; line-height: 1.5; }
.brand-count { flex: 0 0 auto; color: var(--el-text-color-secondary); font-size: 10px; font-variant-numeric: tabular-nums; }
.brand-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; }
.brand-form-grid label { display: flex; min-width: 0; flex-direction: column; gap: 5px; }
.brand-form-grid label > span { color: var(--el-text-color-secondary); font-size: 10px; }
.brand-form-grid .span-2 { grid-column: 1 / -1; }
.brand-asset-form { display: grid; grid-template-columns: 96px 1.1fr 1.5fr 1.2fr 1fr 1.2fr 1.1fr auto; gap: 6px; }
.brand-pattern-form { display: grid; grid-template-columns: 1fr 100px 1.2fr 1.5fr 1.4fr 1.1fr; gap: 6px; }
.brand-pattern-form > :nth-child(7), .brand-pattern-form > :nth-child(8), .brand-pattern-form > :nth-child(9) { grid-column: span 2; }
.brand-task-form { display: grid; grid-template-columns: 1.4fr 1fr 100px 110px 1.2fr 1fr 1.1fr auto; gap: 6px; }
.brand-task-form > :nth-child(8) { grid-column: 1 / -2; }
.brand-performance-form { display: grid; grid-template-columns: repeat(6, minmax(90px, 1fr)); gap: 6px; }
.brand-performance-form > :nth-child(1),
.brand-performance-form > :nth-child(2),
.brand-performance-form > :nth-child(3) { grid-column: span 2; }
.brand-performance-form > :nth-child(11) { grid-column: span 2; }
.brand-performance-form > :nth-child(12) { grid-column: span 3; }
.brand-performance-form > :nth-child(13) { grid-column: 1 / -1; justify-self: start; }
.brand-content-asset-form { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
.brand-content-asset-form > :nth-child(1),
.brand-content-asset-form > :nth-child(3),
.brand-content-asset-form > :nth-child(8),
.brand-content-asset-form > :nth-child(9),
.brand-content-asset-form > :nth-child(10) { grid-column: span 2; }
.brand-content-asset-form > :nth-child(11) { grid-column: 1 / -1; justify-self: start; }
.brand-content-asset-form :deep(.el-date-editor),
.brand-csv-controls :deep(.el-input-number) { width: 100%; }
.brand-csv-import {
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 7px;
  background: var(--el-fill-color-blank);
}
.brand-csv-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.brand-csv-head > div { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
.brand-csv-head strong { font-size: 11px; }
.brand-csv-head span, .brand-csv-hint { margin: 0; color: var(--el-text-color-secondary); font-size: 9px; line-height: 1.5; }
.brand-csv-controls { display: grid; grid-template-columns: 1fr 1.4fr 120px auto; gap: 6px; margin: 8px 0 6px; }
.brand-csv-result {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 6px;
  padding: 7px 9px;
  border-radius: 6px;
  background: var(--el-color-success-light-9);
  color: var(--el-color-success-dark-2);
  font-size: 10px;
  line-height: 1.45;
}
.brand-csv-result.has-errors { background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); }
.brand-csv-result span { word-break: break-word; }
.brand-csv-hint { margin-top: 5px; }
.brand-file-input { display: none; }
.brand-review-form { display: grid; grid-template-columns: minmax(0, 1fr) 150px minmax(0, 1.4fr); gap: 6px; }
.brand-review-form > :nth-child(n+4):nth-child(-n+6) { grid-column: 1 / -1; }
.brand-review-form > .el-button { grid-column: 1 / -1; justify-self: start; }
.brand-list { margin-top: 10px; border-top: 1px solid var(--el-border-color-lighter); }
.brand-list-row { display: grid; grid-template-columns: 58px minmax(0, 1fr) minmax(120px, .7fr) 28px; align-items: center; gap: 8px; min-height: 48px; padding: 6px 0; border-bottom: 1px solid var(--el-border-color-extra-light); }
.brand-pattern-row { grid-template-columns: 54px minmax(0, 1.5fr) minmax(120px, .7fr) 28px; }
.brand-task-row { grid-template-columns: 58px minmax(0, 1.5fr) minmax(120px, .7fr) 28px; }
.brand-performance-row { grid-template-columns: 54px minmax(0, 1.6fr) minmax(120px, .7fr) 28px; }
.brand-content-asset-row { grid-template-columns: 58px minmax(0, 1.6fr) minmax(120px, .8fr) 28px; }
.brand-review-row { grid-template-columns: 62px minmax(0, 1.8fr) minmax(120px, .7fr) 28px; align-items: start; }
.brand-review-row .brand-row-main small { overflow: visible; line-height: 1.45; text-overflow: clip; white-space: normal; }
.brand-kind { display: inline-flex; align-items: center; justify-content: center; min-height: 22px; padding: 0 6px; border-radius: 4px; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); font-size: 9px; white-space: nowrap; }
.brand-row-main { display: flex; min-width: 0; flex-direction: column; gap: 2px; }
.brand-row-main strong, .brand-row-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brand-row-main strong { font-size: 11px; }
.brand-row-main small { color: var(--el-text-color-secondary); font-size: 9px; }
.brand-row-meta { min-width: 0; overflow: hidden; color: var(--el-text-color-secondary); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.brand-row-meta em { margin-left: 5px; color: var(--el-color-danger); font-style: normal; }
.brand-attribution {
  display: inline-block;
  margin-right: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  font-size: 8px;
  font-weight: 650;
}
.brand-attribution.is-explicit_id { background: var(--el-color-success-light-9); color: var(--el-color-success); }
.brand-attribution.is-time_window { background: var(--el-color-warning-light-9); color: var(--el-color-warning); }
.brand-attribution.is-manual_confirmed { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.brand-row-delete { display: inline-flex; width: 26px; height: 26px; align-items: center; justify-content: center; border: 0; border-radius: 4px; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.brand-row-delete:hover { background: var(--el-color-danger-light-9); color: var(--el-color-danger); }
.brand-inline-empty, .brand-kit-empty, .brand-kit-loading, .brand-kit-error { padding: 28px 16px; color: var(--el-text-color-secondary); font-size: 11px; text-align: center; }
.brand-kit-empty strong { display: block; color: var(--el-text-color-primary); font-size: 13px; }
.brand-kit-empty p { margin: 6px 0 0; }
.brand-kit-error { display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--el-color-danger); }
@media (max-width: 1180px) {
  .brand-asset-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-pattern-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-pattern-form > :nth-child(7), .brand-pattern-form > :nth-child(8), .brand-pattern-form > :nth-child(9) { grid-column: span 2; }
  .brand-task-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-task-form > :nth-child(8) { grid-column: 1 / -1; }
  .brand-performance-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-performance-form > :nth-child(n) { grid-column: auto; }
  .brand-performance-form > :nth-child(1),
  .brand-performance-form > :nth-child(2),
  .brand-performance-form > :nth-child(3),
  .brand-performance-form > :nth-child(12),
  .brand-performance-form > :nth-child(13) { grid-column: 1 / -1; }
  .brand-content-asset-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-content-asset-form > :nth-child(n) { grid-column: auto; }
  .brand-content-asset-form > :nth-child(1),
  .brand-content-asset-form > :nth-child(9),
  .brand-content-asset-form > :nth-child(10) { grid-column: span 2; }
  .brand-content-asset-form > :nth-child(11) { grid-column: 1 / -1; }
  .brand-csv-controls { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-review-form { grid-template-columns: 1fr 150px; }
  .brand-review-form > :nth-child(3) { grid-column: 1 / -1; }
}
@media (max-width: 680px) {
  .brand-kit-page { padding: 10px 10px 20px; }
  .brand-kit-head { flex-direction: column; }
  .brand-kit-head-actions { width: 100%; justify-content: space-between; }
  .brand-overview-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .brand-overview-strip > span:last-child { grid-column: 1 / -1; }
  .brand-form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 6px; }
  .brand-form-grid .span-2,
  .brand-form-grid .brand-mobile-wide { grid-column: 1 / -1; }
  .brand-asset-form { grid-template-columns: 96px minmax(0, 1fr); gap: 5px; }
  .brand-pattern-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
  .brand-pattern-form > :nth-child(7),
  .brand-pattern-form > :nth-child(8),
  .brand-pattern-form > :nth-child(9) { grid-column: auto; }
  .brand-task-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
  .brand-task-form > :nth-child(8) { grid-column: auto; }
  .brand-content-asset-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
  .brand-content-asset-form > :nth-child(n) { grid-column: auto; }
  .brand-performance-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
  .brand-performance-form > :nth-child(n) { grid-column: auto; }
  .brand-csv-controls { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
  .brand-review-form { grid-template-columns: minmax(0, 1fr) 108px; gap: 5px; }
  .brand-review-form > :nth-child(n) { grid-column: auto; }
  .brand-review-form > :nth-child(n+4):nth-child(-n+6) { grid-column: 1 / -1; }
  .brand-mobile-wide { grid-column: 1 / -1; }
  .brand-task-form > .brand-mobile-wide,
  .brand-performance-form > .brand-mobile-wide,
  .brand-content-asset-form > .brand-mobile-wide,
  .brand-review-form > .brand-mobile-wide { grid-column: 1 / -1; }
  .brand-form-grid label.brand-mobile-wide { width: 100%; }
  .brand-asset-form :deep(.el-select),
  .brand-pattern-form :deep(.el-select),
  .brand-task-form :deep(.el-select),
  .brand-performance-form :deep(.el-select),
  .brand-performance-form :deep(.el-input-number),
  .brand-content-asset-form :deep(.el-select),
  .brand-content-asset-form :deep(.el-date-editor),
  .brand-review-form :deep(.el-select),
  .brand-csv-controls :deep(.el-input-number) { width: 100%; min-width: 0; }
  .brand-csv-head { align-items: center; }
  .brand-csv-head .el-button { flex: 0 0 auto; }
  .brand-asset-form > .el-button,
  .brand-pattern-form > .el-button,
  .brand-csv-controls > .el-button { width: 100%; min-width: 0; }
  .brand-mobile-wide.el-button { width: 100%; }
  .brand-list-row { grid-template-columns: 52px minmax(0, 1fr) 28px; }
  .brand-row-meta { grid-column: 2 / 3; }
  .brand-row-delete { grid-column: 3; grid-row: 1; }
  .brand-review-row { align-items: start; }
}
</style>
