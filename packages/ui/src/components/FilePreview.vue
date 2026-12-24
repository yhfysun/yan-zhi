<template>
  <div ref="rootRef" class="file-preview">
    <!-- 元信息条：文件名 + 类型徽章 + 大小 -->
    <div v-if="!loading && !error" class="fp-meta">
      <span class="fp-meta-name" :title="file.path">{{ file.name }}</span>
      <span class="fp-meta-badge">{{ kindBadge }}</span>
      <span v-if="file.generatorModel" class="fp-meta-model" :title="`生成模型：${file.generatorModel}`">模型：{{ file.generatorModel }}</span>
      <!-- 非 UTF-8 文本：如实告知识别到的编码（GBK 等），否则用户改完保存会以为编码莫名变了 -->
      <span
        v-if="detectedEncoding && detectedEncoding !== 'utf-8'"
        class="fp-meta-enc"
        title="已按该编码正确解码；保存时会写为 UTF-8"
      >{{ encodingLabel(detectedEncoding) }}</span>
      <span class="fp-meta-size">{{ humanSize }}<template v-if="truncated"> · 文件过大，已截断</template></span>
      <el-button class="fp-wide-only" size="small" text bg title="在文件管理器中显示此文件" @click="openContainingFolder">
        <el-icon><FolderOpened /></el-icon>&nbsp;定位
      </el-button>
      <el-button class="fp-wide-only" size="small" text bg title="另存为到其他位置（默认文件名带时间戳）" @click="saveAs">
        <el-icon><Download /></el-icon>&nbsp;{{ ext === 'ydoc' ? '另存为 .ydoc' : '另存为' }}
      </el-button>
      <!-- .ydoc：直接导出 Word（复用 DocumentCard 的两套导出：可编辑图表 / 图片） -->
      <el-button v-if="isYdoc" class="fp-wide-only" size="small" text bg title="导出为 Word" @click="exportYdocWord()">
        <el-icon><Download /></el-icon>&nbsp;导出 Word
      </el-button>
      <!-- 文本类文件：把这份文件引用到对话输入框（按路径带上，补充指令后发送） -->
      <el-button
        v-if="kind === 'text'"
        class="fp-wide-only"
        size="small"
        text
        bg
        title="引用到对话：挂进输入框的文件引用，补充指令后发送"
        @click="referenceCurrentFile"
      >
        <el-icon><Link /></el-icon>&nbsp;引用
      </el-button>
      <!-- 文本类：复制全文到剪贴板 -->
      <el-button
        v-if="kind === 'text'"
        class="fp-wide-only"
        size="small"
        text
        bg
        title="复制全文（Markdown 复制源码）"
        @click="copyFullText"
      >
        <el-icon><DocumentCopy /></el-icon>&nbsp;复制
      </el-button>
      <!-- Markdown：阅读 / 编辑 / 分屏（左源码右实时预览）三态 -->
      <div v-if="isMdText" class="fp-seg">
        <button :class="{ on: mdMode === 'read' }" @click="switchMdMode('read')">阅读</button>
        <button :class="{ on: mdMode === 'edit' }" @click="switchMdMode('edit')">编辑</button>
        <button :class="{ on: mdMode === 'split' }" @click="switchMdMode('split')">分屏</button>
      </div>
      <!-- Markdown 阅读工具条：大纲 + 字号 + 行宽 + 字体（阅读/分屏态） -->
      <div v-if="isMdText && mdMode !== 'edit'" class="fp-read-tools">
        <button v-if="mdToc.length" class="fp-tool-btn" :class="{ on: tocOpen }" title="文档大纲" @click="tocOpen = !tocOpen">
          <el-icon :size="13"><List /></el-icon>&nbsp;大纲
        </button>
        <span v-if="mdToc.length" class="fp-tool-sep"></span>
        <button class="fp-tool-btn" title="缩小字号" @click="bumpFont(-0.1)">A-</button>
        <button class="fp-tool-btn" title="放大字号" @click="bumpFont(0.1)">A+</button>
        <button class="fp-tool-btn" :class="{ on: reader.wide }" :title="reader.wide ? '收紧行宽（居中阅读）' : '宽松行宽（铺满面板）'" @click="toggleWide">行宽</button>
        <button class="fp-tool-btn" :class="{ on: reader.serif }" title="切换衬线 / 无衬线字体" @click="toggleSerif">衬</button>
        <span class="fp-tool-sep"></span>
        <button class="fp-tool-btn" title="复制选中的文字（带格式，可粘到 Word/飞书）" @click="copySelected">复制选中</button>
        <button class="fp-tool-btn" title="复制全文为带格式富文本" @click="copyRich">复制富文本</button>
      </div>
      <!-- CSV：表格内直接编辑（单元格改值、加行加列） -->
      <template v-if="csvCanEdit">
        <el-button v-if="!csvEditing" class="fp-wide-only" size="small" text bg @click="startCsvEdit">
          <el-icon><EditPen /></el-icon>&nbsp;编辑表格
        </el-button>
        <template v-else>
          <el-button size="small" :disabled="saving" @click="cancelCsvEdit">取消</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="saveCsvEdit">保存</el-button>
        </template>
      </template>
      <!-- 非文本类之外的纯文本：直接切换编辑 -->
      <template v-else-if="canEdit">
        <el-button v-if="!editing" class="fp-wide-only" size="small" text bg @click="startEdit">
          <el-icon><EditPen /></el-icon>&nbsp;编辑
        </el-button>
        <template v-else>
          <el-button v-if="!isYdoc" class="fp-wide-only" size="small" :disabled="!canUndo || saving" :title="undoTitle" @click="undoSave">撤回</el-button>
          <el-button v-if="!isYdoc" class="fp-wide-only" size="small" :disabled="!canRedo || saving" :title="redoTitle" @click="redoSave">重做</el-button>
          <el-button size="small" :disabled="saving" @click="cancelEdit">取消</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="saveEdit">保存</el-button>
        </template>
      </template>
      <!-- HTML：预览 / 源码两态（默认直接渲染，观感和浏览器一致） -->
      <div v-if="isHtmlText" class="fp-seg">
        <button :class="{ on: htmlMode === 'preview' }" @click="htmlMode = 'preview'">预览</button>
        <button :class="{ on: htmlMode === 'source' }" @click="htmlMode = 'source'">源码</button>
      </div>
      <!-- 面板内渲染受主窗口 CSP 限制（内联脚本/外链样式不外放）⇒ 完整效果走应用内浏览器标签 -->
      <el-button
        v-if="isHtmlText"
        class="fp-wide-only"
        size="small"
        text
        bg
        title="在应用内浏览器打开该页面（脚本、外链资源完整生效）"
        @click="openHtmlInBrowser"
      >
        <el-icon><Monitor /></el-icon>&nbsp;浏览器预览
      </el-button>
      <!-- 窄面板「更多」：与上面按钮同一批动作，保证工具条永远一行、入口不丢 -->
      <el-dropdown class="fp-more" trigger="click" @command="onMoreCommand">
        <button class="fp-more-btn" title="更多文件操作"><el-icon :size="15"><More /></el-icon></button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="folder">在文件管理器中显示</el-dropdown-item>
            <el-dropdown-item command="saveas">另存为（文件名带时间戳）</el-dropdown-item>
            <el-dropdown-item v-if="kind === 'text'" command="reference">引用到对话</el-dropdown-item>
            <el-dropdown-item v-if="kind === 'text'" command="copy">复制全文</el-dropdown-item>
            <el-dropdown-item v-if="isHtmlText" command="browser">浏览器预览</el-dropdown-item>
            <el-dropdown-item v-if="canEdit && !editing" command="edit" divided>编辑</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <!-- MD 编辑/分屏态的操作按钮 -->
      <template v-if="isMdText && mdMode !== 'read'">
        <el-button class="fp-wide-only" size="small" :disabled="!canUndo || saving" :title="undoTitle" @click="undoSave">撤回</el-button>
        <el-button class="fp-wide-only" size="small" :disabled="!canRedo || saving" :title="redoTitle" @click="redoSave">重做</el-button>
        <el-button size="small" :disabled="saving" @click="cancelEdit">取消</el-button>
        <el-button size="small" type="primary" :loading="saving" @click="saveEdit">保存</el-button>
      </template>
      <!-- Excel：双击单元格改值，保存写回 .xlsx -->
      <template v-if="kind === 'excel'">
        <span v-if="xlsPreviewOnly" class="fp-dirty-hint">旧版 .xls 仅支持预览，编辑请另存为 .xlsx</span>
        <template v-else>
          <span v-if="excelEditsCount" class="fp-dirty-hint">{{ excelEditsCount }} 处未保存</span>
          <el-button size="small" type="primary" :loading="excelSaving" :disabled="!excelEditsCount" @click="saveExcel">保存</el-button>
        </template>
        <el-button v-if="xlsPreviewOnly" size="small" text bg @click="openWithSystemApp">本机打开</el-button>
      </template>
      <!-- Word（.docx）：内嵌 docx-preview 高保真尽力还原；一个开关拨开 → 自动检测/复用本机 OnlyOffice 引擎，
           就绪后可切真·高保内嵌编辑。关态零影响现有预览；后端绝不擅自安装 Docker/引擎。 -->
      <template v-if="kind === 'word'">
        <!-- 内置编辑态：导入后的 .ydoc 副本，改文本/样式，导出 Word 或另存 .ydoc（原 .docx 不变） -->
        <template v-if="docxEdit">
          <span class="fp-dirty-hint">内置可编辑 · 重排式（原 .docx 不被修改）</span>
          <el-button size="small" text bg @click="exportYdocWord('native')">导出 Word</el-button>
          <el-button size="small" :disabled="saving" @click="cancelDocxEdit">返回预览</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="saveDocxYdoc">存为可编辑文档</el-button>
        </template>
        <template v-else-if="!ooActive">
          <span class="fp-dirty-hint">{{ docxPdfActive ? '本机 Word/WPS 渲染，版式真实' : '内嵌预览尽力还原，复杂排版建议本机打开' }}</span>
          <el-button v-if="docxPdfActive" size="small" text bg @click="exitDocxPdf">返回内置预览</el-button>
          <el-button v-else size="small" text bg :loading="docxPdfBusy" title="用本机 Word/WPS 转 PDF 显示真版式（只读）" @click="showDocxPdf">
            <el-icon><Document /></el-icon>&nbsp;Word 真版式
          </el-button>
          <el-button size="small" text bg :loading="docxConverting" title="转为内置可编辑文档（保留颜色/字号/对齐；设计型排版会重排）" @click="startDocxEdit">
            <el-icon><EditPen /></el-icon>&nbsp;转为可编辑
          </el-button>
          <el-button v-if="ooReady" size="small" text bg :loading="ooStarting" @click="ooStart">OnlyOffice 编辑</el-button>
          <el-switch
            :model-value="ooReady"
            :loading="ooDetecting"
            size="small"
            inline-prompt
            active-text="高保"
            inactive-text="高保"
            title="OnlyOffice 高保内嵌编辑（自动检测本机引擎）"
            @change="ooToggle"
          />
          <el-button size="small" text bg @click="openWithSystemApp">用本机 Word/WPS 打开</el-button>
        </template>
        <el-button v-else size="small" text bg @click="ooStop">返回预览</el-button>
      </template>
    </div>
    <div v-if="loading" class="fp-loading">读取中...</div>
    <div v-else-if="error" class="fp-error">{{ error }}</div>
    <template v-else>
      <!-- 图片 -->
      <div v-if="kind === 'image'" class="fp-image-wrap">
        <img :src="imageSrc" :alt="file.name" class="fp-image" @error="onImageLoadError" />
      </div>
      <!-- 视频：原生播放器内嵌播放（走 HTTP Range 流式，不再用 Blob —— 见 resolveMediaUrl） -->
      <div v-else-if="kind === 'video'" class="fp-video-wrap">
        <video
          ref="videoEl"
          :src="videoSrc"
          class="fp-video"
          controls
          preload="metadata"
          @loadedmetadata="onVideoLoaded"
          @error="onVideoError"
        ></video>
        <!-- ★ 如实告知「这条视频没有音轨」（2026-09-29 用户诉求：
             没声音要提示一下，不然会以为播放器坏了） -->
        <div v-if="videoNoAudio" class="fp-video-note">该视频没有音轨</div>
        <div v-if="videoError" class="fp-video-note fp-video-note-err">{{ videoError }}</div>
      </div>
      <!-- 音频：统一播放器（播放/暂停、进度拖拽、倍速、另存为）。此前音频没有分支，
           直接落到 binary →「暂不支持预览 + 用本机应用打开」，应用内听不到配音产物。 -->
      <div v-else-if="kind === 'audio'" class="fp-audio-wrap">
        <AudioPlayer
          :src="audioSrc"
          :name="file.name"
          @save="saveAs"
        />
      </div>
      <!-- PDF：高保真栅格图（pdf.js 客户端渲染）优先；无图时降级为分页文本 -->
      <div v-else-if="kind === 'pdf'" class="fp-pdf-pages">
        <template v-if="pdfImages.length">
          <div v-for="(img, i) in pdfImages" :key="'img' + i" class="fp-pdf-page">
            <div class="fp-pdf-page-tag">第 {{ i + 1 }} / {{ pdfTotal }} 页</div>
            <img :src="'data:image/png;base64,' + img" :alt="'PDF 第 ' + (i + 1) + ' 页'" class="fp-pdf-page-img" />
          </div>
          <div v-if="pdfNote" class="fp-pdf-note">{{ pdfNote }}</div>
        </template>
        <template v-else>
          <div v-for="(p, i) in pdfPages" :key="'txt' + i" class="fp-pdf-page">
            <div class="fp-pdf-page-tag">第 {{ i + 1 }} / {{ pdfTotal }} 页</div>
            <pre class="fp-pdf-page-text">{{ p || '（本页无可提取文本，可能是扫描件/图片页，建议用浏览器/Adobe 打开）' }}</pre>
          </div>
        </template>
      </div>
      <!-- Excel：工作表 tab + 带样式表格（字体/颜色/对齐/合并单元格/列宽） -->
      <template v-else-if="kind === 'excel'">
        <div class="fp-sheet-tabs">
          <button
            v-for="(s, i) in excelRender"
            :key="s.name"
            class="fp-sheet-tab"
            :class="{ active: i === activeSheet }"
            @click="activeSheet = i"
          >{{ s.name }}</button>
        </div>
        <div class="fp-table-wrap">
          <table v-if="activeSheetObj" class="fp-xlsx">
            <colgroup>
              <col class="fp-xlsx-gutter" :style="{ width: '38px' }" />
              <col v-for="(w, i) in activeSheetObj.colWidths" :key="i" :style="{ width: colW(activeSheet, i) + 'px' }" />
            </colgroup>
            <tbody>
              <!-- 列标行（A/B/C…），拖拽单元格右缘调列宽 -->
              <tr class="fp-xlsx-colhead-row">
                <td class="fp-xlsx-gutter"></td>
                <td v-for="(w, i) in activeSheetObj.colWidths" :key="'ch' + i" class="fp-xlsx-colhead">
                  <span>{{ colLetter(i) }}</span>
                  <span class="fp-col-grip" @mousedown.stop.prevent="onGripDown($event, i)"></span>
                </td>
              </tr>
              <tr v-for="(row, r) in activeSheetObj.rows" :key="r" :class="{ 'fp-xlsx-head': r === 0 }">
                <td class="fp-xlsx-gutter fp-xlsx-rownum">{{ r + 1 }}</td>
                <td
                  v-for="cell in row"
                  :key="cell.ci"
                  :rowspan="cell.span.rs > 1 ? cell.span.rs : undefined"
                  :colspan="cell.span.cs > 1 ? cell.span.cs : undefined"
                  :style="cellStyle(cell.s)"
                  :class="{ 'fp-cell-edited': excelDirty[`${activeSheet}:${r}:${cell.ci}`] }"
                  @dblclick="beginCellEdit"
                  @blur="commitCellEdit($event, r, cell.ci, cell.v)"
                  @keydown="onCellKeydown($event, r, cell.ci, cell.v)"
                >{{ cellText(activeSheet, r, cell.ci, cell.v) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="activeSheetObj?.truncated" class="fp-hint fp-table-hint">超过 500 行，仅显示前 500 行</div>
        </div>
      </template>
      <!-- Word（.docx）：优先 docx-preview 高保真分页渲染（页眉页脚/脚注尾注/批注/目录，接近真实 Word）；
           失败再退回 mammoth 语义 HTML（v-html="docxHtml"）；.doc 旧格式仍走「本机应用打开」降级 -->
      <div v-else-if="kind === 'word'" class="fp-word-area">
        <!-- 内置可编辑（docx 导入为 .ydoc 副本）：DocumentCard 富编辑，样式经 sanitize 白名单保颜色/字号/对齐 -->
        <div v-if="docxEdit" class="fp-ydoc">
          <DocumentCard ref="docxEditCardRef" :doc="docxEdit" editable hide-actions />
        </div>
        <template v-else>
        <!-- OnlyOffice 内嵌编辑器（开态）：常驻 DOM，切换用 v-show，避免反复建/销毁 iframe -->
        <div v-show="ooActive" ref="ooMount" class="fp-oo-mount"></div>
        <!-- docx-preview / mammoth 预览（默认 / 关态）：常驻 DOM，切走再回不空白 -->
        <div v-show="!ooActive && !docxPdfActive" class="fp-docx">
          <div v-show="docxHi" ref="docxMount" class="fp-docx-hifi"></div>
          <div v-if="!docxHi" class="fp-docx-page" v-html="docxHtml"></div>
        </div>
        <!-- Word 真版式：本机 Word/WPS 转 PDF 后 pdfjs 渲染的页面图（只读） -->
        <div v-if="docxPdfActive" class="fp-docx fp-pdf-pages">
          <div v-for="(img, i) in docxPdfImages" :key="'dp' + i" class="fp-pdf-page">
            <div class="fp-pdf-page-tag">第 {{ i + 1 }} / {{ docxPdfTotal }} 页</div>
            <img :src="'data:image/png;base64,' + img" :alt="'第 ' + (i + 1) + ' 页'" class="fp-pdf-page-img" />
          </div>
          <div v-if="docxPdfNote" class="fp-pdf-note">{{ docxPdfNote }}</div>
        </div>
        </template>
      </div>
      <!-- CSV 表格化（首行为表头，>1000 行截断）；可切换成表格编辑 -->
      <div v-else-if="kind === 'csv'" class="fp-table-wrap">
        <template v-if="csvEditing && csvEditRows.length">
          <div class="fp-csv-tools">
            <el-button size="small" @click="csvAddRow">+ 行</el-button>
            <el-button size="small" @click="csvAddCol">+ 列</el-button>
            <span class="fp-hint">单元格可直接修改，保存后写回 .csv</span>
          </div>
          <table class="fp-table fp-table-edit">
            <thead>
              <tr>
                <th v-for="(c, i) in csvEditRows[0]" :key="'eh' + i">
                  <input v-model="csvEditRows[0][i]" class="fp-cell-input" spellcheck="false" />
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, r) in csvEditRows.slice(1)" :key="'er' + r">
                <td v-for="(c, i) in row" :key="i">
                  <input v-model="row[i]" class="fp-cell-input" spellcheck="false" />
                </td>
              </tr>
            </tbody>
          </table>
        </template>
        <template v-else>
          <table class="fp-table">
            <thead><tr><th v-for="(c, i) in csvRows[0]" :key="'h' + i">{{ c }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, r) in csvBodyRows" :key="r">
                <td v-for="(c, i) in row" :key="i">{{ c }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="csvTruncated" class="fp-hint fp-table-hint">超过 1000 行，仅显示前 1000 行</div>
        </template>
      </div>
      <!-- MD 编辑模式：整屏源码（Ctrl+S 保存） -->
      <div v-else-if="isMdText && mdMode === 'edit'" class="fp-edit-wrap">
        <textarea v-model="editContent" class="fp-editor" spellcheck="false" @keydown="onEditorKeydown" @paste="onEditorPaste"></textarea>
      </div>
      <!-- MD 分屏模式：左侧源码 + 右侧实时渲染预览 -->
      <div v-else-if="isMdText && mdMode === 'split'" class="fp-split">
        <textarea v-model="editContent" class="fp-editor" spellcheck="false" @keydown="onEditorKeydown" @paste="onEditorPaste"></textarea>
        <div class="fp-text fp-md-doc fp-split-preview" @click="onContentClick" v-html="renderedEditMd"></div>
      </div>
      <!-- 编辑模式：纯文本编辑（Ctrl+S 保存） -->
      <div v-else-if="editing && isYdoc && ydocEdit" class="fp-ydoc">
        <DocumentCard ref="ydocEditCardRef" :doc="ydocEdit" editable hide-actions />
      </div>
      <div v-else-if="editing" class="fp-edit-wrap">
        <textarea v-model="editContent" class="fp-editor" spellcheck="false" @keydown="onEditorKeydown" @paste="onEditorPaste"></textarea>
      </div>
      <!-- .ydoc 文档：富预览（指标/表格/图表），卡片自带「下载」两种 Word 模式 -->
      <div v-else-if="ydocDoc" class="fp-ydoc">
        <DocumentCard ref="ydocCardRef" :doc="ydocDoc" />
      </div>
      <!-- HTML 渲染预览：sandbox 不给 allow-same-origin ⇒ 脚本可跑但拿不到应用上下文/存储 -->
      <div v-else-if="kind === 'text' && isHtmlText && htmlMode === 'preview'" class="fp-html-wrap">
        <iframe
          class="fp-html-frame"
          :src="htmlSrc || undefined"
          :srcdoc="htmlSrc ? undefined : content"
          sandbox="allow-scripts allow-forms allow-modals"
          :title="file.name"
        ></iframe>
      </div>
      <!-- Markdown / 纯文本（代码块带复制按钮，含大纲 / 阅读偏好 / callout / 公式） -->
      <div v-else-if="kind === 'text' && isMd" class="fp-md-shell">
        <aside v-if="tocOpen && mdToc.length" class="fp-toc">
          <div class="fp-toc-head">
            <span>大纲</span>
            <button class="fp-toc-close" title="关闭" @click="tocOpen = false">×</button>
          </div>
          <ul class="fp-toc-list">
            <li v-for="t in mdToc" :key="t.id" :class="'fp-toc-l' + Math.min(t.level, 4)">
              <a @click.prevent="jumpToHeading(t.id)">{{ t.text }}</a>
            </li>
          </ul>
        </aside>
        <div class="fp-text fp-md-doc" :class="{ 'fp-measure': !reader.wide }" :style="readStyle" @click="onContentClick" v-html="renderedMd"></div>
      </div>
      <!-- 代码 / JSON：行号列 + 高亮 -->
      <div v-else-if="kind === 'text'" class="fp-code-wrap" @click="onContentClick">
        <div class="fp-lns">{{ lineNos }}</div>
        <pre class="hljs fp-code"><code v-html="renderedCode"></code></pre>
      </div>
      <!-- 暂不支持：二进制/未知格式，干净提示 + 本机应用打开 + 下载 -->
      <div v-else class="fp-binary">
        <el-icon :size="40"><Document /></el-icon>
        <p>{{ file.name }}</p>
        <p class="fp-hint">{{ humanSize }}<template v-if="fileMtime"> · 修改于 {{ fileMtime }}</template></p>
        <p class="fp-hint fp-binary-path" :title="file.path">{{ file.path }}</p>
        <p class="fp-hint">{{ unsupportedNote || '暂不支持预览' }}</p>
        <div class="fp-binary-actions">
          <el-button size="small" type="primary" @click="openWithSystemApp">用本机应用打开</el-button>
          <el-button size="small" @click="saveAs">另存为</el-button>
          <el-button size="small" @click="openContainingFolder">打开目录</el-button>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onMounted, onBeforeUnmount, defineAsyncComponent, nextTick } from 'vue';
import hljs from '../utils/highlight';
import { createMarkdownIt, renderMarkdownDoc, enhanceRendered, type TocItem } from '../utils/markdown';
import { copyText, flashCopied, copySelectionRich, copyElementRich } from '../utils/clipboard';
import { parseYdoc, toYdoc } from '../utils/ydoc';
import { stampedFileName } from '../utils/download-name';
import type { DocumentInstance } from '../utils/document-types';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Document, DocumentCopy, Download, EditPen, FolderOpened, Link, Monitor, More, List } from '@element-plus/icons-vue';
import { extractPdfPages, extractDocxHtml } from '@yan-zhi/core';
import { decodeTextBytes, base64ToBytes, looksBinaryBytes, encodingLabel, type TextEncoding } from '@yan-zhi/shared';
import { renderPdfToImages } from '../utils/pdf-render';
import { toWindowsPath } from '../utils/file-open';
import { parseExcelStyled, type ExcelStyledSheet } from '../utils/excel-styled';
import AudioPlayer from './media/AudioPlayer.vue';
import { useChat } from '../composables/chat/useChat';
import { API_BASE, mediaAuthQuery } from '../api/client';
import { onlyofficeApi } from '../api/onlyoffice';

