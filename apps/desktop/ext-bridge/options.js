chrome.storage.local.get(['bridgeUrl', 'bridgeToken'], (items) => {
  if (items.bridgeUrl) document.getElementById('bridgeUrl').value = items.bridgeUrl;
  if (items.bridgeToken) document.getElementById('bridgeToken').value = items.bridgeToken;
});
document.getElementById('save').onclick = () => {
  chrome.storage.local.set({
    bridgeUrl: document.getElementById('bridgeUrl').value.trim(),
    bridgeToken: document.getElementById('bridgeToken').value.trim(),
  }, () => {
    chrome.runtime.getContexts({ contextTypes: ['SERVICE_WORKER'] }, (ctxs) => {
      if (ctxs[0]) chrome.runtime.sendMessage({ type: 'reconnect' });
    });
    document.body.innerHTML = '<h2 style="color:#155724">Saved! Reconnecting...</h2>';
  });
};
