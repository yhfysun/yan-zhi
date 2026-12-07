<script setup lang="ts">
import { computed } from 'vue';
import {
  solveCircuit,
  type CircuitParameters,
} from '@yan-zhi/shared';

const props = defineProps<{
  parameters: CircuitParameters;
}>();

const solution = computed(() => solveCircuit(props.parameters));
</script>

<template>
  <section class="circuit-stage" aria-label="串联和并联电路">
    <header class="circuit-head">
      <div>
        <span>{{ parameters.mode === 'series' ? '串联电路' : '并联电路' }}</span>
        <b>理想电源与导线模型</b>
      </div>
      <p data-visual-summary>
        R总 = {{ solution.equivalentResistance.toFixed(2) }} Ω ·
        I总 = {{ solution.totalCurrent.toFixed(2) }} A ·
        U = {{ parameters.voltage.toFixed(1) }} V
      </p>
    </header>

    <svg class="circuit-diagram" viewBox="0 0 720 350" role="img" aria-label="电路连接与电流方向">
      <defs>
        <marker id="circuit-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill="#356d52" />
        </marker>
      </defs>

      <g class="circuit-wires">
        <path d="M110 255V105H260" />
        <path d="M260 105H350" />
        <path d="M410 105H545V255H110" />
        <path d="M110 255H55V170" />
        <path d="M55 130V105H110" />
      </g>

      <g class="circuit-battery">
        <line x1="38" y1="145" x2="72" y2="145" />
        <line x1="45" y1="160" x2="65" y2="160" />
        <text x="20" y="156">{{ parameters.voltage.toFixed(1) }} V</text>
      </g>

      <template v-if="parameters.mode === 'series'">
        <g class="circuit-resistor">
          <rect x="260" y="88" width="70" height="34" rx="4" />
          <text x="272" y="110">R1 {{ parameters.resistance1.toFixed(1) }}Ω</text>
        </g>
        <g class="circuit-resistor">
          <rect x="350" y="88" width="70" height="34" rx="4" />
          <text x="362" y="110">R2 {{ parameters.resistance2.toFixed(1) }}Ω</text>
        </g>
        <path class="circuit-current" d="M190 78H300" marker-end="url(#circuit-arrow)" />
        <text class="circuit-current-label" x="206" y="68">
          I = {{ solution.branchCurrents[0].toFixed(2) }} A
        </text>
      </template>

      <template v-else>
        <path class="circuit-branch" d="M280 105V58H470V105" />
        <path class="circuit-branch" d="M280 105V165H470V105" />
        <g class="circuit-resistor">
          <rect x="338" y="42" width="72" height="32" rx="4" />
          <text x="350" y="63">R1 {{ parameters.resistance1.toFixed(1) }}Ω</text>
        </g>
        <g class="circuit-resistor">
          <rect x="338" y="150" width="72" height="32" rx="4" />
          <text x="350" y="171">R2 {{ parameters.resistance2.toFixed(1) }}Ω</text>
        </g>
        <path class="circuit-current" d="M310 30H420" marker-end="url(#circuit-arrow)" />
        <path class="circuit-current" d="M310 196H420" marker-end="url(#circuit-arrow)" />
        <text class="circuit-current-label" x="264" y="24">
          {{ solution.branchCurrents[0].toFixed(2) }} A
        </text>
        <text class="circuit-current-label" x="264" y="190">
          {{ solution.branchCurrents[1].toFixed(2) }} A
        </text>
      </template>
    </svg>

    <div class="circuit-data">
      <article><span>R1 电流</span><b>{{ solution.branchCurrents[0].toFixed(2) }} A</b></article>
      <article><span>R2 电流</span><b>{{ solution.branchCurrents[1].toFixed(2) }} A</b></article>
      <article><span>R1 电压</span><b>{{ solution.branchVoltages[0].toFixed(2) }} V</b></article>
      <article><span>R2 电压</span><b>{{ solution.branchVoltages[1].toFixed(2) }} V</b></article>
    </div>
  </section>
</template>

<style scoped src="./circuit-stage.css"></style>