const props = defineProps<{
  file: {
    name: string;
    path: string;
    /** 会话 id（产物类文件的跨根/登记路径兜底用） */
    conversationId?: string;
    /** 目录级资源文件：空间 id + 资源目录名（Web 端唯一可用的读取通道） */
    spaceId?: string;
    resourceDir?: string;
    /** 媒体产物实际使用的生成模型 */
    generatorModel?: string;
  };
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const loading = ref(true);
const error = ref('');
const content = ref('');
const truncated = ref(false);
/**
 * HTML 预览走 URL 而不是 srcdoc（2026-10-28）。
 * ★ srcdoc 文档**继承主窗口 CSP**（`script-src 'self'`），产物里的内联脚本全被拦 ——
 *   带 JS 的原型（切换按钮、图表）在预览里点不动、局部空白。改成 URL 加载后这份
 *   document 有自己的 CSP（主进程对 file-stream 的 .html 响应单独下发受限 CSP）。
 * ★ 空串时模板退回 srcdoc：路径不在允许根（预览工作区外的本地文件）或非本机路径时仍能用。
 */
const htmlSrc = ref('');
const imageSrc = ref('');
const videoSrc = ref('');
const audioSrc = ref('');
// ★ 视频元素引用：卸载/切文件时用它 pause + 清 src + load()，
//   否则浏览器会继续持有已缓冲的媒体分片（大视频可达上百 MB）
const videoEl = ref<HTMLVideoElement | null>(null);
/** 该视频没有音轨（如实提示，避免用户以为播放器坏了） */
const videoNoAudio = ref(false);
/** 视频播放错误（不再静默黑屏，把原因说出来） */
const videoError = ref('');
const kind = ref<'image' | 'video' | 'audio' | 'pdf' | 'excel' | 'text' | 'csv' | 'word' | 'binary'>('text');
// Word（.docx）mammoth 渲染结果（净化后的 HTML）—— 高保真失败时的兜底
const docxHtml = ref('');
// 高保真：docx-preview 直接挂 DOM（分页/页眉页脚/脚注尾注/批注/目录），比 mammoth 接近真实 Word
const docxMount = ref<HTMLElement | null>(null);
const docxHi = ref(false);
// docx → 内置可编辑格式（.ydoc）：缓存字节 + 编辑副本（编辑不落回原 .docx，另存 companion .ydoc）
const docxBytes = ref<Uint8Array | null>(null);
const docxEdit = ref<DocumentInstance | null>(null);
const docxEditCardRef = ref<any>(null);
const docxConverting = ref(false);
// Word 真版式预览：本机 Word/WPS 无头转 PDF（后端缓存）→ 内置 pdfjs 渲染，版式 100% 真（只读）
const docxPdfActive = ref(false);
const docxPdfBusy = ref(false);
const docxPdfImages = ref<string[]>([]);
const docxPdfTotal = ref(0);
const docxPdfNote = ref('');

// ===== OnlyOffice 引擎：一个开关，后端只做无损检测/复用，绝不擅自装 Docker 或引擎 =====
// 关态：完全不触碰 docx-preview / mammoth，现有渲染零变化。
// 开态：拨开关 → 后端秒查本机是否已有运行中的引擎；有则自动配好（用户不填任何字段）并显示「OnlyOffice 编辑」。
//        没有 → 只回报「需要引擎」，绝不静默安装（安装方式待用户另行确认）。
const ooReady = ref(false);       // 已启用且引擎可达 → 露出编辑入口
const ooDetecting = ref(false);   // 开关进行中的检测/轮询
const ooNeedInstall = ref(false); // 开关拨开但本机没有引擎
const ooMsg = ref('');            // 状态文案（离线/需安装时展示）
const ooActive = ref(false);
const ooStarting = ref(false);
const ooMount = ref<HTMLElement | null>(null);
let ooEditor: any = null;
let ooSeq = 0;
let ooApiLoadedFor = '';

/** 静默读一次引擎状态（决定工具栏是否露出「OnlyOffice 编辑」入口的开态）。 */
async function ooLoadState() {
  const r = await onlyofficeApi.getState();
  if (!('error' in r)) {
    ooReady.value = !!r.data.ready;
    ooNeedInstall.value = false;
    ooMsg.value = r.data.message || '';
  }
}

/** 轮询 /state 直到就绪或确认需要安装（最多 ~12s，够本机扫描端口）。 */
async function ooPollUntilSettled(): Promise<void> {
  for (let i = 0; i < 24; i++) {
    const r = await onlyofficeApi.getState();
    if (!('error' in r)) {
      if (r.data.ready) { ooReady.value = true; ooMsg.value = '引擎已就绪'; return; }
      if (r.data.needInstall) { ooReady.value = false; ooNeedInstall.value = true; ooMsg.value = r.data.message || '本机未检测到运行中的 OnlyOffice 引擎'; return; }
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  ooNeedInstall.value = true;
  ooMsg.value = '检测超时';
}

/** 唯一的开关：开=检测/复用，关=停用。全程不弹任何填写框。 */
async function ooToggle(val: boolean) {
  if (!val) {
    await onlyofficeApi.disable();
    ooReady.value = false; ooNeedInstall.value = false; ooMsg.value = '';
    if (ooActive.value) ooDestroy();
    return;
  }
  ooDetecting.value = true;
  try {
    const r = await onlyofficeApi.enable();
    if (!('error' in r) && r.data.ready) {
      ooReady.value = true; ooMsg.value = '引擎已就绪';
    } else {
      await ooPollUntilSettled();
      if (ooNeedInstall.value) {
        // 没找到引擎：开关回拨，给出诚实提示（不自动安装 Docker/引擎）
        await onlyofficeApi.disable();
        ElMessage.warning(ooMsg.value || '本机没有可用的引擎，且不会自动安装 Docker');
      }
    }
  } catch (e: any) {
    ElMessage.error('启用失败：' + (e?.message || e));
  } finally {
    ooDetecting.value = false;
  }
}

/** 懒加载并注入 DS 的 api.js（同一地址只注一次）。 */
function loadOoApi(serverUrl: string): Promise<void> {
  if (ooApiLoadedFor === serverUrl && (window as any).DocsAPI) return Promise.resolve();
  const src = `${serverUrl.replace(/\/+$/, '')}/web-apps/apps/api/documents/api.js`;
  return new Promise((resolve, reject) => {
    const exist = document.querySelector(`script[data-oo-api="${src}"]`) as HTMLScriptElement | null;
    if (exist) {
      if ((window as any).DocsAPI) { resolve(); return; }
      exist.addEventListener('load', () => resolve());
      exist.addEventListener('error', () => reject(new Error('引擎脚本加载失败')));
      return;
    }
    const s = document.createElement('script');
    s.src = src; s.async = true; s.dataset.ooApi = src;
    s.onload = () => { ooApiLoadedFor = serverUrl; resolve(); };
    s.onerror = () => reject(new Error('无法加载引擎脚本（地址或网络问题）'));
    document.head.appendChild(s);
  });
}

/** 切到 OnlyOffice 内嵌编辑器（仅在 ooReady 时可点）。 */
async function ooStart() {
  if (ooActive.value) return;
  ooStarting.value = true;
  try {
    const r = await onlyofficeApi.getDocConfig(props.file.path);
    if ('error' in r) { ElMessage.error((r as any).message || r.error || '获取编辑器配置失败'); return; }
    await loadOoApi(r.data.serverUrl);
    await nextTick();
    const el = ooMount.value;
    if (!el) { ElMessage.error('编辑器容器未就绪'); return; }
    el.innerHTML = '';
    el.id = 'yz-oo-editor-' + (++ooSeq);
    const DocsAPI = (window as any).DocsAPI;
    if (!DocsAPI?.DocEditor) { ElMessage.error('引擎脚本未就绪'); return; }
    ooEditor = new DocsAPI.DocEditor(el.id, r.data.config);
    ooActive.value = true;
  } catch (e: any) {
    ElMessage.error('启动 OnlyOffice 编辑失败：' + (e?.message || e));
  } finally {
    ooStarting.value = false;
  }
}

/** 退回 docx-preview 预览（保留预览 DOM，下次切回无需重渲）。编辑器实例常驻不销毁，避免反复建 iframe。 */
function ooStop() {
  ooActive.value = false;
}

/** 彻底回收编辑器实例（切文件 / 组件卸载时）。 */
function ooDestroy() {
  try { ooEditor?.destroyEditor?.(); } catch { /* ignore */ }
  ooEditor = null;
  if (ooMount.value) ooMount.value.innerHTML = '';
  ooActive.value = false;
}

const byteSize = ref(0);
const unsupportedNote = ref('');
/** 文件修改时间（stat 可用时显示） */
const fileMtime = ref('');
/**
 * 文本文件识别到的编码（非 UTF-8 时在元信息条提示）。
 * ★ 只对**非 UTF-8** 提示：UTF-8 是绝大多数情况，天天挂着徽标是噪音；
 *   而 GBK/UTF-16 是"用户会觉得奇怪"的情况 —— 提示了才知道保存会转成 UTF-8。
 */
const detectedEncoding = ref<TextEncoding | ''>('');
// PDF 分页文本（pdf.js 不可用时的降级）
const pdfPages = ref<string[]>([]);
// PDF 高保真栅格图（pdf.js 客户端渲染，真实版式/图片）
const pdfImages = ref<string[]>([]);
const pdfTotal = ref(0);
const pdfNote = ref('');
// Excel 工作表（带样式）
const excelSheets = ref<ExcelStyledSheet[]>([]);
const activeSheet = ref(0);
// ===== Excel 编辑：列宽拖拽 + 单元格改值（保存经 exceljs 写回）=====
const excelSourceB64 = ref('');
const excelWidths = ref<Record<number, number[]>>({});
const excelDirty = ref<Record<string, { r: number; c: number; v: string }>>({});
const excelSaving = ref(false);
const excelEditsCount = computed(() => Object.keys(excelDirty.value).length);
/** 旧版 .xls：仅预览（写回会产生 xlsx 字节伪装成 .xls，禁止编辑） */
const xlsPreviewOnly = ref(false);

function u8ToB64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
/** SheetJS 读取 .xls（BIFF）→ 写出 .xlsx，返回 base64 供 parseExcelStyled 使用 */
async function convertXlsToXlsx(b64: string): Promise<string> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(b64, { type: 'base64' });
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return u8ToB64(new Uint8Array(out as ArrayBuffer));
}

/** 0 基列号 → Excel 列标（A/B/…/Z/AA…） */
function colLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
/** 当前列宽（优先用户拖拽值） */
function colW(sheetIdx: number, col: number): number {
  const arr = excelWidths.value[sheetIdx];
  if (arr && arr[col] != null) return arr[col];
  return excelRender.value[sheetIdx]?.colWidths[col] ?? 80;
}
function ensureWidths(sheetIdx: number): number[] {
  if (!excelWidths.value[sheetIdx]) {
    excelWidths.value[sheetIdx] = (excelRender.value[sheetIdx]?.colWidths ?? []).map((w) => w);
  }
  return excelWidths.value[sheetIdx];
}
let gripDrag: { col: number; startX: number; startW: number } | null = null;
function onGripDown(e: MouseEvent, col: number) {
  gripDrag = { col, startX: e.clientX, startW: colW(activeSheet.value, col) };
  document.addEventListener('mousemove', onGripMove);
  document.addEventListener('mouseup', onGripUp);
}
function onGripMove(e: MouseEvent) {
  if (!gripDrag) return;
  ensureWidths(activeSheet.value)[gripDrag.col] = Math.max(40, gripDrag.startW + e.clientX - gripDrag.startX);
}
function onGripUp() {
  gripDrag = null;
  document.removeEventListener('mousemove', onGripMove);
  document.removeEventListener('mouseup', onGripUp);
}
/** 双击单元格进入编辑 */
function beginCellEdit(e: MouseEvent) {
  const td = e.currentTarget as HTMLElement;
  td.contentEditable = 'plaintext-only';
  td.focus();
  const range = document.createRange();
  range.selectNodeContents(td);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}
function onCellKeydown(e: KeyboardEvent, r: number, c: number, orig: string) {
  const td = e.currentTarget as HTMLElement;
  if (e.key === 'Enter') { e.preventDefault(); td.blur(); }
  else if (e.key === 'Escape') {
    const key = `${activeSheet.value}:${r}:${c}`;
    td.textContent = excelDirty.value[key]?.v ?? orig;
    td.contentEditable = 'false';
    td.blur();
  }
}
function commitCellEdit(e: FocusEvent, r: number, c: number, orig: string) {
  const td = e.target as HTMLElement;
  td.contentEditable = 'false';
  const val = (td.textContent ?? '').replace(/\u00a0/g, ' ');
  const key = `${activeSheet.value}:${r}:${c}`;
  const prev = excelDirty.value[key]?.v ?? orig;
  if (val === prev) return;
  excelDirty.value[key] = { r, c, v: val };
}
/** 脏单元格覆盖显示 */
function cellText(sheetIdx: number, r: number, c: number, orig: string): string {
  return excelDirty.value[`${sheetIdx}:${r}:${c}`]?.v ?? orig;
}
async function saveExcel() {
  const edits = Object.entries(excelDirty.value).map(([key, d]) => ({
    sheet: Number(key.split(':')[0]),
    r: d.r,
    c: d.c,
    v: d.v,
  }));
  if (!edits.length || excelSaving.value) return;
  excelSaving.value = true;
  try {
    const { applyExcelEdits } = await import('../utils/excel-styled');
    const newB64 = await applyExcelEdits(excelSourceB64.value, edits);
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    await getPlatformAdapter().fs.writeFileBase64(props.file.path, newB64);
    excelDirty.value = {};
    ElMessage.success('已保存');
    loadFile();
  } catch (e: any) {
    ElMessage.error('保存失败: ' + (e?.message || e));
  } finally {
    excelSaving.value = false;
  }
}
// ===== 本机应用打开（桌面端 shell.openPath；Web 端提示下载）=====
async function openWithSystemApp() {
  try {
    const api = (window as unknown as { electronAPI?: { shell?: { openPath?: (p: string) => Promise<unknown> } } }).electronAPI;
    if (api?.shell?.openPath) {
      // 混合分隔符（`C:\a/b\c.png`）交出去前转原生 —— 系统 Shell 只认反斜杠
      await api.shell.openPath(toWindowsPath(props.file.path));
    } else {
      ElMessage.info('内嵌预览暂不支持该格式，桌面端可用本机应用打开');
    }
  } catch (e: any) {
    ElMessage.error('打开失败: ' + (e?.message || e));
  }
}

/** 在文件管理器中定位文件（桌面端；Web 端不支持） */
async function openContainingFolder() {
  try {
    const api = (window as unknown as { electronAPI?: { shell?: { showItemInFolder?: (p: string) => Promise<unknown> } } }).electronAPI;
    if (api?.shell?.showItemInFolder) {
      await api.shell.showItemInFolder(toWindowsPath(props.file.path));
    } else {
      ElMessage.info('仅桌面端支持打开文件目录');
    }
  } catch (e: any) {
    ElMessage.error('打开目录失败: ' + (e?.message || e));
  }
}

/**
 * 引用到对话（2026-10-28）：把当前文件挂进聊天输入框的文件引用 chip。
 * ★ 引用的内容以**磁盘上的版本**为准 —— 编辑中有未保存改动时先确认，避免"引用了 A、看到的是 B"。
 */
async function referenceCurrentFile() {
  const dirty = (editing.value || (isMdText.value && mdMode.value !== 'read')) && editContent.value !== content.value;
  if (dirty) {
    try {
      await ElMessageBox.confirm('有未保存的修改，引用的将是磁盘上的版本。继续？', '提示', { type: 'warning' });
    } catch { return; }
  }
  useChat().referenceFile(props.file.path, props.file.name);
}

/**
 * HTML「浏览器预览」：内置浏览器标签（BrowserView 独立 partition，不受主窗口 CSP）打开文件字节流。
 * 面板内 iframe 继承主窗口 CSP —— 内联脚本与外链样式会被拦，带 JS 的页面只有这里能完整跑。
 */
function openHtmlInBrowser() {
  const url = `${API_BASE}/workspace/file-stream?path=${encodeURIComponent(props.file.path)}${mediaAuthQuery()}`;
  void useChat().store.openBrowserUrl(url, props.file.name).then((ok: boolean) => {
    if (!ok) window.open(url, '_blank', 'noopener,noreferrer');
  });
}

/** 窄面板「更多」菜单：与工具条按钮走同一批函数，窄屏下入口不丢 */
function onMoreCommand(cmd: string) {
  if (cmd === 'folder') openContainingFolder();
  else if (cmd === 'saveas') void saveAs();
  else if (cmd === 'reference') referenceCurrentFile();
  else if (cmd === 'copy') copyFullText();
  else if (cmd === 'browser') openHtmlInBrowser();
  else if (cmd === 'edit') startEdit();
}

/** 另存为：桌面端走系统保存框（按源文件路径复制，不读字节）；Web 端用 blob 触发下载 */
async function saveAs() {
  try {
    const api = (window as unknown as { electronAPI?: { dialog?: { saveFile?: (o: any) => Promise<any> } } }).electronAPI;
    const defaultName = stampedFileName(props.file.name);
    if (api?.dialog?.saveFile) {
      const r = await api.dialog.saveFile({ defaultName, sourcePath: props.file.path });
      if (r?.ok) ElMessage.success('已保存到 ' + r.path);
      else if (r && !r.cancelled) ElMessage.error('保存失败: ' + (r.error || '未知错误'));
      return;
    }
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const pa = getPlatformAdapter();
    if (pa.platform !== 'desktop') {
      const mediaUrl = await resolveMediaUrl();
      if (mediaUrl) {
        const resp = await fetch(mediaUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const url = URL.createObjectURL(await resp.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = defaultName;
        a.click();
        URL.revokeObjectURL(url);
        return;
      }
    }
    const b64 = await readFileWithFallback(pa);
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bin]));
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  } catch (e: any) {
    ElMessage.error('另存为失败: ' + (e?.message || e));
  }
}

const md = createMarkdownIt({
  codeClass: 'fp-pre',
  copyClass: 'fp-copy-btn',
  langLabel: true,
  langLabelClass: 'fp-code-lang',
  headingIds: true,
  idPrefix: 'fp-h',
  mermaid: true,
});

// ===== 阅读偏好（字号 / 行宽 / 字体），持久化到本地，纯前端状态 =====
const READER_PREF_KEY = 'yz-fp-reader-prefs';
type ReaderPrefs = { fontScale: number; wide: boolean; serif: boolean };
function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(READER_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        fontScale: Math.min(2, Math.max(0.8, Number(p.fontScale) || 1)),
        wide: !!p.wide,
        serif: !!p.serif,
      };
    }
  } catch { /* 用默认 */ }
  return { fontScale: 1, wide: false, serif: false };
}
const reader = ref<ReaderPrefs>(loadReaderPrefs());
function saveReaderPrefs() {
  try { localStorage.setItem(READER_PREF_KEY, JSON.stringify(reader.value)); } catch { /* 隐私模式忽略 */ }
}
function bumpFont(delta: number) {
  reader.value.fontScale = Math.min(2, Math.max(0.8, Math.round((reader.value.fontScale + delta) * 100) / 100));
  saveReaderPrefs();
}
function toggleWide() { reader.value.wide = !reader.value.wide; saveReaderPrefs(); }
function toggleSerif() { reader.value.serif = !reader.value.serif; saveReaderPrefs(); }
/** 阅读态容器样式：字号缩放 + 衬线切换；行宽由 .fp-reading-wrap 的 max-width 控制 */
const readStyle = computed(() => ({
  fontSize: `calc(14px * ${reader.value.fontScale})`,
  fontFamily: reader.value.serif
    ? "'Georgia', 'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', serif"
    : "'-apple-system', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
}));

