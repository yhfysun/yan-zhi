    const api = window.voiceCompanion;
    const $ = (id) => document.getElementById(id);
    const modeLabels = {
      guide: '指南 · 只标不点',
      'dry-run': '预演 · 不会执行',
      background: '后台 · 自动执行',
      drive: '接管 · 前台执行',
    };
    const modeOrder = ['guide', 'dry-run', 'background', 'drive'];
    const stopPhrases = new Set([
      '停', '停下', '停一下', '停止', '停止操作', '别动', '别点了', '取消', '等等',
      'stop', 'cancel', 'wait', 'stopnow',
    ]);
    let state = 'idle';
    let mode = 'guide';
    let modeInitialized = false;
    let bootstrap = { enabled: true, consent: false, defaultMode: 'guide', allowDrive: false, hotkey: 'Ctrl+Alt+G' };
    let recorder = null;
    let mediaStream = null;
    let chunks = [];
    let recordingTimer = null;
    let recordingStartedAt = 0;
    let operationSeq = 0;
    let activeTaskId = '';
    let lastTask = null;
    let lastError = '';
    let pollTimer = null;
    let pttHeld = false;
    let releaseAfterStart = false;
    let savedDraftTaskId = '';
    let stoppedReason = '';

    function setText(id, text) {
      $(id).textContent = String(text || '');
    }

    function setState(next) {
      state = next;
      document.body.dataset.state = next;
      render();
    }

    function releaseMicrophone() {
      if (recordingTimer) {
        clearTimeout(recordingTimer);
        recordingTimer = null;
      }
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* already stopped */ }
      }
      recorder = null;
      if (mediaStream) {
        for (const track of mediaStream.getTracks()) {
          try { track.stop(); } catch { /* ignore */ }
        }
      }
      mediaStream = null;
    }

    function renderResult() {
      const panel = $('resultPanel');
      const steps = $('steps');
      steps.replaceChildren();
      if (!lastTask) {
        panel.hidden = true;
        return;
      }
      panel.hidden = false;
      setText('resultSummary', lastTask.summary || '已整理只读步骤');
      const target = lastTask.target || {};
      const appName = String(target.app || '').split(/[\\/]/).pop() || '';
      setText('targetMeta', [appName, target.title || ''].filter(Boolean).join(' · '));
      const planSteps = Array.isArray(lastTask.steps) ? lastTask.steps : [];
      const historySteps = Array.isArray(lastTask.history)
        ? lastTask.history.map((item) => ({
            title: item.title,
            detail: item.status === 'ok' ? '已执行' : item.status === 'failed' ? '执行失败' : '执行结果未知',
          }))
        : [];
      const list = (planSteps.length ? planSteps : historySteps).slice(0, 8);
      for (let i = 0; i < list.length; i += 1) {
        const step = list[i] || {};
        const li = document.createElement('li');
        const index = document.createElement('span');
        index.className = 'step-index';
        index.textContent = String(i + 1);
        const body = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'step-title';
        title.textContent = String(step.title || '');
        body.appendChild(title);
        if (step.detail) {
          const detail = document.createElement('div');
          detail.className = 'step-detail';
          detail.textContent = String(step.detail);
          body.appendChild(detail);
        }
        li.append(index, body);
        steps.appendChild(li);
      }
      setText(
        'highlightHint',
        lastTask.highlightLabel
          ? `已在目标窗口标出：${lastTask.highlightLabel}`
          : lastTask.verification === 'satisfied'
            ? '验收条件已满足。'
            : lastTask.verification === 'unsatisfied'
              ? '验收条件未满足，不能视为完成。'
              : lastTask.verification === 'unknown'
                ? '动作已结束，但未能独立验收，不能冒充确定完成。'
                : (list.length ? '未定位到可安全圈选的控件，请按步骤查看目标应用。' : ''),
      );
      const saveBtn = $('saveDraftBtn');
      const canSave = !!(lastTask
        && Array.isArray(lastTask.history)
        && lastTask.history.length
        && (lastTask.status === 'completed' || lastTask.status === 'completed-unknown'));
      if (saveBtn) {
        saveBtn.hidden = !canSave;
        if (canSave) {
          const saved = savedDraftTaskId === lastTask.id;
          saveBtn.disabled = saved;
          saveBtn.textContent = saved ? '草稿已保存' : '保存为自动化草稿';
        }
      }
    }

    function resizeToRenderedContent() {
      if (!api || typeof api.setHeight !== 'function') return;
      const shell = document.querySelector('.shell');
      if (!shell) return;
      const previousHeight = shell.style.height;
      shell.style.height = 'auto';
      const measured = Math.ceil(shell.getBoundingClientRect().height + 12);
      shell.style.height = previousHeight;
      void api.setHeight(measured);
    }

    function render() {
      const modeBtn = $('modeBtn');
      modeBtn.textContent = modeLabels[mode] || modeLabels.guide;
      modeBtn.disabled = ['listening', 'transcribing', 'planning', 'confirm'].includes(state);
      $('consentPanel').hidden = state !== 'consent';
      $('resultPanel').hidden = state !== 'result';
      $('errorPanel').hidden = state !== 'error';
      $('confirmPanel').hidden = state !== 'confirm';
      $('transcript').classList.toggle('visible', !!$('transcript').textContent && ['result', 'error', 'planning', 'confirm'].includes(state));
      if (state === 'consent') {
        $('consentPanel').textContent = (mode === 'guide' || mode === 'dry-run')
          ? '开启前请确认：语音会优先在本机转写。目标窗口的截图和控件结构（不含输入值）会发送给你在言智中选择的模型。指南和预演不会点击、输入或修改目标应用；你可以随时停止或使用全局急停。'
          : mode === 'background'
            ? '开启前请确认：后台模式会让模型在目标窗口内自动点击、输入或按键，可能因后端能力前台降级。发送、删除、支付、登录等动作仍必须由你点击确认；你可以随时停止或使用全局急停。'
            : '开启前请确认：接管模式会显式使用前台键鼠执行模型计划，是最高风险模式。只应在你信任的目标应用中使用；高风险动作仍必须点击确认，你可以随时停止或使用全局急停。';
      }

      const primary = $('primaryBtn');
      const secondary = $('secondaryBtn');
      let title = '语音电脑操控';
      let subtitle = `按 ${bootstrap.hotkey || 'Ctrl+Alt+G'} 开始`;
      let primaryLabel = '开始';
      let secondaryLabel = '关闭';

      if (state === 'consent') {
        title = '开启语音电脑操控';
        subtitle = '先确认数据去向，再由你决定何时开始';
        primaryLabel = '同意并开始';
        secondaryLabel = '暂不';
      } else if (state === 'listening') {
        title = '正在聆听';
        subtitle = `按住 ${bootstrap.hotkey || 'Ctrl+Alt+G'} 说话，松开后执行；也可再点结束`;
        primaryLabel = '结束并生成';
        secondaryLabel = '取消';
      } else if (state === 'transcribing') {
        title = '正在识别语音';
        subtitle = '音频仅用于本次转写，完成后立即清理';
        primaryLabel = '停止';
        secondaryLabel = '取消';
      } else if (state === 'planning') {
        if (mode === 'background' || mode === 'drive') {
          title = mode === 'drive' ? '正在接管执行' : '正在后台执行';
          subtitle = (lastTask && lastTask.currentStep)
            || (mode === 'drive' ? '使用前台键鼠完成当前步骤' : '按后端能力执行，必要时会如实提示前台降级');
        } else {
          title = mode === 'guide' ? '正在查看目标窗口' : '正在生成预演';
          subtitle = '只读取目标窗口，不会点击或输入';
        }
        primaryLabel = '停止';
        secondaryLabel = '取消';
      } else if (state === 'confirm') {
        const confirmation = lastTask && lastTask.confirmation;
        title = '需要你确认';
        subtitle = '语音说“确认”不会放行，必须点击下面的按钮';
        primaryLabel = '允许本次动作';
        secondaryLabel = '取消';
        $('confirmPanel').textContent = confirmation
          ? `${confirmation.title}：${confirmation.detail}`
          : '该动作需要人工确认。';
      } else if (state === 'result') {
        const unknown = lastTask && lastTask.status === 'completed-unknown';
        title = mode === 'background' || mode === 'drive'
          ? (unknown ? '动作结束，完成状态未知' : '语音任务已完成')
          : '只读结果已生成';
        subtitle = unknown
          ? `${modeLabels[mode]} · 未通过独立验收`
          : `${modeLabels[mode]} · ${mode === 'background' || mode === 'drive' ? '验收已通过' : '目标应用未被修改'}`;
        primaryLabel = '再问一个';
        secondaryLabel = '关闭';
        renderResult();
      } else if (state === 'error') {
        title = '没有完成这次语音任务';
        subtitle = '可以重试，或先检查插件、模型与麦克风';
        primaryLabel = '重试';
        secondaryLabel = '关闭';
        $('errorPanel').textContent = lastError || '未知错误';
      } else if (state === 'stopped') {
        title = '已停止';
        subtitle = stoppedReason || '当前任务和未执行的步骤已取消';
        primaryLabel = '重新开始';
        secondaryLabel = '关闭';
      }

      setText('title', title);
      setText('subtitle', subtitle);
      primary.textContent = primaryLabel;
      secondary.textContent = secondaryLabel;
      const currentMode = modeLabels[mode] || modeLabels.guide;
      if (state === 'consent' || state === 'idle' || state === 'stopped') modeBtn.title = `当前：${currentMode}`;
      resizeToRenderedContent();
    }

    async function refreshBootstrap() {
      if (!api) return { ok: false, error: '语音窗口桥接不可用' };
      const result = await api.bootstrap();
      if (result && result.ok) {
        bootstrap = result.data || bootstrap;
        const allowedModes = bootstrap.allowDrive ? modeOrder : modeOrder.filter((item) => item !== 'drive');
        if (!modeInitialized) {
          mode = allowedModes.includes(bootstrap.defaultMode) ? bootstrap.defaultMode : 'guide';
          modeInitialized = true;
        } else if (!allowedModes.includes(mode)) {
          mode = 'guide';
        }
      }
      return result || { ok: false, error: '无法读取语音操控状态' };
    }

    function showError(message) {
      lastError = String(message || '未知错误');
      activeTaskId = '';
      setState('error');
    }

    function normalizeStopText(text) {
      return String(text || '').toLowerCase().replace(/[\s,，。.!！?？、;；:：'"“”‘’()（）[\]【】]/g, '');
    }

    function isStopPhrase(text) {
      return stopPhrases.has(normalizeStopText(text));
    }

    async function beginSession() {
      const boot = await refreshBootstrap();
      if (!boot.ok) {
        showError(boot.error || '请先在插件管理中启用「电脑使用」');
        return;
      }
      if (bootstrap.enabled === false) {
        showError(bootstrap.error || '电脑使用插件当前不可用');
        return;
      }
      if (!bootstrap.consent) {
        setState('consent');
        return;
      }
      await startListening();
    }

    async function startListening() {
      if (!api || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        showError('当前环境不支持麦克风录音');
        return;
      }
      const seq = ++operationSeq;
      activeTaskId = '';
      lastTask = null;
      lastError = '';
      savedDraftTaskId = '';
      stoppedReason = '';
      releaseAfterStart = false;
      setText('transcript', '');
      chunks = [];
      setState('listening');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (seq !== operationSeq) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        mediaStream = stream;
        let mimeType = '';
        for (const candidate of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
          if (MediaRecorder.isTypeSupported(candidate)) { mimeType = candidate; break; }
        }
        const nextRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        recorder = nextRecorder;
        nextRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size) chunks.push(event.data);
        };
        nextRecorder.onerror = () => {
          if (seq === operationSeq) showError('麦克风录音失败，请检查系统输入设备');
        };
        nextRecorder.onstop = () => {
          const type = nextRecorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type });
          const duration = Math.max(1, Math.round((Date.now() - recordingStartedAt) / 1000));
          if (recorder === nextRecorder) recorder = null;
          if (mediaStream === stream) {
            for (const track of stream.getTracks()) track.stop();
            mediaStream = null;
          }
          void finishRecording(seq, blob, duration);
        };
        recordingStartedAt = Date.now();
        nextRecorder.start(250);
        recordingTimer = setTimeout(() => { void finishListening(); }, 120000);
        if (releaseAfterStart) {
          releaseAfterStart = false;
          setTimeout(() => { void finishListening(); }, 120);
        }
      } catch (err) {
        if (seq !== operationSeq) return;
        releaseMicrophone();
        showError(`无法使用麦克风：${String(err && err.message || err)}`);
      }
    }

    async function acceptConsent() {
      if (!api) return;
      const result = await api.setConsent(true);
      if (!result || !result.ok) return showError((result && result.error) || '无法保存授权');
      bootstrap.consent = true;
      await startListening();
    }

    function finishListening() {
      if (state !== 'listening' || !recorder) return;
      if (recordingTimer) {
        clearTimeout(recordingTimer);
        recordingTimer = null;
      }
      setState('transcribing');
      try { recorder.stop(); } catch { /* onstop will not fire twice */ }
    }

    function arrayBufferToBase64(buffer) {
      const bytes = new Uint8Array(buffer);
      const parts = [];
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
      }
      return btoa(parts.join(''));
    }

    async function finishRecording(seq, blob, duration) {
      if (seq !== operationSeq) return;
      if (blob.size < 128) {
        showError('录音太短，没有检测到有效声音');
        return;
      }
      if (blob.size > 15 * 1024 * 1024) {
        showError('录音超过 15MB，请缩短指令后重试');
        return;
      }
      setState('transcribing');
      let audioBase64 = '';
      try {
        audioBase64 = arrayBufferToBase64(await blob.arrayBuffer());
      } catch {
        showError('读取录音数据失败');
        return;
      }
      const transcription = await api.transcribe({
        audioBase64,
        mime: blob.type || 'audio/webm',
        duration: Math.min(120, Math.max(1, duration)),
      });
      if (seq !== operationSeq) return;
      if (!transcription || !transcription.ok) {
        showError((transcription && transcription.error) || '语音转写失败');
        return;
      }
      const text = String(transcription.data && transcription.data.text || '').trim();
      if (!text) {
        showError('没有识别到语音内容');
        return;
      }
      setText('transcript', `“${text}”`);
      if (isStopPhrase(text)) {
        await api.stopTask({});
        if (seq === operationSeq) setState('stopped');
        return;
      }

      activeTaskId = `voice-${globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`}`;
      setState('planning');
      const result = await api.startTask({ taskId: activeTaskId, transcript: text, mode });
      if (seq !== operationSeq) return;
      if (!result || !result.ok) {
        showError((result && result.error) || '语音任务启动失败');
        return;
      }
      const task = result.data || {};
      activeTaskId = task.id || activeTaskId;
      lastTask = task;
      if (task.status === 'failed') {
        showError(task.error || '模型没有生成可用结果');
        return;
      }
      if (task.status === 'completed' || task.status === 'completed-unknown') {
        setState('result');
        return;
      }
      if (task.status === 'stopped') {
        setState('stopped');
        return;
      }
      if (['observing', 'planning', 'acting', 'awaiting-confirm'].includes(task.status)) {
        applyServerTask(task);
        startPolling(seq, activeTaskId);
        return;
      }
      showError('语音任务未正常完成');
    }

    function clearPolling() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function applyServerTask(task) {
      lastTask = task;
      if (task.status === 'failed') {
        clearPolling();
        showError(task.error || '语音任务执行失败');
      } else if (task.status === 'stopped') {
        clearPolling();
        activeTaskId = '';
        setState('stopped');
      } else if (task.status === 'completed' || task.status === 'completed-unknown') {
        clearPolling();
        setState('result');
      } else if (task.status === 'awaiting-confirm') {
        setState('confirm');
      } else if (['observing', 'planning', 'acting'].includes(task.status)) {
        setState('planning');
      }
    }

    function startPolling(seq, taskId) {
      clearPolling();
      const tick = async () => {
        pollTimer = null;
        if (seq !== operationSeq || activeTaskId !== taskId) return;
        const result = await api.status().catch(() => null);
        if (seq !== operationSeq || activeTaskId !== taskId) return;
        const active = result && result.ok ? result.data && result.data.active : null;
        if (active && active.id === taskId) applyServerTask(active);
        if (seq === operationSeq && activeTaskId === taskId && !pollTimer) {
          pollTimer = setTimeout(tick, 450);
        }
      };
      pollTimer = setTimeout(tick, 260);
    }

    async function stopCurrentTask() {
      operationSeq += 1;
      clearPolling();
      const taskId = activeTaskId;
      activeTaskId = '';
      pttHeld = false;
      releaseAfterStart = false;
      stoppedReason = '';
      releaseMicrophone();
      setState('stopped');
      if (api && typeof api.stopTask === 'function') {
        await api.stopTask({ taskId }).catch(() => undefined);
      }
    }

    async function cancelAll() {
      operationSeq += 1;
      clearPolling();
      const taskId = activeTaskId;
      activeTaskId = '';
      pttHeld = false;
      releaseAfterStart = false;
      stoppedReason = '';
      releaseMicrophone();
      setText('transcript', '');
      setState('idle');
      if (api) {
        if (taskId) await api.stopTask({ taskId }).catch(() => undefined);
        await api.hide().catch(() => undefined);
      }
    }

    function handleExternalStop(reason) {
      operationSeq += 1;
      clearPolling();
      activeTaskId = '';
      pttHeld = false;
      releaseAfterStart = false;
      releaseMicrophone();
      stoppedReason = String(reason || '语音任务已停止');
      setState('stopped');
    }

    async function handleHotkey() {
      if (!api) return;
      if (state === 'listening') {
        finishListening();
        return;
      }
      if (state === 'transcribing' || state === 'planning' || state === 'confirm') {
        await stopCurrentTask();
        return;
      }
      if (state === 'consent') {
        await cancelAll();
        return;
      }
      await beginSession();
    }

    async function handlePttDown() {
      pttHeld = true;
      if (!api) return;
      if (state === 'listening') return;
      if (state === 'transcribing' || state === 'planning' || state === 'confirm') {
        await stopCurrentTask();
        return;
      }
      if (state === 'consent') return;
      await beginSession();
    }

    function handlePttUp() {
      pttHeld = false;
      if (state !== 'listening') return;
      if (recorder) finishListening();
      else releaseAfterStart = true;
    }

    async function resolveConfirmation(approve) {
      const confirmation = lastTask && lastTask.confirmation;
      if (!confirmation || !activeTaskId) return;
      if (!approve) {
        clearPolling();
        await api.confirm({
          taskId: activeTaskId,
          confirmationId: confirmation.id,
          approve: false,
        }).catch(() => null);
        activeTaskId = '';
        setState('stopped');
        return;
      }
      setState('planning');
      const result = await api.confirm({
        taskId: activeTaskId,
        confirmationId: confirmation.id,
        approve: true,
      }).catch(() => null);
      if (!result || !result.ok) showError((result && result.error) || '确认发送失败');
    }

    async function saveCurrentDraft() {
      if (!api || !lastTask || !activeTaskId || savedDraftTaskId === lastTask.id) return;
      const button = $('saveDraftBtn');
      if (!button) return;
      button.disabled = true;
      button.textContent = '保存中…';
      const result = await api.saveDraft({
        taskId: activeTaskId,
        name: lastTask.summary || lastTask.transcript || '语音操作自动化草稿',
      }).catch(() => null);
      if (!result || !result.ok) {
        button.disabled = false;
        button.textContent = '保存为自动化草稿';
        setText('highlightHint', (result && result.error) || '自动化草稿保存失败');
        return;
      }
      savedDraftTaskId = lastTask.id;
      button.disabled = true;
      button.textContent = '草稿已保存';
      const data = result.data || {};
      const draft = data.result && typeof data.result === 'object' ? data.result : data;
      const steps = Number(draft.steps || 0);
      setText('highlightHint', `已保存自动化草稿${steps ? `（${steps} 步）` : ''}，可在自动化工作台试跑。`);
    }

    $('primaryBtn').addEventListener('click', () => {
      if (state === 'consent') void acceptConsent();
      else if (state === 'listening') finishListening();
      else if (state === 'transcribing' || state === 'planning') void stopCurrentTask();
      else if (state === 'confirm') void resolveConfirmation(true);
      else if (state === 'idle' || state === 'result' || state === 'error' || state === 'stopped') void beginSession();
    });
    $('secondaryBtn').addEventListener('click', () => {
      if (state === 'confirm') void resolveConfirmation(false);
      else void cancelAll();
    });
    $('closeBtn').addEventListener('click', () => { void cancelAll(); });
    const saveDraftBtn = $('saveDraftBtn');
    if (saveDraftBtn) saveDraftBtn.addEventListener('click', () => { void saveCurrentDraft(); });
    $('modeBtn').addEventListener('click', () => {
      if (['listening', 'transcribing', 'planning', 'confirm'].includes(state)) return;
      const allowedModes = bootstrap.allowDrive ? modeOrder : modeOrder.filter((item) => item !== 'drive');
      const index = allowedModes.indexOf(mode);
      mode = allowedModes[(index + 1) % allowedModes.length] || 'guide';
      render();
    });
    window.addEventListener('beforeunload', () => {
      operationSeq += 1;
      clearPolling();
      releaseMicrophone();
    });

    if (api) {
      api.onEvent((event) => {
        if (event.type === 'voice:hotkey') void handleHotkey();
        else if (event.type === 'voice:ptt-down') void handlePttDown();
        else if (event.type === 'voice:ptt-up') handlePttUp();
        else if (event.type === 'voice:drive-takeover' || event.type === 'voice:force-stop') {
          handleExternalStop(event.reason);
        }
        else if (event.type === 'voice:hide') {
          operationSeq += 1;
          clearPolling();
          pttHeld = false;
          releaseAfterStart = false;
          stoppedReason = '';
          activeTaskId = '';
          releaseMicrophone();
          setState('idle');
        }
      });
      void refreshBootstrap().then((result) => {
        if (!result || !result.ok) {
          lastError = (result && result.error) || '无法连接语音操控服务';
        }
        render();
      });
      api.ready();
    } else {
      showError('语音窗口桥接不可用');
    }
