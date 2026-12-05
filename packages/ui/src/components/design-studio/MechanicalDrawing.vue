<template>
  <section class="mechanical-drawing" :class="`is-${view}`" aria-label="MB-120 机械工程图">
    <div class="mechanical-sheet">
      <header class="mechanical-sheet-head">
        <div>
          <small>MB-120 / BRACKET ASSEMBLY</small>
          <strong>立板 · 工程图</strong>
        </div>
        <div class="mechanical-sheet-meta">
          <span>单位 mm</span>
          <span>比例 1:2</span>
          <span>A2</span>
        </div>
      </header>

      <svg
        v-if="view === 'drawing'"
        class="mechanical-svg"
        viewBox="0 0 1000 620"
        role="img"
        aria-label="MB-120 立板主视图、右视图和尺寸标注"
      >
        <rect class="sheet-grid-minor" x="0" y="0" width="1000" height="620" />
        <g class="sheet-grid">
          <path d="M0 31h1000M0 62h1000M0 93h1000M0 124h1000M0 155h1000M0 186h1000M0 217h1000M0 248h1000M0 279h1000M0 310h1000M0 341h1000M0 372h1000M0 403h1000M0 434h1000M0 465h1000M0 496h1000M0 527h1000M0 558h1000M0 589h1000" />
          <path d="M31 0v620M62 0v620M93 0v620M124 0v620M155 0v620M186 0v620M217 0v620M248 0v620M279 0v620M310 0v620M341 0v620M372 0v620M403 0v620M434 0v620M465 0v620M496 0v620M527 0v620M558 0v620M589 0v620M620 0v620M651 0v620M682 0v620M713 0v620M744 0v620M775 0v620M806 0v620M837 0v620M868 0v620M899 0v620M930 0v620M961 0v620M992 0v620" />
        </g>

        <g class="part-main">
          <rect x="108" y="106" width="372" height="372" rx="18" />
          <circle cx="294" cy="204" r="80" />
          <circle cx="294" cy="204" r="43" />
          <circle cx="294" cy="204" r="18" />
          <circle cx="152" cy="142" r="11" />
          <circle cx="436" cy="142" r="11" />
          <circle cx="152" cy="442" r="11" />
          <circle cx="436" cy="442" r="11" />
          <path d="M184 374h220l-60 60H244z" />
          <rect x="342" y="430" width="112" height="27" rx="3" />
        </g>

        <g class="part-side">
          <path d="M592 118h76v330h-76z" />
          <path d="M668 164h104v15H668zM668 274h104v15H668zM668 384h104v15H668z" />
          <circle cx="630" cy="218" r="19" />
          <path class="hidden-line" d="M612 166h34M612 396h34" />
        </g>

        <g class="dimension-lines">
          <path d="M108 526h372M108 516v20M480 516v20" />
          <path d="M68 106v372M58 106h20M58 478h20" />
          <path d="M196 72v34M294 72v34M392 72v34" />
          <path d="M294 86v-22M284 78h20" />
          <path d="M506 142h62M506 442h62" />
        </g>
        <g class="dimension-text">
          <text x="294" y="546">240.0</text>
          <text x="50" y="294" transform="rotate(-90 50 294)">240.0</text>
          <text x="294" y="66">2 × Ø32 H7</text>
          <text x="534" y="128">Ø32</text>
          <text x="534" y="462">4 × Ø9 THRU</text>
          <text x="694" y="96">右视图</text>
        </g>

        <g class="datum-lines">
          <path d="M240 88h108" />
          <path d="M294 88v18" />
          <text x="350" y="84">DATUM A</text>
        </g>

        <g class="callout">
          <path d="M252 309h90l38-31" />
          <circle cx="252" cy="309" r="3" />
          <text x="383" y="272">R12</text>
          <text x="696" y="188">12.0</text>
          <text x="696" y="298">240.0</text>
          <text x="696" y="408">8.0</text>
        </g>

        <g class="sheet-footer">
          <path d="M48 572h904M660 536v78M790 536v78" />
          <text x="58" y="590">材料 6061-T6 · 表面阳极氧化</text>
          <text x="674" y="552">图号 MB120-02</text>
          <text x="674" y="590">版本 rev 08</text>
          <text x="804" y="552">比例 1:2</text>
          <text x="804" y="590">A2 · 第三视角</text>
        </g>
      </svg>

      <svg
        v-else
        class="mechanical-svg is-solid"
        viewBox="0 0 1000 620"
        role="img"
        aria-label="MB-120 零件立体演示与装配分解"
      >
        <defs>
          <linearGradient id="metal-front" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stop-color="#d8dfdc" />
            <stop offset="0.55" stop-color="#aeb8b3" />
            <stop offset="1" stop-color="#8f9b96" />
          </linearGradient>
          <linearGradient id="metal-side" x1="0" x2="1">
            <stop offset="0" stop-color="#75827d" />
            <stop offset="1" stop-color="#596662" />
          </linearGradient>
          <filter id="solid-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#14201c" flood-opacity=".18" />
          </filter>
        </defs>
        <rect class="solid-stage" width="1000" height="620" rx="10" />
        <g :class="{ 'is-exploded': view === 'exploded' }" filter="url(#solid-shadow)">
          <path fill="url(#metal-side)" d="M267 161l205-86v366l-205 95z" />
          <path fill="url(#metal-front)" d="M267 161l205-86 222 92-205 98z" />
          <path fill="#c6ceca" d="M489 265l205-98v127l-205 105z" />
          <path fill="#64716c" d="M267 161v375l-56-28V123z" />
          <path fill="#b9c2bd" d="M211 123l205-86 56 124-205 86z" />
          <ellipse cx="395" cy="181" rx="55" ry="28" fill="#71807a" />
          <ellipse cx="395" cy="173" rx="55" ry="28" fill="#d5dcd8" />
          <ellipse cx="395" cy="173" rx="28" ry="14" fill="#75827d" />
          <ellipse cx="395" cy="173" rx="11" ry="6" fill="#2d3733" />
          <g fill="#72807a">
            <circle cx="293" cy="126" r="8" />
            <circle cx="498" cy="154" r="8" />
            <circle cx="293" cy="436" r="8" />
            <circle cx="498" cy="455" r="8" />
          </g>
          <path v-if="view === 'exploded'" class="explode-rib" d="M728 190h128v19H728zM728 294h128v19H728z" />
        </g>
        <g class="solid-annotations">
          <path d="M552 157h94" />
          <circle cx="646" cy="157" r="4" />
          <text x="660" y="152">Ø32 H7</text>
          <text x="660" y="172">主轴承孔</text>
          <path d="M260 470h-94" />
          <circle cx="166" cy="470" r="4" />
          <text x="66" y="463">6061-T6</text>
          <text x="66" y="483">10 mm 板材</text>
          <text x="750" y="560" class="solid-boundary">演示数据 · 不得用于制造</text>
        </g>
      </svg>

      <footer class="mechanical-sheet-note">
        <span>特征树、孔位、尺寸和 BOM 为评审演示数据</span>
        <strong>演示数据 · 不得用于制造</strong>
      </footer>
    </div>
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  view?: 'drawing' | 'solid' | 'exploded';
  selectedObjectId?: string;
}>(), {
  view: 'drawing',
  selectedObjectId: 'mechanical-bracket',
});
</script>

