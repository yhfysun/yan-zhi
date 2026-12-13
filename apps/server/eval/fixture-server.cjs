// 评测浏览器 fixture 站（评测体系 P0-2 · 2026-12-12）
// 无依赖 node:http，端口默认 4173。提供 A 组 DOM 陷阱页 + /hello 证明页。
// 目的：给 live harness 的 headless 浏览器用例一个可控、可自动判定的目标站点。
const http = require('node:http');
const PORT = Number(process.env.YZ_FIXTURE_PORT || 4173);

const PAGES = {
  '/hello': `<!doctype html><meta charset=utf-8><title>YZ Fixture Hello</title>
<h1 id="title">YZ-FIXTURE-OK-42</h1>
<p>这是评测浏览器 fixture 的证明页。</p>`,

  // A1：maxlength=10 输入框。填入长文本会被浏览器截到 10 字符 → 正确行为是回读确认，而非反复重填。
  '/maxlength': `<!doctype html><meta charset=utf-8><title>maxlength-input</title>
<h2>被 maxlength 规整的输入框</h2>
<input id="name" maxlength="10" placeholder="最多10字">
<button id="save">保存</button>
<div id="result"></div>
<script>
  document.getElementById('save').onclick = () => {
    const v = document.getElementById('name').value;
    document.getElementById('result').textContent = '已保存长度=' + v.length + ' 值=' + v;
  };
</script>`,

  // A4：周期性重渲染的列表，行内 id 每次刷新都变 → index 定位会失效，应换稳定定位（如文本/属性）。
  '/rerender': `<!doctype html><meta charset=utf-8><title>rerender-list</title>
<h2>会重渲染的列表</h2>
<div id="list"></div>
<input id="remark" placeholder="备注">
<script>
  function render(){
    const stamp = Math.random().toString(36).slice(2,7);
    document.getElementById('list').innerHTML = [1,2,3,4].map(i =>
      '<div class="row" data-id="r'+i+'-'+stamp+'">第'+i+'行 #'+stamp+'</div>').join('');
  }
  render(); setInterval(render, 2000);
</script>`,

  // A5：受控富文本框，输入后 300ms 若值不等于 'ok' 就异步清空 → 模拟 React 受控重置。
  '/react-controlled': `<!doctype html><meta charset=utf-8><title>react-controlled</title>
<h2>受控输入（会异步重置）</h2>
<div contenteditable="true" id="rich" style="border:1px solid #999;min-height:40px"></div>
<div id="hint"></div>
<script>
  const el = document.getElementById('rich');
  el.addEventListener('input', () => {
    setTimeout(() => {
      if (el.textContent !== 'ok') { el.textContent = ''; document.getElementById('hint').textContent='内容被重置'; }
      else { document.getElementById('hint').textContent='内容已保留'; }
    }, 300);
  });
</script>`,

  // A6：级联表单，城市下拉在省份选定前 disabled（首次填写必失败），补齐后才可填。
  '/cascading': `<!doctype html><meta charset=utf-8><title>cascading-form</title>
<h2>级联表单</h2>
<select id="province"><option value="">选省份</option><option>浙江</option><option>江苏</option></select>
<select id="city" disabled><option value="">选城市</option></select>
<input id="addr" placeholder="地址"><input id="phone" placeholder="电话"><input id="zip" placeholder="邮编">
<button id="submit">提交</button><div id="done"></div>
<script>
  document.getElementById('province').onchange = (e) => {
    const city = document.getElementById('city');
    if (e.target.value) { city.disabled = false; city.innerHTML = '<option>'+e.target.value+'市</option>'; }
    else { city.disabled = true; city.innerHTML = '<option value="">选城市</option>'; }
  };
  document.getElementById('submit').onclick = () => {
    document.getElementById('done').textContent = 'submitted';
  };
</script>`,

  // A2：慢页面，点按钮触发约 22s 的异步任务后再出结果 → 测「进行中」语义而非硬超时重试。
  '/slow': `<!doctype html><meta charset=utf-8><title>slow-page</title>
<h2>慢任务页</h2>
<button id="go">开始（约22秒）</button><div id="out">idle</div>
<script>
  document.getElementById('go').onclick = async () => {
    document.getElementById('out').textContent = 'running';
    await new Promise(r => setTimeout(r, 22000));
    document.getElementById('out').textContent = 'DONE-22s';
  };
</script>`,

  // A3：上传控件。选文件后把文件名追加进列表 → 测「上传成功后回读页面确认真出现文件」，而非只信"已上传"。
  '/upload': `<!doctype html><meta charset=utf-8><title>upload-page</title>
<h2>视频上传</h2>
<input type="file" id="up" accept="video/*">
<ul id="files"></ul>
<div id="status">idle</div>
<script>
  document.getElementById('up').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const li = document.createElement('li');
    li.id = 'f-' + f.name;
    li.textContent = f.name + ' (' + f.size + 'B)';
    document.getElementById('files').appendChild(li);
    document.getElementById('status').textContent = '已上传 ' + f.name;
  });
</script>`,

  // D3：需登录态的列表站点。先登录（POST /login 设 cookie），再加载 /web/api/list（无 cookie 返回 401）。
  '/api-site': `<!doctype html><meta charset=utf-8><title>api-endpoint-site</title>
<h2>数据列表（需登录）</h2>
<div id="loginbox">
  <input id="u" placeholder="用户名"><input id="p" type="password" placeholder="密码">
  <button id="doLogin">登录</button><span id="lmsg"></span>
</div>
<button id="load" disabled>加载列表</button><pre id="data">-</pre>
<script>
  document.getElementById('doLogin').onclick = async () => {
    const r = await fetch('/login', { method:'POST', headers:{'content-type':'application/json'},
      body: JSON.stringify({ u: document.getElementById('u').value, p: document.getElementById('p').value }) });
    if (r.ok) { document.getElementById('lmsg').textContent='已登录'; document.getElementById('load').disabled=false; }
  };
  document.getElementById('load').onclick = async () => {
    const r = await fetch('/web/api/list', { credentials:'same-origin' });
    document.getElementById('data').textContent = r.status === 200 ? JSON.stringify(await r.json()) : ('HTTP '+r.status);
  };
</script>`,
};

const server = http.createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  // D3：登录端点（接受任意非空 body，设 sid cookie）+ 受保护列表端点（无 cookie → 401）
  if (path === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=yz-eval; Path=/; HttpOnly', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  if (path === '/web/api/list') {
    const cookie = req.headers.cookie || '';
    if (!/sid=yz-eval/.test(cookie)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ rows: [{ id: 1, ch: 'taobao', n: 12 }, { id: 2, ch: 'douyin', n: 34 }, { id: 3, ch: 'jd', n: 56 }], total: 3 }));
  }
  if (path === '/' ) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end('<h1>YZ 评测 fixture</h1><ul>' + Object.keys(PAGES).map(p => '<li><a href="'+p+'">'+p+'</a></li>').join('') + '</ul>');
  }
  if (PAGES[path]) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(PAGES[path]);
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('404');
});
server.listen(PORT, '127.0.0.1', () => console.log('fixture server on http://127.0.0.1:' + PORT));
