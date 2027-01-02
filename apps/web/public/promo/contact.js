(function () {
  'use strict';

  const STORAGE_KEY = 'yz_promo_contact_current_v2';
  const messagesEl = document.getElementById('chatMessages');
  const formEl = document.getElementById('chatForm');
  const inputEl = document.getElementById('chatInput');
  const sendBtn = document.getElementById('chatSendBtn');
  const newChatBtn = document.getElementById('newChatBtn');
  const noticeEl = document.getElementById('contactNotice');

  const state = {
    session: null,
    token: '',
    messages: [],
    sending: false,
    loading: false,
  };
  let noticeTimer = null;
  let sessionPromise = null;
  let initialized = false;

  function syncViewportHeight() {
    const height = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty('--app-height', `${Math.round(height)}px`);
  }

  function storedSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.id !== 'string' || typeof parsed.token !== 'string') return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function saveSession(session, token) {
    state.session = session;
    state.token = token;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: session.id, token }));
    } catch (_) {}
  }

  function clearSession() {
    state.session = null;
    state.token = '';
    state.messages = [];
    state.sending = false;
    state.loading = false;
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
  }

  function showNotice(message) {
    if (!noticeEl) return;
    if (noticeTimer) window.clearTimeout(noticeTimer);
    noticeEl.textContent = message;
    noticeEl.hidden = false;
    noticeTimer = window.setTimeout(function () { noticeEl.hidden = true; }, 3200);
  }

  function scrollToBottom() {
    if (!messagesEl) return;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function messageNode(message) {
    const role = message.role === 'user' ? 'user' : message.role === 'error' ? 'error' : 'assistant';
    const article = document.createElement('article');
    article.className = `chat-message is-${role}`;
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = message.content || '';
    article.append(bubble);
    return article;
  }

  function typingNode() {
    const row = document.createElement('div');
    row.id = 'chatTyping';
    row.className = 'chat-message is-assistant';
    const bubble = document.createElement('div');
    bubble.className = 'chat-typing';
    bubble.setAttribute('aria-label', '正在回复');
    for (let index = 0; index < 3; index += 1) bubble.append(document.createElement('i'));
    row.append(bubble);
    return row;
  }

  const QUICK_ACTIONS = [
    '我想了解版本选择和下载',
    '我有一条定制需求，想评估方案',
    '帮我演示一个模式怎么用',
  ];

  function quickActionsNode() {
    const row = document.createElement('div');
    row.className = 'chat-quick-actions';
    row.setAttribute('aria-label', '快捷咨询入口');
    QUICK_ACTIONS.forEach(function (text) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-quick-action';
      btn.textContent = text;
      btn.addEventListener('click', function () { void sendMessage(text); });
      row.append(btn);
    });
    return row;
  }

  function render() {
    if (!messagesEl) return;
    const fragment = document.createDocumentFragment();
    state.messages.forEach(function (message) {
      fragment.append(messageNode(message));
    });
    // 只有一条开场白时给三个结构化快捷入口，替代开放式「直接说」
    if (state.messages.length === 1 && state.messages[0].role === 'assistant' && !state.loading && !state.sending) {
      fragment.append(quickActionsNode());
    }
    if (state.loading || state.sending) fragment.append(typingNode());
    messagesEl.replaceChildren(fragment);
    scrollToBottom();
  }

  function setEnabled(enabled) {
    if (inputEl) inputEl.disabled = !enabled;
    if (sendBtn) sendBtn.disabled = !enabled;
    if (newChatBtn) newChatBtn.disabled = !enabled;
  }

  function headers() {
    const result = { 'Content-Type': 'application/json' };
    if (state.token) result['x-promo-session-token'] = state.token;
    return result;
  }

  async function restoreSession(stored) {
    state.token = stored.token;
    const response = await fetch(`/api/promo/support/sessions/${encodeURIComponent(stored.id)}`, {
      headers: headers(),
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok || !data.ok || !data.session) {
      if (response.status === 403 || response.status === 404) clearSession();
      return null;
    }
    saveSession(data.session, stored.token);
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    return data.session;
  }

  async function createSession() {
    const response = await fetch('/api/promo/support/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageUrl: window.location.href }),
    });
    const data = await response.json().catch(function () { return {}; });
    if (!response.ok || !data.ok || !data.session || !data.token) {
      throw new Error(data.error || '连接失败');
    }
    saveSession(data.session, data.token);
    state.messages = Array.isArray(data.messages) ? data.messages : [];
    return data.session;
  }

  function ensureSession() {
    if (state.session) return state.session;
    if (sessionPromise) return sessionPromise;
    state.loading = true;
    if (newChatBtn) newChatBtn.disabled = true;
    render();
    sessionPromise = (async function () {
      try {
        const stored = storedSession();
        if (stored) {
          const restored = await restoreSession(stored);
          if (restored) return restored;
        }
        return await createSession();
      } finally {
        state.loading = false;
        sessionPromise = null;
        if (newChatBtn) newChatBtn.disabled = state.sending;
        render();
      }
    })();
    return sessionPromise;
  }

  async function sendMessage(rawText) {
    const content = String(rawText || '').trim();
    if (!content || state.sending) return;
    if (content.length > 1000) {
      showNotice('单条消息不能超过 1000 个字符');
      return;
    }

    state.sending = true;
    setEnabled(false);
    try {
      await ensureSession();
      if (!state.session) throw new Error('连接失败');
    } catch (error) {
      state.sending = false;
      setEnabled(true);
      state.messages.push({
        role: 'error',
        content: error instanceof Error ? error.message : '连接失败，请稍后重试',
      });
      render();
      return;
    }

    state.messages.push({ role: 'user', content });
    if (inputEl) {
      inputEl.value = '';
      inputEl.style.height = 'auto';
    }
    render();

    try {
      const response = await fetch(`/api/promo/support/sessions/${encodeURIComponent(state.session.id)}/messages`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ content }),
      });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok || !data.ok || !data.assistantMessage) {
        if (response.status === 409) {
          state.session = null;
          state.token = '';
          try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
        }
        state.messages.push({
          role: 'error',
          content: data.error || '发送失败，请稍后重试',
        });
      } else {
        state.messages.push(data.assistantMessage);
      }
    } catch (_) {
      state.messages.push({
        role: 'error',
        content: '网络连接失败，请稍后重试',
      });
    } finally {
      state.sending = false;
      setEnabled(true);
      render();
      if (inputEl && window.innerWidth > 720) inputEl.focus();
    }
  }

  async function startNewChat() {
    if (state.sending || state.loading) return;
    clearSession();
    setEnabled(false);
    render();
    try {
      await ensureSession();
    } catch (error) {
      state.messages.push({
        role: 'error',
        content: error instanceof Error ? error.message : '创建会话失败，请稍后重试',
      });
    } finally {
      state.loading = false;
      setEnabled(true);
      render();
      if (inputEl) inputEl.focus();
    }
  }

  function init() {
    if (initialized || !messagesEl || !formEl || !inputEl) return;
    initialized = true;
    syncViewportHeight();
    window.addEventListener('resize', syncViewportHeight);
    window.visualViewport?.addEventListener('resize', syncViewportHeight);
    window.visualViewport?.addEventListener('scroll', syncViewportHeight);

    formEl.addEventListener('submit', function (event) {
      event.preventDefault();
      void sendMessage(inputEl.value);
    });
    inputEl.addEventListener('input', function () {
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(inputEl.scrollHeight, 112)}px`;
    });
    inputEl.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        formEl.requestSubmit();
      }
    });
    newChatBtn?.addEventListener('click', function () { void startNewChat(); });
    window.addEventListener('online', function () { showNotice('网络已恢复'); });
    window.addEventListener('offline', function () { showNotice('网络已断开，消息可能无法发送'); });

    void ensureSession().catch(function (error) {
      state.messages.push({
        role: 'error',
        content: error instanceof Error ? error.message : '连接失败，请稍后重试',
      });
      render();
    });
  }

  if (document.body.dataset.contactLazy === 'true') {
    if (document.body.classList.contains('is-contact-dialog-open')) init();
    else document.addEventListener('promo-contact-open', init, { once: true });
  } else {
    init();
  }
})();