<style scoped>
.mechanical-drawing {
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: var(--space-3);
  overflow: auto;
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--color-border) 26%, transparent) 1px, transparent 1px),
    linear-gradient(0deg, color-mix(in srgb, var(--color-border) 26%, transparent) 1px, transparent 1px),
    var(--surface-canvas);
  background-size: 24px 24px;
}

.mechanical-sheet {
  width: min(1120px, 100%);
  min-height: 100%;
  margin: 0 auto;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-1);
}

.mechanical-sheet-head {
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.mechanical-sheet-head strong,
.mechanical-sheet-head small {
  display: block;
}

.mechanical-sheet-head strong {
  margin-top: 2px;
  color: var(--color-text);
  font-size: var(--font-size-sm);
}

.mechanical-sheet-head small {
  color: var(--color-text-tertiary);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}

.mechanical-sheet-meta {
  display: flex;
  gap: var(--space-2);
}

.mechanical-sheet-meta span {
  padding: 2px 6px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 9px;
}

.mechanical-svg {
  width: 100%;
  min-width: 680px;
  height: auto;
  display: block;
}

.sheet-grid-minor {
  fill: var(--color-surface);
}

.sheet-grid path {
  fill: none;
  stroke: color-mix(in srgb, var(--color-border) 35%, transparent);
  stroke-width: 0.6;
}

.part-main,
.part-side {
  fill: color-mix(in srgb, var(--color-surface) 86%, var(--color-bg));
  stroke: var(--color-text-secondary);
  stroke-width: 1.4;
}

.part-main circle,
.part-side circle {
  fill: none;
}

.hidden-line,
.datum-lines path,
.callout path,
.dimension-lines path {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 0.85;
}

.hidden-line {
  stroke-dasharray: 6 4;
}

.datum-lines path {
  stroke: var(--color-primary);
}

.dimension-lines path {
  stroke: color-mix(in srgb, var(--color-text-secondary) 62%, transparent);
}

.dimension-text,
.datum-lines text,
.callout text,
.sheet-footer text {
  fill: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  text-anchor: middle;
}

.datum-lines text {
  fill: var(--color-primary);
  font-size: 9px;
}

.callout text {
  text-anchor: start;
}

.sheet-footer path {
  fill: none;
  stroke: var(--color-border-strong);
  stroke-width: 0.8;
}

.sheet-footer text {
  text-anchor: start;
  font-size: 9px;
}

.solid-stage {
  fill: color-mix(in srgb, var(--surface-canvas) 70%, var(--color-surface));
}

.mechanical-svg.is-solid > g:not(.solid-annotations) {
  transform-origin: 490px 300px;
  transition: transform var(--motion-slow) var(--ease-standard);
}

.mechanical-svg.is-solid > g.is-exploded {
  transform: translateX(48px);
}

.explode-rib {
  fill: #8d9994;
  stroke: #6d7974;
  stroke-width: 1;
}

.solid-annotations path {
  fill: none;
  stroke: var(--color-text-tertiary);
  stroke-width: 1;
}

.solid-annotations circle {
  fill: var(--color-primary);
}

.solid-annotations text {
  fill: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
}

.solid-annotations .solid-boundary {
  fill: var(--color-warning);
  font-size: 11px;
  text-anchor: end;
}

.mechanical-sheet-note {
  min-height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
}

.mechanical-sheet-note strong {
  color: var(--color-warning);
  font-weight: 600;
}

@media (max-width: 760px) {
  .mechanical-drawing {
    padding: var(--space-2);
  }

  .mechanical-svg {
    min-width: 620px;
  }

  .mechanical-sheet-note {
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
  }
}
</style>