// ===== 文档大纲（TOC）=====
const tocOpen = ref(false);
async function jumpToHeading(id: string) {
  const el = rootRef.value?.querySelector('#' + CSS.escape(id));
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const ext = computed(() => props.file.name.split('.').pop()?.toLowerCase() || '');
const isMd = computed(() => ['md', 'markdown', 'txt'].includes(ext.value) || !ext.value);

// .ydoc：文档富预览（与聊天里的 document 卡片同构）；解析失败时退回源码视图
const DocumentCard = defineAsyncComponent(() => import('./chat/DocumentCard.vue'));
const ydocDoc = computed<DocumentInstance | null>(() => {
  if (ext.value !== 'ydoc' || !content.value) return null;
  const r = parseYdoc(content.value);
  return r.ok ? r.doc : null;
});
const isYdoc = computed(() => ext.value === 'ydoc' && !!ydocDoc.value);
/** 编辑态的可变副本：改完保存才序列化回 .ydoc */
const ydocEdit = ref<DocumentInstance | null>(null);
/** DocumentCard 暴露的 Word 导出：FilePreview 与办公工作台共用这一套 */
const ydocCardRef = ref<any>(null);
const ydocEditCardRef = ref<any>(null);
function exportYdocWord(mode: 'native' | 'image' = 'native') {
  const card = docxEdit.value ? docxEditCardRef.value : (editing.value ? ydocEditCardRef.value : ydocCardRef.value);
  void card?.exportWord?.(mode);
}

// ===== Word(.docx) → 内置 .ydoc 可编辑（导入保留颜色/字号/字体/对齐/缩进；编辑不落回原 docx）=====
async function startDocxEdit() {
  if (docxConverting.value) return;
  const bytes = docxBytes.value;
  if (!bytes || !bytes.length) { ElMessage.error('文档字节未就绪，请重新打开预览'); return; }
  docxConverting.value = true;
  try {
    const { convertDocxToYdoc } = await import('../utils/docx-to-ydoc');
    const base = (props.file.name || '导入的文档').replace(/\.docx$/i, '');
    const r = await convertDocxToYdoc(bytes, base);
    if (!r.ok) { ElMessage.error('转换失败：' + r.error); return; }
    docxEdit.value = r.doc;
    if (r.truncated) ElMessage.warning('段落较多，已导入前 240 段');
    else ElMessage.success('已转为可编辑（重排式，设计型版式会重排）');
  } catch (e: any) {
    ElMessage.error('转换失败：' + (e?.message || e));
  } finally {
    docxConverting.value = false;
  }
}
function cancelDocxEdit() {
  docxEdit.value = null;
}
/** Word 真版式：调后端用本机 Word/WPS 转 PDF（缓存），再用 pdfjs 渲染成页面图 */
async function showDocxPdf() {
  if (docxPdfBusy.value) return;
  if (docxPdfImages.value.length) { docxPdfActive.value = true; return; }
  docxPdfBusy.value = true;
  try {
    const { api } = await import('../api/client');
    const r = await api.get<{ base64: string }>(`/office/docx-pdf?path=${encodeURIComponent(props.file.path)}`);
    if (!r || !('data' in r)) {
      const err = r as unknown as { error?: string; status?: number };
      if (err?.status === 424) ElMessage.warning('未检测到本机 Word/WPS，无法生成真版式预览');
      else ElMessage.error('真版式预览失败：' + (err?.error || '未知错误'));
      return;
    }
    const b64 = r.data.base64;
    if (!b64) { ElMessage.error('转换结果为空'); return; }
    const { renderPdfToImages } = await import('../utils/pdf-render');
    const res = await renderPdfToImages(b64, { maxPages: 40, scale: 1.7 });
    docxPdfImages.value = res.images;
    docxPdfTotal.value = res.total;
    docxPdfNote.value = res.rendered < res.total ? `仅渲染前 ${res.rendered} / ${res.total} 页` : '';
    docxPdfActive.value = true;
  } catch (e: any) {
    ElMessage.error('真版式预览失败：' + (e?.message || e));
  } finally {
    docxPdfBusy.value = false;
  }
}
function exitDocxPdf() {
  docxPdfActive.value = false;
}
/** 另存为同目录 companion .ydoc（不覆盖原 .docx）。web/无写盘能力时退回下载。*/
async function saveDocxYdoc() {
  if (!docxEdit.value) return;
  saving.value = true;
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const text = toYdoc(docxEdit.value);
    const target = props.file.path.replace(/\.docx$/i, '') + '.ydoc';
    await getPlatformAdapter().fs.writeFile(target, text);
    ElMessage.success('已存为可编辑文档：' + target.split(/[\\/]/).pop());
  } catch (e: any) {
    // 退回：浏览器下载一份 .ydoc
    try {
      const blob = new Blob([toYdoc(docxEdit.value)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (props.file.name || 'document').replace(/\.docx$/i, '') + '.ydoc';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      ElMessage.success('当前环境不支持直接写盘，已下载 .ydoc');
    } catch (e2: any) {
      ElMessage.error('保存失败：' + (e?.message || e));
    }
  } finally {
    saving.value = false;
  }
}

defineExpose({ exportYdocWord });

// ===== 编辑模式（仅限未截断的文本类文件）=====
const editing = ref(false);
const editContent = ref('');
const saving = ref(false);
const canEdit = computed(() => kind.value === 'text' && !isMd.value && !truncated.value);
/** Markdown 三态：阅读 / 编辑（整屏源码）/ 分屏（左源码右实时预览） */
type MdViewMode = 'read' | 'edit' | 'split';
const mdMode = ref<MdViewMode>('read');
const isMdText = computed(() => kind.value === 'text' && isMd.value && !truncated.value);
/** HTML：默认渲染成页面（沙箱 iframe），可切源码；超长截断的文件只给源码 */
const isHtmlText = computed(() => (
  kind.value === 'text' && (ext.value === 'html' || ext.value === 'htm') && !truncated.value
));
const htmlMode = ref<'preview' | 'source'>('preview');

/**
 * HTML 预览源：先 HEAD 探一下服务端能否直出该路径，能就用 URL 加载（产物脚本才有自己的
 * CSP 可跑），否则留空退回 srcdoc（工作区外的本地文件 / Web 端虚拟路径）。
 * 见 htmlSrc 声明处的根因说明。
 */
watch(
  [() => props.file?.path, isHtmlText, () => htmlMode.value],
  async () => {
    htmlSrc.value = '';
    if (!isHtmlText.value || htmlMode.value !== 'preview') return;
    const p = String(props.file?.path || '').trim();
    if (!p) return;
    if (!(/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\'))) return;
    const url = `${API_BASE}/workspace/file-stream?path=${encodeURIComponent(p)}${mediaAuthQuery()}`;
    try {
      const r = await fetch(url, { method: 'HEAD' });
      if (r.ok) htmlSrc.value = url;
    } catch { /* 退回 srcdoc */ }
  },
  { immediate: true },
);
/** 分屏态实时渲染：源码即改即渲染（含任务清单/callout/公式/mermaid 占位） */
const splitDoc = computed(() => (isMdText.value && mdMode.value === 'split')
  ? renderMarkdownDoc(md, editContent.value || '')
  : { html: '', toc: [] as TocItem[] });
const renderedEditMd = computed(() => splitDoc.value.html);
/** 阅读态文档：渲染 + 收集大纲（同一趟，无额外开销） */
const readDoc = computed(() => (kind.value === 'text' && isMd.value)
  ? renderMarkdownDoc(md, content.value)
  : { html: '', toc: [] as TocItem[] });
/** 当前可见文档的大纲：分屏看编辑内容，阅读看已存内容 */
const mdToc = computed<TocItem[]>(() => (mdMode.value === 'split' ? splitDoc.value.toc : readDoc.value.toc));

async function switchMdMode(m: MdViewMode) {
  if (m === mdMode.value) return;
  if (mdMode.value !== 'read' && editContent.value !== content.value) {
    try {
      await ElMessageBox.confirm('有未保存的修改，确定放弃？', '提示', { type: 'warning' });
    } catch { /* 留在当前模式 */ return; }
    editContent.value = content.value;
  }
  if (m !== 'read') editContent.value = content.value;
  mdMode.value = m;
}

function startEdit() {
  // .ydoc 走结构化编辑器（原地改标题/正文/表格/图表字段），不是源码编辑
  if (isYdoc.value && ydocDoc.value) {
    ydocEdit.value = JSON.parse(JSON.stringify(ydocDoc.value));
    editing.value = true;
    return;
  }
  editContent.value = content.value;
  editing.value = true;
}

async function cancelEdit() {
  if (ydocEdit.value) {
    const dirty = toYdoc(ydocEdit.value) !== content.value;
    if (dirty) {
      try {
        await ElMessageBox.confirm('有未保存的修改，确定放弃？', '提示', { type: 'warning' });
      } catch { /* 取消放弃 */ return; }
    }
    ydocEdit.value = null;
    editing.value = false;
    return;
  }
  if (editContent.value !== content.value) {
    try {
      await ElMessageBox.confirm('有未保存的修改，确定放弃？', '提示', { type: 'warning' });
    } catch { /* 取消放弃 */ }
  }
  editContent.value = content.value;
  editing.value = false;
  if (isMdText.value) mdMode.value = 'read';
}

async function saveEdit() {
  saving.value = true;
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const text = ydocEdit.value ? toYdoc(ydocEdit.value) : editContent.value;
    await getPlatformAdapter().fs.writeFile(props.file.path, text);
    recordSnapshot();
    content.value = text;
    byteSize.value = new Blob([text]).size;
    if (ydocEdit.value) ydocEdit.value = null;
    editing.value = false;
    ElMessage.success('已保存');
  } catch (e: any) {
    ElMessage.error('保存失败: ' + (e?.message || e));
  } finally {
    saving.value = false;
  }
}

/** 编辑器内 Ctrl/Cmd+S 保存 */
function onEditorKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (!saving.value) saveEdit();
  }
}

// ===== 保存历史：可前（重做）后（撤回）切换，最多 30 步 =====
const MAX_SNAPSHOTS = 30;
const rootRef = ref<HTMLElement | null>(null);
/** 快照时间线：[0] 为本次加载基线，其后每次保存追加一个状态 */
const snapshots = ref<string[]>([]);
const snapIdx = ref(0);
const canUndo = computed(() => snapIdx.value > 0);
const canRedo = computed(() => snapIdx.value >= 0 && snapIdx.value < snapshots.value.length - 1);
const undoTitle = computed(() => canUndo.value ? `撤回到第 ${snapIdx.value} 步（已保存 ${snapshots.value.length - 1} 次）` : '没有更早的版本');
const redoTitle = computed(() => canRedo.value ? `重做到第 ${snapIdx.value + 2} 步` : '没有可重做的版本');

/** 保存成功后记录快照；处于回退态时丢弃其后可重做分支 */
function recordSnapshot() {
  if (snapIdx.value < snapshots.value.length - 1) {
    snapshots.value = snapshots.value.slice(0, snapIdx.value + 1);
  }
  snapshots.value.push(editContent.value);
  if (snapshots.value.length > MAX_SNAPSHOTS) snapshots.value.shift();
  snapIdx.value = snapshots.value.length - 1;
}

/** 沿时间线前后移动：写回目标版本到磁盘并同步编辑器 */
async function restoreSnapshot(dir: -1 | 1) {
  const next = snapIdx.value + dir;
  if (next < 0 || next >= snapshots.value.length || saving.value) return;
  saving.value = true;
  try {
    const target = snapshots.value[next];
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    await getPlatformAdapter().fs.writeFile(props.file.path, target);
    snapIdx.value = next;
    content.value = target;
    editContent.value = target;
    byteSize.value = new Blob([target]).size;
    ElMessage.success(dir < 0 ? '已撤回上一版本' : '已重做');
  } catch (e: any) {
    ElMessage.error((dir < 0 ? '撤回失败: ' : '重做失败: ') + (e?.message || e));
  } finally {
    saving.value = false;
  }
}
const undoSave = () => restoreSnapshot(-1);
const redoSave = () => restoreSnapshot(1);

/** 全局 Ctrl/Cmd+S：编辑态下即使焦点不在文本框也能保存（仅当前激活 tab 生效） */
function onGlobalKeydown(e: KeyboardEvent) {
  if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) return;
  const inEdit = editing.value || (isMdText.value && mdMode.value !== 'read');
  if (!inEdit || saving.value) return;
  const el = rootRef.value;
  if (!el || el.offsetParent === null) return; // 本实例非激活 tab（v-show 隐藏）
  e.preventDefault();
  e.stopPropagation();
  saveEdit();
}
onMounted(() => { document.addEventListener('keydown', onGlobalKeydown, true); void ooLoadState(); });
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobalKeydown, true);
  // 卸载时回收音视频 Blob URL（tab 关闭 / 组件销毁后不该继续占着整段媒体字节）
  revokeVideoSrc();
  revokeAudioSrc();
  ooDestroy();
});

