(function () {
  var dimEl = document.getElementById('dim');
  var sel = document.getElementById('sel');
  var badge = document.getElementById('badge');
  var hint = document.getElementById('hint');
  var ink = document.getElementById('ink');
  var preview = document.getElementById('preview');
  var toolbar = document.getElementById('toolbar');
  var textEdit = document.getElementById('textEdit');
  var ictx = ink.getContext('2d');
  var pctx = preview.getContext('2d');

  var startX = 0, startY = 0, dragging = false, hasSel = false;
  var lastUpAt = 0;
  // ===== 微信式窗口识别状态 =====
  var winRects = [];        // 可见窗口矩形（逻辑像素），主进程 EnumWindows 产出
  var hoverWin = null;      // 光标下命中的窗口（未按下时的高亮预览）
  var movedSinceDown = false; // 按下后是否移动过（区分单击选窗与拖拽框选）
  // ===== P3-1 控件级元素吸附状态（对标 PixPin，2026-12-14）=====
  var lastCursor = { x: 0, y: 0 }; // 最近一次光标逻辑坐标（Tab 取控件时用，mousemove 更新）
  var elSnapping = false;          // 元素吸附请求中（防抖：Alt+单击 / Tab 连点只跑一次）
  // ===== 工具条可拖动（2026-12-14 用户实报：工具条挡住要截/标的东西，移不走）=====
  var tbDrag = null;               // 正在拖工具条：{dx,dy}=光标相对工具条左上角的偏移
  var toolbarMoved = false;        // 用户手动拖过 → positionToolbar 不再自动吸附选区，保留其位置
  // ===== 工具条折叠菜单（2026-12-14：常驻按钮太多）=====
  var flyPops = [];                // 所有 ▾ 弹出面板 DOM，互斥展开
  var colorTrigDot = null;         // 「颜色 ▾」触发按钮上的当前色点，选色后同步
  function closeFlyouts() { for (var i = 0; i < flyPops.length; i++) flyPops[i].style.display = 'none'; try { toolbar.querySelectorAll('.tb-fly').forEach(function (x) { x.classList.remove('active'); }); } catch {} }
  // ===== OCR 加载动画（2026-12-14：识别期间不再消失，且给可见反馈）=====
  function showLoading(text) {
    var l = document.getElementById('ocrLoading');
    if (!l) {
      l = document.createElement('div');
      l.id = 'ocrLoading';
      l.innerHTML = '<div class="ocrl-ring"></div><div class="ocrl-txt"></div>';
      document.body.appendChild(l);
    }
    l.querySelector('.ocrl-txt').textContent = text || '正在识别…';
    l.style.display = 'flex';
    // 居中于选区
    var r = (typeof valid === 'function' && valid()) ? sel : document.body;
    var cx = (r.offsetLeft || 0) + (r.offsetWidth || window.innerWidth) / 2;
    var cy = (r.offsetTop || 0) + (r.offsetHeight || window.innerHeight) / 2;
    l.style.left = cx + 'px'; l.style.top = cy + 'px';
    return l;
  }
  function hideLoading() { var l = document.getElementById('ocrLoading'); if (l) l.style.display = 'none'; }
  // ===== 标注状态 =====
  var tool = null;            // null=调整选区 | 'rect'|'ellipse'|'arrow'|'pen'|'mosaic'|'text'
  var color = '#ff4d4f';      // 当前画笔颜色（QQ 默认红）
  var ops = [];               // 已提交的标注操作（支持撤销）
  var annotate = null;        // 进行中的标注 {type, points|...}
  var editing = false;        // 文字编辑中
  var mosaicBase = null;      // 马赛克底图：框选期用冻结帧（P0-7），合成期用干净全屏帧
  var mosaicSpace = null;     // 底图与 ops 坐标之间的换算空间 { w, h }
  var batches = [];           // P0-6：重框选/选整窗前的标注快照，撤销可整批找回
  // ===== P2-2（2026-12-14）标注升级 =====
  var redoStack = [];         // P2-2：重做栈；新标注或改选区即清空
  var numberSeq = 0;          // P2-2：序号标注的当前计数（撤销会回退）
  // 线宽档（对标 PixPin：先选粗细再画；每条 op 记自己的 lw，事后互不影响）
  var WIDTHS = [2, 3, 6];
  var WIDTH_LABELS = ['细', '中', '粗'];
  var widthIdx = 1;           // 默认「中」
  function curLw() { return WIDTHS[widthIdx] || 3; }
  var winHi, winTitle;        // 窗口识别高亮层
  // ===== 微信式选区移动/缩放 =====
  var mode = null;            // null | 'move' | 'resize'（选区调整中的交互模式）
  var resizeDir = '';         // 'n','s','e','w','ne','nw','se','sw'
  var grabX = 0, grabY = 0;   // 按下时光标位置
  var grabRect = null;        // 按下时的选区矩形 {left,top,width,height}
  var handles = [];           // 8 个手柄 DOM

  var COLORS = ['#ff4d4f', '#1677ff', '#faad14', '#52c41a', '#111111'];
  var ICONS = {
    rect:   '<rect x="2.5" y="3.5" width="11" height="9" rx="1"/>',
    ellipse:'<ellipse cx="8" cy="8" rx="5.5" ry="4.5"/>',
    arrow:  '<path d="M3 13 L12 4 M12 4 H7.5 M12 4 V8.5"/>',
    pen:    '<path d="M3 13 L3.8 9.8 L10.5 3.1 L12.9 5.5 L6.2 12.2 Z"/>',
    mosaic: '<path d="M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM6 6h4v4H6zM2.5 9.5h4v4h-4zM9.5 9.5h4v4h-4z"/>',
    text:   '<path d="M3.5 4h9 M8 4v8.5 M5.8 12.5h4.4"/>',
    undo:   '<path d="M3.5 7.5h6.5a3.25 3.25 0 1 1 0 6.5H6.5 M3.5 7.5l2.8-2.8 M3.5 7.5l2.8 2.8"/>',
    redo:   '<path d="M12.5 7.5H6a3.25 3.25 0 1 0 0 6.5H9.5 M12.5 7.5l-2.8-2.8 M12.5 7.5l-2.8 2.8"/>',
    // P2-2 序号：圆里带 1；荧光笔：斜头马克笔；聚光灯：中心亮四周暗
    number:    '<circle cx="8" cy="8" r="5.5"/><path d="M6.6 6.3l1.4-1v5.7"/>',
    highlight: '<path d="M3.5 11 L8 6.5 L11.5 10 L7 14.5 L3 13 Z M9 5.5 L10.5 4 L14 7.5 L12.5 9"/>',
    spotlight: '<rect x="2.5" y="3.5" width="11" height="9" rx="1"/><rect x="5.5" y="6" width="5" height="4" rx="0.6"/>',
    save:   '<path d="M8 2.5v7 M5.2 6.8L8 9.5l2.8-2.7 M3 10.5v2.5h10v-2.5"/>',
    pin:    '<path d="M8 2.2 L9.6 5.8 L13 6.4 L10.4 8.8 L11 12.4 L8 10.6 L5 12.4 L5.6 8.8 L3 6.4 L6.4 5.8 Z"/>',
    // P2-1 就地录屏：圆点 + 录制框
    record: '<rect x="2.5" y="4" width="11" height="8" rx="1.5"/><circle cx="8" cy="8" r="2.4"/>',
    ok:     '<path d="M3 8.5 L6.5 12 L13 4.5"/>',
    cancel: '<path d="M4 4 L12 12 M12 4 L4 12"/>',
    // OCR：扫描四角 + 文本行；翻译：A 文互转
    ocr:      '<path d="M3 6V3h3M13 3h-3M13 10v3h-3M6 13H3v-3"/><path d="M5.5 7h5M8 7v4"/>',
    ocrTrans: '<path d="M2.5 4h6M5.5 4v7M4 8h3"/><path d="M10.5 8.5h3M11 8.5c0 2 1 3.5 2.5 4.2M12 10.5c.5 1 1.3 1.7 2.2 2.1"/>'
  };

  // 物理像素 / 逻辑像素 比例：透明窗无冻结图，canvas 与屏幕物理分辨率对齐
  function R() { return window.devicePixelRatio || 1; }
  function insideSel(x, y) {
    return x >= sel.offsetLeft && x <= sel.offsetLeft + sel.offsetWidth &&
           y >= sel.offsetTop  && y <= sel.offsetTop + sel.offsetHeight;
  }

  function valid() { return hasSel && sel.offsetWidth >= 2 && sel.offsetHeight >= 2; }

  // ===== 微信式窗口识别 =====
  /**
   * 纯几何命中测试（可测试、无 DOM 依赖）：
   * 返回包含 (px,py) 的最小面积窗口（嵌套时取最上层小窗，对齐微信体感）。
   * @param rects [{x,y,width,height,...}] 逻辑像素
   */
  function hitWindow(rects, px, py) {
    var best = null, bestArea = Infinity;
    for (var i = 0; i < rects.length; i++) {
      var w = rects[i];
      if (px < w.x || py < w.y || px >= w.x + w.width || py >= w.y + w.height) continue;
      var area = w.width * w.height;
      if (area < bestArea) { bestArea = area; best = w; }
    }
    return best;
  }
  /** hover 高亮框 + 标题气泡（跟随窗口顶边；贴顶时放窗内） */
  function showHover(win) {
    if (!win || !winHi) { hideHover(); return; }
    winHi.style.display = 'block';
    winHi.style.left = win.x + 'px'; winHi.style.top = win.y + 'px';
    winHi.style.width = win.width + 'px'; winHi.style.height = win.height + 'px';
    winTitle.style.display = 'block';    winTitle.textContent = win.title || '窗口';
    var tx = win.x + 2, ty = win.y + 6;
    if (win.width < 160) tx = Math.min(Math.max(4, win.x + win.width / 2 - 80), window.innerWidth - 168);
    if (win.y < 40) ty = win.y + win.height - 30;
    winTitle.style.left = tx + 'px';
    winTitle.style.top = ty + 'px';
  }
  function hideHover() {
    if (winHi) winHi.style.display = 'none';
    if (winTitle) winTitle.style.display = 'none';
  }
  /** 刷新窗口清单：进入框选时一次 + 长时间空闲时懒刷新（防 Alt+Tab 后位置过期） */
  var refreshing = false;
  function refreshWindows() {
    if (refreshing || !window.snipAPI || !window.snipAPI.listWindows) return;
    refreshing = true;
    window.snipAPI.listWindows().then(function (list) {
      if (Array.isArray(list)) winRects = list;
    }).catch(function () {}).then(function () { refreshing = false; });
  }
  /** 把一段逻辑像素矩形设为选区（整窗 / 整控件通用）。clip 到屏内、保留撤销快照。 */
  function applyWholeRect(rect) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
    var wx = Math.max(0, Math.min(rect.x, window.innerWidth - 2));
    var wy = Math.max(0, Math.min(rect.y, window.innerHeight - 2));
    var ww = Math.min(rect.width, window.innerWidth - wx);
    var wh = Math.min(rect.height, window.innerHeight - wy);
    if (ww < 2 || wh < 2) return false;
    snapshotOps();
    toolbarMoved = false; // 整窗/控件吸附 = 新选区，工具条重新吸附
    showSel(wx, wy, ww, wh);
    positionToolbar();
    hideHover();
    return true;
  }
  /**
   * ★ P3-1（2026-12-14）控件级吸附：把光标命中处的 UI 元素设为选区（Alt+单击 / Tab）。
   * 只在**主动动作**时跑一次原生查询（非 mousemove），失败/未命中回落到窗口吸附，绝不卡框选。
   */
  function snapElementAt(x, y) {
    if (!window.snipAPI || !window.snipAPI.elementAt) { showTip('当前版本不支持控件吸附', 2400); return; }
    if (elSnapping) return;
    elSnapping = true;
    showTip('识别控件中…', 1500);
    window.snipAPI.elementAt({ x: x, y: y }).then(function (rect) {
      elSnapping = false;
      if (rect && rect.width > 0 && rect.height > 0) {
        if (applyWholeRect(rect)) {
          var lbl = rect.name ? String(rect.name).slice(0, 12) : '控件';
          showTip('已吸附控件 ' + Math.round(rect.width) + '×' + Math.round(rect.height) + (lbl ? ' · ' + lbl : ''), 2200);
        }
      } else {
        showTip('此处未识别到控件，可继续框选/选整窗', 2200);
      }
    }).catch(function () {
      elSnapping = false;
      showTip('控件识别不可用，请用框选或选整窗', 2200);
    });
  }

  function showSel(x, y, w, h) {
    hasSel = true;
    sel.style.display = 'block';
    sel.style.left = x + 'px'; sel.style.top = y + 'px';
    sel.style.width = Math.max(0, w) + 'px'; sel.style.height = Math.max(0, h) + 'px';
    badge.style.display = 'block';
    badge.textContent = w + ' × ' + h;
    var bh = 26;
    badge.style.left = x + 'px';
    badge.style.top = (y + h + 6 + bh > window.innerHeight ? y - bh - 6 : y + h + 6) + 'px';
    // 拖拽进行中不显示工具条（松手后再浮出），避免跟随闪烁
    if (dragging) toolbar.style.display = 'none';
    // 选区一旦存在，压暗交给选区自带的全屏阴影
    setDim(false);
    positionHandles();
  }
  /** 8 向手柄跟随选区边框中点/角点 */
  function positionHandles() {
    if (!hasSel) { handles.forEach(function (h) { h.style.display = 'none'; }); return; }
    var L = sel.offsetLeft, T = sel.offsetTop, W = sel.offsetWidth, H = sel.offsetHeight;
    var pts = {
      nw: [L, T], n: [L + W / 2, T], ne: [L + W, T],
      w: [L, T + H / 2], e: [L + W, T + H / 2],
      sw: [L, T + H], s: [L + W / 2, T + H], se: [L + W, T + H]
    };
    handles.forEach(function (h) {
      var p = pts[h.dataset.dir];
      h.style.display = dragging ? 'none' : 'block';
      h.style.left = (p[0] - 5) + 'px';
      h.style.top = (p[1] - 5) + 'px';
      h.style.cursor = CURSORS[h.dataset.dir];
    });
  }
  var CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
  /** 全屏暗幕：无 hover 窗口且无选区时压暗实时屏幕；hover/选区出现时由其自带阴影接管 */
  function setDim(on) { if (dimEl) dimEl.style.display = on ? 'block' : 'none'; }
  /**
   * P0-6（2026-12-14）：清空标注前先留一份快照。
   * 旧行为是「选区外按下重新框选 / 单击选中整窗 / 误触小框」直接 `ops = []`，
   * 用户想微调位置时手滑一次，整批标注就白画了。快照让撤销能把它原样找回。
   */
  function snapshotOps() {
    if (ops.length) {
      batches.push(ops.slice());
      if (batches.length > 12) batches.shift();
    }
    ops = [];
    redoStack.length = 0;   // P2-2：选区变了，重做栈失效
    redraw();
  }
  function clearSel() {
    hasSel = false; dragging = false; mode = null;
    sel.style.display = 'none'; badge.style.display = 'none';
    snapshotOps();
    toolbar.style.display = 'none';
    positionHandles();
    setDim(true);
  }
  // ===== 标注 ops 随选区平移/缩放（物理像素坐标） =====
  function translateOps(dx, dy) {
    ops.forEach(function (op) {
      if (op.points) op.points = op.points.map(function (p) { return [p[0] + dx, p[1] + dy]; });
      if (typeof op.x === 'number') { op.x += dx; op.y += dy; }
    });
  }
  function scaleOps(ox, oy, sx, sy) {
    ops.forEach(function (op) {
      if (op.points) op.points = op.points.map(function (p) { return [ox + (p[0] - ox) * sx, oy + (p[1] - oy) * sy]; });
      if (typeof op.x === 'number') {
        op.x = ox + (op.x - ox) * sx; op.y = oy + (op.y - oy) * sy;
        if (op.type === 'rect' || op.type === 'ellipse' || op.type === 'arrow') { op.w *= sx; op.h *= sy; }
      }
    });
  }
  /** 拖拽/调整中把 ink 层做 CSS 变换做实时预览（origin/位移为 CSS 逻辑像素，比例逻辑/物理一致）；提交时重设为恒等 */
  function inkTransform(ox, oy, sx, sy, tx, ty) {
    ink.style.transformOrigin = ox + 'px ' + oy + 'px';
    ink.style.transform = 'translate(' + (tx || 0) + 'px,' + (ty || 0) + 'px) scale(' + sx + ',' + sy + ')';
  }

  // ===== 工具条 =====
  function buildToolbar() {
    function btn(name, tip, cmd) {
      var b = document.createElement('button');
      b.className = 'tb-btn'; b.title = tip; b.dataset.cmd = cmd || name;
      b.innerHTML = '<svg viewBox="0 0 16 16">' + ICONS[name] + '</svg>';
      return b;
    }
    function sep() { var s = document.createElement('div'); s.className = 'tb-sep'; return s; }
    // ★ 拖拽把手：工具条挡住要截/标的东西时，按住它把整条拖到别处（对标 PixPin 的可挪工具条）
    var grip = document.createElement('div');
    grip.className = 'tb-grip'; grip.title = '按住拖动工具条';
    grip.innerHTML = '<svg viewBox="0 0 16 16"><circle cx="6" cy="4" r="1.15"/><circle cx="10" cy="4" r="1.15"/><circle cx="6" cy="8" r="1.15"/><circle cx="10" cy="8" r="1.15"/><circle cx="6" cy="12" r="1.15"/><circle cx="10" cy="12" r="1.15"/></svg>';
    toolbar.appendChild(grip);
    grip.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      tbDrag = { dx: e.clientX - toolbar.offsetLeft, dy: e.clientY - toolbar.offsetTop };
      toolbarMoved = true;
      document.body.style.cursor = 'grabbing';
      // ★ 修复「能拖但停不了」：工具条自身对 mouseup 调了 stopPropagation（防止点按钮误触发选区逻辑），
      //   这会让 window 冒泡阶段的 mouseup 收不到 → tbDrag 永远不清 → 松手后工具条还跟着光标跑。
      //   用**捕获阶段**的 mouseup 收尾（先于工具条的 stopPropagation 触发），松手即停。
      var endDrag = function () {
        if (!tbDrag) return;
        tbDrag = null; document.body.style.cursor = '';
        window.removeEventListener('mouseup', endDrag, true);
      };
      window.addEventListener('mouseup', endDrag, true);
    });
    toolbar.appendChild(btn('undo', '撤销 (Ctrl+Z)'));
    toolbar.appendChild(btn('redo', '重做 (Ctrl+Y)'));
    toolbar.appendChild(sep());
    ['rect', 'ellipse', 'arrow', 'pen', 'highlight', 'mosaic', 'spotlight', 'number', 'text'].forEach(function (t) {
      var b = btn(t, { rect: '矩形', ellipse: '椭圆', arrow: '箭头', pen: '画笔', highlight: '荧光笔', mosaic: '马赛克', spotlight: '聚光灯', number: '序号', text: '文字' }[t]);
      b.classList.add('tool');
      toolbar.appendChild(b);
    });
    // P2-2：线宽/字号档（点一下在 细→中→粗 间循环，影响接下来画的标注）
    var wBtn = document.createElement('button');
    wBtn.className = 'tb-btn tb-width'; wBtn.dataset.cmd = 'width'; wBtn.style.width = '38px';
    wBtn.title = '线宽 / 字号（细/中/粗）';
    toolbar.appendChild(wBtn);
    function paintWidthBtn() { wBtn.textContent = WIDTH_LABELS[widthIdx] || '中'; wBtn.style.fontSize = '12px'; }
    paintWidthBtn();
    // 文本型菜单项（数据仍走既有 data-cmd 派发，兼容原命令）
    function tbtn(cmd, label) {
      var b = document.createElement('button');
      b.className = 'tb-item'; b.dataset.cmd = cmd; b.textContent = label;
      return b;
    }
    // 折叠菜单：触发按钮（带 ▾）+ 下拉面板，面板是触发按钮的子节点（position:relative 锚定）
    function makeFly(cls, title, label, buildFn) {
      var trig = document.createElement('button');
      trig.className = 'tb-btn tb-fly ' + cls; trig.title = title;
      if (label) { var lb = document.createElement('span'); lb.className = 'tb-flylabel'; lb.textContent = label; trig.appendChild(lb); }
      var car = document.createElement('span'); car.className = 'tb-caret'; car.textContent = '▾'; trig.appendChild(car);
      var pop = document.createElement('div');
      pop.className = 'tb-pop'; pop.style.display = 'none';
      flyPops.push(pop);
      trig.appendChild(pop);
      trig._pop = pop;
      toolbar.appendChild(trig);
      buildFn(pop, trig);
      return trig;
    }
    toolbar.appendChild(sep());
    // 颜色：6 个色块收进「颜色 ▾」，触发按钮上放当前色点
    makeFly('tb-colorfly', '颜色', '', function (pop, trig) {
      var cur = document.createElement('span'); cur.className = 'tb-colorcur';
      cur.style.background = COLORS[0] || '#ff4d4f';
      trig.insertBefore(cur, trig.querySelector('.tb-caret'));
      colorTrigDot = cur;
      COLORS.forEach(function (c) {
        var b = document.createElement('button');
        b.className = 'tb-color'; b.style.background = c; b.dataset.color = c; b.title = '颜色';
        pop.appendChild(b);
      });
    });
    // 识别 / 翻译收进「识别 ▾」
    makeFly('tb-ocrfly', '文字识别 / 翻译', '识别', function (pop) {
      pop.appendChild(tbtn('ocr', '识别文字 (OCR)'));
      pop.appendChild(tbtn('ocrTrans', '翻译'));
    });
    // 保存 / 贴图 / 录屏收进「更多 ▾」
    makeFly('tb-morefly', '更多：保存 / 贴图 / 录屏', '更多', function (pop) {
      pop.appendChild(tbtn('save', '保存到本地'));
      pop.appendChild(tbtn('pin', '贴图 (P) · 钉到屏幕'));
      pop.appendChild(tbtn('record', '录屏 (G) · 就地把选区录成视频'));
    });
    toolbar.appendChild(sep());
    toolbar.appendChild(btn('ok', '确认 (Enter)'));
    toolbar.appendChild(btn('cancel', '取消 (Esc)'));
    COLORS[0] && (toolbar.querySelector('[data-color="' + COLORS[0] + '"]').classList.add('active'));
    // 阻断工具条上的鼠标事件外溢（否则点按钮会触发选区/标注/取消逻辑）
    // ★ 例外：正在拖工具条（tbDrag）时，mouseup 必须放行冒泡到 window，
    //   否则 tbDrag 收不到收尾 → 松手后工具条继续跟手「停不了」。
    ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'].forEach(function (ev) {
      toolbar.addEventListener(ev, function (e) {
        if (ev === 'mouseup' && tbDrag) return; // 拖拽中不吞 mouseup
        e.stopPropagation();
      });
    });
    toolbar.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    toolbar.addEventListener('click', function (e) {
      // 折叠菜单：只有点在「触发按钮本身」（不在下拉面板 .tb-pop 内）才切换展开/收起；
      // 点在面板里的菜单项 → 落到下面的命令派发（否则点项会被当成点触发、只收起菜单，命令不执行）。
      var inPop = e.target.closest('.tb-pop');
      var fly = e.target.closest('.tb-fly');
      if (fly && fly._pop && !inPop) {
        var wasOpen = fly._pop.style.display !== 'none';
        closeFlyouts();
        if (!wasOpen) { fly.classList.add('active'); fly._pop.style.display = 'block'; }
        return;
      }
      var t = e.target.closest('button'); if (!t) return;
      if (t.classList.contains('tool')) {
        tool = (tool === t.dataset.cmd) ? null : t.dataset.cmd;
        toolbar.querySelectorAll('.tool').forEach(function (x) { x.classList.toggle('active', x.dataset.cmd === tool); });
        if (tool === 'text') commitTextEdit(); // 切工具时收起文字编辑
      } else if (t.dataset.color) {
        color = t.dataset.color;
        toolbar.querySelectorAll('.tb-color').forEach(function (x) { x.classList.toggle('active', x === t); });
        if (colorTrigDot) colorTrigDot.style.background = color;
      } else if (t.dataset.cmd === 'undo') {
        doUndo();
      } else if (t.dataset.cmd === 'redo') {
        doRedo();
      } else if (t.dataset.cmd === 'width') {
        widthIdx = (widthIdx + 1) % WIDTHS.length;
        paintWidthBtn();
        showTip('线宽：' + (WIDTH_LABELS[widthIdx] || '中'), 1600);
      } else if (t.dataset.cmd === 'save') {
        save();
      } else if (t.dataset.cmd === 'pin') {
        doPin();
      } else if (t.dataset.cmd === 'record') {
        doRecord();
      } else if (t.dataset.cmd === 'ocr' || t.dataset.cmd === 'ocrTrans') {
        runOcr(t.dataset.cmd === 'ocrTrans');
      } else if (t.dataset.cmd === 'ok') {
        confirm();
      } else if (t.dataset.cmd === 'cancel') {
        cancel();
      }
      closeFlyouts(); // 选完动作/颜色后收起展开的菜单
    });
  }
  /** 工具条跟随选区：贴选区下方，靠底翻转，水平夹在屏内 */
  function positionToolbar() {
    if (!valid()) { toolbar.style.display = 'none'; return; }
    toolbar.style.display = 'inline-flex';
    if (toolbarMoved) return; // 用户手动拖过 → 保持其位置，不再吸附回选区边
    var tw = toolbar.offsetWidth || 380, th = toolbar.offsetHeight || 42;
    var x = Math.min(Math.max(6, sel.offsetLeft), window.innerWidth - tw - 6);
    var y = sel.offsetTop + sel.offsetHeight + 8;
    if (y + th > window.innerHeight - 4) y = sel.offsetTop - th - 8;
    toolbar.style.left = x + 'px';
    toolbar.style.top = Math.max(4, y) + 'px';
  }

  // ===== 渲染 =====
  function redraw() {
    ictx.clearRect(0, 0, ink.width, ink.height);
    ops.forEach(function (op) { renderOp(ictx, op); });
  }
  // ===== P2-2 撤销 / 重做（含序号计数回退） =====
  /** 新标注入栈：清空重做栈；序号类占用一个计数 */
  function pushOp(op) {
    ops.push(op);
    redoStack.length = 0;
  }
  function doUndo() {
    if (commitTextEdit()) { /* 只是收起文字编辑 */ return; }
    if (ops.length) {
      var op = ops.pop();
      if (op && op.type === 'number' && numberSeq > 0) numberSeq--;
      redoStack.push(op);
      redraw();
    } else if (batches.length) { ops = batches.pop(); redraw(); numberSeq = ops.filter(function (o) { return o.type === 'number'; }).length; showTip('已恢复上一批标注', 2000); }
  }
  function doRedo() {
    if (!redoStack.length) return;
    var op = redoStack.pop();
    ops.push(op);
    if (op && op.type === 'number') numberSeq++;
    redraw();
  }
  function renderOp(ctx, op) {
    var r = R();
    ctx.save();
    ctx.strokeStyle = op.color; ctx.fillStyle = op.color;
    ctx.lineWidth = (op.lw || 3) * r; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    var i;
    if (op.type === 'rect') {
      ctx.strokeRect(op.x, op.y, op.w, op.h);
    } else if (op.type === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(op.x + op.w / 2, op.y + op.h / 2, Math.abs(op.w / 2), Math.abs(op.h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (op.type === 'arrow') {
      var dx = op.w, dy = op.h, len = Math.sqrt(dx * dx + dy * dy) || 1;
      var ex = op.x + dx, ey = op.y + dy, head = Math.max(14 * r, len * 0.18);
      ctx.beginPath(); ctx.moveTo(op.x, op.y); ctx.lineTo(ex, ey); ctx.stroke();
      var ang = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - head * Math.cos(ang - 0.42), ey - head * Math.sin(ang - 0.42));
      ctx.lineTo(ex - head * Math.cos(ang + 0.42), ey - head * Math.sin(ang + 0.42));
      ctx.closePath(); ctx.fill();
    } else if (op.type === 'pen' || op.type === 'highlight') {
      // P2-2 荧光笔 = 半透明加粗的画笔轨迹
      if (op.type === 'highlight') ctx.globalAlpha = 0.4;
      ctx.beginPath();
      for (i = 0; i < op.points.length; i++) {
        if (i === 0) ctx.moveTo(op.points[i][0], op.points[i][1]);
        else ctx.lineTo(op.points[i][0], op.points[i][1]);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (op.type === 'mosaic') {
      var tile = Math.max(8, 12 * r);
      var ratio = mosaicRatio();
      for (i = 1; i < op.points.length; i++) {
        stampMosaic(ctx, op.points[i - 1], op.points[i], tile, ratio);
      }
      if (op.points.length === 1) stampMosaic(ctx, op.points[0], op.points[0], tile, ratio);
    } else if (op.type === 'text') {
      var fs = op.fs || 16;
      ctx.font = '500 ' + Math.round(fs * r) + 'px -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textBaseline = 'top';
      var lines = op.text.split('\n');
      for (i = 0; i < lines.length; i++) ctx.fillText(lines[i], op.x, op.y + i * (fs * 1.4) * r);
    } else if (op.type === 'number') {
      // P2-2 序号：实心圆 + 白色数字，落在点击处
      var nr = Math.round(11 * r);
      ctx.beginPath(); ctx.arc(op.x, op.y, nr, 0, Math.PI * 2);
      ctx.fillStyle = op.color; ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 ' + Math.round(14 * r) + 'px -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(op.n || 1), op.x, op.y + r);
    } else if (op.type === 'spotlight') {
      // P2-2 聚光灯：整幅压暗，只在框内留亮（destination-out 挖洞）。
      // 用超大矩形填充而非 ctx.canvas 尺寸：交互层（ink）与合成层（带 translate 的裁剪画布）都成立。
      var slx = Math.min(op.x, op.x + op.w), sly = Math.min(op.y, op.y + op.h);
      var slw = Math.abs(op.w), slh = Math.abs(op.h);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(-1e6, -1e6, 2e6, 2e6);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.ellipse(slx + slw / 2, sly + slh / 2, slw / 2, slh / 2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }
  /**
   * 设置马赛克底图。
   * @param img   可被 drawImage 的源（冻结帧 <img> / 合成用 Image）
   * @param spaceW/spaceH 底图对应的**坐标空间**尺寸（ops 用的物理像素空间），
   *                      两者不一致时按此比例换算源矩形（P0-7 的缩放兜底）
   */
  function setMosaicBase(img, spaceW, spaceH) {
    var usable = !!(img && (img.naturalWidth || img.width) && spaceW && spaceH);
    mosaicBase = usable ? img : null;
    mosaicSpace = usable ? { w: spaceW, h: spaceH } : null;
  }
  /** 底图像素 / 坐标空间 的比例；无底图或拿不到尺寸时按 1:1 */
  function mosaicRatio() {
    if (!mosaicBase || !mosaicSpace) return [1, 1];
    var nw = mosaicBase.naturalWidth || mosaicBase.width || mosaicSpace.w;
    var nh = mosaicBase.naturalHeight || mosaicBase.height || mosaicSpace.h;
    var sx = nw / mosaicSpace.w, sy = nh / mosaicSpace.h;
    return [sx > 0 && isFinite(sx) ? sx : 1, sy > 0 && isFinite(sy) ? sy : 1];
  }
  /**
   * 马赛克：沿线段每 tile/2 步取一块。
   * ★ P0-7（2026-12-14）：底图不再只在合成阶段存在 —— 冻结帧已经铺成 #freeze，
   *   框选期直接拿它当底图，画出来就是**成品同款**的像素化。
   *   旧行为是框选期画半透明灰块、确认后才变马赛克（所见非所得），
   *   用户无法判断遮没遮住关键信息。无冻结帧（P0-8 的降级态）时才退回灰块示意。
   */
  function stampMosaic(ctx, p1, p2, tile, ratio) {
    var kx = (ratio && ratio[0]) || 1, ky = (ratio && ratio[1]) || 1;
    var dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    var dist = Math.sqrt(dx * dx + dy * dy) || 1;
    var steps = Math.max(1, Math.ceil(dist / (tile / 2)));
    for (var s = 0; s <= steps; s++) {
      var x = p1[0] + dx * (s / steps), y = p1[1] + dy * (s / steps);
      if (mosaicBase) {
        ctx.drawImage(mosaicBase,
          (x - tile / 2) * kx, (y - tile / 2) * ky, tile * kx, tile * ky,
          x - tile / 2, y - tile / 2, tile, tile);
      } else {
        ctx.fillStyle = 'rgba(128, 128, 128, 0.55)';
        ctx.fillRect(x - tile / 2, y - tile / 2, tile, tile);
      }
    }
  }

  // ===== 确认 / 保存 / 取消 =====
  /** 确认：只交选区矩形，主进程 hide 遮罩后抓干净帧，页面在 onCompose 里裁剪+重绘标注 */
  function confirm() {
    if (editing) { commitTextEdit(); return; }
    if (!valid()) return;
    hideHover();
    window.snipAPI.confirm({
      x: sel.offsetLeft, y: sel.offsetTop,
      width: sel.offsetWidth, height: sel.offsetHeight
    });
  }
  /** 保存到本地：同样走主进程合成管线；保存后框选窗恢复，可继续编辑 */
  function save() {
    if (editing) commitTextEdit();
    if (!valid()) return;
    showTip('正在保存…', 60000);
    window.snipAPI.save({
      x: sel.offsetLeft, y: sel.offsetTop,
      width: sel.offsetWidth, height: sel.offsetHeight
    });
  }
  /** 贴图（P1，2026-12-14）：把当前选区（含标注）钉到屏幕。走同一套合成管线，
   *  框选窗不结算、贴图后恢复显示以便继续编辑（与 save 同构）。 */
  function doPin() {
    if (editing) commitTextEdit();
    if (!valid()) return;
    if (!window.snipAPI.pin) { showTip('当前版本不支持贴图', 2400); return; }
    hideHover();
    showTip('正在贴图…', 60000);
    window.snipAPI.pin(selRect());
  }
  /** P2-1 就地录屏（G）：把当前选区交给录屏管线，不再另起一次框选。 */
  function doRecord() {
    if (editing) commitTextEdit();
    if (!valid()) return;
    if (!window.snipAPI.record) { showTip('当前版本不支持就地录屏', 2400); return; }
    hideHover();
    window.snipAPI.record(selRect());
  }
  /** P2-1 仅复制到剪贴板（Shift+C）：合成成品图 → 主进程写剪贴板并结束，不塞输入框。 */
  function doCopy() {
    if (editing) commitTextEdit();
    if (!valid()) return;
    if (!window.snipAPI.copy) { confirm(); return; } // 旧主进程无 copy：退化为确认（确认也已写剪贴板）
    hideHover();
    showTip('正在复制…', 60000);
    window.snipAPI.copy(selRect());
  }
  /** 选中区域（逻辑像素）—— 确认/保存/OCR 共用 */
  function selRect() {
    return { x: sel.offsetLeft, y: sel.offsetTop, width: sel.offsetWidth, height: sel.offsetHeight };
  }

  /** OCR：识别文字 / 翻译（翻译=就地图片翻译，结果覆盖在选区图层上，不进会话） */
  function runOcr(translate) {
    if (editing) commitTextEdit();
    if (!valid()) return;
    if (!window.snipAPI.ocr) { showTip('当前版本不支持 OCR', 2400); return; }
    hideHover();
    showLoading(translate ? '正在翻译…' : '正在识别文字…');
    window.snipAPI.ocr(selRect(), !!translate);
    // 看门狗：主进程侧会话已结束/异常时也要给用户结尾，不能一直停在"正在识别…"。
    // ★ P0-2（2026-12-14）：口径必须比主进程慢。此前页面 20s 就报「OCR 超时」，
    //   而主进程给服务端 45s（main.cjs ocrImageDataUrl）——**识别其实成功了，
    //   用户看到的是失败**，这是最伤信任的一类 bug。改成 48s 纯兜底，并在结果回发时清掉。
    if (runOcr._t) clearTimeout(runOcr._t);
    runOcr._t = setTimeout(function () {
      runOcr._t = null;
      var l = document.getElementById('ocrLoading');
      if (l && l.style.display !== 'none') {
        hideLoading();
        showTip('OCR 超时或截图会话已结束，请重新截图', 3200);
      }
    }, 48000);
  }

  /** 识别结果面板：可编辑、复制、直接翻译；识别到表格时多一个「复制为表格」（P0-3）；
   *  识别到二维码时列出内容并给「复制 / 打开」（P3-3，对标 PixPin）。 */
  // ===== 图片翻译：图层覆盖绘制（2026-12-14，对标微信「翻译」就地覆盖）=====
  function ensureTransLayer() {
    var c = document.getElementById('transLayer');
    if (!c) { c = document.createElement('canvas'); c.id = 'transLayer'; document.body.appendChild(c); }
    return c;
  }
  function clearTranslation() {
    var c = document.getElementById('transLayer');
    if (!c) return;
    c.style.display = 'none';
    try { var x = c.getContext('2d'); if (x) x.clearRect(0, 0, c.width, c.height); } catch {}
  }
  function roundRect(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === 'function') { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  /** translated: [{text, translation, nx, ny, nw, nh}]（nx..nh 为选区内归一化框，缺则整段贴顶部） */
  function renderTranslation(translated) {
    if (!valid() || !Array.isArray(translated) || !translated.length) return;
    var c = ensureTransLayer();
    var W = sel.offsetWidth, H = sel.offsetHeight, ratio = R();
    c.width = Math.max(1, Math.round(W * ratio)); c.height = Math.max(1, Math.round(H * ratio));
    c.style.width = W + 'px'; c.style.height = H + 'px';
    c.style.left = sel.offsetLeft + 'px'; c.style.top = sel.offsetTop + 'px';
    c.style.display = 'block';
    var ctx = c.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var samp = document.createElement('canvas'); samp.width = 1; samp.height = 1;
    var sctx = samp.getContext('2d', { willReadFrequently: true });
    var fx = sel.offsetLeft * ratio, fy = sel.offsetTop * ratio;
    translated.forEach(function (it) {
      var tr = String((it && it.translation) || '').trim(); if (!tr) return;
      var hasBox = it.nw > 0 && it.nh > 0;
      var lx, ly, lw, lh;
      if (hasBox) { lx = it.nx * W; ly = it.ny * H; lw = Math.max(24, it.nw * W); lh = Math.max(12, it.nh * H); }
      else { lx = 8; ly = 8; lw = Math.max(60, W - 16); lh = Math.min(Math.max(24, H - 16), 44); }
      var bg = 'rgba(255,255,255,0.95)', fg = '#111';
      if (hasBox && freezeEl && freezeEl.complete && freezeEl.naturalWidth) {
        try {
          sctx.clearRect(0, 0, 1, 1);
          sctx.drawImage(freezeEl, fx + lx * ratio, fy + ly * ratio, Math.max(1, lw * ratio), Math.max(1, lh * ratio), 0, 0, 1, 1);
          var d = sctx.getImageData(0, 0, 1, 1).data;
          var lum = d[0] * 0.299 + d[1] * 0.587 + d[2] * 0.114;
          bg = 'rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')';
          fg = lum > 140 ? '#111' : '#fff';
        } catch (e) { /* 采样失败用默认白底深字 */ }
      }
      var pad = 2;
      ctx.fillStyle = bg; roundRect(ctx, lx - pad, ly - pad, lw + pad * 2, lh + pad * 2, 3); ctx.fill();
      var fs = Math.max(11, Math.min(lh * 0.82, 26));
      ctx.fillStyle = fg; ctx.textBaseline = 'middle';
      ctx.font = fs + 'px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif';
      while (ctx.measureText(tr).width > lw && fs > 8) { fs -= 1; ctx.font = fs + 'px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif'; }
      ctx.fillText(tr, lx, ly + lh / 2, lw);
    });
  }

  function showOcrPanel(text, table, qr, translated) {
    var old = document.getElementById('ocrPanel');
    if (old) old.remove();
    var p = document.createElement('div');
    p.id = 'ocrPanel';
    var head = document.createElement('div'); head.className = 'ocr-head';
    var title = document.createElement('span'); title.textContent = translated && translated.length ? '图片翻译' : '识别结果';
    var close = document.createElement('button'); close.className = 'ocr-x'; close.textContent = '×'; close.title = '关闭';
    close.onclick = function () { p.remove(); };
    head.appendChild(title); head.appendChild(close);
    var ta = document.createElement('textarea'); ta.value = text; ta.spellcheck = false;
    // ★ 图片翻译：译文区（图层覆盖的同时，给一份可复制的纯文本）
    var transTa = document.createElement('textarea'); transTa.id = 'ocrTransTa'; transTa.spellcheck = false; transTa.placeholder = '译文';
    var transWrap = document.createElement('div'); transWrap.className = 'ocr-trans';
    if (Array.isArray(translated) && translated.length) {
      transTa.value = translated.map(function (it) { return String(it.translation || '').trim(); }).filter(Boolean).join('\n');
      transWrap.appendChild(transTa);
    } else {
      transWrap.style.display = 'none';
    }
    var bar = document.createElement('div'); bar.className = 'ocr-bar';
    function mk(label, fn) { var b = document.createElement('button'); b.className = 'ocr-btn'; b.textContent = label; b.onclick = fn; return b; }
    bar.appendChild(mk('复制文字', function () { window.snipAPI.copyText(ta.value); showTip('已复制识别文字', 1800); }));
    if (transWrap.style.display !== 'none') {
      bar.appendChild(mk('复制译文', function () { window.snipAPI.copyText(transTa.value); showTip('已复制译文', 1800); }));
    }
    if (table) {
      bar.appendChild(mk('复制为表格', function () {
        window.snipAPI.copyText(table);
        showTip('已复制为 Markdown 表格', 1800);
      }));
    }
    bar.appendChild(mk('翻译', function () {
      showTip('正在翻译…', 30000);
      transWrap.style.display = 'block'; transTa.value = '正在翻译…';
      window.snipAPI.translateText(ta.value);
    }));
    bar.appendChild(mk('关闭', function () { p.remove(); }));
    p.appendChild(head); p.appendChild(ta); p.appendChild(transWrap);
    // ★ P3-3：二维码区块。逐条列出解码内容，给「复制 / 打开」。非 http(s) 隐藏「打开」。
    var qrList = Array.isArray(qr) ? qr.filter(function (q) { return q && String(q.text || '').trim(); }) : [];
    if (qrList.length) {
      var box = document.createElement('div'); box.className = 'ocr-qr';
      var cap = document.createElement('div'); cap.className = 'ocr-qr-cap';
      cap.textContent = '二维码 ' + qrList.length + ' 个';
      box.appendChild(cap);
      qrList.forEach(function (q) {
        var t = String(q.text || '').trim();
        var row = document.createElement('div'); row.className = 'ocr-qr-row';
        var val = document.createElement('span'); val.className = 'ocr-qr-val'; val.textContent = t; val.title = t;
        row.appendChild(val);
        row.appendChild(mk('复制', function () { window.snipAPI.copyText(t); showTip('已复制二维码内容', 1800); }));
        if (/^https?:\/\//i.test(t) && window.snipAPI.openUrl) {
          row.appendChild(mk('打开', function () { window.snipAPI.openUrl(t); }));
        }
        box.appendChild(row);
      });
      p.appendChild(box);
    }
    p.appendChild(bar);
    document.body.appendChild(p);
    var w = 420;
    p.style.width = w + 'px';
    p.style.left = Math.max(8, Math.min(sel.offsetLeft, window.innerWidth - w - 8)) + 'px';
    p.style.top = Math.min(Math.max(8, sel.offsetTop + sel.offsetHeight + 8), window.innerHeight - 320) + 'px';
  }

  /** 工具条上方的轻提示，duration 毫秒后自动消失 */
  function showTip(text, duration) {
    var t = document.getElementById('saveTip');
    if (!t) {
      t = document.createElement('div');
      t.id = 'saveTip';
      t.style.cssText = 'position:absolute;z-index:15;background:rgba(24,24,27,0.95);color:#e5e7eb;' +
        'font:12px/1.4 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;padding:7px 12px;' +
        'border-radius:8px;pointer-events:none;white-space:nowrap;max-width:70vw;overflow:hidden;' +
        'text-overflow:ellipsis;display:none;';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.style.display = 'block';
    var tw = toolbar.offsetWidth || 380;
    t.style.left = Math.min(Math.max(6, parseFloat(toolbar.style.left) || sel.offsetLeft), window.innerWidth - tw - 6) + 'px';
    t.style.top = (Math.max(4, parseFloat(toolbar.style.top) || sel.offsetTop) - 32) + 'px';
    if (t._timer) clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.style.display = 'none'; }, duration || 1800);
    return t;
  }
  /**
   * 顶部居中的一次性醒目提示（不依赖选区/工具条位置）。
   * 用于「会话还没框选就需要让用户知道」的场景（如 P0-8 冻结帧缺失）。
   */
  function showNotice(text, duration) {
    var n = document.getElementById('snipNotice');
    if (!n) {
      n = document.createElement('div');
      n.id = 'snipNotice';
      n.style.cssText = 'position:absolute;top:58px;left:50%;transform:translateX(-50%);z-index:20;' +
        'background:rgba(180,83,9,0.94);color:#fff;font:12.5px/1.5 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;' +
        'padding:8px 14px;border-radius:8px;pointer-events:none;max-width:78vw;display:none;';
      document.body.appendChild(n);
    }
    n.textContent = text;
    n.style.display = 'block';
    if (n._timer) clearTimeout(n._timer);
    n._timer = setTimeout(function () { n.style.display = 'none'; }, duration || 4200);
  }
  function cancel() { window.snipAPI.cancel(); }

  // ===== 文字标注 =====
  function openTextEdit(lx, ly) {
    editing = true;
    textEdit.value = '';
    textEdit.style.display = 'block';
    textEdit.style.left = lx + 'px';
    textEdit.style.top = ly + 'px';
    textEdit.style.color = color;
    setTimeout(function () { textEdit.focus(); }, 0);
  }
  /** 提交文字编辑，返回是否确实在编辑状态 */
  function commitTextEdit() {
    if (!editing) return false;
    editing = false;
    textEdit.style.display = 'none';
    var text = textEdit.value.replace(/\s+$/, '');
    if (text) {
      var fsMap = [14, 18, 26];
      pushOp({ type: 'text', x: parseFloat(textEdit.dataset.px) * R(), y: parseFloat(textEdit.dataset.py) * R(), text: text, color: textEdit.style.color, fs: fsMap[widthIdx] || 18 });
      redraw();
    }
    return true;
  }
  textEdit.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitTextEdit(); }
    else if (e.key === 'Escape') { e.preventDefault(); editing = false; textEdit.style.display = 'none'; }
  });

  // ===== 鼠标主逻辑 =====
  document.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    if (editing) { editing = false; textEdit.style.display = 'none'; return; }
    cancel();
  });
  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    hideHint(); // ★ 一开始操作就收起提示条，不再挡画面
    closeFlyouts(); // 点画布（选区/重绘）时收起展开的折叠菜单
    if (editing) { commitTextEdit(); return; }
    hideHover();
    movedSinceDown = false;
    grabX = e.clientX; grabY = e.clientY;
    // 1. 手柄：8 向调整选区大小（比标注工具优先）
    if (valid() && e.target && e.target.classList && e.target.classList.contains('handle')) {
      mode = 'resize'; resizeDir = e.target.dataset.dir;
      grabRect = { left: sel.offsetLeft, top: sel.offsetTop, width: sel.offsetWidth, height: sel.offsetHeight };
      toolbar.style.display = 'none';
      return;
    }
    // 2. 选区内（未选标注工具）：按住拖动 = 移动选区（微信式），单击不再误确认
    if (valid() && !tool &&
        e.clientX >= sel.offsetLeft && e.clientX <= sel.offsetLeft + sel.offsetWidth &&
        e.clientY >= sel.offsetTop && e.clientY <= sel.offsetTop + sel.offsetHeight) {
      mode = 'move';
      grabRect = { left: sel.offsetLeft, top: sel.offsetTop, width: sel.offsetWidth, height: sel.offsetHeight };
      document.body.style.cursor = 'move';
      toolbar.style.display = 'none';
      return;
    }
    mode = null;
    document.body.style.cursor = '';
    // 双击的第二下按下不重置选区，让随后的 dblclick 完成确认
    if (valid() && Date.now() - lastUpAt < 350) return;
    var r = R();
    // 已选工具且按在选区内 → 开始标注；否则（含未选工具）走选区拖拽
    if (tool && hasSel && insideSel(e.clientX, e.clientY)) {
      if (tool === 'text' || tool === 'number') return; // 文字/序号在 mouseup 的单击里落点
      annotate = { type: tool, points: [[e.clientX * r, e.clientY * r]], color: color, lw: tool === 'highlight' ? curLw() * 2 : curLw() };
      if (tool === 'rect' || tool === 'ellipse' || tool === 'arrow' || tool === 'spotlight') {
        annotate.x = e.clientX * r; annotate.y = e.clientY * r; annotate.w = 0; annotate.h = 0;
      }
      return;
    }
    // 选区外重新框选：旧标注进快照（P0-6），撤销可整批找回
    dragging = true; hasSel = false;
    if (ops.length) snapshotOps();
    toolbarMoved = false; // 新选区 → 工具条重新吸附到选区边（除非用户再次拖动）
    startX = e.clientX; startY = e.clientY;
    showSel(startX, startY, 0, 0);
  });
  window.addEventListener('mousemove', function (e) {
    lastCursor.x = e.clientX; lastCursor.y = e.clientY; // P3-1：Tab 取控件时要用光标位
    // 拖工具条：自由移动整条到光标处（钳在屏内），优先于选区/标注逻辑
    if (tbDrag) {
      var tw = toolbar.offsetWidth || 380, th = toolbar.offsetHeight || 42;
      var nx = Math.min(Math.max(4, e.clientX - tbDrag.dx), window.innerWidth - tw - 4);
      var ny = Math.min(Math.max(4, e.clientY - tbDrag.dy), window.innerHeight - th - 4);
      toolbar.style.left = nx + 'px'; toolbar.style.top = ny + 'px';
      return;
    }
    // 选区移动（微信式：按住选区内拖动平移选区，标注跟手）
    if (mode === 'move' && grabRect) {
      hideMagnifier();
      var mdx = e.clientX - grabX, mdy = e.clientY - grabY;
      var nl = Math.min(Math.max(0, grabRect.left + mdx), window.innerWidth - grabRect.width);
      var nt = Math.min(Math.max(0, grabRect.top + mdy), window.innerHeight - grabRect.height);
      showSel(nl, nt, grabRect.width, grabRect.height);
      inkTransform(0, 0, 1, 1, nl - grabRect.left, nt - grabRect.top);
      return;
    }
    // 选区 8 向缩放：锚住不动的那条边，ink 层做等比预览
    if (mode === 'resize' && grabRect) {
      hideMagnifier();
      var g = grabRect;
      var dxr = e.clientX - grabX, dyr = e.clientY - grabY;
      var l = g.left, t = g.top, w = g.width, h = g.height;
      if (resizeDir.indexOf('w') >= 0) l = g.left + dxr;
      if (resizeDir.indexOf('e') >= 0) w = g.width + dxr;
      if (resizeDir.indexOf('n') >= 0) t = g.top + dyr;
      if (resizeDir.indexOf('s') >= 0) h = g.height + dyr;
      if (w < 2) { l = l + w - 2; w = 2; }
      if (h < 2) { t = t + h - 2; h = 2; }
      if (l < 0) { w += l; l = 0; }
      if (t < 0) { h += t; t = 0; }
      if (l + w > window.innerWidth) w = window.innerWidth - l;
      if (t + h > window.innerHeight) h = window.innerHeight - t;
      showSel(l, t, Math.max(2, w), Math.max(2, h));
      // 变换锚点 = 不动的对角/对边（CSS 逻辑像素；比例逻辑/物理一致）
      var ox = resizeDir.indexOf('w') >= 0 ? g.left + g.width : g.left;
      var oy = resizeDir.indexOf('n') >= 0 ? g.top + g.height : g.top;
      inkTransform(ox, oy, sel.offsetWidth / g.width, sel.offsetHeight / g.height, 0, 0);
      return;
    }
    if (dragging) {
      var x = Math.min(startX, e.clientX), y = Math.min(startY, e.clientY);
      var w = Math.abs(e.clientX - startX), h = Math.abs(e.clientY - startY);
      if (w * h > 36) movedSinceDown = true; // 超过 ~6px 的位移才算真拖拽（排除手抖）
      showSel(x, y, w, h);
      updateMagnifier(e.clientX, e.clientY);
      return;
    }
    if (!annotate) {
      // 空闲态：hover 微信式窗口识别 + 暗幕切换（有选区时选区优先，不再高亮窗口）
      if (!editing && !valid()) {
        var hw = hitWindow(winRects, e.clientX, e.clientY);
        if (hw) { if (hw !== hoverWin) { hoverWin = hw; } showHover(hw); setDim(false); }
        else { hoverWin = null; hideHover(); setDim(true); }
      } else if (hoverWin) { hoverWin = null; hideHover(); }
      updateMagnifier(e.clientX, e.clientY);
      return;
    }
    var r = R();
    var px = e.clientX * r, py = e.clientY * r;
    hideMagnifier();
    if (annotate.type === 'pen' || annotate.type === 'mosaic' || annotate.type === 'highlight') {
      annotate.points.push([px, py]);
    } else {
      annotate.w = px - annotate.x; annotate.h = py - annotate.y;
    }
    // 实时预览画在 preview 层，提交时才落到 ink 层
    pctx.clearRect(0, 0, preview.width, preview.height);
    renderOp(pctx, annotate);
  });
  window.addEventListener('blur', function () {
    // 拖拽途中窗口失焦（切到别的应用）兜底收尾，避免工具条卡在跟手状态
    if (tbDrag) { tbDrag = null; document.body.style.cursor = ''; }
  });
  window.addEventListener('mouseup', function (e) {
    // 结束拖工具条：光标复位，工具条停在用户放下的位置（toolbarMoved 已置位，不再吸附）
    if (tbDrag) { tbDrag = null; document.body.style.cursor = ''; return; }
    if (mode === 'move' || mode === 'resize') {
      var r = R();
      if (mode === 'move') {
        translateOps((sel.offsetLeft - grabRect.left) * r, (sel.offsetTop - grabRect.top) * r);
      } else {
        var sx = sel.offsetWidth / grabRect.width, sy = sel.offsetHeight / grabRect.height;
        var ox = resizeDir.indexOf('w') >= 0 ? grabRect.left + grabRect.width : grabRect.left;
        var oy = resizeDir.indexOf('n') >= 0 ? grabRect.top + grabRect.height : grabRect.top;
        scaleOps(ox * r, oy * r, sx, sy);
      }
      ink.style.transform = ''; ink.style.transformOrigin = '';
      mode = null; grabRect = null; lastUpAt = Date.now();
      document.body.style.cursor = '';
      redraw();
      positionToolbar();
      return;
    }
    if (dragging) {
      dragging = false; lastUpAt = Date.now();
      var w = Math.abs(e.clientX - startX), h = Math.abs(e.clientY - startY);
      // 按下后没怎么动：单击选中光标下的整窗（微信式窗口识别），无窗则清掉误触小框
      if (!movedSinceDown) {
        // ★ P3-1：按住 Alt 单击 = 吸附光标处的控件（而非整窗）
        if (e.altKey && window.snipAPI && window.snipAPI.elementAt) {
          snapElementAt(e.clientX, e.clientY);
          clearSel(); // 先清误触小框，吸附结果稍后异步覆盖选区
          return;
        }
        var target = hitWindow(winRects, e.clientX, e.clientY);
        if (target && (target.width > 40 || target.height > 40)) {
          // 选整窗：选区即窗口矩形（clip 到屏幕内）
          applyWholeRect(target);
          return;
        }
        clearSel();
        return;
      }
      // 真拖拽：常规选区完成
      if (!valid()) clearSel();
      else positionToolbar();
      return;
    }
    if (annotate) {
      var isStroke = annotate.type === 'pen' || annotate.type === 'mosaic' || annotate.type === 'highlight';
      if (isStroke) {
        annotate.points.push([e.clientX * R(), e.clientY * R()]);
      }
      // 形状类：单击（几乎零尺寸）不入栈，免得撤销一整次才能清掉误触
      var zeroShape = !isStroke && Math.abs(annotate.w) + Math.abs(annotate.h) < 6;
      if (!zeroShape) pushOp(annotate);
      annotate = null;
      pctx.clearRect(0, 0, preview.width, preview.height);
      redraw();
      return;
    }
    // 序号工具（P2-2）：单击落点，自动递增
    if (tool === 'number' && hasSel && insideSel(e.clientX, e.clientY)) {
      var rr = R();
      numberSeq++;
      pushOp({ type: 'number', x: e.clientX * rr, y: e.clientY * rr, n: numberSeq, color: color });
      redraw();
      return;
    }
    // 文字工具：单击选区内空白处开启编辑框
    if (tool === 'text' && hasSel && insideSel(e.clientX, e.clientY)) {
      textEdit.dataset.px = String(e.clientX);
      textEdit.dataset.py = String(e.clientY);
      openTextEdit(e.clientX, e.clientY);
    }
  });
  document.addEventListener('dblclick', function () { if (!editing && !tool && valid()) confirm(); });
  window.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      var k = String(e.key || '').toLowerCase();
      // P2-2：Ctrl+Z 撤销 / Ctrl+Y 或 Ctrl+Shift+Z 重做（文字编辑框内的原生撤销由 textEdit 自行处理）
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
      if (k === 'y') { e.preventDefault(); doRedo(); return; }
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (editing) { editing = false; textEdit.style.display = 'none'; return; }
      cancel();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      confirm();
    } else if ((e.key === 'P' || e.key === 'p') && !e.ctrlKey && !e.metaKey && !e.altKey && !editing && valid()) {
      // P1 贴图：对标 PixPin，选区确定后按 P 就地钉屏
      e.preventDefault();
      doPin();
    } else if ((e.key === 'G' || e.key === 'g') && !e.ctrlKey && !e.metaKey && !e.altKey && !editing && valid()) {
      // P2-1 就地录屏：复用当前选区直接开录
      e.preventDefault();
      doRecord();
    } else if ((e.key === 'C' || e.key === 'c') && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !editing && valid()) {
      // P2-1 仅复制到剪贴板（Shift+C）
      e.preventDefault();
      doCopy();
    } else if ((e.key === 'C' || e.key === 'c') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !editing && magHex) {
      // P3-2 取色：光标处有冻结帧色值时，按 C 复制 HEX（不需要已有选区）
      e.preventDefault();
      window.snipAPI.copyText(magHex.toUpperCase());
      showTip('已复制颜色 ' + magHex.toUpperCase(), 1800);
    } else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !editing) {
      // ★ P3-1 控件吸附：Tab 把光标处 UI 元素设为选区（对标 PixPin）
      e.preventDefault();
      snapElementAt(lastCursor.x, lastCursor.y);
    }
  });

  // ===== 初始化（透明实时遮罩：无冻结图，状态重置完即回报 ready）=====
  winHi = document.getElementById('winHi');
  winTitle = document.getElementById('winTitle');
  ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'].forEach(function (dir) {
    var h = document.createElement('div');
    h.className = 'handle'; h.dataset.dir = dir;
    document.body.appendChild(h);
    handles.push(h);
  });

  var lastWinW = Math.max(1, window.innerWidth), lastWinH = Math.max(1, window.innerHeight);
  var lastPhysW = 0, lastPhysH = 0;

  /** 画布与窗口物理分辨率对齐（显示器切换 / setBounds 后由 resize 触发重设） */
  function syncCanvas() {
    var w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight), r = R();
    ink.width = Math.round(w * r); ink.height = Math.round(h * r);
    preview.width = ink.width; preview.height = ink.height;
    // P0-5：记下本轮尺寸，供下一次 resize 计算重映射比例
    lastWinW = w; lastWinH = h; lastPhysW = ink.width; lastPhysH = ink.height;
    refreshMosaicBase();
    redraw();
  }
  /**
   * P0-5（2026-12-14）：换屏 / DPI 变化**不再清空一切**。
   * 旧逻辑 resize 直接 clearSel()：把框选窗挪到另一块屏、或系统改了缩放比例，
   * 选区和已画标注全丢（用户实报「一切走就没了」）。现在按新旧尺寸做比例重映射
   * —— 逻辑坐标按窗口尺寸换算、标注物理坐标按画布物理尺寸换算（含 DPI 变化）；
   * 只有在拿不到有效比例时才复位。
   */
  window.addEventListener('resize', function () {
    var oldWinW = lastWinW, oldWinH = lastWinH;
    var oldPhysW = lastPhysW || Math.round(oldWinW * R()), oldPhysH = lastPhysH || Math.round(oldWinH * R());
    var hadSel = hasSel, hadOps = ops.length > 0;
    syncCanvas();
    var newWinW = lastWinW, newWinH = lastWinH;
    var newPhysW = ink.width || newWinW, newPhysH = ink.height || newWinH;
    var lx = newWinW / oldWinW, ly = newWinH / oldWinH;
    var sx = newPhysW / oldPhysW, sy = newPhysH / oldPhysH;
    var usable = lx > 0 && ly > 0 && isFinite(lx) && isFinite(ly) && sx > 0 && sy > 0 && isFinite(sx) && isFinite(sy);
    if (!usable || (!hadSel && !hadOps)) {
      if (hadSel || hadOps) clearSel();
      return;
    }
    if (hadSel) {
      var L = Math.min(Math.max(0, sel.offsetLeft * lx), Math.max(0, newWinW - 2));
      var T = Math.min(Math.max(0, sel.offsetTop * ly), Math.max(0, newWinH - 2));
      var W = Math.max(2, Math.min(sel.offsetWidth * lx, newWinW - L));
      var H = Math.max(2, Math.min(sel.offsetHeight * ly, newWinH - T));
      showSel(L, T, W, H);
    }
    if (hadOps) scaleOps(0, 0, sx, sy);
    redraw();
    if (hadSel) positionToolbar();
  });

  /** 单轮会话初始化：清掉上一轮的选区/标注/高亮/文字编辑/手柄残留 → 回报 ready */
  function resetSession() {
    tool = null; annotate = null; editing = false; hoverWin = null;
    dragging = false; hasSel = false; mode = null; grabRect = null;
    ops = []; batches = []; redoStack.length = 0; numberSeq = 0; sel.style.display = 'none'; badge.style.display = 'none';
    hideMagnifier();
    toolbar.style.display = 'none';
    handles.forEach(function (h) { h.style.display = 'none'; });
    if (winHi) winHi.style.display = 'none';
    if (winTitle) winTitle.style.display = 'none';
    textEdit.style.display = 'none';
    document.body.style.cursor = '';
    hideLoading(); closeFlyouts(); clearTranslation(); // 新会话：清掉残留的加载动画/折叠菜单/翻译覆盖层
    ink.style.transform = ''; ink.style.transformOrigin = '';
    syncCanvas();
    refreshWindows();
    setDim(true);
    showHint(); // ★ 2026-12-14：提示条短暂显示后自动淡出（旧版全程常驻，挡住屏幕顶部截不到东西）
    // 就绪回报：主进程收到后才 show 框选窗（无黑屏时序的关键帧）
    window.snipAPI.ready();
  }
  /** 提示条：本轮进入时显示，几秒后自动淡出；任何操作（mousedown）立即收起，不再挡画面 */
  var hintTimer = 0;
  function showHint() {
    if (!hint) return;
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
    hint.style.transition = 'none';
    hint.style.opacity = '1';
    hint.style.display = 'block';
    hintTimer = setTimeout(hideHint, 4200);
  }
  function hideHint() {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
    if (!hint) return;
    hint.style.transition = 'opacity .25s ease';
    hint.style.opacity = '0';
    // 淡出后彻底摘掉，避免它仍占命中区（虽然 pointer-events:none，但视觉上先清干净更稳）
    setTimeout(function () { if (hint && hint.style.opacity === '0') hint.style.display = 'none'; }, 260);
  }

  buildToolbar();
  if (window.snipAPI.onNewSession) window.snipAPI.onNewSession(resetSession);

  // ===== 冻结帧背景（2026-10-24）=====
  // 为什么需要：遮罩一出现就会抢鼠标/焦点，页面上的 hover 弹窗、下拉、输入法候选随即消失
  // （用户实报「hover 的弹窗微信截图能出来，我们截图会消失」）。主进程在亮窗前抓好一帧发来，
  // 这里铺成最底层背景：框选、裁剪都以它为准，所见即所得。
  // z-index 0 在暗幕(1)/标注层(2,3)/选区阴影(10) 之下 —— 「挖洞」逻辑不变，只是洞后从实时屏幕
  // 变成了这一帧静态图。
  var freezeEl = document.createElement('img');
  freezeEl.id = 'freeze';
  freezeEl.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:0;display:none;object-fit:fill;pointer-events:none;';
  document.body.appendChild(freezeEl);
  // 冻结帧一旦可用就同时成为马赛克的框选期底图（P0-7）；加载完成后重绘一次，
  // 否则先画的灰块不会自动变成像素块。
  freezeEl.addEventListener('load', function () {
    setMosaicBase(freezeEl, ink.width, ink.height);
    redraw();
  });
  if (window.snipAPI.onFreeze) {
    window.snipAPI.onFreeze(function (info) {
      if (info && info.frameUrl) {
        freezeEl.src = info.frameUrl;
        freezeEl.style.display = 'block';
      } else {
        freezeEl.removeAttribute('src');
        freezeEl.style.display = 'none';
        setMosaicBase(null, 0, 0);
        // ★ P0-8（2026-12-14）：抓不到冻结帧时以前完全静默 —— 框选看到实时屏幕，
        //   成品却按确认那一刻抓帧，动画/弹窗会错位，用户只觉得「截出来不对」。
        //   现在明确告知这一轮没有冻结（老主进程不带 frozen 字段时按同样条件判定）。
        if (info && info.frozen === false) {
          showNotice('画面未能冻结：成图以「确认那一刻」的屏幕为准，动态内容可能与你框选时不同', 5200);
        }
      }
    });
  }

  /** 按「当前冻结帧 + 当前画布尺寸」刷新马赛克底图（P0-7）。无冻结帧 → 回灰块示意。 */
  function refreshMosaicBase() {
    if (freezeEl && freezeEl.style.display !== 'none' && (freezeEl.naturalWidth || 0) > 0 && ink.width > 0) {
      setMosaicBase(freezeEl, ink.width, ink.height);
    } else {
      setMosaicBase(null, 0, 0);
    }
  }

  // ===== P3-2（2026-12-14）放大镜 / 取色：对标 PixPin 光标处实时 RGB/HEX =====
  // 仅在冻结帧可用时工作（实时屏幕无法在本页读像素）。取景用 drawImage 放大，
  // 取色用 getImageData 读中心像素；万一画布被 taint 读不到，只隐藏色值、取景照常。
  var MAG_SIZE = 108;   // 取景盒边长（CSS 像素）
  var MAG_SPAN = 11;    // 取景覆盖的原图像素半径（含中心），越小放得越大
  var magHex = '';      // 当前光标处 HEX（供 C 复制）
  var magCanvas = document.createElement('canvas');
  magCanvas.width = MAG_SIZE; magCanvas.height = MAG_SIZE;
  var magCtx = magCanvas.getContext('2d', { willReadFrequently: true });
  var magEl = document.createElement('div');
  magEl.id = 'magnifier';
  magEl.style.cssText = 'position:absolute;z-index:20;display:none;pointer-events:none;' +
    'border:1px solid rgba(255,255,255,0.85);border-radius:6px;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,0.45);' +
    'width:' + MAG_SIZE + 'px;height:' + MAG_SIZE + 'px;';
  var magImg = magCanvas.cloneNode(false); magImg.width = MAG_SIZE; magImg.height = MAG_SIZE;
  magEl.appendChild(magCanvas);
  magEl.style.background = '#000';
  var magInfo = document.createElement('div');
  magInfo.style.cssText = 'position:absolute;left:0;right:0;bottom:0;background:rgba(24,24,27,0.92);color:#e5e7eb;' +
    "font:11px/1.5 -apple-system,'Segoe UI','Microsoft YaHei',sans-serif;padding:2px 6px;white-space:nowrap;";
  magInfo.textContent = '取色';
  magEl.appendChild(magInfo);
  document.body.appendChild(magEl);

  function freezeReady() { return freezeEl.style.display !== 'none' && (freezeEl.naturalWidth || 0) > 0; }
  function hex2(n) { var s = (n & 255).toString(16); return s.length < 2 ? '0' + s : s; }
  function updateMagnifier(clientX, clientY) {
    if (!freezeReady() || annotate || tool || editing) { hideMagnifier(); return; }
    var fx = clientX * (freezeEl.naturalWidth / Math.max(1, window.innerWidth));
    var fy = clientY * (freezeEl.naturalHeight / Math.max(1, window.innerHeight));
    var dpr = R();
    fx *= 1; fy *= 1; // 已经是冻结帧物理坐标
    // 取景：以光标为中心 MAG_SPAN 半径，放大铺满 MAG_SIZE
    var sSpan = MAG_SPAN;
    magCtx.imageSmoothingEnabled = false;
    magCtx.clearRect(0, 0, MAG_SIZE, MAG_SIZE);
    try {
      magCtx.drawImage(freezeEl,
        fx - sSpan, fy - sSpan, sSpan * 2, sSpan * 2,
        0, 0, MAG_SIZE, MAG_SIZE);
    } catch { hideMagnifier(); return; }
    // 中心十字
    magCtx.strokeStyle = 'rgba(59,130,246,0.9)'; magCtx.lineWidth = 1;
    var c = MAG_SIZE / 2;
    magCtx.strokeRect(c - MAG_SIZE / (sSpan * 2) / 2, c - MAG_SIZE / (sSpan * 2) / 2, MAG_SIZE / (sSpan * 2), MAG_SIZE / (sSpan * 2));
    // 取色（可能被 taint，失败只隐藏色值）
    magHex = '';
    var label = 'R? G? B?';
    try {
      var px = magCtx.getImageData(c, c, 1, 1).data;
      var cr = px[0], cg = px[1], cb = px[2];
      magHex = '#' + hex2(cr) + hex2(cg) + hex2(cb);
      label = 'RGB ' + cr + ',' + cg + ',' + cb + '  ' + magHex.toUpperCase();
    } catch {
      label = '缩放 ' + (MAG_SIZE / (sSpan * 2)).toFixed(0) + '×（无法读色）';
    }
    magInfo.textContent = label + '  ·  C 复制';
    // 定位：默认右下，贴边翻转
    var mx = clientX + 18, my = clientY + 18;
    if (mx + MAG_SIZE + 8 > window.innerWidth) mx = clientX - MAG_SIZE - 18;
    if (my + MAG_SIZE + 22 > window.innerHeight) my = clientY - MAG_SIZE - 18;
    magEl.style.left = Math.max(2, mx) + 'px';
    magEl.style.top = Math.max(2, my) + 'px';
    magEl.style.display = 'block';
    void dpr;
  }
  function hideMagnifier() { if (magEl) magEl.style.display = 'none'; }

  // ===== 成品图合成：主进程确认/保存时抓干净帧回发，页面裁剪 + 重绘标注 =====
  window.snipAPI.onCompose(function (info) {
    var settledFlag = false;
    var im = new Image();
    im.onload = function () {
      if (settledFlag) return; settledFlag = true;
      try {
        var out = document.createElement('canvas');
        out.width = info.w; out.height = info.h;
        var octx = out.getContext('2d');
        octx.drawImage(im, info.x, info.y, info.w, info.h, 0, 0, info.w, info.h);
        // 重绘标注（物理坐标 → 减去裁剪偏移）；马赛克用干净帧做真像素化
        octx.save();
        octx.translate(-info.x, -info.y);
        // 合成期底图 = 这张干净全屏帧，坐标空间仍是标注绘制时用的 ink 空间；
        // 结束后恢复冻结帧，保证用户继续编辑时马赛克依旧所见即所得（P0-7）。
        setMosaicBase(im, ink.width || im.naturalWidth, ink.height || im.naturalHeight);
        ops.forEach(function (op) { renderOp(octx, op); });
        octx.restore();
        refreshMosaicBase();
        window.snipAPI.composed({ action: info.action, dataUrl: out.toDataURL('image/png') });
      } catch (err) {
        console.error('[snip-page] compose failed: ' + (err && err.message));
        window.snipAPI.composed({ action: info.action, dataUrl: null });
      }
    };
    im.onerror = function () {
      if (settledFlag) return; settledFlag = true;
      window.snipAPI.composed({ action: info.action, dataUrl: null }); // 主进程超时兜底
    };
    im.src = info.frameUrl;
  });

  // 保存结果（保存对话框关闭后，框选窗已恢复显示）
  window.snipAPI.onSaveResult(function (r) {
    if (r && r.ok && r.pinned) {
      // P1 贴图成功：框选窗仍在（可继续编辑），只给轻提示
      showTip((r.warning ? r.warning + ' · ' : '') + '已钉到屏幕', r.warning ? 5200 : 2000);
    } else if (r && r.ok) showTip((r.warning ? r.warning + ' · ' : '') + '已保存：' + r.path, r.warning ? 5200 : 3200);
    else if (r && r.cancelled) showTip('', 1);
    else showTip('保存失败：' + ((r && r.error) || '未知错误'), 3200);
  });

  // OCR 结果（识别失败/无文字都给明确提示，不静默）
  window.snipAPI.onOcrResult(function (r) {
    // ★ P0-2：结果已经回来了，看门狗必须撤掉，否则会再补一条假的「OCR 超时」
    if (runOcr._t) { clearTimeout(runOcr._t); runOcr._t = null; }
    hideLoading(); // ★ 2026-12-14：识别结束，收起加载动画
    var tip = document.getElementById('saveTip');
    if (tip) tip.style.display = 'none';
    if (!r || r.ok === false) {
      showTip('OCR 失败：' + ((r && r.error) || '未知错误'), 3200);
      return;
    }
    if (r.warning) showTip(r.warning, 4200);
    var text = String(r.text || '').trim();
    var qrList = Array.isArray(r.qr) ? r.qr.filter(function (q) { return q && String(q.text || '').trim(); }) : [];
    // ★ 图片翻译：有逐行译文 → 在选区上就地覆盖 + 双语面板
    var translated = Array.isArray(r.translated) ? r.translated.filter(function (t) { return t && String(t.translation || '').trim(); }) : [];
    if (translated.length) {
      renderTranslation(translated);
      showOcrPanel(text, String(r.table || ''), qrList, translated);
      showTip('已就地翻译（可点选区外复制/贴图）', 2600);
      return;
    }
    if (!text && !qrList.length) { showTip('没有识别到文字或二维码', 2400); return; }
    showOcrPanel(text, String(r.table || ''), qrList);
  });

  // 面板「翻译」就地回传：把译文写进面板译文区（不再进会话）
  if (window.snipAPI.onTranslateResult) window.snipAPI.onTranslateResult(function (r) {
    var transTa = document.getElementById('ocrTransTa');
    if (!r || !transTa) return;
    if (r.pending) { transTa.value = '正在翻译…'; return; }
    var wrap = transTa.parentNode; if (wrap) wrap.style.display = 'block';
    transTa.value = r.ok ? String(r.translation || '') : ('翻译失败：' + ((r && r.error) || '模型不可用'));
  });
})();
