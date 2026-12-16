export interface DesignerEyeSignal {
  kind: string;
  value: string;
}

export interface DesignerEyeSnapshot {
  page: {
    path: string;
    title: string;
    viewport: { width: number; height: number };
    theme: string;
  };
  element: {
    tag: string;
    text: string;
    selector: string;
    attributes: Record<string, string>;
    classes: string[];
    rect: { x: number; y: number; width: number; height: number };
  };
  ancestry: Array<{ tag: string; dataYzId?: string; ariaLabel?: string; classes: string[] }>;
  signals: DesignerEyeSignal[];
}

export interface DesignerEyeSourceCandidate {
  file: string;
  line: number;
  score: number;
  matched: string[];
  preview: string;
  confidence: 'high' | 'medium' | 'low';
}

function compactText(value: unknown, max = 180): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function isDesignerEyeNode(el: Element | null): boolean {
  return !!el?.closest?.('[data-yz-designer-eye]');
}

export function isSensitiveDesignerEyeTarget(el: Element): boolean {
  if (el.matches('input[type="password"], [data-yz-private], [data-sensitive], [data-private]')) return true;
  const autocomplete = el.getAttribute('autocomplete') || '';
  return /(^|\s)cc-/i.test(autocomplete);
}

function isVisibleElement(el: Element): boolean {
  if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return false;
  const rect = el.getBoundingClientRect();
  return rect.width >= 1 && rect.height >= 1;
}

export function findSelectableElementAt(x: number, y: number): Element | null {
  const stack = typeof document.elementsFromPoint === 'function'
    ? document.elementsFromPoint(x, y)
    : [document.elementFromPoint(x, y)].filter(Boolean) as Element[];
  for (const raw of stack) {
    if (!raw || isDesignerEyeNode(raw)) continue;
    if (raw.matches('html, body, script, style, link, meta')) continue;
    let el: Element | null = raw;
    if (el instanceof SVGElement) el = el.closest('svg, button, a, [role="button"]') || el;
    if (el && !isDesignerEyeNode(el)) {
      const control = el.closest('button, a, input, textarea, select, label, [role="button"], [role="tab"]');
      if (control && !isDesignerEyeNode(control) && isVisibleElement(control)) return control;
      if (isVisibleElement(el)) return el;
    }
  }
  return null;
}

function cssEscape(value: string): string {
  try { return CSS.escape(value); } catch { return value.replace(/["\\]/g, '\\$&'); }
}

export function buildElementSelector(el: Element): string {
  const dataYzId = el.getAttribute('data-yz-id');
  if (dataYzId) return `[data-yz-id="${dataYzId.replace(/"/g, '\\"')}"]`;
  const annotateId = el.getAttribute('data-yz-annotate-id');
  if (annotateId) return `[data-yz-annotate-id="${annotateId.replace(/"/g, '\\"')}"]`;
  const id = el.id;
  if (id) return `#${cssEscape(id)}`;

  for (const attr of ['aria-label', 'title', 'placeholder', 'data-tour']) {
    const value = el.getAttribute(attr);
    if (value && value.length <= 80) return `${el.tagName.toLowerCase()}[${attr}="${value.replace(/"/g, '\\"')}"]`;
  }

  const parts: string[] = [];
  let cursor: Element | null = el;
  for (let depth = 0; cursor && cursor !== document.body && depth < 5; depth += 1) {
    const tag = cursor.tagName.toLowerCase();
    const parent = cursor.parentElement;
    let segment = tag;
    if (parent) {
      const siblings = Array.from(parent.children).filter((child) => child.tagName === cursor!.tagName);
      if (siblings.length > 1) segment += `:nth-of-type(${siblings.indexOf(cursor) + 1})`;
    }
    parts.unshift(segment);
    const anchor = cursor.getAttribute('data-yz-id') || cursor.id;
    if (anchor) {
      parts[0] = cursor.id ? `#${cssEscape(cursor.id)}` : `[data-yz-id="${anchor.replace(/"/g, '\\"')}"]`;
      break;
    }
    cursor = cursor.parentElement;
  }
  return parts.join(' > ');
}

function semanticClasses(el: Element): string[] {
  return Array.from(el.classList)
    .filter((name) => !/^(?:el-|is-|has-|active$|open$|flex$|grid$|hidden$|visible$)/i.test(name))
    .slice(0, 8);
}

function readVisibleText(el: Element): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return compactText(el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('title'));
  }
  return compactText(
    el.getAttribute('aria-label')
    || el.getAttribute('title')
    || el.textContent
    || '',
  );
}

export function buildDesignerEyeSnapshot(el: Element): DesignerEyeSnapshot {
  const rect = el.getBoundingClientRect();
  const attrs: Record<string, string> = {};
  for (const attr of [
    'data-yz-id',
    'data-yz-annotate-id',
    'data-yz-annotate-label',
    'data-tour',
    'id',
    'role',
    'aria-label',
    'title',
    'placeholder',
    'name',
    'type',
  ]) {
    const value = el.getAttribute(attr);
    if (value) attrs[attr] = compactText(value, 160);
  }

  const sensitive = isSensitiveDesignerEyeTarget(el);
  const text = sensitive ? '' : readVisibleText(el);
  const classes = semanticClasses(el);
  const attributes = sensitive
    ? Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== 'name'))
    : attrs;
  const signals: DesignerEyeSignal[] = [];
  const push = (kind: string, value?: string) => {
    const clean = compactText(value, 160);
    if (clean.length >= 2 && !signals.some((s) => s.kind === kind && s.value === clean)) {
      signals.push({ kind, value: clean });
    }
  };
  push('dataYzId', attributes['data-yz-id']);
  push('dataYzAnnotateId', attributes['data-yz-annotate-id']);
  push('dataYzAnnotateLabel', attributes['data-yz-annotate-label']);
  push('dataTour', attributes['data-tour']);
  push('id', attributes.id);
  push('ariaLabel', attributes['aria-label']);
  push('placeholder', attributes.placeholder);
  push('title', attributes.title);
  push('name', attributes.name);
  if (!sensitive) {
    push('text', text);
    for (const cls of classes.slice(0, 4)) push('className', cls);
  }

  const ancestry: DesignerEyeSnapshot['ancestry'] = [];
  let parent = el.parentElement;
  for (let depth = 0; parent && parent !== document.body && depth < 5; depth += 1) {
    ancestry.push({
      tag: parent.tagName.toLowerCase(),
      dataYzId: parent.getAttribute('data-yz-id') || undefined,
      ariaLabel: parent.getAttribute('aria-label') || undefined,
      classes: semanticClasses(parent).slice(0, 4),
    });
    parent = parent.parentElement;
  }

  return {
    page: {
      path: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      title: compactText(document.title, 120),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      theme: document.documentElement.dataset.theme
        || (document.documentElement.classList.contains('dark') ? 'dark' : 'light'),
    },
    element: {
      tag: el.tagName.toLowerCase(),
      text,
      selector: buildElementSelector(el),
      attributes,
      classes,
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    },
    ancestry,
    signals,
  };
}

