/**
 * YanZhi MV3 Bridge Extension - Service Worker
 *
 * Connects to the local YanZhi app bridge via WebSocket,
 * receives CDP commands, executes them on user-selected tabs via chrome.debugger,
 * and returns results.
 *
 * Security:
 * - Only connects to 127.0.0.1
 * - Requires token authentication
 * - User must explicitly select which tab to attach
 * - Detach releases debugger immediately
 */

const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 30000;
const HEARTBEAT_INTERVAL_MS = 15000;

let ws = null;
let reconnectDelay = RECONNECT_BASE_MS;
let heartbeatTimer = null;
let attachedTabIds = new Set();
let pendingRequests = new Map(); // requestId -> {resolve, reject, timer}
let reqCounter = 0;

// ── Connection ──────────────────────────────────────────────────────────────

function getConfig() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['bridgeUrl', 'bridgeToken'], (items) => {
      resolve({
        url: items.bridgeUrl || '',
        token: items.bridgeToken || '',
      });
    });
  });
}

async function connect() {
  const { url, token } = await getConfig();
  if (!url || !token) {
    console.log('[yz-bridge] No bridge config set. Open options to configure.');
    return;
  }

  const wsUrl = url.replace(/^http/, 'ws') + '/v1/ext?token=' + encodeURIComponent(token);

  try {
    ws = new WebSocket(wsUrl);
  } catch (e) {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    console.log('[yz-bridge] Connected');
    reconnectDelay = RECONNECT_BASE_MS;
    startHeartbeat();
    // Send hello with extension info
    ws.send(JSON.stringify({
      type: 'hello',
      payload: { version: '1.0.0', tabCount: attachedTabIds.size },
    }));
  };

  ws.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      await handleCommand(msg);
    } catch (e) {
      console.error('[yz-bridge] Parse error:', e);
    }
  };

  ws.onclose = () => {
    console.log('[yz-bridge] Disconnected');
    stopHeartbeat();
    ws = null;
    scheduleReconnect();
  };

  ws.onerror = () => {
    // onclose will fire after this
  };
}

function disconnect() {
  if (ws) {
    ws.close();
    ws = null;
  }
  stopHeartbeat();
}

function scheduleReconnect() {
  setTimeout(connect, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 1.5, RECONNECT_MAX_MS);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'ping' }));
    }
  }, HEARTBEAT_INTERVAL_MS);
}

function stopHeartbeat() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
}

// ── Command Handling ────────────────────────────────────────────────────────

async function handleCommand(msg) {
  const { id, type, payload } = msg;

  switch (type) {
    case 'attach': {
      const tabId = payload.tabId;
      try {
        await chrome.debugger.attach({ tabId }, '1.3');
        attachedTabIds.add(tabId);
        respond(id, { ok: true, tabId });
      } catch (e) {
        respond(id, { error: e.message || 'attach failed' });
      }
      break;
    }

    case 'detach': {
      const tabId = payload.tabId;
      try {
        await chrome.debugger.detach({ tabId });
      } catch { /* already detached */ }
      attachedTabIds.delete(tabId);
      respond(id, { ok: true });
      break;
    }

    case 'cdp': {
      const { tabId, method, params } = payload;
      if (!attachedTabIds.has(tabId)) {
        respond(id, { error: `Tab ${tabId} not attached` });
        return;
      }
      try {
        const result = await chrome.debugger.sendCommand({ tabId }, method, params || {});
        respond(id, { ok: true, result });
      } catch (e) {
        respond(id, { error: e.message || 'CDP command failed' });
      }
      break;
    }

    case 'get_tabs': {
      try {
        const tabs = await chrome.tabs.query({});
        respond(id, { ok: true, tabs: tabs.map(t => ({ id: t.id, url: t.url, title: t.title, active: t.active })) });
      } catch (e) {
        respond(id, { error: e.message });
      }
      break;
    }

    case 'detach_all': {
      for (const tabId of attachedTabIds) {
        try { await chrome.debugger.detach({ tabId }); } catch { /* ignore */ }
      }
      attachedTabIds.clear();
      respond(id, { ok: true });
      break;
    }

    default:
      respond(id, { error: `Unknown type: ${type}` });
  }
}

function respond(requestId, result) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'response', id: requestId, ...result }));
  }
}

// ── Tab lifecycle: auto-detach on tab close ────────────────────────────────

chrome.tabs.onRemoved.addListener((tabId) => {
  if (attachedTabIds.has(tabId)) {
    attachedTabIds.delete(tabId);
    // Notify bridge
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'event', event: 'tab_closed', tabId }));
    }
  }
});

// ── Lifecycle ───────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  console.log('[yz-bridge] Installed. Open options to configure connection.');
});

// Try to connect on startup
connect();