const kindBadge = computed(() => {
  switch (kind.value) {
    case 'image': return '图片';
    case 'video': return '视频';
    case 'audio': return '音频';
    case 'pdf': return 'PDF';
    case 'excel': return 'Excel';
    case 'csv': return 'CSV';
    case 'word': return 'Word';
    case 'binary': return '二进制';
    default: return isMd.value ? 'Markdown' : (ext.value.toUpperCase() || '文本');
  }
});

const humanSize = computed(() => {
  const bytes = byteSize.value || new Blob([content.value]).size;
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
});

/**
 * 用媒体端点回传的 Content-Length 补正确切大小。
 *
 * 为什么需要：remote/多用户模式下文件在服务端，渲染层 `fs.stat` 读不到 → 大小恒显示
 * 「0 B」，且降级判定把「未知」误当「超限」。HEAD 一次即可拿到真实字节数。
 */
async function fillSizeFromHead(url: string) {
  if (byteSize.value > 0) return;
  try {
    const r = await fetch(url, { method: 'HEAD' });
    const len = Number(r.headers.get('content-length') || 0);
    if (len > 0) byteSize.value = len;
  } catch { /* 拿不到就保持未知，不影响播放 */ }
}

const renderedMd = computed(() => readDoc.value.html);

// mermaid 围栏渲染成占位后，内容落 DOM 再异步升级为 SVG（幂等，失败保留代码兜底）
watch([renderedMd, renderedEditMd, tocOpen], async () => {
  await nextTick();
  void enhanceRendered(rootRef.value);
  void resolveLocalImages();
});

/** 文件扩展名 → highlight.js 语言名（扩展名与语言名不同名的常见格式都要映射） */
const CODE_LANG_ALIAS: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  py: 'python', pyw: 'python',
  yml: 'yaml',
  html: 'xml', htm: 'xml', vue: 'xml', svg: 'xml', xsd: 'xml', xsl: 'xml',
  jsonc: 'json', json5: 'json',
  sh: 'bash', zsh: 'bash', fish: 'bash',
  ps1: 'powershell', psm1: 'powershell',
  kt: 'kotlin', kts: 'kotlin',
  rs: 'rust', cs: 'csharp', rb: 'ruby', pl: 'perl',
  h: 'c', hpp: 'cpp', cc: 'cpp', cxx: 'cpp', hxx: 'cpp',
  conf: 'ini', cfg: 'ini', properties: 'ini', toml: 'ini',
  dockerfile: 'dockerfile', env: 'bash',
};

/** 展示用文本：JSON 自动格式化（编辑态仍用原文，保存不会把用户的格式改掉） */
const displayCode = computed(() => {
  if (kind.value !== 'text' || isMd.value) return content.value;
  const e = ext.value;
  if (e === 'json' || e === 'jsonc' || e === 'json5') {
    try { return JSON.stringify(JSON.parse(content.value), null, 2); } catch { return content.value; }
  }
  return content.value;
});

const codeLang = computed(() => CODE_LANG_ALIAS[ext.value] || ext.value);

/** 代码视图：高亮（不认识的扩展名按纯文本转义） */
const renderedCode = computed(() => {
  if (kind.value !== 'text' || isMd.value) return '';
  const lang = codeLang.value;
  if (lang && hljs.getLanguage(lang)) {
    return hljs.highlight(displayCode.value, { language: lang }).value;
  }
  return md.utils.escapeHtml(displayCode.value);
});

/** 行号列：纯文本节点（大文件几十万行也不会生成几十万个 DOM 节点） */
const lineNos = computed(() => {
  if (kind.value !== 'text' || isMd.value) return '';
  const n = displayCode.value.split('\n').length;
  const parts: string[] = [];
  for (let i = 1; i <= n; i++) parts.push(String(i));
  return parts.join('\n');
});

// ===== Excel 工作表（带样式）=====
// 预先把合并单元格展开：被覆盖的格子从渲染数组剔除，左上角格子带 rowspan/colspan
interface RenderCell {
  v: string;
  /** 原始列号（0 基；合并单元格渲染压缩后仍指向真实列） */
  ci: number;
  s: import('../utils/excel-styled').CellStyle;
  span: { rs: number; cs: number };
}
interface RenderSheet {
  name: string;
  truncated: boolean;
  colWidths: number[];
  rows: RenderCell[][];
}
const excelRender = computed<RenderSheet[]>(() => {
  return excelSheets.value.map((sheet) => {
    const covered = new Set<string>();
    const spanMap = new Map<string, { rs: number; cs: number }>();
    for (const m of sheet.merges) {
      for (let r = m.r; r < m.r + m.rs; r++) {
        for (let c = m.c; c < m.c + m.cs; c++) {
          if (r === m.r && c === m.c) spanMap.set(`${r},${c}`, { rs: m.rs, cs: m.cs });
          else covered.add(`${r},${c}`);
        }
      }
    }
    const rows: RenderCell[][] = sheet.cells.map((row, r) => {
      const out: RenderCell[] = [];
      row.forEach((cell, c) => {
        if (covered.has(`${r},${c}`)) return;
        out.push({ v: cell.v, ci: c, s: cell.s, span: spanMap.get(`${r},${c}`) || { rs: 1, cs: 1 } });
      });
      return out;
    });
    return { name: sheet.name, truncated: sheet.truncated, colWidths: sheet.colWidths, rows };
  });
});
const activeSheetObj = computed<RenderSheet | undefined>(() => excelRender.value[activeSheet.value]);

function cellStyle(s: RenderCell['s']): Record<string, string> {
  const st: Record<string, string> = {};
  if (s.bold) st.fontWeight = '700';
  if (s.italic) st.fontStyle = 'italic';
  if (s.underline) st.textDecoration = 'underline';
  if (s.strike) st.textDecoration = (st.textDecoration ? st.textDecoration + ' ' : '') + 'line-through';
  if (s.align) st.textAlign = s.align;
  if (s.valign) st.verticalAlign = s.valign;
  if (s.color) st.color = s.color;
  if (s.bg) st.backgroundColor = s.bg;
  if (s.fontSize) st.fontSize = s.fontSize + 'px';
  st.whiteSpace = s.wrap ? 'normal' : 'nowrap';
  st.wordBreak = 'break-word';
  return st;
}

// ===== CSV 表格化 =====
const CSV_MAX_ROWS = 1000;
const csvRows = computed<string[][]>(() => {
  if (kind.value !== 'csv') return [];
  return parseCsv(content.value);
});
const csvBodyRows = computed(() => csvRows.value.slice(1, 1 + CSV_MAX_ROWS));
const csvTruncated = computed(() => csvRows.value.length - 1 > CSV_MAX_ROWS);

// ===== CSV 可编辑表格（Notepad++ 不够，按表格来：单元格直接改、加行加列、回写 CSV） =====
const csvEditing = ref(false);
const csvEditRows = ref<string[][]>([]);
const csvCanEdit = computed(() => kind.value === 'csv' && !truncated.value && !csvTruncated.value);

function startCsvEdit() {
  const cols = Math.max(1, ...csvRows.value.map((r) => r.length));
  const rows = csvRows.value.map((r) => {
    const cells = [...r];
    while (cells.length < cols) cells.push('');
    return cells;
  });
  csvEditRows.value = rows.length ? rows : [['', '']];
  csvEditing.value = true;
}
function cancelCsvEdit() {
  csvEditing.value = false;
  csvEditRows.value = [];
}
function csvAddRow() {
  const cols = csvEditRows.value[0]?.length || 1;
  csvEditRows.value = [...csvEditRows.value, Array(cols).fill('')];
}
function csvAddCol() {
  csvEditRows.value = csvEditRows.value.map((r) => [...r, '']);
}
function csvToText(rows: string[][]): string {
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}
async function saveCsvEdit() {
  saving.value = true;
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const text = csvToText(csvEditRows.value);
    await getPlatformAdapter().fs.writeFile(props.file.path, text);
    recordSnapshot();
    content.value = text;
    byteSize.value = new Blob([text]).size;
    csvEditing.value = false;
    ElMessage.success('已保存');
  } catch (e: any) {
    ElMessage.error('保存失败: ' + (e?.message || e));
  } finally {
    saving.value = false;
  }
}

/** 基础 CSV 解析：支持引号包裹、引号转义（""）、逗号/换行分隔 */
function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c === '\r') { /* skip CRLF 的 \r */ }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const IMG_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp'];
const VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'];
/**
 * 音频扩展名（配音 / 音频产物）。★ 此前这里没有音频分支 ——
 * 配音产物（TTS 的 wav/mp3）会落到最底部的「二进制」分支，
 * 预览面板只给「用本机应用打开 / 另存为」，用户在应用内既看不到波形也听不到声音。
 */
const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma'];
/** 视频内嵌播放的体积上限：超过则降级为「本机应用打开 / 另存为」，避免整段字节读进内存 */
const VIDEO_INLINE_MAX = 80 * 1024 * 1024;
/**
 * 音频内嵌播放的体积上限。音频码率远低于视频（配音产物通常几十 KB ~ 几 MB），
 * 但整段字节 + base64 转换仍在渲染进程里做，故同样设上限兜底。
 */
const AUDIO_INLINE_MAX = 50 * 1024 * 1024;
const EXCEL_EXTS = ['xlsx', 'xls'];
const PDF_EXTS = ['pdf'];
const WORD_EXTS = ['docx', 'doc'];
/** docx 内嵌渲染的体积上限（与视频同一量级考虑：整段字节 + base64 + DOM 都在渲染进程） */
const DOCX_INLINE_MAX = 50 * 1024 * 1024;