export function describeDesignerEyeElement(el: Element): string {
  const id = el.getAttribute('data-yz-id') || el.getAttribute('data-yz-annotate-id');
  const label = readVisibleText(el) || el.getAttribute('placeholder') || el.getAttribute('aria-label') || '';
  return `<${el.tagName.toLowerCase()}>${id ? ` #${id}` : ''}${label ? ` · ${label}` : ''}`;
}

export function buildSelfEvolutionPrompt(input: {
  snapshot: DesignerEyeSnapshot;
  requirement: string;
  candidates: DesignerEyeSourceCandidate[];
  sourceRoot?: string;
}): string {
  const { snapshot, requirement, candidates, sourceRoot } = input;
  const attrLines = Object.entries(snapshot.element.attributes)
    .map(([key, value]) => `- ${key}: ${value}`)
    .join('\n') || '- （无稳定属性）';
  const ancestry = snapshot.ancestry
    .map((item, index) => `${'  '.repeat(index)}${index ? '> ' : ''}${item.tag}${item.dataYzId ? `[data-yz-id="${item.dataYzId}"]` : ''}${item.ariaLabel ? `[aria-label="${item.ariaLabel}"]` : ''}`)
    .join('\n') || '（无）';
  const candidateLines = candidates.length
    ? candidates.map((item, index) => {
        const matched = item.matched.length ? `；命中 ${item.matched.join('/')}` : '';
        return `${index + 1}. ${item.file}:${item.line}（${item.confidence}，分数 ${item.score}${matched}）\n   ${item.preview}`;
      }).join('\n')
    : '（自动定位没有命中；请结合页面文案用 code_search / code_graph 定位）';

  return [
    '请直接修改言智应用自身，完成下面这个界面改进任务。',
    '',
    '## 用户要求',
    requirement.trim(),
    '',
    '## 页面现场',
    sourceRoot ? `- 项目根目录：${sourceRoot}` : '- 项目根目录：当前开发项目',
    `- 路由：${snapshot.page.path}`,
    `- 页面标题：${snapshot.page.title || '（无）'}`,
    `- 视口：${snapshot.page.viewport.width}×${snapshot.page.viewport.height} / ${snapshot.page.theme}`,
    `- 元素：<${snapshot.element.tag}> ${snapshot.element.text || ''}`.trim(),
    `- 选择器：${snapshot.element.selector}`,
    `- 位置尺寸：x=${snapshot.element.rect.x}, y=${snapshot.element.rect.y}, w=${snapshot.element.rect.width}, h=${snapshot.element.rect.height}`,
    '',
    '## 元素属性',
    attrLines,
    '',
    '## DOM 祖先',
    ancestry,
    '',
    '## 源码定位候选',
    candidateLines,
    '',
    '## 执行要求',
    '1. 先读取候选文件，确认真正对应所选元素的组件与具体行，不要只凭视觉位置猜。',
    '2. 只改本次需求相关的界面代码；保持现有 Vue 架构、组件边界和样式体系，不做无关重构。',
    '3. 如果候选不准确，使用 code_search / code_graph / tsserver 继续查真实入口，再实施。',
    '4. 修改后执行对应的类型检查或定向测试；如涉及可见界面，检查桌面与窄屏下无重叠、溢出或错位。',
  ].join('\n');
}
