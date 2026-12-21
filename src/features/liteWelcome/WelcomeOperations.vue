<template>
  <div class="operations" aria-label="Order API operations">
    <div v-for="op in operations" :key="op.method" class="operation" :class="op.method.toLowerCase()">
      <b>{{ op.method }}</b><code>{{ op.path }}</code><span>{{ op.label }}</span><span aria-hidden="true">⌄</span>
    </div>
  </div>
</template>
<script setup lang="ts">
const operations = [
  { method: 'GET', path: '/orders/{id}', label: 'Get order' },
  { method: 'POST', path: '/orders', label: 'Create order' },
]
</script>
<style scoped>
.operations { container-type: inline-size; display: grid; gap: 9px; }
.operation { display: grid; grid-template-columns: 62px 1fr auto 16px; align-items: center; gap: 10px; padding: 7px; font-size: 14px; background: var(--row); }
.operation:last-child { border: 1px solid var(--edge); border-radius: 6px; overflow: hidden; }
.get { --row: #ebf4ff; --edge: #94bbed; --badge: #2463ac; }
.post { --row: #e7f8f2; --edge: #79cdb5; --badge: #08795c; }
b { background: var(--badge); color: white; border-radius: 4px; text-align: center; padding: 5px; }
code { color: #173659; font-weight: 700; }
@container (max-width: 360px) {
  .operation { grid-template-columns: 44px 1fr auto 10px; gap: 4px; padding: 6px 4px; font-size: 12px; }
  b { padding-inline: 2px; }
}
</style>
