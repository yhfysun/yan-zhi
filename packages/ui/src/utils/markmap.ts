import type { Markmap as MarkmapInstance } from 'markmap-view';

/**
 * markmap 交互式思维导图渲染（丝滑感来源）：
 * - markmap-lib Transformer 把标准 Markdown 大纲转成树；
 * - markmap-view Markmap.create 渲染 D3 曲线分支，自带滚轮缩放、拖拽平移、点击折叠、过渡动画。
 * 库走动态 import（代码分割，仅在真正出现 ```markmap 块时才加载 ~300KB）。
 * 配套样式见 markmapView.css（非 scoped，注入 <style> 走应用 CSP，与 mermaid 同路径）。
 */

export type MarkmapHandle = {
  markmap: MarkmapInstance;
  fit: () => void;
  destroy: () => void;
};

let libPromise: Promise<{ Transformer: any; Markmap: any }> | null = null;

async function loadMarkmap() {
  if (!libPromise) {
    libPromise = Promise.all([import('markmap-lib'), import('markmap-view')]).then(([lib, view]) => ({
      Transformer: lib.Transformer,
      Markmap: view.Markmap,
    }));
  }
  return libPromise;
}

function countNodes(node: unknown): number {
  if (!node || typeof node !== 'object') return 0;
  const children = (node as { children?: unknown }).children;
  return 1 + (Array.isArray(children) ? children.reduce<number>((sum, c) => sum + countNodes(c), 0) : 0);
}

export async function renderMarkmap(container: HTMLElement, markdown: string): Promise<MarkmapHandle | null> {
  try {
    const mod = await loadMarkmap();
    const { root } = new mod.Transformer().transform(markdown);
    // 高度按节点数自适应：一两根线时紧凑（150px），内容多再逐步撑到上限，避免大留白
    const total = countNodes(root);
    container.style.height = `${Math.max(150, Math.min(400, 96 + total * 22))}px`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'yz-markmap-svg');
    container.replaceChildren(svg);
    const markmap = mod.Markmap.create(
      svg,
      {
        duration: 450,
        maxWidth: 260,
        colorFreezeLevel: 2,
        initialExpandLevel: -1,
        zoom: true,
        pan: true,
      },
      root,
    );
    void markmap.fit();
    // 贴合内容真实高度：markmap 内容多为横向展开，固定盒高会大片留白。
    // fit 后量内容包围盒，按其视觉高度（受宽度约束的缩放比）收紧盒子，再重新居中。
    setTimeout(() => {
      try {
        const gEl = svg.querySelector('g') as SVGGElement | null;
        const bb = gEl?.getBBox?.();
        if (!bb || bb.height <= 0 || bb.width <= 0) return;
        const boxW = container.clientWidth || 360;
        const scale = Math.min(3, (boxW * 0.95) / bb.width);
        if (!Number.isFinite(scale) || scale <= 0) return;
        const hug = Math.max(130, Math.min(400, bb.height * scale + 26));
        container.style.height = `${Math.round(hug)}px`;
        void markmap.fit();
      } catch { /* 保持初始自适应高度 */ }
    }, 650);
    return {
      markmap,
      fit: () => void markmap.fit(),
      destroy: () => {
        try { markmap.setData(null); } catch { /* 已销毁 */ }
        svg.remove();
      },
    };
  } catch {
    // 库加载或渲染失败（受限 DOM 环境等）：交回调用方退回代码块展示
    return null;
  }
}

function decodeSrc(b64: string): string {
  try {
    return decodeURIComponent(escape(atob(b64)));
  } catch {
    return '';
  }
}

/**
 * 把 preview 容器里的 `.md-markmap` 占位升级为交互式导图（幂等）。
 * 占位由 createMarkdownIt({ markmap: true }) 生成，data-src 存 base64 大纲。
 * 返回句柄列表，供调用方在重渲染/卸载时 destroy。
 */
export async function enhanceMarkmapBlocks(root: HTMLElement | null, handles: MarkmapHandle[]): Promise<MarkmapHandle[]> {
  if (!root) return handles;
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('.md-markmap:not([data-done])'));
  for (const block of blocks) {
    block.setAttribute('data-done', '1');
    const markdown = decodeSrc(block.getAttribute('data-src') || '').trim();
    if (!markdown) continue;

    const wrap = document.createElement('div');
    wrap.className = 'yz-markmap';
    const canvas = document.createElement('div');
    canvas.className = 'yz-markmap-canvas';
    const bar = document.createElement('div');
    bar.className = 'yz-markmap-bar';
    bar.innerHTML = '<span>思维导图 · 滚轮缩放 / 拖拽平移 / 点节点折叠</span>';
    const fullBtn = document.createElement('button');
    fullBtn.type = 'button';
    fullBtn.textContent = '全屏';
    bar.appendChild(fullBtn);
    wrap.append(canvas, bar);
    block.replaceWith(wrap);

    const handle = await renderMarkmap(canvas, markdown);
    if (!handle) {
      // 库加载/渲染失败：退回显示原始大纲，不留空白
      const fallback = document.createElement('pre');
      const codeEl = document.createElement('code');
      codeEl.textContent = markdown;
      fallback.appendChild(codeEl);
      canvas.replaceWith(fallback);
      continue;
    }
    let fullscreen = false;
    fullBtn.addEventListener('click', () => {
      fullscreen = !fullscreen;
      wrap.classList.toggle('yz-markmap-full', fullscreen);
      fullBtn.textContent = fullscreen ? '退出全屏' : '全屏';
      requestAnimationFrame(() => handle.fit());
    });
    const onResize = () => handle.fit();
    window.addEventListener('resize', onResize);
    handles.push({
      markmap: handle.markmap,
      fit: handle.fit,
      destroy: () => { window.removeEventListener('resize', onResize); handle.destroy(); },
    });
  }
  return handles;
}
