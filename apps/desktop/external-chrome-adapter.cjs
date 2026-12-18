/**
 * external-chrome-adapter.cjs — P1a 真实 Chrome 接管适配器
 *
 * 管理 MV3 桥扩展的 WebSocket 连接（服务端侧），
 * 把 pageAgent 的 browser_* action 翻译成 chrome.debugger CDP 命令发给扩展。
 *
 * 生命周期：
 * 1. 用户在言智点"连接真实 Chrome" → 主进程把 bridge url+token 写入剪贴板 + 展示操作指引
 * 2. 用户在 Chrome 打开扩展 options 粘贴 → 扩展连上本模块的 WS endpoint
 * 3. pageAgent 调 browser_identity_use(engine=chrome 身份) → 后续 action 走本适配器
 * 4. 断开：用户点断开 / tab 关闭 / WS 断开 → detach_all → 用户 Chrome 毫发无伤
 */

const crypto = require('crypto');

const HEARTBEAT_TIMEOUT_MS = 45000;
const REQUEST_TIMEOUT_MS = 30000;

let deps = null; // { log, warn }
let wsServer = null; // WebSocketServer instance (attached to bridge's http server)
let extensionSocket = null; // currently connected extension
let lastPong = 0;
let reqId = 0;
const pending = new Map(); // id -> {resolve, reject, timer}

// ── Public API ───────────────────────────────────────────────────────────────

function init(httpServer, d) {
  deps = d || { log: console.log, warn: console.warn };
  if (!httpServer) return;

  const WebSocket = require('ws');
  wsServer = new WebSocket.Server({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/v1/ext') {
      socket.destroy();
      return;
    }
    // Token auth
    const token = url.searchParams.get('token');
    if (!token || !deps.validToken || !deps.validToken(token)) {
      socket.destroy();
      return;
    }
    wsServer.handleUpgrade(req, socket, head, (ws) => {
      onExtensionConnected(ws);
    });
  });

  deps.log('[chrome-adapter] WS endpoint mounted on bridge server');
}

function isConnected() {
  return extensionSocket && extensionSocket.readyState === 1; // OPEN
}

function getState() {
  if (!isConnected()) return { connected: false };
  return { connected: true, lastPong, attachedTabs: attachedTabsSnapshot() };
}

let attachedTabs = new Set();
function attachedTabsSnapshot() { return [...attachedTabs]; }

async function attachTab(tabId) {
  const r = await sendCommand('attach', { tabId });
  if (r.error) throw new Error(r.error);
  attachedTabs.add(tabId);
  return r;
}

async function detachTab(tabId) {
  try { await sendCommand('detach', { tabId }); } catch { /* ignore */ }
  attachedTabs.delete(tabId);
}

async function detachAll() {
  try { await sendCommand('detach_all', {}); } catch { /* ignore */ }
  attachedTabs.clear();
}

/**
 * Execute a browser action on real Chrome via the extension bridge.
 * Maps our action names to CDP commands.
 */
async function executeAction(action, args) {
  if (!isConnected()) throw new Error('真实 Chrome 扩展未连接');
  const tabId = args.__chromeTabId;
  if (!tabId) throw new Error('chrome 模式需要 __chromeTabId');

  const mapping = CDP_ACTION_MAP[action];
  if (!mapping) throw new Error(`chrome 模式不支持 action: ${action}`);

  const cdpCommands = mapping(tabId, args);
  let lastResult = null;
  for (const cmd of cdpCommands) {
    const r = await sendCommand('cdp', { tabId, method: cmd.method, params: cmd.params });
    if (r.error) throw new Error(`CDP ${cmd.method}: ${r.error}`);
    lastResult = r.result;
  }
  return { ok: true, action, result: lastResult };
}

// ── CDP Action Mapping ───────────────────────────────────────────────────────

const CDP_ACTION_MAP = {
  navigate: (tabId, { url }) => [
    { method: 'Page.navigate', params: { url } },
  ],
  click: (tabId, { x, y }) => [
    { method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', x, y, button: 'left', clickCount: 1 } },
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 } },
  ],
  type: (tabId, { text }) => [
    { method: 'Input.insertText', params: { text } },
  ],
  press_key: (tabId, { key }) => {
    const code = keyToCode(key);
    return [
      { method: 'Input.dispatchKeyEvent', params: { type: 'keyDown', key, code } },
      { method: 'Input.dispatchKeyEvent', params: { type: 'keyUp', key, code } },
    ];
  },
  scroll: (tabId, { x, y, deltaY }) => [
    { method: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x: x || 500, y: y || 300, deltaX: 0, deltaY: deltaY || 300 } },
  ],
  screenshot: (tabId) => [
    { method: 'Page.captureScreenshot', params: { format: 'jpeg', quality: 70 } },
  ],
  get_page_info: (tabId, args) => [
    { method: 'Runtime.evaluate', params: { expression: buildEvalScript('get_page_info', args), returnByValue: true } },
  ],
  get_page_content: (tabId, args) => [
    { method: 'Runtime.evaluate', params: { expression: buildEvalScript('get_page_content', args), returnByValue: true } },
  ],
  get_text: (tabId, args) => [
    { method: 'Runtime.evaluate', params: { expression: buildEvalScript('get_text', args), returnByValue: true } },
  ],
  get_visible_text: (tabId, args) => [
    { method: 'Runtime.evaluate', params: { expression: buildEvalScript('get_visible_text', args), returnByValue: true } },
  ],
  run_script: (tabId, { script }) => [
    { method: 'Runtime.evaluate', params: { expression: script, returnByValue: true, awaitPromise: true } },
  ],
  get_tabs: (tabId) => [],
  new_tab: (tabId, { url }) => [
    { method: 'Target.createTarget', params: { url: url || 'about:blank' } },
  ],
  close_tab: (tabId) => [
    { method: 'Target.closeTarget', params: { targetId: String(tabId) } },
  ],
};

