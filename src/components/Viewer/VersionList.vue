<template>
  <div class="versions" data-testid="version-list" @scroll="dismiss">
    <template v-for="(row, i) in rows" :key="row.number">
      <h3 v-if="!i || dateLabel(row.createdAt, true) !== dateLabel(rows[i - 1].createdAt, true)">
        {{ dateLabel(row.createdAt, true) }}
      </h3>
      <div class="row" :class="{ chosen: chosen(row.number) }">
        <button type="button" class="item" :data-testid="'version-row-' + row.number"
          :role="picking ? 'checkbox' : undefined" :aria-checked="picking ? chosen(row.number) : undefined"
          :aria-current="!picking ? chosen(row.number) : undefined"
          :disabled="picking?.length === 2 && !chosen(row.number)" @click="emit('choose', row.number)">
          <span class="meta">
            <span v-if="picking" class="check"><CheckIcon v-if="chosen(row.number)" /></span>
            <span class="tag">V{{ row.number }}</span>
            <strong>{{ dateLabel(row.createdAt) }}</strong>
            <span v-if="row.number === latest" class="tag now">Current</span>
          </span>
          <span class="by">
            <span class="avatar" aria-hidden="true" :class="'tone-' + tone(row.authorId)">{{ initials(author(row)) }}</span>
            <span class="name" :title="author(row)">{{ author(row) }}</span>
          </span>
          <span v-if="row.message" class="comment">{{ row.message }}</span>
        </button>
        <button v-if="!picking && (canLink || (row.number < latest && (canCompare || canEdit)))"
          class="actions" :aria-label="'More actions for V' + row.number" :aria-expanded="menu?.number === row.number"
          :data-testid="'version-menu-' + row.number" @click="toggle($event, row.number)">
          <EllipsisHorizontalIcon />
        </button>
      </div>
    </template>
    <button v-if="cursor" class="more" :disabled="loadingMore" @click="emit('more')">
      {{ loadingMore ? 'Loading…' : moreFailed ? 'Retry loading older versions' : 'Load older versions' }}
    </button>
    <p v-else-if="rows.length === 1">No earlier versions yet.</p>
    <div v-if="menu" ref="popup" class="popup" role="group" aria-label="Version actions"
      :style="{ top: menu.top + 'px', right: menu.right + 'px' }" @click="dismiss">
      <template v-if="menu.number < latest">
        <button v-if="canCompare" @click="emit('compare', menu.number)">Compare</button>
        <button v-if="canEdit" @click="emit('restore', menu.number)">Restore</button>
      </template>
      <button v-if="canLink" @click="emit('copy', menu.number)">Copy link</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CheckIcon, EllipsisHorizontalIcon } from '@heroicons/vue/24/outline'
import type { VersionInfo } from '@/utils/versionHistory'
import { dateLabel } from './versionLabels'

const props = defineProps<{
  rows: VersionInfo[]
  names: Record<string, string>
  latest: number
  selected: number
  picking?: number[]
  canCompare: boolean
  canEdit: boolean
  canLink: boolean
  cursor?: string
  loadingMore: boolean
  moreFailed: boolean
}>()
const emit = defineEmits<{ choose: [number], compare: [number], restore: [number], copy: [number], more: [] }>()
const author = (row: VersionInfo) => props.names[row.authorId] || 'Unknown author'
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
const tone = (id = '') => [...id].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 3
const chosen = (n: number) => props.picking ? props.picking.includes(n) : props.selected === n
const popup = ref<HTMLElement>()
const menu = ref<{ number: number, top: number, right: number }>()
let anchor: HTMLElement | undefined

function dismiss() {
  menu.value = undefined
}
async function toggle(event: MouseEvent, number: number) {
  if (menu.value?.number === number) return dismiss()
  anchor = event.currentTarget as HTMLElement
  const rect = anchor.getBoundingClientRect()
  menu.value = { number, top: rect.bottom, right: window.innerWidth - rect.right }
  await nextTick()
  if (!popup.value || !menu.value) return
  if (rect.bottom + popup.value.offsetHeight > window.innerHeight) {
    menu.value.top = Math.max(0, rect.top - popup.value.offsetHeight)
  }
  popup.value.querySelector('button')?.focus()
}
function outside(e: Event) {
  const target = e.target as Node
  if (!popup.value?.contains(target) && !anchor?.contains(target)) dismiss()
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && menu.value) {
    e.preventDefault()
    e.stopPropagation()
    dismiss()
    anchor?.focus()
  }
}
watch(menu, (visible) => {
  if (!visible) anchor = undefined
})
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  document.addEventListener('keydown', escape, true)
  window.addEventListener('resize', dismiss)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside)
  document.removeEventListener('focusin', outside)
  document.removeEventListener('keydown', escape, true)
  window.removeEventListener('resize', dismiss)
})
</script>

<style scoped>
.versions { flex: 1; overflow: auto; min-height: 0; }
h3 { margin: 24px 24px 4px; font-size: 16px; line-height: 24px; font-weight: 600; color: var(--secondary); }
.row { position: relative; }
.row:hover { background: #f7f8f9; }
.row.chosen { background: var(--selected); }
.row .item { width: 100%; height: auto; padding: 20px 46px 20px 24px; flex-direction: column; align-items: stretch; gap: 10px; text-align: left; border-radius: 0; }
.item[role=checkbox] { padding-right: 12px; }
.item:not(:disabled):hover { background: transparent; }
.meta, .by { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.by { flex-wrap: nowrap; color: #292a2e; }
.name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.avatar { flex: none; color: white; background: #005b85; border-radius: 50%; width: 24px; font: bold 10px/24px sans-serif; text-align: center; }
.tone-2 { background: #6554c0; }
.tone-0 { background: #ad4b00; }
.comment { color: var(--secondary); overflow-wrap: anywhere; }
.row .meta .now { border-color: #85b8ff; background: #deebff; }
.actions { position: absolute; top: 10px; right: 12px; width: 32px; }
.actions[aria-expanded=true] { background: #dce1e8; }
.popup { position: fixed; z-index: 2; width: 170px; background: white; padding: 4px 0; border: 1px solid var(--border); border-radius: 6px; box-shadow: 0 4px 12px #091e4230; }
.popup button { padding: 0 16px; width: 100%; justify-content: start; height: 36px; border-radius: 0; }
.check { width: 16px; height: 16px; border-radius: 3px; border: 1px solid #8590a2; }
.chosen .check { background: var(--blue); border-color: transparent; color: white; }
.check svg { width: 14px; height: 14px; stroke-width: 3; }
.versions .more, p { display: flex; justify-content: center; margin: 16px auto; color: var(--secondary); text-align: center; }
</style>