/**
 * docx HTML 的轻量净化：mammoth 的输出本身是结构化标签（文本已被转义），
 * 但文档里可携带的字段（如超链接 href）不可全信 —— 剥掉脚本类标签与内联事件，
 * 保证 v-html 渲染不吃进可执行内容。
 */
function sanitizeDocxHtml(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  for (const el of Array.from(div.querySelectorAll('script,iframe,object,embed,link,style,form'))) el.remove();
  for (const el of Array.from(div.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      if (n.startsWith('on') || (n === 'href' && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return div.innerHTML;
}
const TEXT_EXTS = new Set([
  'md', 'mdx', 'markdown', 'txt', 'log', 'json', 'jsonc', 'json5', 'ndjson', 'jsonl',
  'py', 'pyw', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'jsx', 'tsx', 'vue', 'svelte', 'astro',
  'html', 'htm', 'css', 'scss', 'less', 'xml', 'svg', 'yaml', 'yml', 'ini', 'cfg', 'conf', 'env',
  'sh', 'bash', 'zsh', 'bat', 'ps1', 'sql', 'java', 'kt', 'kts', 'go', 'rs', 'c', 'h', 'cc', 'cpp',
  'hpp', 'hxx', 'cxx', 'cs', 'php', 'rb', 'swift', 'dart', 'scala', 'lua', 'pl', 'pm', 'r', 'jl',
  'ex', 'exs', 'clj', 'proto', 'graphql', 'gql', 'toml', 'properties', 'gradle', 'groovy',
  'dockerfile', 'makefile', 'mk', 'cmake', 'nix', 'tf', 'hcl', 'tex', 'diff', 'patch', 'map',
  'asm', 's', 'glsl', 'vert', 'frag', 'hlsl', 'wgsl', 'tsv', 'csv',
  'gitignore', 'gitattributes', 'editorconfig', 'npmrc', 'nvmrc', 'babelrc', 'prettierrc', 'eslintrc', 'lock',
  // 言智中间格式（纯文本 JSON：文档 / 看板）
  'ydoc', 'ydash',
]);

/** 图片扩展名 → data URL 的 MIME 类型 */
function imgMime(ext: string): string {
  switch (ext) {
    case 'jpg': return 'image/jpeg';
    case 'jpeg': return 'image/jpeg';
    case 'ico': return 'image/x-icon';
    case 'svg': return 'image/svg+xml';
    case 'webp': return 'image/webp';
    default: return 'image/' + ext;
  }
}

/** 视频扩展名 → Blob 的 MIME 类型 */
function videoMime(ext: string): string {
  switch (ext) {
    case 'mov': return 'video/quicktime';
    case 'mkv': return 'video/x-matroska';
    case 'ogv': return 'video/ogg';
    case 'm4v': return 'video/x-m4v';
    default: return 'video/' + ext;
  }
}

/**
 * 释放视频资源 —— ★★ 必须区分「blob:」与「http:」（2026-09-29 修「离开预览没清缓存」）。
 *
 * 视频现在**优先走 HTTP 流式**（Range 分段，见 resolveMediaUrl），此时：
 *   ① `URL.revokeObjectURL(httpUrl)` 是**无效操作**（那个 API 只回收 blob:）；
 *   ② 真正的"缓存"是 **`<video>` 元素自己缓冲的媒体分片** —— 只要元素还在加载，
 *      浏览器就会继续持有已下载的分片（大视频可达几十上百 MB）。
 *   ③ 因此必须**显式 `pause()` + 清 `src` + `load()`** 来中断下载并丢弃缓冲。
 *      `load()` 在清空 src 后调用会触发资源释放（这是 HTML 规范里重置媒体元素的标准做法）。
 *
 * 卸载/切换时调用：清得掉缓冲，才叫"关掉视频清掉缓存"。
 */
function revokeVideoSrc() {
  // ① 先让元素停止加载并丢弃缓冲（对 blob 与 http 都适用）
  const el = videoEl.value as HTMLVideoElement | null;
  if (el) {
    try {
      el.pause();
      el.removeAttribute('src');
      el.load(); // 清空 src 后 load() = 重置媒体元素，释放已缓冲分片
    } catch { /* 元素已销毁等极端情况：忽略 */ }
  }
  // ② 只有 blob: 才需要 revoke（http(s): 跳过，否则是无意义的调用）
  if (videoSrc.value && videoSrc.value.startsWith('blob:')) {
    URL.revokeObjectURL(videoSrc.value);
  }
  videoSrc.value = '';
  videoNoAudio.value = false;
  videoError.value = '';
}

/**
 * 音频扩展名 → Blob 的 MIME 类型。
 * ★ 必须显式给 MIME：`new Blob([bin])` 不带 type 时是空字符串，部分 Chromium 版本
 *   会因 MIME 不含 `audio/` 而拒绝解码（表现为播放器一直转圈或直接 error）。
 */
function audioMime(ext: string): string {
  switch (ext) {
    case 'mp3': return 'audio/mpeg';
    case 'wav': return 'audio/wav';
    case 'm4a': return 'audio/mp4';
    case 'aac': return 'audio/aac';
    case 'flac': return 'audio/flac';
    case 'ogg': return 'audio/ogg';
    case 'opus': return 'audio/ogg';
    case 'wma': return 'audio/x-ms-wma';
    default: return 'audio/' + ext;
  }
}

/** 释放音频资源（与视频同理：区分 blob/http，并中断加载以丢弃缓冲） */
function revokeAudioSrc() {
  // AudioPlayer 内部自己持有 <audio>；这里先把 src 清掉让它卸载，
  // 再对该 URL 判类型回收（http(s): 不调 revokeObjectURL）。
  if (audioSrc.value && audioSrc.value.startsWith('blob:')) {
    URL.revokeObjectURL(audioSrc.value);
  }
  audioSrc.value = '';
}

/**
 * `<video>` 元数据就绪 —— 检查是否有音轨。
 *
 * ★ 用户诉求（2026-09-29）：「如果是没有音轨，那要提示一下啊」——
 *   有些成片（如静音素材拼接、抽帧生成的视频）确实没有音轨，
 *   播放时用户听不到声音会以为播放器坏了。如实提示比让人猜好。
 *
 * 判定手法：`videoWidth`/`videoHeight` 有值说明视频轨正常；
 *   音轨没有直接的 DOM 属性，用 `mozHasAudio`（Firefox）/ `webkitAudioDecodedByteCount`
 *   （Chromium）探测 —— Chromium 的 `webkitAudioDecodedByteCount` 在**有音轨**时
 *   会在解码若干帧后 > 0。因它需要"解码过"才有值，这里延后一点再读。
 * ★ 判不准时**不提示**（宁可漏报，也不要对着有音轨的视频误报"没有声音"）。
 */
function onVideoLoaded() {
  videoError.value = '';
  const el = videoEl.value as (HTMLVideoElement & {
    mozHasAudio?: boolean;
    webkitAudioDecodedByteCount?: number;
    audioTracks?: { length: number };
  }) | null;
  if (!el) return;
  // Firefox 直接给了 mozHasAudio，最可靠
  if (typeof el.mozHasAudio === 'boolean') {
    videoNoAudio.value = !el.mozHasAudio;
    return;
  }
  // Chromium：audioTracks 通常不可用（需开启实验特性），退到解码字节数探测
  if (el.audioTracks && typeof el.audioTracks.length === 'number') {
    videoNoAudio.value = el.audioTracks.length === 0;
    return;
  }
  // 延后 800ms 再看解码计数：立即读时音轨往往还没解到
  window.setTimeout(() => {
    const e2 = videoEl.value as (HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) | null;
    if (!e2) return;
    const n = e2.webkitAudioDecodedByteCount;
    // ★ 只有"确实解码过"且为 0 才判定无音轨；undefined 表示该浏览器不支持探测 → 不提示
    if (typeof n === 'number' && e2.currentTime > 0) {
      videoNoAudio.value = n === 0;
    }
  }, 800);
}

/** `<video>` 加载/解码失败 —— 如实报错（不再静默黑屏）。
 *
 * ★ 2026-10-04 修「安装版 MP4 预览看不了，右键播放却正常」：
 *   预览走 HTTP 流式（workspace/file-stream），该端点不在授权豁免清单、且受 path-guard
 *   允许根约束 —— 文件在空间/工作目录之外（或 query 里没带授权码）时返回 403，
 *   `<video>` 只会报笼统的「格式不支持或损坏」，刷新无效；而右键播放走字节直读
 *   （桌面端 fs 适配器不受允许根限制），所以正常。
 *   ⇒ 处置：先 fetch 探测真实状态码给出可读原因；随后对 ≤VIDEO_INLINE_MAX 的文件
 *     回退 Blob 直读（blob 无 Range，大文件会黑屏，故只对小文件降级）。
 */
async function onVideoError() {
  const src = videoSrc.value;
  if (src && /^https?:/i.test(src)) {
    // ① 探测 HTTP 状态：<video> 的 error.code 区分不出 403/404，必须自己问一次
    try {
      const resp = await fetch(src, { headers: { Range: 'bytes=0-1' } });
      if (resp.status === 403) {
        videoError.value = '服务端拒绝读取该文件（403）：文件可能在工作目录/空间范围之外，或授权未通过';
      } else if (resp.status === 404) {
        videoError.value = '文件不存在（404）：可能已被移动或删除';
      }
    } catch { /* 探测失败就走下面的通用错误映射 */ }
    // ② 降级：桌面端按路径直读字节转 Blob（≤80MB），绕开服务端允许根与授权链路
    try {
      const { getPlatformAdapter } = await import('@yan-zhi/core');
      const adapter = getPlatformAdapter();
      // ★ 大小取三道：已测得的字节数 → 本机 stat → 向媒体端点要 Content-Length。
      //   最后一道是 remote/多用户模式的必需项：客户端读不到服务端路径，stat 恒为空，
      //   旧实现于是把 3MB 的视频当成「大小未知 ⇒ 超过上限」，报出「0MB 读取失败」的
      //   误导性文案（2026-11-02 用户实报）。
      let size = byteSize.value || 0;
      if (!size) {
        try { size = (await adapter.fs.stat?.(props.file.path))?.size || 0; } catch { /* stat 可选 */ }
      }
      if (!size && /^https?:/i.test(src)) {
        try {
          const head = await fetch(src, { method: 'HEAD' });
          if (head.ok) size = Number(head.headers.get('content-length') || 0) || 0;
        } catch { /* 拿不到大小就按未知处理 */ }
      }
      byteSize.value = size;
      if (size > 0 && size <= VIDEO_INLINE_MAX) {
        const b64 = await readFileWithFallback(adapter);
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        videoSrc.value = URL.createObjectURL(new Blob([bin], { type: videoMime(ext.value) }));
        videoError.value = ''; // Blob 已接手播放；若 Blob 也失败会再次触发 onVideoError 走通用映射
        return;
      }
      // 超限：保留 ① 的状态码提示，说明为什么不能回退
      if (!videoError.value) {
        videoError.value = size > VIDEO_INLINE_MAX
          ? `视频 ${(size / 1024 / 1024).toFixed(0)}MB 流式读取失败且超过内嵌播放上限`
          : '视频流式读取失败：服务端没有返回文件字节（可能需要重新登录，或文件不在允许目录内）';
      }
      return;
    } catch { /* 直读失败（Web 端等），落到通用错误映射 */ }
  }
  const el = videoEl.value as HTMLVideoElement | null;
  const code = el?.error?.code;
  const map: Record<number, string> = {
    1: '视频加载被中断',
    2: '视频读取失败（文件可能已被移动或删除）',
    3: '视频解码失败（编码格式不被支持）',
    4: '视频格式不被支持或文件损坏',
  };
  videoError.value = code ? (map[code] || '视频播放失败') : '视频播放失败';
}

const TEXT_LIMIT = 2000000; // 2MB：超限截断并在元信息条提示

/**
 * 读取文件字节，路径失效时**自动向服务端要真实路径**后重试一次。
 *
 * ★★★ 为什么需要（2026-09-23 用户反馈「生成的图片能看到但是预览不行啊」）：
 *
 *   产物根是「读取时重算」的，历史文件用的是**落盘当时**的根。工作目录一变，
 *   会话里 `conversation_file.path` 记的路径就可能指向不存在的位置 ——
 *   实测一份库里出现 3 个根（仓库根 / apps/server / 相对路径），
 *   于是"生成时能看到、后来预览打不开"（见 issues/产物根目录漂移导致媒体404-20260919.md）。
 *
 *   缩略图卡片有 onThumbError 兜底（走 /api/generated），但**预览面板此前是裸读**，
 *   路径错了就只报一句「读取文件失败」，用户无从下手。
 *
 *   ⇒ 这里统一走"先按登记路径读；读不到就问服务端要权威路径；再读不到才报错并说明原因"。
 *     服务端侧已实现"信任登记路径 + 跨根探测"（artifact-dir 的方案 A/B）。
 */
async function readFileWithFallback(
  adapter: { fs: { readFileBase64: (p: string) => Promise<string> } },
): Promise<string> {
  const first = props.file.path;
  try {
    return await adapter.fs.readFileBase64(first);
  } catch (err) {
    // 目录级资源文件：优先走服务端直读（桌面/Web 一致；Web 端 fs 根本读不到服务端路径）
    const viaApi = await readViaResourceApi();
    if (viaApi !== null) return viaApi;
    // 只在"文件不存在"这类可恢复错误上兜底；其它错误（权限等）直接抛，避免掩盖问题
    const relocated = await resolveServerSidePath();
    if (!relocated || relocated === first) throw err;
    return await adapter.fs.readFileBase64(relocated);
  }
}

/**
 * 文本读取（含编码识别）——与 readFileWithFallback 同一读取原语，只是多走一步解码。
 *
 * ★ 编码（2026-09-27 用户反馈「txt 打开乱码？？」）：
 *   旧实现走 adapter.fs.readFile（写死 UTF-8）→ GBK/ANSI 中文 txt 满屏 U+FFFD。
 *   现在统一「取原始字节 → shared.decodeTextBytes 自动识别」：
 *   BOM(UTF-8/UTF-16) → 严格 UTF-8 能过即 UTF-8 → 兜底 GB18030（GBK/GB2312 超集）。
 *   与图片/PDF 分支用同一个 readFileWithFallback，产物根漂移的兜底也一并继承。
 *
 * 返回识别到的编码，供元信息条如实展示（用户改完保存会把文件写成 UTF-8，
 * 不告知的话用户会觉得「明明只改了字，怎么编码变了」）。
 */
async function readTextDecoded(
  adapter: { fs: { readFileBase64: (p: string) => Promise<string> } },
): Promise<string> {
  const b64 = await readFileWithFallback(adapter);
  const decoded = decodeTextBytes(base64ToBytes(b64));
  detectedEncoding.value = decoded.encoding;
  return decoded.text;
}

async function onImageLoadError() {
  if (!imageSrc.value || imageSrc.value.startsWith('data:')) {
    error.value = '图片加载失败：文件可能已移动、过期或无法读取';
    return;
  }
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const adapter = getPlatformAdapter();
    const b64 = await readFileWithFallback(adapter);
    imageSrc.value = `data:${imgMime(ext.value)};base64,${b64}`;
    error.value = '';
  } catch (e: any) {
    error.value = '图片加载失败：' + String(e?.message || e);
  }
}

/**
 * 解析「可流式播放」的 HTTP URL（视频 / 音频专用，**优先于读字节**）。
 *
 * ★★★ 为什么视频/音频必须走 HTTP 而不是 Blob（2026-09-29 修「MP4 打开黑屏」）：
 *   Chromium 对 `blob:` URL 的媒体**不实现 Range 请求** —— 播放器无法按需拉取分片、
 *   无法定位关键帧，只能整段缓冲。大码率高分辨率视频（1080×1920、几 Mbps）
 *   缓冲/解码跟不上就**黑屏**（文件本身完好：ffprobe 显示 h264/High/yuv420p，
 *   任何本地播放器都能播；实测同一文件换 HTTP URL 立刻正常）。
 *   → 走服务端 `/conversations/:id/file-stream`（`res.sendFile` 原生支持 Range，
 *     返回 206 + Content-Range），`<video>` 即可边下边播、任意 seek。
 *
 * ★ 两条候选通道（按优先级）：
 *   ① 会话产物（绝大多数情况）：`/conversations/:convId/file-stream?name=`
 *      —— 与 `file-path` 同一套跨根定位逻辑，服务端直出字节。
 *   ② 空间资源（`00-source` 那类目录）：`/spaces/:sid/resources/:dir/raw?name=`
 *      —— 资源文件不在会话目录下，走空间通道。
 * 都拿不到时返回 null，调用方退回 Blob（并保留超限降级），不静默黑屏。
 *
 * ★ 认证：媒体元素带不了 Authorization / x-license / X-YZ-View-As 任何请求头 ——
 *   授权码、JWT、管理员视角都必须走 query（统一由 mediaAuthQuery 拼，见 api/client.ts）。
 *   multi 模式下漏了 token 的表现就是「0MB 流式读取失败」（2026-11-02 实锤）。
 */
async function resolveMediaUrl(): Promise<string | null> {
  try {
    const { API_BASE, mediaAuthQuery: authQs } = await import('../api/client');
    // ① 会话产物通道
    if (props.file.conversationId && props.file.name) {
      return `${API_BASE}/conversations/${encodeURIComponent(props.file.conversationId)}/file-stream?name=${encodeURIComponent(props.file.name)}${authQs()}`;
    }
    // ② ★ 本地/工作区通用通道（2026-10-02 修「本地视频预览黑屏」）：
    //    只要有**绝对本机路径**就走它 —— 覆盖工作区文件树任意嵌套目录、未登记的本地媒体等
    //    ①③ 两条通道覆盖不到的场景。服务端按 path-guard 允许根校验（工作目录/空间/产物根），
    //    越界 403，命中则 sendFile（原生 Range）→ 不再退回 Blob（blob 媒体无 Range → 黑屏）。
    //    ★ 只认绝对路径：Web 端 File System Access 句柄可能是虚拟相对路径，那种留给 ③/兜底。
    const localPath = String(props.file.path || '').trim();
    const androidPrivatePath = /^data\/(?:data|user)\//.test(localPath);
    if (localPath && (/^[A-Za-z]:[\\/]/.test(localPath) || localPath.startsWith('/') || localPath.startsWith('\\') || androidPrivatePath)) {
      return `${API_BASE}/workspace/file-stream?path=${encodeURIComponent(localPath)}${authQs()}`;
    }
    // ③ 空间资源通道（资源文件没有 conversationId）
    const { spaceId, resourceDir, name } = props.file;
    if (spaceId && resourceDir && name) {
      return `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/resources/${encodeURIComponent(resourceDir)}/raw?name=${encodeURIComponent(name)}${authQs()}`;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 目录级资源文件的直读兜底：向服务端要原始字节（base64）。
 *
 * ★ 为什么必须有（2026-09-27 修的真实缺陷）：
 *   「项目资源」段（00-source 等）列出的文件在**服务端空间目录**下，且没登记
 *   conversation_file。桌面端 fs 适配器能直读本地盘，**Web 端不能** ——
 *   它走 File System Access API，只认用户授权过的根句柄，拿到服务端绝对路径
 *   必然解析失败；而下面 resolveServerSidePath 的兜底又依赖 conversationId。
 *   结果：Web 端点开资源文件一律"找不到文件"。
 *   这里按「空间 + 资源目录 + 文件名」向服务端直读，两端一致可用。
 *   返回 null 表示不适用/服务端也没有（调用方继续走原有兜底或如实报错）。
 */
async function readViaResourceApi(): Promise<string | null> {
  const { spaceId, resourceDir, name } = props.file;
  if (!spaceId || !resourceDir || !name) return null;
  try {
    const { API_BASE, buildRequestHeaders } = await import('../api/client');
    const url = `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/resources/${encodeURIComponent(resourceDir)}/raw?name=${encodeURIComponent(name)}`;
    // 用 fetch 取字节再转 base64（与 fs 适配器的 readFileBase64 同形状，可直接喂给各分支解析）
    const resp = await fetch(url, { headers: buildRequestHeaders() });
    if (!resp.ok) return null;
    const buf = await resp.arrayBuffer();
    if (!buf.byteLength) return '';
    const bytes = new Uint8Array(buf);
    let bin = '';
    // 分块避免超长字符串拼接爆栈（大文件）
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  } catch {
    return null;
  }
}

/**
 * 向服务端询问该文件在**当前**产物根下的真实位置（走 artifact-dir 的跨根/登记路径解析）。
 * 返回 null 表示服务端也定位不到（此时如实报错，不静默）。
 */
async function resolveServerSidePath(): Promise<string | null> {
  const convId = (props.file as { conversationId?: string }).conversationId;
  const name = props.file.name;
  if (!convId || !name) return null;
  try {
    const { api } = await import('../api/client');
    const r = await api.get<{ path?: string }>(`/conversations/${convId}/file-path?name=${encodeURIComponent(name)}`);
    if ('data' in r && r.data?.path) return r.data.path;
    return null;
  } catch {
    return null;
  }
}

async function loadFile() {
  loading.value = true;
  error.value = '';
  content.value = '';
  truncated.value = false;
  editing.value = false;
  editContent.value = '';
  mdMode.value = 'read';
  imageSrc.value = '';
  // 换文件时回收上一份音视频 Blob URL：不回收则每次切换都把整段媒体字节留在内存里
  revokeVideoSrc();
  revokeAudioSrc();
  pdfPages.value = [];
  pdfImages.value = [];
  pdfTotal.value = 0;
  pdfNote.value = '';
  excelSheets.value = [];
  activeSheet.value = 0;
  docxHtml.value = '';
  docxHi.value = false;
  if (docxMount.value) docxMount.value.innerHTML = '';
  docxBytes.value = null;
  docxEdit.value = null;
  docxPdfActive.value = false;
  docxPdfImages.value = [];
  docxPdfTotal.value = 0;
  docxPdfNote.value = '';
  ooDestroy();
  byteSize.value = 0;
  unsupportedNote.value = '';
  fileMtime.value = '';
  detectedEncoding.value = '';
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const adapter = getPlatformAdapter();
    // 先取文件元信息：binary 等不读内容的分支也能显示真实大小/修改时间
    try {
      const st = await adapter.fs.stat?.(props.file.path);
      if (st) {
        byteSize.value = st.size;
        if (st.mtimeMs) fileMtime.value = new Date(st.mtimeMs).toLocaleString();
      }
    } catch { /* stat 可选，失败不影响预览 */ }
    const e = ext.value;

    if (IMG_EXTS.includes(e)) {
      // 二进制图片：以 base64 读取原始字节，构造 data URL 才能正确渲染
      // ★ 走 readFileWithFallback：登记路径失效时自动向服务端要真实路径（产物根漂移兜底）
      // Web / 移动端走服务端 HTTP 文件流：浏览器 WebFs 读不到服务器的 /opt 等绝对路径，
      // Capacitor 的 file:// 读取也受 ROM / 插件影响；加载失败再由 onImageLoadError 回退原生字节读取。
      const httpUrl = adapter.platform !== 'desktop' ? await resolveMediaUrl() : null;
      if (httpUrl) {
        imageSrc.value = httpUrl;
        kind.value = 'image';
        return;
      }
      const b64 = await readFileWithFallback(adapter);
      imageSrc.value = `data:${imgMime(e)};base64,${b64}`;
      byteSize.value = Math.floor(b64.length * 3 / 4);
      kind.value = 'image';
      return;
    }

    if (VIDEO_EXTS.includes(e)) {
      // ★★★ 视频用 **HTTP URL** 播放，不读字节转 Blob（2026-09-29 修「MP4 打开黑屏」）。
      //
      // 根因：Chromium 对 `blob:` URL 的媒体**不实现 Range 请求** ——
      //   播放器无法按需拉取分片/定位关键帧，只能整段缓冲。大码率高分辨率视频
      //   （1080×1920、几 Mbps）缓冲/解码跟不上就直接**黑屏**（音频也可能无声），
      //   文件本身完全正常（ffprobe 显示 h264/High/yuv420p，任何播放器都能播）。
      //   实测：同一条命令产出的视频用 Blob 播黑屏，换 HTTP URL 立刻正常。
      //
      // 正解：走 `/spaces/:id/resources/:dir/raw` —— 后端用 `res.sendFile()`，
      //   而 Express 的 send 包**原生支持 Range**（返回 206 + Content-Range + Accept-Ranges），
      //   `<video>` 于是可以边下边播、任意 seek。
      //
      // ★ 认证：`<video src>` 无法带 Authorization 头，故后端该端点须接受
      //   query 令牌（见 resolveMediaUrl 的实现与后端 auth 的 query 兜底）。
      const httpUrl = await resolveMediaUrl();
      if (httpUrl) {
        revokeVideoSrc();
        videoSrc.value = httpUrl;
        kind.value = 'video';
        void fillSizeFromHead(httpUrl);
        return;
      }
      // 兜底：拿不到 HTTP URL（Web 端无 spaceId 等）时才退回 Blob，
      // 并如实告知可能出现的问题（不静默黑屏）。
      const size = byteSize.value || (await adapter.fs.stat?.(props.file.path))?.size || 0;
      if (size > VIDEO_INLINE_MAX) {
        kind.value = 'binary';
        unsupportedNote.value = `视频 ${(size / 1024 / 1024).toFixed(0)}MB 超过 ${VIDEO_INLINE_MAX / 1024 / 1024}MB，未内嵌播放，可用本机应用打开或另存为`;
        return;
      }
      const b64 = await readFileWithFallback(adapter);
      byteSize.value = Math.floor(b64.length * 3 / 4);
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      revokeVideoSrc();
      videoSrc.value = URL.createObjectURL(new Blob([bin], { type: videoMime(e) }));
      kind.value = 'video';
      return;
    }

    if (AUDIO_EXTS.includes(e)) {
      // ★ 音频同样优先 HTTP URL（同理由：blob: 不支持 Range，长音频拖进度会卡/失败）。
      const httpUrl = await resolveMediaUrl();
      if (httpUrl) {
        revokeAudioSrc();
        audioSrc.value = httpUrl;
        kind.value = 'audio';
        return;
      }
      const size = byteSize.value || (await adapter.fs.stat?.(props.file.path))?.size || 0;
      if (size > AUDIO_INLINE_MAX) {
        kind.value = 'binary';
        unsupportedNote.value = `音频 ${(size / 1024 / 1024).toFixed(0)}MB 超过 ${AUDIO_INLINE_MAX / 1024 / 1024}MB，未内嵌播放，可用本机应用打开或另存为`;
        return;
      }
      const b64 = await readFileWithFallback(adapter);
      byteSize.value = Math.floor(b64.length * 3 / 4);
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      revokeAudioSrc();
      audioSrc.value = URL.createObjectURL(new Blob([bin], { type: audioMime(e) }));
      kind.value = 'audio';
      return;
    }

    if (PDF_EXTS.includes(e)) {
      // PDF：客户端 pdf.js 把每页渲染成图片（真·高保真，含版式/图片），纯前端、无需 Python。
      // pdf.js 不可用（极老环境）时降级为 unpdf 纯文本提取。
      let b64 = '';
      try {
        b64 = await readFileWithFallback(adapter);
      } catch {
        kind.value = 'binary';
        unsupportedNote.value = '暂不支持预览';
        return;
      }
      byteSize.value = Math.floor(b64.length * 3 / 4);
      try {
        const res = await renderPdfToImages(b64, { maxPages: 30, scale: 1.6 });
        pdfImages.value = res.images;
        pdfTotal.value = res.total;
        pdfNote.value = res.rendered < res.total ? `仅渲染前 ${res.rendered} / ${res.total} 页` : '';
        kind.value = 'pdf';
      } catch {
        const { totalPages, pages } = await extractPdfPages(b64);
        pdfTotal.value = totalPages;
        pdfPages.value = pages;
        kind.value = 'pdf';
      }
      return;
    }

    if (EXCEL_EXTS.includes(e)) {
      try {
        let b64 = await readFileWithFallback(adapter);
        byteSize.value = Math.floor(b64.length * 3 / 4);
        excelWidths.value = {};
        excelDirty.value = {};
        xlsPreviewOnly.value = e === 'xls';
        if (e === 'xls') {
          // 旧版 .xls：优先服务端 xlrd 带样式解析（字体/颜色/填充/合并/列宽）；
          // 不可用时降级 SheetJS 转 .xlsx（仅内容，样式丢弃）
          try {
            const { api } = await import('../api/client');
            const r = await api.post<{ sheets: ExcelStyledSheet[] }>('/preview/xls-styled', { b64 });
            if ('error' in r || !r.data?.sheets?.length) throw new Error('error' in r ? r.error : '空结果');
            excelSheets.value = r.data.sheets;
            excelSourceB64.value = '';
            kind.value = 'excel';
            return;
          } catch (err) {
            console.warn('[FilePreview] xls 样式通道不可用，降级为无样式预览:', err);
            b64 = await convertXlsToXlsx(b64);
          }
        }
        const book = await parseExcelStyled(b64);
        excelSheets.value = book.sheets;
        excelSourceB64.value = b64;
        kind.value = 'excel';
      } catch {
        kind.value = 'binary';
        unsupportedNote.value = e === 'xls' ? '旧版 .xls 解析失败，请用 Excel 另存为 .xlsx 后预览' : '暂不支持预览';
      }
      return;
    }

    if (WORD_EXTS.includes(e)) {
      // Word 文档：
      //  · .docx → mammoth 转 HTML 内嵌渲染（标题/表格/列表/内嵌图片走 data URI，无需外部资源）
      //  · .doc（BIFF 旧格式 mammoth 不认）→ 保持「本机应用打开」降级
      //  · 超过 50MB 不读进内存（整段字节 + base64 转换会拖垮渲染进程），降级打开
      if (e !== 'docx') {
        kind.value = 'binary';
        unsupportedNote.value = '旧版 .doc 不支持内嵌预览，建议用 Word 另存为 .docx 后预览';
        return;
      }
      const size = byteSize.value || (await adapter.fs.stat?.(props.file.path))?.size || 0;
      if (size > DOCX_INLINE_MAX) {
        kind.value = 'binary';
        unsupportedNote.value = `Word 文档 ${(size / 1024 / 1024).toFixed(0)}MB 超过 ${DOCX_INLINE_MAX / 1024 / 1024}MB，未内嵌预览，可用本机应用打开`;
        return;
      }
      const b64 = await readFileWithFallback(adapter); // 读取失败向上抛 → 外层给出路径失效的准确提示
      byteSize.value = Math.floor(b64.length * 3 / 4);
      docxBytes.value = base64ToBytes(b64); // 缓存原始字节：点「转为可编辑」时直接转 ydoc，不再二次读盘
      // ① 高保真：docx-preview 直接渲染分页文档（页边距/页眉页脚/脚注尾注/批注/缓存目录），最接近真实 Word/WPS
      docxHtml.value = '';
      docxHi.value = true;
      kind.value = 'word';
      await nextTick();
      let hiOk = false;
      try {
        const el = docxMount.value;
        if (!el) throw new Error('no mount');
        el.innerHTML = '';
        const mod = await import('docx-preview');
        await mod.renderAsync(base64ToBytes(b64), el, undefined, {
          inWrapper: true,
          breakPages: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderComments: true,
        });
        hiOk = el.childElementCount > 0;
      } catch {
        hiOk = false;
      }
      if (hiOk) return;
      // ② 兜底：docx-preview 失败（异常 / 空 / 加密）→ mammoth 语义 HTML（标题/表格/列表/内嵌图片）
      docxHi.value = false;
      if (docxMount.value) docxMount.value.innerHTML = '';
      try {
        const html = await extractDocxHtml(b64);
        if (!html) throw new Error('文档无可提取内容（可能是空文档或加密文档）');
        docxHtml.value = sanitizeDocxHtml(html);
        kind.value = 'word';
      } catch {
        kind.value = 'binary';
        unsupportedNote.value = 'Word 文档解析失败（可能是加密或损坏文件），请用本机应用打开';
      }
      return;
    }

    if (e === 'csv') {
      const raw = await readTextDecoded(adapter);
      content.value = raw.length >= TEXT_LIMIT ? raw.slice(0, TEXT_LIMIT) : raw;
      truncated.value = raw.length >= TEXT_LIMIT;
      kind.value = 'csv';
      return;
    }

    // 文本类：扩展名白名单内直接读；白名单外也尝试读，但检测到二进制特征则转暂不支持
    if (TEXT_EXTS.has(e) || !e) {
      const raw = await readTextDecoded(adapter);
      if (raw.length >= TEXT_LIMIT) {
        content.value = raw.slice(0, TEXT_LIMIT);
        truncated.value = true;
      } else {
        content.value = raw;
      }
      kind.value = 'text';
      return;
    }

    // ★ 白名单外的文件：二进制判定必须看**原始字节**（见 looksBinaryBytes 说明）——
    //   自动编码识别引入 GB18030 兜底后，"解出多少 U+FFFD" 已无法区分二进制。
    const b64 = await readFileWithFallback(adapter);
    const bytes = base64ToBytes(b64);
    if (looksBinaryBytes(bytes)) {
      kind.value = 'binary';
      unsupportedNote.value = e === 'doc' ? '旧版 .doc 不支持预览，建议另存为 .docx' : '暂不支持预览';
    } else {
      const decoded = decodeTextBytes(bytes);
      detectedEncoding.value = decoded.encoding;
      const raw = decoded.text;
      content.value = raw.length >= TEXT_LIMIT ? raw.slice(0, TEXT_LIMIT) : raw;
      truncated.value = raw.length >= TEXT_LIMIT;
      kind.value = 'text';
    }
  } catch (e: any) {
    // ★ 错误信息要能指导用户：路径失效是「产物根漂移」的典型表现（见 readFileWithFallback 注释），
    //   直接报 "读取文件失败: ENOENT" 用户无从下手，因此补一句可操作的说明。
    const msg = String(e?.message || e);
    const looksMissing = /ENOENT|not found|不存在|no such file/i.test(msg);
    error.value = looksMissing
      ? `找不到文件：${props.file.path}（产物目录可能已随工作目录变化，可尝试在文件管理里重新生成或另存为）`
      : '读取文件失败: ' + msg;
  } finally {
    loading.value = false;
    // 快照时间线以本次加载内容为基线，供撤回/重做
    snapshots.value = [content.value];
    snapIdx.value = 0;
  }
}

/** v-html 内容的事件委托：代码块复制按钮 */
function onContentClick(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const btn = t.closest('.fp-copy-btn') as HTMLElement | null;
  if (!btn) return;
  flashCopied(btn, btn.getAttribute('data-code') || '');
}

/** 复制全文：md 复制源码、其它文本复制原始内容。优先当前编辑缓冲，回落到只读 content。 */
function copyFullText() {
  const src = (isMdText.value && mdMode.value !== 'read' && editContent.value)
    ? editContent.value
    : (content.value ?? '');
  if (!src) { ElMessage.warning('内容为空，无可复制'); return; }
  copyText(src, { toast: '已复制全文' });
}

/** 复制当前选中的渲染文本（阅读态拖选后可用）；富文本优先，粘到 Word/飞书保留格式，无选区时提示。 */
async function copySelected() {
  const el = rootRef.value?.querySelector('.fp-md-doc') as HTMLElement | null;
  const ok = await copySelectionRich(el, { toast: '已复制选中内容' });
  if (!ok) ElMessage.info('请先选中要复制的文字');
}

/** 复制整篇为带格式富文本（阅读态）：从渲染元素取 HTML，剥离复制按钮/角标装饰。 */
async function copyRich() {
  const el = rootRef.value?.querySelector('.fp-md-doc') as HTMLElement | null;
  if (!el) { ElMessage.info('当前没有可复制的渲染内容'); return; }
  const ok = await copyElementRich(el, { toast: '已复制（带格式）' });
  if (!ok) ElMessage.warning('内容为空，无可复制');
}

/* ---------- 本地图片：预览解析 + 粘贴落盘（对标 Typora / Obsidian） ---------- */

const LOCAL_IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)(\?.*)?$/i;
function fileDir(p: string): string { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i >= 0 ? p.slice(0, i) : ''; }
function pathSep(p: string): string { return p.includes('\\') ? '\\' : '/'; }
/** 拼接绝对路径，统一用该端的目录分隔符，避免混用导致 file-stream 取不到。 */
function joinAbsPath(dir: string, rel: string): string {
  const sep = pathSep(dir);
  return dir + sep + rel.replace(/^\.[\\/]+/, '').split(/[\\/]+/).filter(Boolean).join(sep);
}
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => { const r = String(fr.result); resolve(r.slice(r.indexOf(',') + 1)); };
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

/**
 * 把 Markdown 正文里的“相对路径本地图片”解析成可显示地址。
 * markdown-it 原样输出 `<img src="pic.png">`，在预览上下文里相对的是应用根而非文件目录 → 之前显示不出来。
 * 这里以当前文件所在目录为基准，改写为后端 file-stream 地址（与视频/音频同一通道，鉴权一致）。仅 best-effort，失败不阻断。
 */
async function resolveLocalImages(): Promise<void> {
  const p = props.file?.path;
  if (!p || !isMdText.value) return;
  const dir = fileDir(p);
  if (!dir) return;
  const root = rootRef.value;
  if (!root) return;
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('.fp-md-doc img'))) {
    if (img.getAttribute('data-local') === '1') continue;
    img.setAttribute('data-local', '1');
    const src = img.getAttribute('src') || '';
    if (!src || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(src) || /^data:/i.test(src) || src.charAt(0) === '/') continue;
    if (!LOCAL_IMG_RE.test(src)) continue;
    let rel: string;
    try { rel = decodeURIComponent(src); } catch { rel = src; }
    img.src = `${API_BASE}/workspace/file-stream?path=${encodeURIComponent(joinAbsPath(dir, rel))}${mediaAuthQuery()}`;
  }
}

/** 在光标处插入文本（textarea 选中区间被替换）。caret 在 v-model 回灌后还原。 */
function insertAtCursor(ta: HTMLTextAreaElement | null, text: string) {
  const cur = editContent.value || '';
  const hasSel = !!ta && typeof ta.selectionStart === 'number';
  const s = hasSel ? (ta as HTMLTextAreaElement).selectionStart : cur.length;
  const en = hasSel ? (ta as HTMLTextAreaElement).selectionEnd : cur.length;
  editContent.value = cur.slice(0, s) + text + cur.slice(en);
  const pos = s + text.length;
  void nextTick(() => { if (ta) { ta.value = editContent.value; ta.selectionStart = ta.selectionEnd = pos; ta.focus(); } });
}

/**
 * Markdown 编辑器粘贴：剪贴板含图片时，落盘到 `<文件名>.assets/` 并插入相对引用；
 * 纯文本仍走原生（textarea 天然把富文本降为纯文本，不会污染源码）。
 * 任何前提不满足（非 md / 无路径 / 平台不支持写入）都优雅退回，绝不丢用户已选内容。
 */
async function onEditorPaste(e: ClipboardEvent): Promise<void> {
  if (!isMdText.value) return;
  const files = e.clipboardData?.files;
  if (!files || !files.length) return;
  const img = Array.from(files).find((f) => f.type.startsWith('image/'));
  if (!img) return;
  const p = props.file?.path;
  if (!p) { ElMessage.info('请先将文件保存到磁盘，再粘贴图片'); return; }
  const ta = document.activeElement as HTMLTextAreaElement | null;
  try {
    const { getPlatformAdapter } = await import('@yan-zhi/core');
    const ad = getPlatformAdapter();
    if (!ad.fs?.writeFileBase64 || !ad.fs?.mkdir) { ElMessage.info('当前环境不支持保存粘贴的图片'); return; }
    const b64 = await blobToBase64(img);
    const dir = fileDir(p); const sep = pathSep(dir);
    const base = (p.split(/[\\/]/).pop() || 'doc').replace(/\.[^.]+$/, '') || 'doc';
    const assetsDirName = `${base}.assets`;
    const ext = ((img.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '')) || 'png';
    const fname = `img-${Date.now().toString(36)}.${ext}`;
    try { await ad.fs.mkdir(dir + sep + assetsDirName); } catch { /* 已存在或不支持，继续写 */ }
    await ad.fs.writeFileBase64(dir + sep + assetsDirName + sep + fname, b64);
    const link = `![${fname}](${encodeURIComponent(assetsDirName)}/${encodeURIComponent(fname)})`;
    insertAtCursor(ta, link);
    void nextTick(() => resolveLocalImages());
    ElMessage.success(`图片已保存到 ${assetsDirName}/ 并插入引用`);
  } catch {
    ElMessage.warning('图片落盘失败，请手动将图片放入文档目录后引用');
  }
}

watch(() => props.file?.path, () => {
  // ★★ 切换文件时**先清掉上一条媒体的缓冲**（2026-09-29 用户反馈「离开预览要清掉缓存」）。
  //   原先只监听 path 就 loadFile()，旧视频的 buffered 分片会一直被浏览器持有
  //   （HTTP 流式播放时尤其明显：大视频能留几十上百 MB），
  //   连看几个视频内存就堆起来了。这里在任何加载动作之前先释放。
  revokeVideoSrc();
  revokeAudioSrc();
  videoNoAudio.value = false;
  videoError.value = '';
  htmlMode.value = 'preview';   // 换文件回到渲染态，别把上一个文件的「源码」选择带过去
  if (props.file?.path) loadFile();
}, { immediate: true });
</script>

<style scoped>
.file-preview { width: 100%; height: 100%; overflow: auto; padding: 0; background: var(--el-bg-color); display: flex; flex-direction: column;
  /* 工具条按【预览面板自身宽度】收放（右侧栏 ~430px，窗口宽度看不出问题），见 @container fp。
     ★ container-type 会带来内联轴尺寸包含（宽度不再由内容撑开）⇒ 必须显式 width:100%，否则塌成 0。 */
  container-type: inline-size; container-name: fp; }
/* 元信息条 */
.fp-meta {
  display: flex; align-items: center; gap: 8px;
  /* 右侧预览面板只有 ~430px：放不下时先收按钮（见 @container fp），
     wrap 只作为极窄时的最后兜底，避免「预览」按钮被裁到点不到。 */
  flex-wrap: wrap; row-gap: 6px;
  padding: 8px 12px; flex-shrink: 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 12px; color: var(--el-text-color-secondary);
}
/* 窄面板：次要动作收进「⋯ 更多」，工具条保持一行 */
.fp-more { display: none; }
.fp-more-btn {
  border: none; background: transparent; cursor: pointer;
  font-size: 16px; line-height: 1; padding: 2px 6px; border-radius: 4px;
  color: var(--el-text-color-regular);
}
.fp-more-btn:hover { background: var(--el-fill-color); }
@container fp (max-width: 620px) {
  .fp-meta .fp-wide-only { display: none; }
  .fp-more { display: inline-flex; }
}
.fp-meta-name { font-weight: 600; color: var(--el-text-color-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 50%; }
.fp-meta-badge {
  flex-shrink: 0; padding: 1px 8px; border-radius: 4px;
  background: var(--el-color-primary-light-9, rgba(124, 58, 237, 0.08));
  color: var(--el-color-primary, #7c3aed); font-size: 11px;
}
.fp-meta-model {
  flex-shrink: 1; min-width: 0; max-width: 42%;
  padding: 1px 6px; border-radius: 4px;
  font-size: 11px; line-height: 16px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  background: var(--el-fill-color-light, #f1f5f9);
  color: var(--el-text-color-secondary, #64748b);
  border: 1px solid var(--el-border-color-lighter, color-mix(in srgb, var(--color-text) 10%, transparent));
}
.fp-meta-size { flex-shrink: 0; margin-left: auto; }
/* 非 UTF-8 文本的编码提示（GBK 等）：中性灰底，不做成警告色 —— 能正确解码不是错误 */
.fp-meta-enc {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 16px;
  background: var(--el-fill-color-light, #f1f5f9);
  color: var(--el-text-color-secondary, #64748b);
  border: 1px solid var(--el-border-color-lighter, color-mix(in srgb, var(--color-text) 10%, transparent));
}
.fp-loading, .fp-error { padding: 40px; text-align: center; color: var(--el-text-color-secondary); }
.fp-image-wrap { text-align: center; padding: 12px; }
.fp-image { max-width: 100%; max-height: 70vh; border-radius: 4px; }
/* 视频：原生播放器居中，深色底避免黑边突兀 */
.fp-video-wrap { display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 12px; flex: 1; min-height: 0; }
.fp-video { max-width: 100%; max-height: 72vh; border-radius: 4px; background: #000; outline: none; }
/* 无音轨 / 播放失败提示：低调但看得见（不要用红色警报，无音轨不是错误） */
.fp-video-note {
  margin-top: 8px; padding: 4px 10px; border-radius: 4px; font-size: 12px;
  color: var(--el-text-color-secondary); background: var(--el-fill-color-light);
}
.fp-video-note-err { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
/* 音频：播放器居中、限制最大宽度（超宽窗口下不该被拉成一条长条） */
.fp-audio-wrap { display: flex; justify-content: center; align-items: center; padding: 12px; flex: 1; min-height: 0; }
.fp-audio-wrap > * { width: min(560px, 100%); }
/* PDF 分页文本 */
.fp-pdf-pages { flex: 1; overflow: auto; padding: 12px; }
.fp-pdf-page { border: 1px solid var(--el-border-color-lighter); border-radius: 6px; margin-bottom: 12px; overflow: hidden; }
.fp-pdf-page-tag { padding: 4px 10px; font-size: 11px; color: var(--el-text-color-secondary); background: var(--el-fill-color-light); border-bottom: 1px solid var(--el-border-color-lighter); }
.fp-pdf-page-text { margin: 0; padding: 12px; font-size: 13px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; font-family: inherit; color: var(--el-text-color-primary); }
.fp-pdf-page-img { display: block; width: 100%; height: auto; }
/* Excel 工作表 tab */
.fp-sheet-tabs { display: flex; gap: 4px; padding: 8px 12px 0; flex-shrink: 0; border-bottom: 1px solid var(--el-border-color-lighter); overflow-x: auto; }
.fp-sheet-tab {
  padding: 4px 12px; font-size: 12px; border: 1px solid transparent; border-bottom: none;
  border-radius: 6px 6px 0 0; background: transparent; color: var(--el-text-color-secondary);
  cursor: pointer; white-space: nowrap;
}
.fp-sheet-tab.active { background: var(--el-bg-color); border-color: var(--el-border-color-lighter); color: var(--el-color-primary); font-weight: 600; }
.fp-text { font-size: 14px; line-height: 1.75; padding: 16px 18px; color: var(--el-text-color-primary); word-break: break-word; }
/* 阅读宽度（measure）：宽面板下把正文收成 ~82ch 居中，长行不再刺眼；窄面板自然铺满 */
.fp-text.fp-measure { max-width: 82ch; margin: 0 auto; }
.fp-md-doc :deep(h1), .fp-md-doc :deep(h2), .fp-md-doc :deep(h3),
.fp-md-doc :deep(h4), .fp-md-doc :deep(h5), .fp-md-doc :deep(h6) {
  margin: 1.2em 0 0.5em; line-height: 1.35; font-weight: 650; scroll-margin-top: 12px;
}
.fp-md-doc :deep(h1) { font-size: 1.6em; padding-bottom: 0.3em; border-bottom: 1px solid var(--el-border-color-lighter); }
.fp-md-doc :deep(h2) { font-size: 1.35em; padding-bottom: 0.25em; border-bottom: 1px solid var(--el-border-color-lighter); }
.fp-md-doc :deep(h3) { font-size: 1.18em; }
.fp-md-doc :deep(h4) { font-size: 1.05em; }
.fp-md-doc :deep(p) { margin: 0.6em 0; }
.fp-md-doc :deep(ul), .fp-md-doc :deep(ol) { margin: 0.5em 0; padding-left: 1.5em; }
.fp-md-doc :deep(li) { margin: 0.25em 0; }
.fp-md-doc :deep(li::marker) { color: var(--el-text-color-secondary); }
/* 行内代码 chip（路径 / 标识符的灰底等宽小块，对齐截图观感） */
.fp-md-doc :deep(:not(pre) > code) {
  font-family: 'Consolas', 'Monaco', monospace; font-size: 0.88em;
  padding: 1px 6px; border-radius: 5px;
  background: var(--el-fill-color-light, #f1f5f9);
  border: 1px solid var(--el-border-color-lighter, #eceef1);
  color: var(--el-text-color-primary);
}
/* Markdown 表格：表头底色 + 斑马纹 + 边框 + 横滚（与 CSV 观感统一） */
.fp-md-doc :deep(table) { border-collapse: separate; border-spacing: 0; margin: 14px 0; width: 100%; display: block; overflow-x: auto; white-space: nowrap; font-size: 0.95em; border: 1px solid var(--el-border-color, #d0d7de); border-radius: 8px; }
.fp-md-doc :deep(thead th) { background: var(--el-fill-color, #eaeef2); }
.fp-md-doc :deep(th), .fp-md-doc :deep(td) { border: 1px solid var(--el-border-color, #d0d7de); border-top: none; border-left: none; padding: 7px 13px; text-align: left; white-space: normal; }
.fp-md-doc :deep(thead th:first-child), .fp-md-doc :deep(tbody td:first-child) { border-left: none; }
.fp-md-doc :deep(thead th) { border-top: none; }
.fp-md-doc :deep(th) { font-weight: 600; color: var(--el-text-color-primary); }
.fp-md-doc :deep(tbody tr:nth-child(even)) { background: var(--el-fill-color-lighter, #f6f8fa); }
.fp-md-doc :deep(tbody tr:hover) { background: color-mix(in srgb, var(--el-color-primary) 7%, transparent); }
.fp-md-doc :deep(blockquote) {
  margin: 10px 0; padding: 2px 14px; border-left: 3px solid var(--el-border-color, #dcdfe6);
  color: var(--el-text-color-secondary); background: transparent;
}
.fp-md-doc :deep(hr) { border: none; border-top: 1px solid var(--el-border-color-lighter); margin: 16px 0; }
.fp-md-doc :deep(a) { color: var(--el-color-primary, #7c3aed); text-decoration: none; }
.fp-md-doc :deep(a:hover) { text-decoration: underline; }
/* 代码块容器（阅读态 + 分屏态共用：深底、圆角、横滚） */
.fp-text :deep(pre) { background: var(--el-fill-color-dark, #f1f5f9); padding: 12px 14px; border-radius: 8px; overflow: auto; margin: 10px 0; position: relative; }
.fp-text :deep(pre code) { font-family: 'Consolas', 'Monaco', monospace; font-size: 12.5px; line-height: 1.55; }
/* 代码块语言角标（工厂产出的 fp-code-lang） */
.fp-md-doc :deep(.fp-code-lang) {
  position: absolute; top: 6px; left: 10px; font-size: 10px; line-height: 1;
  font-family: 'Consolas', 'Monaco', monospace; color: var(--el-text-color-secondary, #94a3b8);
  text-transform: uppercase; letter-spacing: 0.06em; user-select: none; pointer-events: none;
}
/* 代码视图：行号列 + 代码同容器滚动（滚动天然同步） */
.fp-code-wrap { display: flex; flex: 1; min-height: 0; overflow: auto; font-size: 12px; line-height: 1.6; }
.fp-lns {
  flex-shrink: 0; padding: 12px 8px 12px 12px; text-align: right;
  color: var(--el-text-color-placeholder); user-select: none; white-space: pre;
  border-right: 1px solid var(--el-border-color-lighter);
  font-family: 'Consolas', 'Monaco', monospace;
  /* 横向滚动时行号跟随（Notepad++ 式）：粘在左侧并铺不透明底色 */
  position: sticky; left: 0; z-index: 1;
  background: var(--el-bg-color);
}
.fp-code { margin: 0; padding: 12px; flex: 1; min-width: 0; background: transparent; font-family: 'Consolas', 'Monaco', monospace; }
/* 编辑模式：等宽 textarea 编辑器 */
.fp-edit-wrap { flex: 1; min-height: 0; display: flex; }
.fp-editor {
  flex: 1; min-height: 0; resize: none; border: none; outline: none;
  padding: 12px; background: var(--el-bg-color); color: var(--el-text-color-primary);
  font-family: 'Consolas', 'Monaco', monospace; font-size: 12px; line-height: 1.6;
  white-space: pre; overflow: auto; tab-size: 2;
}
/* MD 三态切换：分段按钮 */
.fp-seg {
  display: inline-flex; flex-shrink: 0; overflow: hidden;
  border: 1px solid var(--el-border-color); border-radius: 6px;
}
.fp-seg button {
  border: none; background: transparent; cursor: pointer;
  padding: 3px 10px; font-size: 12px; line-height: 1.5;
  color: var(--el-text-color-secondary); transition: background 0.12s, color 0.12s;
}
.fp-seg button + button { border-left: 1px solid var(--el-border-color-lighter); }
.fp-seg button:hover { color: var(--el-color-primary); }
.fp-seg button.on { background: var(--el-color-primary); color: #fff; }
/* MD 分屏：左源码右实时预览 */
.fp-split { flex: 1; min-height: 0; display: flex; }
/* HTML 渲染预览：铺满剩余高度，白底与浏览器一致 */
.fp-html-wrap { flex: 1; min-height: 0; display: flex; background: #fff; }
.fp-html-frame { flex: 1; width: 100%; min-width: 0; border: none; background: #fff; }
.fp-split .fp-editor { flex: 1 1 50%; min-width: 0; border-right: 1px solid var(--el-border-color-lighter); }
.fp-split-preview { flex: 1 1 50%; min-width: 0; overflow: auto; }
/* 代码块复制按钮 */
:deep(.fp-pre) { position: relative; }
:deep(.fp-copy-btn) {
  position: absolute; top: 6px; right: 6px;
  padding: 2px 8px; font-size: 11px; border: 1px solid var(--el-border-color);
  border-radius: 4px; background: var(--el-bg-color); color: var(--el-text-color-secondary);
  cursor: pointer; opacity: 0; transition: opacity 0.15s;
}
:deep(pre:hover .fp-copy-btn) { opacity: 1; }
:deep(.fp-copy-btn:hover) { color: var(--el-color-primary); border-color: var(--el-color-primary); }
/* 阅读工具条：大纲 / 字号 / 行宽 / 字体 —— 紧凑、与分段按钮同一视觉语言 */
.fp-read-tools { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.fp-tool-btn {
  border: 1px solid var(--el-border-color); background: var(--el-bg-color); cursor: pointer;
  padding: 2px 7px; font-size: 11px; line-height: 1.5; border-radius: 5px;
  color: var(--el-text-color-secondary); transition: color 0.12s, background 0.12s, border-color 0.12s;
}
.fp-tool-btn:hover { color: var(--el-color-primary); border-color: var(--el-color-primary); }
.fp-tool-btn.on { color: #fff; background: var(--el-color-primary); border-color: var(--el-color-primary); }
.fp-tool-sep { width: 1px; height: 14px; margin: 0 5px; background: var(--el-border-color); }
/* 阅读外壳：为大纲浮层提供定位上下文 */
.fp-md-shell { position: relative; flex: 1; min-height: 0; overflow: auto; }
/* 大纲抽屉：右上角浮层，点击条目滚动定位 */
.fp-toc {
  position: absolute; top: 10px; right: 14px; z-index: 6; width: 220px; max-height: 62%;
  overflow: auto; border: 1px solid var(--el-border-color); border-radius: 10px;
  background: var(--el-bg-color, #fff); box-shadow: 0 6px 24px color-mix(in srgb, var(--color-text) 14%, transparent);
  font-size: 12.5px;
}
.fp-toc-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px; font-weight: 600; color: var(--el-text-color-primary);
  border-bottom: 1px solid var(--el-border-color-lighter); position: sticky; top: 0; background: var(--el-bg-color, #fff);
}
.fp-toc-close { border: none; background: transparent; cursor: pointer; font-size: 16px; line-height: 1; color: var(--el-text-color-secondary); }
.fp-toc-close:hover { color: var(--el-color-danger); }
.fp-toc-list { list-style: none; margin: 0; padding: 6px 4px; }
.fp-toc-list a { display: block; padding: 4px 8px; border-radius: 6px; color: var(--el-text-color-regular); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fp-toc-list a:hover { background: var(--el-fill-color-light); color: var(--el-color-primary); }
.fp-toc-l1 { padding-left: 2px; }
.fp-toc-l2 { padding-left: 12px; }
.fp-toc-l3 { padding-left: 24px; font-size: 12px; }
.fp-toc-l4 { padding-left: 36px; font-size: 11.5px; color: var(--el-text-color-secondary); }
/* 表格（CSV） */
.fp-table-wrap { flex: 1; overflow: auto; padding: 12px; }
/* .ydoc 富预览：卡片居中，宽屏别拉得太散 */
.fp-ydoc { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 14px; background: var(--el-fill-color-lighter); }
.fp-ydoc :deep(.doc-card) { max-width: 1000px; margin: 0 auto; }
.fp-table { border-collapse: collapse; font-size: 12px; width: 100%; }
.fp-table th, .fp-table td {
  border: 1px solid var(--el-border-color-lighter); padding: 5px 10px;
  text-align: left; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis;
}
.fp-table th { background: var(--el-fill-color-light); position: sticky; top: 0; font-weight: 600; }
/* CSV 表格编辑：单元格即输入框，保持表格观感 */
.fp-csv-tools { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.fp-table-edit th, .fp-table-edit td { padding: 0; max-width: none; overflow: visible; }
.fp-cell-input {
  width: 100%; min-width: 90px; box-sizing: border-box;
  border: none; outline: none; background: transparent;
  padding: 5px 10px; font: inherit; color: inherit;
}
.fp-cell-input:focus { box-shadow: inset 0 0 0 1px var(--color-primary); border-radius: 3px; }
.fp-table-edit th .fp-cell-input { font-weight: 600; }
.fp-table tr:hover td { background: var(--el-fill-color-lighter); }
.fp-table-hint { padding-top: 8px; color: var(--el-text-color-secondary); }
/* Excel 带样式表格：原生网格外观（列标/行号/网格线），列总和超出容器时横向滚动 */
.fp-xlsx {
  border-collapse: collapse; font-size: 12px; table-layout: fixed;
  width: max-content; min-width: 100%;
}
.fp-xlsx td {
  border: 1px solid var(--el-border-color, #dcdfe6); padding: 4px 8px;
  text-align: left; vertical-align: top; overflow: hidden; text-overflow: ellipsis;
  word-break: break-all; height: 22px;
}
.fp-xlsx tr.fp-xlsx-head td { background: var(--el-fill-color-light); font-weight: 600; }
.fp-xlsx tbody tr:not(.fp-xlsx-colhead-row):hover td:not(.fp-xlsx-gutter) { background: var(--el-fill-color-lighter); }
/* 列标行 / 行号列（Excel 原生灰底 gutter） */
.fp-xlsx-gutter { background: var(--el-fill-color, #f5f7fa); color: var(--el-text-color-secondary); text-align: center; font-weight: 400; }
.fp-xlsx-colhead-row td { position: sticky; top: 0; z-index: 2; height: 20px; padding: 2px 4px; }
.fp-xlsx-colhead { position: relative; user-select: none; }
.fp-xlsx .fp-xlsx-gutter { position: sticky; left: 0; z-index: 1; }
.fp-xlsx-colhead-row .fp-xlsx-gutter { z-index: 3; }
/* 列宽拖拽手柄：列标单元格右缘 */
.fp-col-grip { position: absolute; top: 0; right: -3px; width: 7px; height: 100%; cursor: col-resize; z-index: 2; }
.fp-col-grip:hover { background: rgba(124, 58, 237, 0.25); }
/* 编辑中的单元格 */
.fp-xlsx td[contenteditable="plaintext-only"] { outline: 2px solid var(--el-color-primary, #7c3aed); outline-offset: -2px; cursor: text; background: var(--el-bg-color); }
.fp-cell-edited { box-shadow: inset 0 0 0 1px var(--el-color-warning, #e6a23c); }
.fp-dirty-hint { flex-shrink: 0; font-size: 12px; color: var(--el-color-warning, #e6a23c); }
/* Word（.docx）mammoth 渲染：A4 纸感的居中页面 + 文档排版 */
.fp-docx { flex: 1; overflow: auto; padding: 16px; background: var(--el-fill-color-light, #f5f7fa); }
/* Word 区外层容器：预览与 OnlyOffice 编辑器二选一（v-show 切换，均常驻） */
.fp-word-area { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.fp-word-area > .fp-docx { min-height: 0; }
/* OnlyOffice 内嵌编辑器挂载点：撑满整区，让 DocsAPI 撑出自带工具栏 + 画布 */
.fp-oo-mount { flex: 1; min-height: 0; width: 100%; background: var(--el-fill-color-light, #f5f7fa); }
.fp-oo-cfg { display: flex; flex-direction: column; gap: 12px; }
.fp-oo-row { display: flex; flex-direction: column; gap: 4px; }
.fp-oo-row > label { font-size: 12px; color: var(--el-text-color-secondary); }
.fp-oo-tip { font-size: 11px; color: var(--el-text-color-placeholder); }
.fp-oo-guide { background: var(--el-fill-color-lighter, #fafafa); border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 8px 10px; }
.fp-oo-guide-title { font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.fp-oo-code { margin: 0; font-family: var(--el-font-family-mono, ui-monospace, monospace); font-size: 11px; line-height: 1.5; white-space: pre; overflow-x: auto; color: var(--el-text-color-regular); }
.fp-oo-status { font-size: 12px; }
.fp-oo-status.is-ok { color: var(--el-color-success); }
.fp-oo-status.is-bad { color: var(--el-color-danger); }
/* docx-preview 高保真：让注入的 .docx-wrapper 贴合面板、页面白底带阴影，跟随外层滚动 */
.fp-docx-hifi { min-height: 100%; }
.fp-docx-hifi :deep(.docx-wrapper) { padding: 0; background: transparent; }
.fp-docx-hifi :deep(.docx) { background: #fff; box-shadow: 0 1px 6px color-mix(in srgb, var(--color-text) 16%, transparent); }
.fp-docx-page {
  max-width: 820px; margin: 0 auto; padding: 40px 48px;
  background: var(--el-bg-color, #fff); color: var(--el-text-color-primary);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--color-text) 8%, transparent); border-radius: 4px;
  font-size: 14px; line-height: 1.8;
}
.fp-docx-page :deep(h1) { font-size: 1.7em; margin: 0.6em 0 0.4em; line-height: 1.4; }
.fp-docx-page :deep(h2) { font-size: 1.45em; margin: 0.6em 0 0.4em; line-height: 1.4; }
.fp-docx-page :deep(h3) { font-size: 1.25em; margin: 0.6em 0 0.4em; }
.fp-docx-page :deep(h4), .fp-docx-page :deep(h5), .fp-docx-page :deep(h6) { font-size: 1.1em; margin: 0.6em 0 0.4em; }
.fp-docx-page :deep(p) { margin: 0.5em 0; }
.fp-docx-page :deep(ul), .fp-docx-page :deep(ol) { margin: 0.5em 0; padding-left: 1.6em; }
.fp-docx-page :deep(table) { border-collapse: collapse; margin: 0.8em 0; width: 100%; }
.fp-docx-page :deep(td), .fp-docx-page :deep(th) {
  border: 1px solid var(--el-border-color, #dcdfe6); padding: 5px 10px; text-align: left;
}
.fp-docx-page :deep(th) { background: var(--el-fill-color-light); font-weight: 600; }
.fp-docx-page :deep(img) { max-width: 100%; height: auto; border-radius: 2px; }
.fp-docx-page :deep(a) { color: var(--el-color-primary, #7c3aed); }
.fp-docx-page :deep(blockquote) {
  margin: 0.6em 0; padding: 4px 12px; border-left: 3px solid var(--el-border-color);
  color: var(--el-text-color-secondary);
}
/* PDF 备注（仅渲染前 N 页等） */
.fp-pdf-note { padding: 8px 12px; font-size: 12px; color: var(--el-text-color-secondary); text-align: center; }
.fp-binary { text-align: center; padding: 40px; color: var(--el-text-color-secondary); display: flex; flex-direction: column; align-items: center; gap: 8px; }
.fp-binary-actions { display: flex; gap: 8px; }
.fp-binary-path { max-width: 90%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: center; }
.fp-hint { font-size: 12px; }
</style>

<!-- hljs token 主题（非 scoped：此前项目从未引入 hljs 主题 CSS，token 一直无色）。
     浅色 = github 风；[data-theme=dark] 覆盖为 github-dark 风，随应用主题切换。 -->
<style>
.hljs { color: #24292e; background: transparent; }
.hljs-comment, .hljs-quote { color: #6a737d; font-style: italic; }
.hljs-keyword, .hljs-selector-tag, .hljs-meta-keyword, .hljs-doctag, .hljs-template-tag { color: #d73a49; }
.hljs-string, .hljs-regexp, .hljs-addition, .hljs-meta-string { color: #032f62; }
.hljs-number, .hljs-literal, .hljs-variable, .hljs-template-variable, .hljs-attr, .hljs-attribute { color: #005cc5; }
.hljs-title, .hljs-title.class_, .hljs-title.function_, .hljs-section, .hljs-name { color: #6f42c1; }
.hljs-type, .hljs-built_in, .hljs-builtin-name, .hljs-symbol, .hljs-bullet, .hljs-link { color: #e36209; }
.hljs-deletion { color: #b31d28; }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: 600; }
[data-theme="dark"] .hljs { color: #c9d1d9; }
[data-theme="dark"] .hljs-comment, [data-theme="dark"] .hljs-quote { color: #8b949e; }
[data-theme="dark"] .hljs-keyword, [data-theme="dark"] .hljs-selector-tag, [data-theme="dark"] .hljs-doctag, [data-theme="dark"] .hljs-template-tag { color: #ff7b72; }
[data-theme="dark"] .hljs-string, [data-theme="dark"] .hljs-regexp, [data-theme="dark"] .hljs-addition, [data-theme="dark"] .hljs-meta-string { color: #a5d6ff; }
[data-theme="dark"] .hljs-number, [data-theme="dark"] .hljs-literal, [data-theme="dark"] .hljs-variable, [data-theme="dark"] .hljs-attr, [data-theme="dark"] .hljs-attribute { color: #79c0ff; }
[data-theme="dark"] .hljs-title, [data-theme="dark"] .hljs-title.class_, [data-theme="dark"] .hljs-title.function_, [data-theme="dark"] .hljs-section, [data-theme="dark"] .hljs-name { color: #d2a8ff; }
[data-theme="dark"] .hljs-type, [data-theme="dark"] .hljs-built_in, [data-theme="dark"] .hljs-builtin-name, [data-theme="dark"] .hljs-symbol, [data-theme="dark"] .hljs-bullet, [data-theme="dark"] .hljs-link { color: #ffa657; }
[data-theme="dark"] .hljs-deletion { color: #ffd7d9; }
</style>
