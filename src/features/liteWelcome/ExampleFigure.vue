<template>
  <svg :viewBox="`0 0 420 ${diagram.height ?? 196}`" role="img" :aria-label="diagram.description" class="figure">
    <defs>
      <marker :id="marker" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
        <path d="M1 0 L7 4 L1 8 Z" fill="#647891" />
      </marker>
    </defs>
    <rect
      v-for="[x, y, w, h, tone] in diagram.groups" :key="x"
      :x="x" :y="y" :width="w" :height="h" rx="12" :class="tone" opacity=".65"
    />
    <g v-if="timeline" class="grid">
      <path d="M5 6H414V190H5Z M76 6V190 M154 6V190 M232 6V190 M310 6V190 M388 6V190 M5 38H414 M5 75H414 M5 112H414 M5 149H414" />
    </g>
    <rect
      v-for="[x, y, width, tone] in diagram.bars" :key="x"
      :x="x" :y="y" :width="width" :height="timeline ? 16 : 137" rx="3" :class="tone"
    />
    <path
      v-for="[line, dashed] in diagram.lines" :key="line"
      :d="line" class="connector" :stroke-dasharray="dashed ? '4 3' : undefined" :marker-end="`url(#${marker})`"
    />
    <g v-for="[x, y, w, label, tone, shape] in diagram.boxes" :key="`${x}-${y}`" :class="tone">
      <path v-if="shape === 'diamond'" :d="`M${x} ${y + 18}l${w / 2} -42l${w / 2} 42l${-w / 2} 42Z`" />
      <template v-else-if="shape === 'database'">
        <path :d="`M${x} ${y}v30a${w / 2} 7 0 0 0 ${w} 0v-30Z`" />
        <ellipse :cx="x + w / 2" :cy="y" :rx="w / 2" ry="7" />
      </template>
      <rect v-else :x="x" :y="y" :width="w" height="36" :rx="shape === 'pill' ? 18 : 5" />
      <text :x="x + w / 2" :y="y + 18" dominant-baseline="central">{{ label }}</text>
    </g>
    <text v-for="[x, y, label] in diagram.labels" :key="label" :x="x" :y="y">{{ label }}</text>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import type { ExampleDiagram } from './diagrams'

defineProps<{ diagram: ExampleDiagram; timeline?: boolean }>()
const marker = `gallery-arrow-${useId()}`
</script>

<style scoped>
.figure { display: block; width: 100%; font-family: inherit; }
text { text-anchor: middle; fill: #253858; stroke: none; font-size: 14px; font-weight: 600; }
.figure > text { font-size: 12px; font-weight: 500; }
rect, ellipse, g > path { fill: #fff; stroke: #c4d0df; stroke-width: 1.5; }
.blue { --shape: #e0edff; --edge: #97bdf0; --label: #164b8c; }
.purple { --shape: #eee7fc; --edge: #bca3ee; --label: #563598; }
.green { --shape: #d9f1eb; --edge: #88cbbd; --label: #075d53; }
.gold { --shape: #fff1d9; --edge: #e7bd76; --label: #704309; }
.neutral { --shape: #edf2f7; --edge: #c4d0df; --label: #314564; }
rect:is(.blue, .purple, .green, .gold, .neutral),
g:is(.blue, .purple, .green, .gold, .neutral) :is(rect, ellipse, path) {
  fill: var(--shape);
  stroke: var(--edge);
}
g:is(.blue, .purple, .green, .gold, .neutral) text { fill: var(--label); }
.connector { fill: none; stroke: #647891; stroke-width: 1.7; }
.grid path { fill: none; stroke: #d5e1e6; stroke-width: 1; }
</style>
