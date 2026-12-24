// 2026-12-24：Archify（https://github.com/tt-a1i/archify，Apache-2.0）方法融入。
// 按仓库既有第三方 Skill 融入原则：只在言智内置技能里提炼方法并附自研离线交互模板，
// 不整包引入上游 27MB CLI/代码分析依赖；触发命中后由内置智能体写独立 HTML/SVG 交付。

export interface ArchifySkillSeed {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  body: string;
  filesJson?: string;
}

const ARCHIFY_TEMPLATE = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Archify 交互架构图</title>
<style>
:root{--bg:#f5f7fb;--panel:#ffffff;--ink:#0f172a;--muted:#64748b;--line:#cbd5e1;--accent:#2563eb;--accent-soft:#dbeafe;--group:#eef2f7;--shadow:0 2px 8px rgba(15,23,42,.08)}
body[data-theme=dark]{--bg:#0b1220;--panel:#111a2e;--ink:#e5edf8;--muted:#94a3b8;--line:#334155;--accent:#60a5fa;--accent-soft:#1e3a5f;--group:#162033;--shadow:0 2px 8px rgba(0,0,0,.35)}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font-family:"Segoe UI","Microsoft YaHei",sans-serif}
.bar{height:56px;flex:none;display:flex;align-items:center;gap:16px;padding:0 18px;background:var(--panel);border-bottom:1px solid var(--line)}
.brand{min-width:0;flex:1;display:flex;align-items:baseline;gap:10px;overflow:hidden}
.brand strong{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand span{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tools{display:flex;align-items:center;gap:8px;flex:none}
.tools input{width:220px;height:32px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--bg);color:var(--ink);font-size:12px;outline:none}
.tools input:focus{border-color:var(--accent)}
.tools button{height:32px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--panel);color:var(--ink);font-size:12px;cursor:pointer}
.tools button:hover{border-color:var(--accent);color:var(--accent)}
.main{flex:1;min-height:0;display:flex}
#stage{position:relative;flex:1;min-width:0;overflow:hidden}
#diagram{width:100%;height:100%;display:block;touch-action:none;cursor:grab}
#diagram.dragging{cursor:grabbing}
.hint{position:absolute;left:14px;bottom:12px;font-size:11px;color:var(--muted);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 10px;pointer-events:none}
.empty{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted);font-size:13px;pointer-events:none}
#panel{width:320px;flex:none;border-left:1px solid var(--line);background:var(--panel);padding:16px;overflow:auto}
#panel h2{font-size:14px;margin:0 0 8px}
#panel .sub{font-size:12px;color:var(--muted);line-height:1.6}
#panel .node-title{font-size:17px;font-weight:700;margin:0 0 4px}
#panel .node-sub{font-size:12px;color:var(--muted);margin-bottom:12px}
#panel .tag{display:inline-block;font-size:10px;padding:2px 7px;border-radius:999px;background:var(--accent-soft);color:var(--accent);margin:0 6px 10px 0}
#panel .section-label{font-size:11px;font-weight:700;color:var(--muted);letter-spacing:.04em;margin:14px 0 6px}
#panel .summary{font-size:12px;line-height:1.65}
#panel ul{padding-left:16px;margin:0}
#panel li{font-size:12px;line-height:1.6;margin-bottom:5px;word-break:break-word}
#panel code{font-family:Consolas,monospace;font-size:11px;background:var(--group);padding:1px 4px;border-radius:4px}
@media(max-width:820px){.main{flex-direction:column}#panel{width:100%;height:36%;border-left:0;border-top:1px solid var(--line)}.tools input{width:140px}.brand span{display:none}}
</style>
</head>
<body data-theme="light">
<header class="bar">
  <div class="brand"><strong id="title"></strong><span id="subtitle"></span></div>
  <div class="tools">
    <input id="search" placeholder="搜索节点 / 角色 / 文件" autocomplete="off">
    <button id="fit" type="button">适合画布</button>
    <button id="export-svg" type="button">导出 SVG</button>
    <button id="theme" type="button">深色</button>
  </div>
</header>
<div class="main">
  <div id="stage">
    <svg id="diagram" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="交互架构图">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b"></path>
        </marker>
      </defs>
      <g id="scene"></g>
    </svg>
    <div class="empty" id="empty">把本文件的 ARCHIFY_DATA 替换为真实项目节点与依赖关系</div>
    <div class="hint">拖动平移 · 滚轮缩放 · 点击节点看证据</div>
  </div>
  <aside id="panel">
    <h2>节点详情</h2>
    <div class="sub">点击任意节点查看职责、证据文件与调用关系。搜索框可高亮匹配节点。</div>
  </aside>
</div>
<script>
const COLORS={
  light:{bg:'#f5f7fb',panel:'#ffffff',ink:'#0f172a',muted:'#64748b',line:'#cbd5e1',accent:'#2563eb',accentSoft:'#dbeafe',group:'#eef2f7',edge:'#64748b'},
  dark:{bg:'#0b1220',panel:'#111a2e',ink:'#e5edf8',muted:'#94a3b8',line:'#334155',accent:'#60a5fa',accentSoft:'#1e3a5f',group:'#162033',edge:'#94a3b8'}
};
/* 唯一需要替换的数据：nodes 必填 id/label，role/group/sublabel/summary/evidence 建议填写；edges 用 from/to。 */
const ARCHIFY_DATA={
  title:'项目架构图',
  subtitle:'替换 ARCHIFY_DATA 后保存为独立 HTML',
  nodes:[],
  edges:[],
  groups:[]
};
const NS='http://www.w3.org/2000/svg';
const svg=document.getElementById('diagram');
const scene=document.getElementById('scene');
const stage=document.getElementById('stage');
const panel=document.getElementById('panel');
const empty=document.getElementById('empty');
const state={x:0,y:0,k:1,drag:null,selected:'',query:'',theme:'light'};
let layoutData=null;

function el(name,attrs,text){
  const node=document.createElementNS(NS,name);
  if(attrs){Object.keys(attrs).forEach(function(key){node.setAttribute(key,String(attrs[key]));});}
  if(text!==undefined)node.textContent=text;
  return node;
}
function esc(value){
  return String(value===undefined||value===null?'':value)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function colors(){return COLORS[state.theme]||COLORS.light;}
function buildLayout(){
  const rawNodes=Array.isArray(ARCHIFY_DATA.nodes)?ARCHIFY_DATA.nodes:[];
  const nodes=rawNodes.map(function(n,i){return Object.assign({},n,{id:String(n.id||('n'+i))});});
  const edges=(Array.isArray(ARCHIFY_DATA.edges)?ARCHIFY_DATA.edges:[]).filter(function(e){return e&&e.from&&e.to;});
  const groups=Array.isArray(ARCHIFY_DATA.groups)?ARCHIFY_DATA.groups:[];
  if(!nodes.length)return null;
  const hasGroups=groups.length>0&&nodes.some(function(n){return !!n.group;});
  const columns=new Map();
  if(hasGroups){
    groups.forEach(function(g,i){columns.set(String(g.id),i);});
    nodes.forEach(function(n){const key=String(n.group||'未分组');if(!columns.has(key))columns.set(key,columns.size);});
  }else{
    const indeg=new Map(nodes.map(function(n){return [n.id,0];}));
    edges.forEach(function(e){if(indeg.has(e.to))indeg.set(e.to,(indeg.get(e.to)||0)+1);});
    const depth=new Map();
    const queue=[];
    nodes.forEach(function(n){if((indeg.get(n.id)||0)===0){depth.set(n.id,0);queue.push(n.id);}});
    if(!queue.length)nodes.forEach(function(n){depth.set(n.id,0);queue.push(n.id);});
    while(queue.length){
      const id=queue.shift();
      const d=depth.get(id)||0;
      edges.filter(function(e){return e.from===id;}).forEach(function(e){
        if(!indeg.has(e.to))return;
        const nd=Math.max(depth.has(e.to)?depth.get(e.to):0,d+1);
        depth.set(e.to,nd);
        indeg.set(e.to,(indeg.get(e.to)||1)-1);
        if((indeg.get(e.to)||0)<=0)queue.push(e.to);
      });
    }
    nodes.forEach(function(n){if(!depth.has(n.id))depth.set(n.id,0);});
    columns.set(-1,0);
    const values=Array.from(new Set(Array.from(depth.values()))).sort(function(a,b){return a-b;});
    const sorted=new Map();
    values.forEach(function(v,i){sorted.set(v,i);});
    nodes.forEach(function(n){const key=sorted.get(depth.get(n.id)||0);if(!columns.has(key))columns.set(key,0);});
    const byKey=new Map();
    nodes.forEach(function(n){const key=sorted.get(depth.get(n.id)||0);if(!byKey.has(key))byKey.set(key,[]);byKey.get(key).push(n);});
    return placeNodes(nodes,edges,groups,byKey,Array.from(byKey.keys()).sort(function(a,b){return a-b;}),hasGroups);
  }
  const byKey=new Map();
  nodes.forEach(function(n){const key=hasGroups?String(n.group||'未分组'):String(columns.get(n.id)||0);if(!byKey.has(key))byKey.set(key,[]);byKey.get(key).push(n);});
  const known=groups.map(function(g){return String(g.id);}).filter(function(id){return byKey.has(id);});
  const extra=Array.from(byKey.keys()).filter(function(k){return known.indexOf(k)<0;});
  return placeNodes(nodes,edges,groups,byKey,known.concat(extra),hasGroups);
}
function placeNodes(nodes,edges,groups,byKey,keys,hasGroups){
  const w=220,h=86,gapX=90,gapY=28,margin=64;
  const positions=new Map();
  let maxBottom=margin;
  let col=0;
  keys.forEach(function(key){
    const list=byKey.get(key)||[];
    let y=margin;
    list.forEach(function(n){
      const x=margin+col*(w+gapX);
      positions.set(n.id,Object.assign({},n,{x:x,y:y,w:w,h:h}));
      y+=h+gapY;
    });
    maxBottom=Math.max(maxBottom,y);
    col+=1;
  });
  const width=margin+keys.length*(w+gapX);
  const height=maxBottom+margin;
  const placedEdges=edges.filter(function(e){return positions.has(e.from)&&positions.has(e.to);});
  return {nodes:nodes.map(function(n){return positions.get(n.id);}),edges:placedEdges,groups:groups,width:width,height:height,hasGroups:hasGroups};
}
function nodeCenterRight(n){return {x:n.x+n.w,y:n.y+n.h/2};}
function nodeCenterLeft(n){return {x:n.x,y:n.y+n.h/2};}
function edgePath(a,b,sameColumn){
  if(sameColumn){
    const ax=a.x+a.w, ay=a.y+a.h*0.35, bx=b.x+b.w, by=b.y+b.h*0.65;
    return 'M '+ax+' '+ay+' C '+(ax+70)+' '+ay+', '+(bx+70)+' '+by+', '+bx+' '+by;
  }
  const ax=a.x+a.w, ay=a.y+a.h/2, bx=b.x, by=b.y+b.h/2;
  const dx=Math.max(60,Math.abs(bx-ax)*0.45);
  return 'M '+ax+' '+ay+' C '+(ax+dx)+' '+ay+', '+(bx-dx)+' '+by+', '+bx+' '+by;
}
function matchesQuery(n,query){
  if(!query)return true;
  const evidence=(n.evidence||[]).map(function(e){return (e.file||'')+' '+(e.line||'')+' '+(e.note||'');}).join(' ');
  return [n.label,n.sublabel,n.role,n.summary,evidence].join(' ').toLowerCase().indexOf(query)>=0;
}
function render(){
  const c=colors();
  scene.innerHTML='';
  state.theme=document.body.getAttribute('data-theme')==='dark'?'dark':'light';
  document.getElementById('title').textContent=ARCHIFY_DATA.title||'项目架构图';
  document.getElementById('subtitle').textContent=ARCHIFY_DATA.subtitle||'';
  layoutData=buildLayout();
  if(!layoutData){empty.style.display='grid';panel.innerHTML='<h2>节点详情</h2><div class="sub">当前 ARCHIFY_DATA.nodes 为空。把真实项目节点与依赖填进来即可渲染交互架构图。</div>';return;}
  empty.style.display='none';
  const query=state.query.trim().toLowerCase();
  const matched=new Set();
  layoutData.nodes.forEach(function(n){if(matchesQuery(n,query))matched.add(n.id);});
  if(state.selected){
    layoutData.nodes.forEach(function(n){
      if(n.id===state.selected){matched.add(n.id);}
    });
    layoutData.edges.forEach(function(e){
      if(e.from===state.selected||e.to===state.selected){matched.add(e.from);matched.add(e.to);}
    });
  }
  layoutData.groups.forEach(function(group){
    const id=String(group.id);
    const list=layoutData.nodes.filter(function(n){return String(n.group||'')===id;});
    if(!list.length)return;
    const minX=Math.min.apply(null,list.map(function(n){return n.x;}))-18;
    const minY=Math.min.apply(null,list.map(function(n){return n.y;}))-38;
    const maxX=Math.max.apply(null,list.map(function(n){return n.x+n.w;}))+18;
    const maxY=Math.max.apply(null,list.map(function(n){return n.y+n.h;}))+18;
    scene.appendChild(el('rect',{x:minX,y:minY,width:maxX-minX,height:maxY-minY,rx:14,fill:c.group,stroke:c.line,'stroke-dasharray':'6 6'}));
    scene.appendChild(el('text',{x:minX+12,y:minY+20,fill:c.muted,'font-size':12,'font-weight':600},group.label||id));
  });
  const byId=new Map(layoutData.nodes.map(function(n){return [n.id,n];}));
  layoutData.edges.forEach(function(edge){
    const a=byId.get(edge.from),b=byId.get(edge.to);
    if(!a||!b)return;
    const hot=state.selected&&(edge.from===state.selected||edge.to===state.selected);
    const path=edgePath(a,b,Math.abs(a.x-b.x)<1);
    scene.appendChild(el('path',{d:path,fill:'none',stroke:hot?c.accent:c.edge,'stroke-width':hot?2.6:1.6,'stroke-opacity':hot?1:.72,'marker-end':'url(#arrow)'}));
    if(edge.label){
      const ax=a.x+a.w+(a.x<b.x?36:0), ay=a.y+a.h/2-8;
      scene.appendChild(el('text',{x:(a.x+a.w+b.x)/2,y:(a.y+a.h/2+b.y+b.h/2)/2-8,'text-anchor':'middle',fill:hot?c.accent:c.muted,'font-size':10},edge.label));
    }
  });
  layoutData.nodes.forEach(function(n){
    const selected=n.id===state.selected;
    const dim=!!query&&!matched.has(n.id);
    const g=el('g',{transform:'translate('+n.x+' '+n.y+')',opacity:dim?0.24:1,style:'cursor:pointer'});
    g.appendChild(el('rect',{x:0,y:0,width:n.w,height:n.h,rx:10,fill:c.panel,stroke:selected?c.accent:(matched.has(n.id)&&query?c.accent:c.line),'stroke-width':selected?2.4:1.4}));
    if(n.role)g.appendChild(el('text',{x:14,y:20,fill:c.accent,'font-size':9,'font-weight':700},String(n.role).toUpperCase()));
    g.appendChild(el('text',{x:14,y:43,fill:c.ink,'font-size':14,'font-weight':650},String(n.label||n.id).slice(0,22)));
    if(n.sublabel)g.appendChild(el('text',{x:14,y:63,fill:c.muted,'font-size':11},String(n.sublabel).slice(0,32)));
    if(Array.isArray(n.evidence)&&n.evidence.length)g.appendChild(el('text',{x:n.w-12,y:n.h-10,'text-anchor':'end',fill:c.muted,'font-size':9},n.evidence.length+' 条证据'));
    g.addEventListener('click',function(ev){ev.stopPropagation();selectNode(n.id);});
    scene.appendChild(g);
  });
  applyTransform();
  if(!stage.dataset.fitted){fit();stage.dataset.fitted='1';}
  updatePanel();
}
function applyTransform(){scene.setAttribute('transform','translate('+state.x+' '+state.y+') scale('+state.k+')');}
function fit(){
  if(!layoutData)return;
  const w=stage.clientWidth||1200,h=stage.clientHeight||760;
  const k=Math.min(1.15,Math.max(0.3,Math.min((w-40)/layoutData.width,(h-40)/layoutData.height)));
  state.k=k;
  state.x=(w-layoutData.width*k)/2;
  state.y=(h-layoutData.height*k)/2;
  applyTransform();
}
function selectNode(id){
  state.selected=state.selected===id?'':id;
  render();
}
function updatePanel(){
  if(!layoutData){return;}
  if(!state.selected){
    panel.innerHTML='<h2>节点详情</h2><div class="sub">点击任意节点查看职责、证据文件与调用关系。搜索框可高亮匹配节点。</div>';
    return;
  }
  const n=layoutData.nodes.find(function(item){return item.id===state.selected;});
  if(!n){return;}
  const rel=layoutData.edges.filter(function(e){return e.from===n.id||e.to===n.id;});
  let html='<div class="node-title">'+esc(n.label||n.id)+'</div>';
  if(n.sublabel)html+='<div class="node-sub">'+esc(n.sublabel)+'</div>';
  if(n.role)html+='<span class="tag">'+esc(n.role)+'</span>';
  if(n.group)html+='<span class="tag">'+esc(n.group)+'</span>';
  if(n.summary)html+='<div class="section-label">职责</div><div class="summary">'+esc(n.summary)+'</div>';
  html+='<div class="section-label">代码证据</div>';
  if(Array.isArray(n.evidence)&&n.evidence.length){
    html+='<ul>'+n.evidence.map(function(e){return '<li><code>'+esc(e.file||'')+(e.line?':'+esc(e.line):'')+'</code>'+(e.note?' — '+esc(e.note):'')+'</li>';}).join('')+'</ul>';
  }else{
    html+='<div class="summary">待核实：该节点尚未关联源码证据。</div>';
  }
  html+='<div class="section-label">关联关系</div>';
  html+='<ul>'+rel.map(function(e){
    const other=byIdLabel(e.from===n.id?e.to:e.from);
    return '<li>'+esc(e.from)+' → '+esc(e.to)+(e.label?'：'+esc(e.label):'')+'（'+esc(other)+'）</li>';
  }).join('')+'</ul>';
  panel.innerHTML=html;
}
function byIdLabel(id){
  const hit=layoutData&&layoutData.nodes.find(function(n){return n.id===id;});
  return hit?(hit.label||hit.id):id;
}
svg.addEventListener('pointerdown',function(ev){
  if(ev.target.closest&&ev.target.closest('g[style]'))return;
  state.drag={sx:ev.clientX,sy:ev.clientY,ox:state.x,oy:state.y};
  svg.classList.add('dragging');
  try{svg.setPointerCapture(ev.pointerId);}catch(e){}
});
svg.addEventListener('pointermove',function(ev){
  if(!state.drag)return;
  state.x=state.drag.ox+(ev.clientX-state.drag.sx);
  state.y=state.drag.oy+(ev.clientY-state.drag.sy);
  applyTransform();
});
function endDrag(){state.drag=null;svg.classList.remove('dragging');}
svg.addEventListener('pointerup',endDrag);
svg.addEventListener('pointercancel',endDrag);
svg.addEventListener('wheel',function(ev){
  ev.preventDefault();
  const rect=svg.getBoundingClientRect();
  const mx=ev.clientX-rect.left,my=ev.clientY-rect.top;
  const old=state.k,next=Math.min(2.5,Math.max(0.3,old*(ev.deltaY<0?1.1:0.9)));
  state.x=mx-(mx-state.x)*(next/old);
  state.y=my-(my-state.y)*(next/old);
  state.k=next;applyTransform();
},{passive:false});
svg.addEventListener('click',function(){if(state.selected){state.selected='';render();}});
document.getElementById('search').addEventListener('input',function(ev){state.query=ev.target.value||'';render();});
document.getElementById('fit').addEventListener('click',function(){stage.dataset.fitted='1';fit();});
document.getElementById('theme').addEventListener('click',function(){
  const next=document.body.getAttribute('data-theme')==='dark'?'light':'dark';
  document.body.setAttribute('data-theme',next);
  document.getElementById('theme').textContent=next==='dark'?'浅色':'深色';
  render();
});
document.getElementById('export-svg').addEventListener('click',function(){
  if(!layoutData)return;
  const clone=svg.cloneNode(true);
  clone.setAttribute('width',String(Math.ceil(layoutData.width)));
  clone.setAttribute('height',String(Math.ceil(layoutData.height)));
  clone.setAttribute('viewBox','0 0 '+layoutData.width+' '+layoutData.height);
  const cloneScene=clone.querySelector('#scene');
  if(cloneScene)cloneScene.setAttribute('transform','');
  const xml=new XMLSerializer().serializeToString(clone);
  const blob=new Blob([xml],{type:'image/svg+xml;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=(ARCHIFY_DATA.title||'archify-diagram')+'.svg';
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(url);},1000);
});
window.addEventListener('resize',function(){if(layoutData){fit();}});
render();
</script>
</body>
</html>`;

const ARCHIFY_BODY = `# 项目架构可视化（Archify 方法融入）

当用户要“看懂项目 / 画架构图 / 模块关系 / 调用链 / 时序图 / 数据流 / 状态生命周期 / ER 图”时，不要只贴一段 Mermaid 或文字清单；交付一个可离线打开、可交互的 HTML，必要时附 SVG。

## 先取证，再画图
- 先用 \`code_graph\` / \`code_refs\` / \`code_search\` / \`file_list\` / \`file_read\` 读真实源码、入口、调用链和依赖；节点与边必须能落到 \`文件:行号\` 或明确符号。
- 证据不足的节点写“待核实”，不编造模块、接口、依赖或数据流。
- 一张图回答一个主问题：谁发起 → 经过哪些角色 → 关键守卫/失败分支在哪 → 最终结果是什么。把关键失败路径和结果放上画布，别只画快乐路径。
- 图类型按问题选：组件/边界用 architecture，流程/工具调用用 workflow，请求往返用 sequence，管线用 dataflow，状态用 lifecycle，表关系用 erd，其余按需用 class/tree/timeline/waterfall。

## 产物与模板
- 在 \`.archify/<type>-<slug>-<YYYYMMDD-HHMMSS>/<slug>.html\` 写独立 HTML；需要图片时导出 \`.svg\`。
- 读 \`references/interactive-template.html\`，复制后替换 \`ARCHIFY_DATA\` 的 \`nodes / edges / groups\`；可直接在其上增强样式。
- 节点：\`{id,label,sublabel,role,group,summary,evidence:[{file,line,note}]}\`；边：\`{from,to,label,kind}\`。
- 必须保留：拖动/滚轮缩放、节点搜索、点击节点右侧详情（职责 + 代码证据 + 关联关系）、浅色/深色切换、导出 SVG；全部内联，禁止 CDN 和外部脚本。

## 质量红线
- 默认视图能看清全部主节点；文字不重叠、连线不穿节点中心；节点/边 ID 对得上，无悬空边。
- 角色用语义小标签区分；证据引用真实存在，不把示例数据当项目事实。
- 交付时报告 HTML 路径和一句核心结论；若模板或源码不完整，明确说明待核实项。`;

export const ARCHIFY_SKILL_SEEDS: ArchifySkillSeed[] = [
  {
    id: 'skill_archify',
    name: '项目架构可视化（Archify）',
    category: '开发',
    description: '把项目架构、模块依赖、调用链、时序、数据流、状态生命周期或 ER 关系转成可离线打开、可交互的 HTML/SVG 架构图；基于源码证据生成，支持搜索节点、查看证据与导出 SVG。',
    triggers: [
      '架构图', '项目架构', '系统架构', '模块关系', '依赖图', '调用链',
      '调用关系图', '时序图', '流程图', '数据流图', '状态机', '生命周期图',
      'ER图', '类图', '时间线', '瀑布图', '代码地图', '架构可视化',
      '可视化架构', '项目地图', '代码架构', 'archify',
    ],
    body: ARCHIFY_BODY,
    filesJson: JSON.stringify([
      { path: 'references/interactive-template.html', content: ARCHIFY_TEMPLATE },
    ]),
  },
];