// ── Eval Script Builder (reuses __yzElements contract) ────────────────────────

function buildEvalScript(mode, args) {
  // The injection script is the same __yzElements pattern as inapp/browser.ts
  // For chrome mode, we inject via Runtime.evaluate with the same logic
  // Minimal version — full injection script to be shared/synced in implementation
  const base = `
    (function(){
      var w = window;
      w.__yzElements = w.__yzElements || [];
      function ensureReg(){
        var els = w.__yzElements;
        if(!els.__yzInit){els.__yzInit=true;}
        return els;
      }
      var reg = ensureReg();
    `;
  switch (mode) {
    case 'get_page_info':
      return base + `
        var all = document.querySelectorAll('a,button,input,textarea,select,[onclick],[role=button],[tabindex]');
        var items=[];
        for(var i=0;i<all.length&&items.length<200;i++){
          var el=all[i],r=el.getBoundingClientRect();
          if(r.width===0||r.height===0)continue;
          var idx=el.__yzIndex!=null?el.__yzIndex:(el.__yzIndex=reg.push(el)-1);
          items.push({index:idx,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||'').slice(0,60)});
        }
        return JSON.stringify({url:location.href,title:document.title,elements:items});
      })()`;
    case 'get_page_content':
      return base + `
        var body=document.body;
        var text=(body?body.innerText:'').slice(0,8000);
        var all=document.querySelectorAll('a,button,input,textarea,select,[onclick],[role=button],[tabindex]');
        var items=[];
        for(var i=0;i<all.length&&items.length<200;i++){
          var el=all[i],r=el.getBoundingClientRect();
          if(r.width===0||r.height===0)continue;
          var idx=el.__yzIndex!=null?el.__yzIndex:(el.__yzIndex=reg.push(el)-1);
          items.push({index:idx,tag:el.tagName.toLowerCase(),text:(el.innerText||el.value||'').slice(0,80),type:el.type||''});
        }
        return JSON.stringify({url:location.href,title:document.title,content:text,elements:items});
      })()`;
    case 'get_text':
      return base + `
        var sel='${(args.selector||'body').replace(/'/g,"\\'")}';
        var el=document.querySelector(sel);
        return JSON.stringify({text:el?el.innerText:'(not found)'});
      })()`;
    case 'get_visible_text':
      return base + `
        return JSON.stringify({text:document.body?document.body.innerText.slice(0,12000):''});
      })()`;
    default:
      return base + 'return JSON.stringify({error:"unknown mode"}); })()';
  }
}

function keyToCode(key) {
  const map = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', ' ': 'Space' };
  return map[key] || key;
}

// ── Internal: WS Communication ──────────────────────────────────────────────

function onExtensionConnected(ws) {
  // Close previous connection if any (extension reconnected)
  if (extensionSocket) {
    try { extensionSocket.close(); } catch { /* ignore */ }
  }
  extensionSocket = ws;
  lastPong = Date.now();
  deps.log('[chrome-adapter] Extension connected');

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      handleExtensionMessage(msg);
    } catch { /* ignore */ }
  });

  ws.on('close', () => {
    deps.log('[chrome-adapter] Extension disconnected');
    extensionSocket = null;
    attachedTabs.clear();
    rejectAllPending('Extension disconnected');
  });

  ws.on('error', () => { /* close will follow */ });
}

function handleExtensionMessage(msg) {
  switch (msg.type) {
    case 'response': {
      const entry = pending.get(msg.id);
      if (entry) {
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        entry.resolve(msg);
      }
      break;
    }
    case 'pong':
      lastPong = Date.now();
      break;
    case 'hello':
      deps.log('[chrome-adapter] Extension hello, version:', msg.payload?.version);
      break;
    case 'event':
      if (msg.event === 'tab_closed') {
        attachedTabs.delete(msg.tabId);
      }
      break;
  }
}

function sendCommand(type, payload) {
  return new Promise((resolve, reject) => {
    if (!isConnected()) return reject(new Error('Extension not connected'));
    const id = ++reqId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Extension command timeout: ${type}`));
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    extensionSocket.send(JSON.stringify({ id, type, payload }));
  });
}

function rejectAllPending(reason) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pending.clear();
}

function close() {
  if (wsServer) { try { wsServer.close(); } catch { /* ignore */ } }
  if (extensionSocket) { try { extensionSocket.close(); } catch { /* ignore */ } }
  rejectAllPending('Adapter closing');
}

module.exports = { init, isConnected, getState, attachTab, detachTab, detachAll, executeAction, close, CDP_ACTION_MAP };
