<template>
  <span class="author-circle" aria-hidden="true" :class="known ? 'tone-' + tone : 'unknown'">{{ known ? initials : '?' }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ accountId?: string, name?: string }>()
const known = computed(() => !!props.name && !/^former user$/i.test(props.name))
// Confluence adds a suffix such as "(Deactivated)" to some names.
const initials = computed(() => (props.name ?? '').replace(/\(.*\)/, '').trim().split(/\s+/).slice(0, 2)
  .map(word => [...word][0]).join('').toUpperCase())
const tone = computed(() => [...(props.accountId ?? '')].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 3)
</script>

<style scoped>
.author-circle { flex: none; box-sizing: border-box; width: var(--circle, 24px); height: var(--circle, 24px); color: #fff; background: #005b85; border-radius: 50%; font: bold calc(var(--circle, 24px) * .42)/var(--circle, 24px) sans-serif; text-align: center; }
.tone-0 { background: #ad4b00; }
.tone-2 { background: #6554c0; }
.unknown { background: #758195; }
</style>
