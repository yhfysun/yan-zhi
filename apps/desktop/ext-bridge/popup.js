document.getElementById('btnOptions').onclick = () => chrome.runtime.openOptionsPage();
document.getElementById('btnDetachAll').onclick = () => {
  chrome.runtime.sendMessage({ type: 'detach_all' }, (r) => {
    document.getElementById('tabList').innerHTML = '<li>None</li>';
  });
};
